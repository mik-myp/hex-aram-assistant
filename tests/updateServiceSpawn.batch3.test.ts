import { EventEmitter } from 'node:events'
import { win32 } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  spawn: vi.fn(),
  quit: vi.fn(),
  write: vi.fn(),
  valid: vi.fn(),
  reveal: vi.fn()
}))
vi.mock('node:child_process', () => ({ spawn: mocks.spawn }))
vi.mock('node:fs', () => ({ existsSync: () => true }))
vi.mock('node:fs/promises', () => ({
  mkdir: vi.fn(),
  open: vi.fn(),
  readdir: vi.fn(async () => []),
  rename: vi.fn(),
  rm: vi.fn(),
  writeFile: mocks.write
}))
vi.mock('electron', () => ({
  app: { getVersion: () => '1.0.4', getPath: () => 'C:\\Temp', quit: mocks.quit },
  shell: { openExternal: vi.fn(), showItemInFolder: mocks.reveal }
}))
vi.mock('../src/main/updater/updateIntegrity', () => ({
  isValidUpdateAsset: mocks.valid,
  publishedSha256: vi.fn()
}))
import { AppUpdateService, SETUP_INSTALLER_ARGS } from '../src/main/updater/updateService'

let child: EventEmitter & { unref: ReturnType<typeof vi.fn>; kill: ReturnType<typeof vi.fn> }
let updater: AppUpdateService
const filePath = win32.join('C:\\', 'Temp', 'HexBuddy-Setup-1.0.5.exe')
const flush = async (): Promise<void> => {
  for (let i = 0; i < 6; i++) await Promise.resolve()
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.useFakeTimers()
  vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
  vi.stubEnv('PORTABLE_EXECUTABLE_FILE', '')
  mocks.valid.mockResolvedValue(true)
  mocks.write.mockResolvedValue(undefined)
  child = Object.assign(new EventEmitter(), { unref: vi.fn(), kill: vi.fn(() => true) })
  mocks.spawn.mockReturnValue(child)
  updater = new AppUpdateService()
  Object.assign(updater, {
    state: { ...updater.getState(), phase: 'downloaded', downloadedFilePath: filePath },
    selectedAsset: {
      name: 'HexBuddy-Setup-1.0.5.exe',
      size: 123,
      browser_download_url: 'https://example.invalid/update.exe'
    }
  })
})
afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('setup installer startup acknowledgement', () => {
  it('waits for spawn before unref, preparing quit, reporting success and quitting', async () => {
    const prepareQuit = vi.fn()
    let settled = false
    const result = updater.installDownloadedUpdate(prepareQuit).then((value) => {
      settled = true
      return value
    })
    await flush()
    expect(mocks.spawn).toHaveBeenCalledOnce()
    expect(mocks.spawn).toHaveBeenCalledWith(filePath, [...SETUP_INSTALLER_ARGS], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true
    })
    expect(settled).toBe(false)
    expect(child.unref).not.toHaveBeenCalled()
    expect(prepareQuit).not.toHaveBeenCalled()
    expect(mocks.quit).not.toHaveBeenCalled()
    child.emit('spawn')
    await expect(result).resolves.toEqual({ ok: true })
    expect(child.unref).toHaveBeenCalledOnce()
    expect(child.kill).not.toHaveBeenCalled()
    expect(prepareQuit).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(150)
    expect(prepareQuit).toHaveBeenCalledOnce()
    expect(child.unref.mock.invocationCallOrder[0]).toBeLessThan(
      prepareQuit.mock.invocationCallOrder[0]
    )
    expect(mocks.quit).toHaveBeenCalledOnce()
    expect(() => child.emit('error', new Error('late child error'))).not.toThrow()
  })

  it.each(['EACCES', 'ENOENT'])(
    'handles an asynchronous %s without quitting and permits a retry',
    async (code) => {
      const prepareQuit = vi.fn()
      const result = updater.installDownloadedUpdate(prepareQuit)
      await flush()
      expect(() => child.emit('error', Object.assign(new Error(code), { code }))).not.toThrow()
      await expect(result).resolves.toEqual({
        ok: false,
        message: '启动更新安装程序失败，请尝试前往发布页手动更新'
      })
      expect(updater['installing']).toBe(false)
      expect(child.unref).not.toHaveBeenCalled()
      expect(prepareQuit).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(10_000)
      expect(mocks.quit).not.toHaveBeenCalled()

      const retry = updater.installDownloadedUpdate(prepareQuit)
      await flush()
      expect(mocks.spawn).toHaveBeenCalledTimes(2)
      child.emit('spawn')
      await expect(retry).resolves.toEqual({ ok: true })
    }
  )

  it('bounds a missing startup event and consumes a late error without quitting', async () => {
    const prepareQuit = vi.fn()
    const result = updater.installDownloadedUpdate(prepareQuit)
    await flush()
    await vi.advanceTimersByTimeAsync(10_000)
    await expect(result).resolves.toMatchObject({ ok: false })
    expect(updater['installing']).toBe(false)
    expect(() => child.emit('error', new Error('late ENOENT'))).not.toThrow()
    child.emit('spawn')
    expect(prepareQuit).not.toHaveBeenCalled()
    expect(child.unref).not.toHaveBeenCalled()
    expect(child.kill).toHaveBeenCalledOnce()
    expect(mocks.quit).not.toHaveBeenCalled()
    child.emit('spawn')
  })

  it('rejects another installation while waiting for the startup event', async () => {
    const prepareQuit = vi.fn()
    const first = updater.installDownloadedUpdate(prepareQuit)
    await flush()
    await expect(updater.installDownloadedUpdate(prepareQuit)).resolves.toMatchObject({ ok: false })
    expect(mocks.spawn).toHaveBeenCalledOnce()
    expect(mocks.spawn).toHaveBeenCalledWith(filePath, [...SETUP_INSTALLER_ARGS], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true
    })
    child.emit('spawn')
    await first
  })

  it('cancels a stale installer transaction when the channel changes at startup', async () => {
    const prepareQuit = vi.fn()
    let switching!: Promise<unknown>
    child.once('spawn', () => {
      switching = updater.setChannel('prerelease', false)
    })
    const result = updater.installDownloadedUpdate(prepareQuit)
    await flush()
    child.emit('spawn')
    await expect(switching).resolves.toMatchObject({ phase: 'idle' })
    await expect(result).resolves.toEqual({ ok: false, message: '更新渠道已变更，请重新检查更新' })
    expect(child.unref).not.toHaveBeenCalled()
    expect(child.kill).toHaveBeenCalledOnce()
    expect(prepareQuit).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(150)
    expect(mocks.quit).not.toHaveBeenCalled()
  })

  it('does not spawn twice when concurrent invocations overlap integrity validation', async () => {
    const prepareQuit = vi.fn()
    const first = updater.installDownloadedUpdate(prepareQuit)
    const second = updater.installDownloadedUpdate(prepareQuit)
    await flush()
    expect(mocks.spawn).toHaveBeenCalledOnce()
    expect(mocks.spawn).toHaveBeenCalledWith(filePath, [...SETUP_INSTALLER_ARGS], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true
    })
    await expect(second).resolves.toMatchObject({ ok: false })
    child.emit('spawn')
    await expect(first).resolves.toEqual({ ok: true })
    await vi.advanceTimersByTimeAsync(150)
    expect(prepareQuit).toHaveBeenCalledOnce()
  })

  it('does not leave the application quitting when switching channels after installer startup', async () => {
    const prepareQuit = vi.fn()
    const result = updater.installDownloadedUpdate(prepareQuit)
    await flush()
    child.emit('spawn')
    await expect(result).resolves.toEqual({ ok: true })
    await updater.setChannel('prerelease', false)
    expect(child.kill).toHaveBeenCalledOnce()
    await vi.advanceTimersByTimeAsync(150)
    expect(prepareQuit).not.toHaveBeenCalled()
    expect(mocks.quit).not.toHaveBeenCalled()
    expect(updater['installing']).toBe(false)
  })
})

describe('portable manual replacement', () => {
  beforeEach(() => {
    vi.stubEnv('PORTABLE_EXECUTABLE_FILE', win32.join('D:\\', 'HexBuddy.exe'))
    updater = new AppUpdateService()
    Object.assign(updater, {
      state: { ...updater.getState(), phase: 'downloaded', downloadedFilePath: filePath },
      selectedAsset: {
        name: 'HexBuddy-Portable-1.0.5.exe',
        size: 123,
        browser_download_url: 'https://example.invalid/update.exe'
      }
    })
  })

  it('reveals the revalidated package without scripts, child processes, or quitting and permits repeated opens', async () => {
    const prepareQuit = vi.fn()
    await expect(updater.installDownloadedUpdate(prepareQuit)).resolves.toEqual({
      ok: true,
      message: '新版本便携包已校验就绪并打开所在目录，请关闭当前 HexBuddy 后直接替换旧版文件。'
    })
    expect(mocks.valid).toHaveBeenCalledWith(filePath, updater['selectedAsset'])
    expect(mocks.reveal).toHaveBeenCalledExactlyOnceWith(filePath)
    expect(mocks.spawn).not.toHaveBeenCalled()
    expect(mocks.write).not.toHaveBeenCalled()
    expect(prepareQuit).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(mocks.quit).not.toHaveBeenCalled()
    expect(updater['installing']).toBe(false)
    await expect(updater.installDownloadedUpdate(prepareQuit)).resolves.toMatchObject({ ok: true })
    expect(mocks.reveal).toHaveBeenCalledTimes(2)
  })

  it('rejects a changed package before revealing its directory', async () => {
    mocks.valid.mockResolvedValue(false)
    const prepareQuit = vi.fn()
    await expect(updater.installDownloadedUpdate(prepareQuit)).resolves.toMatchObject({
      ok: false,
      message: '更新包校验失败，请重新下载'
    })
    expect(updater.getState()).toMatchObject({ phase: 'error', downloadedFilePath: null })
    expect(mocks.reveal).not.toHaveBeenCalled()
    expect(mocks.spawn).not.toHaveBeenCalled()
    expect(mocks.write).not.toHaveBeenCalled()
    expect(prepareQuit).not.toHaveBeenCalled()
    expect(mocks.quit).not.toHaveBeenCalled()
    expect(updater['installing']).toBe(false)
  })

  it('holds the reentry lock while the second integrity check is pending', async () => {
    const prepareQuit = vi.fn()
    const first = updater.installDownloadedUpdate(prepareQuit)
    await expect(updater.installDownloadedUpdate(prepareQuit)).resolves.toMatchObject({ ok: false })
    await expect(first).resolves.toMatchObject({ ok: true })
    expect(mocks.reveal).toHaveBeenCalledOnce()
    expect(mocks.spawn).not.toHaveBeenCalled()
  })
})
