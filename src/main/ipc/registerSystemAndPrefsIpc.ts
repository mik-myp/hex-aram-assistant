import { existsSync } from 'node:fs'
import { readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { app, clipboard, dialog, ipcMain, session, shell } from 'electron'
import {
  buildConfigBackupJson,
  DEFAULT_APP_SETTINGS,
  DEFAULT_USER_PREFERENCES,
  parseConfigBackupJson
} from '@shared/configSchema'
import type { AppSettings, HudCaptureMaskRect, UserPreferences, WindowBoundsRect } from '@shared/types'
import { triggerManualHudOcr } from '../game/visionLoop'
import { applyLeagueBorderlessMode, detectLeagueDisplayMode } from '../game/gameDisplayConfig'
import { checkWindowsElevationParity, relaunchAsWindowsAdmin } from '../game/windowTracker'
import { readLocalMatchHistory } from '../data/matchHistoryStore'
import { buildDiagnosticSummary, getLogDirPath, logDiag } from '../logger/diagLogger'
import { getOcrDiagnosticStatus } from '../ocr/augmentOcr'
import { getWinrtOcrBackend } from '../ocr/winrtOcrAdapter'
import { isExclusiveFullscreenSuspected } from '../ocr/win32ScreenCapture'
import {
  registerGlobalShortcuts,
  setShortcutRecordingPaused
} from '../shortcuts/shortcutManager'
import {
  broadcastCatalogUpdated,
  cnStatsCollector,
  computeCacheStats,
  runtime,
  savePrefsToDisk,
  saveSettingsToDisk,
  StartupTaskUpdateError,
  syncService,
  updateService
} from '../state/runtimeStore'
import { setHudInteractiveRects, setHudRendererHover } from '../window/hudInteraction'
import { openSafeExternalUrl, showMainWindow, toggleSpatialHud } from '../window/windowManager'

async function saveRestoredPrefs(next: Partial<UserPreferences>): Promise<{ prefs: UserPreferences; message?: string }> {
  try {
    return { prefs: await savePrefsToDisk(next) }
  } catch (error) {
    if (!(error instanceof StartupTaskUpdateError)) throw error
    const prefs = await savePrefsToDisk({ ...next, launchAtLogin: runtime.currentPrefs.launchAtLogin })
    return { prefs, message: '其余配置已生效，但开机自启项更新失败，请以管理员身份单独调整' }
  }
}

export function registerSystemAndPrefsIpc(): void {
  const shortcutCallbacks = {
    onToggleHud: () => {
      toggleSpatialHud(undefined, true)
    },
    onManualOcr: () => {
      triggerManualHudOcr().catch(() => logDiag('OCR', 'Manual recognition unavailable; see current mode status'))
    }
  }

  ipcMain.handle('settings:save', async (_, next: Partial<AppSettings>) =>
    saveSettingsToDisk(next, () => registerGlobalShortcuts(shortcutCallbacks))
  )

  ipcMain.handle('prefs:save', async (_, next: Partial<UserPreferences>) => savePrefsToDisk(next))

  ipcMain.handle('shortcuts:get-status', () => runtime.shortcutStatus)

  ipcMain.handle('shortcuts:set-recording', (event, paused: boolean, token?: string) => {
    setShortcutRecordingPaused(paused, shortcutCallbacks, event.sender,
      typeof token === 'string' ? token.slice(0, 128) : undefined)
  })

  ipcMain.handle('prefs:reset-defaults', async () => {
    setShortcutRecordingPaused(false, shortcutCallbacks, undefined, undefined, true)
    const restored = await saveRestoredPrefs({
      ...DEFAULT_USER_PREFERENCES,
      onboardingDismissed: true
    })
    const nextSettings = await saveSettingsToDisk(
      { ...DEFAULT_APP_SETTINGS },
      () => registerGlobalShortcuts(shortcutCallbacks)
    )
    return { settings: nextSettings, prefs: restored.prefs, shortcutStatus: runtime.shortcutStatus,
      message: restored.message ?? '已恢复全部默认设置' }
  })

  ipcMain.handle('prefs:export-config', async () => {
    const opts = {
      title: '导出 HexBuddy 偏好与设置备份',
      defaultPath: `hexbuddy-config-${new Date().toISOString().slice(0, 10)}.json`,
      filters: [{ name: 'JSON 配置文件', extensions: ['json'] }]
    }
    const owner = runtime.mainWindow && !runtime.mainWindow.isDestroyed() ? runtime.mainWindow : null
    const res = owner ? await dialog.showSaveDialog(owner, opts) : await dialog.showSaveDialog(opts)
    if (res.canceled || !res.filePath) return { ok: false, message: '已取消导出' }
    try {
      await writeFile(
        res.filePath,
        buildConfigBackupJson(runtime.currentPrefs, runtime.currentSettings),
        'utf-8'
      )
      return { ok: true, message: '已导出偏好与快捷键配置备份' }
    } catch (err) {
      return {
        ok: false,
        message: `导出失败：${err instanceof Error ? err.message : String(err)}`
      }
    }
  })

  ipcMain.handle('prefs:import-config', async () => {
    const opts = {
      title: '导入 HexBuddy 偏好与设置备份',
      properties: ['openFile' as const],
      filters: [{ name: 'JSON 配置文件', extensions: ['json'] }]
    }
    const owner = runtime.mainWindow && !runtime.mainWindow.isDestroyed() ? runtime.mainWindow : null
    const res = owner ? await dialog.showOpenDialog(owner, opts) : await dialog.showOpenDialog(opts)
    if (res.canceled || res.filePaths.length === 0) return { ok: false, message: '已取消导入' }
    try {
      const raw = await readFile(res.filePaths[0], 'utf-8')
      const parsed = parseConfigBackupJson(raw)
      setShortcutRecordingPaused(false, shortcutCallbacks, undefined, undefined, true)
      const restored = await saveRestoredPrefs(parsed.prefs)
      const nextSettings = await saveSettingsToDisk(parsed.settings, () =>
        registerGlobalShortcuts(shortcutCallbacks)
      )
      return {
        ok: true,
        message: restored.message ?? '配置导入成功并已立即生效',
        settings: nextSettings,
        prefs: restored.prefs,
        shortcutStatus: runtime.shortcutStatus
      }
    } catch (err) {
      return {
        ok: false,
        message: `导入失败：${err instanceof Error ? err.message : String(err)}`
      }
    }
  })

  ipcMain.handle('system:get-cache-stats', () => computeCacheStats())

  ipcMain.handle('system:clear-cache', async () => {
    if (runtime.currentPrefs.enableCnStatsContribution !== true) await cnStatsCollector.clear()
    await session.defaultSession.clearCache().catch(() => {})
    const meta = await syncService.clearCachedBundle()
    const logDir = getLogDirPath()
    if (existsSync(logDir)) {
      const names = await readdir(logDir).catch(() => [])
      for (const n of names) {
        if (n.endsWith('.log')) await rm(join(logDir, n), { force: true }).catch(() => {})
      }
    }
    const stats = await computeCacheStats()
    const b = syncService.getBundle()
    broadcastCatalogUpdated()
    return {
      ok: true,
      message: '已清理本地图片缓存、热更快照与历史日志（已回退至内置离线种子）',
      stats,
      meta,
      heroes: b.heroes,
      augments: b.augments,
      items: b.items
    }
  })

  ipcMain.handle('window:toggle-mini', (_, forceShow?: boolean) => toggleSpatialHud(forceShow, true))
  ipcMain.handle('window:show-main', () => showMainWindow())
  ipcMain.handle('window:minimize-main', () => {
    if (runtime.mainWindow && !runtime.mainWindow.isDestroyed()) runtime.mainWindow.minimize()
  })
  ipcMain.handle('window:toggle-maximize-main', () => {
    if (!runtime.mainWindow || runtime.mainWindow.isDestroyed()) return false
    if (runtime.mainWindow.isMaximized()) {
      runtime.mainWindow.unmaximize()
      return false
    }
    runtime.mainWindow.maximize()
    return true
  })
  ipcMain.handle('window:close-main', () => {
    if (runtime.mainWindow && !runtime.mainWindow.isDestroyed()) runtime.mainWindow.close()
  })
  ipcMain.handle('window:set-hud-interactive', (_, interactive: boolean) => {
    setHudRendererHover(Boolean(interactive))
  })
  ipcMain.on('window:set-hud-interactive-rects', (_, rects: WindowBoundsRect[]) => {
    setHudInteractiveRects(rects)
  })
  ipcMain.on('window:set-hud-capture-mask-rects', (_, payload: unknown) => {
    if (!Array.isArray(payload)) return
    const masks: HudCaptureMaskRect[] = []
    for (const value of payload.slice(0, 32)) {
      if (value === null || typeof value !== 'object') continue
      const rect = value as Partial<HudCaptureMaskRect>
      const { xRatio, yRatio, widthRatio, heightRatio } = rect
      if ([xRatio, yRatio, widthRatio, heightRatio].some((n) => typeof n !== 'number' || !Number.isFinite(n))) continue
      if (xRatio! < 0 || yRatio! < 0 || widthRatio! <= 0 || heightRatio! <= 0 ||
          xRatio! + widthRatio! > 1.01 || yRatio! + heightRatio! > 1.01) continue
      masks.push({ xRatio: xRatio!, yRatio: yRatio!, widthRatio: widthRatio!, heightRatio: heightRatio! })
    }
    runtime.hudCaptureMaskRects = masks
  })
  ipcMain.handle('window:open-external', (_, url: string) => {
    openSafeExternalUrl(url)
  })

  ipcMain.handle('updater:get-state', () => updateService.getState())
  ipcMain.handle('updater:check', () => updateService.checkForUpdates())
  ipcMain.handle('updater:download', () => updateService.downloadUpdate())
  ipcMain.handle('updater:install', () =>
    updateService.installDownloadedUpdate(() => {
      runtime.isQuitting = true
    })
  )

  ipcMain.handle('system:copy-text', (_, text: string) => {
    if (typeof text === 'string' && text) return clipboard.writeText(text)
  })

  ipcMain.handle('system:get-game-display-mode', () => detectLeagueDisplayMode())
  ipcMain.handle('system:apply-borderless', event => {
    if (!runtime.mainWindow || event.sender !== runtime.mainWindow.webContents) {
      return { ok: false, message: '请在主界面主动确认设置' }
    }
    const inMatch = () => runtime.latestLive?.inGame === true || runtime.gameState.connectionMode === 'live-in-game'
    return applyLeagueBorderlessMode(inMatch(), inMatch)
  })

  ipcMain.handle('system:get-diagnostics', async () => {
    const elev = checkWindowsElevationParity()
    const meta = syncService.getMeta()
    const historyCount = (await readLocalMatchHistory()).length
    const display = await detectLeagueDisplayMode()
    if (runtime.mainWindow && !runtime.mainWindow.isDestroyed()) {
      runtime.mainWindow.webContents.send('system:game-display-mode-updated', display)
    }
    const trackedStr = runtime.lastTrackedDipBounds
      ? `${runtime.gameState.targetWindowKind || 'game'} ${runtime.lastTrackedDipBounds.width}x${runtime.lastTrackedDipBounds.height} @(${runtime.lastTrackedDipBounds.x},${runtime.lastTrackedDipBounds.y})`
      : '未锁定游戏窗口'
    return buildDiagnosticSummary({
      isSelfElevated: elev.isSelfElevated,
      leagueElevatedMismatch: elev.leagueElevatedMismatch,
      exclusiveFullscreenSuspected: display.isExclusiveFullscreen || isExclusiveFullscreenSuspected(),
      localMatchesRecorded: historyCount,
      connectionMode: runtime.gameState.connectionMode,
      trackedWindowSummary: trackedStr,
      ocrEngineSummary: getOcrDiagnosticStatus(runtime.currentPrefs.ocrEngineMode),
      winrtOcrBackend: getWinrtOcrBackend(),
      datasetSummary: `${meta.patch} (${meta.modeLabel} · seq#${meta.seq} · ${meta.fromSource})`
    })
  })

  ipcMain.handle('system:open-log-dir', () => shell.openPath(getLogDirPath()))

  ipcMain.handle('system:relaunch-admin', () => {
    if (process.platform !== 'win32') return false
    const targetExe = process.env.PORTABLE_EXECUTABLE_FILE || process.execPath
    const args = process.env.PORTABLE_EXECUTABLE_FILE ? [] : process.argv.slice(1).filter(arg => arg !== '--hidden')
    app.releaseSingleInstanceLock()
    const launched = relaunchAsWindowsAdmin(targetExe, args)
    if (launched) {
      runtime.isQuitting = true
      app.quit()
    } else {
      app.requestSingleInstanceLock()
    }
    return launched
  })
}
