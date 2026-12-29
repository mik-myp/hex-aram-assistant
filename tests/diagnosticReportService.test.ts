import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  diagnosticReportFingerprint,
  DiagnosticReportService
} from '../src/main/diagnostics/diagnosticReportService'
import { queryUnbiasedInterruptTimeMsWithApi } from '../src/main/game/win32Native'
import {
  DIAGNOSTIC_REPORT_ENDPOINT,
  DIAGNOSTIC_REPORT_FLUSH_INTERVAL_MS,
  sanitizeDiagnosticReportDiagnostics,
  sanitizeDiagnosticReportText
} from '../src/shared/diagnosticReports'

const directories: string[] = []
const services: DiagnosticReportService[] = []
const issueUrl = 'https://github.com/mik-myp/hex-aram-assistant/issues/42'

afterEach(() => {
  services.splice(0).forEach((service) => service.stop())
  directories.splice(0).forEach((directory) => rmSync(directory, { recursive: true, force: true }))
  vi.useRealTimers()
})

function makeService(
  options: {
    directory?: string
    enabled?: boolean
    blocked?: boolean
    version?: string
    now?: number
    systemBootAt?: () => number | null
    unbiasedUptimeMs?: () => number | null
  } = {}
) {
  const directory = options.directory ?? mkdtempSync(join(tmpdir(), 'hexbuddy-reports-'))
  if (!directories.includes(directory)) directories.push(directory)
  const state = {
    enabled: options.enabled ?? true,
    blocked: options.blocked ?? false,
    now: options.now ?? 1_800_000_000_000,
    version: options.version ?? '1.0.7',
    diagnostics: {
      environment: { platform: 'win32', arch: 'x64', memoryRssMb: 123 },
      runtime: {
        connectionMode: 'lcu',
        ocrEngineSummary: 'WinRT 就绪',
        datasetSummary: '旧会话数据集'
      },
      recentLogs: ['旧会话日志']
    } as Record<string, unknown>
  }
  const fetcher = vi.fn<typeof fetch>(async (_input, init) => {
    const payload = JSON.parse(String(init?.body)) as { reportId: string }
    return Response.json({
      ok: true,
      reportId: payload.reportId,
      issueUrl,
      duplicate: false,
      logsTruncated: false
    })
  })
  const log = vi.fn<(message: string) => void>()
  const buildDiagnostics = vi.fn(async () => state.diagnostics)
  const service = new DiagnosticReportService({
    directory: () => directory,
    version: () => state.version,
    automaticEnabled: () => state.enabled,
    networkBlocked: () => state.blocked,
    buildDiagnostics,
    log,
    fetcher,
    now: () => state.now,
    ...(options.systemBootAt ? { systemBootAt: options.systemBootAt } : {}),
    ...(options.unbiasedUptimeMs ? { unbiasedUptimeMs: options.unbiasedUptimeMs } : {})
  })
  services.push(service)
  return { service, state, fetcher, log, buildDiagnostics, directory }
}

function requestBody(
  fetcher: ReturnType<typeof makeService>['fetcher'],
  index = 0
): Record<string, unknown> {
  return JSON.parse(String(fetcher.mock.calls[index][1]?.body)) as Record<string, unknown>
}

describe('诊断报告脱敏白名单', () => {
  it('preserves selection evidence when log byte budgets trim an oversized live tail', () => {
    const diagnostics = sanitizeDiagnosticReportDiagnostics({
      recentLogs: [
        '2026-12-19T10:00:00.000Z [LCU] ChampSelect roster benchEnabled=true benchCount=2',
        '2026-12-19T10:01:00.000Z [HUD-CHAMP] render mode=supported elements=0 onscreen=0',
        ...Array.from(
          { length: 70 },
          (_, index) =>
            `2026-12-19T10:02:00.000Z [PERF] ${index} ${'large live diagnostic'.repeat(100)}`
        )
      ]
    })
    expect(diagnostics.recentLogs[0]).toContain('benchCount=2')
    expect(diagnostics.recentLogs[1]).toContain('elements=0')
    expect(diagnostics.recentLogs.length).toBeLessThan(72)
  })

  it('仅保留已知摘要和有限数值，去除截图、OCR 原文与任意账号字段', () => {
    const diagnostics = sanitizeDiagnosticReportDiagnostics({
      environment: { platform: 'win32', arch: 'x64', memoryRssMb: 125, username: 'alice' },
      runtime: {
        connectionMode: 'lcu',
        ocrEngineSummary: '正常',
        datasetSummary: '可用',
        puuid: 'private'
      },
      summary: { fingerprint: 'a'.repeat(64), accountId: 123 },
      ocrTelemetry: { winrtHits: 3, winrtAttempts: Infinity, text: 'OCR_SECRET' },
      perfTelemetry: { gdiCaptureCount: 2, eventLoopLagP95Ms: -1, secret: 'TOKEN' },
      screenshot: 'IMAGE_SECRET',
      ocrText: 'OCR_SECRET',
      recentLogs: [
        '启动正常',
        'ocrText=OCR_SECRET',
        'screenshot=data:image/png;base64,IMAGE_SECRET'
      ]
    })
    expect(diagnostics.ocrTelemetry).toEqual({ winrtHits: 3 })
    expect(diagnostics.perfTelemetry).toEqual({ gdiCaptureCount: 2 })
    expect(diagnostics.recentLogs).toEqual(['启动正常'])
    expect(JSON.stringify(diagnostics)).not.toMatch(
      /alice|private|OCR_SECRET|IMAGE_SECRET|TOKEN|accountId/
    )
  })

  it('retains sanitized display/elevation/window/pref diagnostics and compacts repetitive PERF blobs to preserve event logs', () => {
    const perfLine = (sec: number) =>
      `2026-12-22T14:00:00.000Z [PERF] ${JSON.stringify({
        elapsedSeconds: sec,
        hudWindowMode: 'compact-bar',
        gdiCaptureCount: sec,
        gdiAvgMs: 10.4,
        gdiP95Ms: 12,
        gdiMaxMs: 19,
        winrtOcrCount: sec,
        winrtAvgMs: 18,
        winrtP95Ms: 32,
        eventLoopLagP95Ms: 21.2,
        eventLoopLagMaxMs: 142.3,
        recent60sCounts: { gdiCaptureCount: 8, winrtOcrCount: 8 }
      })}`
    const diagnostics = sanitizeDiagnosticReportDiagnostics({
      distribution: 'setup-or-development',
      environment: {
        platform: 'win32',
        arch: 'x64',
        memoryRssMb: 210,
        displays: [{ width: 1920, height: 1440, scalePercent: 100, displayFrequency: 380 }]
      },
      runtime: {
        isSelfElevated: true,
        leagueElevatedMismatch: false,
        exclusiveFullscreenSuspected: false,
        connectionMode: 'live-in-game',
        trackedWindowSummary: 'game 1920x1440 @(0,0)',
        ocrEngineSummary: 'GDI + WinRT',
        datasetSummary: '16.24',
        cnSkillTimelineSummary: 'status=no-skill-events'
      },
      ocrTelemetry: {
        iconFastHit: 29,
        lastIconShadow: 'matched=2/3 best=0.97 probe=0.97@s1.26,dx+0.00,dy-0.18 1920x1440'
      },
      perfTelemetry: { gdiMaxMs: 19, eventLoopLagMaxMs: 142.3 },
      preferences: {
        hudScale: 1,
        hudDensity: 'detailed',
        badgePosition: 'top',
        ocrEngineMode: 'auto',
        autoHideDuringCombat: true,
        unknownSecret: 'PRIVATE-PREF'
      },
      recentLogs: [
        '2026-12-22T14:00:01.000Z [OCR] offer-detected slots=3/3 elapsed=33ms iconHits=3 conf=0.934',
        ...Array.from({ length: 12 }, (_, idx) => perfLine((idx + 1) * 60)),
        '2026-12-22T14:15:00.000Z [HUD] shown -> hidden reason=combat-auto-hide'
      ]
    })
    expect(diagnostics.environment).toMatchObject({
      distribution: 'setup-or-development',
      displaysSummary: '1920x1440 100% 380Hz',
      memoryRssMb: 210
    })
    expect(diagnostics.runtime).toMatchObject({
      isSelfElevated: true,
      leagueElevatedMismatch: false,
      exclusiveFullscreenSuspected: false,
      trackedWindowSummary: 'game 1920x1440 @(0,0)',
      cnSkillTimelineSummary: 'status=no-skill-events'
    })
    expect(diagnostics.preferences).toEqual({
      hudScale: 1,
      hudDensity: 'detailed',
      badgePosition: 'top',
      ocrEngineMode: 'auto',
      autoHideDuringCombat: true
    })
    expect(JSON.stringify(diagnostics)).not.toContain('PRIVATE-PREF')
    expect(diagnostics.recentLogs.filter((l) => l.includes('[PERF]'))).toHaveLength(2)
    expect(diagnostics.recentLogs.some((l) => l.includes('offer-detected'))).toBe(true)
    expect(diagnostics.recentLogs.some((l) => l.includes('combat-auto-hide'))).toBe(true)
    expect(diagnostics.recentLogs.some((l) => l.includes('elapsed=720s'))).toBe(true)
  })

  it('完整隐藏路径、凭据、账号、安装标识和 URL', () => {
    const secret = [
      'C:\\Users\\alice\\AppData\\secret.log',
      'D:/Games/Private/client.log',
      '\\\\nas\\alice\\log.txt',
      '/Users/alice/Library/secret.log',
      '/tmp/private/log.txt',
      'https://example.com/private?token=hidden',
      'Bearer secret-token',
      'Basic c2VjcmV0',
      'username=alice accountId=123 puuid=player riotId=Alice#123',
      'cookie=session=private authorization=hidden token=secret',
      'alice@example.com',
      '550e8400-e29b-41d4-a716-446655440000'
    ].join('\n')
    const clean = sanitizeDiagnosticReportText(secret, 8000)
    expect(clean).not.toMatch(
      /alice|secret|private|hidden|example|c2VjcmV0|player|550e8400|D:\/|C:|nas/i
    )
  })
})

describe('DiagnosticReportService 授权与手动快照', () => {
  it('首次启动与正常退出后重启不会排队异常退出报告', async () => {
    const context = makeService()
    await context.service.init()
    expect(context.service.status().pendingCount).toBe(0)
    expect(existsSync(join(context.directory, 'session.json'))).toBe(true)
    await context.service.flush()
    expect(context.fetcher).not.toHaveBeenCalled()
    context.service.stop()
    expect(existsSync(join(context.directory, 'session.json'))).toBe(false)
    const restarted = makeService({ directory: context.directory })
    await restarted.service.init()
    expect(restarted.service.status().pendingCount).toBe(0)
    await restarted.service.flush()
    expect(restarted.fetcher).not.toHaveBeenCalled()
  })

  it('仅在上次进程异常退出且仍有恢复标记时排队异常退出报告', async () => {
    const previous = makeService()
    await previous.service.init()
    const marker = readFileSync(join(previous.directory, 'session.json'), 'utf8')
    const restarted = makeService({ directory: previous.directory })
    await restarted.service.init()
    expect(restarted.service.status().automaticPendingCount).toBe(1)
    await restarted.service.flush()
    expect(requestBody(restarted.fetcher).category).toBe('unclean-exit')
    expect(marker).toContain('"automaticConsent":true')
  })

  it('闪退前已捕获的故障只恢复一次，不再叠加异常退出报告', async () => {
    const previous = makeService({ blocked: true })
    await previous.service.init()
    previous.state.blocked = true
    previous.service.capture('uncaught-exception', new Error('fixture crash'))
    await previous.service.flush()
    const restarted = makeService({ directory: previous.directory })
    await restarted.service.init()
    expect(restarted.service.status().automaticPendingCount).toBe(1)
    await restarted.service.flush()
    expect(restarted.fetcher).toHaveBeenCalledOnce()
    expect(requestBody(restarted.fetcher).category).toBe('uncaught-exception')
  })

  it('离线队列中的重复崩溃继续复用原故障，不生成额外异常退出 Issue', async () => {
    const first = makeService({ blocked: true })
    await first.service.init()
    first.service.capture('renderer-crash', 'same renderer failure')
    const second = makeService({ directory: first.directory, blocked: true })
    await second.service.init()
    second.service.capture('renderer-crash', 'same renderer failure')
    const third = makeService({ directory: first.directory, blocked: true })
    await third.service.init()
    expect(third.service.status()).toMatchObject({ pendingCount: 1, automaticPendingCount: 1 })
    expect(third.fetcher).not.toHaveBeenCalled()
  })

  it('定期刷新运行摘要不会覆盖离线故障的日志与去重指纹，恢复联网仍发送原始快照', async () => {
    vi.useFakeTimers()
    const previous = makeService({ blocked: true })
    await previous.service.init()
    previous.service.capture('renderer-crash', 'offline-renderer-failure')
    previous.state.diagnostics = {
      runtime: { datasetSummary: '恢复后的运行摘要' },
      recentLogs: ['恢复后的常规日志']
    }
    await vi.advanceTimersByTimeAsync(DIAGNOSTIC_REPORT_FLUSH_INTERVAL_MS)
    previous.service.capture('renderer-crash', 'offline-renderer-failure')
    expect(previous.service.status().automaticPendingCount).toBe(1)
    previous.state.blocked = false
    await previous.service.flush()
    const payload = requestBody(previous.fetcher)
    expect(payload.category).toBe('renderer-crash')
    expect(payload.diagnostics).toMatchObject({
      summary: {
        fingerprint: diagnosticReportFingerprint('renderer-crash', 'offline-renderer-failure')
      },
      recentLogs: ['旧会话日志', 'renderer-crash: offline-renderer-failure']
    })
    expect(JSON.stringify(payload.diagnostics)).not.toContain('恢复后')
  })

  it('撤销自动授权会删除自动待发报告，但保留单独授权的手动报告', async () => {
    const context = makeService({ enabled: false, blocked: true })
    await context.service.init()
    context.state.enabled = true
    await context.service.preferencesChanged()
    context.service.capture('renderer-crash', 'crash fixture')
    const preview = await context.service.preview('手动确认的故障')
    expect(
      await context.service.submitManual({ reportId: preview.reportId, consent: true })
    ).toMatchObject({ ok: false, queued: true })
    expect(context.service.status()).toMatchObject({ pendingCount: 2, automaticPendingCount: 1 })
    context.state.enabled = false
    await context.service.preferencesChanged()
    expect(context.service.status()).toMatchObject({ pendingCount: 1, automaticPendingCount: 0 })
    context.state.blocked = false
    await context.service.flush()
    expect(context.fetcher).toHaveBeenCalledOnce()
    expect(requestBody(context.fetcher).category).toBe('user-report')
  })

  it('预览只存内存，明确确认后仅发送当时快照，安装标识不进入公开状态', async () => {
    const context = makeService({ enabled: false })
    await context.service.init()
    const preview = await context.service.preview('画面异常')
    expect(preview.reportId).toMatch(/^[0-9a-f-]{36}$/)
    expect(Object.isFrozen(preview.diagnostics)).toBe(true)
    expect(context.service.status().pendingCount).toBe(0)
    expect(context.fetcher).not.toHaveBeenCalled()
    expect(
      readdirSync(context.directory)
        .map((name) => readFileSync(join(context.directory, name), 'utf8'))
        .join('')
    ).not.toContain('画面异常')
    context.state.diagnostics = { recentLogs: ['新日志不能混进预览'] }
    expect(
      await context.service.submitManual({
        reportId: preview.reportId,
        consent: false
      } as unknown as { reportId: string; consent: true })
    ).toMatchObject({ ok: false })
    const result = await context.service.submitManual({ reportId: preview.reportId, consent: true })
    expect(result).toMatchObject({ ok: true, issueUrl })
    const body = requestBody(context.fetcher)
    expect(body).toMatchObject({
      reportId: preview.reportId,
      kind: 'manual',
      category: 'user-report',
      description: '画面异常'
    })
    expect(JSON.stringify(body.diagnostics)).toContain('旧会话日志')
    expect(JSON.stringify(body.diagnostics)).not.toContain('新日志')
    expect(body.installationId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
    )
    expect(
      JSON.stringify({ preview, status: context.service.status(), logs: context.log.mock.calls })
    ).not.toContain(body.installationId)
    expect(context.fetcher.mock.calls[0]).toMatchObject([
      DIAGNOSTIC_REPORT_ENDPOINT,
      { method: 'POST', redirect: 'error', credentials: 'omit' }
    ])
    expect(new Headers(context.fetcher.mock.calls[0][1]?.headers).has('Authorization')).toBe(false)
    expect(context.service.status()).toMatchObject({
      pendingCount: 0,
      lastIssueUrl: issueUrl,
      lastSubmittedAt: context.state.now,
      isSending: false
    })
  })

  it('跨版本升级替换旧进程时忽略旧版 unclean-exit 标记，但保留已捕获的真实崩溃', async () => {
    const previous = makeService({ version: '1.0.8' })
    await previous.service.init()
    expect(existsSync(join(previous.directory, 'session.json'))).toBe(true)

    const upgraded = makeService({ directory: previous.directory, version: '1.0.9' })
    await upgraded.service.init()
    expect(upgraded.service.status().automaticPendingCount).toBe(0)
    await upgraded.service.flush()
    expect(upgraded.fetcher).not.toHaveBeenCalled()

    const crashBeforeUpgrade = makeService({ version: '1.0.8', blocked: true })
    await crashBeforeUpgrade.service.init()
    crashBeforeUpgrade.service.capture('renderer-crash', 'upgrade-preserved-crash')
    const afterUpgrade = makeService({ directory: crashBeforeUpgrade.directory, version: '1.0.9' })
    await afterUpgrade.service.init()
    expect(afterUpgrade.service.status().automaticPendingCount).toBe(1)
    await afterUpgrade.service.flush()
    expect(afterUpgrade.fetcher).toHaveBeenCalledOnce()
    expect(requestBody(afterUpgrade.fetcher)).toMatchObject({
      category: 'renderer-crash',
      version: '1.0.8'
    })
  })

  it('系统关机重启前的残留 unclean-exit 标记不再误报，同一次开机内的异常退出仍正常上报', async () => {
    const firstBoot = 1_800_000_000_000
    const previous = makeService({ now: firstBoot + 60_000, systemBootAt: () => firstBoot })
    await previous.service.init()

    // Same Windows boot: marker updatedAt (firstBoot + 60s) >= systemBootAt (firstBoot) => genuine crash.
    const sameBoot = makeService({
      directory: previous.directory,
      now: firstBoot + 120_000,
      systemBootAt: () => firstBoot
    })
    await sameBoot.service.init()
    expect(sameBoot.service.status().automaticPendingCount).toBe(1)
    await sameBoot.service.flush()
    expect(sameBoot.fetcher).toHaveBeenCalledOnce()
    expect(requestBody(sameBoot.fetcher).category).toBe('unclean-exit')

    // After a Windows reboot: new systemBootAt is strictly after the previous marker's updatedAt => ignore.
    const nextBoot = firstBoot + 300_000
    const afterReboot = makeService({
      directory: previous.directory,
      now: nextBoot + 30_000,
      systemBootAt: () => nextBoot
    })
    await afterReboot.service.init()
    expect(afterReboot.service.status().automaticPendingCount).toBe(0)
    await afterReboot.service.flush()
    expect(afterReboot.fetcher).not.toHaveBeenCalled()
  })

  it('Windows 快速启动/混合关机不重置 os.uptime() 时，通过 unbiasedUptimeMs 离线差值忽略误报并保留同开机真崩溃', async () => {
    const bootWall = 1_800_000_000_000
    const markerWall = bootWall + 7_200_000 // 2h after original cold boot
    const previous = makeService({
      now: markerWall,
      systemBootAt: () => bootWall,
      unbiasedUptimeMs: () => 7_200_000
    })
    await previous.service.init()

    // Case 1: Windows Fast Startup hybrid shutdown for 4 hours — os.uptime() keeps counting so
    // systemBootAt stays at bootWall, while unbiasedUptimeMs only advanced by 90s while awake!
    const afterFastStartup = makeService({
      directory: previous.directory,
      now: markerWall + 4 * 3_600_000,
      systemBootAt: () => bootWall,
      unbiasedUptimeMs: () => 7_200_000 + 90_000
    })
    await afterFastStartup.service.init()
    expect(afterFastStartup.service.status().automaticPendingCount).toBe(0)
    await afterFastStartup.service.flush()
    expect(afterFastStartup.fetcher).not.toHaveBeenCalled()

    // Case 2: Genuine crash while PC stayed awake for 10 minutes — wall & awake clocks both grew by 10m.
    const awakeSession = makeService({
      now: markerWall,
      systemBootAt: () => bootWall,
      unbiasedUptimeMs: () => 7_200_000
    })
    await awakeSession.service.init()
    const restartedAfterCrash = makeService({
      directory: awakeSession.directory,
      now: markerWall + 600_000,
      systemBootAt: () => bootWall,
      unbiasedUptimeMs: () => 7_200_000 + 600_000
    })
    await restartedAfterCrash.service.init()
    expect(restartedAfterCrash.service.status().automaticPendingCount).toBe(1)
    await restartedAfterCrash.service.flush()
    expect(restartedAfterCrash.fetcher).toHaveBeenCalledOnce()
    expect(requestBody(restartedAfterCrash.fetcher).category).toBe('unclean-exit')

    // Case 3: Win32 QueryUnbiasedInterruptTime 100ns ticks -> ms conversion & failure fallback.
    expect(
      queryUnbiasedInterruptTimeMsWithApi({
        QueryUnbiasedInterruptTime: (buf) => {
          buf.writeBigUInt64LE(123_456n * 10_000n, 0)
          return 1
        }
      })
    ).toBe(123_456)
    expect(queryUnbiasedInterruptTimeMsWithApi({ QueryUnbiasedInterruptTime: () => 0 })).toBeNull()
    expect(queryUnbiasedInterruptTimeMsWithApi(null)).toBeNull()
  })

  it('忽略非 Windows 开发环境残留的 unclean-exit 标记，不作为生产故障上报', async () => {
    const devMac = makeService()
    devMac.state.diagnostics = {
      environment: { platform: 'darwin', arch: 'arm64', memoryRssMb: 225 },
      runtime: { connectionMode: 'simulator' },
      recentLogs: ['2026-12-21T09:39:36.703Z [BOOT] ready']
    }
    await devMac.service.init()
    expect(existsSync(join(devMac.directory, 'session.json'))).toBe(true)

    const restarted = makeService({ directory: devMac.directory })
    await restarted.service.init()
    expect(restarted.service.status().automaticPendingCount).toBe(0)
    await restarted.service.flush()
    expect(restarted.fetcher).not.toHaveBeenCalled()
  })

  it('系统休眠期间暂停退出标记，唤醒后恢复且不会在休眠期内被刷新重建', async () => {
    vi.useFakeTimers()
    const context = makeService()
    await context.service.init()
    expect(existsSync(join(context.directory, 'session.json'))).toBe(true)

    context.service.suspendMarker()
    expect(existsSync(join(context.directory, 'session.json'))).toBe(false)
    await vi.advanceTimersByTimeAsync(DIAGNOSTIC_REPORT_FLUSH_INTERVAL_MS)
    expect(existsSync(join(context.directory, 'session.json'))).toBe(false)

    context.service.resumeMarker()
    expect(existsSync(join(context.directory, 'session.json'))).toBe(true)
  })

  it('恢复 unclean-exit 标记时补齐上次会话落盘的末尾日志，避免 60 秒首帧快照盲区 (Issue #9)', async () => {
    const previous = makeService()
    previous.state.diagnostics = {
      environment: { platform: 'win32', arch: 'x64', memoryRssMb: 190 },
      runtime: { connectionMode: 'disconnected' },
      recentLogs: [
        '2026-12-24T12:24:31.458Z [ICON-FP] Loaded 260 offline augment icon fingerprints'
      ]
    }
    await previous.service.init()

    const restarted = makeService({ directory: previous.directory })
    restarted.state.diagnostics = {
      environment: { platform: 'win32', arch: 'x64', memoryRssMb: 195 },
      runtime: { connectionMode: 'disconnected' },
      recentLogs: [
        '2026-12-24T12:24:31.458Z [ICON-FP] Loaded 260 offline augment icon fingerprints',
        '2026-12-24T12:24:31.510Z [BOOT] HexBuddy v1.1.4 ready (hidden=false)',
        '2026-12-24T12:24:45.100Z [HUD] shown -> hidden reason=unfocused-x3'
      ]
    }
    await restarted.service.init()
    await restarted.service.flush()

    const body = requestBody(restarted.fetcher)
    const diagnostics = body.diagnostics as { recentLogs: string[] }
    expect(body.category).toBe('unclean-exit')
    expect(diagnostics.recentLogs).toContain(
      '2026-12-24T12:24:31.510Z [BOOT] HexBuddy v1.1.4 ready (hidden=false)'
    )
    expect(diagnostics.recentLogs).toContain(
      '2026-12-24T12:24:45.100Z [HUD] shown -> hidden reason=unfocused-x3'
    )
  })

  it('折叠连续重复 not-foreground 噪音行、在堆栈中保留 <app> 相对路径行号，并兼容服务端归档回执', async () => {
    const context = makeService()
    context.fetcher.mockImplementation(async (_input, init) => {
      const parsed = JSON.parse(String(init?.body ?? '{}')) as { reportId: string }
      expect(new Headers(init?.headers).get('x-hexbuddy-diag-archive')).toBe('1')
      return new Response(
        JSON.stringify({
          ok: true,
          reportId: parsed.reportId,
          archived: true,
          duplicate: false,
          logsTruncated: false
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    })
    context.state.diagnostics = {
      environment: { platform: 'win32', arch: 'x64', memoryRssMb: 200 },
      runtime: { connectionMode: 'live-in-game' },
      recentLogs: [
        '2026-12-24T12:37:23.963Z [OCR] not-foreground',
        '2026-12-24T12:37:34.240Z [OCR] not-foreground',
        '2026-12-24T12:37:44.485Z [OCR] not-foreground',
        'at runTesseractPassOnBuffer (C:\\Users\\Alice\\AppData\\Local\\Programs\\HexBuddy\\resources\\app.asar\\out\\main\\index.js:4128:19)'
      ]
    }
    await context.service.init()
    context.service.capture('unhandled-rejection', new Error('test'))
    await context.service.flush()

    expect(context.service.status().pendingCount).toBe(0)
    const body = requestBody(context.fetcher)
    const diagnostics = body.diagnostics as { recentLogs: string[] }
    expect(diagnostics.recentLogs.some((line) => line.includes('not-foreground (x3'))).toBe(true)
    expect(
      diagnostics.recentLogs.some((line) => line.includes('<app>/out/main/index.js:4128:19'))
    ).toBe(true)
    expect(diagnostics.recentLogs.some((line) => line.includes('Alice'))).toBe(false)
  })
})
