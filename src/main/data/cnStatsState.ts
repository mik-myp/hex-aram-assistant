import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { cnRecord, parseSanitizedMatch } from '@shared/cnStatsSchema'
import type { SanitizedMayhemMatch } from '@shared/cnStatsTypes'

export interface PendingOutboxEntry {
  match: SanitizedMayhemMatch
  queuedAt: number
}

const MAX_OUTBOX_ENTRIES = 12
const OUTBOX_TTL_MS = 7 * 24 * 60 * 60 * 1000

interface ContributionState {
  installId: string
  uploadedHashes: string[]
  lastPreviewMatch: SanitizedMayhemMatch | null
  totalContributedMatches: number
  pendingOutbox?: PendingOutboxEntry[]
}

function stripDecisionPath(match: SanitizedMayhemMatch): SanitizedMayhemMatch {
  return {
    ...match,
    participants: match.participants.map(({ decisionPath: _path, ...player }) => player)
  }
}
export const isCnInstallId = (v: unknown): v is string =>
  typeof v === 'string' &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v)

const SAFE_FS_ERROR_CODES = new Set([
  'EACCES',
  'EPERM',
  'ENOSPC',
  'EBUSY',
  'EROFS',
  'ENOENT',
  'EIO'
])

function safeFsCode(error: unknown): string {
  const code = error instanceof Error && 'code' in error ? (error as { code?: unknown }).code : null
  return typeof code === 'string' && SAFE_FS_ERROR_CODES.has(code) ? code : 'unknown'
}

export class CnStatsState {
  value: ContributionState = {
    installId: '',
    uploadedHashes: [],
    lastPreviewMatch: null,
    totalContributedMatches: 0
  }
  private queue: Promise<void> = Promise.resolve()
  /** True when the last load() hit a transient FS error (not ENOENT); blocks destructive overwrites. */
  private readBlocked = false

  constructor(
    private location: string | (() => string),
    private log?: (message: string) => void
  ) {}

  private get path(): string {
    return typeof this.location === 'function' ? this.location() : this.location
  }

  get isReadBlocked(): boolean {
    return this.readBlocked
  }

  /** Strip delivery-only decisionPath before persisting or publishing via preview IPC. */
  setPreview(match: SanitizedMayhemMatch): void {
    this.value.lastPreviewMatch = stripDecisionPath(match)
  }

  pruneOutbox(now = Date.now()): PendingOutboxEntry[] {
    const uploaded = new Set(this.value.uploadedHashes)
    const seen = new Set<string>()
    const kept: PendingOutboxEntry[] = []
    for (const entry of this.value.pendingOutbox ?? []) {
      const hash = entry.match.matchHash
      if (
        !Number.isFinite(entry.queuedAt) ||
        now - entry.queuedAt > OUTBOX_TTL_MS ||
        uploaded.has(hash) ||
        seen.has(hash)
      ) {
        continue
      }
      seen.add(hash)
      kept.push(entry)
    }
    const bounded = kept.slice(-MAX_OUTBOX_ENTRIES)
    this.value.pendingOutbox = bounded.length > 0 ? bounded : undefined
    return bounded
  }

  enqueueOutbox(match: SanitizedMayhemMatch, now = Date.now()): void {
    if (this.value.uploadedHashes.includes(match.matchHash)) return
    const current = this.pruneOutbox(now).filter((item) => item.match.matchHash !== match.matchHash)
    current.push({ match: stripDecisionPath(match), queuedAt: now })
    this.value.pendingOutbox = current.slice(-MAX_OUTBOX_ENTRIES)
  }

  removeOutbox(matchHash: string): void {
    if (!this.value.pendingOutbox?.length) return
    const next = this.value.pendingOutbox.filter((item) => item.match.matchHash !== matchHash)
    this.value.pendingOutbox = next.length > 0 ? next : undefined
  }

  async load(): Promise<void> {
    let text: string
    try {
      text = await readFile(this.path, 'utf-8')
      this.readBlocked = false
    } catch (error) {
      const code = safeFsCode(error)
      if (code === 'ENOENT') {
        this.readBlocked = false
        return
      }
      // Transient FS failure (e.g. EBUSY/EACCES): preserve disk file and block overwrites until reloaded.
      this.readBlocked = true
      this.log?.('state-read-failed ' + code)
      return
    }
    let raw: unknown
    try {
      raw = JSON.parse(text)
    } catch {
      return
    }
    if (!cnRecord(raw)) return
    const uploadedHashes = Array.isArray(raw.uploadedHashes)
      ? [
          ...new Set(
            raw.uploadedHashes.filter(
              (v): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v)
            )
          )
        ].slice(-200)
      : []
    const now = Date.now()
    const parsedOutbox: PendingOutboxEntry[] = []
    if (Array.isArray(raw.pendingOutbox)) {
      for (const item of raw.pendingOutbox) {
        if (!cnRecord(item)) continue
        const queuedAt =
          typeof item.queuedAt === 'number' && Number.isFinite(item.queuedAt) ? item.queuedAt : 0
        if (!queuedAt || now - queuedAt > OUTBOX_TTL_MS) continue
        const parsedMatch = parseSanitizedMatch(item.match)
        if (!parsedMatch || uploadedHashes.includes(parsedMatch.matchHash)) continue
        parsedOutbox.push({ match: stripDecisionPath(parsedMatch), queuedAt })
      }
    }
    this.value = {
      installId: isCnInstallId(raw.installId) ? raw.installId : '',
      uploadedHashes,
      lastPreviewMatch: parseSanitizedMatch(raw.lastPreviewMatch),
      totalContributedMatches:
        typeof raw.totalContributedMatches === 'number' &&
        Number.isSafeInteger(raw.totalContributedMatches) &&
        raw.totalContributedMatches >= 0
          ? raw.totalContributedMatches
          : 0,
      pendingOutbox: parsedOutbox.length > 0 ? parsedOutbox.slice(-MAX_OUTBOX_ENTRIES) : undefined
    }
    const preview = raw.lastPreviewMatch
    if (
      cnRecord(preview) &&
      Array.isArray(preview.participants) &&
      preview.participants.some((p) => cnRecord(p) && Object.hasOwn(p, 'decisionPath'))
    ) {
      try {
        await this.save()
      } catch (error) {
        this.log?.('preview-cleanup-failed ' + safeFsCode(error))
      }
    }
  }

  ensureInstallId(): void {
    if (!this.value.installId) this.value.installId = randomUUID()
  }

  save(): Promise<void> {
    if (this.readBlocked) return Promise.resolve()
    const preview = this.value.lastPreviewMatch
    if (preview?.participants.some((p) => p.decisionPath)) this.setPreview(preview)
    const json = JSON.stringify(this.value)
    const task = this.queue.then(async () => {
      await mkdir(dirname(this.path), { recursive: true })
      await writeFile(`${this.path}.tmp`, json, { mode: 0o600 })
      await rename(`${this.path}.tmp`, this.path)
    })
    this.queue = task.catch(() => {})
    return task
  }

  async clear(): Promise<void> {
    await this.queue
    this.readBlocked = false
    this.value = {
      installId: '',
      uploadedHashes: [],
      lastPreviewMatch: null,
      totalContributedMatches: 0,
      pendingOutbox: undefined
    }
    await Promise.all([this.path, `${this.path}.tmp`].map((path) => rm(path, { force: true })))
  }
}
