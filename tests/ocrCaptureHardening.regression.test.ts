import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ParsedOcrPass } from '../src/main/ocr/ocrColumnMatcher'
import { computeOcrWideFallbackRect } from '../src/shared/layoutGeometry'
import { readSeedBundle } from './helpers/regressionFixtures'
const mocks = vi.hoisted(() => ({ capture: vi.fn(), ocr: vi.fn(), icons: vi.fn(), bitmap: vi.fn(),
  nativeOcr: vi.fn(), tesseract: vi.fn(), changed: true, contrastSpan: 100, fingerprintCount: 0, winRtState: true }))
vi.mock('electron', () => ({ nativeImage: { createFromBitmap: mocks.bitmap } }))
vi.mock('../src/main/ocr/win32ScreenCapture', async original => ({
  ...await original<typeof import('../src/main/ocr/win32ScreenCapture')>(),
  captureWin32RegionBgra: mocks.capture, isWin32FastCaptureAvailable: () => true
}))
vi.mock('../src/main/ocr/ocrEngineRouter', () => ({ runBestAvailableOcrOnBuffer: mocks.ocr, runBestAvailableOcrOnBgra: mocks.ocr }))
vi.mock('../src/main/ocr/iconFingerprintStore', () => ({ getIconFingerprintCount: () => mocks.fingerprintCount }))
vi.mock('../src/main/ocr/iconFusionPass', async original => ({
  ...await original<typeof import('../src/main/ocr/iconFusionPass')>(),
  runIconMatchOnCardBand: mocks.icons, rerunIconMatchForCardCount: () => null
}))
vi.mock('../src/main/ocr/ocrRecoveryPipeline', () => ({ recoverMissingOcrSlots: async (p: { current: ParsedOcrPass }) => p.current }))
vi.mock('../src/main/ocr/winrtOcrAdapter', () => ({ getWinNativeOcrSupportState: () => mocks.winRtState,
  isWinrtWorkerAlive: () => false, tryWindowsNativeOcrOnBuffer: mocks.nativeOcr,
  tryWindowsNativeOcrOnBgra: mocks.nativeOcr, terminateWinrtOcrWorker: vi.fn() }))
vi.mock('../src/main/ocr/tesseractOcrAdapter', () => ({ computeBgraVisualSignature: () => ({ sig: new Uint8Array([1]), contrastSpan: mocks.contrastSpan }),
  hasVisualFrameChanged: (previous: Uint8Array | null) => previous === null || mocks.changed,
  runTesseractPassOnBuffer: mocks.tesseract, touchTesseractIdleTimer: vi.fn(), terminateTesseractWorker: vi.fn().mockResolvedValue(undefined) }))
import { captureScreenAndRecognizeAugments, resetAutoOcrVisualCache } from '../src/main/ocr/augmentOcr'
import { buildResultFromPass, recognizeFromCardBandBgra } from '../src/main/ocr/cardBandRecognition'
const empty = (): ParsedOcrPass => ({ matchedIds: [], slotMap: new Map(), rawLines: [], avgConf: 0 })
const full = (): ParsedOcrPass => ({ matchedIds: ['a', 'b', 'c'], slotMap: new Map([[0, 'a'], [1, 'b'], [2, 'c']]), totalSlots: 3, rawLines: [], avgConf: 0.99 })
const phys = { x: 20, y: 30, width: 1920, height: 1080 }
beforeEach(() => {
  vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
  vi.clearAllMocks(); resetAutoOcrVisualCache(true); mocks.changed = true; mocks.contrastSpan = 100; mocks.fingerprintCount = 0
  mocks.winRtState = true
  mocks.capture.mockImplementation((rect: { width: number; height: number }) => ({ bgra: Buffer.alloc(rect.width * rect.height * 4, 140) }))
  mocks.bitmap.mockImplementation((bitmap: Buffer, size: { width: number; height: number }) => {
    const image = { toPNG: () => Buffer.from('PNG'), toBitmap: () => bitmap, getSize: () => size, resize: () => image }
    return image
  })
  mocks.ocr.mockReset().mockResolvedValue(empty())
  mocks.nativeOcr.mockReset().mockResolvedValue({ status: 'error', errorCode: 'timeout' })
  mocks.tesseract.mockReset().mockResolvedValue(empty())
  mocks.icons.mockReturnValue({ totalSlots: 3, confidentCount: 0, matchedIds: [], avgScore: 0, elapsedMs: 0, slotMatches: new Map() })
})
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })
const recognize = (mode: 'manual' | 'auto-poll') => captureScreenAndRecognizeAugments({}, undefined, 'auto', {
  mode, trackedPhysicalBounds: phys, hudCaptureMaskRects: [{ xRatio: 0.1, yRatio: 0.2, widthRatio: 0.1, heightRatio: 0.1 }]
})
describe('Win32 GDI manual and automatic fallback pipeline', () => {
  it('captures a wider masked region and preserves its physical-to-game OCR origin', async () => {
    mocks.ocr.mockResolvedValueOnce(empty()).mockResolvedValueOnce(full())
    const result = await recognize('manual')
    expect(result.matchedAugmentIds).toHaveLength(3)
    const wide = computeOcrWideFallbackRect(phys.width, phys.height)
    expect(mocks.capture).toHaveBeenLastCalledWith({ ...wide, x: wide.x + phys.x, y: wide.y + phys.y })
    expect(mocks.ocr.mock.calls.at(-1)?.[6]).toEqual({ stripOriginX: wide.x, stripScale: 1, gameW: 1920, gameH: 1080 })
    const bitmap = mocks.ocr.mock.calls.at(-1)?.[0] as Buffer
    const maskedX = Math.floor(0.1 * phys.width)
    const maskedY = Math.floor(0.2 * phys.height)
    const offset = ((maskedY - wide.y) * wide.width + maskedX - wide.x) * 4
    expect([...bitmap.subarray(offset, offset + 4)]).toEqual([0, 0, 0, 255])
  })
  it('still executes title OCR when all icon cards are confident in manual mode', async () => {
    mocks.icons.mockReturnValue({ totalSlots: 3, confidentCount: 3, matchedIds: ['a', 'b', 'c'], avgScore: 0.99, elapsedMs: 0,
      slotMatches: new Map([0, 1, 2].map((slot, i) => [slot, { augmentId: ['a', 'b', 'c'][i], score: 0.99, confident: true, margin: 0.5 }])) })
    await recognize('manual')
    expect(mocks.ocr).toHaveBeenCalledOnce()
    expect(mocks.ocr.mock.calls[0][5]).toBe(false)
  })
  it('executes WinRT titles with zero icons on a changed automatic frame', async () => {
    await recognize('auto-poll')
    expect(mocks.ocr).toHaveBeenCalledOnce()
    expect(mocks.ocr.mock.calls[0][5]).toBe(true)
  })
  it('retains a WinRT title OCR fallback on a 2K combat offer hot-window entry', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(50_000)
    mocks.fingerprintCount = 1
    const gameW = 2560, gameH = 1440
    await recognizeFromCardBandBgra({ bandBgra: Buffer.alloc(gameW * gameH * 4, 140),
      bandRect: { x: 0, y: 0, width: gameW, height: gameH }, gameW, gameH, augments: {},
      engineMode: 'auto', isAutoPoll: true, skipIfUnchanged: false, startMs: Date.now(),
      sourceTag: '2K', hotWindowKey: 'recovery:7' })
    expect(mocks.icons).toHaveBeenCalledOnce()
    expect(mocks.ocr).toHaveBeenCalledOnce()
    expect(mocks.ocr.mock.calls[0][5]).toBe(true)
  })
  it.each([0, 1])('retains local title OCR for a 2K hot offer without WinRT (%s fingerprints)', async fingerprintCount => {
    mocks.winRtState = false
    mocks.fingerprintCount = fingerprintCount
    const actual = await vi.importActual<typeof import('../src/main/ocr/ocrEngineRouter')>('../src/main/ocr/ocrEngineRouter')
    mocks.ocr.mockImplementation(actual.runBestAvailableOcrOnBgra)
    mocks.nativeOcr.mockResolvedValue({ status: 'error', errorCode: 'unavailable' })
    mocks.tesseract.mockResolvedValue(full())
    const gameW = 2560, gameH = 1440
    const result = await recognizeFromCardBandBgra({ bandBgra: Buffer.alloc(gameW * gameH * 4, 140),
      bandRect: { x: 0, y: 0, width: gameW, height: gameH }, gameW, gameH, augments: {},
      engineMode: 'auto', isAutoPoll: true, skipIfUnchanged: true, startMs: Date.now(),
      sourceTag: '2K-no-WinRT', hotWindowKey: 'recovery:3' })
    expect(result).toMatchObject({ success: true, matchedAugmentIds: ['a', 'b', 'c'] })
    expect(mocks.tesseract).toHaveBeenCalledOnce()
  })
  it.each([0, 1])('throttles cold 2K text rescue with %s fingerprints when WinRT is unavailable', async fingerprintCount => {
    vi.useFakeTimers()
    vi.setSystemTime(50_000)
    mocks.winRtState = false
    mocks.fingerprintCount = fingerprintCount
    const actual = await vi.importActual<typeof import('../src/main/ocr/ocrEngineRouter')>('../src/main/ocr/ocrEngineRouter')
    mocks.ocr.mockImplementation(actual.runBestAvailableOcrOnBgra)
    mocks.nativeOcr.mockResolvedValue({ status: 'error', errorCode: 'unavailable' })
    mocks.tesseract.mockResolvedValue(full())
    const gameW = 2560, gameH = 1440
    const params = { bandBgra: Buffer.alloc(gameW * gameH * 4, 140),
      bandRect: { x: 0, y: 0, width: gameW, height: gameH }, gameW, gameH, augments: {},
      engineMode: 'auto' as const, isAutoPoll: true, skipIfUnchanged: true, startMs: Date.now(),
      sourceTag: '2K-cold-no-WinRT', hotWindowKey: '' }
    for (let frame = 0; frame < 9; frame++) {
      await recognizeFromCardBandBgra(params)
      vi.advanceTimersByTime(2800)
      expect(mocks.tesseract).not.toHaveBeenCalled()
    }
    expect(await recognizeFromCardBandBgra(params)).toMatchObject({ success: true })
    expect(mocks.tesseract).toHaveBeenCalledOnce()
    mocks.changed = false
    expect(await recognizeFromCardBandBgra(params)).toMatchObject({ skippedUnchanged: true })
    expect(mocks.tesseract).toHaveBeenCalledOnce()
  })
  it('waits for ten cold combat frames before the OCR fallback', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(50_000)
    mocks.fingerprintCount = 1
    const gameW = 2560, gameH = 1440
    const params = { bandBgra: Buffer.alloc(gameW * gameH * 4, 140),
      bandRect: { x: 0, y: 0, width: gameW, height: gameH }, gameW, gameH, augments: {},
      engineMode: 'auto' as const, isAutoPoll: true, skipIfUnchanged: false, startMs: Date.now(),
      sourceTag: '2K-cold', hotWindowKey: '' }
    for (let frame = 0; frame < 9; frame++) {
      await recognizeFromCardBandBgra(params)
      expect(mocks.ocr).not.toHaveBeenCalled()
    }
    await recognizeFromCardBandBgra(params)
    expect(mocks.ocr).toHaveBeenCalledOnce()
  })
  it('permits a fresh hot-window entry immediately after a cold fallback', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(50_000)
    mocks.fingerprintCount = 1
    const gameW = 2560, gameH = 1440
    const params = { bandBgra: Buffer.alloc(gameW * gameH * 4, 140),
      bandRect: { x: 0, y: 0, width: gameW, height: gameH }, gameW, gameH, augments: {},
      engineMode: 'auto' as const, isAutoPoll: true, skipIfUnchanged: false, startMs: Date.now(),
      sourceTag: '2K-transition', hotWindowKey: '' }
    for (let frame = 0; frame < 10; frame++) await recognizeFromCardBandBgra(params)
    expect(mocks.ocr).toHaveBeenCalledOnce()
    mocks.changed = false
    await recognizeFromCardBandBgra({ ...params, skipIfUnchanged: true, hotWindowKey: 'recovery:11' })
    expect(mocks.ocr).toHaveBeenCalledTimes(2)
  })
  it('does not delay a new hot-window OCR entry after a recent cold fallback', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(50_000)
    mocks.fingerprintCount = 1
    const gameW = 2560, gameH = 1440
    const params = { bandBgra: Buffer.alloc(gameW * gameH * 4, 140),
      bandRect: { x: 0, y: 0, width: gameW, height: gameH }, gameW, gameH, augments: {},
      engineMode: 'auto' as const, isAutoPoll: true, skipIfUnchanged: false, startMs: Date.now(),
      sourceTag: '2K-hot-entry', hotWindowKey: '' }
    for (let frame = 0; frame < 10; frame++) await recognizeFromCardBandBgra(params)
    expect(mocks.ocr).toHaveBeenCalledOnce()
    mocks.changed = false
    vi.advanceTimersByTime(1000)
    await recognizeFromCardBandBgra({ ...params, skipIfUnchanged: true, hotWindowKey: 'recovery:11' })
    expect(mocks.ocr).toHaveBeenCalledTimes(2)
  })
  it('widens only after two partial automatic misses, then stops on an unchanged frame', async () => {
    mocks.icons.mockReturnValue({ totalSlots: 3, confidentCount: 1, matchedIds: ['a'], avgScore: 0.92, elapsedMs: 0,
      slotMatches: new Map([[0, { augmentId: 'a', score: 0.92, confident: true, margin: 0.3 }]]) })
    await recognize('auto-poll')
    expect(mocks.capture).toHaveBeenCalledTimes(1)
    await recognize('auto-poll')
    expect(mocks.capture).toHaveBeenCalledTimes(3)
    mocks.changed = false
    await captureScreenAndRecognizeAugments({}, undefined, 'auto', { mode: 'auto-poll', skipIfUnchanged: true, trackedPhysicalBounds: phys })
    expect(mocks.capture).toHaveBeenCalledTimes(4)
  })
  it('propagates measured compact centers into real card anchors with clamping', () => {
    const result = buildResultFromPass({ ...full(), slotCentersRatio: { 0: -0.5, 1: 0.47, 2: 1.5 } }, 1920, 1080, Date.now(), '', true, false)
    expect(result.cardSlots.map(slot => slot.xRatio)).toEqual([0.04, 0.47, 0.96])
  })
})

describe('automatic static-frame cache commits', () => {
  const poll = (augments = {}) => captureScreenAndRecognizeAugments(augments, undefined, 'auto', {
    mode: 'auto-poll', skipIfUnchanged: true, trackedPhysicalBounds: phys
  })

  it.each(['timeout', 'ocr-error'])('retries unchanged cards after a rejected %s pass', async reason => {
    mocks.changed = false
    mocks.ocr.mockRejectedValueOnce(new Error(reason)).mockResolvedValueOnce(full())
    expect(await poll()).toMatchObject({ success: false, error: reason })
    expect(await poll()).toMatchObject({ success: true, matchedAugmentIds: ['a', 'b', 'c'] })
    expect(await poll()).toMatchObject({ skippedUnchanged: true })
    expect(mocks.ocr).toHaveBeenCalledTimes(2)
  })

  it.each(['timeout', 'ocr-error'] as const)('retries when the real engine router reports %s as an empty pass', async reason => {
    vi.useFakeTimers()
    mocks.changed = false
    const actual = await vi.importActual<typeof import('../src/main/ocr/ocrEngineRouter')>('../src/main/ocr/ocrEngineRouter')
    mocks.ocr.mockImplementation(actual.runBestAvailableOcrOnBgra)
    if (reason === 'timeout') mocks.tesseract.mockImplementationOnce(() => new Promise(() => {}))
    else mocks.tesseract.mockRejectedValueOnce(new Error('transient engine failure'))
    const first = poll()
    await vi.advanceTimersByTimeAsync(4500)
    expect(await first).toMatchObject({ success: false, diagnosticReason: reason })
    mocks.tesseract.mockResolvedValueOnce(full())
    expect(await poll()).toMatchObject({ success: true, matchedAugmentIds: ['a', 'b', 'c'] })
    expect(mocks.tesseract).toHaveBeenCalledTimes(2)
  })

  it.each(['timeout', 'recognize:-2147024809'])(
    'does not cache a failed WinRT %s probe followed by an empty Tesseract fallback', async errorCode => {
      mocks.changed = false
      const actual = await vi.importActual<typeof import('../src/main/ocr/ocrEngineRouter')>('../src/main/ocr/ocrEngineRouter')
      mocks.ocr.mockImplementation(actual.runBestAvailableOcrOnBgra)
      mocks.nativeOcr.mockResolvedValueOnce({ status: 'error', errorCode })
      expect(await poll()).toMatchObject({
        success: false, diagnosticReason: errorCode === 'timeout' ? 'timeout' : 'ocr-error'
      })
      mocks.nativeOcr.mockResolvedValueOnce({ status: 'ok', pass: full() })
      expect(await poll()).toMatchObject({ success: true, matchedAugmentIds: ['a', 'b', 'c'] })
      expect(mocks.nativeOcr).toHaveBeenCalledTimes(2)
      expect(mocks.tesseract).toHaveBeenCalledOnce()
    }
  )

  it('does not cache a short-name-only guard rejection', async () => {
    mocks.changed = false
    const reference = readSeedBundle().augments['1048']
    const augments = { a: { ...reference, id: 'a', name: '利刃' },
      b: { ...reference, id: 'b', name: '测试候选二' }, c: { ...reference, id: 'c', name: '测试候选三' } }
    mocks.ocr.mockResolvedValueOnce({ ...empty(), matchedIds: ['a'], slotMap: new Map([[0, 'a']]), avgConf: 0.99 })
      .mockResolvedValueOnce(full())
    expect(await poll(augments)).toMatchObject({ success: false, diagnosticReason: 'short-name-only-guard' })
    expect(await poll(augments)).toMatchObject({ success: true, matchedAugmentIds: ['a', 'b', 'c'] })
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
    expect(await poll()).toMatchObject({ success: false })
    expect(await poll()).toMatchObject({ skippedUnchanged: true })
    expect(mocks.ocr).toHaveBeenCalledOnce()
  })
})

describe('Batch 5B post-click empty-icon fast path', () => {
  const poll = (skipOcrOnEmptyClickCheck: boolean, skipIfUnchanged = false, mode: 'auto-poll' | 'manual' = 'auto-poll') =>
    captureScreenAndRecognizeAugments({}, undefined, 'auto', {
      mode, offerCurrentlyOpen: true, skipIfUnchanged, skipOcrOnEmptyClickCheck, trackedPhysicalBounds: phys
    })
  it('returns a changed empty frame before bitmap conversion, resize, PNG or either OCR engine', async () => {
    expect(await poll(true)).toMatchObject({ matchedAugmentIds: [], visualChanged: true, iconMatchCount: 0 })
    expect(mocks.icons).toHaveBeenCalledOnce()
    expect(mocks.bitmap).not.toHaveBeenCalled()
    expect(mocks.ocr).not.toHaveBeenCalled()
    expect(mocks.nativeOcr).not.toHaveBeenCalled()
    expect(mocks.tesseract).not.toHaveBeenCalled()
  })
  it('runs full title OCR for uncompiled cards, a static frame or a manual capture', async () => {
    await poll(false)
    expect(mocks.ocr).toHaveBeenCalledOnce()
    mocks.changed = false
    await poll(true)
    expect(mocks.ocr).toHaveBeenCalledTimes(2)
    mocks.changed = true
    await poll(true, false, 'manual')
    expect(mocks.ocr).toHaveBeenCalledTimes(4) // Manual capture also executes its existing wide fallback.
  })
  it('keeps icon hits on the fusion/OCR path even during a click check', async () => {
    mocks.icons.mockReturnValue({ totalSlots: 3, confidentCount: 1, matchedIds: ['a'], avgScore: 0.92, elapsedMs: 0,
      slotMatches: new Map([[0, { augmentId: 'a', score: 0.92, confident: true, margin: 0.3 }]]) })
    await poll(true)
    expect(mocks.ocr).toHaveBeenCalledOnce()
  })
})
