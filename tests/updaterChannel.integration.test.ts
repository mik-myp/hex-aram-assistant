import { createHash } from 'node:crypto'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const boundary = vi.hoisted(() => ({
  directory: '',
  spawn: vi.fn(),
  quit: vi.fn(),
  afterOpen: undefined as (() => Promise<void>) | undefined
}))
vi.mock('electron', () => ({
  app: { getVersion: () => '1.0.9', getPath: () => boundary.directory, quit: boundary.quit },
  shell: { openExternal: vi.fn(), showItemInFolder: vi.fn() }
}))
vi.mock('node:child_process', () => ({ spawn: boundary.spawn }))
vi.mock('node:fs/promises', async (original) => {
  const filesystem = await original<typeof import('node:fs/promises')>()
  return {
    ...filesystem,
    open: async (...args: Parameters<typeof filesystem.open>) => {
      const handle = await filesystem.open(...args)
      await boundary.afterOpen?.()
      return handle
    }
  }
})
import { AppUpdateService } from '../src/main/updater/updateService'

const packageBytes = Buffer.from('channel-switch-verified-package')
const digest = `sha256:${createHash('sha256').update(packageBytes).digest('hex')}`
const release = (version: string) => ({
  tag_name: `v${version}`,
  assets: [
    {
      name: `HexBuddy-Setup-${version}.exe`,
      size: packageBytes.length,
      digest,
      browser_download_url: `https://github.com/mik-myp/hex-aram-assistant/releases/download/v${version}/HexBuddy-Setup-${version}.exe`
    }
  ]
})

beforeEach(async () => {
  vi.clearAllMocks()
  boundary.afterOpen = undefined
  vi.stubEnv('PORTABLE_EXECUTABLE_FILE', '')
  boundary.directory = await mkdtemp(join(tmpdir(), 'hexbuddy-update-channel-'))
})
afterEach(async () => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  await rm(boundary.directory, { recursive: true, force: true })
})

describe('updater channel isolation on Windows', () => {
  it('actively aborts old checks and starts the newly selected channel immediately', async () => {
    let oldSignal: AbortSignal | undefined
    const fetchMock = vi.fn(async (url: string, options: RequestInit) => {
      if (!url.endsWith('/releases/latest')) return Response.json([release('1.1.0-beta.1')])
      oldSignal = options.signal as AbortSignal
      return new Promise<Response>((_resolve, reject) => {
        oldSignal!.addEventListener('abort', () => reject(oldSignal!.reason), { once: true })
      })
    })
    vi.stubGlobal('fetch', fetchMock)
    const updater = new AppUpdateService()
    const checking = updater.checkForUpdates()
    await expect(updater.setChannel('prerelease')).resolves.toMatchObject({
      phase: 'available',
      latestVersion: '1.1.0-beta.1'
    })
    await checking
    expect(oldSignal?.aborted).toBe(true)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('cleans an aborted Windows partial file when switching during file creation', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Response.json(release('1.0.10')))
    )
    const updater = new AppUpdateService()
    await updater.checkForUpdates()
    let finishOpen!: () => void
    const pendingOpen = new Promise<void>((resolve) => {
      finishOpen = resolve
    })
    const opened = vi.fn(() => pendingOpen)
    boundary.afterOpen = opened
    const downloading = updater.downloadUpdate()
    let switching: ReturnType<AppUpdateService['setChannel']> | undefined
    try {
      await vi.waitFor(() => expect(opened).toHaveBeenCalledOnce())
      switching = updater.setChannel('prerelease', false)
    } finally {
      finishOpen()
      await Promise.all([downloading, switching])
    }
    expect(await readdir(join(boundary.directory, 'hexbuddy-updates'))).toEqual([])
    expect(updater.getState()).toMatchObject({ phase: 'idle', downloadedFilePath: null })
    expect(fetch).toHaveBeenCalledOnce()
  })

  it('checks the new channel without waiting for an obsolete implicit download check', async () => {
    let finishOldCheck!: (response: Response) => void
    const oldCheck = new Promise<Response>((resolve) => {
      finishOldCheck = resolve
    })
    const fetchMock = vi.fn(async (url: string) =>
      url.endsWith('/releases/latest') ? oldCheck : Response.json([release('1.1.0-beta.1')])
    )
    vi.stubGlobal('fetch', fetchMock)
    const updater = new AppUpdateService()
    const oldDownload = updater.downloadUpdate()
    const switching = updater.setChannel('prerelease')
    try {
      await vi.waitFor(
        () => expect(fetchMock.mock.calls.some(([url]) => url.includes('/releases?'))).toBe(true),
        { timeout: 250 }
      )
      await expect(switching).resolves.toMatchObject({
        phase: 'available',
        latestVersion: '1.1.0-beta.1'
      })
    } finally {
      finishOldCheck(Response.json(release('1.0.10')))
      await Promise.all([oldDownload, switching])
    }
    expect(updater.getState()).toMatchObject({ phase: 'available', latestVersion: '1.1.0-beta.1' })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })
})
