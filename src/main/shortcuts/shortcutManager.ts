import { globalShortcut } from 'electron'
import { canonicalShortcut } from '@shared/shortcutKeys'
import type { ShortcutSlotStatus, ShortcutStatusMap } from '@shared/types'
import { logDiag } from '../logger/diagLogger'
import { runtime } from '../state/runtimeStore'
import {
  isWin32ForegroundHotkeyDown,
  startWin32ForegroundHotkeyFallback,
  stopWin32ForegroundHotkeyFallback,
  type ForegroundHotkeySlot
} from './win32ForegroundHotkeyFallback'

export interface ShortcutHandlers {
  onToggleHud: () => unknown
  onManualOcr: () => unknown
}

interface RecordingOwner {
  once(event: string, listener: () => void): unknown
  removeListener(event: string, listener: () => void): unknown
}

type ShortcutSource = 'globalShortcut' | 'win32-fallback'
const SHORTCUT_DEBOUNCE_MS = 350
const lastTriggeredAt = new Map<ForegroundHotkeySlot, number>()
const heldSlots = new Set<ForegroundHotkeySlot>()
let clearRecordingOwner: (() => void) | null = null
let recordingToken: string | undefined

function invokeShortcut(
  slot: ForegroundHotkeySlot,
  source: ShortcutSource,
  handler: () => unknown
): void {
  if (runtime.shortcutRecordingPaused || runtime.isQuitting) return
  const accelerator =
    slot === 'overlay'
      ? runtime.currentSettings.shortcutOverlay
      : runtime.currentSettings.shortcutOcr
  const down = source === 'win32-fallback' || isWin32ForegroundHotkeyDown(accelerator)
  if (down && heldSlots.has(slot)) return
  if (!down) heldSlots.delete(slot)
  const now = Date.now()
  const previous = lastTriggeredAt.get(slot)
  if (previous !== undefined && now >= previous && now - previous < SHORTCUT_DEBOUNCE_MS) return
  lastTriggeredAt.set(slot, now)
  if (down) heldSlots.add(slot)
  logDiag('SHORTCUT', `trigger slot=${slot} source=${source}`)
  try {
    const result = handler()
    void Promise.resolve(result).then(
      (value) => {
        const outcome = typeof value === 'boolean' ? String(value) : 'completed'
        logDiag('SHORTCUT', `result slot=${slot} source=${source} outcome=${outcome}`)
      },
      () => {
        logDiag(
          'SHORTCUT',
          `result slot=${slot} source=${source} outcome=failed reason=action-rejected`
        )
      }
    )
  } catch {
    logDiag('SHORTCUT', `result slot=${slot} source=${source} outcome=failed reason=action-threw`)
  }
}

function registerSingleShortcutSlot(
  slot: keyof ShortcutStatusMap,
  accel: string,
  usedSet: Set<string>,
  fallbackSlots: Set<ForegroundHotkeySlot>,
  handler?: () => unknown
): ShortcutSlotStatus {
  const clean = (accel || '').trim()
  if (!clean) {
    logDiag('SHORTCUT', `register slot=${slot} registered=true active=false reason=disabled`)
    return { accelerator: '', registered: true }
  }
  const norm = canonicalShortcut(clean, process.platform === 'darwin')
  if (usedSet.has(norm)) {
    logDiag('SHORTCUT', `register slot=${slot} registered=false reason=duplicate-binding`)
    return {
      accelerator: clean,
      registered: false,
      error: '与本软件内其他快捷键重复，请更换组合键'
    }
  }
  usedSet.add(norm)
  if (runtime.shortcutRecordingPaused || !handler) {
    const reason = runtime.shortcutRecordingPaused ? 'recording-paused' : 'local-shortcut'
    logDiag('SHORTCUT', `register slot=${slot} registered=true active=false reason=${reason}`)
    return { accelerator: clean, registered: true }
  }
  const globalSlot = slot as ForegroundHotkeySlot
  fallbackSlots.add(globalSlot)
  try {
    const ok = globalShortcut.register(clean, () =>
      invokeShortcut(globalSlot, 'globalShortcut', handler)
    )
    if (!ok) {
      logDiag('SHORTCUT', `register slot=${slot} registered=false reason=os-refused`)
      return {
        accelerator: clean,
        registered: false,
        error: '系统未能注册该快捷键，可能已被占用或不受当前系统支持，请更换组合键'
      }
    }
    logDiag('SHORTCUT', `register slot=${slot} registered=true active=true`)
    return { accelerator: clean, registered: true }
  } catch {
    logDiag('SHORTCUT', `register slot=${slot} registered=false reason=registration-threw`)
    return {
      accelerator: clean,
      registered: false,
      error: '快捷键格式不受系统支持，请点击录制按钮重新按下组合键'
    }
  }
}

export function registerGlobalShortcuts(handlers: ShortcutHandlers): ShortcutStatusMap {
  globalShortcut.unregisterAll()
  stopWin32ForegroundHotkeyFallback()
  heldSlots.clear()
  const used = new Set<string>()
  const fallbackSlots = new Set<ForegroundHotkeySlot>()
  runtime.shortcutStatus = {
    overlay: registerSingleShortcutSlot(
      'overlay',
      runtime.currentSettings.shortcutOverlay,
      used,
      fallbackSlots,
      handlers.onToggleHud
    ),
    ocr: registerSingleShortcutSlot(
      'ocr',
      runtime.currentSettings.shortcutOcr,
      used,
      fallbackSlots,
      handlers.onManualOcr
    ),
    command: registerSingleShortcutSlot(
      'command',
      runtime.currentSettings.shortcutCommand,
      used,
      fallbackSlots
    )
  }
  startWin32ForegroundHotkeyFallback(
    [...fallbackSlots].map((slot) => ({
      slot,
      accelerator: runtime.shortcutStatus[slot].accelerator
    })),
    (slot) =>
      invokeShortcut(
        slot,
        'win32-fallback',
        slot === 'overlay' ? handlers.onToggleHud : handlers.onManualOcr
      ),
    (slot) => {
      heldSlots.delete(slot)
    }
  )
  return runtime.shortcutStatus
}

export function stopGlobalShortcuts(): void {
  stopWin32ForegroundHotkeyFallback()
  globalShortcut.unregisterAll()
  lastTriggeredAt.clear()
  heldSlots.clear()
  clearRecordingOwner?.()
  clearRecordingOwner = null
  recordingToken = undefined
}

export function setShortcutRecordingPaused(
  paused: boolean,
  handlers: ShortcutHandlers,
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
    stopWin32ForegroundHotkeyFallback()
    lastTriggeredAt.clear()
    heldSlots.clear()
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
