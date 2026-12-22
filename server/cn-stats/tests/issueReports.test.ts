import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { describe, it } from 'node:test'
import {
  buildIssueContent,
  ISSUE_BODY_LIMIT,
  parseIssueReport,
  type IssueReport
} from '../src/issueContent.ts'
import { IssueReportError, IssueReportGateway } from '../src/issueReports.ts'
import { loadConfig } from '../src/config.ts'
import { createCnStatsServer } from '../src/server.ts'

const issueUrl = 'https://github.com/mik-myp/hex-aram-assistant/issues/123'
const config = { token: 'test-server-only-credential' }
const report = (patch: Partial<IssueReport> = {}): IssueReport => ({
  reportId: randomUUID(),
  installationId: randomUUID(),
  kind: 'manual',
  category: 'user-report',
  version: '1.0.7',
  description: 'HUD 未显示',
  diagnostics: {
    environment: { platform: 'win32', arch: 'x64', memoryRssMb: 123 },
    runtime: { connectionMode: 'disconnected' },
    recentLogs: ['latest-safe-log']
  },
  ...patch
})
const success = () => Response.json({ number: 123, html_url: issueUrl }, { status: 201 })

describe('public diagnostic Issue content', () => {
  it('validates report identifiers, categories, version and diagnostics before delivery', () => {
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

  it('bounds the final escaped UTF-8 body including truncation notice and retains newest logs', () => {
    const content = buildIssueContent(
      report({
        description: '中😀<&>'.repeat(1000),
        diagnostics: {
          recentLogs: Array.from(
            { length: 121 },
            (_, index) => 'log-' + index + ' 中文😀<&>'.repeat(60)
          )
        }
      })
    )
    assert(Buffer.byteLength(content.body) <= ISSUE_BODY_LIMIT)
    assert.equal(content.logsTruncated, true)
    assert.match(content.body, /已截断／省略/)
    assert.match(content.body, /log-120/)
    assert.doesNotMatch(content.body, /log-0 /)
    assert.doesNotMatch(content.body, /�/)
    for (let budget = 350; budget < 3000; budget += 37) {
      const result = buildIssueContent(
        report({ diagnostics: { recentLogs: ['<&'.repeat(1200), 'newest'] } }),
        budget
      )
      assert(Buffer.byteLength(result.body) <= budget)
    }
  })

  it('retains champion-select evidence ahead of newer oversized live logs', () => {
    const content = buildIssueContent(
      report({
        diagnostics: {
          recentLogs: [
            '2026-12-19T10:00:00.000Z [LCU] ChampSelect roster benchEnabled=true benchCount=2',
            '2026-12-19T10:01:00.000Z [HUD-CHAMP] render mode=supported elements=0 onscreen=0',
            ...Array.from(
              { length: 75 },
              (_, index) =>
                `2026-12-19T10:02:00.000Z [PERF] ${index} ${'较长的无关局内性能日志'.repeat(130)}`
            )
          ]
        }
      })
    )
    assert(Buffer.byteLength(content.body) <= ISSUE_BODY_LIMIT)
    assert(content.body.includes('benchCount=2'))
    assert(content.body.includes('elements=0'))
    assert.equal(content.logsTruncated, true)
  })

  it('includes troubleshooting summary fields and compacts repetitive PERF blobs without leaking private preferences', () => {
    const perfLine = (sec: number) =>
      `2026-12-22T14:00:00.000Z [PERF] ${JSON.stringify({
        elapsedSeconds: sec,
        hudWindowMode: 'hidden',
        gdiCaptureCount: sec,
        gdiAvgMs: 10.3,
        gdiP95Ms: 12,
        gdiMaxMs: 195,
        winrtOcrCount: sec,
        winrtAvgMs: 18,
        winrtP95Ms: 35,
        eventLoopLagP95Ms: 21.2,
        eventLoopLagMaxMs: 252.8,
        recent60sCounts: { gdiCaptureCount: 4, winrtOcrCount: 4 }
      })}`
    const content = buildIssueContent(
      report({
        diagnostics: {
          distribution: 'setup-or-development',
          environment: {
            platform: 'win32',
            arch: 'x64',
            memoryRssMb: 203,
            displays: [{ width: 1920, height: 1440, scalePercent: 100, displayFrequency: 380 }]
          },
          runtime: {
            isSelfElevated: true,
            leagueElevatedMismatch: false,
            exclusiveFullscreenSuspected: false,
            connectionMode: 'live-in-game',
            trackedWindowSummary: 'game 1920x1440 @(0,0)',
            cnSkillTimelineSummary: 'status=no-skill-events'
          },
          ocrTelemetry: {
            iconFastHit: 29,
            lastIconShadow: 'matched=2/3 best=0.97 probe=0.97@s1.26,dx+0.00,dy-0.18 1920x1440',
            tesseractLangSource: 'unused'
          },
          perfTelemetry: {
            gdiMaxMs: 195,
            eventLoopLagMaxMs: 252.8,
            winrtP95Ms: 35
          },
          preferences: {
            hudScale: 1,
            hudDensity: 'detailed',
            autoHideDuringCombat: true,
            name: 'PRIVATE-PREF'
          },
          recentLogs: [
            '2026-12-22T14:00:01.000Z [OCR] offer-detected slots=3/3 elapsed=33ms iconHits=3 conf=0.934',
            ...Array.from({ length: 15 }, (_, idx) => perfLine((idx + 1) * 60))
          ]
        }
      })
    )
    assert(content.body.includes('displaysSummary: 1920x1440 100% 380Hz'))
    assert(content.body.includes('distribution: setup-or-development'))
    assert(content.body.includes('isSelfElevated: true'))
    assert(content.body.includes('trackedWindowSummary: game 1920x1440'))
    assert(content.body.includes('gdiMaxMs: 195'))
    assert(content.body.includes('eventLoopLagMaxMs: 252.8'))
    assert(content.body.includes('lastIconShadow: matched=2/3'))
    assert(content.body.includes('cnSkillTimelineSummary: status=no-skill-events'))
    assert(
      content.body.includes('preferences: hudDensity=detailed hudScale=1 autoHideDuringCombat=true')
    )
    assert(content.body.includes('offer-detected slots=3/3'))
    assert(content.body.includes('elapsed=900s'))
    assert(!content.body.includes('PRIVATE-PREF'))
  })

  it('marks per-line and client-side truncation and safely renders hostile descriptions and logs', () => {
    const input = report({
      description: '</code></pre>@maintainer <img src=x>\nsecret=private-value ghp_sensitiveToken',
      diagnostics: {
        screenshot: 'PRIVATE-IMAGE',
        rawOcr: 'PRIVATE-OCR',
        preferences: { name: 'PRIVATE-PREF' },
        environment: { platform: 'win32', puuid: 'PRIVATE-ID' },
        recentLogs: [
          'raw_ocr: SECRET-TEXT',
          'C:\\Users\\Alice\\app token=hidden https://host.test?q=secret Bearer abcdef',
          '😀'.repeat(900)
        ]
      }
    })
    const result = buildIssueContent(input)
    assert.equal(result.logsTruncated, true)
    assert.doesNotMatch(
      result.body,
      /PRIVATE-|SECRET-TEXT|Alice|hidden|abcdef|sensitiveToken|private-value|<img|@maintainer/
    )
    assert.match(result.body, /&lt;img/)
    assert.equal(
      buildIssueContent(report({ diagnostics: { logsTruncated: true } })).logsTruncated,
      true
    )
    assert.equal(buildIssueContent(report()).logsTruncated, false)
  })

  it('redacts free-form account details, email, IPv6 and arbitrary platform paths again on the server', () => {
    const description = [
      'C:\\Games\\Private\\client.log',
      'E:/Users/Alice/log.txt',
      '\\\\nas\\private\\secret.txt',
      '/Users/alice/Library/client.log',
      '/home/alice/private.log',
      'alice@example.com',
      'accountId=12345678 puuid=player-one',
      'server=[2001:db8::1]:443',
      'server=2001:db8:85a3::8a2e:370:7334',
      'token=secret-token'
    ].join(' | ')
    const content = buildIssueContent(
      report({ description, diagnostics: { recentLogs: [description] } })
    )
    assert.doesNotMatch(
      content.body,
      /Alice|Games|private|secret|alice|example\.com|player-one|2001|12345678|secret-token/
    )
    assert.match(content.body, /&lt;redacted-path&gt;/)
    assert.match(content.body, /&lt;redacted-account&gt;/)
    assert.match(content.body, /&lt;redacted-address&gt;/)
  })
})

describe('server-owned GitHub credential and durable diagnostic receipts', () => {
  it('creates an Issue once, preserves its truncation flag on retry, and does not store logs or installation UUID', async () => {
    const db = new DatabaseSync(':memory:'),
      calls: Array<{ url: string; init?: RequestInit }> = []
    try {
      const gateway = new IssueReportGateway(db, config, async (url, init) => {
        calls.push({ url: String(url), init })
        return success()
      })
      const input = report({
        diagnostics: { logsTruncated: true, recentLogs: ['PRIVATE-LOG-CONTENT'] }
      })
      assert.deepEqual(await gateway.submit(input), {
        issueUrl,
        duplicate: false,
        logsTruncated: true
      })
      assert.deepEqual(await gateway.submit(input), {
        issueUrl,
        duplicate: true,
        logsTruncated: true
      })
      assert.equal(calls.length, 1)
      assert.equal(calls[0].url, 'https://api.github.com/repos/mik-myp/hex-aram-assistant/issues')
      assert.equal(calls[0].init?.redirect, 'error')
      assert.equal(
        new Headers(calls[0].init?.headers).get('authorization'),
        'Bearer ' + config.token
      )
      const stored = JSON.stringify(db.prepare('SELECT * FROM diagnostic_receipts').all())
      assert(!stored.includes(input.installationId))
      assert(!stored.includes('PRIVATE-LOG-CONTENT'))
      assert(!stored.includes(config.token))
      await assert.rejects(
        gateway.submit({ ...input, installationId: randomUUID() }),
        (error: unknown) => error instanceof IssueReportError && error.status === 400
      )
    } finally {
      db.close()
    }
  })

  it('serializes concurrent identical faults and merges new reports without creating comment spam', async () => {
    const db = new DatabaseSync(':memory:')
    let mutations = 0
    try {
      const gateway = new IssueReportGateway(db, config, async () => {
        mutations++
        await Promise.resolve()
        return success()
      })
      const first = report({ kind: 'automatic', category: 'renderer-crash' })
      const second = report({ kind: 'automatic', category: 'renderer-crash' })
      const results = await Promise.all([gateway.submit(first), gateway.submit(second)])
      await gateway.submit(first)
      assert.equal(mutations, 1)
      assert.deepEqual(results[1], { issueUrl, duplicate: true, logsTruncated: true })
      assert.equal(db.prepare('SELECT count(*) n FROM diagnostic_receipts').get()?.n, 2)
    } finally {
      db.close()
    }
  })

  it('applies persistent global hourly quotas across gateway instances', async () => {
    const db = new DatabaseSync(':memory:')
    try {
      let calls = 0
      const gateways = [0, 1].map(
        () =>
          new IssueReportGateway(db, config, async () => {
            calls++
            return success()
          })
      )
      for (let index = 0; index < 30; index++)
        await gateways[index % gateways.length].submit(report())
      await assert.rejects(
        gateways[0].submit(report()),
        (error: unknown) => error instanceof IssueReportError && error.status === 429
      )
      assert.equal(calls, 30)
    } finally {
      db.close()
    }
  })

  it('recovers a lost GitHub create response from its private request marker instead of double posting', async () => {
    const db = new DatabaseSync(':memory:'),
      input = report()
    let calls = 0,
      createdBody = ''
    try {
      const gateway = new IssueReportGateway(db, config, async (_url, init) => {
        calls++
        if (init?.method === 'POST') {
          createdBody = JSON.parse(String(init.body)).body
          throw new Error('connection lost')
        }
        return Response.json([{ number: 123, html_url: issueUrl, body: createdBody }])
      })
      await assert.rejects(gateway.submit(input))
      assert.deepEqual(await gateway.submit(input), {
        issueUrl,
        duplicate: true,
        logsTruncated: false
      })
      assert.equal(calls, 2)
      assert.equal(db.prepare('SELECT count(*) n FROM diagnostic_attempts').get()?.n, 0)
    } finally {
      db.close()
    }
  })

  it('does not retry Issue creation after GitHub 422 abuse or validation rejection', async () => {
    const db = new DatabaseSync(':memory:'),
      bodies: string[] = []
    let now = Date.now()
    try {
      const gateway = new IssueReportGateway(
        db,
        config,
        async (_url, init) => {
          bodies.push(JSON.parse(String(init?.body)).body)
          return new Response(null, { status: 422, headers: { 'Retry-After': '61' } })
        },
        () => now
      )
      const input = report({ description: 'DETAILS' })
      await assert.rejects(
        gateway.submit(input),
        (error: unknown) =>
          error instanceof IssueReportError && error.status === 503 && error.retryAfter === 61
      )
      assert.equal(bodies.length, 1)
      assert(bodies[0].includes('DETAILS'))
      assert.equal(db.prepare('SELECT count(*) n FROM diagnostic_attempts').get()?.n, 0)
      now += 3_601_000
      const retry = new IssueReportGateway(
        db,
        config,
        async (_url, init) => {
          bodies.push(JSON.parse(String(init?.body)).body)
          return success()
        },
        () => now
      )
      assert.deepEqual(await retry.submit(input), {
        issueUrl,
        duplicate: false,
        logsTruncated: false
      })
      assert.equal(bodies.length, 2)
      assert.equal(bodies[0], bodies[1])
    } finally {
      db.close()
    }
  })

  it('follows GitHub Link pagination while recovering an uncertain create without posting again', async () => {
    const db = new DatabaseSync(':memory:'),
      input = report()
    let calls = 0,
      createdBody = ''
    try {
      const gateway = new IssueReportGateway(db, config, async (url, init) => {
        calls++
        if (init?.method === 'POST') {
          createdBody = JSON.parse(String(init.body)).body
          throw new Error('connection lost')
        }
        if (String(url).includes('&page=1'))
          return Response.json(
            [
              {
                number: 122,
                html_url: 'https://github.com/mik-myp/hex-aram-assistant/issues/122',
                body: 'other'
              }
            ],
            {
              headers: {
                link: '<https://api.github.com/repos/mik-myp/hex-aram-assistant/issues?page=2>; rel="next"'
              }
            }
          )
        return Response.json([{ number: 123, html_url: issueUrl, body: createdBody }])
      })
      await assert.rejects(gateway.submit(input))
      assert.deepEqual(await gateway.submit(input), {
        issueUrl,
        duplicate: true,
        logsTruncated: false
      })
      assert.equal(calls, 3)
    } finally {
      db.close()
    }
  })

  it('enforces persistent client and global quotas and GitHub Retry-After without echoing upstream details', async () => {
    const db = new DatabaseSync(':memory:')
    let calls = 0,
      now = Date.now()
    try {
      const gateway = new IssueReportGateway(
        db,
        config,
        async () => {
          calls++
          return success()
        },
        () => now
      )
      const installationId = randomUUID()
      for (let index = 0; index < 3; index++) await gateway.submit(report({ installationId }))
      await assert.rejects(
        gateway.submit(report({ installationId })),
        (error: unknown) => error instanceof IssueReportError && error.status === 429
      )
      assert.equal(calls, 3)
      now += 86_400_000
      await gateway.submit(report({ installationId }))
      const limited = new IssueReportGateway(
        db,
        config,
        async () => {
          calls++
          return new Response('SENSITIVE-UPSTREAM-TOKEN', {
            status: 403,
            headers: { 'Retry-After': '100' }
          })
        },
        () => now
      )
      await assert.rejects(limited.submit(report()), /Diagnostic reporting unavailable/)
      const previous = calls
      await assert.rejects(
        limited.submit(report()),
        (error: unknown) =>
          error instanceof IssueReportError && error.status === 429 && error.retryAfter === 100
      )
      assert.equal(calls, previous)
      now += 101_000
      const global = new IssueReportGateway(
        db,
        config,
        async () => success(),
        () => now
      )
      const globalDb = new DatabaseSync(':memory:')
      try {
        const isolatedGlobal = new IssueReportGateway(
          globalDb,
          config,
          async () => success(),
          () => now
        )
        for (let index = 0; index < 30; index++) await isolatedGlobal.submit(report())
        await assert.rejects(
          isolatedGlobal.submit(report()),
          (error: unknown) => error instanceof IssueReportError && error.status === 429
        )
      } finally {
        globalDb.close()
      }
      await global.submit(report())
    } finally {
      db.close()
    }
  })

  it('refuses missing credentials and untrusted Issue URLs', async () => {
    const db = new DatabaseSync(':memory:')
    try {
      await assert.rejects(new IssueReportGateway(db, {}).submit(report()), /unavailable/)
      const gateway = new IssueReportGateway(db, config, async () =>
        Response.json({ number: 123, html_url: issueUrl + '/../../malicious' }, { status: 201 })
      )
      await assert.rejects(gateway.submit(report()), /unavailable/)
      assert.equal(db.prepare('SELECT count(*) n FROM diagnostic_receipts').get()?.n, 0)
      assert.equal(
        loadConfig({ DIAGNOSTICS_GITHUB_TOKEN: '  test-only  ' }).diagnosticGithubToken,
        'test-only'
      )
    } finally {
      db.close()
    }
  })

  it('loads a Docker Compose-mounted secret file without ever logging its value', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'diagnostic-token-')),
      token = 'file-only-credential-never-log'
    const previous = process.env.DIAGNOSTICS_GITHUB_TOKEN
    try {
      delete process.env.DIAGNOSTICS_GITHUB_TOKEN
      await writeFile(join(directory, 'token'), token)
      assert.equal(
        loadConfig({ DIAGNOSTICS_GITHUB_TOKEN_FILE: join(directory, 'token') })
          .diagnosticGithubToken,
        token
      )
      assert.equal(
        loadConfig({
          DIAGNOSTICS_GITHUB_TOKEN: 'legacy-fallback',
          DIAGNOSTICS_GITHUB_TOKEN_FILE: join(directory, 'missing')
        }).diagnosticGithubToken,
        undefined
      )
      const unconfigured = loadConfig({ DIAGNOSTICS_GITHUB_TOKEN_FILE: join(directory, 'missing') })
      assert.equal(unconfigured.diagnosticGithubToken, undefined)
      assert(!JSON.stringify(unconfigured).includes(token))
      assert((await readFile(join(directory, 'token'), 'utf8')).includes(token))
    } finally {
      if (previous === undefined) delete process.env.DIAGNOSTICS_GITHUB_TOKEN
      else process.env.DIAGNOSTICS_GITHUB_TOKEN = previous
      await rm(directory, { recursive: true, force: true })
    }
  })

  it('takes precedence over and fails closed instead of falling back from an unreadable secret file', async () => {
    const env = {
      DIAGNOSTICS_GITHUB_TOKEN: 'unsafe-env-token',
      DIAGNOSTICS_GITHUB_TOKEN_FILE: '/nonexistent/diagnostics-secret'
    }
    assert.equal(loadConfig(env).diagnosticGithubToken, undefined)
  })
})

describe('diagnostic HTTP ingress is independent of anonymous match contribution', () => {
  it('uses its own bounded JSON route, returns a matching receipt and preserves the existing match limit', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'diagnostic-http-'))
    let calls = 0
    const service = createCnStatsServer(
      {
        host: '127.0.0.1',
        port: 0,
        dbPath: join(directory, 'matches.db'),
        outDir: join(directory, 'stats'),
        trustProxy: true,
        aggregateIntervalMs: 1_800_000,
        diagnosticGithubToken: config.token
      },
      {
        githubFetch: async () => {
          calls++
          return success()
        }
      }
    )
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
        issueUrl,
        duplicate: false,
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
      assert.equal(calls, 1)
      for (let index = 0; index < 6; index++) await post(input)
      const limited = await post(input)
      assert.equal(limited.status, 429)
      assert.equal(limited.headers.get('retry-after'), '3600')
    } finally {
      await service.close()
      await rm(directory, { recursive: true, force: true })
    }
  })
})
