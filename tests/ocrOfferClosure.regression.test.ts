import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'

const mocks = vi.hoisted(() => ({
  runtime: {} as typeof import('../src/main/state/runtimeStore').runtime,
  frame: 'empty' as 'empty' | 'cards', capture: vi.fn(), getBundle: vi.fn(), readFrame: vi.fn()
}))
vi.mock('electron', () => ({ nativeImage: { createFromBitmap: vi.fn() } }))
vi.mock('../src/main/state/runtimeStore', () => ({
  runtime: mocks.runtime, syncService: { getBundle: mocks.getBundle }, broadcastGameState: vi.fn()
}))
vi.mock('../src/main/data/matchHistoryStore', () => ({ appendLocalMatchRecord: vi.fn() }))
vi.mock('../src/main/logger/diagLogger', () => ({ logDiag: vi.fn() }))
vi.mock('../src/main/window/windowManager', () => ({
  clearHudIdleDestroyTimer: vi.fn(), ensureHudTopmost: vi.fn(), isLeagueCurrentlyForeground: () => true,
  scheduleIdleHudHibernation: vi.fn(), syncHudBoundsToLeagueWindow: vi.fn(), toggleSpatialHud: vi.fn()
}))
vi.mock('../src/main/ocr/win32ScreenCapture', () => ({
  captureDesktopFallbackImage: mocks.readFrame, captureWin32RegionBgra: vi.fn(),
  cropBgraSubRegion: () => null, isWin32FastCaptureAvailable: () => false
}))
vi.mock('../src/main/ocr/iconFingerprintStore', () => ({ getIconFingerprintCount: () => 0 }))
vi.mock('../src/main/ocr/winrtOcrAdapter', () => ({
  getWinNativeOcrSupportState: () => false, terminateWinrtOcrWorker: vi.fn(), tryWindowsNativeOcrOnBuffer: vi.fn()
}))
vi.mock('../src/main/ocr/iconFusionPass', async importOriginal => ({
  ...await importOriginal<typeof import('../src/main/ocr/iconFusionPass')>(),
  runIconMatchOnCardBand: () => {
    const ids = mocks.frame === 'cards' ? ['1205', '1030', '2087'] : []
    return { totalSlots: 3, confidentCount: ids.length, matchedIds: ids,
      avgScore: ids.length ? 0.95 : 0, elapsedMs: 0,
      slotMatches: new Map(ids.map((augmentId, index) => [index, { augmentId, confident: true, score: 0.95 }])) }
  }
}))
vi.mock('../src/main/ocr/augmentOcr', async importOriginal => {
  const actual = await importOriginal<typeof import('../src/main/ocr/augmentOcr')>()
  return { ...actual, captureScreenAndRecognizeAugments: mocks.capture.mockImplementation(actual.captureScreenAndRecognizeAugments) }
})
import { recomputeRealGameState, tickSpatialVisionAndCursor, triggerManualHudOcr } from '../src/main/game/visionLoop'
import { shoppingAvailability } from '../src/shared/augmentSelection'

interface ImageFixture {
  isEmpty(): boolean
  getSize(): { width: number; height: number }
  crop(rect: { width: number; height: number }): ImageFixture
  toBitmap(): Buffer
}
function image(width = 1920, height = 1080): ImageFixture {
  return { isEmpty: () => false, getSize: () => ({ width, height }),
    crop: rect => image(rect.width, rect.height),
    toBitmap: () => {
      const bytes = Buffer.alloc(width * height * 4)
      if (mocks.frame === 'cards') {
        for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
          const offset = (y * width + x) * 4, value = x < width / 2 ? 40 : 200
          bytes[offset] = bytes[offset + 1] = bytes[offset + 2] = value
          bytes[offset + 3] = 255
        }
      }
      return bytes
    } }
}
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-01T00:00:00+08:00'))
  vi.clearAllMocks()
  Object.assign(mocks.runtime, {
    simulatorActive: false, latestLive: null, latestLcu: null, gameState: makeGameState(),
    wasLiveInGame: false, wasInChampSelect: false, wasDeadInLive: false, lastLiveMatchStats: null,
    lastRespawnedAt: 0, closedOfferMilestones: new Set(), milestoneAttempts: new Map(),
    currentPrefs: { autoOcrOnMilestone: true, releaseMainOnMatch: false },
    hudWindow: null, mainWindow: null, lastOcrScanAt: 0, ocrBusy: false, emptyOfferScans: 0,
    matchEnteredAt: Date.now(), manuallyHiddenHud: false
  })
  recomputeRealGameState()
  mocks.getBundle.mockReturnValue(readSeedBundle())
  mocks.frame = 'empty'
  mocks.readFrame.mockImplementation(async () => image())
  mocks.runtime.latestLive = {
    modeSupport: { status: 'supported', queueId: 2400, gameId: '123', ruleset: 'unverified', reason: 'Mayhem fixture' },
    inGame: true, myHeroId: '22', allyHeroIds: ['22'], enemyHeroIds: [], enemyPlayers: [],
    currentLevel: 7, currentGold: 1400, isDead: true, isAugmentMilestone: true, currentItemIds: [],
    myKills: 0, myDeaths: 1, myAssists: 0, gameTimeSec: 300, matchResult: 'unknown'
  }
  recomputeRealGameState()
})
afterEach(() => vi.useRealTimers())

describe('BUG-024/025 closure through the real OCR signature cache', () => {
  it.each([false, true])('clears an old empty signature after manual recognition (auto=%s)', async automatic => {
    await tickSpatialVisionAndCursor() // Establish an actual cached empty strip.
    mocks.runtime.currentPrefs.autoOcrOnMilestone = automatic
    mocks.frame = 'cards'
    await triggerManualHudOcr()
    expect(mocks.runtime.gameState.candidateAugmentIds).toHaveLength(3)
    mocks.frame = 'empty' // A fast in-game choice returns to the earlier empty pixels.
    for (let frame = 0; frame < 6; frame++) {
      vi.advanceTimersByTime(500)
      await tickSpatialVisionAndCursor()
    }
    expect(mocks.runtime.gameState.augmentSelection?.phase).toBe('dismissed')
    expect(mocks.runtime.gameState.candidateAugmentIds).toEqual([])
    expect(shoppingAvailability(mocks.runtime.gameState).status).toBe('ready')
    expect(mocks.runtime.gameState.pickedAugmentIds).toEqual([])
  })
})
