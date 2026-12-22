import { createPickTracker } from '../src/main/game/augmentPickTracker'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeGameState, readSeedBundle, verifiedMayhemMode } from './helpers/regressionFixtures'

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  listeners: new Map<string, (...args: unknown[]) => unknown>(),
  runtime: {} as typeof import('../src/main/state/runtimeStore').runtime,
  capture: vi.fn(),
  image: vi.fn(),
  reset: vi.fn(),
  broadcast: vi.fn(),
  bundle: vi.fn(),
  heal: vi.fn(),
  catalogUpdated: vi.fn(),
  sync: vi.fn(),
  syncSignal: vi.fn(),
  log: vi.fn()
}))
vi.mock('electron', () => ({
  ipcMain: {
    handle: (name: string, handler: (...args: unknown[]) => unknown) =>
      mocks.handlers.set(name, handler),
    on: (name: string, listener: (...args: unknown[]) => unknown) =>
      mocks.listeners.set(name, listener)
  },
  screen: {}
}))
vi.mock('../src/main/state/runtimeStore', () => ({
  runtime: mocks.runtime,
  broadcastGameState: mocks.broadcast,
  broadcastCatalogUpdated: mocks.catalogUpdated,
  syncService: {
    getBundle: mocks.bundle,
    getSeedBundle: mocks.bundle,
    checkAndSync: mocks.sync,
    getBackgroundSyncSignal: mocks.syncSignal
  },
  updateService: { getState: vi.fn() }
}))
vi.mock('../src/main/ocr/augmentOcr', () => ({
  captureScreenAndRecognizeAugments: mocks.capture,
  recognizeAugmentsFromDataUrl: mocks.image,
  resetAutoOcrVisualCache: mocks.reset
}))
vi.mock('../src/main/ocr/iconFingerprintStore', () => ({ healMissingIconFingerprints: mocks.heal }))
vi.mock('../src/main/logger/diagLogger', () => ({ logDiag: mocks.log }))
vi.mock('../src/main/window/windowManager', () => ({
  clearHudIdleDestroyTimer: vi.fn(),
  ensureHudTopmost: vi.fn(),
  isLeagueCurrentlyForeground: () => true,
  scheduleIdleHudHibernation: vi.fn(),
  syncHudBoundsToLeagueWindow: vi.fn(),
  toggleSpatialHud: vi.fn()
}))

import { registerDataAndGameplayIpc } from '../src/main/ipc/registerDataAndGameIpc'

const result = {
  success: true,
  matchedAugmentIds: ['1205', '1030'],
  cardSlots: [],
  confidence: 0.95,
  elapsedMs: 10,
  rawTexts: [],
  visualChanged: true
}

beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(mocks.runtime, {
    pickTracker: createPickTracker(),
    gameState: makeGameState({
      connectionMode: 'live-in-game',
      myHeroId: '22',
      modeSupport: verifiedMayhemMode()
    }),
    latestLive: null,
    latestLcu: null,
    ocrBusy: false,
    simulatorActive: false,
    emptyOfferScans: 1,
    currentPrefs: {},
    mainWindow: null,
    hudWindow: null
  })
  mocks.bundle.mockReturnValue(readSeedBundle())
  mocks.capture.mockResolvedValue(result)
  mocks.image.mockResolvedValue(result)
  mocks.heal.mockResolvedValue(undefined)
  registerDataAndGameplayIpc()
})

describe('manual OCR IPC boundaries', () => {
  it.each([false, true])(
    'passes the current game-entry cancellation signal to icon enrichment (blocked=%s)',
    async (blocked) => {
      const signal = blocked ? AbortSignal.abort() : new AbortController().signal
      mocks.syncSignal.mockReturnValue(signal)
      mocks.sync.mockResolvedValue({
        updated: false,
        meta: mocks.bundle().meta,
        message: 'offline'
      })
      await mocks.handlers.get('data:sync-now')!(undefined, true)
      expect(mocks.heal).toHaveBeenCalledWith(mocks.bundle().augments, signal)
    }
  )

  it('retains pixel-based OCR self-read masks after removing capture exclusion', async () => {
    const state = makeGameState({
      connectionMode: 'live-in-game',
      modeSupport: verifiedMayhemMode(),
      candidateAugmentIds: ['1048']
    })
    mocks.runtime.gameState = { ...mocks.runtime.gameState, ...state }
    mocks.runtime.hudCaptureMaskRects = [
      { xRatio: 0.2, yRatio: 0.1, widthRatio: 0.2, heightRatio: 0.2 }
    ]
    await mocks.handlers.get('ocr:capture-screen')!(undefined)
    expect(mocks.capture.mock.calls[0][3]).toMatchObject({
      hudCaptureMaskRects: mocks.runtime.hudCaptureMaskRects
    })
  })
  it('routes the screen button through the same cache reset and closure path as the hotkey', async () => {
    const returned = await mocks.handlers.get('ocr:capture-screen')!(undefined)
    expect(returned).toEqual(result)
    expect(mocks.reset).toHaveBeenCalledOnce()
    expect(mocks.runtime.emptyOfferScans).toBe(0)
    expect(mocks.runtime.gameState.candidateAugmentIds).toEqual(result.matchedAugmentIds)
    expect(mocks.runtime.gameState.pickedAugmentIds).toEqual([])
  })
  it('does not capture or return recommendations for an unknown connected mode', async () => {
    mocks.runtime.gameState.modeSupport = undefined
    await expect(mocks.handlers.get('ocr:capture-screen')!(undefined)).rejects.toThrow('模式')
    expect(mocks.capture).not.toHaveBeenCalled()
    expect(
      mocks.handlers.get('data:get-bench-suggestions')!(undefined, '22', ['22'], ['12'])
    ).toEqual([])
  })
  it('analyzes an imported screenshot without replacing the current real-game offer', async () => {
    const previous = mocks.runtime.gameState
    expect(
      await mocks.handlers.get('ocr:recognize-image')!(undefined, 'data:image/png;base64,fixture')
    ).toEqual(result)
    expect(mocks.runtime.gameState).toBe(previous)
    expect(mocks.broadcast).not.toHaveBeenCalled()
  })
  it('still allows an imported screenshot to populate a simulation', async () => {
    mocks.runtime.simulatorActive = true
    mocks.runtime.gameState.connectionMode = 'simulator'
    await mocks.handlers.get('ocr:recognize-image')!(undefined, 'data:image/png;base64,fixture')
    expect(mocks.runtime.gameState.candidateAugmentIds).toEqual(result.matchedAugmentIds)
  })
})

afterEach(() => vi.useRealTimers())

describe('champion-select HUD diagnostic IPC', () => {
  const payload = {
    modeStatus: 'supported',
    modeBlocked: false,
    benchEnabled: true,
    benchFieldState: 'array',
    benchBadgesEnabled: true,
    benchRequestState: 'ready',
    benchIdsCount: 2,
    suggestionsCount: 2,
    mappedSuggestionsCount: 2,
    badgeElements: 2,
    badgesInViewport: 2,
    firstBadgeRect: { x: 200, y: 80, width: 60, height: 36 },
    viewport: { width: 1280, height: 720 },
    targetWindowKind: 'client',
    windowMode: 'full-canvas',
    clientHeight: 720
  }
  function prepare() {
    const sender = { mainFrame: {} }
    mocks.runtime.hudWindow = {
      webContents: sender,
      isDestroyed: () => false
    } as unknown as NonNullable<typeof mocks.runtime.hudWindow>
    mocks.runtime.gameState.connectionMode = 'lcu-champ-select'
    return { sender, senderFrame: sender.mainFrame }
  }
  const report = (event: unknown, value: unknown = payload) =>
    mocks.listeners.get('game:champ-select-hud-diagnostics')!(event, value)

  it('only accepts the active HUD main frame during real champion selection', () => {
    const event = prepare()
    report({ sender: {}, senderFrame: {} })
    report({ ...event, senderFrame: {} })
    mocks.runtime.gameState.connectionMode = 'live-in-game'
    report(event)
    expect(mocks.log).not.toHaveBeenCalled()
    mocks.runtime.gameState.connectionMode = 'lcu-champ-select'
    report(event)
    expect(mocks.log).toHaveBeenCalledExactlyOnceWith(
      'HUD-CHAMP',
      expect.stringContaining('elements=2 onscreen=2')
    )
  })

  it('validates bounded numeric fields and excludes arbitrary text and identity fields', () => {
    const event = prepare()
    for (const invalid of [
      null,
      [],
      { ...payload, badgeElements: -1 },
      { ...payload, benchIdsCount: 1.5 },
      { ...payload, suggestionsCount: 1001 },
      { ...payload, modeStatus: 'SECRET' },
      { ...payload, benchRequestState: 'SECRET' },
      { ...payload, firstBadgeRect: { x: Infinity, y: 1, width: 1, height: 1 } },
      { ...payload, viewport: { width: NaN, height: 720 } },
      { ...payload, badgesInViewport: 3 }
    ]) {
      report(event, invalid)
    }
    expect(mocks.log).not.toHaveBeenCalled()
    report(event, {
      ...payload,
      summonerName: 'PRIVATE',
      blockedReason: 'PRIVATE',
      rawOcr: 'PRIVATE'
    })
    expect(mocks.log).toHaveBeenCalledOnce()
    expect(mocks.log.mock.calls[0][1]).not.toContain('PRIVATE')
  })

  it('rate limits repeated reports while accepting a delayed changed or periodic sample', () => {
    vi.useFakeTimers()
    vi.setSystemTime(0)
    const event = prepare()
    report(event)
    report(event)
    report(event, { ...payload, badgeElements: 0, badgesInViewport: 0, firstBadgeRect: null })
    expect(mocks.log).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(1000)
    report(event, { ...payload, badgeElements: 0, badgesInViewport: 0, firstBadgeRect: null })
    expect(mocks.log).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(15_000)
    report(event, { ...payload, badgeElements: 0, badgesInViewport: 0, firstBadgeRect: null })
    expect(mocks.log).toHaveBeenCalledTimes(3)
  })

  it('accepts an identical 800ms first sample from a new selection or recreated HUD', () => {
    vi.useFakeTimers()
    vi.setSystemTime(0)
    report(prepare())
    vi.advanceTimersByTime(800)
    report(prepare())
    expect(mocks.log).toHaveBeenCalledTimes(2)
  })
})

describe('scene-specific simulator admission', () => {
  it.each(['champ-select', 'level-7-pick', 'fountain-buy'])(
    'explains real champ-select HUD access when rejecting %s',
    (scene) => {
      mocks.runtime.latestLcu = {
        inChampSelect: true,
        myHeroId: '22',
        allyHeroIds: [],
        benchHeroIds: []
      }
      const previous = mocks.runtime.gameState
      expect(() => mocks.handlers.get('game:set-simulator')!(undefined, scene)).toThrow(
        '当前已进入选人界面，无需开启 HUD 位置校准，请点击「开关原位 HUD」查看真实选人贴标'
      )
      expect(mocks.runtime.gameState).toBe(previous)
      expect(mocks.runtime.simulatorActive).toBe(false)
      expect(mocks.broadcast).not.toHaveBeenCalled()
    }
  )
  it('explains that simulation is unavailable during a live match', () => {
    mocks.runtime.latestLive = { inGame: true } as typeof mocks.runtime.latestLive
    expect(() => mocks.handlers.get('game:set-simulator')!(undefined, 'level-7-pick')).toThrow(
      '当前已在实时对局中，HUD 位置校准仅在对局外可用'
    )
    expect(mocks.runtime.simulatorActive).toBe(false)
  })
})

describe('queued manual OCR', () => {
  it('waits for the background frame instead of throwing on contention', async () => {
    vi.useFakeTimers()
    mocks.runtime.ocrBusy = true
    const pending = mocks.handlers.get('ocr:capture-screen')!(undefined)
    await vi.advanceTimersByTimeAsync(200)
    expect(mocks.capture).not.toHaveBeenCalled()
    mocks.runtime.ocrBusy = false
    await vi.advanceTimersByTimeAsync(100)
    expect(await pending).toEqual(result)
    expect(mocks.runtime.ocrBusy).toBe(false)
  })
  it('reports an explicit bounded busy timeout', async () => {
    vi.useFakeTimers()
    mocks.runtime.ocrBusy = true
    const assertion = expect(mocks.handlers.get('ocr:capture-screen')!(undefined)).rejects.toThrow(
      '仍繁忙'
    )
    await vi.advanceTimersByTimeAsync(3500)
    await assertion
    expect(mocks.capture).not.toHaveBeenCalled()
    mocks.runtime.ocrBusy = false
  })
  it('explains why champion selection never needs card recognition', async () => {
    mocks.runtime.gameState.connectionMode = 'lcu-champ-select'
    await expect(mocks.handlers.get('ocr:capture-screen')!(undefined)).rejects.toThrow(
      '选人阶段无需识卡'
    )
    expect(mocks.capture).not.toHaveBeenCalled()
  })
})
