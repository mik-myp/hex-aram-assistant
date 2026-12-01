import { globalShortcut } from 'electron'
import { canonicalShortcut } from '@shared/shortcutKeys'
import type { ShortcutSlotStatus, ShortcutStatusMap } from '@shared/types'
import { runtime } from '../state/runtimeStore'

interface RecordingOwner {
  once(event: string, listener: () => void): unknown
  removeListener(event: string, listener: () => void): unknown
}
let clearRecordingOwner: (() => void) | null = null
let recordingToken: string | undefined

function registerSingleShortcutSlot(
  accel: string,
  usedSet: Set<string>,
  handler?: () => void
): ShortcutSlotStatus {
  const clean = (accel || '').trim()
  if (!clean) {
    return { accelerator: '', registered: true }
  }
  const norm = canonicalShortcut(clean, process.platform === 'darwin')
  if (usedSet.has(norm)) {
    return {
      accelerator: clean,
      registered: false,
      error: '与本软件内其他快捷键重复，请更换组合键'
    }
  }
  usedSet.add(norm)
  if (runtime.shortcutRecordingPaused || !handler) {
    return { accelerator: clean, registered: true }
  }
  try {
    const ok = globalShortcut.register(clean, handler)
    if (!ok) {
      return {
        accelerator: clean,
        registered: false,
        error: '系统未能注册该快捷键，可能已被占用或不受当前系统支持，请更换组合键'
      }
    }
    return { accelerator: clean, registered: true }
  } catch {
    return {
      accelerator: clean,
      registered: false,
      error: '快捷键格式不受系统支持，请点击录制按钮重新按下组合键'
    }
  }
}

export function registerGlobalShortcuts(handlers: {
  onToggleHud: () => void
  onManualOcr: () => void
}): ShortcutStatusMap {
  globalShortcut.unregisterAll()
  const used = new Set<string>()
  runtime.shortcutStatus = {
    overlay: registerSingleShortcutSlot(
      runtime.currentSettings.shortcutOverlay,
      used,
      handlers.onToggleHud
    ),
    ocr: registerSingleShortcutSlot(
      runtime.currentSettings.shortcutOcr,
      used,
      handlers.onManualOcr
    ),
    command: registerSingleShortcutSlot(
      runtime.currentSettings.shortcutCommand,
      used
    )
  }
  return runtime.shortcutStatus
}

export function setShortcutRecordingPaused(
  paused: boolean,
  handlers: {
    onToggleHud: () => void
    onManualOcr: () => void
  },
  owner?: RecordingOwner,
  token?: string,
  force = false
): void {
  if (!paused && !force && recordingToken && token !== recordingToken) return
  clearRecordingOwner?.()
  clearRecordingOwner = null
  runtime.shortcutRecordingPaused = Boolean(paused)
  recordingToken = paused ? token : undefined
  if (runtime.shortcutRecordingPaused) {
    globalShortcut.unregisterAll()
    if (owner) {
      const resume = (): void => setShortcutRecordingPaused(false, handlers, undefined, token, true)
      owner.once('destroyed', resume)
      owner.once('render-process-gone', resume)
      clearRecordingOwner = () => {
        owner.removeListener('destroyed', resume)
        owner.removeListener('render-process-gone', resume)
      }
    }
  } else {
    registerGlobalShortcuts(handlers)
  }
}
