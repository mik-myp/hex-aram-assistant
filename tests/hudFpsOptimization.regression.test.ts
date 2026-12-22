import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  clampCompactBarPosition,
  computeCompactBarAnchorFromBounds,
  computeHudWindowGeometry,
  hudMasksToClient,
  normalizeIntegerBounds
} from '../src/main/window/hudWindowGeometry'
import { hudUiScaleForClientHeight } from '../src/shared/hudProjection'
import { buildHudStateProjectionKey, livePlayerProjection } from '../src/shared/hudProjection'
import { buildHudAdviceRenderKey } from '../src/shared/hudAdviceProjection'
import { makeGameState } from './helpers/regressionFixtures'
import { PerfTelemetry, perfTelemetry } from '../src/main/logger/perfTelemetry'
import {
  recordOcrTelemetry,
  resetOcrTelemetryStats,
  setOcrReadinessListener
} from '../src/main/ocr/ocrTelemetry'
import type { TacticalAdvice } from '../src/shared/types'

vi.mock('electron', () => ({ app: { getPath: () => '/tmp/hexbuddy-fps-test', isPackaged: false } }))
vi.mock('../src/main/data/syncService', () => ({ DataSyncService: class {} }))
vi.mock('../src/main/updater/updateService', () => ({
  AppUpdateService: class {
    setChannel = vi.fn()
  }
}))
vi.mock('../src/main/data/cnStatsCollector', () => ({ CnStatsCollector: class {} }))
vi.mock('../src/main/game/lcuWatcher', () => ({ lcuReadOnlyGet: vi.fn() }))
vi.mock('../src/main/game/windowTracker', () => ({ hasActiveGameWindow: vi.fn(() => false) }))
vi.mock('../src/main/logger/diagLogger', () => ({ getLogDirPath: vi.fn(), logDiag: vi.fn() }))
vi.mock('../src/main/system/windowsStartupTask', () => ({ updateWindowsStartupTask: vi.fn() }))
vi.mock('../src/main/game/augmentPickTracker', () => ({ createPickTracker: vi.fn(() => ({})) }))
vi.mock('../src/main/data/cnOverlayCoordinator', () => ({ CnOverlayCoordinator: class {} }))
vi.mock('../src/main/updater/updateRelease', () => ({
  fetchLatestRelease: vi.fn(),
  RELEASES_PAGE_URL: ''
}))
vi.mock('../src/main/updater/updateDownload', () => ({ downloadVerifiedFile: vi.fn() }))
vi.mock('../src/main/updater/updateIntegrity', () => ({
  isValidUpdateAsset: vi.fn(),
  publishedSha256: vi.fn()
}))
vi.mock('../src/main/updater/updateMirror', () => ({ buildMirrorDownloadUrls: vi.fn() }))
vi.mock('../src/main/updater/updateSources', () => ({
  orderUpdateDownloadSources: vi.fn(),
  orderUpdateDownloadUrls: vi.fn(),
  updateDownloadSourceLabel: vi.fn()
}))
vi.mock('../src/main/updater/changelogFallback', () => ({
  compareSemver: vi.fn(),
  normalizeVersion: vi.fn(),
  sanitizeReleasePageUrl: vi.fn(),
  selectMatchingReleaseAsset: vi.fn(),
  isSafeReleaseAssetName: vi.fn()
}))
vi.mock('../src/main/game/liveWatcher', () => ({}))
vi.mock('../src/main/game/lcuWatcher', () => ({ lcuReadOnlyGet: vi.fn() }))
vi.mock('../src/main/ai/augmentItemRules', () => ({ augmentEffect: vi.fn() }))
vi.mock('../src/main/game/augmentStatDelta', () => ({ matchUniqueAugmentStatDelta: vi.fn() }))
import {
  broadcastGameState,
  notifyDiagnosticsReadinessChanged,
  runtime
} from '../src/main/state/runtimeStore'

afterEach(() => vi.useRealTimers())

describe('HUD performance geometry and projection regressions', () => {
  it('broadcasts manual champ-select refresh and bench flag changes without a roster change', () => {
    const state = makeGameState({ connectionMode: 'lcu-champ-select', benchHeroIds: ['14'] })
    const key = buildHudStateProjectionKey(state, false)
    expect(buildHudStateProjectionKey({ ...state, champSelectRefreshRevision: 1 }, false)).not.toBe(
      key
    )
    expect(
      buildHudStateProjectionKey({ ...state, champSelectBenchEnabled: false }, false)
    ).not.toBe(key)
  })

  it('switches compact/full modes and keeps full-client UI scale and OCR masks stable at integer DPI bounds', () => {
    const client = { x: 0, y: 0, width: 1920, height: 1080 }
    const compact = computeHudWindowGeometry(
      client,
      makeGameState({ connectionMode: 'live-in-game' }),
      false,
      false,
      1,
      true
    )
    expect(compact).toMatchObject({
      mode: 'compact-bar',
      bounds: { x: 580, y: 0, width: 760, height: 72 }
    })
    const offer = computeHudWindowGeometry(
      client,
      makeGameState({ connectionMode: 'live-in-game', candidateAugmentIds: ['1048'] }),
      false,
      false,
      1,
      true
    )
    expect(offer?.mode).toBe('full-canvas')
    expect(
      computeHudWindowGeometry(
        client,
        makeGameState({
          connectionMode: 'live-in-game',
          pendingAugmentConfirmation: {
            offerId: 'offer',
            milestone: 7,
            candidateIds: ['1048'],
            createdAt: 1
          }
        }),
        false,
        false,
        1,
        true
      )
    ).toMatchObject({ mode: 'compact-bar', bounds: { height: 72 } })
    expect(
      computeHudWindowGeometry(
        client,
        makeGameState({ connectionMode: 'live-in-game' }),
        false,
        true,
        1,
        true
      )
    ).toMatchObject({ mode: 'compact-bar', bounds: { height: 300 } })
    expect(
      computeHudWindowGeometry(
        client,
        makeGameState({ connectionMode: 'lcu-champ-select' }),
        false,
        false,
        1,
        true
      )?.mode
    ).toBe('full-canvas')
    expect(
      computeHudWindowGeometry(
        client,
        makeGameState({ connectionMode: 'live-in-game' }),
        true,
        false,
        1,
        true
      )?.mode
    ).toBe('full-canvas')
    expect(normalizeIntegerBounds({ x: 1.6, y: 2.4, width: 760.3, height: 72.2 }, 48)).toEqual({
      x: 2,
      y: 2,
      width: 760,
      height: 72
    })
    const narrow = { x: 100, y: 50, width: 1366, height: 768 }
    const narrowHud = computeHudWindowGeometry(
      narrow,
      makeGameState({ connectionMode: 'live-in-game' }),
      false,
      false,
      1,
      false
    )
    expect(narrowHud?.bounds.x).toBe(100 + Math.round((1366 - narrowHud!.bounds.width) / 2))
    const dpiClient = { x: -1920, y: 0, width: 1920, height: 1080 }
    const dpiHud = computeHudWindowGeometry(
      dpiClient,
      makeGameState({ connectionMode: 'live-in-game' }),
      false,
      false,
      1.25,
      true
    )
    expect(dpiHud?.bounds).toEqual({ x: -1435, y: 0, width: 950, height: 90 })
    expect(hudUiScaleForClientHeight(1080, 1.25)).toBe(1.25)
    expect(hudUiScaleForClientHeight(72, 1.25)).toBeCloseTo(0.825, 10)
    const mask = hudMasksToClient(
      [{ xRatio: 0.25, yRatio: 0.1, widthRatio: 0.2, heightRatio: 0.1 }],
      { x: 580, y: 0, width: 760, height: 72 },
      client
    )
    expect(mask).toEqual([
      {
        xRatio: 0.4010416666666667,
        yRatio: 0.006666666666666667,
        widthRatio: 0.07916666666666666,
        heightRatio: 0.006666666666666667
      }
    ])

    // Custom dragged compact-bar position persists cleanly and clamps drawer expansion inside the game window
    const draggedCompact = computeHudWindowGeometry(
      client,
      makeGameState({ connectionMode: 'live-in-game' }),
      false,
      false,
      1,
      true,
      { x: 0.8, y: 0.85 }
    )
    expect(draggedCompact).toMatchObject({
      mode: 'compact-bar',
      bounds: { x: 1156, y: 918, width: 760, height: 72 }
    })
    const draggedDrawer = computeHudWindowGeometry(
      client,
      makeGameState({ connectionMode: 'live-in-game' }),
      false,
      true,
      1,
      true,
      { x: 0.8, y: 0.85 }
    )
    expect(draggedDrawer).toMatchObject({
      mode: 'compact-bar',
      bounds: { x: 1156, y: 780, width: 760, height: 300 }
    })
    const clampedDrag = clampCompactBarPosition(
      { x: 580, y: 0, width: 760, height: 72 },
      900,
      1200,
      client
    )
    expect(clampedDrag).toEqual({ x: 1160, y: 1008, width: 760, height: 72 })
    expect(
      computeCompactBarAnchorFromBounds({ x: 1156, y: 918, width: 760, height: 72 }, client)
    ).toEqual({ x: 0.8, y: 0.85 })
  })

  it('ignores precise live telemetry in the HUD key and preserves fed/death/offer transitions', () => {
    const base = makeGameState({
      connectionMode: 'live-in-game',
      currentGold: 1000,
      liveStats: {
        gameTime: 100,
        observedAt: 1,
        lastCombatEventAt: null,
        stats: { attackRange: 550, moveSpeed: 350 },
        summonerSpells: []
      },
      allyPlayers: [
        { heroId: '22', kills: 0, deaths: 0, assists: 0, itemIds: [], level: 7, isFedCarry: false }
      ],
      enemyPlayers: [
        { heroId: '99', kills: 1, deaths: 0, assists: 0, itemIds: [], isFedBoss: false }
      ]
    })
    const key = buildHudStateProjectionKey(base, false)
    expect(
      buildHudStateProjectionKey(
        {
          ...base,
          currentGold: 1700,
          liveStats: {
            ...base.liveStats!,
            gameTime: 130,
            lastCombatEventAt: 122,
            stats: { ...base.liveStats!.stats, attackRange: 575 }
          },
          allyPlayers: [{ ...base.allyPlayers![0], kills: 1, deaths: 2, assists: 9, level: 18 }],
          enemyPlayers: [{ ...base.enemyPlayers[0], kills: 2, assists: 4 }]
        },
        false
      )
    ).toBe(key)
    expect(livePlayerProjection([{ heroId: '99', itemIds: [], kills: 6, deaths: 2 }])).not.toBe(
      livePlayerProjection([{ heroId: '99', itemIds: [], kills: 5, deaths: 2 }])
    )
    expect(buildHudStateProjectionKey({ ...base, isDead: true }, false)).not.toBe(key)
    expect(buildHudStateProjectionKey({ ...base, candidateAugmentIds: ['1048'] }, false)).not.toBe(
      key
    )
    expect(buildHudStateProjectionKey(base, true)).not.toBe(key)
  })

  it('deduplicates advice by visible shopping content and aggregates perf durations and sixty-second windows', async () => {
    const advice = {
      immediateNextItem: { itemId: '3031', sourceTag: 'route', reason: 'next' },
      dynamicBuildPlan: [],
      threatRadar: { enemyShieldThreat: 0 },
      route: {},
      situationalCandidates: [],
      rerollAdvice: null
    } as unknown as TacticalAdvice
    const state = makeGameState({ connectionMode: 'live-in-game' })
    expect(buildHudAdviceRenderKey(advice, state, false)).toBe(
      buildHudAdviceRenderKey(advice, { ...state, currentGold: 950 }, false)
    )
    let now = 1_000
    const writes: unknown[] = []
    vi.useFakeTimers()
    const telemetry = new PerfTelemetry(
      () => now,
      (snapshot) => writes.push(snapshot)
    )
    telemetry.setActive(true)
    telemetry.record('gdiCaptureCount', 2)
    telemetry.record('gdiCaptureCount', 9)
    telemetry.setWindowMode('compact-bar')
    now = 2_000
    const snapshot = telemetry.snapshot()
    expect(snapshot.gdiCaptureCount).toBe(2)
    expect(snapshot.gdiAvgMs).toBe(5.5)
    expect(snapshot.gdiP95Ms).toBe(9)
    expect(snapshot.recent60sCounts.gdiCaptureCount).toBe(2)
    expect(snapshot.modeSeconds['compact-bar']).toBe(1)
    now = 61_000
    await vi.advanceTimersByTimeAsync(60_000)
    expect(writes).toHaveLength(1)
    expect((writes[0] as { active: boolean }).active).toBe(true)
    telemetry.setActive(false)
    expect(writes).toHaveLength(2)
    expect((writes[1] as { active: boolean }).active).toBe(false)
  })

  it('suppresses hidden HUD IPC and force-sends the latest state on reveal', () => {
    const send = vi.fn()
    const hud = {
      isDestroyed: () => false,
      isVisible: vi.fn(() => false),
      webContents: { isDestroyed: () => false, send }
    }
    runtime.mainWindow = null
    runtime.hudWindow = hud as unknown as typeof runtime.hudWindow
    runtime.gameState = makeGameState({ connectionMode: 'live-in-game' })
    perfTelemetry.setActive(true)

    broadcastGameState()
    expect(send).not.toHaveBeenCalled()
    expect(perfTelemetry.snapshot().hudBroadcastSuppressedCount).toBe(1)

    hud.isVisible.mockReturnValue(true)
    broadcastGameState({ forceHud: true })
    expect(send).toHaveBeenCalledOnce()
    expect(perfTelemetry.snapshot().hudBroadcastSentCount).toBe(1)
    perfTelemetry.setActive(false)
    runtime.hudWindow = null
  })

  it('notifies readiness transitions once per milestone without per-frame IPC spam', () => {
    const perfChanges = vi.fn()
    const telemetry = new PerfTelemetry(
      () => 1_000,
      () => {},
      perfChanges
    )
    telemetry.setActive(true)
    telemetry.record('gdiCaptureCount', 5)
    telemetry.record('gdiCaptureCount', 6)
    telemetry.record('livePollCount', 3)
    expect(perfChanges).toHaveBeenCalledTimes(1)
    telemetry.updateEnvironment({ exclusiveFullscreenSuspected: true })
    telemetry.updateEnvironment({ exclusiveFullscreenSuspected: true })
    expect(perfChanges).toHaveBeenCalledTimes(2)
    telemetry.setActive(false)

    const ocrChanges = vi.fn()
    resetOcrTelemetryStats()
    setOcrReadinessListener(ocrChanges)
    try {
      recordOcrTelemetry('winrtAttempts')
      expect(ocrChanges).toHaveBeenCalledTimes(0)
      recordOcrTelemetry('winrtEmpty')
      recordOcrTelemetry('winrtHits')
      recordOcrTelemetry('winrtEmpty')
      expect(ocrChanges).toHaveBeenCalledTimes(1)
      recordOcrTelemetry('iconFastHit')
      recordOcrTelemetry('iconFusionHit')
      expect(ocrChanges).toHaveBeenCalledTimes(2)
    } finally {
      setOcrReadinessListener(() => {})
      resetOcrTelemetryStats()
    }

    const send = vi.fn()
    const mainWin = {
      isDestroyed: () => false,
      isVisible: vi.fn(() => false),
      isMinimized: vi.fn(() => false),
      webContents: { isDestroyed: () => false, send }
    }
    runtime.mainWindow = mainWin as unknown as typeof runtime.mainWindow
    notifyDiagnosticsReadinessChanged()
    expect(send).not.toHaveBeenCalled()
    mainWin.isVisible.mockReturnValue(true)
    mainWin.isMinimized.mockReturnValue(true)
    notifyDiagnosticsReadinessChanged()
    expect(send).not.toHaveBeenCalled()
    mainWin.isMinimized.mockReturnValue(false)
    notifyDiagnosticsReadinessChanged()
    expect(send).toHaveBeenCalledExactlyOnceWith('diagnostics:readiness-changed')
    runtime.mainWindow = null
  })
})
