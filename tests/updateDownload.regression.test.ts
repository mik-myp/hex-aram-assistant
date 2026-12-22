import { createHash } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DOWNLOAD_TIMEOUTS, downloadVerifiedFile } from '../src/main/updater/updateDownload'

const content = Buffer.from('trusted release package')
const sha256 = createHash('sha256').update(content).digest('hex')
let directory: string
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'hexbuddy-transfer-'))
})
afterEach(async () => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  await rm(directory, { recursive: true, force: true })
})
function options(overrides: Partial<Parameters<typeof downloadVerifiedFile>[0]> = {}) {
  return {
    url: 'https://example.invalid/setup.exe',
    destination: join(directory, 'setup.part'),
    expectedSize: content.length,
    expectedSha256: sha256,
    userAgent: 'HexBuddy-test',
    signal: new AbortController().signal,
    onProgress: vi.fn(),
    ...overrides
  }
}

describe('verified update transfer lifecycle', () => {
  it('writes and verifies the actual file and reports transferred bytes', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(content))
    )
    const request = options({ expectedSha256: sha256.toUpperCase() })
    await downloadVerifiedFile(request)
    expect(await readFile(request.destination)).toEqual(content)
    expect(request.onProgress).toHaveBeenLastCalledWith(content.length, content.length)
  })
  it.each([null, '', 'bad', 'a'.repeat(63)])(
    'rejects an absent or invalid digest before fetch: %s',
    async (hash) => {
      const fetchMock = vi.fn()
      vi.stubGlobal('fetch', fetchMock)
      await expect(
        downloadVerifiedFile(options({ expectedSha256: hash as string }))
      ).rejects.toThrow('摘要')
      expect(fetchMock).not.toHaveBeenCalled()
    }
  )
  it.each([
    [content.subarray(1), '文件大小'],
    [Buffer.concat([content, Buffer.from('extra')]), '超过预期'],
    [Buffer.alloc(content.length), 'SHA-256'],
    [Buffer.alloc(0), '文件大小']
  ] as const)(
    'rejects a corrupt, truncated, oversized or empty transfer',
    async (body, message) => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response(body))
      )
      await expect(downloadVerifiedFile(options())).rejects.toThrow(message)
    }
  )
  it('propagates disk failure and cancels an otherwise never-ending response', async () => {
    const cancel = vi.fn()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(new ReadableStream({ cancel })))
    )
    await expect(downloadVerifiedFile(options({ destination: directory }))).rejects.toBeInstanceOf(
      Error
    )
    expect(cancel).toHaveBeenCalled()
  })
  it('propagates a mid-body network failure and closes the destination', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(content.subarray(0, 3))
                controller.error(new Error('connection interrupted'))
              }
            })
          )
      )
    )
    await expect(downloadVerifiedFile(options())).rejects.toThrow('connection interrupted')
  })
  it('bounds a slow endless response by the total deadline, even when bytes keep arriving', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    let tick: ReturnType<typeof setTimeout>
    const cancel = vi.fn(() => clearTimeout(tick))
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            new ReadableStream({
              start(controller) {
                const emit = (): void => {
                  controller.enqueue(Buffer.from('x'))
                  tick = setTimeout(emit, 10_000)
                }
                emit()
              },
              cancel
            })
          )
      )
    )
    const transfer = downloadVerifiedFile(options({ expectedSize: 0 })).catch(
      (error) => error as Error
    )
    await new Promise(setImmediate)
    await vi.advanceTimersByTimeAsync(DOWNLOAD_TIMEOUTS.total + 1)
    const error = await transfer
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toContain('最长时限')
    expect(cancel).toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })
  it.each([true, false])(
    'only abandons a slow transfer when another source remains (%s)',
    async (allowSlowFallback) => {
      vi.useFakeTimers({
        toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date']
      })
      let tick: ReturnType<typeof setTimeout>
      let stream: ReadableStreamDefaultController<Uint8Array>
      const cancel = vi.fn(() => clearTimeout(tick))
      const smallChunk = content.subarray(0, 1)
      const chunks = Math.floor(DOWNLOAD_TIMEOUTS.speedGrace / 5000) + 1
      const slowContent = Buffer.concat(Array.from({ length: chunks }, () => smallChunk))
      vi.stubGlobal(
        'fetch',
        vi.fn(
          async () =>
            new Response(
              new ReadableStream<Uint8Array>({
                start(controller) {
                  stream = controller
                  const emit = (): void => {
                    controller.enqueue(smallChunk)
                    tick = setTimeout(emit, 5000)
                  }
                  emit()
                },
                cancel
              })
            )
        )
      )
      const request = options({
        allowSlowFallback,
        expectedSize: slowContent.length,
        expectedSha256: createHash('sha256').update(slowContent).digest('hex')
      })
      const pending = downloadVerifiedFile(request).catch((error) => error as Error)
      await new Promise(setImmediate)
      await vi.advanceTimersByTimeAsync(DOWNLOAD_TIMEOUTS.speedGrace + 1)
      if (allowSlowFallback) {
        expect(await pending).toMatchObject({ message: expect.stringContaining('持续低速') })
        expect(cancel).toHaveBeenCalled()
      } else {
        clearTimeout(tick!)
        stream!.close()
        expect(await pending).toBeUndefined()
        expect(await readFile(request.destination)).toEqual(slowContent)
      }
      expect(vi.getTimerCount()).toBe(0)
    }
  )
})
