import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createPickTracker,
  recordCardClick,
  trackOffer,
  refreshPreDismissBaseline
} from '../src/main/game/augmentPickTracker'
import { observeAugmentOffer } from '../src/main/game/augmentSelection'
import { createMidGameRecoveryState } from '../src/main/game/midGameRecovery'
import type { ExtendedOcrResult } from '../src/main/ocr/augmentOcr'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'

const mocks = vi.hoisted(() => ({
  runtime: {} as typeof import('../src/main/state/runtimeStore').runtime,
  capture: vi.fn(),
  bundle: vi.fn(),
  broadcast: vi.fn(),
  hasFingerprint: vi.fn((_id: string) => true)
}))
vi.mock('../src/main/state/runtimeStore', () => ({
  runtime: mocks.runtime,
  syncService: { getBundle: mocks.bundle },
  broadcastGameState: mocks.broadcast
}))
vi.mock('../src/main/game/augmentClickObserver', () => ({ syncAugmentClickObserver: vi.fn() }))
vi.mock('../src/main/logger/diagLogger', () => ({ logDiag: vi.fn() }))
vi.mock('../src/main/ocr/augmentOcr', () => ({ captureScreenAndRecognizeAugments: mocks.capture }))
vi.mock('../src/main/ocr/iconFingerprintStore', () => ({
  hasCompiledIconFingerprint: mocks.hasFingerprint
}))
vi.mock('../src/main/window/windowManager', () => ({
  isLeagueCurrentlyForeground: () => true,
  syncHudBoundsToLeagueWindow: vi.fn(),
  toggleSpatialHud: vi.fn()
}))
import {
  handleCurrentOffer,
  resetVisionOfferPollingState,
  tickSpatialOfferRecognition
} from '../src/main/game/visionOfferLoop'

const ids = ['1048', '1006', '1001']
const empty = (): ExtendedOcrResult => ({
  success: false,
  matchedAugmentIds: [],
  cardSlots: [],
  rawTexts: [],
  totalSlots: 3,
  confidence: 0,
  elapsedMs: 3,
  visualChanged: true
})
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(10_000)
  vi.clearAllMocks()
  resetVisionOfferPollingState()
  const slots = ids.map((augmentId, index) => ({
    augmentId,
    slotIndex: index as 0 | 1 | 2,
    totalSlots: 3 as const,
    xRatio: 0.2 + index * 0.3,
    yRatio: 0.208
  }))
  const state = observeAugmentOffer(
    makeGameState({
      connectionMode: 'live-in-game',
      myHeroId: '22',
      currentLevel: 3,
      currentItemIds: ['1055']
    }),
    ids,
    slots
  )
  Object.assign(mocks.runtime, {
    gameState: state,
    pickTracker: trackOffer(createPickTracker(), state, 9000),
    midGameRecovery: { ...createMidGameRecoveryState(0), lastCompleteOfferAt: 9990 },
    emptyOfferScans: 0,
    closedOfferMilestones: new Set(),
    closedOfferAt: new Map(),
    simulatorActive: false,
    ocrBusy: false,
    latestLive: { ...state, inGame: true, currentLevel: 3 },
    lastOcrScanAt: 0,
    currentPrefs: { autoOcrOnMilestone: true, ocrEngineMode: 'auto' },
    manuallyHiddenHud: false,
    hudCaptureMaskRects: []
  })
  mocks.bundle.mockReturnValue(readSeedBundle())
  mocks.capture.mockResolvedValue(empty())
  mocks.hasFingerprint.mockReturnValue(true)
})
afterEach(() => vi.useRealTimers())

describe('Batch 5B fast offer dismissal', () => {
  it.each([180, 200, 250])(
    'dismisses after one empty frame at click+%sms and retains the frozen pick baseline',
    (delay) => {
      mocks.runtime.pickTracker = recordCardClick(mocks.runtime.pickTracker, '1048', 10_000)
      const baseline = mocks.runtime.pickTracker.preDismissBaseline
      mocks.runtime.pickTracker = refreshPreDismissBaseline(mocks.runtime.pickTracker, {
        ...mocks.runtime.gameState,
        currentItemIds: ['1055', '3031']
      })
      handleCurrentOffer(empty(), 10_000 + delay)
      expect(mocks.runtime.gameState.cardSlots).toEqual([])
      expect(mocks.runtime.gameState.pickedAugments?.at(-1)).toMatchObject({
        augmentId: '1048',
        source: 'auto-inferred'
      })
      expect(mocks.runtime.pickTracker.preDismissBaseline).toBe(baseline)
      expect(mocks.broadcast).toHaveBeenCalledOnce()
    }
  )
  it('retains the offer at 179ms and requires two empty observations without a valid current click', () => {
    mocks.runtime.pickTracker = recordCardClick(mocks.runtime.pickTracker, '1048', 10_000)
    handleCurrentOffer(empty(), 10_179)
    expect(mocks.runtime.gameState.cardSlots).toHaveLength(3)
    mocks.runtime.pickTracker.click = { augmentId: 'not-in-this-offer', at: 10_000 }
    mocks.runtime.emptyOfferScans = 0
    handleCurrentOffer(empty(), 11_000)
    expect(mocks.runtime.gameState.cardSlots).toHaveLength(3)
    handleCurrentOffer(empty(), 11_300)
    expect(mocks.runtime.gameState.cardSlots).toEqual([])
  })
  it.each(['timeout', 'ocr-error'] as const)(
    'never treats %s as an empty card frame after a valid click',
    (diagnosticReason) => {
      mocks.runtime.pickTracker = recordCardClick(mocks.runtime.pickTracker, '1048', 10_000)
      handleCurrentOffer({ ...empty(), diagnosticReason }, 10_200)
      handleCurrentOffer({ ...empty(), diagnosticReason }, 10_500)
      expect(mocks.runtime.emptyOfferScans).toBe(0)
      expect(mocks.runtime.pickTracker.firstMissingAt).toBe(0)
      expect(mocks.runtime.gameState.cardSlots).toHaveLength(3)
    }
  )
  it('scans open offers every 700ms under normal polling', async () => {
    mocks.runtime.lastOcrScanAt = 10_000
    vi.setSystemTime(10_300)
    await tickSpatialOfferRecognition()
    expect(mocks.capture).not.toHaveBeenCalled()
    vi.setSystemTime(10_699)
    await tickSpatialOfferRecognition()
    expect(mocks.capture).not.toHaveBeenCalled()
    vi.setSystemTime(10_700)
    await tickSpatialOfferRecognition()
    expect(mocks.capture).toHaveBeenCalledOnce()
  })
  it.each([true, false])(
    'allows one 150ms scan per new click and gates the empty-frame fast path on fingerprints (%s)',
    async (allFingerprints) => {
      mocks.runtime.pickTracker = recordCardClick(mocks.runtime.pickTracker, '1048', 10_000)
      mocks.runtime.lastOcrScanAt = 10_000
      mocks.hasFingerprint.mockImplementation((id) => allFingerprints || id !== '1006')
      mocks.capture.mockResolvedValue({ ...empty(), skippedUnchanged: true })

      vi.setSystemTime(10_149)
      await tickSpatialOfferRecognition()
      expect(mocks.capture).not.toHaveBeenCalled()
      vi.setSystemTime(10_150)
      await tickSpatialOfferRecognition()
      expect(mocks.capture).toHaveBeenCalledOnce()
      expect(mocks.capture.mock.calls[0][3].skipOcrOnEmptyClickCheck).toBe(allFingerprints)

      vi.setSystemTime(10_300)
      await tickSpatialOfferRecognition()
      expect(mocks.capture).toHaveBeenCalledOnce()
      vi.setSystemTime(10_850)
      await tickSpatialOfferRecognition()
      expect(mocks.capture).toHaveBeenCalledTimes(2)
      mocks.runtime.pickTracker = recordCardClick(mocks.runtime.pickTracker, '1006', 10_700)
      vi.setSystemTime(11_000)
      await tickSpatialOfferRecognition()
      expect(mocks.capture).toHaveBeenCalledTimes(3)
      expect(mocks.capture.mock.calls[2][3].skipOcrOnEmptyClickCheck).toBe(allFingerprints)

      mocks.runtime.pickTracker = recordCardClick(mocks.runtime.pickTracker, '1006', 11_000)
      vi.setSystemTime(11_149)
      await tickSpatialOfferRecognition()
      expect(mocks.capture).toHaveBeenCalledTimes(3)
      vi.setSystemTime(11_150)
      await tickSpatialOfferRecognition()
      expect(mocks.capture).toHaveBeenCalledTimes(4)
    }
  )
})
