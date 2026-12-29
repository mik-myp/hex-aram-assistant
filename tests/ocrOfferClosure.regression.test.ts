import { createPickTracker } from '../src/main/game/augmentPickTracker'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'
import {
  createMidGameRecoveryState,
  recordPartialOfferFrame
} from '../src/main/game/midGameRecovery'
import { observeAugmentOffer } from '../src/main/game/augmentSelection'

const mocks = vi.hoisted(() => ({
  runtime: {} as typeof import('../src/main/state/runtimeStore').runtime,
  frame: 'empty' as 'empty' | 'cards',
  capture: vi.fn(),
  getBundle: vi.fn(),
  readFrame: vi.fn()
}))
vi.mock('electron', () => ({
  nativeImage: { createFromBitmap: vi.fn(() => ({ toPNG: () => Buffer.alloc(0) })) }
}))
vi.mock('../src/main/state/runtimeStore', () => ({
  runtime: mocks.runtime,
  syncService: { getBundle: mocks.getBundle, getSeedBundle: mocks.getBundle },
  broadcastGameState: vi.fn()
}))
vi.mock('../src/main/logger/diagLogger', () => ({ logDiag: vi.fn() }))
vi.mock('../src/main/window/windowManager', () => ({
  clearHudIdleDestroyTimer: vi.fn(),
  ensureHudTopmost: vi.fn(),
  isLeagueCurrentlyForeground: () => true,
  scheduleIdleHudHibernation: vi.fn(),
  syncHudBoundsToLeagueWindow: vi.fn(),
  toggleSpatialHud: vi.fn(),
  updateElevationMismatchWarning: vi.fn()
}))
vi.mock('../src/main/ocr/win32ScreenCapture', () => ({
  captureDesktopFallbackImage: mocks.readFrame,
  captureWin32RegionBgra: vi.fn(),
  cropBgraSubRegion: () => null,
  isWin32FastCaptureAvailable: () => false,
  isExclusiveFullscreenSuspected: () => false
}))
vi.mock('../src/main/ocr/iconFingerprintStore', () => ({
  getIconFingerprintCount: () => 0,
  hasCompiledIconFingerprint: () => false
}))
vi.mock('../src/main/ocr/winrtOcrAdapter', () => ({
  getWinrtOcrBackend: () => 'none',
  getWinNativeOcrSupportState: () => false,
  getWinrtNativeOcrLastError: () => null,
  isWinrtWorkerAlive: () => false,
  terminateWinrtOcrWorker: vi.fn(),
  tryWindowsNativeOcrOnBgra: vi
    .fn()
    .mockResolvedValue({ status: 'error', errorCode: 'unavailable' }),
  tryWindowsNativeOcrOnBuffer: vi
    .fn()
    .mockResolvedValue({ status: 'error', errorCode: 'unavailable' })
}))
vi.mock('../src/main/ocr/iconFusionPass', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../src/main/ocr/iconFusionPass')>()),
  runIconMatchOnCardBand: () => {
    const ids = mocks.frame === 'cards' ? ['1205', '1030', '2087'] : []
    return {
      totalSlots: 3,
      confidentCount: ids.length,
      matchedIds: ids,
      avgScore: ids.length ? 0.95 : 0,
      elapsedMs: 0,
      slotMatches: new Map(
        ids.map((augmentId, index) => [index, { augmentId, confident: true, score: 0.95 }])
      )
    }
  }
}))
vi.mock('../src/main/ocr/augmentOcr', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/main/ocr/augmentOcr')>()
  return {
    ...actual,
    captureScreenAndRecognizeAugments: mocks.capture.mockImplementation(
      actual.captureScreenAndRecognizeAugments
    )
  }
})
import {
  recomputeRealGameState,
  tickSpatialVisionAndCursor,
  triggerManualHudOcr
} from '../src/main/game/visionLoop'
import { shoppingAvailability } from '../src/shared/augmentSelection'
import { resetVisionOfferPollingState } from '../src/main/game/visionOfferLoop'

interface ImageFixture {
  isEmpty(): boolean
  getSize(): { width: number; height: number }
  crop(rect: { width: number; height: number }): ImageFixture
  toBitmap(): Buffer
}
function image(width = 1920, height = 1080): ImageFixture {
  return {
    isEmpty: () => false,
    getSize: () => ({ width, height }),
    crop: (rect) => image(rect.width, rect.height),
    toBitmap: () => {
      const bytes = Buffer.alloc(width * height * 4)
      if (mocks.frame === 'cards') {
        for (let y = 0; y < height; y++)
          for (let x = 0; x < width; x++) {
            const offset = (y * width + x) * 4,
              value = x < width / 2 ? 40 : 200
            bytes[offset] = bytes[offset + 1] = bytes[offset + 2] = value
            bytes[offset + 3] = 255
          }
      }
      return bytes
    }
  }
}
beforeEach(async () => {
  const actualOcr = await vi.importActual<typeof import('../src/main/ocr/augmentOcr')>(
    '../src/main/ocr/augmentOcr'
  )
  mocks.capture.mockReset()
  mocks.capture.mockImplementation(actualOcr.captureScreenAndRecognizeAugments)
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-01T00:00:00+08:00'))
  vi.clearAllMocks()
  Object.assign(mocks.runtime, {
    pickTracker: createPickTracker(),
    simulatorActive: false,
    latestLive: null,
    latestLcu: null,
    gameState: makeGameState(),
    wasLiveInGame: false,
    wasInChampSelect: false,
    wasDeadInLive: false,
    lastRespawnedAt: 0,
    closedOfferMilestones: new Set(),
    closedOfferAt: new Map(),
    midGameRecovery: createMidGameRecoveryState(Date.now()),
    milestoneAttempts: new Map(),
    currentPrefs: { autoOcrOnMilestone: true, releaseMainOnMatch: false },
    hudWindow: null,
    mainWindow: null,
    lastOcrScanAt: 0,
    ocrBusy: false,
    emptyOfferScans: 0,
    manuallyHiddenHud: false,
    hudCaptureMaskRects: []
  })
  recomputeRealGameState()
  mocks.getBundle.mockReturnValue(readSeedBundle())
  mocks.frame = 'empty'
  mocks.readFrame.mockImplementation(async () => image())
  mocks.runtime.latestLive = {
    modeSupport: {
      status: 'supported',
      queueId: 2400,
      gameId: '123',
      ruleset: 'unverified',
      reason: 'Mayhem fixture'
    },
    inGame: true,
    myHeroId: '22',
    allyHeroIds: ['22'],
    enemyHeroIds: [],
    enemyPlayers: [],
    currentLevel: 7,
    currentGold: 1400,
    isDead: true,
    isAugmentMilestone: true,
    currentItemIds: [],
    gameTimeSec: 300
  }
  recomputeRealGameState()
  resetVisionOfferPollingState()
})
afterEach(() => vi.useRealTimers())

describe('BUG-024/025 closure through the real OCR signature cache', () => {
  it.each(['missing', 'empty', 'exception'] as const)(
    'preserves the current offer and click evidence through repeated %s captures',
    async (failure) => {
      mocks.frame = 'cards'
      await triggerManualHudOcr()
      const offered = mocks.runtime.gameState
      const click = { augmentId: '1205', at: Date.now() }
      mocks.runtime.pickTracker = { ...mocks.runtime.pickTracker, click }
      if (failure === 'missing') mocks.readFrame.mockResolvedValue(null)
      else if (failure === 'empty')
        mocks.readFrame.mockResolvedValue({ ...image(), isEmpty: () => true })
      else mocks.readFrame.mockRejectedValue(new Error('capture unavailable'))

      for (let frame = 0; frame < 3; frame++) {
        vi.advanceTimersByTime(500)
        await tickSpatialVisionAndCursor()
      }

      expect(mocks.runtime.gameState.candidateAugmentIds).toEqual(offered.candidateAugmentIds)
      expect(mocks.runtime.gameState.cardSlots).toEqual(offered.cardSlots)
      expect(mocks.runtime.gameState.pickedAugmentIds).toEqual([])
      expect(mocks.runtime.pickTracker.click).toEqual(click)
      expect(mocks.runtime.pickTracker.firstMissingAt).toBe(0)
      expect(mocks.runtime.emptyOfferScans).toBe(0)
      expect(mocks.runtime.closedOfferAt.size).toBe(0)

      mocks.frame = 'empty'
      mocks.readFrame.mockImplementation(async () => image())
      for (let frame = 0; frame < 3; frame++) {
        vi.advanceTimersByTime(500)
        await tickSpatialVisionAndCursor()
      }
      expect(mocks.runtime.gameState.candidateAugmentIds).toEqual([])
    }
  )

  it('publishes two stable partial cards on the second 2200ms cold-window scan', async () => {
    mocks.runtime.latestLive!.isDead = false
    mocks.runtime.midGameRecovery.bootstrapUntil = 0
    mocks.capture.mockResolvedValue({
      success: true,
      matchedAugmentIds: ['1205', '1030'],
      cardSlots: [
        { slotIndex: 0, totalSlots: 3, augmentId: '1205', xRatio: 0.25, yRatio: 0.2 },
        { slotIndex: 1, totalSlots: 3, augmentId: '1030', xRatio: 0.5, yRatio: 0.2 }
      ],
      totalSlots: 3,
      rawTexts: [],
      confidence: 0.9,
      elapsedMs: 12
    })
    await tickSpatialVisionAndCursor()
    expect(mocks.runtime.gameState.cardSlots).toHaveLength(0)
    vi.advanceTimersByTime(2200)
    await tickSpatialVisionAndCursor()
    expect(mocks.runtime.gameState.candidateAugmentIds).toEqual(['1205', '1030'])
    expect(mocks.runtime.gameState.unrecognizedCardSlots).toEqual([2])
  })

  it('never auto-publishes successive single-card noise from empty HUD state', async () => {
    const partial = (id: string) => ({
      success: true,
      matchedAugmentIds: [id],
      cardSlots: [
        { slotIndex: 0 as const, totalSlots: 3 as const, augmentId: id, xRatio: 0.25, yRatio: 0.2 }
      ],
      totalSlots: 3 as const,
      rawTexts: [],
      confidence: 0.95,
      elapsedMs: 1
    })
    mocks.capture.mockResolvedValueOnce(partial('1205'))
    await tickSpatialVisionAndCursor()
    vi.advanceTimersByTime(600)
    mocks.capture.mockResolvedValueOnce(partial('1030'))
    await tickSpatialVisionAndCursor()
    expect(mocks.runtime.gameState.candidateAugmentIds).toEqual([])
    expect(mocks.runtime.gameState.cardSlots).toEqual([])
  })

  it.each([false, true])(
    'clears an old empty signature after manual recognition (auto=%s)',
    async (automatic) => {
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
    }
  )

  it('passes HUD masks and retains a complete offer through a partial frame of its original cards', async () => {
    const masks = [{ xRatio: 0.2, yRatio: 0.1, widthRatio: 0.1, heightRatio: 0.08 }]
    mocks.runtime.hudCaptureMaskRects = masks
    mocks.capture.mockResolvedValue({
      success: true,
      matchedAugmentIds: ['1205', '1030'],
      cardSlots: [
        { slotIndex: 0, totalSlots: 3, augmentId: '1205', xRatio: 0.25, yRatio: 0.2 },
        { slotIndex: 1, totalSlots: 3, augmentId: '1030', xRatio: 0.5, yRatio: 0.2 }
      ],
      totalSlots: 3,
      rawTexts: [],
      confidence: 0.9,
      elapsedMs: 12
    })

    mocks.runtime.gameState = observeAugmentOffer(
      mocks.runtime.gameState,
      ['1205', '1030', '2087'],
      [
        { slotIndex: 0, totalSlots: 3, augmentId: '1205', xRatio: 0.25, yRatio: 0.2 },
        { slotIndex: 1, totalSlots: 3, augmentId: '1030', xRatio: 0.5, yRatio: 0.2 },
        { slotIndex: 2, totalSlots: 3, augmentId: '2087', xRatio: 0.75, yRatio: 0.2 }
      ]
    )
    mocks.runtime.gameState.offerTotalSlots = 3
    const click = { augmentId: '1205', at: Date.now() }
    mocks.runtime.pickTracker = { ...mocks.runtime.pickTracker, click }
    mocks.runtime.midGameRecovery = recordPartialOfferFrame(
      mocks.runtime.midGameRecovery,
      Date.now(),
      3,
      3
    )

    for (let frame = 0; frame < 5; frame++) {
      vi.advanceTimersByTime(500)
      mocks.runtime.lastOcrScanAt = 0
      await tickSpatialVisionAndCursor()
    }
    expect(mocks.capture.mock.calls[0]?.[3]).toMatchObject({ hudCaptureMaskRects: masks })
    expect(mocks.runtime.gameState.cardSlots).toHaveLength(3)
    expect(mocks.runtime.gameState.candidateAugmentIds).toEqual(['1205', '1030', '2087'])
    expect(mocks.runtime.gameState.offerTotalSlots).toBe(3)
    expect(mocks.runtime.pickTracker.click).toEqual(click)
  })

  it('runs match entry prewarm cleanly when process.platform is win32', () => {
    const platformSpy = vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    try {
      vi.advanceTimersByTime(30_000)
      mocks.runtime.wasLiveInGame = false
      expect(() => recomputeRealGameState()).not.toThrow()
    } finally {
      platformSpy.mockRestore()
    }
  })
})
