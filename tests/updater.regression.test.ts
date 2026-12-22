import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, win32 } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const paths = vi.hoisted(() => ({
  temp: '',
  downloads: '',
  spawn: vi.fn(),
  reveal: vi.fn(),
  quit: vi.fn()
}))
vi.mock('electron', () => ({
  app: {
    getVersion: () => '0.5.2',
    getPath: (name: string) => (name === 'downloads' ? paths.downloads : paths.temp),
    quit: paths.quit
  },
  shell: { openExternal: vi.fn(), showItemInFolder: paths.reveal }
}))
vi.mock('node:child_process', () => ({ spawn: paths.spawn }))
import { AppUpdateService } from '../src/main/updater/updateService'
const assetName = 'HexBuddy-Setup-0.5.3.exe'
const original = Buffer.from('verified-package')
const digest = `sha256:${createHash('sha256').update(original).digest('hex')}`

beforeEach(async () => {
  vi.clearAllMocks()
  vi.stubEnv('PORTABLE_EXECUTABLE_FILE', '')
  paths.spawn.mockImplementation(() => {
    const child = Object.assign(new EventEmitter(), { unref: vi.fn() })
    void Promise.resolve().then(() => child.emit('spawn'))
    return child
  })
  paths.temp = await mkdtemp(join(tmpdir(), 'hexbuddy-update-test-'))
  paths.downloads = join(paths.temp, 'Downloads')
  await mkdir(join(paths.temp, 'hexbuddy-updates'))
})
afterEach(async () => {
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  await rm(paths.temp, { recursive: true, force: true })
})

function mockRelease(name = assetName): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            tag_name: 'v0.5.3',
            html_url: 'https://github.com/mik-myp/hex-aram-assistant/releases/tag/v0.5.3',
            assets: [
              {
                name,
                size: original.length,
                digest,
                browser_download_url: 'https://example.invalid/setup.exe'
              }
            ]
          })
        )
    )
  )
}

describe('updater cache validation', () => {
  it('keeps downloads out of an active recheck even when an older release is available', async () => {
    let resolveCheck!: (response: Response) => void
    const pendingCheck = new Promise<Response>((resolve) => {
      resolveCheck = resolve
    })
    const release = (version: string) => ({
      tag_name: `v${version}`,
      assets: [
        {
          name: `HexBuddy-Setup-${version}.exe`,
          size: original.length,
          digest,
          browser_download_url: 'https://example.invalid/setup.exe'
        }
      ]
    })
    let checks = 0
    const fetchMock = vi.fn(async (url: string) => {
      if (url.includes('api.github.com')) {
        checks++
        return checks === 1 ? Response.json(release('0.5.3')) : pendingCheck
      }
      return new Response(original)
    })
    vi.stubGlobal('fetch', fetchMock)
    const updater = new AppUpdateService()
    await updater.checkForUpdates()
    const checking = updater.checkForUpdates()
    try {
      expect(await updater.downloadUpdate()).toMatchObject({
        phase: 'checking',
        latestVersion: '0.5.3'
      })
      expect(fetchMock).toHaveBeenCalledTimes(2)
      expect(await readdir(join(paths.temp, 'hexbuddy-updates'))).toEqual([])
    } finally {
      resolveCheck(Response.json(release('0.5.4')))
      await checking
    }
    expect(await updater.downloadUpdate()).toMatchObject({
      phase: 'downloaded',
      latestVersion: '0.5.4',
      assetName: 'HexBuddy-Setup-0.5.4.exe'
    })
  })

  it('keeps checks and duplicate downloads out of an active transfer', async () => {
    let resolveDownload!: (response: Response) => void
    const pendingDownload = new Promise<Response>((resolve) => {
      resolveDownload = resolve
    })
    const fetchMock = vi.fn(async (url: string) =>
      url.includes('api.github.com')
        ? Response.json({
            tag_name: 'v0.5.3',
            assets: [
              {
                name: assetName,
                size: original.length,
                digest,
                browser_download_url: 'https://example.invalid/setup.exe'
              }
            ]
          })
        : pendingDownload
    )
    vi.stubGlobal('fetch', fetchMock)
    const updater = new AppUpdateService()
    await updater.checkForUpdates()
    const downloading = updater.downloadUpdate()
    try {
      await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
      expect(await updater.checkForUpdates()).toMatchObject({ phase: 'downloading' })
      expect(await updater.downloadUpdate()).toMatchObject({ phase: 'downloading' })
      expect(fetchMock).toHaveBeenCalledTimes(2)
    } finally {
      resolveDownload(new Response(original))
      await downloading
    }
    expect(updater.getState()).toMatchObject({ phase: 'downloaded', assetName })
  })

  it('cleans failed mirror files and can retry a trusted download and installation', async () => {
    let corrupt = true
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.includes('api.github.com'))
          return new Response(
            JSON.stringify({
              tag_name: 'v0.5.3',
              assets: [
                {
                  name: assetName,
                  size: original.length,
                  digest,
                  browser_download_url: 'https://example.invalid/setup.exe'
                }
              ]
            })
          )
        return new Response(corrupt ? Buffer.alloc(original.length) : original)
      })
    )
    const updater = new AppUpdateService()
    await updater.checkForUpdates()
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
    try {
      Object.defineProperty(process, 'platform', { ...platform, value: 'win32' })
      expect((await updater.downloadUpdate()).phase).toBe('error')
      expect(await readdir(join(paths.temp, 'hexbuddy-updates'))).toEqual([])
      corrupt = false
      const [first] = await Promise.all([updater.downloadUpdate(), updater.downloadUpdate()])
      expect(first.phase).toBe('downloaded')
      expect(await readdir(join(paths.temp, 'hexbuddy-updates'))).toEqual([assetName])
      vi.useFakeTimers()
      const quit = vi.fn()
      expect(await updater.installDownloadedUpdate(quit)).toEqual({ ok: true })
      expect(quit).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(150)
      expect(quit).toHaveBeenCalledOnce()
      expect(paths.spawn).toHaveBeenCalledOnce()
    } finally {
      Object.defineProperty(process, 'platform', platform)
    }
  })
  it('BUG-019 blocks downloads and installation without a trusted published digest', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, options?: RequestInit) => {
        if (options?.method === 'HEAD') {
          const response = new Response(null)
          Object.defineProperty(response, 'url', {
            value: 'https://github.com/mik-myp/hex-aram-assistant/releases/tag/v0.5.3'
          })
          return response
        }
        if (url.endsWith('/CHANGELOG.md')) return new Response('## [v0.5.3]\nTest notes\n')
        if (url.endsWith('.exe')) return new Response(original)
        return new Response('', { status: 403 })
      })
    )
    const updater = new AppUpdateService()
    await updater.checkForUpdates()
    const platform = Object.getOwnPropertyDescriptor(process, 'platform')!
    try {
      Object.defineProperty(process, 'platform', { ...platform, value: 'win32' })
      expect((await updater.downloadUpdate()).phase).toBe('error')
      expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).endsWith('.exe'))).toBe(false)
      // Even an injected current-process path must not bypass the installation guard.
      const file = join(paths.temp, 'hexbuddy-updates', assetName)
      await writeFile(file, original)
      Object.assign(updater, { state: { ...updater.getState(), downloadedFilePath: file } })
      const quit = vi.fn()
      expect(await updater.installDownloadedUpdate(quit)).toMatchObject({ ok: false })
      expect(quit).not.toHaveBeenCalled()
      expect(paths.spawn).not.toHaveBeenCalled()
    } finally {
      Object.defineProperty(process, 'platform', platform)
    }
  })

  it('BUG-020 aborts a response that sends headers but no body', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    const abort = new AbortController()
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async (_url: string, options: RequestInit) =>
          new Response(
            new ReadableStream({
              start(controller) {
                options.signal?.addEventListener(
                  'abort',
                  () => controller.error(new DOMException('Aborted', 'AbortError')),
                  { once: true }
                )
              }
            })
          )
      )
    )
    const updater = new AppUpdateService()
    Object.assign(updater, { activeAbort: abort })
    let settled = false
    const transfer = updater['streamAndVerifyFile'](
      'https://example.invalid/stalled.exe',
      join(paths.temp, 'stalled.part'),
      original.length,
      digest.slice(7),
      abort.signal
    ).then(
      () => {
        settled = true
      },
      () => {
        settled = true
      }
    )
    await vi.advanceTimersByTimeAsync(60_000)
    // Stream shutdown waits for real fs open/close/unlink; restore real timers so slow Windows NTFS never flakes.
    vi.useRealTimers()
    try {
      expect(vi.mocked(fetch).mock.calls[0]?.[1]?.signal?.aborted).toBe(true)
      await vi.waitFor(() => expect(settled).toBe(true), { timeout: 3000, interval: 10 })
    } finally {
      abort.abort()
      await transfer
    }
  })

  it('BUG-014 rejects same-size corrupted cached packages instead of marking them installable', async () => {
    await writeFile(
      join(paths.temp, 'hexbuddy-updates', assetName),
      Buffer.alloc(original.length, 0)
    )
    mockRelease()
    const state = await new AppUpdateService().checkForUpdates()
    expect(state.phase).toBe('available')
    expect(state.downloadedFilePath).toBeNull()
  })
  it('accepts an unchanged cached package matching both size and published digest', async () => {
    await writeFile(join(paths.temp, 'hexbuddy-updates', assetName), original)
    mockRelease()
    expect((await new AppUpdateService().checkForUpdates()).phase).toBe('downloaded')
  })
  it('checks integrity again before installation if a previously valid file changes', async () => {
    const file = join(paths.temp, 'hexbuddy-updates', assetName)
    await writeFile(file, original)
    mockRelease()
    const updater = new AppUpdateService()
    await updater.checkForUpdates()
    await writeFile(file, Buffer.alloc(original.length, 0))
    const quit = vi.fn()
    expect(await updater.installDownloadedUpdate(quit)).toMatchObject({ ok: false })
    expect(quit).not.toHaveBeenCalled()
  })
  it('BUG-015 bounds the release-page fallback request when the API refuses access', async () => {
    const fetchMock = vi.fn(async (_url: string, options: RequestInit) => {
      if (options.method === 'HEAD') {
        expect(options.signal).toBeInstanceOf(AbortSignal)
        throw new Error('fallback unavailable')
      }
      return new Response('', { status: 403 })
    })
    vi.stubGlobal('fetch', fetchMock)
    const state = await new AppUpdateService().checkForUpdates()
    expect(state.phase).toBe('error')
    expect(state.errorMessage).toBe('fallback unavailable')
  })
  it('maps TimeoutError from AbortSignal.timeout to the friendly timeout notice and exposes digest status', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new DOMException('timed out', 'TimeoutError')
      })
    )
    const timedOut = await new AppUpdateService().checkForUpdates()
    expect(timedOut.phase).toBe('error')
    expect(timedOut.errorMessage).toContain('超时')

    mockRelease()
    const withDigest = await new AppUpdateService().checkForUpdates()
    expect(withDigest.hasVerifiedDigest).toBe(true)

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, options?: RequestInit) => {
        if (options?.method === 'HEAD') {
          const response = new Response(null)
          Object.defineProperty(response, 'url', {
            value: 'https://github.com/mik-myp/hex-aram-assistant/releases/tag/v0.5.3'
          })
          return response
        }
        if (url.endsWith('/CHANGELOG.md')) return new Response('## [v0.5.3]\nNotes\n')
        return new Response('', { status: 403 })
      })
    )
    const fallbackState = await new AppUpdateService().checkForUpdates()
    expect(fallbackState.hasUpdate).toBe(true)
    expect(fallbackState.hasVerifiedDigest).toBe(false)
  })
})

describe('portable manual replacement', () => {
  const portableAsset = 'HexBuddy-Portable-0.5.3.exe'

  function mockPortableDownload(body = original): void {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        if (url.includes('api.github.com'))
          return new Response(
            JSON.stringify({
              tag_name: 'v0.5.3',
              assets: [
                {
                  name: portableAsset,
                  size: original.length,
                  digest,
                  browser_download_url: 'https://example.invalid/portable.exe'
                }
              ]
            })
          )
        return new Response(body)
      })
    )
  }

  beforeEach(() => {
    vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
  })

  it('downloads beside the current executable, reuses the verified cache and only reveals the new file', async () => {
    const directory = join(paths.temp, 'portable')
    const currentFile = join(directory, 'HexBuddy-Portable-0.5.2.exe')
    await mkdir(directory)
    await writeFile(currentFile, 'running-version')
    vi.stubEnv('PORTABLE_EXECUTABLE_FILE', currentFile)
    mockPortableDownload()
    const updater = new AppUpdateService()
    await updater.checkForUpdates()
    const state = await updater.downloadUpdate()
    const downloadedFile = join(directory, portableAsset)
    expect(state).toMatchObject({
      phase: 'downloaded',
      downloadedFilePath: downloadedFile,
      downloadPercent: 100
    })
    expect(await readFile(downloadedFile)).toEqual(original)
    expect(await readdir(directory)).toEqual(['HexBuddy-Portable-0.5.2.exe', portableAsset])
    const cached = await new AppUpdateService().checkForUpdates()
    expect(cached).toMatchObject({ phase: 'downloaded', downloadedFilePath: downloadedFile })
    const prepareQuit = vi.fn()
    await expect(updater.installDownloadedUpdate(prepareQuit)).resolves.toEqual({
      ok: true,
      message: '新版本便携包已校验就绪并打开所在目录，请关闭当前 HexBuddy 后直接替换旧版文件。'
    })
    expect(paths.reveal).toHaveBeenCalledWith(downloadedFile)
    expect(prepareQuit).not.toHaveBeenCalled()
    expect(paths.quit).not.toHaveBeenCalled()
    expect(paths.spawn).not.toHaveBeenCalled()
    expect(await readFile(currentFile, 'utf8')).toBe('running-version')
  })

  it('adds a new suffix instead of overwriting a running executable named like the release', async () => {
    const currentFile = join(paths.temp, portableAsset)
    await writeFile(currentFile, 'running-version')
    vi.stubEnv('PORTABLE_EXECUTABLE_FILE', currentFile)
    mockPortableDownload()
    const updater = new AppUpdateService()
    const state = await updater.downloadUpdate()
    const renamedFile = join(paths.temp, portableAsset.replace('.exe', '-new.exe'))
    expect(state).toMatchObject({ phase: 'downloaded', downloadedFilePath: renamedFile })
    expect(await readFile(currentFile, 'utf8')).toBe('running-version')
    expect(await readFile(renamedFile)).toEqual(original)
    expect(await new AppUpdateService().checkForUpdates()).toMatchObject({
      phase: 'downloaded',
      downloadedFilePath: renamedFile
    })
  })

  it.each(['downloads', 'temp'] as const)(
    'falls back to %s when earlier directories cannot create a partial file',
    async (fallback) => {
      const currentDirectory = join(paths.temp, 'portable')
      await mkdir(currentDirectory)
      await mkdir(join(currentDirectory, portableAsset + '.part'))
      vi.stubEnv('PORTABLE_EXECUTABLE_FILE', join(currentDirectory, 'current.exe'))
      if (fallback === 'temp') await writeFile(paths.downloads, 'blocked-directory')
      mockPortableDownload()
      const updater = new AppUpdateService()
      const directory =
        fallback === 'downloads' ? paths.downloads : join(paths.temp, 'hexbuddy-updates')
      const downloadedFile = join(directory, portableAsset)
      expect(await updater.downloadUpdate()).toMatchObject({
        phase: 'downloaded',
        downloadedFilePath: downloadedFile
      })
      expect(await readFile(downloadedFile)).toEqual(original)
      expect(await readdir(directory)).toEqual([portableAsset])
      expect(await new AppUpdateService().checkForUpdates()).toMatchObject({
        phase: 'downloaded',
        downloadedFilePath: downloadedFile
      })
    }
  )

  it('removes partial files after verification fails and never opens a corrupted replacement', async () => {
    vi.stubEnv('PORTABLE_EXECUTABLE_FILE', join(paths.temp, 'current.exe'))
    mockPortableDownload(Buffer.alloc(original.length))
    const updater = new AppUpdateService()
    expect(await updater.downloadUpdate()).toMatchObject({
      phase: 'error',
      downloadedFilePath: null
    })
    expect(
      (await readdir(paths.temp)).filter((name) => name.endsWith('.part') || name.endsWith('.exe'))
    ).toEqual([])
    const downloadedFile = join(paths.temp, portableAsset)
    await writeFile(downloadedFile, original)
    mockRelease(portableAsset)
    expect(await updater.checkForUpdates()).toMatchObject({
      phase: 'downloaded',
      downloadedFilePath: downloadedFile
    })
    await writeFile(downloadedFile, Buffer.alloc(original.length))
    const prepareQuit = vi.fn()
    expect(await updater.installDownloadedUpdate(prepareQuit)).toMatchObject({
      ok: false,
      message: '更新包校验失败，请重新下载'
    })
    expect(paths.reveal).not.toHaveBeenCalled()
    expect(paths.spawn).not.toHaveBeenCalled()
    expect(paths.quit).not.toHaveBeenCalled()
    expect(prepareQuit).not.toHaveBeenCalled()
  })

  it.each([win32.join('C:\\', 'Portable'), win32.join('\\\\server', 'share', 'Portable')])(
    'normalizes Windows target %s and rejects unsafe names on the host platform',
    (directory) => {
      const target = win32.join(directory, portableAsset.toUpperCase())
      vi.stubEnv('PORTABLE_EXECUTABLE_FILE', target)
      const updater = new AppUpdateService()
      const destinations = updater['updateAssetPaths'](portableAsset)
      expect(destinations[0]).toBe(win32.join(directory, portableAsset.replace('.exe', '-new.exe')))
      for (const unsafe of [
        '../escape.exe',
        '..\\escape.exe',
        'C:\\escape.exe',
        'folder/escape.exe'
      ]) {
        expect(updater['updateAssetPaths'](unsafe)).toEqual([])
      }
    }
  )
})
