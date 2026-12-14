import { EventEmitter } from 'node:events'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PassThrough } from 'node:stream'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({ spawn: vi.fn(), temp: '' }))
vi.mock('node:child_process', () => ({ spawn: mocks.spawn }))
vi.mock('electron', () => ({ app: { isPackaged: false, getPath: () => mocks.temp, getAppPath: () => mocks.temp } }))

class Worker extends EventEmitter {
  stdin = new PassThrough()
  stdout = new PassThrough()
  killed = false
  exitCode: number | null = null
  requests: string[] = []
  constructor() {
    super()
    this.stdin.on('data', (chunk: Buffer) => this.requests.push(chunk.toString()))
  }
  kill(): boolean {
    this.killed = true
    this.exitCode = 0
    this.emit('exit', 0)
    this.emit('close', 0)
    return true
  }
  reply(line = JSON.stringify({ ok: true, text: 'HELLO WORLD', words: [] })): void {
    this.stdout.write(`${line}\n`)
  }
}

const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
let adapter: typeof import('../src/main/ocr/winrtOcrAdapter')
let workers: Worker[]
beforeEach(async () => {
  vi.resetModules()
  vi.stubEnv('HEXBUDDY_WINRT_BACKEND', 'powershell')
  mocks.spawn.mockReset()
  workers = []
  mocks.spawn.mockImplementation(() => {
    const worker = new Worker()
    workers.push(worker)
    return worker
  })
  mocks.temp = await mkdtemp(join(tmpdir(), 'hexbuddy-winrt-'))
  Object.defineProperty(process, 'platform', { configurable: true, value: 'win32' })
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  adapter = await import('../src/main/ocr/winrtOcrAdapter')
})
afterEach(async () => {
  await adapter.terminateWinrtOcrWorker()
  vi.useRealTimers()
  vi.unstubAllEnvs()
  Object.defineProperty(process, 'platform', platform)
  await rm(mocks.temp, { recursive: true, force: true })
})

const request = () => adapter.tryWindowsNativeOcrOnBuffer(Buffer.from('synthetic PNG bytes'), 900, {})

describe('development PowerShell WinRT worker request lifecycle', () => {
  it('allows bounded first-request initialization beyond the warm request deadline', async () => {
    const pending = request()
    await vi.waitFor(() => expect(workers[0]?.requests).toHaveLength(1))
    await vi.advanceTimersByTimeAsync(4_500)
    workers[0].reply()
    expect(await pending).toMatchObject({ status: 'ok' })
    expect(workers[0].killed).toBe(false)
  })

  it('terminates a stuck first request and permits a fresh worker on retry', async () => {
    const pending = request()
    await vi.waitFor(() => expect(workers[0]?.requests).toHaveLength(1))
    await vi.advanceTimersByTimeAsync(12_001)
    expect(await pending).toMatchObject({ status: 'error', errorCode: 'cold-timeout' })
    expect(workers[0].killed).toBe(true)
    const retry = request()
    await vi.waitFor(() => expect(workers[1]?.requests).toHaveLength(1))
    workers[1].reply()
    expect(await retry).toMatchObject({ status: 'ok' })
  })

  it('keeps the shorter deadline for a reused, already initialized worker', async () => {
    const first = request()
    await vi.waitFor(() => expect(workers[0]?.requests).toHaveLength(1))
    workers[0].reply()
    expect((await first).status).toBe('ok')
    const next = request()
    await vi.waitFor(() => expect(workers[0].requests).toHaveLength(2))
    await vi.advanceTimersByTimeAsync(3_201)
    expect(await next).toMatchObject({ status: 'error', errorCode: 'timeout' })
    expect(mocks.spawn).toHaveBeenCalledTimes(1)
    expect(workers[0].killed).toBe(true)
  })

  it('uses a distinct immutable image for each frame and removes completed files', async () => {
    const first = request()
    await vi.waitFor(() => expect(workers[0]?.requests).toHaveLength(1))
    const firstPath = workers[0].requests[0].trim()
    expect((await readFile(firstPath)).toString()).toBe('synthetic PNG bytes')
    workers[0].reply()
    expect((await first).status).toBe('ok')
    const second = request()
    await vi.waitFor(() => expect(workers[0].requests).toHaveLength(2))
    const secondPath = workers[0].requests[1].trim()
    workers[0].reply()
    expect((await second).status).toBe('ok')
    expect(secondPath).not.toBe(firstPath)
    expect(await readdir(mocks.temp)).toEqual([])
  })

  it('removes the request image after worker timeout', async () => {
    const pending = request()
    await vi.waitFor(() => expect(workers[0]?.requests).toHaveLength(1))
    await vi.advanceTimersByTimeAsync(12_001)
    expect((await pending).status).toBe('error')
    expect(await readdir(mocks.temp)).toEqual([])
  })

  it('ignores buffered stdout from a terminated worker after a fresh request starts', async () => {
    const first = request()
    await vi.waitFor(() => expect(workers[0]?.requests).toHaveLength(1))
    await vi.advanceTimersByTimeAsync(12_001)
    expect((await first).status).toBe('error')
    const second = request()
    await vi.waitFor(() => expect(workers[1]?.requests).toHaveLength(1))
    workers[0].reply(JSON.stringify({ ok: true, text: 'STALE-FROM-OLD-WORKER', words: [] }))
    workers[1].reply(JSON.stringify({ ok: true, text: 'CURRENT-FRAME', words: [] }))
    expect((await second).pass?.rawLines).toEqual(['CURRENT-FRAME'])
  })

  it('cancels queued frames on shutdown without restarting a worker', async () => {
    const active = request()
    await vi.waitFor(() => expect(workers[0]?.requests).toHaveLength(1))
    const queued = request()
    const stopping = adapter.terminateWinrtOcrWorker()
    // Reply only if the broken implementation starts another worker; otherwise
    // the test would wait on its request timeout instead of reporting the leak.
    const restarted = new Promise<void>((done) => {
      mocks.spawn.mockImplementation(() => {
        const worker = new Worker()
        workers.push(worker)
        worker.stdin.on('data', () => { worker.reply(); done() })
        return worker
      })
    })
    await Promise.race([stopping, restarted])
    await stopping
    expect((await active).status).toBe('error')
    expect(await queued).toMatchObject({ status: 'error', errorCode: 'stopped' })
    expect(mocks.spawn).toHaveBeenCalledTimes(1)
    expect(await readdir(mocks.temp)).toEqual([])
  })

  it('keeps a warm worker past 20 seconds and releases it only after 180 seconds idle', async () => {
    const pending = request()
    await vi.waitFor(() => expect(workers[0]?.requests).toHaveLength(1))
    workers[0].reply()
    expect((await pending).status).toBe('ok')
    await vi.advanceTimersByTimeAsync(179_999)
    expect(adapter.isWinrtWorkerAlive()).toBe(true)
    await vi.advanceTimersByTimeAsync(1)
    expect(adapter.isWinrtWorkerAlive()).toBe(false)
  })

  it('retries initialization failures and only caches genuinely unsupported language engines', async () => {
    const first = request()
    await vi.waitFor(() => expect(workers[0]?.requests).toHaveLength(1))
    workers[0].reply('ERROR:initialization')
    expect((await first).status).toBe('error')
    expect(adapter.getWinNativeOcrSupportState()).not.toBe(false)
    workers[0].kill()
    const retry = request()
    await vi.waitFor(() => expect(workers[1]?.requests).toHaveLength(1))
    workers[1].reply('UNSUPPORTED')
    expect((await retry).status).toBe('unsupported')
    expect(adapter.getWinNativeOcrSupportState()).toBe(false)
    expect((await request()).status).toBe('unsupported')
    expect(mocks.spawn).toHaveBeenCalledTimes(2)
  })

  it.each([false, true])('drains UNSUPPORTED between exit and close and caches it (idle=%s)', async idle => {
    const pending = request()
    await vi.waitFor(() => expect(workers[0]?.requests).toHaveLength(1))
    if (idle) {
      workers[0].reply()
      expect((await pending).status).toBe('ok')
    }
    const proc = workers[0]
    proc.exitCode = 0
    proc.emit('exit', 0)
    proc.stdout.write('UNSUP')
    proc.stdout.write('PORTED\n')
    proc.emit('close', 0)
    if (!idle) expect(await pending).toEqual({ status: 'unsupported' })
    expect(adapter.getWinNativeOcrSupportState()).toBe(false)
    expect(await request()).toEqual({ status: 'unsupported' })
    expect(mocks.spawn).toHaveBeenCalledOnce()
    expect(await readdir(mocks.temp)).toEqual([])
  })

  it.each([
    ['ERROR:recognize:-2147024809', 'recognize:-2147024809'],
    ['ERROR:C:\\Users\\private\\image.png', 'worker-error']
  ])('limits worker failure diagnostics to approved stages and codes: %s', async (line, errorCode) => {
    const pending = request()
    await vi.waitFor(() => expect(workers[0]?.requests).toHaveLength(1))
    workers[0].reply(line)
    expect(await pending).toEqual({ status: 'error', errorCode })
  })
})
