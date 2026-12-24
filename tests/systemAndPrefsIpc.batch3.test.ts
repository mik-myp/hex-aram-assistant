import { win32 } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  buildConfigBackupJson,
  DEFAULT_APP_SETTINGS,
  DEFAULT_USER_PREFERENCES
} from '../src/shared/configSchema'
import type { AppSettings, ShortcutStatusMap, UserPreferences } from '../src/shared/types'

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, (event?: unknown, value?: unknown) => unknown>(),
  write: vi.fn(),
  rename: vi.fn(),
  read: vi.fn(),
  startup: vi.fn(),
  register: vi.fn(),
  recording: vi.fn(),
  open: vi.fn(),
  toggle: vi.fn(),
  saveDialog: vi.fn(),
  bundle: vi.fn(),
  installUpdate: vi.fn()
}))
const hudSync = vi.hoisted(() => ({ sync: vi.fn() }))
vi.mock('node:fs', async (original) => ({
  ...(await original<typeof import('node:fs')>()),
  existsSync: () => false
}))
vi.mock('node:fs/promises', async (original) => ({
  ...(await original<typeof import('node:fs/promises')>()),
  mkdir: vi.fn(),
  writeFile: mocks.write,
  rename: mocks.rename,
  readFile: mocks.read
}))
vi.mock('electron', () => ({
  app: { getPath: () => 'C:\\HexBuddyTest' },
  clipboard: { writeText: vi.fn() },
  dialog: { showOpenDialog: mocks.open, showSaveDialog: mocks.saveDialog },
  ipcMain: {
    handle: (name: string, fn: (event?: unknown, value?: unknown) => unknown) =>
      mocks.handlers.set(name, fn),
    on: vi.fn()
  },
  session: { defaultSession: { clearCache: vi.fn() } },
  shell: { openPath: vi.fn() }
}))
vi.mock('../src/main/data/syncService', () => ({
  DataSyncService: class {
    cnPreferencesChanged = vi.fn()
    getMeta = () => ({ patch: '26.24', modeLabel: '海斗', seq: 1, fromSource: 'seed' })
  }
}))
vi.mock('../src/main/data/cnStatsCollector', () => ({
  CnStatsCollector: class {
    preferencesChanged = vi.fn()
    getSkillTimelineDiagnostic = () => '尚未尝试读取加点时间线'
  }
}))
vi.mock('../src/main/updater/updateService', () => ({
  AppUpdateService: class {
    setChannel = vi.fn()
    installDownloadedUpdate = mocks.installUpdate
  }
}))
vi.mock('../src/main/system/windowsStartupTask', () => ({
  updateWindowsStartupTask: mocks.startup
}))
vi.mock('../src/main/logger/diagLogger', () => ({
  logDiag: vi.fn(),
  getLogDirPath: vi.fn(),
  buildDiagnosticSummary: vi.fn(),
  buildSanitizedDiagnosticBundle: mocks.bundle
}))
vi.mock('../src/main/game/visionLoop', () => ({ triggerManualHudOcr: vi.fn() }))
vi.mock('../src/main/game/windowTracker', () => ({
  checkWindowsElevationParity: () => ({ isSelfElevated: false, leagueElevatedMismatch: false }),
  hasActiveGameWindow: vi.fn()
}))
vi.mock('../src/main/game/lcuWatcher', () => ({ lcuReadOnlyGet: vi.fn() }))
vi.mock('../src/main/ocr/augmentOcr', () => ({ getOcrDiagnosticStatus: vi.fn() }))
vi.mock('../src/main/ocr/winrtOcrAdapter', () => ({ getWinrtOcrBackend: vi.fn() }))
vi.mock('../src/main/ocr/win32ScreenCapture', () => ({ isExclusiveFullscreenSuspected: vi.fn() }))
vi.mock('../src/main/shortcuts/shortcutManager', () => ({
  registerGlobalShortcuts: mocks.register,
  setShortcutRecordingPaused: mocks.recording
}))
vi.mock('../src/main/window/hudInteraction', () => ({
  setHudInteractiveRects: vi.fn(),
  setHudRendererHover: vi.fn(),
  setHudDragActive: vi.fn(),
  isHudDragActive: () => false
}))
vi.mock('../src/main/window/hudBoundsSync', () => ({
  syncHudBoundsToLeagueWindow: hudSync.sync,
  handleCompactHudDrag: vi.fn()
}))
vi.mock('../src/main/window/windowManager', () => ({
  openSafeExternalUrl: vi.fn(),
  showMainWindow: vi.fn(),
  toggleSpatialHud: mocks.toggle
}))
import { diagnosticReports, runtime } from '../src/main/state/runtimeStore'
import { registerSystemAndPrefsIpc } from '../src/main/ipc/registerSystemAndPrefsIpc'

interface ConfigResult {
  ok?: boolean
  message?: string
  prefs: UserPreferences
  settings: AppSettings
  shortcutStatus: ShortcutStatusMap
}
const invoke = (name: string, value?: unknown): Promise<ConfigResult> =>
  Promise.resolve(mocks.handlers.get(name)!(undefined, value)) as Promise<ConfigResult>

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(process, 'platform', 'get').mockReturnValue('win32')
  vi.stubEnv('PORTABLE_EXECUTABLE_FILE', '')
  mocks.handlers.clear()
  hudSync.sync.mockClear()
  mocks.write.mockResolvedValue(undefined)
  mocks.saveDialog.mockResolvedValue({ canceled: true })
  mocks.bundle.mockResolvedValue({ schemaVersion: 1, recentLogs: ['safe'] })
  mocks.rename.mockResolvedValue(undefined)
  mocks.startup.mockResolvedValue(true)
  mocks.open.mockResolvedValue({ canceled: false, filePaths: [win32.join('C:\\', 'backup.json')] })
  runtime.currentPrefs = { ...DEFAULT_USER_PREFERENCES }
  runtime.currentSettings = { ...DEFAULT_APP_SETTINGS }
  runtime.mainWindow = null
  runtime.hudWindow = null
  runtime.isQuitting = false
  registerSystemAndPrefsIpc()
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllEnvs()
})

describe('reset/import preserve other configuration when only the startup task fails', () => {
  it('restores all other defaults and shortcuts while retaining enabled startup and reporting the partial result', async () => {
    runtime.currentPrefs = {
      ...DEFAULT_USER_PREFERENCES,
      launchAtLogin: true,
      hudScale: 1.4,
      favoriteHeroIds: ['14'],
      onboardingDismissed: false,
      enableCnStatsContribution: false
    }
    runtime.currentSettings = { ...DEFAULT_APP_SETTINGS, shortcutOverlay: 'Alt+H', shortcutOcr: '' }
    mocks.startup.mockResolvedValue(false)
    const result = await invoke('prefs:reset-defaults')
    expect(result.prefs).toEqual({
      ...DEFAULT_USER_PREFERENCES,
      launchAtLogin: true,
      onboardingDismissed: true
    })
    expect(result.settings).toEqual(DEFAULT_APP_SETTINGS)
    expect(result.message).toContain('其余配置已生效，但开机自启项更新失败')
    expect(result.message).toContain('管理员')
    expect(runtime.currentPrefs).toBe(result.prefs)
    expect(runtime.currentSettings).toBe(result.settings)
    expect(mocks.startup.mock.calls).toEqual([[false]])
    expect(mocks.register).toHaveBeenCalledOnce()
    expect(mocks.write).toHaveBeenCalledTimes(2)
  })

  it.each([false, true])(
    'imports every other preference and shortcut when previous startup=%s',
    async (launchAtLogin) => {
      runtime.currentPrefs = { ...DEFAULT_USER_PREFERENCES, launchAtLogin }
      const prefs = {
        ...DEFAULT_USER_PREFERENCES,
        launchAtLogin: !launchAtLogin,
        hudScale: 1.2,
        favoriteHeroIds: ['14'],
        enableCnStatsOverlay: false,
        enableCnStatsContribution: false
      }
      const settings = { ...DEFAULT_APP_SETTINGS, shortcutOverlay: 'Alt+H', shortcutOcr: '' }
      mocks.read.mockResolvedValue(buildConfigBackupJson(prefs, settings))
      mocks.startup.mockResolvedValue(false)
      const result = await invoke('prefs:import-config')
      expect(result.ok).toBe(true)
      expect(result.prefs).toEqual({
        ...prefs,
        launchAtLogin,
        enableAutomaticDiagnostics: false
      })
      expect(result.settings).toEqual(settings)
      expect(result.message).toContain('其余配置已生效，但开机自启项更新失败')
      expect(mocks.startup.mock.calls).toEqual([[!launchAtLogin]])
      expect(mocks.register).toHaveBeenCalledOnce()
      expect(mocks.write).toHaveBeenCalledTimes(2)
    }
  )

  it('returns the normal success message when importing startup succeeds', async () => {
    mocks.read.mockResolvedValue(
      buildConfigBackupJson(
        { ...DEFAULT_USER_PREFERENCES, launchAtLogin: true },
        DEFAULT_APP_SETTINGS
      )
    )
    const result = await invoke('prefs:import-config')
    expect(result).toMatchObject({
      ok: true,
      message: '配置导入成功并已立即生效',
      prefs: { launchAtLogin: true }
    })
  })

  it('does not retry a disk failure as a startup-only degradation', async () => {
    mocks.read.mockResolvedValue(
      buildConfigBackupJson(
        { ...DEFAULT_USER_PREFERENCES, launchAtLogin: true },
        DEFAULT_APP_SETTINGS
      )
    )
    mocks.write.mockRejectedValueOnce(new Error('disk full'))
    const result = await invoke('prefs:import-config')
    expect(result).toMatchObject({ ok: false, message: expect.stringContaining('disk full') })
    expect(mocks.write).toHaveBeenCalledOnce()
    expect(mocks.register).not.toHaveBeenCalled()
    expect(runtime.currentPrefs.launchAtLogin).toBe(false)
    expect(mocks.startup.mock.calls).toEqual([[true], [false]])
  })

  it('still rejects reset on a disk failure and retains the original preferences', async () => {
    runtime.currentPrefs = { ...DEFAULT_USER_PREFERENCES, hudScale: 1.4 }
    mocks.write.mockRejectedValueOnce(new Error('disk full'))
    await expect(invoke('prefs:reset-defaults')).rejects.toThrow('disk full')
    expect(runtime.currentPrefs.hudScale).toBe(1.4)
    expect(mocks.register).not.toHaveBeenCalled()
    expect(mocks.write).toHaveBeenCalledOnce()
  })

  it('rejects malformed backups without changing configuration', async () => {
    mocks.read.mockResolvedValue('{broken')
    expect(await invoke('prefs:import-config')).toMatchObject({ ok: false })
    expect(mocks.write).not.toHaveBeenCalled()
    expect(mocks.startup).not.toHaveBeenCalled()
  })
})

it('re-registers the manual HUD hotkey with the user-initiated flag', async () => {
  await invoke('settings:save', { shortcutOverlay: 'Alt+H' })
  mocks.register.mock.calls[0][0].onToggleHud()
  expect(mocks.toggle).toHaveBeenCalledWith(undefined, true)
})

it('syncs combat visibility preferences only once after the save completes', async () => {
  await invoke('prefs:save', { autoHideDuringCombat: false })
  expect(hudSync.sync).toHaveBeenCalledOnce()
})

it('exports only the sanitized bundle to the user-selected Windows path', async () => {
  const filePath = win32.join('C:\\', 'Reports', 'diagnostics.json')
  mocks.saveDialog.mockResolvedValue({ canceled: false, filePath })
  expect(await invoke('system:export-diagnostics')).toMatchObject({ ok: true })
  expect(mocks.write).toHaveBeenCalledWith(
    filePath,
    JSON.stringify({ schemaVersion: 1, recentLogs: ['safe'] }, null, 2),
    'utf-8'
  )
  expect(mocks.saveDialog).toHaveBeenCalledWith(
    expect.objectContaining({
      defaultPath: expect.stringMatching(/^hexbuddy-diagnostics-\d{4}-\d{2}-\d{2}\.json$/)
    })
  )
  expect(mocks.bundle).toHaveBeenCalledWith(
    expect.objectContaining({ prefs: runtime.currentPrefs })
  )
})

it('cancels diagnostics export without writing and reports failures without leaking paths', async () => {
  expect(await invoke('system:export-diagnostics')).toMatchObject({
    ok: false,
    message: '已取消导出'
  })
  expect(mocks.write).not.toHaveBeenCalled()
  mocks.saveDialog.mockResolvedValue({
    canceled: false,
    filePath: win32.join('C:\\', 'private.json')
  })
  mocks.write.mockRejectedValueOnce(new Error('C:\\Users\\Private\\private.json'))
  expect(await invoke('system:export-diagnostics')).toEqual({
    ok: false,
    message: '导出诊断包失败，请检查保存位置后重试'
  })
})

it('stops diagnosticReports immediately when preparing to quit for an installer update', async () => {
  const stopSpy = vi.spyOn(diagnosticReports, 'stop')
  mocks.installUpdate.mockImplementation(async (prepareQuit: () => void) => {
    prepareQuit()
    return { ok: true }
  })
  expect(await invoke('updater:install')).toEqual({ ok: true })
  expect(runtime.isQuitting).toBe(true)
  expect(stopSpy).toHaveBeenCalledOnce()
})
