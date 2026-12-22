import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const paths = vi.hoisted(() => ({ userData: '' }))
vi.mock('electron', () => ({ app: { getPath: () => paths.userData } }))
vi.mock('../src/main/data/syncService', () => ({ DataSyncService: class {} }))
vi.mock('../src/main/updater/updateService', () => ({
  AppUpdateService: class {
    setChannel = vi.fn()
  }
}))
vi.mock('../src/main/logger/diagLogger', () => ({ logDiag: vi.fn(), getLogDirPath: vi.fn() }))

import { loadSettingsAndPrefs, runtime } from '../src/main/state/runtimeStore'
import { DEFAULT_APP_SETTINGS, DEFAULT_USER_PREFERENCES } from '../src/shared/configSchema'

beforeEach(async () => {
  paths.userData = await mkdtemp(join(tmpdir(), 'hexbuddy-settings-migration-'))
  runtime.currentSettings = { ...DEFAULT_APP_SETTINGS }
  runtime.currentPrefs = { ...DEFAULT_USER_PREFERENCES }
})
afterEach(async () => {
  await rm(paths.userData, { recursive: true, force: true })
})

describe('settings file migration after model removal', () => {
  it('removes old credentials from disk on startup while keeping shortcuts and HUD preferences', async () => {
    const settingsPath = join(paths.userData, 'hexbuddy-settings.json')
    await writeFile(
      settingsPath,
      JSON.stringify({
        apiKey: 'obsolete-secret',
        providerName: 'legacy',
        enabled: true,
        baseUrl: 'https://example.invalid',
        model: 'legacy',
        toneStyle: 'witty',
        shortcutOverlay: 'Ctrl+Shift+H',
        shortcutOcr: 'Ctrl+Shift+S',
        shortcutCommand: 'CommandOrControl+K'
      })
    )
    await writeFile(
      join(paths.userData, 'hexbuddy-prefs-v3.json'),
      JSON.stringify({
        ...DEFAULT_USER_PREFERENCES,
        hudScale: 1.2,
        badgePosition: 'bottom'
      })
    )
    await loadSettingsAndPrefs()
    expect(runtime.currentSettings).toEqual({
      shortcutOverlay: 'Ctrl+Shift+H',
      shortcutOcr: 'Ctrl+Shift+S',
      shortcutCommand: 'CommandOrControl+K'
    })
    expect(JSON.parse(await readFile(settingsPath, 'utf8'))).toEqual(runtime.currentSettings)
    expect(runtime.currentPrefs.hudScale).toBe(1.2)
    expect(runtime.currentPrefs.badgePosition).toBe('bottom')
  })

  it('keeps default bindings on malformed legacy settings', async () => {
    await writeFile(join(paths.userData, 'hexbuddy-settings.json'), '{invalid')
    await loadSettingsAndPrefs()
    expect(runtime.currentSettings).toEqual(DEFAULT_APP_SETTINGS)
  })
})
