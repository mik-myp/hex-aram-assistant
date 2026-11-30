import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_APP_SETTINGS, DEFAULT_USER_PREFERENCES } from '../src/shared/configSchema'

const mocks = vi.hoisted(() => ({ write: vi.fn(), rename: vi.fn(), mkdir: vi.fn() }))
vi.mock('electron', () => ({ app: { getPath: () => '/tmp/hexbuddy-config-test', isPackaged: false } }))
vi.mock('node:fs/promises', async (original) => ({
  ...await original<typeof import('node:fs/promises')>(),
  writeFile: mocks.write, rename: mocks.rename, mkdir: mocks.mkdir
}))
vi.mock('../src/main/data/syncService', () => ({ DataSyncService: class {} }))
vi.mock('../src/main/updater/updateService', () => ({ AppUpdateService: class {} }))
vi.mock('../src/main/logger/diagLogger', () => ({ logDiag: vi.fn(), getLogDirPath: vi.fn() }))
import { runtime, savePrefsToDisk, saveSettingsToDisk } from '../src/main/state/runtimeStore'

beforeEach(() => {
  vi.clearAllMocks()
  mocks.write.mockResolvedValue(undefined)
  mocks.rename.mockResolvedValue(undefined)
  runtime.currentSettings = { ...DEFAULT_APP_SETTINGS }
  runtime.currentPrefs = { ...DEFAULT_USER_PREFERENCES }
})

describe('configuration persistence', () => {
  it('BUG-011 does not activate settings when saving fails', async () => {
    mocks.write.mockRejectedValueOnce(new Error('disk full'))
    const previous = runtime.currentSettings
    const register = vi.fn()
    await expect(saveSettingsToDisk({ ...previous, shortcutOverlay: '' }, register)).rejects.toThrow('disk full')
    expect(runtime.currentSettings).toBe(previous)
    expect(register).not.toHaveBeenCalled()
    await saveSettingsToDisk({ ...previous, shortcutOcr: '' })
    expect(runtime.currentSettings.shortcutOcr).toBe('')
  })
  it('BUG-011 does not activate preferences when saving fails', async () => {
    mocks.write.mockRejectedValueOnce(new Error('disk full'))
    const previous = runtime.currentPrefs
    await expect(savePrefsToDisk({ hudScale: 1.3 })).rejects.toThrow('disk full')
    expect(runtime.currentPrefs).toBe(previous)
  })
  it('serializes concurrent settings patches and atomically replaces the final file', async () => {
    await Promise.all([
      saveSettingsToDisk({ shortcutOverlay: '' }),
      saveSettingsToDisk({ shortcutOcr: 'Alt+X' })
    ])
    expect(runtime.currentSettings.shortcutOverlay).toBe('')
    expect(runtime.currentSettings.shortcutOcr).toBe('Alt+X')
    expect(mocks.rename).toHaveBeenCalledTimes(2)
    const final = JSON.parse(mocks.write.mock.calls.at(-1)![1])
    expect(final).toEqual(runtime.currentSettings)
  })
})
