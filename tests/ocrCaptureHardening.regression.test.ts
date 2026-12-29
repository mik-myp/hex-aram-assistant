import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPickTracker, recordCardClick } from '../src/main/game/augmentPickTracker'
import {
  createMidGameRecoveryState,
  observeMidGameProgress
} from '../src/main/game/midGameRecovery'
import type { ParsedOcrPass } from '../src/main/ocr/ocrColumnMatcher'
import { DEFAULT_USER_PREFERENCES } from '../src/shared/configSchema'
import { computeOcrWideFallbackRect } from '../src/shared/layoutGeometry'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'
const mocks = vi.hoisted(() => ({
  capture: vi.fn(),
  ocr: vi.fn(),
  icons: vi.fn(),
  bitmap: vi.fn(),
  nativeOcr: vi.fn(),
  tesseract: vi.fn(),
  logDiag: vi.fn(),
  changed: true,
  contrastSpan: 100,
  fingerprintCount: 0,
  winRtState: true,
  exclusiveFullscreen: false,
  getBundle: vi.fn(),
  runtime: {} as typeof import('../src/main/state/runtimeStore').runtime
}))
vi.mock('electron', () => ({ nativeImage: { createFromBitmap: mocks.bitmap } }))
vi.mock('../src/main/ocr/win32ScreenCapture', async (original) => ({
  ...(await original<typeof import('../src/main/ocr/win32ScreenCapture')>()),
  captureWin32RegionBgra: mocks.capture,
  isWin32FastCaptureAvailable: () => true,
  isExclusiveFullscreenSuspected: () => mocks.exclusiveFullscreen
}))
vi.mock('../src/main/ocr/ocrEngineRouter', () => ({
  runBestAvailableOcrOnBuffer: mocks.ocr,
  runBestAvailableOcrOnBgra: mocks.ocr
}))
vi.mock('../src/main/ocr/iconFingerprintStore', () => ({
  getCompiledIconTemplates: () => [],
  getIconFingerprintCount: () => mocks.fingerprintCount,
  hasCompiledIconFingerprint: () => false
}))
vi.mock('../src/main/ocr/iconFusionPass', async (original) => ({
  ...(await original<typeof import('../src/main/ocr/iconFusionPass')>()),
  runIconMatchOnCardBand: mocks.icons,
  rerunIconMatchForCardCount: () => null
}))
vi.mock('../src/main/ocr/ocrRecoveryPipeline', () => ({
  recoverMissingOcrSlots: async (p: { current: ParsedOcrPass }) => p.current
}))
vi.mock('../src/main/ocr/winrtOcrAdapter', () => ({
  getWinNativeOcrSupportState: () => mocks.winRtState,
  getWinrtNativeOcrLastError: () => null,
  isWinrtWorkerAlive: () => false,
  tryWindowsNativeOcrOnBuffer: mocks.nativeOcr,
  tryWindowsNativeOcrOnBgra: mocks.nativeOcr,
  terminateWinrtOcrWorker: vi.fn()
}))
vi.mock('../src/main/logger/diagLogger', () => ({ logDiag: mocks.logDiag }))
vi.mock('../src/main/state/runtimeStore', () => ({
  runtime: mocks.runtime,
  syncService: { getBundle: mocks.getBundle },
  broadcastGameState: vi.fn()
}))
vi.mock('../src/main/window/windowManager', () => ({
  isLeagueCurrentlyForeground: () => true,
  syncHudBoundsToLeagueWindow: vi.fn(),
  toggleSpatialHud: vi.fn()
}))
vi.mock('../src/main/game/augmentClickObserver', () => ({ syncAugmentClickObserver: vi.fn() }))
vi.mock('../src/main/ocr/tesseractOcrAdapter', () => ({
  computeBgraVisualSignature: () => ({
    sig: new Uint8Array([1]),
    contrastSpan: mocks.contrastSpan
  }),
  hasVisualFrameChanged: (previous: Uint8Array | null) => previous === null || mocks.changed,
  runTesseractPassOnBuffer: mocks.tesseract,
  touchTesseractIdleTimer: vi.fn(),
  terminateTesseractWorker: vi.fn().mockResolvedValue(undefined)
}))
import {
  handleCurrentOffer,
  resetVisionOfferPollingState,
  tickSpatialOfferRecognition
} from '../src/main/game/visionOfferLoop'
import {
  captureScreenAndRecognizeAugments,
  resetAutoOcrVisualCache
} from '../src/main/ocr/augmentOcr'
import { buildResultFromPass, recognizeFromCardBandBgra } from '../src/main/ocr/cardBandRecognition'
import { getOcrTelemetryStats, resetOcrTelemetryStats } from '../src/main/ocr/ocrTelemetry'
const empty = (): ParsedOcrPass => ({
  matchedIds: [],
  slotMap: new Map(),
  rawLines: [],
  avgConf: 0
})
const full = (
  [left, middle, right]: readonly [string, string, string] = ['a', 'b', 'c']
): ParsedOcrPass => ({
  matchedIds: [left, middle, right],
  slotMap: new Map([
    [0, left],
    [1, middle],
    [2, right]
  ]),
  totalSlots: 3,
  rawLines: [],
  avgConf: 0.99
})
const phys = { x: 20, y: 30, width: 1920, height: 1080 }
beforeEach(() => {
  vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
  vi.clearAllMocks()
  resetAutoOcrVisualCache(true)
  mocks.changed = true
  mocks.contrastSpan = 100
  mocks.fingerprintCount = 0
  mocks.winRtState = true
  mocks.exclusiveFullscreen = false
  mocks.capture.mockImplementation((rect: { width: number; height: number }) => ({
    bgra: Buffer.alloc(rect.width * rect.height * 4, 140)
  }))
  mocks.bitmap.mockImplementation((bitmap: Buffer, size: { width: number; height: number }) => {
    const image = {
      toPNG: () => Buffer.from('PNG'),
      toBitmap: () => bitmap,
      getSize: () => size,
      resize: () => image
    }
    return image
  })
  mocks.ocr.mockReset().mockResolvedValue(empty())
  mocks.logDiag.mockReset()
  resetOcrTelemetryStats()
  mocks.nativeOcr.mockReset().mockResolvedValue({ status: 'error', errorCode: 'timeout' })
  mocks.tesseract.mockReset().mockResolvedValue(empty())
  mocks.icons.mockReturnValue({
    totalSlots: 3,
    confidentCount: 0,
    matchedIds: [],
    avgScore: 0,
    elapsedMs: 0,
    bestScore: 0,
    hasCardEvidence: false,
    slotMatches: new Map()
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})
const recognize = (mode: 'manual' | 'auto-poll') =>
  captureScreenAndRecognizeAugments({}, undefined, 'auto', {
    mode,
    trackedPhysicalBounds: phys,
    hudCaptureMaskRects: [{ xRatio: 0.1, yRatio: 0.2, widthRatio: 0.1, heightRatio: 0.1 }]
  })
describe('Win32 GDI manual and automatic fallback pipeline', () => {
  it('captures a wider masked region and preserves its physical-to-game OCR origin', async () => {
    mocks.ocr.mockResolvedValueOnce(empty()).mockResolvedValueOnce(full())
    const result = await recognize('manual')
    expect(result.matchedAugmentIds).toHaveLength(3)
    const wide = computeOcrWideFallbackRect(phys.width, phys.height)
    expect(mocks.capture).toHaveBeenLastCalledWith({
      ...wide,
      x: wide.x + phys.x,
      y: wide.y + phys.y
    })
    expect(mocks.ocr.mock.calls.at(-1)?.[6]).toEqual({
      stripOriginX: wide.x,
      stripScale: 1,
      gameW: 1920,
      gameH: 1080
    })
    const bitmap = mocks.ocr.mock.calls.at(-1)?.[0] as Buffer
    const maskedX = Math.floor(0.1 * phys.width)
    const maskedY = Math.floor(0.2 * phys.height)
    const offset = ((maskedY - wide.y) * wide.width + maskedX - wide.x) * 4
    expect([...bitmap.subarray(offset, offset + 4)]).toEqual([0, 0, 0, 255])
  })
  it('still executes title OCR when all icon cards are confident in manual mode', async () => {
    mocks.icons.mockReturnValue({
      totalSlots: 3,
      confidentCount: 3,
      matchedIds: ['a', 'b', 'c'],
      avgScore: 0.99,
      bestScore: 0.99,
      hasCardEvidence: true,
      elapsedMs: 0,
      slotMatches: new Map(
        [0, 1, 2].map((slot, i) => [
          slot,
          { augmentId: ['a', 'b', 'c'][i], score: 0.99, confident: true, margin: 0.5 }
        ])
      )
    })
    await recognize('manual')
    expect(mocks.ocr).toHaveBeenCalledOnce()
    expect(mocks.ocr.mock.calls[0][5]).toBe(false)
  })
  it('blocks a 3-card Prismatic Stat Anvil whose icons match augments when title OCR finds zero augment names', async () => {
    mocks.icons.mockReturnValue({
      totalSlots: 3,
      confidentCount: 3,
      matchedIds: ['a', 'b', 'c'],
      avgScore: 0.94,
      bestScore: 0.96,
      hasCardEvidence: true,
      elapsedMs: 3,
      slotMatches: new Map(
        [0, 1, 2].map((slot, i) => [
          slot as 0 | 1 | 2,
          { augmentId: ['a', 'b', 'c'][i], score: 0.94, confident: true, margin: 0.35 }
        ])
      )
    })
    mocks.ocr.mockResolvedValue({
      ...empty(),
      rawLines: ['棱彩属性锻造器', '+45% 攻击速度', '+40 技能急速']
    })
    const result = await recognizeFromCardBandBgra({
      bandBgra: Buffer.alloc(1920 * 1080 * 4, 140),
      bandRect: { x: 0, y: 0, width: 1920, height: 1080 },
      gameW: 1920,
      gameH: 1080,
      augments: {},
      engineMode: 'auto',
      isAutoPoll: true,
      skipIfUnchanged: false,
      startMs: Date.now(),
      sourceTag: 'stat-anvil',
      offerCurrentlyOpen: false
    })
    expect(mocks.ocr).toHaveBeenCalledOnce()
    expect(result.success).toBe(false)
    expect(result.matchedAugmentIds).toEqual([])
    expect(result.diagnosticReason).toBe('non-augment-title-guard')
    expect(result.cardEvidence).toBe(false)
    expect(getOcrTelemetryStats().iconFastHit).toBe(0)
  })
  it('still uses 3ms iconFastHit while a real augment offer is already verified open', async () => {
    mocks.icons.mockReturnValue({
      totalSlots: 3,
      confidentCount: 3,
      matchedIds: ['a', 'b', 'c'],
      avgScore: 0.94,
      bestScore: 0.96,
      hasCardEvidence: true,
      elapsedMs: 3,
      slotMatches: new Map(
        [0, 1, 2].map((slot, i) => [
          slot as 0 | 1 | 2,
          { augmentId: ['a', 'b', 'c'][i], score: 0.94, confident: true, margin: 0.35 }
        ])
      )
    })
    const result = await recognizeFromCardBandBgra({
      bandBgra: Buffer.alloc(1920 * 1080 * 4, 140),
      bandRect: { x: 0, y: 0, width: 1920, height: 1080 },
      gameW: 1920,
      gameH: 1080,
      augments: {},
      engineMode: 'auto',
      isAutoPoll: true,
      skipIfUnchanged: false,
      startMs: Date.now(),
      sourceTag: 'open-offer',
      offerCurrentlyOpen: true
    })
    expect(mocks.ocr).not.toHaveBeenCalled()
    expect(result.success).toBe(true)
    expect(result.matchedAugmentIds).toEqual(['a', 'b', 'c'])
    expect(getOcrTelemetryStats().iconFastHit).toBe(1)
  })
  it('keeps an already-open Prismatic offer alive when WinRT misses a shimmering frame while icons remain visible', async () => {
    mocks.icons.mockReturnValue({
      totalSlots: 3,
      confidentCount: 2,
      matchedIds: ['a', 'b'],
      avgScore: 0.94,
      bestScore: 0.95,
      hasCardEvidence: true,
      elapsedMs: 3,
      slotMatches: new Map([
        [0, { augmentId: 'a', score: 0.95, confident: true, margin: 0.32 }],
        [1, { augmentId: 'b', score: 0.93, confident: true, margin: 0.28 }]
      ])
    })
    mocks.ocr.mockResolvedValue({
      ...empty(),
      rawLines: ['一一', '·']
    })
    const result = await recognizeFromCardBandBgra({
      bandBgra: Buffer.alloc(1920 * 1080 * 4, 140),
      bandRect: { x: 0, y: 0, width: 1920, height: 1080 },
      gameW: 1920,
      gameH: 1080,
      augments: {},
      engineMode: 'auto',
      isAutoPoll: true,
      skipIfUnchanged: false,
      startMs: Date.now(),
      sourceTag: 'open-prismatic-shimmer',
      offerCurrentlyOpen: true
    })
    expect(result.diagnosticReason).not.toBe('non-augment-title-guard')
    expect(result.success).toBe(true)
    expect(result.matchedAugmentIds).toEqual(['a', 'b'])
  })
  it('still blocks an explicit Stat Anvil screen even if an older augment offer was open', async () => {
    mocks.icons.mockReturnValue({
      totalSlots: 3,
      confidentCount: 2,
      matchedIds: ['a', 'b'],
      avgScore: 0.94,
      bestScore: 0.95,
      hasCardEvidence: true,
      elapsedMs: 3,
      slotMatches: new Map([
        [0, { augmentId: 'a', score: 0.95, confident: true, margin: 0.32 }],
        [1, { augmentId: 'b', score: 0.93, confident: true, margin: 0.28 }]
      ])
    })
    mocks.ocr.mockResolvedValue({
      ...empty(),
      rawLines: ['棱彩属性锻造器', '+45% 攻击速度']
    })
    const result = await recognizeFromCardBandBgra({
      bandBgra: Buffer.alloc(1920 * 1080 * 4, 140),
      bandRect: { x: 0, y: 0, width: 1920, height: 1080 },
      gameW: 1920,
      gameH: 1080,
      augments: {},
      engineMode: 'auto',
      isAutoPoll: true,
      skipIfUnchanged: false,
      startMs: Date.now(),
      sourceTag: 'open-to-anvil',
      offerCurrentlyOpen: true
    })
    expect(result.success).toBe(false)
    expect(result.matchedAugmentIds).toEqual([])
    expect(result.diagnosticReason).toBe('non-augment-title-guard')
  })
  it('rescues shimmering Prismatic augment titles via Tesseract during auto-poll without letting Stat Anvils bypass', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(50_000)
    const actual = await vi.importActual<typeof import('../src/main/ocr/ocrEngineRouter')>(
      '../src/main/ocr/ocrEngineRouter'
    )
    mocks.ocr.mockImplementation(actual.runBestAvailableOcrOnBgra)
    mocks.icons.mockReturnValue({
      totalSlots: 3,
      confidentCount: 2,
      matchedIds: ['a', 'b'],
      avgScore: 0.94,
      bestScore: 0.95,
      hasCardEvidence: true,
      elapsedMs: 3,
      slotMatches: new Map([
        [0, { augmentId: 'a', score: 0.95, confident: true, margin: 0.32 }],
        [1, { augmentId: 'b', score: 0.93, confident: true, margin: 0.28 }]
      ])
    })

    // 1) Explicit Stat Anvil text from WinRT blocks immediately without calling Tesseract.
    mocks.nativeOcr.mockResolvedValueOnce({
      status: 'ok',
      pass: { ...empty(), rawLines: ['棱彩属性锻造器', '+40 技能急速'] }
    })
    const anvilResult = await recognizeFromCardBandBgra({
      bandBgra: Buffer.alloc(1920 * 1080 * 4, 140),
      bandRect: { x: 0, y: 0, width: 1920, height: 1080 },
      gameW: 1920,
      gameH: 1080,
      augments: {},
      engineMode: 'auto',
      isAutoPoll: true,
      skipIfUnchanged: false,
      startMs: Date.now(),
      sourceTag: 'anvil-fast-block',
      offerCurrentlyOpen: false
    })
    expect(anvilResult.diagnosticReason).toBe('non-augment-title-guard')
    expect(mocks.tesseract).not.toHaveBeenCalled()

    // 2) Shimmering Prismatic Augment: WinRT returns garbled non-stat noise -> Tesseract rescues!
    mocks.nativeOcr.mockResolvedValueOnce({
      status: 'ok',
      pass: { ...empty(), rawLines: ['·'] }
    })
    mocks.tesseract.mockResolvedValueOnce({
      ...empty(),
      matchedIds: ['c'],
      slotMap: new Map([[2, 'c']]),
      totalSlots: 3,
      rawLines: ['棱彩强卡'],
      avgConf: 0.92
    })
    const rescued = await recognizeFromCardBandBgra({
      bandBgra: Buffer.alloc(1920 * 1080 * 4, 140),
      bandRect: { x: 0, y: 0, width: 1920, height: 1080 },
      gameW: 1920,
      gameH: 1080,
      augments: {},
      engineMode: 'auto',
      isAutoPoll: true,
      skipIfUnchanged: false,
      startMs: Date.now(),
      sourceTag: 'prismatic-rescue',
      offerCurrentlyOpen: false,
      hotWindowKey: 'progress:3'
    })
    expect(mocks.tesseract).toHaveBeenCalledTimes(1)
    expect(rescued.success).toBe(true)
    expect(rescued.matchedAugmentIds).toEqual(['a', 'b', 'c'])

    // 3) Pending confirmation frame 700ms later is also rescued if WinRT shimmers again.
    vi.advanceTimersByTime(700)
    mocks.nativeOcr.mockResolvedValueOnce({ status: 'ok', pass: empty() })
    mocks.tesseract.mockResolvedValueOnce({
      ...empty(),
      matchedIds: ['c'],
      slotMap: new Map([[2, 'c']]),
      totalSlots: 3,
      rawLines: ['棱彩强卡'],
      avgConf: 0.92
    })
    const confirmed = await recognizeFromCardBandBgra({
      bandBgra: Buffer.alloc(1920 * 1080 * 4, 140),
      bandRect: { x: 0, y: 0, width: 1920, height: 1080 },
      gameW: 1920,
      gameH: 1080,
      augments: {},
      engineMode: 'auto',
      isAutoPoll: true,
      skipIfUnchanged: false,
      startMs: Date.now(),
      sourceTag: 'prismatic-confirm',
      offerCurrentlyOpen: false,
      hotWindowKey: 'confirm:3'
    })
    expect(mocks.tesseract).toHaveBeenCalledTimes(2)
    expect(confirmed.success).toBe(true)
    expect(confirmed.matchedAugmentIds).toEqual(['a', 'b', 'c'])

    // 4) Non-augment screen with empty WinRT AND empty Tesseract is still blocked & cooldown-throttled.
    vi.advanceTimersByTime(2_100)
    mocks.nativeOcr.mockResolvedValue({ status: 'ok', pass: empty() })
    mocks.tesseract.mockResolvedValue(empty())
    const blocked = await recognizeFromCardBandBgra({
      bandBgra: Buffer.alloc(1920 * 1080 * 4, 140),
      bandRect: { x: 0, y: 0, width: 1920, height: 1080 },
      gameW: 1920,
      gameH: 1080,
      augments: {},
      engineMode: 'auto',
      isAutoPoll: true,
      skipIfUnchanged: false,
      startMs: Date.now(),
      sourceTag: 'anvil-empty-block',
      offerCurrentlyOpen: false,
      hotWindowKey: 'progress:7'
    })
    expect(blocked.diagnosticReason).toBe('non-augment-title-guard')
    expect(mocks.tesseract).toHaveBeenCalledTimes(3)

    // Within 2s cooldown, non-confirm frames do not spam Tesseract again.
    vi.advanceTimersByTime(800)
    const throttled = await recognizeFromCardBandBgra({
      bandBgra: Buffer.alloc(1920 * 1080 * 4, 140),
      bandRect: { x: 0, y: 0, width: 1920, height: 1080 },
      gameW: 1920,
      gameH: 1080,
      augments: {},
      engineMode: 'auto',
      isAutoPoll: true,
      skipIfUnchanged: false,
      startMs: Date.now(),
      sourceTag: 'anvil-cooldown',
      offerCurrentlyOpen: false,
      hotWindowKey: 'progress:7'
    })
    expect(throttled.diagnosticReason).toBe('non-augment-title-guard')
    expect(mocks.tesseract).toHaveBeenCalledTimes(3)
  })
  it('resets emptyOfferScans when a partial frame of the open offer arrives between empty frames', () => {
    vi.useFakeTimers()
    vi.setSystemTime(50_000)
    resetVisionOfferPollingState()
    const initialIds = ['1048', '1006', '1001'] as const
    const initialSlots = initialIds.map((augmentId, slotIndex) => ({
      slotIndex: slotIndex as 0 | 1 | 2,
      totalSlots: 3 as const,
      augmentId,
      xRatio: 0.25 + slotIndex * 0.25,
      yRatio: 0.208
    }))
    const now = Date.now()
    Object.assign(mocks.runtime, {
      gameState: makeGameState({
        connectionMode: 'live-in-game',
        currentLevel: 3,
        candidateAugmentIds: [...initialIds],
        cardSlots: initialSlots,
        offerTotalSlots: 3
      }),
      latestLive: {
        ...makeGameState({ connectionMode: 'live-in-game', currentLevel: 3 }),
        inGame: true,
        gameTimeSec: 30
      },
      currentPrefs: { ...DEFAULT_USER_PREFERENCES, autoOcrOnMilestone: true },
      midGameRecovery: {
        ...createMidGameRecoveryState(now, 3),
        lastCompleteOfferAt: now - 5_000
      },
      pickTracker: createPickTracker(),
      closedOfferMilestones: new Set<number>(),
      closedOfferAt: new Map<number, number>(),
      emptyOfferScans: 0
    })
    mocks.getBundle.mockReturnValue(readSeedBundle())

    handleCurrentOffer(
      {
        success: false,
        matchedAugmentIds: [],
        cardSlots: [],
        rawTexts: [],
        confidence: 0,
        elapsedMs: 12
      },
      now
    )
    expect(mocks.runtime.emptyOfferScans).toBe(1)

    // Partial 2/3 icon frame of the SAME open offer must reset emptyOfferScans back to 0.
    handleCurrentOffer(
      {
        success: true,
        matchedAugmentIds: [initialIds[0], initialIds[1]],
        cardSlots: initialSlots.slice(0, 2),
        totalSlots: 3,
        rawTexts: [],
        confidence: 0.94,
        elapsedMs: 12
      },
      now + 700
    )
    expect(mocks.runtime.emptyOfferScans).toBe(0)
    expect(mocks.runtime.gameState.candidateAugmentIds).toEqual([...initialIds])

    // One subsequent empty frame must NOT dismiss the offer.
    handleCurrentOffer(
      {
        success: false,
        matchedAugmentIds: [],
        cardSlots: [],
        rawTexts: [],
        confidence: 0,
        elapsedMs: 12
      },
      now + 1_400
    )
    expect(mocks.runtime.emptyOfferScans).toBe(1)
    expect(mocks.runtime.gameState.candidateAugmentIds).toEqual([...initialIds])
  })
  it('executes WinRT titles with zero icons on a changed automatic frame', async () => {
    expect(await recognize('auto-poll')).toMatchObject({ textOcrDeferred: true })
    expect(mocks.ocr).not.toHaveBeenCalled()
  })
  it('runs OCR immediately when even a single slot shows high-confidence card evidence', async () => {
    mocks.icons.mockReturnValue({
      totalSlots: 3,
      confidentCount: 1,
      matchedIds: ['a'],
      avgScore: 0.93,
      bestScore: 0.93,
      hasCardEvidence: true,
      elapsedMs: 0,
      slotMatches: new Map([[0, { augmentId: 'a', score: 0.93, confident: true, margin: 0.32 }]])
    })
    await recognize('auto-poll')
    expect(mocks.ocr).toHaveBeenCalledOnce()
    expect(mocks.ocr.mock.calls[0][5]).toBe(true)
  })
  it('retains a WinRT title OCR fallback on a 2K combat offer hot-window entry', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(50_000)
    mocks.fingerprintCount = 1
    const gameW = 2560,
      gameH = 1440
    await recognizeFromCardBandBgra({
      bandBgra: Buffer.alloc(gameW * gameH * 4, 140),
      bandRect: { x: 0, y: 0, width: gameW, height: gameH },
      gameW,
      gameH,
      augments: {},
      engineMode: 'auto',
      isAutoPoll: true,
      skipIfUnchanged: false,
      startMs: Date.now(),
      sourceTag: '2K',
      hotWindowKey: 'recovery:7'
    })
    expect(mocks.icons).toHaveBeenCalledOnce()
    expect(mocks.ocr).toHaveBeenCalledOnce()
    expect(mocks.ocr.mock.calls[0][5]).toBe(true)
  })
  it.each([0, 1])(
    'retains local title OCR for a 2K hot offer without WinRT (%s fingerprints)',
    async (fingerprintCount) => {
      mocks.winRtState = false
      mocks.fingerprintCount = fingerprintCount
      const actual = await vi.importActual<typeof import('../src/main/ocr/ocrEngineRouter')>(
        '../src/main/ocr/ocrEngineRouter'
      )
      mocks.ocr.mockImplementation(actual.runBestAvailableOcrOnBgra)
      mocks.nativeOcr.mockResolvedValue({ status: 'error', errorCode: 'unavailable' })
      mocks.tesseract.mockResolvedValue(full())
      const gameW = 2560,
        gameH = 1440
      const result = await recognizeFromCardBandBgra({
        bandBgra: Buffer.alloc(gameW * gameH * 4, 140),
        bandRect: { x: 0, y: 0, width: gameW, height: gameH },
        gameW,
        gameH,
        augments: {},
        engineMode: 'auto',
        isAutoPoll: true,
        skipIfUnchanged: true,
        startMs: Date.now(),
        sourceTag: '2K-no-WinRT',
        hotWindowKey: 'recovery:3'
      })
      expect(result).toMatchObject({ success: true, matchedAugmentIds: ['a', 'b', 'c'] })
      expect(mocks.tesseract).toHaveBeenCalledOnce()
    }
  )
  it.each([0, 1])(
    'throttles cold 2K text rescue with %s fingerprints when WinRT is unavailable',
    async (fingerprintCount) => {
      vi.useFakeTimers()
      vi.setSystemTime(50_000)
      mocks.winRtState = false
      mocks.fingerprintCount = fingerprintCount
      const actual = await vi.importActual<typeof import('../src/main/ocr/ocrEngineRouter')>(
        '../src/main/ocr/ocrEngineRouter'
      )
      mocks.ocr.mockImplementation(actual.runBestAvailableOcrOnBgra)
      mocks.nativeOcr.mockResolvedValue({ status: 'error', errorCode: 'unavailable' })
      mocks.tesseract.mockResolvedValue(full())
      const gameW = 2560,
        gameH = 1440
      const params = {
        bandBgra: Buffer.alloc(gameW * gameH * 4, 140),
        bandRect: { x: 0, y: 0, width: gameW, height: gameH },
        gameW,
        gameH,
        augments: {},
        engineMode: 'auto' as const,
        isAutoPoll: true,
        skipIfUnchanged: true,
        startMs: Date.now(),
        sourceTag: '2K-cold-no-WinRT',
        hotWindowKey: ''
      }
      await recognizeFromCardBandBgra(params)
      expect(mocks.tesseract).not.toHaveBeenCalled()
      vi.advanceTimersByTime(10_000)
      expect(await recognizeFromCardBandBgra(params)).toMatchObject({ success: true })
      expect(mocks.tesseract).toHaveBeenCalledOnce()
      mocks.changed = false
      expect(await recognizeFromCardBandBgra(params)).toMatchObject({ skippedUnchanged: true })
      expect(mocks.tesseract).toHaveBeenCalledOnce()
    }
  )
  it('defers cold no-icon text OCR until the 10-second fallback budget expires', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(50_000)
    mocks.fingerprintCount = 1
    const gameW = 2560,
      gameH = 1440
    const params = {
      bandBgra: Buffer.alloc(gameW * gameH * 4, 140),
      bandRect: { x: 0, y: 0, width: gameW, height: gameH },
      gameW,
      gameH,
      augments: {},
      engineMode: 'auto' as const,
      isAutoPoll: true,
      skipIfUnchanged: false,
      startMs: Date.now(),
      sourceTag: '2K-cold',
      hotWindowKey: ''
    }
    expect(await recognizeFromCardBandBgra(params)).toMatchObject({ textOcrDeferred: true })
    expect(mocks.ocr).not.toHaveBeenCalled()
    vi.advanceTimersByTime(10_000)
    await recognizeFromCardBandBgra(params)
    expect(mocks.ocr).toHaveBeenCalledOnce()
  })
  it('permits a fresh hot-window entry immediately after a cold fallback', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(50_000)
    mocks.fingerprintCount = 1
    const gameW = 2560,
      gameH = 1440
    const params = {
      bandBgra: Buffer.alloc(gameW * gameH * 4, 140),
      bandRect: { x: 0, y: 0, width: gameW, height: gameH },
      gameW,
      gameH,
      augments: {},
      engineMode: 'auto' as const,
      isAutoPoll: true,
      skipIfUnchanged: false,
      startMs: Date.now(),
      sourceTag: '2K-transition',
      hotWindowKey: ''
    }
    await recognizeFromCardBandBgra({
      ...params,
      hotWindowKey: 'cold-fallback',
      skipIfUnchanged: true
    })
    await recognizeFromCardBandBgra(params)
    expect(mocks.ocr).toHaveBeenCalledOnce()
    mocks.changed = false
    await recognizeFromCardBandBgra({
      ...params,
      skipIfUnchanged: true,
      hotWindowKey: 'recovery:11'
    })
    expect(mocks.ocr).toHaveBeenCalledTimes(2)
  })
  it('does not delay a new hot-window OCR entry after a recent cold fallback', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(50_000)
    mocks.fingerprintCount = 1
    const gameW = 2560,
      gameH = 1440
    const params = {
      bandBgra: Buffer.alloc(gameW * gameH * 4, 140),
      bandRect: { x: 0, y: 0, width: gameW, height: gameH },
      gameW,
      gameH,
      augments: {},
      engineMode: 'auto' as const,
      isAutoPoll: true,
      skipIfUnchanged: false,
      startMs: Date.now(),
      sourceTag: '2K-hot-entry',
      hotWindowKey: ''
    }
    await recognizeFromCardBandBgra({
      ...params,
      hotWindowKey: 'cold-fallback',
      skipIfUnchanged: true
    })
    await recognizeFromCardBandBgra(params)
    expect(mocks.ocr).toHaveBeenCalledOnce()
    mocks.changed = false
    vi.advanceTimersByTime(1000)
    await recognizeFromCardBandBgra({
      ...params,
      skipIfUnchanged: true,
      hotWindowKey: 'recovery:11'
    })
    expect(mocks.ocr).toHaveBeenCalledTimes(2)
  })
  it('limits ongoing hot-window text retries to 700ms after the immediate entry check', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(50_000)
    mocks.fingerprintCount = 1
    const params = {
      bandBgra: Buffer.alloc(1920 * 1080 * 4, 140),
      bandRect: { x: 0, y: 0, width: 1920, height: 1080 },
      gameW: 1920,
      gameH: 1080,
      augments: {},
      engineMode: 'auto' as const,
      isAutoPoll: true,
      skipIfUnchanged: false,
      startMs: Date.now(),
      sourceTag: 'hot-throttle',
      hotWindowKey: 'milestone:7'
    }
    await recognizeFromCardBandBgra(params)
    expect(mocks.ocr).toHaveBeenCalledOnce()
    for (let frame = 0; frame < 2; frame++) {
      vi.advanceTimersByTime(300)
      await recognizeFromCardBandBgra(params)
    }
    expect(mocks.ocr).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(100)
    await recognizeFromCardBandBgra(params)
    expect(mocks.ocr).toHaveBeenCalledTimes(2)
  })
  it('limits cold-combat text OCR to 5s without card evidence and 1.5s with changed card evidence', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(50_000)
    mocks.fingerprintCount = 1
    const params = {
      bandBgra: Buffer.alloc(1920 * 1080 * 4, 140),
      bandRect: { x: 0, y: 0, width: 1920, height: 1080 },
      gameW: 1920,
      gameH: 1080,
      augments: {},
      engineMode: 'auto' as const,
      isAutoPoll: true,
      skipIfUnchanged: true,
      startMs: Date.now(),
      sourceTag: 'cold-throttle',
      hotWindowKey: ''
    }
    await recognizeFromCardBandBgra(params)
    expect(mocks.ocr).not.toHaveBeenCalled()
    for (let second = 0; second < 5; second++) {
      vi.advanceTimersByTime(1000)
      await recognizeFromCardBandBgra(params)
    }
    expect(mocks.ocr).toHaveBeenCalledOnce()
    for (let second = 0; second < 4; second++) {
      vi.advanceTimersByTime(1000)
      await recognizeFromCardBandBgra(params)
    }
    expect(mocks.ocr).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(1000)
    await recognizeFromCardBandBgra(params)
    expect(mocks.ocr).toHaveBeenCalledTimes(2)

    // With shared-icon card evidence on a changed frame, cold probe wakes after 1500ms instead of 5000ms.
    mocks.icons.mockReturnValue({
      totalSlots: 3,
      confidentCount: 0,
      matchedIds: [],
      avgScore: 0,
      bestScore: 0.81,
      hasCardEvidence: true,
      elapsedMs: 0,
      slotMatches: new Map()
    })
    vi.advanceTimersByTime(1499)
    await recognizeFromCardBandBgra(params)
    expect(mocks.ocr).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(1)
    await recognizeFromCardBandBgra(params)
    expect(mocks.ocr).toHaveBeenCalledTimes(3)
  })
  it('honors fountain/pending textRetryIntervalMs override without altering default cold-combat throttle', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(50_000)
    mocks.fingerprintCount = 1
    const params = {
      bandBgra: Buffer.alloc(1920 * 1080 * 4, 140),
      bandRect: { x: 0, y: 0, width: 1920, height: 1080 },
      gameW: 1920,
      gameH: 1080,
      augments: {},
      engineMode: 'auto' as const,
      isAutoPoll: true,
      skipIfUnchanged: true,
      startMs: Date.now(),
      sourceTag: 'fountain-cadence',
      hotWindowKey: '',
      textRetryIntervalMs: 1_300
    }
    await recognizeFromCardBandBgra(params)
    expect(mocks.ocr).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1_300)
    await recognizeFromCardBandBgra(params)
    expect(mocks.ocr).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(1_300)
    await recognizeFromCardBandBgra(params)
    expect(mocks.ocr).toHaveBeenCalledTimes(2)
  })
  it('records a sanitized numeric icon shadow sample when title OCR finds an offer', async () => {
    mocks.fingerprintCount = 1
    mocks.icons.mockReturnValue({
      totalSlots: 3,
      confidentCount: 0,
      matchedIds: [],
      avgScore: 0,
      bestScore: 0.31,
      hasCardEvidence: true,
      elapsedMs: 0,
      slotMatches: new Map()
    })
    mocks.ocr.mockResolvedValue(full())
    await recognizeFromCardBandBgra({
      bandBgra: Buffer.alloc(1920 * 1080 * 4, 140),
      bandRect: { x: 0, y: 0, width: 1920, height: 1080 },
      gameW: 1920,
      gameH: 1080,
      augments: {},
      engineMode: 'auto',
      isAutoPoll: true,
      skipIfUnchanged: false,
      startMs: Date.now(),
      sourceTag: 'shadow',
      hotWindowKey: ''
    })
    expect(mocks.logDiag).toHaveBeenCalledWith(
      'OCR',
      expect.stringMatching(/^iconShadow matched=0\/3 best=0\.31 slots=- 1920x1080$/)
    )
    expect(getOcrTelemetryStats().lastIconShadow).toBe('matched=0/3 best=0.31 slots=- 1920x1080')
    expect(JSON.stringify(mocks.logDiag.mock.calls)).not.toMatch(
      /rawText|augmentId|summoner|puuid/i
    )
  })
  it('counts only an icon that fills a title OCR slot in fusion telemetry', async () => {
    mocks.icons.mockReturnValue({
      totalSlots: 3,
      confidentCount: 1,
      matchedIds: ['a'],
      avgScore: 0.94,
      bestScore: 0.94,
      hasCardEvidence: true,
      elapsedMs: 0,
      slotMatches: new Map([[0, { augmentId: 'a', score: 0.94, confident: true, margin: 0.3 }]])
    })
    mocks.ocr.mockResolvedValue({
      matchedIds: ['b', 'c'],
      slotMap: new Map([
        [1, 'b'],
        [2, 'c']
      ]),
      totalSlots: 3,
      rawLines: ['Card names'],
      avgConf: 0.94
    })
    const params = {
      bandBgra: Buffer.alloc(1920 * 1080 * 4, 140),
      bandRect: { x: 0, y: 0, width: 1920, height: 1080 },
      gameW: 1920,
      gameH: 1080,
      augments: {},
      engineMode: 'auto' as const,
      isAutoPoll: false,
      skipIfUnchanged: false,
      startMs: Date.now(),
      sourceTag: 'fusion',
      hotWindowKey: ''
    }
    const result = await recognizeFromCardBandBgra(params)
    expect(result.matchedAugmentIds).toEqual(['a', 'b', 'c'])
    expect(getOcrTelemetryStats().iconFusionHit).toBe(1)
  })
  it('does not count icon and OCR agreement as fusion filling a missing slot', async () => {
    mocks.icons.mockReturnValue({
      totalSlots: 3,
      confidentCount: 1,
      matchedIds: ['a'],
      avgScore: 0.94,
      bestScore: 0.94,
      hasCardEvidence: true,
      elapsedMs: 0,
      slotMatches: new Map([[0, { augmentId: 'a', score: 0.94, confident: true, margin: 0.3 }]])
    })
    mocks.ocr.mockResolvedValue(full())
    await recognizeFromCardBandBgra({
      bandBgra: Buffer.alloc(1920 * 1080 * 4, 140),
      bandRect: { x: 0, y: 0, width: 1920, height: 1080 },
      gameW: 1920,
      gameH: 1080,
      augments: {},
      engineMode: 'auto',
      isAutoPoll: false,
      skipIfUnchanged: false,
      startMs: Date.now(),
      sourceTag: 'agreement',
      hotWindowKey: ''
    })
    expect(getOcrTelemetryStats().iconFusionHit).toBe(0)
  })
  it('widens only after two partial automatic misses, then stops on an unchanged frame', async () => {
    vi.useFakeTimers()
    mocks.icons.mockReturnValue({
      totalSlots: 3,
      confidentCount: 1,
      matchedIds: ['a'],
      avgScore: 0.92,
      bestScore: 0.92,
      hasCardEvidence: true,
      elapsedMs: 0,
      slotMatches: new Map([[0, { augmentId: 'a', score: 0.92, confident: true, margin: 0.3 }]])
    })
    await recognize('auto-poll')
    expect(mocks.capture).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1200)
    await recognize('auto-poll')
    // The second partial frame is still on the 1.2s text budget, so the
    // deferred band result cannot trigger an extra wide capture.
    expect(mocks.capture).toHaveBeenCalledTimes(2)
    mocks.changed = false
    await captureScreenAndRecognizeAugments({}, undefined, 'auto', {
      mode: 'auto-poll',
      skipIfUnchanged: true,
      trackedPhysicalBounds: phys
    })
    expect(mocks.capture).toHaveBeenCalledTimes(3)
  })
  it('propagates measured compact centers into real card anchors with clamping', () => {
    const result = buildResultFromPass(
      { ...full(), slotCentersRatio: { 0: -0.5, 1: 0.47, 2: 1.5 } },
      1920,
      1080,
      Date.now(),
      '',
      true,
      false
    )
    expect(result.cardSlots.map((slot) => slot.xRatio)).toEqual([0.04, 0.47, 0.96])
  })
})

describe('automatic static-frame cache commits', () => {
  const poll = (augments = {}) =>
    captureScreenAndRecognizeAugments(augments, undefined, 'auto', {
      mode: 'auto-poll',
      skipIfUnchanged: true,
      trackedPhysicalBounds: phys
    })

  it.each(['timeout', 'ocr-error'])(
    'retries unchanged cards after a rejected %s pass',
    async (reason) => {
      mocks.changed = false
      mocks.icons.mockReturnValue({
        totalSlots: 3,
        confidentCount: 0,
        matchedIds: [],
        avgScore: 0,
        bestScore: 0.28,
        hasCardEvidence: true,
        elapsedMs: 0,
        slotMatches: new Map()
      })
      mocks.ocr.mockRejectedValueOnce(new Error(reason)).mockResolvedValueOnce(full())
      expect(await poll()).toMatchObject({ success: false, error: reason })
      expect(await poll()).toMatchObject({ success: true, matchedAugmentIds: ['a', 'b', 'c'] })
      expect(await poll()).toMatchObject({ skippedUnchanged: true })
      expect(mocks.ocr).toHaveBeenCalledTimes(2)
    }
  )

  it.each(['timeout', 'ocr-error'] as const)(
    'retries when the real engine router reports %s as an empty pass',
    async (reason) => {
      vi.useFakeTimers()
      mocks.changed = false
      mocks.icons.mockReturnValue({
        totalSlots: 3,
        confidentCount: 0,
        matchedIds: [],
        avgScore: 0,
        bestScore: 0.28,
        hasCardEvidence: true,
        elapsedMs: 0,
        slotMatches: new Map()
      })
      const actual = await vi.importActual<typeof import('../src/main/ocr/ocrEngineRouter')>(
        '../src/main/ocr/ocrEngineRouter'
      )
      mocks.ocr.mockImplementation(actual.runBestAvailableOcrOnBgra)
      if (reason === 'timeout') mocks.tesseract.mockImplementationOnce(() => new Promise(() => {}))
      else mocks.tesseract.mockRejectedValueOnce(new Error('transient engine failure'))
      const first = poll()
      await vi.advanceTimersByTimeAsync(4500)
      expect(await first).toMatchObject({ success: false, diagnosticReason: reason })
      mocks.tesseract.mockResolvedValueOnce(full())
      expect(await poll()).toMatchObject({ success: true, matchedAugmentIds: ['a', 'b', 'c'] })
      expect(mocks.tesseract).toHaveBeenCalledTimes(2)
    }
  )

  it.each(['timeout', 'recognize:-2147024809'])(
    'does not cache a failed WinRT %s probe followed by an empty Tesseract fallback',
    async (errorCode) => {
      mocks.changed = false
      mocks.icons.mockReturnValue({
        totalSlots: 3,
        confidentCount: 0,
        matchedIds: [],
        avgScore: 0,
        bestScore: 0.28,
        hasCardEvidence: true,
        elapsedMs: 0,
        slotMatches: new Map()
      })
      const actual = await vi.importActual<typeof import('../src/main/ocr/ocrEngineRouter')>(
        '../src/main/ocr/ocrEngineRouter'
      )
      mocks.ocr.mockImplementation(actual.runBestAvailableOcrOnBgra)
      mocks.nativeOcr.mockResolvedValueOnce({ status: 'error', errorCode })
      expect(await poll()).toMatchObject({
        success: false,
        diagnosticReason: errorCode === 'timeout' ? 'timeout' : 'ocr-error'
      })
      mocks.nativeOcr.mockResolvedValueOnce({ status: 'ok', pass: full() })
      expect(await poll()).toMatchObject({ success: true, matchedAugmentIds: ['a', 'b', 'c'] })
      expect(mocks.nativeOcr).toHaveBeenCalledTimes(2)
      expect(mocks.tesseract).toHaveBeenCalledOnce()
    }
  )

  it('does not cache a short-name-only guard rejection', async () => {
    vi.useFakeTimers()
    mocks.changed = false
    mocks.icons.mockReturnValue({
      totalSlots: 3,
      confidentCount: 0,
      matchedIds: [],
      avgScore: 0,
      bestScore: 0.28,
      hasCardEvidence: true,
      elapsedMs: 0,
      slotMatches: new Map()
    })
    const reference = readSeedBundle().augments['1048']
    const augments = {
      a: { ...reference, id: 'a', name: '利刃' },
      b: { ...reference, id: 'b', name: '测试候选二' },
      c: { ...reference, id: 'c', name: '测试候选三' }
    }
    mocks.ocr
      .mockResolvedValueOnce({
        ...empty(),
        matchedIds: ['a'],
        slotMap: new Map([[0, 'a']]),
        avgConf: 0.99
      })
      .mockResolvedValueOnce(full())
    expect(await poll(augments)).toMatchObject({
      success: false,
      diagnosticReason: 'short-name-only-guard'
    })
    vi.advanceTimersByTime(10_000)
    expect(await poll(augments)).toMatchObject({
      success: true,
      matchedAugmentIds: ['a', 'b', 'c']
    })
  })

  it('does not block two spatially aligned 2-char augments or a 2-char augment backed by shared-icon evidence', async () => {
    const reference = readSeedBundle().augments['1048']
    const augments = {
      a: { ...reference, id: 'a', name: '大力' },
      b: { ...reference, id: 'b', name: '冰寒' },
      c: { ...reference, id: 'c', name: '测试候选三' }
    }
    mocks.icons.mockReturnValue({
      totalSlots: 3,
      confidentCount: 0,
      matchedIds: [],
      avgScore: 0,
      bestScore: 0.28,
      hasCardEvidence: false,
      elapsedMs: 0,
      slotMatches: new Map()
    })
    mocks.ocr.mockResolvedValueOnce({
      ...empty(),
      totalSlots: 3,
      matchedIds: ['a', 'b'],
      slotMap: new Map([
        [0, 'a'],
        [1, 'b']
      ]),
      avgConf: 0.99
    })
    const pairResult = await recognizeFromCardBandBgra({
      bandBgra: Buffer.alloc(1920 * 1080 * 4, 140),
      bandRect: { x: 0, y: 0, width: 1920, height: 1080 },
      gameW: 1920,
      gameH: 1080,
      augments,
      engineMode: 'auto',
      isAutoPoll: true,
      skipIfUnchanged: false,
      startMs: Date.now(),
      sourceTag: 'two-short',
      hotWindowKey: 'milestone:3'
    })
    expect(pairResult.diagnosticReason).not.toBe('short-name-only-guard')
    expect(pairResult.matchedAugmentIds).toEqual(['a', 'b'])

    mocks.icons.mockReturnValue({
      totalSlots: 3,
      confidentCount: 0,
      matchedIds: [],
      avgScore: 0,
      bestScore: 0.81,
      hasCardEvidence: true,
      elapsedMs: 0,
      slotMatches: new Map()
    })
    mocks.ocr.mockResolvedValueOnce({
      ...empty(),
      matchedIds: ['a'],
      slotMap: new Map([[0, 'a']]),
      avgConf: 0.99
    })
    const iconBacked = await recognizeFromCardBandBgra({
      bandBgra: Buffer.alloc(1920 * 1080 * 4, 140),
      bandRect: { x: 0, y: 0, width: 1920, height: 1080 },
      gameW: 1920,
      gameH: 1080,
      augments,
      engineMode: 'auto',
      isAutoPoll: true,
      skipIfUnchanged: false,
      startMs: Date.now(),
      sourceTag: 'short-with-icon',
      hotWindowKey: 'milestone:7'
    })
    expect(iconBacked.diagnosticReason).not.toBe('short-name-only-guard')
    expect(iconBacked.matchedAugmentIds).toEqual(['a'])
  })

  it('caches a genuinely low-contrast frame without running an OCR engine', async () => {
    mocks.changed = false
    mocks.contrastSpan = 21
    expect(await poll()).toMatchObject({ success: false, diagnosticReason: 'low-contrast' })
    expect(await poll()).toMatchObject({ skippedUnchanged: true })
    expect(mocks.ocr).not.toHaveBeenCalled()
    expect(mocks.icons).not.toHaveBeenCalled()
  })

  it('caches a fully completed empty pass at the contrast threshold', async () => {
    mocks.changed = false
    mocks.contrastSpan = 22
    expect(await poll()).toMatchObject({ success: false, textOcrDeferred: true })
    expect(await poll()).toMatchObject({ skippedUnchanged: true })
    expect(mocks.ocr).not.toHaveBeenCalled()
  })
})

describe('open-offer title OCR cadence', () => {
  const poll = () =>
    captureScreenAndRecognizeAugments({}, undefined, 'auto', {
      mode: 'auto-poll',
      offerCurrentlyOpen: true,
      hotWindowKey: 'milestone:7',
      skipIfUnchanged: true,
      trackedPhysicalBounds: phys
    })

  it('recognizes a changed reroll frame 150ms after the previous title read', async () => {
    vi.useFakeTimers()
    mocks.ocr.mockResolvedValueOnce(full()).mockResolvedValueOnce({
      ...full(),
      matchedIds: ['a', 'd', 'c'],
      slotMap: new Map([
        [0, 'a'],
        [1, 'd'],
        [2, 'c']
      ])
    })
    expect(await poll()).toMatchObject({ matchedAugmentIds: ['a', 'b', 'c'] })

    vi.advanceTimersByTime(150)

    expect(await poll()).toMatchObject({ success: true, matchedAugmentIds: ['a', 'd', 'c'] })
  })

  it('retries a static open offer after 350ms on its own budget', async () => {
    vi.useFakeTimers()
    mocks.ocr.mockResolvedValue(full())
    expect(await poll()).toMatchObject({ success: true })
    mocks.changed = false

    vi.advanceTimersByTime(349)
    expect(await poll()).toMatchObject({ skippedUnchanged: true })
    vi.advanceTimersByTime(1)
    expect(await poll()).toMatchObject({ success: true, visualChanged: false })
  })

  it('prioritizes text OCR for the first available post-click open-offer frame', async () => {
    vi.useFakeTimers()
    mocks.ocr.mockResolvedValueOnce(full()).mockResolvedValueOnce({
      ...full(),
      matchedIds: ['a', 'd', 'c'],
      slotMap: new Map([
        [0, 'a'],
        [1, 'd'],
        [2, 'c']
      ])
    })
    expect(await poll()).toMatchObject({ success: true, matchedAugmentIds: ['a', 'b', 'c'] })
    mocks.changed = false

    expect(
      await recognizeFromCardBandBgra({
        bandBgra: Buffer.alloc(1920 * 1080 * 4, 140),
        bandRect: { x: 0, y: 0, width: 1920, height: 1080 },
        gameW: 1920,
        gameH: 1080,
        augments: {},
        engineMode: 'auto',
        isAutoPoll: true,
        skipIfUnchanged: true,
        startMs: Date.now(),
        sourceTag: 'open-offer-click',
        offerCurrentlyOpen: true,
        prioritizeOpenOfferTextOcr: true,
        hotWindowKey: 'milestone:7'
      })
    ).toMatchObject({ success: true, matchedAugmentIds: ['a', 'd', 'c'] })
  })
})

describe('level-3 open-offer fast scans through Win32 capture', () => {
  const initialIds = ['1048', '1006', '1001'] as const

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(50_000)
    resetVisionOfferPollingState()
    const gameState = makeGameState({ connectionMode: 'live-in-game', currentLevel: 3 })
    const now = Date.now()
    Object.assign(mocks.runtime, {
      gameState,
      latestLive: { ...gameState, inGame: true, gameTimeSec: 0 },
      currentPrefs: { ...DEFAULT_USER_PREFERENCES, autoOcrOnMilestone: true },
      midGameRecovery: observeMidGameProgress(createMidGameRecoveryState(now), {
        enteredNewMatch: true,
        level: 3,
        now,
        currentItemIds: []
      }),
      pickTracker: createPickTracker(),
      closedOfferMilestones: new Set<number>(),
      closedOfferAt: new Map<number, number>(),
      lastRespawnedAt: 0,
      lastOcrScanAt: 0,
      lastTrackedPhysicalBounds: { ...phys, height: 1440 },
      hudCaptureMaskRects: [],
      manuallyHiddenHud: false,
      manualCombatPeekActive: false,
      simulatorActive: false,
      ocrBusy: false,
      emptyOfferScans: 0
    })
    mocks.getBundle.mockReturnValue(readSeedBundle())
    mocks.ocr.mockResolvedValueOnce(full(initialIds))
    // A coarse frame signature can miss an interaction. Exercise the input-triggered scan.
    mocks.changed = false
  })

  it('closes the offer and clears bootstrap on a title-only pick scan after 190ms', async () => {
    await tickSpatialOfferRecognition()
    expect(mocks.runtime.gameState.candidateAugmentIds).toEqual(initialIds)
    expect(mocks.runtime.midGameRecovery.bootstrapUntil).toBe(75_000)
    // Make an ordinary poll due before the click animation has settled.
    vi.advanceTimersByTime(700)
    await tickSpatialOfferRecognition()
    expect(mocks.capture).toHaveBeenCalledTimes(2)
    mocks.changed = true
    mocks.runtime.pickTracker = recordCardClick(
      mocks.runtime.pickTracker,
      initialIds[0],
      Date.now(),
      0
    )

    vi.advanceTimersByTime(330)
    await tickSpatialOfferRecognition()
    expect(mocks.capture).toHaveBeenCalledTimes(3)
    expect(mocks.runtime.gameState.cardSlots).toEqual([])
    expect(mocks.runtime.gameState.pickedAugmentIds).toEqual([initialIds[0]])
    expect(mocks.runtime.midGameRecovery.bootstrapUntil).toBe(0)
  })

  it('publishes the replacement in its rerolled slot on the 220ms title scan', async () => {
    await tickSpatialOfferRecognition()
    expect(mocks.runtime.gameState.candidateAugmentIds).toEqual(initialIds)
    mocks.exclusiveFullscreen = true
    const rerolledAt = Date.now()
    mocks.runtime.pickTracker = {
      ...mocks.runtime.pickTracker,
      lastRerollClickAt: rerolledAt,
      lastRerollOfferId: mocks.runtime.pickTracker.offerId,
      rerolledSlots: { 1: { oldAugmentId: initialIds[1], at: rerolledAt } }
    }
    const replacementIds = [initialIds[0], '1030', initialIds[2]] as const
    mocks.ocr.mockResolvedValueOnce(full(replacementIds))

    vi.advanceTimersByTime(220)
    await tickSpatialOfferRecognition()

    expect(mocks.ocr).toHaveBeenCalledTimes(2)
    expect(
      mocks.runtime.gameState.cardSlots.map((slot) => [slot.slotIndex, slot.augmentId])
    ).toEqual([
      [0, initialIds[0]],
      [1, '1030'],
      [2, initialIds[2]]
    ])
    expect(mocks.runtime.gameState.pickedAugmentIds).toEqual([])
    vi.advanceTimersByTime(700)
    await tickSpatialOfferRecognition()
    expect(mocks.capture).toHaveBeenCalledTimes(2)
  })
})

describe('Batch 5B post-click empty-icon fast path', () => {
  const poll = (
    skipOcrOnEmptyClickCheck: boolean,
    skipIfUnchanged = false,
    mode: 'auto-poll' | 'manual' = 'auto-poll'
  ) =>
    captureScreenAndRecognizeAugments({}, undefined, 'auto', {
      mode,
      offerCurrentlyOpen: true,
      skipIfUnchanged,
      skipOcrOnEmptyClickCheck,
      trackedPhysicalBounds: phys
    })
  it('returns a changed empty frame before bitmap conversion, resize, PNG or either OCR engine', async () => {
    expect(await poll(true)).toMatchObject({
      matchedAugmentIds: [],
      visualChanged: true,
      iconMatchCount: 0
    })
    expect(mocks.icons).toHaveBeenCalledOnce()
    expect(mocks.bitmap).not.toHaveBeenCalled()
    expect(mocks.ocr).not.toHaveBeenCalled()
    expect(mocks.nativeOcr).not.toHaveBeenCalled()
    expect(mocks.tesseract).not.toHaveBeenCalled()
  })
  it('runs full title OCR for uncompiled cards, a static frame or a manual capture', async () => {
    vi.useFakeTimers()
    await poll(false)
    expect(mocks.ocr).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(1200)
    mocks.changed = false
    await poll(true)
    expect(mocks.ocr).toHaveBeenCalledTimes(2)
    mocks.changed = true
    await poll(true, false, 'manual')
    expect(mocks.ocr).toHaveBeenCalledTimes(4) // Manual capture also executes its existing wide fallback.
  })
  it('keeps icon hits on the fusion/OCR path even during a click check', async () => {
    mocks.icons.mockReturnValue({
      totalSlots: 3,
      confidentCount: 1,
      matchedIds: ['a'],
      avgScore: 0.92,
      bestScore: 0.92,
      hasCardEvidence: true,
      elapsedMs: 0,
      slotMatches: new Map([[0, { augmentId: 'a', score: 0.92, confident: true, margin: 0.3 }]])
    })
    await poll(true)
    expect(mocks.ocr).toHaveBeenCalledOnce()
  })
})
