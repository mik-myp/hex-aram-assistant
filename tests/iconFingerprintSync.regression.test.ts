import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { readSeedBundle } from './helpers/regressionFixtures'

const mocks = vi.hoisted(() => ({ directory: '', image: vi.fn() }))
vi.mock('electron', () => ({
  app: { getPath: () => mocks.directory },
  nativeImage: { createFromBuffer: mocks.image }
}))
vi.mock('../src/main/logger/diagLogger', () => ({ logDiag: vi.fn() }))
import {
  hasCompiledIconFingerprint,
  healMissingIconFingerprints
} from '../src/main/ocr/iconFingerprintStore'

function catalog(ids: string[]) {
  const reference = readSeedBundle().augments['1048']
  return Object.fromEntries(
    ids.map((id) => [id, { ...reference, id, iconUrl: `https://example.com/${id}.png` }])
  )
}

beforeEach(async () => {
  mocks.directory = await mkdtemp(join(tmpdir(), 'icon-sync-'))
  mocks.image.mockReset().mockImplementation(() => ({
    isEmpty: () => false,
    getSize: () => ({ width: 32, height: 32 }),
    toBitmap: () => {
      const pixels = Buffer.alloc(32 * 32 * 4)
      for (let pixel = 0; pixel < 32 * 32; pixel++) {
        const value = pixel % 32 < 16 ? 40 : 200
        pixels.fill(value, pixel * 4, pixel * 4 + 3)
        pixels[pixel * 4 + 3] = 255
      }
      return pixels
    }
  }))
})
afterEach(async () => {
  vi.unstubAllGlobals()
  await rm(mocks.directory, { recursive: true, force: true })
})

describe('icon enrichment game-entry cancellation', () => {
  it('starts no requests when the background sync signal is already aborted', async () => {
    const fetcher = vi.fn<typeof fetch>()
    vi.stubGlobal('fetch', fetcher)
    await healMissingIconFingerprints(catalog(['900001']), AbortSignal.abort())
    expect(fetcher).not.toHaveBeenCalled()
  })

  it('aborts an in-flight image, skips remaining images, and allows a later retry', async () => {
    const controller = new AbortController()
    let requestSignal: AbortSignal | null | undefined
    const fetcher = vi.fn<typeof fetch>(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          requestSignal = init?.signal
          requestSignal?.addEventListener('abort', () => reject(requestSignal?.reason), {
            once: true
          })
        })
    )
    vi.stubGlobal('fetch', fetcher)
    const augments = catalog(['900002', '900003'])
    const pending = healMissingIconFingerprints(augments, controller.signal)
    expect(fetcher).toHaveBeenCalledOnce()
    controller.abort()
    await pending
    expect(requestSignal?.aborted).toBe(true)
    expect(fetcher).toHaveBeenCalledOnce()
    expect(mocks.image).not.toHaveBeenCalled()
    expect(hasCompiledIconFingerprint('900002')).toBe(false)

    fetcher.mockImplementation(async () => new Response('image'))
    await healMissingIconFingerprints(augments, new AbortController().signal)
    expect(fetcher).toHaveBeenCalledTimes(3)
    expect(hasCompiledIconFingerprint('900002')).toBe(true)
    expect(hasCompiledIconFingerprint('900003')).toBe(true)
    const persisted: unknown = JSON.parse(
      await readFile(join(mocks.directory, 'augment-icon-fingerprints-cache.json'), 'utf8')
    )
    expect(persisted).toMatchObject({
      entries: { '900002': expect.any(String), '900003': expect.any(String) }
    })
  })

  it('does not decode or publish an image body that completes after cancellation', async () => {
    const controller = new AbortController()
    let finishBody!: (body: ArrayBuffer) => void
    const body = new Promise<ArrayBuffer>((resolve) => {
      finishBody = resolve
    })
    const response = new Response('image')
    const readBody = vi.spyOn(response, 'arrayBuffer').mockReturnValue(body)
    vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(response))
    const pending = healMissingIconFingerprints(catalog(['900004']), controller.signal)
    await vi.waitFor(() => expect(readBody).toHaveBeenCalledOnce())
    controller.abort()
    finishBody(new ArrayBuffer(16))
    await pending
    expect(mocks.image).not.toHaveBeenCalled()
    expect(hasCompiledIconFingerprint('900004')).toBe(false)
  })

  it('does not persist a partial batch when cancellation follows a successful image', async () => {
    const controller = new AbortController()
    let secondSignal: AbortSignal | null | undefined
    const fetcher = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response('image'))
      .mockImplementationOnce(
        (_input, init) =>
          new Promise((_resolve, reject) => {
            secondSignal = init?.signal
            secondSignal?.addEventListener('abort', () => reject(secondSignal?.reason), {
              once: true
            })
          })
      )
    vi.stubGlobal('fetch', fetcher)
    const pending = healMissingIconFingerprints(catalog(['900005', '900006']), controller.signal)
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2))
    controller.abort()
    await pending
    expect(secondSignal?.aborted).toBe(true)
    expect(hasCompiledIconFingerprint('900005')).toBe(false)
    expect(hasCompiledIconFingerprint('900006')).toBe(false)
    await expect(
      readFile(join(mocks.directory, 'augment-icon-fingerprints-cache.json'))
    ).rejects.toMatchObject({ code: 'ENOENT' })
  })
})
