import { afterEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  tryWinRt: vi.fn(),
  runTesseract: vi.fn(),
  resize: vi.fn(),
  imageSize: { width: 4000, height: 300 },
  winRtState: true as boolean | null,
  workerAlive: false
}))

vi.mock('electron', () => ({
  nativeImage: {
    createFromBuffer: () => ({
      getSize: () => mocks.imageSize,
      resize: mocks.resize,
      toPNG: () => Buffer.from('downscaled')
    }),
    createFromBitmap: () => ({ toPNG: () => Buffer.from('blank') })
  }
}))
vi.mock('../src/main/ocr/tesseractOcrAdapter', () => ({
  runTesseractPassOnBuffer: mocks.runTesseract,
  touchTesseractIdleTimer: vi.fn()
}))
vi.mock('../src/main/ocr/winrtOcrAdapter', () => ({
  getWinNativeOcrSupportState: () => mocks.winRtState,
  isWinrtWorkerAlive: () => mocks.workerAlive,
  tryWindowsNativeOcrOnBuffer: mocks.tryWinRt
}))

import { prewarmWindowsNativeOcr, runBestAvailableOcrOnBuffer } from '../src/main/ocr/ocrEngineRouter'

afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks() })

describe('WinRT OCR routing', () => {
  it('downscales a 4K strip below the WinRT limit and falls back to Tesseract after failure', async () => {
    mocks.resize.mockReturnValue({ toPNG: () => Buffer.from('downscaled') })
    mocks.tryWinRt.mockResolvedValue({ status: 'error', errorCode: 'unavailable' })
    mocks.runTesseract.mockResolvedValue({
      matchedIds: ['augment'], slotMap: new Map([[0, 'augment']]), totalSlots: 3,
      rawLines: [], avgConf: 0.8
    })

    const result = await runBestAvailableOcrOnBuffer(
      Buffer.from('original'), 4000, {}, 'auto', true,
      { stripOriginX: 0, stripScale: 1, gameW: 4000, gameH: 300 }
    )
    expect(mocks.resize).toHaveBeenCalledWith({ width: 2400, height: 180, quality: 'good' })
    expect(mocks.tryWinRt).toHaveBeenCalledWith(
      Buffer.from('downscaled'), 2400, {}, expect.any(Function),
      { stripOriginX: 0, stripScale: 0.6, gameW: 4000, gameH: 300 }
    )
    expect(mocks.runTesseract).toHaveBeenCalledWith(
      Buffer.from('downscaled'), 2400, {}, { stripOriginX: 0, stripScale: 0.6, gameW: 4000, gameH: 300 }
    )
    expect(result.matchedIds).toEqual(['augment'])
  })

  it('retries a cold WinRT timeout once and still uses Tesseract when the retry fails', async () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    mocks.imageSize = { width: 1600, height: 220 }
    mocks.resize.mockClear()
    mocks.tryWinRt.mockReset()
    mocks.tryWinRt
      .mockResolvedValueOnce({ status: 'error', errorCode: 'cold-timeout' })
      .mockResolvedValueOnce({ status: 'error', errorCode: 'unavailable' })
    mocks.runTesseract.mockClear()
    mocks.runTesseract.mockResolvedValue({
      matchedIds: [], slotMap: new Map(), totalSlots: 3, rawLines: [], avgConf: 0
    })
    const result = await runBestAvailableOcrOnBuffer(Buffer.from('original'), 1600, {}, 'auto', true)
    expect(mocks.tryWinRt).toHaveBeenCalledTimes(2)
    expect(mocks.runTesseract).toHaveBeenCalledTimes(1)
    expect(result.matchedIds).toEqual([])
  })

  it('prewarms a restarted WinRT worker after the cooldown expires', () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    vi.useFakeTimers()
    vi.setSystemTime(100_000)
    mocks.workerAlive = false
    mocks.tryWinRt.mockResolvedValue({ status: 'ok', pass: {
      matchedIds: [], slotMap: new Map(), totalSlots: 3, rawLines: [], avgConf: 0
    } })
    prewarmWindowsNativeOcr()
    expect(mocks.tryWinRt).toHaveBeenCalledTimes(1)

    mocks.workerAlive = true
    vi.setSystemTime(120_000)
    prewarmWindowsNativeOcr()
    expect(mocks.tryWinRt).toHaveBeenCalledTimes(1)

    mocks.workerAlive = false
    vi.setSystemTime(126_000)
    prewarmWindowsNativeOcr()
    expect(mocks.tryWinRt).toHaveBeenCalledTimes(2)
  })
})
