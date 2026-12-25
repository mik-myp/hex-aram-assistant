import type { DatabaseSync } from 'node:sqlite'
import { ISSUE_REPOSITORY, record } from './issueContent.ts'
import type { DiagnosticGroupStatus } from './diagnosticsArchive.ts'

const API_BASE = 'https://api.github.com/repos/' + ISSUE_REPOSITORY
const MAX_LIST_RESPONSE_BYTES = 1024 * 1024
const MAX_ITEM_RESPONSE_BYTES = 256 * 1024
const MAX_FALLBACK_SINGLE_FETCHES = 10
const LIST_TIMEOUT_MS = 10_000
const ITEM_TIMEOUT_MS = 8_000

const ESCAPED_REPO = ISSUE_REPOSITORY.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const LINKED_ISSUE_URL_RE = new RegExp(
  `^https://github\\.com/${ESCAPED_REPO}/issues/([1-9]\\d*)/?$`
)

export interface IssueSyncOptions {
  token?: string
  fetcher?: typeof fetch
}

export interface IssueSyncChange {
  groupKey: string
  issueNumber: number
  from: DiagnosticGroupStatus
  to: DiagnosticGroupStatus
}

export interface IssueSyncResult {
  ok: boolean
  checked: number
  updated: number
  changes: IssueSyncChange[]
  skipped?: 'no-linked-groups' | 'no-token' | 'github-error'
}

export interface IssuePushResult {
  synced: boolean
  issueNumber?: number
}

export function parseLinkedIssueNumber(issueUrl: string | null | undefined): number | null {
  if (typeof issueUrl !== 'string') return null
  const match = LINKED_ISSUE_URL_RE.exec(issueUrl.trim())
  if (!match) return null
  const issueNumber = Number(match[1])
  return Number.isSafeInteger(issueNumber) && issueNumber > 0 ? issueNumber : null
}

export function mapGitHubIssueToDiagnosticStatus(
  state: unknown,
  stateReason: unknown
): DiagnosticGroupStatus | null {
  if (state === 'closed') {
    return stateReason === 'not_planned' ? 'ignored' : 'resolved'
  }
  if (state === 'open') {
    return 'open'
  }
  return null
}

function githubHeaders(token: string, includeContentType = false): Record<string, string> {
  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${token}`,
    'X-GitHub-Api-Version': '2022-11-28',
    'User-Agent': 'HexBuddy-Diagnostics'
  }
  if (includeContentType) {
    headers['Content-Type'] = 'application/json'
  }
  return headers
}

async function readBoundedJson(response: Response, limit: number): Promise<unknown> {
  if (Number(response.headers.get('content-length') ?? 0) > limit) {
    await response.body?.cancel().catch(() => {})
    return null
  }
  if (!response.body) return null
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let bytes = 0
  try {
    while (true) {
      const chunk = await reader.read()
      if (chunk.done) break
      bytes += chunk.value.byteLength
      if (bytes > limit) return null
      chunks.push(chunk.value)
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown
  } catch {
    return null
  } finally {
    await reader.cancel().catch(() => {})
  }
}

function parseIssuePayloadStatus(
  raw: unknown
): { issueNumber: number; status: DiagnosticGroupStatus } | null {
  const item = record(raw)
  if (!item) return null
  // GitHub's /issues endpoint includes pull requests; ignore them.
  if (item.pull_request !== undefined && item.pull_request !== null) return null
  const issueNumber = Number(item.number)
  if (!Number.isSafeInteger(issueNumber) || issueNumber <= 0) return null
  const status = mapGitHubIssueToDiagnosticStatus(item.state, item.state_reason)
  if (!status) return null
  return { issueNumber, status }
}

function normalizeStoredStatus(raw: unknown): DiagnosticGroupStatus {
  if (raw === 'resolved' || raw === 'ignored') return raw
  return 'open'
}

export async function syncDiagnosticStatusesFromGitHub(
  db: DatabaseSync,
  options: IssueSyncOptions = {}
): Promise<IssueSyncResult> {
  const rows = db
    .prepare(
      `SELECT group_key, status, issue_url
       FROM diagnostic_groups
       WHERE issue_url IS NOT NULL AND issue_url != ''`
    )
    .all() as Array<{ group_key: string; status: string; issue_url: string }>

  const linkedRows: Array<{
    groupKey: string
    status: DiagnosticGroupStatus
    issueNumber: number
  }> = []
  const neededIssues = new Set<number>()

  for (const row of rows) {
    const issueNumber = parseLinkedIssueNumber(row.issue_url)
    if (!issueNumber) continue
    linkedRows.push({
      groupKey: String(row.group_key),
      status: normalizeStoredStatus(row.status),
      issueNumber
    })
    neededIssues.add(issueNumber)
  }

  if (linkedRows.length === 0) {
    return { ok: true, checked: 0, updated: 0, changes: [], skipped: 'no-linked-groups' }
  }

  const token = options.token?.trim()
  if (!token) {
    return {
      ok: false,
      checked: linkedRows.length,
      updated: 0,
      changes: [],
      skipped: 'no-token'
    }
  }

  const fetcher = options.fetcher ?? fetch
  const issueStatusMap = new Map<number, DiagnosticGroupStatus>()

  try {
    const listResponse = await fetcher(
      `${API_BASE}/issues?state=all&per_page=100&sort=updated&direction=desc`,
      {
        method: 'GET',
        headers: githubHeaders(token),
        redirect: 'error',
        signal: AbortSignal.timeout(LIST_TIMEOUT_MS)
      }
    )
    if (!listResponse.ok) {
      await listResponse.body?.cancel().catch(() => {})
      return {
        ok: false,
        checked: linkedRows.length,
        updated: 0,
        changes: [],
        skipped: 'github-error'
      }
    }
    const listData = await readBoundedJson(listResponse, MAX_LIST_RESPONSE_BYTES)
    if (!Array.isArray(listData)) {
      return {
        ok: false,
        checked: linkedRows.length,
        updated: 0,
        changes: [],
        skipped: 'github-error'
      }
    }
    for (const rawItem of listData) {
      const parsed = parseIssuePayloadStatus(rawItem)
      if (parsed && neededIssues.has(parsed.issueNumber)) {
        issueStatusMap.set(parsed.issueNumber, parsed.status)
      }
    }
  } catch {
    return {
      ok: false,
      checked: linkedRows.length,
      updated: 0,
      changes: [],
      skipped: 'github-error'
    }
  }

  const missingIssueNumbers = [...neededIssues]
    .filter((issueNumber) => !issueStatusMap.has(issueNumber))
    .slice(0, MAX_FALLBACK_SINGLE_FETCHES)

  for (const issueNumber of missingIssueNumbers) {
    try {
      const itemResponse = await fetcher(`${API_BASE}/issues/${issueNumber}`, {
        method: 'GET',
        headers: githubHeaders(token),
        redirect: 'error',
        signal: AbortSignal.timeout(ITEM_TIMEOUT_MS)
      })
      if (!itemResponse.ok) {
        await itemResponse.body?.cancel().catch(() => {})
        continue
      }
      const itemData = await readBoundedJson(itemResponse, MAX_ITEM_RESPONSE_BYTES)
      const parsed = parseIssuePayloadStatus(itemData)
      if (parsed && parsed.issueNumber === issueNumber) {
        issueStatusMap.set(issueNumber, parsed.status)
      }
    } catch {
      // Best-effort fallback for older issues outside page 1.
    }
  }

  const pendingChanges: IssueSyncChange[] = []
  for (const row of linkedRows) {
    const nextStatus = issueStatusMap.get(row.issueNumber)
    if (nextStatus && nextStatus !== row.status) {
      pendingChanges.push({
        groupKey: row.groupKey,
        issueNumber: row.issueNumber,
        from: row.status,
        to: nextStatus
      })
    }
  }

  if (pendingChanges.length === 0) {
    return { ok: true, checked: linkedRows.length, updated: 0, changes: [] }
  }

  const appliedChanges: IssueSyncChange[] = []
  db.exec('BEGIN IMMEDIATE')
  try {
    const updateStmt = db.prepare(
      'UPDATE diagnostic_groups SET status = ? WHERE group_key = ? AND status = ?'
    )
    for (const change of pendingChanges) {
      const res = updateStmt.run(change.to, change.groupKey, change.from)
      if (Number(res.changes ?? 0) > 0) {
        appliedChanges.push(change)
      }
    }
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }

  return {
    ok: true,
    checked: linkedRows.length,
    updated: appliedChanges.length,
    changes: appliedChanges
  }
}

export async function pushDiagnosticStatusToGitHub(
  issueUrl: string | null | undefined,
  nextStatus: DiagnosticGroupStatus,
  options: IssueSyncOptions = {}
): Promise<IssuePushResult> {
  const issueNumber = parseLinkedIssueNumber(issueUrl)
  if (!issueNumber) return { synced: false }

  const token = options.token?.trim()
  if (!token) return { synced: false, issueNumber }

  const bodyPayload =
    nextStatus === 'resolved'
      ? { state: 'closed', state_reason: 'completed' }
      : nextStatus === 'ignored'
        ? { state: 'closed', state_reason: 'not_planned' }
        : { state: 'open', state_reason: 'reopened' }

  const fetcher = options.fetcher ?? fetch
  try {
    const response = await fetcher(`${API_BASE}/issues/${issueNumber}`, {
      method: 'PATCH',
      headers: githubHeaders(token, true),
      body: JSON.stringify(bodyPayload),
      redirect: 'error',
      signal: AbortSignal.timeout(ITEM_TIMEOUT_MS)
    })
    await response.body?.cancel().catch(() => {})
    return { synced: response.ok, issueNumber }
  } catch {
    return { synced: false, issueNumber }
  }
}
