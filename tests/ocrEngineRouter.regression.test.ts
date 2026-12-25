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
  touchTesseractIdleTimer: vi.fn(),
  terminateTesseractWorker: vi.fn().mockResolvedValue(undefined)
}))
vi.mock('../src/main/ocr/winrtOcrAdapter', () => ({
  getWinNativeOcrSupportState: () => mocks.winRtState,
  isWinrtWorkerAlive: () => mocks.workerAlive,
  tryWindowsNativeOcrOnBuffer: mocks.tryWinRt,
  tryWindowsNativeOcrOnBgra: mocks.tryWinRt
}))

import {
  prewarmWindowsNativeOcr,
  runBestAvailableOcrOnBuffer
} from '../src/main/ocr/ocrEngineRouter'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('WinRT OCR routing', () => {
  it('downscales a 4K strip below the WinRT limit and falls back to Tesseract after failure', async () => {
    mocks.resize.mockReturnValue({ toPNG: () => Buffer.from('downscaled') })
    mocks.tryWinRt.mockResolvedValue({ status: 'error', errorCode: 'unavailable' })
    mocks.runTesseract.mockResolvedValue({
      matchedIds: ['augment'],
      slotMap: new Map([[0, 'augment']]),
      totalSlots: 3,
      rawLines: [],
      avgConf: 0.8
    })

    const result = await runBestAvailableOcrOnBuffer(
      Buffer.from('original'),
      4000,
      {},
      'auto',
      true,
      { stripOriginX: 0, stripScale: 1, gameW: 4000, gameH: 300 }
    )
    expect(mocks.resize).toHaveBeenCalledWith({ width: 2400, height: 180, quality: 'good' })
    expect(mocks.tryWinRt).toHaveBeenCalledWith(
      Buffer.from('downscaled'),
      2400,
      {},
      expect.any(Function),
      { stripOriginX: 0, stripScale: 0.6, gameW: 4000, gameH: 300 }
    )
    expect(mocks.runTesseract).toHaveBeenCalledWith(
      Buffer.from('downscaled'),
      2400,
      {},
      { stripOriginX: 0, stripScale: 0.6, gameW: 4000, gameH: 300 }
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
      matchedIds: [],
      slotMap: new Map(),
      totalSlots: 3,
      rawLines: [],
      avgConf: 0
    })
    const result = await runBestAvailableOcrOnBuffer(
      Buffer.from('original'),
      1600,
      {},
      'auto',
      true
    )
    expect(mocks.tryWinRt).toHaveBeenCalledTimes(2)
    expect(mocks.runTesseract).toHaveBeenCalledTimes(1)
    expect(result.matchedIds).toEqual([])
  })

  it('prewarms a restarted WinRT worker after the cooldown expires', () => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
    vi.useFakeTimers()
    vi.setSystemTime(100_000)
    mocks.workerAlive = false
    mocks.tryWinRt.mockResolvedValue({
      status: 'ok',
      pass: {
        matchedIds: [],
        slotMap: new Map(),
        totalSlots: 3,
        rawLines: [],
        avgConf: 0
      }
    })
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

describe('offline manual OCR fallback', () => {
  it('preserves a valid WinRT hit when Tesseract rejects offline', async () => {
    const pass = { matchedIds: ['one'], slotMap: new Map([[0, 'one']]), rawLines: [], avgConf: 0.9 }
    mocks.tryWinRt.mockResolvedValue({ status: 'ok', pass })
    mocks.runTesseract.mockRejectedValue(new Error('offline'))
    expect(await runBestAvailableOcrOnBuffer(Buffer.from('png'), 1000, {}, 'auto', false)).toEqual(
      pass
    )
  })
})

describe('bounded offline fallback', () => {
  it('returns the existing WinRT pass after a 4500ms stuck Tesseract deadline', async () => {
    vi.useFakeTimers()
    const pass = { matchedIds: ['one'], slotMap: new Map([[0, 'one']]), rawLines: [], avgConf: 0.9 }
    mocks.tryWinRt.mockResolvedValue({ status: 'ok', pass })
    mocks.runTesseract.mockImplementation(() => new Promise(() => {}))
    const pending = runBestAvailableOcrOnBuffer(Buffer.from('png'), 1000, {}, 'auto', false)
    await vi.advanceTimersByTimeAsync(4500)
    expect(await pending).toEqual(pass)
  })

  it('absorbs a late post-timeout Tesseract rejection without leaking unhandledRejection (Issue #10)', async () => {
    vi.useFakeTimers()
    let rejectLate!: (error: Error) => void
    const unhandled: unknown[] = []
    const onUnhandled = (reason: unknown): void => {
      unhandled.push(reason)
    }
    process.on('unhandledRejection', onUnhandled)
    try {
      const pass = {
        matchedIds: ['one'],
        slotMap: new Map([[0, 'one']]),
        rawLines: [],
        avgConf: 0.9
      }
      mocks.tryWinRt.mockResolvedValue({ status: 'ok', pass })
      mocks.runTesseract.mockImplementation(
        () =>
          new Promise((_, reject) => {
            rejectLate = reject
          })
      )
      const pending = runBestAvailableOcrOnBuffer(Buffer.from('png'), 1000, {}, 'auto', false)
      await vi.advanceTimersByTimeAsync(4500)
      expect(await pending).toEqual(pass)

      rejectLate(new TypeError("Cannot read properties of null (reading 'postMessage')"))
      await Promise.resolve()
      await Promise.resolve()
      expect(unhandled).toEqual([])
    } finally {
      process.off('unhandledRejection', onUnhandled)
    }
  })
})
