import { beforeEach, describe, expect, it, vi } from 'vitest'
import { join } from 'node:path'
import { DEFAULT_APP_SETTINGS, DEFAULT_USER_PREFERENCES } from '../src/shared/configSchema'

const mocks = vi.hoisted(() => ({
  write: vi.fn(),
  rename: vi.fn(),
  mkdir: vi.fn(),
  exists: vi.fn(),
  read: vi.fn(),
  log: vi.fn(),
  startupTask: vi.fn(),
  channel: vi.fn()
}))
const hudSync = vi.hoisted(() => ({ sync: vi.fn() }))
vi.mock('electron', () => ({
  app: { getPath: () => '/tmp/hexbuddy-config-test', isPackaged: false }
}))
vi.mock('node:fs', async (original) => ({
  ...(await original<typeof import('node:fs')>()),
  existsSync: mocks.exists
}))
vi.mock('node:fs/promises', async (original) => ({
  ...(await original<typeof import('node:fs/promises')>()),
  writeFile: mocks.write,
  rename: mocks.rename,
  mkdir: mocks.mkdir,
  readFile: mocks.read
}))
vi.mock('../src/main/data/syncService', () => ({ DataSyncService: class {} }))
vi.mock('../src/main/updater/updateService', () => ({
  AppUpdateService: class {
    setChannel = mocks.channel
  }
}))
vi.mock('../src/main/logger/diagLogger', () => ({ logDiag: mocks.log, getLogDirPath: vi.fn() }))
vi.mock('../src/main/system/windowsStartupTask', () => ({
  updateWindowsStartupTask: mocks.startupTask
}))
vi.mock('../src/main/window/hudBoundsSync', () => ({ syncHudBoundsToLeagueWindow: hudSync.sync }))
import {
  broadcastGameState,
  loadSettingsAndPrefs,
  registerHudBoundsSyncTrigger,
  runtime,
  savePrefsToDisk,
  saveSettingsToDisk
} from '../src/main/state/runtimeStore'
import { perfTelemetry } from '../src/main/logger/perfTelemetry'

const prefsPath = join('/tmp/hexbuddy-config-test', 'hexbuddy-prefs-v3.json')
function diskPrefs(raw: unknown): void {
  mocks.exists.mockImplementation((path) => path === prefsPath)
  mocks.read.mockResolvedValue(JSON.stringify(raw))
}

beforeEach(() => {
  vi.clearAllMocks()
  registerHudBoundsSyncTrigger(hudSync.sync)
  mocks.write.mockResolvedValue(undefined)
  mocks.rename.mockResolvedValue(undefined)
  mocks.exists.mockReturnValue(false)
  mocks.startupTask.mockResolvedValue(true)
  mocks.channel.mockResolvedValue({})
  runtime.currentSettings = { ...DEFAULT_APP_SETTINGS }
  runtime.currentPrefs = { ...DEFAULT_USER_PREFERENCES }
  runtime.gameState = { ...runtime.gameState, connectionMode: 'disconnected' }
  runtime.pendingUpdateRecheck = false
  hudSync.sync.mockClear()
})

describe('configuration persistence', () => {
  it.each(['disconnected', 'lcu-champ-select', 'live-in-game'] as const)(
    'queues channel checks only while %s is active',
    async (connectionMode) => {
      runtime.gameState = { ...runtime.gameState, connectionMode }
      await savePrefsToDisk({ updateChannel: 'prerelease' })
      const deferred = connectionMode !== 'disconnected'
      expect(runtime.pendingUpdateRecheck).toBe(deferred)
      expect(mocks.channel).toHaveBeenCalledWith('prerelease', !deferred)
      expect(runtime.currentPrefs.updateChannel).toBe('prerelease')
    }
  )

  it('BUG-011 does not activate settings when saving fails', async () => {
    mocks.write.mockRejectedValueOnce(new Error('disk full'))
    const previous = runtime.currentSettings
    const register = vi.fn()
    await expect(
      saveSettingsToDisk({ ...previous, shortcutOverlay: '' }, register)
    ).rejects.toThrow('disk full')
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
  it('atomically writes an older schema back to the existing preferences path as v9', async () => {
    diskPrefs({ schemaVersion: 3, enableCnStatsContribution: false, hudScale: 1.2 })
    await loadSettingsAndPrefs()
    expect(runtime.currentPrefs).toMatchObject({
      schemaVersion: 9,
      enableCnStatsContribution: true,
      enableAutomaticDiagnostics: true,
      hudScale: 1.2,
      updateChannel: 'stable'
    })
    expect(mocks.write).toHaveBeenCalledWith(
      `${prefsPath}.tmp`,
      JSON.stringify(runtime.currentPrefs, null, 2),
      'utf-8'
    )
    expect(mocks.rename).toHaveBeenCalledWith(`${prefsPath}.tmp`, prefsPath)
    expect(mocks.write.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.rename.mock.invocationCallOrder[0]
    )
  })
  it('persists a manual opt-out after migration and respects it on subsequent startup', async () => {
    diskPrefs({ schemaVersion: 3, enableCnStatsContribution: false })
    await loadSettingsAndPrefs()
    await savePrefsToDisk({ enableCnStatsContribution: false })
    const stored: unknown = JSON.parse(mocks.write.mock.calls.at(-1)![1])
    expect(stored).toMatchObject({ schemaVersion: 9, enableCnStatsContribution: false })
    diskPrefs(stored)
    mocks.write.mockClear()
    mocks.rename.mockClear()
    await loadSettingsAndPrefs()
    expect(runtime.currentPrefs.enableCnStatsContribution).toBe(false)
    expect(mocks.write).not.toHaveBeenCalled()
    expect(mocks.rename).not.toHaveBeenCalled()
  })
  it.each(['write', 'rename'] as const)(
    'keeps migrated preferences active and logs a bounded failure on %s errors',
    (stage) => {
      diskPrefs({ schemaVersion: 3, enableCnStatsContribution: false, hudScale: 1.2 })
      mocks[stage].mockRejectedValueOnce(new Error('PRIVATE filesystem details'))
      return expect(loadSettingsAndPrefs())
        .resolves.toBeUndefined()
        .then(() => {
          expect(runtime.currentPrefs).toMatchObject({
            schemaVersion: 9,
            enableCnStatsContribution: true,
            hudScale: 1.2
          })
          expect(mocks.log).toHaveBeenCalledWith(
            'PREFS',
            expect.stringContaining('sanitized v9 preferences remain active')
          )
          expect(JSON.stringify(mocks.log.mock.calls)).not.toContain('PRIVATE')
        })
    }
  )
  it('migrates v5 combat defaults and discards the retired capture privacy setting', async () => {
    diskPrefs({ schemaVersion: 5, excludeHudFromCapture: true })
    await loadSettingsAndPrefs()
    expect(runtime.currentPrefs).toMatchObject({ schemaVersion: 9, autoHideDuringCombat: true })
    expect(runtime.currentPrefs).not.toHaveProperty('excludeHudFromCapture')
    await savePrefsToDisk({ autoHideDuringCombat: false })
    diskPrefs(JSON.parse(mocks.write.mock.calls.at(-1)![1]))
    mocks.write.mockClear()
    await loadSettingsAndPrefs()
    expect(runtime.currentPrefs).toMatchObject({ schemaVersion: 9, autoHideDuringCombat: false })
    expect(runtime.currentPrefs).not.toHaveProperty('excludeHudFromCapture')
    expect(mocks.write).not.toHaveBeenCalled()
    diskPrefs({ ...runtime.currentPrefs, excludeHudFromCapture: true })
    await loadSettingsAndPrefs()
    expect(mocks.write).toHaveBeenCalledOnce()
    expect(JSON.parse(mocks.write.mock.calls.at(-1)![1])).not.toHaveProperty(
      'excludeHudFromCapture'
    )
  })
  it('syncs the HUD once when either visibility preference changes', async () => {
    const saved = await savePrefsToDisk({ autoHideDuringCombat: false })
    expect(saved.autoHideDuringCombat).toBe(false)
    expect(hudSync.sync).toHaveBeenCalledOnce()
  })
  it('suppresses hidden HUD broadcasts and permits a forced state refresh after showing', () => {
    perfTelemetry.setActive(true)
    const send = vi.fn()
    const hud = {
      isDestroyed: () => false,
      isVisible: vi.fn(() => false),
      webContents: { isDestroyed: () => false, send }
    }
    runtime.mainWindow = null
    runtime.hudWindow = hud as unknown as typeof runtime.hudWindow
    runtime.gameState = { ...runtime.gameState, connectionMode: 'live-in-game' }
    broadcastGameState()
    expect(send).not.toHaveBeenCalled()
    expect(perfTelemetry.snapshot().hudBroadcastSuppressedCount).toBe(1)
    hud.isVisible.mockReturnValue(true)
    broadcastGameState({ forceHud: true })
    expect(send).toHaveBeenCalledOnce()
    expect(perfTelemetry.snapshot().hudBroadcastSentCount).toBe(1)
    broadcastGameState()
    expect(send).toHaveBeenCalledOnce()
    perfTelemetry.setActive(false)
  })
  it('uses v4 defaults for malformed JSON without attempting migration writes', async () => {
    diskPrefs({})
    mocks.read.mockResolvedValue('{broken')
    await loadSettingsAndPrefs()
    expect(runtime.currentPrefs).toEqual(DEFAULT_USER_PREFERENCES)
    expect(mocks.write).not.toHaveBeenCalled()
    expect(mocks.startupTask).not.toHaveBeenCalled()
  })
  it('only syncs the Windows startup task on boot when launchAtLogin is enabled', async () => {
    diskPrefs({ schemaVersion: 5, launchAtLogin: false })
    await loadSettingsAndPrefs()
    expect(mocks.startupTask).not.toHaveBeenCalled()

    diskPrefs({ schemaVersion: 5, launchAtLogin: true })
    await loadSettingsAndPrefs()
    expect(mocks.startupTask).toHaveBeenCalledWith(true)
  })
  it('rejects launchAtLogin changes without mutating prefs or disk when task update fails', async () => {
    mocks.startupTask.mockResolvedValueOnce(false)
    await expect(savePrefsToDisk({ launchAtLogin: true })).rejects.toThrow('计划任务')
    expect(runtime.currentPrefs.launchAtLogin).toBe(false)
    expect(mocks.write).not.toHaveBeenCalled()

    runtime.currentPrefs = { ...DEFAULT_USER_PREFERENCES, launchAtLogin: true }
    mocks.startupTask.mockResolvedValueOnce(false)
    await expect(savePrefsToDisk({ launchAtLogin: false })).rejects.toThrow('计划任务')
    expect(runtime.currentPrefs.launchAtLogin).toBe(true)
    expect(mocks.write).not.toHaveBeenCalled()
  })
  it('rolls back the Windows startup task if disk persistence fails after task creation', async () => {
    mocks.write.mockRejectedValueOnce(new Error('disk full'))
    await expect(savePrefsToDisk({ launchAtLogin: true })).rejects.toThrow('disk full')
    expect(mocks.startupTask.mock.calls).toEqual([[true], [false]])
    expect(runtime.currentPrefs.launchAtLogin).toBe(false)
  })
})
