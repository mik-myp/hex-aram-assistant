import { createHash } from 'node:crypto'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const paths = vi.hoisted(() => ({ temp: '' }))
vi.mock('electron', () => ({
  app: { getVersion: () => '0.9.4', getPath: () => paths.temp },
  shell: { openExternal: vi.fn() }
}))
import {
  buildMirrorDownloadUrls,
  fetchMirrorLatestManifest,
  parseMirrorReleaseManifest
} from '../src/main/updater/updateMirror'
import { AppUpdateService } from '../src/main/updater/updateService'

const origin = 'https://hex.000328.xyz'
const bytes = Buffer.from('signed-and-verified-windows-package')
const sha256 = createHash('sha256').update(bytes).digest('hex')
const name = 'HexBuddy-Setup-1.0.0.exe'
const githubUrl = `https://github.com/mik-myp/hex-aram-assistant/releases/download/v1.0.0/${name}`
const asset = {
  name,
  size: bytes.length,
  digest: `sha256:${sha256}`,
  browser_download_url: githubUrl
}
const manifest = () => ({
  schemaVersion: 1,
  version: '1.0.0',
  tag: 'v1.0.0',
  publishedAt: '2026-12-07T00:00:00.000Z',
  releaseNotes: '暗金战绩卡与安全镜像更新',
  assets: [{ name, size: bytes.length, sha256 }]
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('mirror manifest zero-trust boundary', () => {
  it('cleans valid manifests, normalizes SHA-256 and discards unknown fields', () => {
    const raw = {
      ...manifest(),
      unknown: '<script>',
      assets: [{ ...manifest().assets[0], sha256: sha256.toUpperCase(), unknown: true }]
    }
    expect(parseMirrorReleaseManifest(raw)).toEqual(manifest())
  })
  it.each([
    null,
    [],
    {},
    { ...manifest(), schemaVersion: 2 },
    { ...manifest(), version: '01.0.0' },
    { ...manifest(), version: '1.0.0-01', tag: 'v1.0.0-01' },
    { ...manifest(), tag: 'v2.0.0' },
    { ...manifest(), publishedAt: 'yesterday' },
    { ...manifest(), assets: [] },
    { ...manifest(), assets: Array(9).fill(manifest().assets[0]) },
    { ...manifest(), releaseNotes: 'x'.repeat(48_001) }
  ])('rejects malformed schema, semver, tag, date or array boundary (%#)', (raw) => {
    expect(parseMirrorReleaseManifest(raw)).toBeNull()
  })
  it.each([
    '../Setup.exe',
    '..\\Setup.exe',
    'C:\\Setup.exe',
    'HexBuddy-Setup-1.0.0.exe:ads',
    'HexBuddy-Setup-0.9.4.exe',
    'unrelated.exe',
    '%2e%2e.exe'
  ])('rejects unsafe or version-mismatched filename %s', (badName) => {
    expect(
      parseMirrorReleaseManifest({
        ...manifest(),
        assets: [{ ...manifest().assets[0], name: badName }]
      })
    ).toBeNull()
  })
  it.each([undefined, '', 'bad', 'a'.repeat(63), `sha256:${sha256}`])(
    'rejects absent or malformed digest %s',
    (digest) => {
      expect(
        parseMirrorReleaseManifest({
          ...manifest(),
          assets: [{ name, size: bytes.length, sha256: digest }]
        })
      ).toBeNull()
    }
  )
  it.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, 512 * 1024 * 1024 + 1, '123'])(
    'rejects non-positive, unsafe or over-512MB size %s',
    (size) => {
      expect(
        parseMirrorReleaseManifest({ ...manifest(), assets: [{ name, size, sha256 }] })
      ).toBeNull()
    }
  )
  it('rejects duplicate names and accepts the exact 512MB upper bound', () => {
    expect(
      parseMirrorReleaseManifest({
        ...manifest(),
        assets: [...manifest().assets, ...manifest().assets]
      })
    ).toBeNull()
    expect(
      parseMirrorReleaseManifest({
        ...manifest(),
        assets: [{ name, size: 512 * 1024 * 1024, sha256 }]
      })
    ).not.toBeNull()
  })
  it('allows only same-origin or GitHub HTTPS optional links, without credentials or ports', () => {
    for (const url of [`${origin}/downloads/${name}`, githubUrl]) {
      expect(
        parseMirrorReleaseManifest({ ...manifest(), assets: [{ ...manifest().assets[0], url }] })
      ).not.toBeNull()
    }
    expect(
      parseMirrorReleaseManifest(
        { ...manifest(), assets: [{ ...manifest().assets[0], url: 'https://custom.example/a' }] },
        'https://custom.example'
      )
    ).not.toBeNull()
    for (const url of [
      'javascript:alert(1)',
      'http://github.com/a',
      'https://evil.example/a',
      'https://github.com.evil.example/a',
      'https://user:secret@github.com/a',
      'https://github.com:444/a',
      '//github.com/a'
    ]) {
      expect(parseMirrorReleaseManifest({ ...manifest(), releasePageUrl: url })).toBeNull()
      expect(
        parseMirrorReleaseManifest({ ...manifest(), assets: [{ ...manifest().assets[0], url }] })
      ).toBeNull()
    }
  })
})

describe('mirror candidate order and bounded manifest transport', () => {
  it('orders operator mirror, GitHub, ghfast.top, gh-proxy.com and deduplicates', () => {
    expect(buildMirrorDownloadUrls(asset, githubUrl, origin)).toEqual([
      `${origin}/downloads/${name}`,
      githubUrl,
      `https://ghfast.top/${githubUrl}`,
      `https://gh-proxy.com/${githubUrl}`
    ])
    expect(
      new Set(buildMirrorDownloadUrls(asset, `${origin}/downloads/${name}`, origin)).size
    ).toBe(3)
  })
  it.each([
    'https://stats.invalid',
    'https://invalid',
    'https://stats.invalid.',
    'http://127.0.0.1:8787',
    'https://example.com:444',
    'https://user:secret@example.com',
    'https://example.com/path',
    'https://example.com/?token=x',
    'https://example.com/#x'
  ])('skips ineligible endpoint %s without a request', async (endpoint) => {
    const fetchMock = vi.fn()
    vi.stubGlobal('fetch', fetchMock)
    expect(buildMirrorDownloadUrls(asset, githubUrl, endpoint)[0]).toBe(githubUrl)
    expect(await fetchMirrorLatestManifest(endpoint, 'test')).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })
  it('does not enable the executable mirror without a trusted digest', () => {
    expect(buildMirrorDownloadUrls({ ...asset, digest: null }, githubUrl, origin)[0]).toBe(
      githubUrl
    )
  })
  it('uses the exact 8s timeout, refuses redirects and parses a valid response', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout')
    const fetchMock = vi.fn(async () => Response.json(manifest()))
    vi.stubGlobal('fetch', fetchMock)
    expect(await fetchMirrorLatestManifest(origin, 'HexBuddy/test')).toEqual(manifest())
    expect(timeout).toHaveBeenCalledWith(8000)
    expect(fetchMock).toHaveBeenCalledWith(
      `${origin}/downloads/latest.json`,
      expect.objectContaining({
        redirect: 'error',
        credentials: 'omit',
        signal: expect.any(AbortSignal),
        headers: { Accept: 'application/json', 'User-Agent': 'HexBuddy/test' }
      })
    )
  })
  it('enforces the 64KB byte limit even with missing or dishonest Content-Length', async () => {
    const lengthHeaders: Record<string, string>[] = [
      {},
      { 'content-length': '1' },
      { 'content-length': '65537' }
    ]
    for (const headers of lengthHeaders) {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response(' '.repeat(65537), { headers }))
      )
      expect(await fetchMirrorLatestManifest(origin, 'test')).toBeNull()
    }
    const raw = JSON.stringify({ ...manifest(), releaseNotes: '中'.repeat(23000) })
    expect(raw.length).toBeLessThan(65536)
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(raw))
    )
    expect(await fetchMirrorLatestManifest(origin, 'test')).toBeNull()
  })
  it('cancels an oversized streamed body before reading its remaining chunks', async () => {
    const cancel = vi.fn()
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(new Uint8Array(65537))
              },
              cancel
            })
          )
      )
    )
    expect(await fetchMirrorLatestManifest(origin, 'test')).toBeNull()
    expect(cancel).toHaveBeenCalledOnce()
  })
  it.each(['http', 'redirect', 'timeout', 'json'])(
    'returns null on %s failure',
    async (failure) => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => {
          if (failure === 'redirect') throw new TypeError('redirect disallowed')
          if (failure === 'timeout') throw new DOMException('timeout', 'TimeoutError')
          return failure === 'http' ? new Response(null, { status: 403 }) : new Response('{bad')
        })
      )
      expect(await fetchMirrorLatestManifest(origin, 'test')).toBeNull()
    }
  )
})

describe('updater source fallback with actual disk integrity checks', () => {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
  beforeEach(async () => {
    Object.defineProperty(process, 'platform', { ...platform, value: 'win32' })
    paths.temp = await mkdtemp(join(tmpdir(), 'hexbuddy-mirror-'))
  })
  afterEach(async () => {
    Object.defineProperty(process, 'platform', platform)
    await rm(paths.temp, { recursive: true, force: true })
  })

  it.each(['403', 'timeout', 'network'])(
    'falls back from GitHub %s to the operator manifest before HEAD',
    async (failure) => {
      const fetchMock = vi.fn(async (url: string) => {
        if (url.includes('api.github.com')) {
          if (failure === 'timeout') throw new DOMException('timeout', 'TimeoutError')
          if (failure === 'network') throw new TypeError('network down')
          return new Response(null, { status: 403 })
        }
        if (url === `${origin}/downloads/latest.json`) return Response.json(manifest())
        throw new Error(`unexpected fallback ${url}`)
      })
      vi.stubGlobal('fetch', fetchMock)
      const state = await new AppUpdateService().checkForUpdates()
      expect(state).toMatchObject({
        phase: 'available',
        latestVersion: '1.0.0',
        hasVerifiedDigest: true,
        releaseNotes: manifest().releaseNotes,
        assetName: name,
        assetSize: bytes.length
      })
      expect(fetchMock).toHaveBeenCalledTimes(2)
    }
  )
  it('keeps GitHub authoritative and reads the current endpoint callback at download time', async () => {
    let endpoint = origin
    const fetchMock = vi.fn(async (url: string) =>
      url.includes('api.github.com')
        ? Response.json({ tag_name: 'v1.0.0', assets: [asset] })
        : new Response(bytes)
    )
    vi.stubGlobal('fetch', fetchMock)
    const service = new AppUpdateService(() => endpoint)
    await service.checkForUpdates()
    expect(fetchMock).toHaveBeenCalledTimes(1)
    endpoint = 'https://new.example'
    await service.downloadUpdate()
    expect(fetchMock.mock.calls.map(([url]) => url)[1]).toBe(
      `https://new.example/downloads/${name}`
    )
  })
  it('rejects tampered same-size operator bytes by SHA-256, removes .part and succeeds via official GitHub', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('api.github.com'))
        return Response.json({ tag_name: 'v1.0.0', assets: [asset] })
      if (url === `${origin}/downloads/${name}`) return new Response(Buffer.alloc(bytes.length))
      if (url === githubUrl) {
        expect(await readdir(join(paths.temp, 'hexbuddy-updates'))).toEqual([])
        return new Response(bytes)
      }
      throw new Error('third-party source should not be needed')
    })
    vi.stubGlobal('fetch', fetchMock)
    const service = new AppUpdateService()
    const verify = vi.spyOn(
      service as unknown as { streamAndVerifyFile: (...args: unknown[]) => Promise<void> },
      'streamAndVerifyFile'
    )
    await service.checkForUpdates()
    const state = await service.downloadUpdate()
    await expect(verify.mock.results[0].value).rejects.toThrow('SHA-256')
    expect(state).toMatchObject({
      phase: 'downloaded',
      downloadPercent: 100,
      transferredBytes: bytes.length
    })
    expect(await readFile(state.downloadedFilePath!)).toEqual(bytes)
    expect(await readdir(join(paths.temp, 'hexbuddy-updates'))).toEqual([name])
    expect(fetchMock.mock.calls.map(([url]) => url).slice(1)).toEqual([
      `${origin}/downloads/${name}`,
      githubUrl
    ])
  })
  it.each([bytes.subarray(1), Buffer.concat([bytes, Buffer.from('extra')])])(
    'rejects wrong-sized mirror bytes and retries GitHub (%#)',
    async (badBytes) => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string) =>
          url.includes('api.github.com')
            ? Response.json({ tag_name: 'v1.0.0', assets: [asset] })
            : new Response(url.startsWith(origin) ? badBytes : bytes)
        )
      )
      const service = new AppUpdateService()
      await service.checkForUpdates()
      expect((await service.downloadUpdate()).phase).toBe('downloaded')
    }
  )
  it('rechecks a manifest-backed cache and rejects corruption before installation', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        url.includes('api.github.com')
          ? new Response(null, { status: 403 })
          : url.endsWith('latest.json')
            ? Response.json(manifest())
            : new Response(bytes)
      )
    )
    const service = new AppUpdateService()
    await service.checkForUpdates()
    const state = await service.downloadUpdate()
    await writeFile(state.downloadedFilePath!, Buffer.alloc(bytes.length))
    const quit = vi.fn()
    expect(await service.installDownloadedUpdate(quit)).toMatchObject({ ok: false })
    expect(quit).not.toHaveBeenCalled()
  })
  it('tries HTML HEAD after a broken mirror, keeping digest-free updates blocked', async () => {
    const fetchMock = vi.fn(async (url: string, options?: RequestInit) => {
      if (options?.method === 'HEAD') {
        const response = new Response(null)
        Object.defineProperty(response, 'url', {
          value: 'https://github.com/mik-myp/hex-aram-assistant/releases/tag/v1.0.0'
        })
        return response
      }
      if (url.endsWith('/CHANGELOG.md')) return new Response('## [v1.0.0]\nNotes')
      return new Response(null, { status: 403 })
    })
    vi.stubGlobal('fetch', fetchMock)
    const service = new AppUpdateService()
    expect(await service.checkForUpdates()).toMatchObject({
      phase: 'available',
      hasVerifiedDigest: false
    })
    expect(fetchMock.mock.calls.slice(0, 3).map(([url]) => url)).toEqual([
      'https://api.github.com/repos/mik-myp/hex-aram-assistant/releases/latest',
      `${origin}/downloads/latest.json`,
      'https://github.com/mik-myp/hex-aram-assistant/releases/latest'
    ])
    expect((await service.downloadUpdate()).phase).toBe('error')
    expect(fetchMock.mock.calls.some(([url]) => url.endsWith('.exe'))).toBe(false)
  })
})
