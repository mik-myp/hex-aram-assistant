import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, it } from 'node:test'
import {
  archiveDiagnosticReport,
  ensureDiagnosticsArchiveTables,
  getDiagnosticGroupDetail
} from '../src/diagnosticsArchive.ts'
import { cleanIssueText, parseIssueReport, type IssueReport } from '../src/issueContent.ts'
import { createCnStatsServer } from '../src/server.ts'

const report = (patch: Partial<IssueReport> = {}): IssueReport => ({
  reportId: randomUUID(),
  installationId: randomUUID(),
  kind: 'manual',
  category: 'user-report',
  version: '1.1.13',
  description: 'HUD 未显示',
  diagnostics: {
    environment: { platform: 'win32', arch: 'x64', memoryRssMb: 123 },
    runtime: { connectionMode: 'disconnected' },
    recentLogs: ['latest-safe-log']
  },
  ...patch
})

describe('diagnostic report validation & sanitization', () => {
  it('validates report identifiers, categories, version and diagnostics before archiving', () => {
    assert(parseIssueReport(report()))
    for (const patch of [
      { reportId: 'not-a-uuid' },
      { installationId: 'invalid' },
      { version: '@everyone' },
      { kind: 'automatic' },
      { category: 'other' },
      { diagnostics: null },
      { description: 42 }
    ]) {
      assert.equal(parseIssueReport({ ...report(), ...patch }), null)
    }
  })

  it('redacts paths, credentials, accounts, IPv4/IPv6 and UUIDs while preserving <app> stack frames', () => {
    const raw = [
      'C:\\Games\\Private\\client.log',
      'at runTesseract (C:\\Users\\Alice\\AppData\\Local\\Programs\\HexBuddy\\resources\\app.asar\\out\\main\\index.js:4128:19)',
      'E:/Users/Alice/log.txt',
      '\\\\nas\\private\\secret.txt',
      '/Users/alice/Library/client.log',
      '/home/alice/private.log',
      'alice@example.com',
      'accountId=12345678 puuid=player-one',
      'server=[2001:db8::1]:443',
      'server=2001:db8:85a3::8a2e:370:7334',
      'token=secret-token ghp_sensitiveToken Bearer abcdef'
    ].join(' | ')
    const clean = cleanIssueText(raw)
    assert.doesNotMatch(
      clean,
      /Alice|Games|private|secret|alice|example\.com|player-one|2001|12345678|secret-token|sensitiveToken|abcdef/
    )
    assert.match(clean, /<app>\/out\/main\/index\.js:4128:19/)
    assert.match(clean, /<redacted-path>/)
    assert.match(clean, /<redacted-account>/)
    assert.match(clean, /<redacted-address>/)
    assert.match(clean, /<redacted-credential>/)
  })
})

describe('server-side SQLite diagnostic archiving (no GitHub Issue sync)', () => {
  it('archives reports once per reportId, deduplicates retries, redacts OCR/screenshot lines, and never stores raw installationId', () => {
    const db = new DatabaseSync(':memory:')
    try {
      ensureDiagnosticsArchiveTables(db)
      const input = report({
        description: 'secret=private-value',
        diagnostics: {
          environment: { platform: 'win32', arch: 'x64', memoryRssMb: 180 },
          recentLogs: [
            'raw_ocr: SECRET-TEXT',
            'screenshot=data:image/png;base64,AAAA',
            '2027-01-02T10:00:00.000Z [MAIN] renderer-crash: main:crashed',
            '😀'.repeat(600)
          ]
        }
      })
      const first = archiveDiagnosticReport(db, input)
      assert.equal(first.duplicate, false)
      assert.equal(first.logsTruncated, true)
      assert.equal(first.totalCount, 1)
      assert.equal(first.uniqueClients, 1)

      const retry = archiveDiagnosticReport(db, input)
      assert.equal(retry.duplicate, true)
      assert.equal(retry.totalCount, 1)
      assert.equal(retry.uniqueClients, 1)

      const stored = JSON.stringify(db.prepare('SELECT * FROM diagnostic_samples').all())
      assert(!stored.includes(input.installationId))
      assert(!stored.includes('SECRET-TEXT'))
      assert(!stored.includes('private-value'))

      const detail = getDiagnosticGroupDetail(db, first.groupKey)
      assert.ok(detail)
      assert.equal(detail.group.issueUrl, null)
      assert.equal(detail.samples.length, 1)
      assert.equal(detail.samples[0].logs.length, 2)
      assert.match(detail.samples[0].logs[0], /renderer-crash/)
    } finally {
      db.close()
    }
  })

  it('groups automatic reports by version and fingerprint and counts distinct devices', () => {
    const db = new DatabaseSync(':memory:')
    try {
      ensureDiagnosticsArchiveTables(db)
      const fp = 'b'.repeat(64)
      const r1 = archiveDiagnosticReport(
        db,
        report({
          kind: 'automatic',
          category: 'renderer-crash',
          diagnostics: { summary: { fingerprint: fp }, recentLogs: ['crash 1'] }
        })
      )
      const r2 = archiveDiagnosticReport(
        db,
        report({
          kind: 'automatic',
          category: 'renderer-crash',
          diagnostics: { summary: { fingerprint: fp }, recentLogs: ['crash 2'] }
        })
      )
      assert.equal(r1.groupKey, r2.groupKey)
      assert.equal(r2.duplicate, false)
      assert.equal(r2.totalCount, 2)
      assert.equal(r2.uniqueClients, 2)
    } finally {
      db.close()
    }
  })
})

describe('diagnostic HTTP ingress is independent of anonymous match contribution', () => {
  it('archives directly to SQLite on its own bounded JSON route, preserves match limits, and enforces per-IP rate limits', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'diagnostic-http-'))
    const service = createCnStatsServer({
      host: '127.0.0.1',
      port: 0,
      dbPath: join(directory, 'matches.db'),
      outDir: join(directory, 'stats'),
      trustProxy: true,
      aggregateIntervalMs: 1_800_000
    })
    try {
      await new Promise<void>((resolve) => service.server.listen(0, '127.0.0.1', resolve))
      const address = service.server.address()
      assert(address && typeof address !== 'string')
      const base = 'http://127.0.0.1:' + address.port
      const post = (payload: unknown, path = '/api/v1/diagnostics/issues') =>
        fetch(base + path, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(5000)
        })
      const input = report({ diagnostics: { recentLogs: ['中'.repeat(10_000)] } })
      const response = await post(input)
      assert.equal(response.status, 200)
      assert.equal(response.headers.get('cache-control'), 'no-store')
      assert.deepEqual(await response.json(), {
        ok: true,
        reportId: input.reportId,
        archived: true,
        duplicate: false,
        logsTruncated: true
      })

      const retryResponse = await post(input)
      assert.equal(retryResponse.status, 200)
      assert.deepEqual(await retryResponse.json(), {
        ok: true,
        reportId: input.reportId,
        archived: true,
        duplicate: true,
        logsTruncated: true
      })

      assert.equal((await post({ ...input, category: 'invalid' })).status, 400)
      assert.equal((await post({ padding: 'x'.repeat(128 * 1024) })).status, 413)
      const streamedStatus = await new Promise<number>((resolve) => {
        const req = request(
          base + '/api/v1/diagnostics/issues',
          { method: 'POST', headers: { 'Content-Type': 'application/json' } },
          (res) => {
            res.resume()
            resolve(res.statusCode ?? 0)
          }
        )
        req.write('x'.repeat(80_000))
        req.end('x'.repeat(80_000))
      })
      assert.equal(streamedStatus, 413)
      assert.equal(
        (await post({ padding: 'x'.repeat(17 * 1024) }, '/api/v1/matches/ingest')).status,
        400
      )
      for (let index = 0; index < 5; index++) await post(input)
      const limited = await post(input)
      assert.equal(limited.status, 429)
      assert.equal(limited.headers.get('retry-after'), '3600')
    } finally {
      await service.close()
      await rm(directory, { recursive: true, force: true })
    }
  })
})
