import { type ChildProcess, type spawn as Spawn } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { resolve } from 'node:path'
import { PassThrough, Writable } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readSeedBundle } from './helpers/regressionFixtures'

const mocks = vi.hoisted(() => ({
  spawn: vi.fn(),
  createFromBuffer: vi.fn(),
  toBitmap: vi.fn(),
  tesseract: vi.fn(),
  exists: true,
  packaged: true,
  width: 2,
  height: 1,
  mode: 'normal'
}))
vi.mock('node:child_process', () => ({ spawn: mocks.spawn }))
vi.mock('node:fs', async (importOriginal) => ({
  ...(await importOriginal<typeof import('node:fs')>()),
  existsSync: (path: string) => path.endsWith('hexbuddy-ocr.exe') && mocks.exists
}))
vi.mock('electron', () => ({
  app: {
    get isPackaged() {
      return mocks.packaged
    },
    getAppPath: () => process.cwd()
  },
  nativeImage: { createFromBuffer: mocks.createFromBuffer }
}))
vi.mock('../src/main/logger/diagLogger', () => ({ logDiag: vi.fn() }))
vi.mock('../src/main/ocr/tesseractOcrAdapter', () => ({
  runTesseractPassOnBuffer: mocks.tesseract,
  touchTesseractIdleTimer: vi.fn(),
  terminateTesseractWorker: vi.fn()
}))

// A real RGBA PNG (two pixels, including semitransparency). Electron's decode
// boundary is mocked; the real child independently reads every BGRA protocol byte.
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4nGNokOL6z8Yl1QAACuACTraJkaQAAAAASUVORK5CYII=',
  'base64'
)
const bgra = Buffer.from([10, 26, 128, 255, 13, 5, 3, 128])
const stub = resolve(import.meta.dirname, 'helpers', 'nativeOcrStub.mjs')
const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
let adapter: typeof import('../src/main/ocr/winrtOcrAdapter')
let helper: typeof import('../src/main/ocr/winrtNativeHelper')
let actualSpawn: typeof Spawn
let children: ChildProcess[]
let messages: Array<{
  type: string
  width?: number
  height?: number
  pixels?: string
  header?: string
  frameNumber?: number
}>
const frames = () => messages.filter((m) => m.type === 'frame')
const request = () => adapter.tryWindowsNativeOcrOnBuffer(png, 2, readSeedBundle().augments)

beforeEach(async () => {
  vi.resetModules()
  vi.unstubAllEnvs()
  mocks.spawn.mockReset()
  mocks.tesseract
    .mockReset()
    .mockResolvedValue({ matchedIds: ['1205'], slotMap: new Map(), rawLines: [], avgConf: 1 })
  mocks.toBitmap.mockReset().mockReturnValue(bgra)
  mocks.createFromBuffer.mockReset().mockImplementation(() => ({
    getSize: () => ({ width: mocks.width, height: mocks.height }),
    toBitmap: mocks.toBitmap
  }))
  Object.assign(mocks, { exists: true, packaged: true, width: 2, height: 1, mode: 'normal' })
  Object.defineProperty(process, 'platform', { configurable: true, value: 'win32' })
  children = []
  messages = []
  actualSpawn = (await vi.importActual<typeof import('node:child_process')>('node:child_process'))
    .spawn
  mocks.spawn.mockImplementation(() => {
    const child = actualSpawn(process.execPath, [stub, mocks.mode], {
      stdio: ['pipe', 'pipe', 'pipe', 'ipc']
    })
    child.on('message', (message) => messages.push(message as (typeof messages)[number]))
    children.push(child)
    return child
  })
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  adapter = await import('../src/main/ocr/winrtOcrAdapter')
  helper = await import('../src/main/ocr/winrtNativeHelper')
})
afterEach(async () => {
  await adapter.terminateWinrtOcrWorker()
  children.forEach((child) => {
    if (child.exitCode === null && !child.killed) child.kill()
  })
  vi.useRealTimers()
  vi.unstubAllEnvs()
  Object.defineProperty(process, 'platform', platform)
})

describe('native helper with a real binary-protocol child process', () => {
  it('handshakes, sends PNG-derived premultiplied BGRA bytes and matches returned word boxes', async () => {
    const activity = vi.fn()
    const result = await adapter.tryWindowsNativeOcrOnBuffer(
      png,
      2,
      readSeedBundle().augments,
      activity
    )
    expect(result.status).toBe('ok')
    expect(result.pass?.matchedIds).toEqual(['1041'])
    expect(result.pass?.rawLines).toEqual(['歌利亚巨人'])
    await vi.waitFor(() => expect(frames()).toHaveLength(1))
    expect(frames()[0]).toMatchObject({ width: 2, height: 1, pixels: bgra.toString('hex') })
    expect(mocks.createFromBuffer).toHaveBeenCalledWith(png)
    expect(mocks.toBitmap).toHaveBeenCalledOnce()
    expect(activity).toHaveBeenCalledOnce()
    expect(adapter.getWinNativeOcrSupportState()).toBe(true)
    expect(adapter.getWinrtOcrBackend()).toBe('native-helper')
    expect(mocks.spawn.mock.calls[0][0]).toMatch(/hexbuddy-ocr\.exe$/)
    expect(mocks.spawn.mock.calls[0][2]).toEqual({
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'ignore']
    })
  })

  it('sends direct BGRA buffers to the resident helper without PNG decoding', async () => {
    const activity = vi.fn()
    const result = await adapter.tryWindowsNativeOcrOnBgra(
      bgra,
      2,
      1,
      readSeedBundle().augments,
      activity
    )
    expect(result.status).toBe('ok')
    await vi.waitFor(() => expect(frames()).toHaveLength(1))
    expect(frames()[0]).toMatchObject({ width: 2, height: 1, pixels: bgra.toString('hex') })
    expect(mocks.createFromBuffer).not.toHaveBeenCalled()
    expect(mocks.toBitmap).not.toHaveBeenCalled()
    expect(activity).toHaveBeenCalledOnce()
  })

  it('serializes concurrent frames on a single resident worker', async () => {
    expect((await Promise.all([request(), request(), request()])).map((r) => r.status)).toEqual([
      'ok',
      'ok',
      'ok'
    ])
    await vi.waitFor(() => expect(frames()).toHaveLength(3))
    expect(frames().map((frame) => frame.frameNumber)).toEqual([1, 2, 3])
    expect(mocks.spawn).toHaveBeenCalledOnce()
  })

  it('decodes fragmented UTF-8 and NDJSON without losing Chinese characters', async () => {
    mocks.mode = 'fragmented'
    expect((await request()).pass?.rawLines).toEqual(['歌利亚巨人'])
  })

  it('caches only a real UNSUPPORTED language handshake', async () => {
    mocks.mode = 'unsupported'
    expect(await request()).toEqual({ status: 'unsupported' })
    expect(adapter.getWinNativeOcrSupportState()).toBe(false)
    expect(await request()).toEqual({ status: 'unsupported' })
    expect(mocks.spawn).toHaveBeenCalledOnce()
  })

  it('drains a fragmented UNSUPPORTED handshake after exit and caches it before close cleanup', async () => {
    const proc = Object.assign(new EventEmitter(), {
      stdin: new PassThrough(),
      stdout: new PassThrough(),
      killed: false,
      exitCode: null as number | null,
      kill: vi.fn(() => true)
    })
    mocks.spawn.mockReturnValue(proc)
    const pending = request()
    await vi.waitFor(() => expect(mocks.spawn).toHaveBeenCalledOnce())
    proc.exitCode = 0
    proc.emit('exit', 0)
    proc.stdout.write('UNSUP')
    proc.stdout.write('PORTED\n')
    proc.emit('close', 0)
    expect(await pending).toEqual({ status: 'unsupported' })
    expect(adapter.getWinNativeOcrSupportState()).toBe(false)
    expect(await request()).toEqual({ status: 'unsupported' })
    expect(mocks.spawn).toHaveBeenCalledOnce()
    expect(proc.kill).not.toHaveBeenCalled()
  })

  it.each(['init-error', 'startup-json'])('recovers after invalid startup: %s', async (mode) => {
    mocks.mode = mode
    expect((await request()).status).toBe('error')
    expect(adapter.getWinNativeOcrSupportState()).not.toBe(false)
    mocks.mode = 'normal'
    expect((await request()).status).toBe('ok')
    expect(mocks.spawn).toHaveBeenCalledTimes(2)
  })

  it('reaps a silent handshake at 3000ms and can start again', async () => {
    mocks.mode = 'silent-handshake'
    const pending = request()
    await vi.waitFor(() => expect(messages.some((m) => m.type === 'started')).toBe(true))
    await vi.advanceTimersByTimeAsync(3000)
    expect(await pending).toEqual({ status: 'error', errorCode: 'handshake-timeout' })
    expect(children[0].killed).toBe(true)
    mocks.mode = 'normal'
    expect((await request()).status).toBe('ok')
  })

  it('reaps a silent frame at 2000ms and ignores late bytes from its old process', async () => {
    mocks.mode = 'silent-frame'
    const pending = request()
    await vi.waitFor(() => expect(frames()).toHaveLength(1))
    await vi.advanceTimersByTimeAsync(2000)
    expect(await pending).toEqual({ status: 'error', errorCode: 'timeout' })
    expect(children[0].killed).toBe(true)
    mocks.mode = 'normal'
    const next = request()
    children[0].stdout?.emit('data', '{"ok":true,"text":"STALE","words":[]}\n')
    expect((await next).pass?.rawLines).toEqual(['歌利亚巨人'])
  })

  it('heals after an unexpected helper crash without caching unsupported', async () => {
    mocks.mode = 'crash'
    expect(await request()).toEqual({ status: 'error', errorCode: 'worker-exit' })
    expect(adapter.getWinNativeOcrSupportState()).not.toBe(false)
    mocks.mode = 'normal'
    expect((await request()).status).toBe('ok')
  })

  it.each([
    ['malformed', 'protocol'],
    ['huge-line', 'protocol'],
    ['frame-error', 'recognize:-2147024809']
  ])('rejects a bad frame response and discards its worker: %s', async (mode, errorCode) => {
    mocks.mode = mode
    expect(await request()).toEqual({ status: 'error', errorCode })
    expect(children[0].killed).toBe(true)
    mocks.mode = 'normal'
    expect((await request()).status).toBe('ok')
  })

  it('sends an exact 12-byte QUIT and lets the helper exit gracefully', async () => {
    await request()
    await adapter.terminateWinrtOcrWorker()
    await vi.waitFor(() => expect(messages.some((m) => m.type === 'quit')).toBe(true))
    expect(messages.find((m) => m.type === 'quit')?.header).toBe('515549540000000000000000')
    expect(children[0].killed).toBe(false)
    expect(adapter.isWinrtWorkerAlive()).toBe(false)
  })

  it('keeps a warm helper for three minutes then closes it with QUIT', async () => {
    await request()
    await vi.advanceTimersByTimeAsync(179999)
    expect(adapter.isWinrtWorkerAlive()).toBe(true)
    await vi.advanceTimersByTimeAsync(1)
    await vi.waitFor(() => expect(messages.some((m) => m.type === 'quit')).toBe(true))
    await adapter.terminateWinrtOcrWorker()
    expect(children[0].killed).toBe(false)
  })

  it('kills a helper that ignores QUIT after a bounded 500ms grace period', async () => {
    mocks.mode = 'ignore-quit'
    await request()
    const stopping = adapter.terminateWinrtOcrWorker()
    await vi.waitFor(() => expect(messages.some((m) => m.type === 'quit')).toBe(true))
    await vi.advanceTimersByTimeAsync(500)
    await stopping
    expect(children[0].killed).toBe(true)
  })

  it('cancels an active frame and its queued generation on shutdown', async () => {
    mocks.mode = 'silent-frame'
    const active = request()
    await vi.waitFor(() => expect(frames()).toHaveLength(1))
    const queued = request()
    const closing = adapter.terminateWinrtOcrWorker()
    expect(await active).toEqual({ status: 'error', errorCode: 'stopped' })
    expect(await queued).toEqual({ status: 'error', errorCode: 'stopped' })
    expect(await request()).toEqual({ status: 'error', errorCode: 'stopped' })
    await closing
    expect(mocks.spawn).toHaveBeenCalledOnce()
    mocks.mode = 'normal'
    expect((await request()).status).toBe('ok')
  })
})

describe('native conversion, pipe failures and production routing', () => {
  it.each([false, true])(
    'never starts a process when a helper is missing in dev or packaged mode (packaged=%s)',
    async (packaged) => {
      mocks.packaged = packaged
      mocks.exists = false
      for (const forced of ['default', 'powershell', 'native']) {
        vi.stubEnv('HEXBUDDY_WINRT_BACKEND', forced)
        expect(adapter.getWinrtOcrBackend()).toBe('none')
        expect(await request()).toEqual({ status: 'error', errorCode: 'helper-missing' })
      }
      expect(mocks.spawn).not.toHaveBeenCalled()
      expect(mocks.createFromBuffer).not.toHaveBeenCalled()
    }
  )

  it('ignores a PowerShell override in a production package with the native helper present', async () => {
    vi.stubEnv('HEXBUDDY_WINRT_BACKEND', 'powershell')
    expect((await request()).status).toBe('ok')
    expect(adapter.getWinrtOcrBackend()).toBe('native-helper')
    expect(mocks.spawn.mock.calls.every((call) => call[0] !== 'powershell.exe')).toBe(true)
  })

  it('routes a packaged missing helper to local Tesseract without spawning PowerShell', async () => {
    mocks.exists = false
    const { runBestAvailableOcrOnBuffer } = await import('../src/main/ocr/ocrEngineRouter')
    const result = await runBestAvailableOcrOnBuffer(png, 2, {}, 'auto', true)
    expect(result.matchedIds).toEqual(['1205'])
    expect(mocks.tesseract).toHaveBeenCalledOnce()
    expect(mocks.spawn).not.toHaveBeenCalled()
  })

  it('uses only helper availability in development regardless of obsolete backend overrides', () => {
    mocks.packaged = false
    mocks.exists = false
    expect(adapter.getWinrtOcrBackend()).toBe('none')
    vi.stubEnv('HEXBUDDY_WINRT_BACKEND', 'native')
    expect(adapter.getWinrtOcrBackend()).toBe('none')
    mocks.exists = true
    expect(adapter.getWinrtOcrBackend()).toBe('native-helper')
    vi.stubEnv('HEXBUDDY_WINRT_BACKEND', 'powershell')
    expect(adapter.getWinrtOcrBackend()).toBe('native-helper')
  })

  it('short-circuits a non-Windows platform without starting a helper', async () => {
    Object.defineProperty(process, 'platform', { configurable: true, value: 'darwin' })
    expect(await request()).toEqual({ status: 'unsupported' })
    expect(adapter.getWinrtOcrBackend()).toBe('none')
    expect(mocks.spawn).not.toHaveBeenCalled()
  })

  it.each(['decode', 'length', 'dimensions'])(
    'rejects invalid image input before spawning: %s',
    async (fault) => {
      if (fault === 'decode')
        mocks.createFromBuffer.mockImplementation(() => {
          throw new Error('bad PNG')
        })
      if (fault === 'length') mocks.toBitmap.mockReturnValue(Buffer.alloc(7))
      if (fault === 'dimensions') mocks.width = 4097
      expect(await request()).toEqual({ status: 'error', errorCode: 'bitmap' })
      expect(mocks.spawn).not.toHaveBeenCalled()
    }
  )

  it('recovers from a synchronous spawn exception', async () => {
    mocks.spawn.mockImplementationOnce(() => {
      throw new Error('spawn failed')
    })
    expect(await request()).toEqual({ status: 'error', errorCode: 'spawn' })
    expect((await request()).status).toBe('ok')
  })

  it.each(['stdin', 'stdout', 'process'])(
    'recovers from an asynchronous %s error',
    async (channel) => {
      mocks.mode = 'silent-frame'
      const pending = request()
      await vi.waitFor(() => expect(frames()).toHaveLength(1))
      const target =
        channel === 'stdin'
          ? children[0].stdin!
          : channel === 'stdout'
            ? children[0].stdout!
            : children[0]
      target.emit('error', new Error('simulated pipe failure'))
      expect((await pending).status).toBe('error')
      mocks.mode = 'normal'
      expect((await request()).status).toBe('ok')
    }
  )

  it('waits for write backpressure to clear before sending another queued frame', async () => {
    const proc = new BackpressuredWorker()
    mocks.spawn.mockReturnValue(proc)
    const first = request(),
      second = request()
    await vi.waitFor(() => expect(proc.frames).toBe(1))
    expect(proc.frames).toBe(1)
    proc.flush?.()
    await first
    await vi.waitFor(() => expect(proc.frames).toBe(2))
    proc.flush?.()
    expect((await second).status).toBe('ok')
  })

  it('times out even when a reply arrives but a backpressured write never completes', async () => {
    const proc = new BackpressuredWorker()
    mocks.spawn.mockReturnValue(proc)
    const pending = request()
    await vi.waitFor(() => expect(proc.frames).toBe(1))
    await vi.advanceTimersByTimeAsync(2000)
    expect(await pending).toEqual({ status: 'error', errorCode: 'timeout' })
    expect(proc.killed).toBe(true)
    expect(helper.isNativeOcrWorkerAlive()).toBe(false)
  })
})

class BackpressuredWorker extends EventEmitter {
  stdout = new PassThrough()
  killed = false
  exitCode: number | null = null
  frames = 0
  flush?: () => void
  stdin = new Writable({
    highWaterMark: 1,
    write: (chunk: Buffer, _encoding, callback) => {
      if (chunk.readUInt32LE(0) === 0x54495551) {
        callback()
        this.exitCode = 0
        this.emit('exit', 0)
        return
      }
      this.frames++
      this.flush = callback
      this.stdout.write('{"ok":true,"text":"歌利亚巨人","words":[]}\n')
    }
  })
  constructor() {
    super()
    queueMicrotask(() => this.stdout.write('READY:zh-Hans-CN\n'))
  }
  kill(): boolean {
    this.killed = true
    this.exitCode = 0
    this.emit('exit', 0)
    return true
  }
}
