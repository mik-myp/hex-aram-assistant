import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { openDatabase } from '../src/db.ts'
import { archiveDiagnosticReport, listDiagnosticGroups } from '../src/diagnosticsArchive.ts'
import {
  mapGitHubIssueToDiagnosticStatus,
  parseLinkedIssueNumber,
  syncDiagnosticStatusesFromGitHub
} from '../src/issueStatusSync.ts'
import { createCnStatsServer } from '../src/server.ts'

test('parseLinkedIssueNumber strictly accepts only the configured HexBuddy repository issues', () => {
  assert.equal(
    parseLinkedIssueNumber('https://github.com/mik-myp/hex-aram-assistant/issues/14'),
    14
  )
  assert.equal(
    parseLinkedIssueNumber('https://github.com/mik-myp/hex-aram-assistant/issues/14/'),
    14
  )
  assert.equal(
    parseLinkedIssueNumber('https://github.com/mik-myp/hex-aram-assistant/pull/14'),
    null
  )
  assert.equal(parseLinkedIssueNumber('https://github.com/other/repo/issues/14'), null)
  assert.equal(
    parseLinkedIssueNumber('https://github.com/mik-myp/hex-aram-assistant/issues/0'),
    null
  )
  assert.equal(parseLinkedIssueNumber(null), null)
})

test('mapGitHubIssueToDiagnosticStatus maps GitHub state and state_reason accurately', () => {
  assert.equal(mapGitHubIssueToDiagnosticStatus('closed', 'completed'), 'resolved')
  assert.equal(mapGitHubIssueToDiagnosticStatus('closed', null), 'resolved')
  assert.equal(mapGitHubIssueToDiagnosticStatus('closed', 'not_planned'), 'ignored')
  assert.equal(mapGitHubIssueToDiagnosticStatus('open', 'reopened'), 'open')
  assert.equal(mapGitHubIssueToDiagnosticStatus('unknown', null), null)
})

test('syncDiagnosticStatusesFromGitHub skips HTTP with no linked groups and syncs page 1 + single fallback issues', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hexbuddy-issue-sync-unit-'))
  const db = openDatabase(join(dir, 'matches.db'))

  try {
    let fetchCalls = 0
    const emptyResult = await syncDiagnosticStatusesFromGitHub(db, {
      token: 'gh-token',
      fetcher: async () => {
        fetchCalls++
        return Response.json([])
      }
    })
    assert.equal(emptyResult.ok, true)
    assert.equal(emptyResult.skipped, 'no-linked-groups')
    assert.equal(fetchCalls, 0)

    const makeReport = (category: string, fp: string) => ({
      reportId: randomUUID(),
      installationId: randomUUID(),
      kind: 'automatic' as const,
      category,
      version: '1.1.6',
      diagnostics: {
        environment: { platform: 'win32', arch: 'x64' },
        summary: { fingerprint: fp.repeat(64) },
        recentLogs: ['2026-12-26T00:00:00.000Z [ERROR] sample']
      }
    })

    const g1 = archiveDiagnosticReport(
      db,
      makeReport('renderer-crash', 'a'),
      'https://github.com/mik-myp/hex-aram-assistant/issues/11'
    )
    const g2 = archiveDiagnosticReport(
      db,
      makeReport('unhandled-rejection', 'b'),
      'https://github.com/mik-myp/hex-aram-assistant/issues/12'
    )
    const g3 = archiveDiagnosticReport(
      db,
      makeReport('uncaught-exception', 'c'),
      'https://github.com/mik-myp/hex-aram-assistant/issues/99'
    )

    const noTokenResult = await syncDiagnosticStatusesFromGitHub(db, {
      fetcher: async () => {
        fetchCalls++
        return Response.json([])
      }
    })
    assert.equal(noTokenResult.ok, false)
    assert.equal(noTokenResult.skipped, 'no-token')
    assert.equal(fetchCalls, 0)

    const requestedUrls: string[] = []
    const syncResult = await syncDiagnosticStatusesFromGitHub(db, {
      token: 'gh-token',
      fetcher: async (input) => {
        const url = String(input)
        requestedUrls.push(url)
        if (url.includes('/issues?state=all')) {
          return Response.json([
            { number: 11, state: 'closed', state_reason: 'completed' },
            // PR sharing an unrelated number should be ignored
            { number: 50, state: 'closed', pull_request: { url: 'https://api.github.com/pr/50' } },
            { number: 12, state: 'closed', state_reason: 'not_planned' }
          ])
        }
        if (url.endsWith('/issues/99')) {
          return Response.json({ number: 99, state: 'closed', state_reason: 'completed' })
        }
        return new Response('not found', { status: 404 })
      }
    })

    assert.equal(syncResult.ok, true)
    assert.equal(syncResult.checked, 3)
    assert.equal(syncResult.updated, 3)
    assert.equal(requestedUrls.length, 2)
    assert.ok(requestedUrls[1].endsWith('/issues/99'))

    const allGroups = listDiagnosticGroups(db, { limit: 20 }).groups
    const statusByKey = new Map(allGroups.map((g) => [g.groupKey, g.status]))
    assert.equal(statusByKey.get(g1.groupKey), 'resolved')
    assert.equal(statusByKey.get(g2.groupKey), 'ignored')
    assert.equal(statusByKey.get(g3.groupKey), 'resolved')

    // Reopening issue #11 on GitHub moves the group back to open on next sync
    const reopenResult = await syncDiagnosticStatusesFromGitHub(db, {
      token: 'gh-token',
      fetcher: async (input) => {
        const url = String(input)
        if (url.includes('/issues?state=all')) {
          return Response.json([
            { number: 11, state: 'open', state_reason: 'reopened' },
            { number: 12, state: 'closed', state_reason: 'not_planned' },
            { number: 99, state: 'closed', state_reason: 'completed' }
          ])
        }
        return new Response('not found', { status: 404 })
      }
    })
    assert.equal(reopenResult.ok, true)
    assert.equal(reopenResult.updated, 1)
    assert.equal(reopenResult.changes[0]?.groupKey, g1.groupKey)
    assert.equal(reopenResult.changes[0]?.to, 'open')
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('admin console endpoints support bidirectional GitHub issue sync and keep local writes resilient', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hexbuddy-issue-sync-http-'))
  const dbPath = join(dir, 'matches.db')
  const bootstrapFile = join(dir, 'admin-initial-password.txt')

  const githubIssues = new Map<number, { state: 'open' | 'closed'; state_reason: string | null }>()
  let nextIssueNumber = 100
  let failNextPatch = false
  const patchCalls: Array<{ url: string; body: Record<string, unknown> }> = []

  const service = createCnStatsServer(
    {
      host: '127.0.0.1',
      port: 0,
      dbPath,
      outDir: join(dir, 'public'),
      aggregateIntervalMs: 60_000,
      issueSyncIntervalMs: 600_000,
      trustProxy: false,
      diagnosticGithubToken: 'test-gh-token',
      adminUsername: 'admin',
      adminBootstrapFile: bootstrapFile
    },
    {
      githubFetch: async (input, init) => {
        const url = String(input)
        const method = init?.method ?? 'GET'
        if (method === 'POST' && url.endsWith('/issues')) {
          nextIssueNumber++
          githubIssues.set(nextIssueNumber, { state: 'open', state_reason: null })
          return Response.json(
            {
              number: nextIssueNumber,
              html_url: `https://github.com/mik-myp/hex-aram-assistant/issues/${nextIssueNumber}`
            },
            { status: 201 }
          )
        }
        if (method === 'GET' && url.includes('/issues?state=all')) {
          return Response.json(
            [...githubIssues.entries()].map(([number, info]) => ({
              number,
              state: info.state,
              state_reason: info.state_reason
            }))
          )
        }
        if (method === 'PATCH' && /\/issues\/(\d+)$/.test(url)) {
          const parsedBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>
          patchCalls.push({ url, body: parsedBody })
          if (failNextPatch) {
            failNextPatch = false
            return new Response('upstream failure', { status: 502 })
          }
          const num = Number(/\/issues\/(\d+)$/.exec(url)?.[1])
          githubIssues.set(num, {
            state: parsedBody.state === 'closed' ? 'closed' : 'open',
            state_reason:
              typeof parsedBody.state_reason === 'string' ? parsedBody.state_reason : null
          })
          return Response.json({ number: num, ...githubIssues.get(num) }, { status: 200 })
        }
        return new Response('unexpected', { status: 404 })
      }
    }
  )

  await new Promise<void>((resolve) => service.server.listen(0, '127.0.0.1', () => resolve()))
  const addr = service.server.address()
  assert.ok(addr && typeof addr === 'object')
  const base = `http://127.0.0.1:${addr.port}`

  try {
    // Report a renderer crash so an issue (#101) is created and archived
    const reportRes = await fetch(`${base}/api/v1/diagnostics/issues`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-HexBuddy-Diag-Archive': '1' },
      body: JSON.stringify({
        reportId: randomUUID(),
        installationId: randomUUID(),
        kind: 'automatic',
        category: 'renderer-crash',
        version: '1.1.6',
        diagnostics: {
          environment: { platform: 'win32', arch: 'x64' },
          summary: { fingerprint: 'd'.repeat(64) },
          recentLogs: ['2026-12-26T01:00:00.000Z [ERROR] renderer-crash']
        }
      })
    })
    assert.equal(reportRes.status, 200)

    const bootstrapText = readFileSync(bootstrapFile, 'utf8')
    const initialPassword = /^password=(.+)$/m.exec(bootstrapText)?.[1]?.trim() ?? ''
    const readOnlyToken =
      readFileSync(join(dir, 'admin-read-token.txt'), 'utf8')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .find((line) => line && !line.startsWith('#')) ?? ''

    // Read-only Bearer token cannot invoke sync-issues
    const roSyncAttempt = await fetch(`${base}/api/v1/admin/diagnostics/sync-issues`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${readOnlyToken}` }
    })
    assert.equal(roSyncAttempt.status, 401)

    // Login as admin
    const loginRes = await fetch(`${base}/api/v1/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: initialPassword })
    })
    assert.equal(loginRes.status, 200)
    const cookie = (loginRes.headers.get('set-cookie') ?? '').split(';')[0]

    const listBefore = (await (
      await fetch(`${base}/api/v1/admin/diagnostics?status=open`, { headers: { Cookie: cookie } })
    ).json()) as { groups: Array<{ groupKey: string; status: string; issueUrl: string | null }> }
    assert.equal(listBefore.groups.length, 1)
    const groupKey = listBefore.groups[0].groupKey

    // 1. GitHub -> Admin sync: close issue #101 on GitHub, then trigger sync-issues
    githubIssues.set(101, { state: 'closed', state_reason: 'completed' })
    const syncRes = await fetch(`${base}/api/v1/admin/diagnostics/sync-issues`, {
      method: 'POST',
      headers: { Cookie: cookie }
    })
    assert.equal(syncRes.status, 200)
    const syncJson = (await syncRes.json()) as { ok: boolean; checked: number; updated: number }
    assert.deepEqual(syncJson, { ok: true, checked: 1, updated: 1 })

    const listAfterSync = (await (
      await fetch(`${base}/api/v1/admin/diagnostics?status=resolved`, {
        headers: { Cookie: cookie }
      })
    ).json()) as { groups: Array<{ groupKey: string; status: string }> }
    assert.equal(listAfterSync.groups[0]?.groupKey, groupKey)

    // 2. Admin -> GitHub push: reopen in Admin UI -> PATCHes GitHub issue #101 to open/reopened
    const reopenRes = await fetch(`${base}/api/v1/admin/diagnostics/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ groupKey, status: 'open' })
    })
    assert.equal(reopenRes.status, 200)
    const reopenJson = (await reopenRes.json()) as {
      ok: boolean
      githubSynced?: boolean
      issueNumber?: number
    }
    assert.deepEqual(reopenJson, { ok: true, githubSynced: true, issueNumber: 101 })
    assert.deepEqual(patchCalls[0]?.body, { state: 'open', state_reason: 'reopened' })
    assert.equal(githubIssues.get(101)?.state, 'open')

    // 3. Best-effort resilience: if GitHub PATCH fails (502), local DB still updates and returns 200
    failNextPatch = true
    const ignoreRes = await fetch(`${base}/api/v1/admin/diagnostics/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ groupKey, status: 'ignored' })
    })
    assert.equal(ignoreRes.status, 200)
    const ignoreJson = (await ignoreRes.json()) as {
      ok: boolean
      githubSynced?: boolean
      issueNumber?: number
    }
    assert.deepEqual(ignoreJson, { ok: true, githubSynced: false, issueNumber: 101 })
    assert.deepEqual(patchCalls[1]?.body, { state: 'closed', state_reason: 'not_planned' })

    const listIgnored = (await (
      await fetch(`${base}/api/v1/admin/diagnostics?status=ignored`, {
        headers: { Cookie: cookie }
      })
    ).json()) as { groups: Array<{ groupKey: string; status: string }> }
    assert.equal(listIgnored.groups[0]?.groupKey, groupKey)
  } finally {
    await service.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
