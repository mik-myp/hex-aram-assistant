import { app, Menu, nativeImage, Notification, Tray } from 'electron'
import { notifyDiagnosticsReadinessChanged, runtime, updateService } from '../state/runtimeStore'

export interface SystemTrayActions {
  showMainWindow: () => void
  toggleHud: () => void
  manualOcr: () => void
}

let actions: SystemTrayActions | null = null
let elevationWarningActive = false

function refreshMenu(): void {
  if (!runtime.tray || !actions) return
  runtime.tray.setContextMenu(
    Menu.buildFromTemplate([
      ...(elevationWarningActive
        ? [{ label: '权限冲突：请以管理员身份重启 HexBuddy', enabled: false }]
        : []),
      { label: '打开海斗攻略图鉴与设置中心', click: actions.showMainWindow },
      { label: '显示/隐藏局内原位 HUD', click: actions.toggleHud },
      { label: '手动识别当前三选一', click: actions.manualOcr },
      {
        label: '检查软件版本更新...',
        click: () => {
          actions?.showMainWindow()
          updateService.checkForUpdates().catch(() => {})
        }
      },
      { type: 'separator' },
      {
        label: '彻底退出 HexBuddy',
        click: () => {
          runtime.isQuitting = true
          app.quit()
        }
      }
    ])
  )
}

export function createSystemTray(iconPath: string, nextActions: SystemTrayActions): void {
  try {
    actions = nextActions
    runtime.tray = new Tray(nativeImage.createFromPath(iconPath).resize({ width: 18, height: 18 }))
    elevationWarningActive = runtime.elevationMismatchActive
    runtime.tray.setToolTip(
      elevationWarningActive
        ? 'HexBuddy · 权限冲突：请以管理员身份重启 HexBuddy'
        : 'HexBuddy · 海克斯大乱斗原位 HUD 助手'
    )
    refreshMenu()
    runtime.tray.on('double-click', actions.showMainWindow)
  } catch (err) {
    console.warn('[Tray] Failed to create tray:', err)
  }
}

export function updateSystemElevationWarning(active: boolean, showMainWindow: () => void): void {
  runtime.elevationMismatchActive = active
  if (active === elevationWarningActive) return
  elevationWarningActive = active
  notifyDiagnosticsReadinessChanged()
  if (runtime.tray && !runtime.tray.isDestroyed()) {
    runtime.tray.setToolTip(
      active
        ? 'HexBuddy · 权限冲突：请以管理员身份重启 HexBuddy'
        : 'HexBuddy · 海克斯大乱斗原位 HUD 助手'
    )
    refreshMenu()
  }
  if (!active) {
    if (runtime.mainWindow && !runtime.mainWindow.isDestroyed())
      runtime.mainWindow.setTitle('HexBuddy')
    return
  }

  showMainWindow()
  runtime.mainWindow?.setTitle('HexBuddy · 权限冲突：请以管理员身份重启')
  if (Notification.isSupported()) {
    new Notification({
      title: 'HexBuddy 检测到权限冲突',
      body: '英雄联盟以管理员权限运行。请右键 HexBuddy，选择“以管理员身份运行”，否则游戏内 HUD 无法显示。'
    }).show()
  }
}
