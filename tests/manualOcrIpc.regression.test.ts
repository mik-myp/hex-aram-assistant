import { createPickTracker } from '../src/main/game/augmentPickTracker'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeGameState, readSeedBundle, verifiedMayhemMode } from './helpers/regressionFixtures'

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (...args: unknown[]) => unknown>(),
  runtime: {} as typeof import('../src/main/state/runtimeStore').runtime,
  capture: vi.fn(), image: vi.fn(), reset: vi.fn(), broadcast: vi.fn(), bundle: vi.fn(),
  switchDataset: vi.fn(), heal: vi.fn(), catalogUpdated: vi.fn()
}))
vi.mock('electron', () => ({ ipcMain: { handle: (name: string, handler: (...args: unknown[]) => unknown) => mocks.handlers.set(name, handler) }, screen: {} }))
vi.mock('../src/main/state/runtimeStore', () => ({ runtime: mocks.runtime, broadcastGameState: mocks.broadcast,
  broadcastCatalogUpdated: mocks.catalogUpdated,
  syncService: { getBundle: mocks.bundle, getSeedBundle: mocks.bundle, switchDataset: mocks.switchDataset }, updateService: { getState: vi.fn() } }))
vi.mock('../src/main/ocr/augmentOcr', () => ({ captureScreenAndRecognizeAugments: mocks.capture,
  recognizeAugmentsFromDataUrl: mocks.image, resetAutoOcrVisualCache: mocks.reset }))
vi.mock('../src/main/data/matchHistoryStore', () => ({ clearLocalMatchHistory: vi.fn(), getLocalMatchHistorySummary: vi.fn(), appendLocalMatchRecord: vi.fn() }))
vi.mock('../src/main/data/matchHistoryReconcilerRuntime', () => ({ matchHistoryReconciler: { onLocalRecordSaved: vi.fn() } }))
vi.mock('../src/main/ocr/iconFingerprintStore', () => ({ healMissingIconFingerprints: mocks.heal }))
vi.mock('../src/main/logger/diagLogger', () => ({ logDiag: vi.fn() }))
vi.mock('../src/main/window/windowManager', () => ({ clearHudIdleDestroyTimer: vi.fn(), ensureHudTopmost: vi.fn(),
  isLeagueCurrentlyForeground: () => true, scheduleIdleHudHibernation: vi.fn(), syncHudBoundsToLeagueWindow: vi.fn(), toggleSpatialHud: vi.fn() }))

import { registerDataAndGameplayIpc } from '../src/main/ipc/registerDataAndGameIpc'

const result = { success: true, matchedAugmentIds: ['1205', '1030'], cardSlots: [],
  confidence: 0.95, elapsedMs: 10, rawTexts: [], visualChanged: true }

beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(mocks.runtime, { pickTracker: createPickTracker(), gameState: makeGameState({ connectionMode: 'live-in-game', myHeroId: '22', modeSupport: verifiedMayhemMode() }),
    latestLive: null, latestLcu: null, ocrBusy: false, simulatorActive: false,
    emptyOfferScans: 1, currentPrefs: {}, mainWindow: null, hudWindow: null })
  mocks.bundle.mockReturnValue(readSeedBundle())
  mocks.capture.mockResolvedValue(result)
  mocks.image.mockResolvedValue(result)
  mocks.heal.mockResolvedValue(undefined)
  registerDataAndGameplayIpc()
})

describe('Batch 5A dataset switch fingerprint healing', () => {
  it.each([true, false])('heals and broadcasts only on a successful dataset switch (%s)', async ok => {
    mocks.switchDataset.mockResolvedValue({ ok })
    const result = await mocks.handlers.get('data:switch-dataset')!(undefined, 'patches/16.24/normal', 'high')
    expect(result).toMatchObject({ ok, augments: mocks.bundle().augments })
    expect(mocks.heal).toHaveBeenCalledTimes(ok ? 1 : 0)
    expect(mocks.catalogUpdated).toHaveBeenCalledTimes(ok ? 1 : 0)
    if (ok) expect(mocks.heal).toHaveBeenCalledWith(mocks.bundle().augments)
  })
  it('returns the dataset even when background icon healing fails', async () => {
    mocks.switchDataset.mockResolvedValue({ ok: true })
    mocks.heal.mockRejectedValueOnce(new Error('offline'))
    await expect(mocks.handlers.get('data:switch-dataset')!(undefined, 'patches/16.24/normal', 'all')).resolves.toMatchObject({ ok: true })
  })
})

describe('manual OCR IPC boundaries', () => {
  it('passes no software masks to OCR when Windows capture exclusion is enabled', async () => {
    const spy = vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    try {
      mocks.runtime.currentPrefs.excludeHudFromCapture = true
      mocks.runtime.hudCaptureMaskRects = [{ xRatio: 0.2, yRatio: 0.1, widthRatio: 0.2, heightRatio: 0.2 }]
      await mocks.handlers.get('ocr:capture-screen')!(undefined)
      expect(mocks.capture.mock.calls[0][3]).toMatchObject({ hudCaptureMaskRects: [] })
    } finally { spy.mockRestore() }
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
    expect(mocks.handlers.get('data:get-bench-suggestions')!(undefined, '22', ['22'], ['12'])).toEqual([])
  })
  it('analyzes an imported screenshot without replacing the current real-game offer', async () => {
    const previous = mocks.runtime.gameState
    expect(await mocks.handlers.get('ocr:recognize-image')!(undefined, 'data:image/png;base64,fixture')).toEqual(result)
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

describe('scene-specific simulator admission', () => {
  it.each(['champ-select', 'level-7-pick', 'fountain-buy'])('explains real champ-select HUD access when rejecting %s', scene => {
    mocks.runtime.latestLcu = { inChampSelect: true, myHeroId: '22', allyHeroIds: [], benchHeroIds: [] }
    const previous = mocks.runtime.gameState
    expect(() => mocks.handlers.get('game:set-simulator')!(undefined, scene))
      .toThrow('当前已进入选人界面，无需开启演练，请点击「开关原位 HUD」查看真实选人贴标')
    expect(mocks.runtime.gameState).toBe(previous)
    expect(mocks.runtime.simulatorActive).toBe(false)
    expect(mocks.broadcast).not.toHaveBeenCalled()
  })
  it('explains that simulation is unavailable during a live match', () => {
    mocks.runtime.latestLive = { inGame: true } as typeof mocks.runtime.latestLive
    expect(() => mocks.handlers.get('game:set-simulator')!(undefined, 'level-7-pick'))
      .toThrow('当前已在实时对局中，演练仅在对局外可用')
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
    const assertion = expect(mocks.handlers.get('ocr:capture-screen')!(undefined)).rejects.toThrow('仍繁忙')
    await vi.advanceTimersByTimeAsync(3500)
    await assertion
    expect(mocks.capture).not.toHaveBeenCalled()
    mocks.runtime.ocrBusy = false
  })
  it('explains why champion selection never needs card recognition', async () => {
    mocks.runtime.gameState.connectionMode = 'lcu-champ-select'
    await expect(mocks.handlers.get('ocr:capture-screen')!(undefined)).rejects.toThrow('选人阶段无需识卡')
    expect(mocks.capture).not.toHaveBeenCalled()
  })
})
