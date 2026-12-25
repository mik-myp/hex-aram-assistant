import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { createCnStatsServer } from '../src/server.ts'

test('admin console auto-generates bootstrap password, authenticates via HttpOnly cookie, archives full diagnostics with Option C gating, and deletes bootstrap file on password change', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hexbuddy-admin-console-'))
  const dbPath = join(dir, 'matches.db')
  const bootstrapFile = join(dir, 'admin-initial-password.txt')
  let githubIssueCreates = 0

  const service = createCnStatsServer(
    {
      host: '127.0.0.1',
      port: 0,
      dbPath,
      outDir: join(dir, 'public'),
      aggregateIntervalMs: 60_000,
      trustProxy: false,
      diagnosticGithubToken: 'test-gh-token',
      adminUsername: 'admin',
      adminBootstrapFile: bootstrapFile,
      uncleanExitIssueThreshold: 3
    },
    {
      githubFetch: async () => {
        githubIssueCreates++
        return Response.json(
          {
            number: 500 + githubIssueCreates,
            html_url: `https://github.com/mik-myp/hex-aram-assistant/issues/${500 + githubIssueCreates}`
          },
          { status: 201 }
        )
      }
    }
  )
  await new Promise<void>((resolve) => service.server.listen(0, '127.0.0.1', () => resolve()))
  const addr = service.server.address()
  assert.ok(addr && typeof addr === 'object')
  const base = `http://127.0.0.1:${addr.port}`

  try {
    // 1. Auto-generated bootstrap password file exists on first boot
    assert.equal(existsSync(bootstrapFile), true)
    const bootstrapText = readFileSync(bootstrapFile, 'utf8')
    const pwdMatch = /^password=(.+)$/m.exec(bootstrapText)
    assert.ok(pwdMatch && pwdMatch[1].length >= 20)
    const initialPassword = pwdMatch[1].trim()

    // 2. Legacy /api/v1/admin/ redirects to standalone React admin SPA /admin/
    const redirectRes = await fetch(`${base}/api/v1/admin/`, { redirect: 'manual' })
    assert.equal(redirectRes.status, 302)
    assert.equal(redirectRes.headers.get('location'), '/admin/')

    // 3. Unauthenticated admin API rejected with 401
    assert.equal((await fetch(`${base}/api/v1/admin/overview`)).status, 401)

    // 4. Option C: unclean-exit with X-HexBuddy-Diag-Archive: 1 archives silently until 3 unique devices hit
    const postDiag = (category: string, installationId: string, header = true) =>
      fetch(`${base}/api/v1/diagnostics/issues`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(header ? { 'X-HexBuddy-Diag-Archive': '1' } : {})
        },
        body: JSON.stringify({
          reportId: randomUUID(),
          installationId,
          kind: 'automatic',
          category,
          version: '1.1.5',
          diagnostics: {
            environment: { platform: 'win32', arch: 'x64', memoryRssMb: 210 },
            runtime: { connectionMode: 'disconnected' },
            summary: { fingerprint: 'a'.repeat(64) },
            recentLogs: [
              '2026-12-25T03:00:00.000Z [BOOT] HexBuddy v1.1.5 ready',
              'at runTesseractPassOnBuffer (C:\\Users\\Alice\\AppData\\Local\\Programs\\HexBuddy\\resources\\app.asar\\out\\main\\index.js:4128:19)'
            ]
          }
        })
      })

    const ue1 = await postDiag('unclean-exit', randomUUID())
    assert.equal(ue1.status, 200)
    const ue1Json = (await ue1.json()) as { archived?: boolean; issueUrl?: string }
    assert.equal(ue1Json.archived, true)
    assert.equal(ue1Json.issueUrl, undefined)
    assert.equal(githubIssueCreates, 0)

    const ue2 = await postDiag('unclean-exit', randomUUID())
    assert.equal(ue2.status, 200)
    assert.equal(githubIssueCreates, 0)

    // 3rd distinct device crosses threshold -> creates GitHub Issue!
    const ue3 = await postDiag('unclean-exit', randomUUID())
    assert.equal(ue3.status, 200)
    const ue3Json = (await ue3.json()) as { issueUrl?: string }
    assert.match(ue3Json.issueUrl ?? '', /issues\/501$/)
    assert.equal(githubIssueCreates, 1)

    // Explicit unhandled-rejection immediately creates GitHub Issue AND archives full logs
    const ur = await postDiag('unhandled-rejection', randomUUID())
    assert.equal(ur.status, 200)
    assert.equal(githubIssueCreates, 2)

    // 5. Login with initial password -> get HttpOnly session cookie
    const loginRes = await fetch(`${base}/api/v1/admin/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: initialPassword })
    })
    assert.equal(loginRes.status, 200)
    const setCookie = loginRes.headers.get('set-cookie') ?? ''
    assert.match(setCookie, /hexbuddy_admin_sid=/)
    assert.match(setCookie, /HttpOnly/)
    const cookie = setCookie.split(';')[0]

    // 6. Query overview, diagnostics list, full archived logs (preserving <app>/out/main/index.js:4128:19 without username!), and update status
    const readOnlyTokenPath = join(dir, 'admin-read-token.txt')
    assert.equal(existsSync(readOnlyTokenPath), true)
    const readOnlyToken = readFileSync(readOnlyTokenPath, 'utf8')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith('#'))
    assert.ok(readOnlyToken && readOnlyToken.startsWith('hb_ro_'))

    // Read-only Bearer token can query GET endpoints (for AI & CLI diagnostics) but is strictly blocked from mutations
    const roOverviewRes = await fetch(`${base}/api/v1/admin/overview?days=7`, {
      headers: { Authorization: `Bearer ${readOnlyToken}` }
    })
    assert.equal(roOverviewRes.status, 200)
    const roWriteAttempt = await fetch(`${base}/api/v1/admin/diagnostics/status`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${readOnlyToken}`
      },
      body: JSON.stringify({ groupKey: 'any', status: 'resolved' })
    })
    assert.equal(roWriteAttempt.status, 401)

    const overview = (await (
      await fetch(`${base}/api/v1/admin/overview?days=7`, { headers: { Cookie: cookie } })
    ).json()) as {
      diagnosticsCounts: { open: number; totalSamples30d: number }
      diagnosticsAnalytics: {
        daily: Array<{ dayKey: string; samples: number }>
        byVersion: Array<{ version: string; openGroups: number; samples: number }>
        byCategory: Array<{ category: string; openGroups: number; samples: number }>
      }
      service: { memoryRssMb: number; uptimeSec: number }
    }
    assert.equal(overview.diagnosticsCounts.open, 2)
    assert.equal(overview.diagnosticsCounts.totalSamples30d, 4)
    assert.equal(overview.diagnosticsAnalytics.daily.length, 7)
    assert.equal(overview.diagnosticsAnalytics.byVersion[0]?.version, '1.1.5')
    assert.ok(overview.service.memoryRssMb > 0)

    const list = (await (
      await fetch(`${base}/api/v1/admin/diagnostics?status=open&version=1.1.5`, {
        headers: { Cookie: cookie }
      })
    ).json()) as {
      availableVersions: string[]
      groups: Array<{ groupKey: string; uniqueClients: number; category: string }>
    }
    assert.deepEqual(list.availableVersions, ['1.1.5'])
    const ueGroup = list.groups.find((g) => g.category === 'unclean-exit')
    assert.ok(ueGroup)
    assert.equal(ueGroup.uniqueClients, 3)

    const detail = (await (
      await fetch(
        `${base}/api/v1/admin/diagnostics/detail?groupKey=${encodeURIComponent(ueGroup.groupKey)}`,
        { headers: { Cookie: cookie } }
      )
    ).json()) as { samples: Array<{ logs: string[] }> }
    assert.equal(detail.samples.length, 3)
    const joinedLogs = detail.samples[0].logs.join('\n')
    assert.match(joinedLogs, /<app>\/out\/main\/index\.js:4128:19/)
    assert.doesNotMatch(joinedLogs, /Alice/)

    const statusUpdate = await fetch(`${base}/api/v1/admin/diagnostics/status`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ groupKey: ueGroup.groupKey, status: 'resolved' })
    })
    assert.equal(statusUpdate.status, 200)

    // 7. Change password -> deletes bootstrap plaintext file and validates new login
    const nextPassword = 'MyNewStrongPassword#2026'
    const chPwd = await fetch(`${base}/api/v1/admin/change-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: cookie },
      body: JSON.stringify({ currentPassword: initialPassword, newPassword: nextPassword })
    })
    assert.equal(chPwd.status, 200)
    assert.equal(existsSync(bootstrapFile), false)

    // Old password rejected, new password accepted
    assert.equal(
      (
        await fetch(`${base}/api/v1/admin/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'admin', password: initialPassword })
        })
      ).status,
      401
    )
    assert.equal(
      (
        await fetch(`${base}/api/v1/admin/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: 'admin', password: nextPassword })
        })
      ).status,
      200
    )
  } finally {
    await service.close()
    rmSync(dir, { recursive: true, force: true })
  }
})
