import { existsSync } from 'node:fs'
import { readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { clipboard, dialog, ipcMain, session, shell } from 'electron'
import {
  buildConfigBackupJson,
  DEFAULT_APP_SETTINGS,
  DEFAULT_USER_PREFERENCES,
  parseConfigBackupJson
} from '@shared/configSchema'
import { isUsageTelemetryUiEvent } from '@shared/usageTelemetry'
import type {
  AppSettings,
  HudCaptureMaskRect,
  UserPreferences,
  WindowBoundsRect
} from '@shared/types'
import { triggerManualHudOcr } from '../game/visionLoop'
import {
  buildDiagnosticSummary,
  buildSanitizedDiagnosticBundle,
  getLogDirPath
} from '../logger/diagLogger'
import { collectDiagnosticExtra } from '../logger/runtimeDiagnosticContext'
import { registerGlobalShortcuts, setShortcutRecordingPaused } from '../shortcuts/shortcutManager'
import {
  broadcastCatalogUpdated,
  broadcastGameState,
  cnStatsCollector,
  computeCacheStats,
  diagnosticReports,
  registerDiagnosticsBundleBuilder,
  registerHudBoundsSyncTrigger,
  runtime,
  savePrefsToDisk,
  saveSettingsToDisk,
  StartupTaskUpdateError,
  syncService,
  updateService
} from '../state/runtimeStore'
import { recordUsageHud, recordUsageUiEvent } from '../telemetry/usageTelemetry'
import {
  setHudDragActive,
  setHudInteractiveRects,
  setHudRendererHover
} from '../window/hudInteraction'
import { handleCompactHudDrag, syncHudBoundsToLeagueWindow } from '../window/hudBoundsSync'
import { internalLiveState } from '../game/internalLiveState'
import { hudMasksToClient } from '../window/hudWindowGeometry'
import { openSafeExternalUrl, showMainWindow, toggleSpatialHud } from '../window/windowManager'

async function saveRestoredPrefs(
  next: Partial<UserPreferences>
): Promise<{ prefs: UserPreferences; message?: string }> {
  try {
    return { prefs: await savePrefsToDisk(next) }
  } catch (error) {
    if (!(error instanceof StartupTaskUpdateError)) throw error
    const prefs = await savePrefsToDisk({
      ...next,
      launchAtLogin: runtime.currentPrefs.launchAtLogin
    })
    return { prefs, message: '其余配置已生效，但开机自启项更新失败，请以管理员身份单独调整' }
  }
}

export function registerSystemAndPrefsIpc(): void {
  registerDiagnosticsBundleBuilder(() => buildSanitizedDiagnosticBundle(collectDiagnosticExtra()))
  registerHudBoundsSyncTrigger(() => syncHudBoundsToLeagueWindow())
  const shortcutCallbacks = {
    onToggleHud: () => toggleSpatialHud(undefined, true),
    onManualOcr: () => triggerManualHudOcr()
  }

  ipcMain.handle('settings:save', async (_, next: Partial<AppSettings>) =>
    saveSettingsToDisk(next, () => registerGlobalShortcuts(shortcutCallbacks))
  )

  ipcMain.handle('prefs:save', (_, next: Partial<UserPreferences>) => savePrefsToDisk(next))

  ipcMain.handle('shortcuts:get-status', () => runtime.shortcutStatus)

  ipcMain.handle('shortcuts:set-recording', (event, paused: boolean, token?: string) => {
    setShortcutRecordingPaused(
      paused,
      shortcutCallbacks,
      event.sender,
      typeof token === 'string' ? token.slice(0, 128) : undefined
    )
  })

  ipcMain.handle('prefs:reset-defaults', async () => {
    setShortcutRecordingPaused(false, shortcutCallbacks, undefined, undefined, true)
    const restored = await saveRestoredPrefs({
      ...DEFAULT_USER_PREFERENCES,
      onboardingDismissed: true
    })
    const nextSettings = await saveSettingsToDisk({ ...DEFAULT_APP_SETTINGS }, () =>
      registerGlobalShortcuts(shortcutCallbacks)
    )
    return {
      settings: nextSettings,
      prefs: restored.prefs,
      shortcutStatus: runtime.shortcutStatus,
      message: restored.message ?? '已恢复全部默认设置'
    }
  })

  ipcMain.handle('prefs:export-config', async () => {
    const opts = {
      title: '导出 HexBuddy 偏好与设置备份',
      defaultPath: `hexbuddy-config-${new Date().toISOString().slice(0, 10)}.json`,
      filters: [{ name: 'JSON 配置文件', extensions: ['json'] }]
    }
    const owner =
      runtime.mainWindow && !runtime.mainWindow.isDestroyed() ? runtime.mainWindow : null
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
    const owner =
      runtime.mainWindow && !runtime.mainWindow.isDestroyed() ? runtime.mainWindow : null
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
      items: b.items,
      itemRecipes: b.itemRecipes ?? {}
    }
  })

  ipcMain.handle('window:toggle-mini', (_, forceShow?: boolean) =>
    toggleSpatialHud(forceShow, true)
  )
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
  ipcMain.on('hud:set-drawer-open', (event, open: unknown) => {
    if (
      event.sender !== runtime.hudWindow?.webContents ||
      typeof open !== 'boolean' ||
      runtime.hudShoppingDrawerOpen === open
    )
      return
    runtime.hudShoppingDrawerOpen = open
    if (open && !runtime.simulatorActive) recordUsageHud('drawerOpenCount')
    if (open) runtime.gameState = { ...internalLiveState(), lastUpdatedAt: Date.now() }
    syncHudBoundsToLeagueWindow()
    broadcastGameState({ forceHud: open })
  })
  ipcMain.on('hud:set-drag-active', (event, active: unknown) => {
    if (event.sender !== runtime.hudWindow?.webContents || typeof active !== 'boolean') return
    setHudDragActive(active)
  })
  ipcMain.on('hud:drag-compact-bar', (event, payload: unknown) => {
    if (event.sender !== runtime.hudWindow?.webContents || !payload || typeof payload !== 'object')
      return
    const data = payload as Partial<{
      phase: 'start' | 'move' | 'end' | 'cancel'
      dx: number
      dy: number
    }>
    if (
      data.phase !== 'start' &&
      data.phase !== 'move' &&
      data.phase !== 'end' &&
      data.phase !== 'cancel'
    )
      return
    handleCompactHudDrag({
      phase: data.phase,
      dx: typeof data.dx === 'number' ? data.dx : 0,
      dy: typeof data.dy === 'number' ? data.dy : 0
    })
  })
  ipcMain.on('window:set-hud-interactive-rects', (_, rects: WindowBoundsRect[]) => {
    setHudInteractiveRects(rects)
  })
  ipcMain.on('window:set-hud-capture-mask-rects', (event, payload: unknown) => {
    if (event.sender !== runtime.hudWindow?.webContents) return
    if (!Array.isArray(payload)) return
    const masks: HudCaptureMaskRect[] = []
    for (const value of payload.slice(0, 32)) {
      if (value === null || typeof value !== 'object') continue
      const rect = value as Partial<HudCaptureMaskRect>
      const { xRatio, yRatio, widthRatio, heightRatio } = rect
      if (
        [xRatio, yRatio, widthRatio, heightRatio].some(
          (n) => typeof n !== 'number' || !Number.isFinite(n)
        )
      )
        continue
      if (
        xRatio! < 0 ||
        yRatio! < 0 ||
        widthRatio! <= 0 ||
        heightRatio! <= 0 ||
        xRatio! + widthRatio! > 1.01 ||
        yRatio! + heightRatio! > 1.01
      )
        continue
      masks.push({
        xRatio: xRatio!,
        yRatio: yRatio!,
        widthRatio: widthRatio!,
        heightRatio: heightRatio!
      })
    }
    runtime.hudLocalCaptureMaskRects = masks
    const client = runtime.lastTrackedDipBounds
    runtime.hudCaptureMaskRects =
      client && runtime.hudWindow
        ? hudMasksToClient(masks, runtime.hudWindow.getBounds(), client)
        : masks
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
      diagnosticReports.stop()
    })
  )

  ipcMain.on('telemetry:ui-event', (_, event: unknown) => {
    if (isUsageTelemetryUiEvent(event)) recordUsageUiEvent(event)
  })

  ipcMain.handle('system:copy-text', (_, text: string) => {
    if (typeof text === 'string' && text) return clipboard.writeText(text)
  })

  ipcMain.handle('system:get-diagnostics', () => buildDiagnosticSummary(collectDiagnosticExtra()))

  ipcMain.handle('system:export-diagnostics', async () => {
    try {
      const options = {
        title: '导出脱敏诊断包',
        defaultPath: `hexbuddy-diagnostics-${new Date().toISOString().slice(0, 10)}.json`,
        filters: [{ name: 'JSON 诊断文件', extensions: ['json'] }]
      }
      const owner =
        runtime.mainWindow && !runtime.mainWindow.isDestroyed() ? runtime.mainWindow : null
      const result = owner
        ? await dialog.showSaveDialog(owner, options)
        : await dialog.showSaveDialog(options)
      if (result.canceled || !result.filePath) return { ok: false, message: '已取消导出' }
      const bundle = await buildSanitizedDiagnosticBundle(collectDiagnosticExtra())
      await writeFile(result.filePath, JSON.stringify(bundle, null, 2), 'utf-8')
      return { ok: true, message: '已导出脱敏诊断包，可手动附至问题反馈' }
    } catch {
      return { ok: false, message: '导出诊断包失败，请检查保存位置后重试' }
    }
  })

  ipcMain.handle('system:open-log-dir', () => shell.openPath(getLogDirPath()))
}
