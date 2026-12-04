import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ParsedOcrPass } from '../src/main/ocr/ocrColumnMatcher'
import { computeOcrWideFallbackRect } from '../src/shared/layoutGeometry'
const mocks = vi.hoisted(() => ({ capture: vi.fn(), ocr: vi.fn(), icons: vi.fn(), bitmap: vi.fn(), changed: true }))
vi.mock('electron', () => ({ nativeImage: { createFromBitmap: mocks.bitmap } }))
vi.mock('../src/main/ocr/win32ScreenCapture', async original => ({
  ...await original<typeof import('../src/main/ocr/win32ScreenCapture')>(),
  captureWin32RegionBgra: mocks.capture, isWin32FastCaptureAvailable: () => true
}))
vi.mock('../src/main/ocr/ocrEngineRouter', () => ({ runBestAvailableOcrOnBuffer: mocks.ocr }))
vi.mock('../src/main/ocr/iconFusionPass', async original => ({
  ...await original<typeof import('../src/main/ocr/iconFusionPass')>(),
  runIconMatchOnCardBand: mocks.icons, rerunIconMatchForCardCount: () => null
}))
vi.mock('../src/main/ocr/ocrRecoveryPipeline', () => ({ recoverMissingOcrSlots: async (p: { current: ParsedOcrPass }) => p.current }))
vi.mock('../src/main/ocr/winrtOcrAdapter', () => ({ getWinNativeOcrSupportState: () => true, terminateWinrtOcrWorker: vi.fn() }))
vi.mock('../src/main/ocr/tesseractOcrAdapter', () => ({ computeBgraVisualSignature: () => ({ sig: new Uint8Array([1]), contrastSpan: 100 }),
  hasVisualFrameChanged: () => mocks.changed, touchTesseractIdleTimer: vi.fn(), terminateTesseractWorker: vi.fn() }))
import { captureScreenAndRecognizeAugments, resetAutoOcrVisualCache } from '../src/main/ocr/augmentOcr'
import { buildResultFromPass, recognizeFromCardBandBgra } from '../src/main/ocr/cardBandRecognition'
const empty = (): ParsedOcrPass => ({ matchedIds: [], slotMap: new Map(), rawLines: [], avgConf: 0 })
const full = (): ParsedOcrPass => ({ matchedIds: ['a', 'b', 'c'], slotMap: new Map([[0, 'a'], [1, 'b'], [2, 'c']]), totalSlots: 3, rawLines: [], avgConf: 0.99 })
const phys = { x: 20, y: 30, width: 1920, height: 1080 }
beforeEach(() => {
  vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
  vi.clearAllMocks(); resetAutoOcrVisualCache(); mocks.changed = true
  mocks.capture.mockImplementation((rect: { width: number; height: number }) => ({ bgra: Buffer.alloc(rect.width * rect.height * 4, 140) }))
  mocks.bitmap.mockImplementation(() => ({ toPNG: () => Buffer.from('PNG'), resize: () => ({ toPNG: () => Buffer.from('PNG') }) }))
  mocks.ocr.mockResolvedValue(empty())
  mocks.icons.mockReturnValue({ totalSlots: 3, confidentCount: 0, matchedIds: [], avgScore: 0, elapsedMs: 0, slotMatches: new Map() })
})
afterEach(() => vi.restoreAllMocks())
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
    expect(mocks.ocr.mock.calls.at(-1)?.[5]).toEqual({ stripOriginX: wide.x, stripScale: 1, gameW: 1920, gameH: 1080 })
    const bitmap = mocks.bitmap.mock.calls.at(-1)?.[0] as Buffer
    const offset = ((Math.round(0.22 * phys.height) - wide.y) * wide.width + Math.round(0.12 * phys.width) - wide.x) * 4
    expect([...bitmap.subarray(offset, offset + 4)]).toEqual([0, 0, 0, 255])
  })
  it('still executes title OCR when all icon cards are confident in manual mode', async () => {
    mocks.icons.mockReturnValue({ totalSlots: 3, confidentCount: 3, matchedIds: ['a', 'b', 'c'], avgScore: 0.99, elapsedMs: 0,
      slotMatches: new Map([0, 1, 2].map((slot, i) => [slot, { augmentId: ['a', 'b', 'c'][i], score: 0.99, confident: true, margin: 0.5 }])) })
    await recognize('manual')
    expect(mocks.ocr).toHaveBeenCalledOnce()
    expect(mocks.ocr.mock.calls[0][4]).toBe(false)
  })
  it('executes WinRT titles with zero icons on a changed automatic frame', async () => {
    await recognize('auto-poll')
    expect(mocks.ocr).toHaveBeenCalledOnce()
    expect(mocks.ocr.mock.calls[0][4]).toBe(true)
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
