import { canonicalShortcut } from '@shared/shortcutKeys'
import { getWin32 } from '../game/win32Native'
import { getActiveLeagueWindow } from '../game/windowTracker'
import { logDiag } from '../logger/diagLogger'
import { runtime } from '../state/runtimeStore'

export type ForegroundHotkeySlot = 'overlay' | 'ocr'

interface ForegroundHotkeyBinding {
  slot: ForegroundHotkeySlot
  accelerator: string
}

interface ParsedForegroundHotkey {
  keyCode: number
  alt: boolean
  control: boolean
  shift: boolean
  super: boolean
}

const MODIFIER_CODES = {
  alt: [0x12, 0xa4, 0xa5],
  control: [0x11, 0xa2, 0xa3],
  shift: [0x10, 0xa0, 0xa1],
  super: [0x5b, 0x5c]
}
const NAMED_KEY_CODES: Record<string, number> = {
  backspace: 0x08,
  tab: 0x09,
  enter: 0x0d,
  escape: 0x1b,
  space: 0x20,
  pageup: 0x21,
  pagedown: 0x22,
  end: 0x23,
  home: 0x24,
  left: 0x25,
  up: 0x26,
  right: 0x27,
  down: 0x28,
  insert: 0x2d,
  delete: 0x2e,
  num0: 0x60,
  num1: 0x61,
  num2: 0x62,
  num3: 0x63,
  num4: 0x64,
  num5: 0x65,
  num6: 0x66,
  num7: 0x67,
  num8: 0x68,
  num9: 0x69,
  nummult: 0x6a,
  numadd: 0x6b,
  numsub: 0x6d,
  numdec: 0x6e,
  numdiv: 0x6f,
  ';': 0xba,
  ':': 0xba,
  plus: 0xbb,
  '=': 0xbb,
  equal: 0xbb,
  ',': 0xbc,
  '<': 0xbc,
  '-': 0xbd,
  _: 0xbd,
  minus: 0xbd,
  '.': 0xbe,
  '>': 0xbe,
  '/': 0xbf,
  '?': 0xbf,
  '`': 0xc0,
  '~': 0xc0,
  backquote: 0xc0,
  '[': 0xdb,
  '{': 0xdb,
  '\\': 0xdc,
  '|': 0xdc,
  ']': 0xdd,
  '}': 0xdd,
  "'": 0xde,
  '"': 0xde
}

let timer: NodeJS.Timeout | null = null

export function parseForegroundHotkey(accelerator: string): ParsedForegroundHotkey | null {
  if (!accelerator.trim()) return null
  const tokens = canonicalShortcut(accelerator, false).split('+')
  const modifiers = Object.keys(MODIFIER_CODES)
  const keys = tokens.filter((token) => !modifiers.includes(token))
  if (keys.length !== 1 || new Set(tokens).size !== tokens.length) return null
  const key = keys[0]
  let keyCode: number | undefined
  if (/^[a-z0-9]$/.test(key)) keyCode = key.toUpperCase().charCodeAt(0)
  else if (/^f([1-9]|1\d|2[0-4])$/.test(key)) keyCode = 0x6f + Number(key.slice(1))
  else keyCode = NAMED_KEY_CODES[key]
  if (keyCode === undefined) return null
  return {
    keyCode,
    alt: tokens.includes('alt'),
    control: tokens.includes('control'),
    shift: tokens.includes('shift'),
    super: tokens.includes('super')
  }
}

function hotkeyIsDown(key: ParsedForegroundHotkey, isDown: (keyCode: number) => boolean): boolean {
  return (
    isDown(key.keyCode) &&
    key.alt === MODIFIER_CODES.alt.some(isDown) &&
    key.control === MODIFIER_CODES.control.some(isDown) &&
    key.shift === MODIFIER_CODES.shift.some(isDown) &&
    key.super === MODIFIER_CODES.super.some(isDown)
  )
}

export function isWin32ForegroundHotkeyDown(accelerator: string): boolean {
  if (process.platform !== 'win32' || !getActiveLeagueWindow()?.isForeground) return false
  const key = parseForegroundHotkey(accelerator)
  const api = getWin32()
  return Boolean(
    key && api && hotkeyIsDown(key, (code) => (api.GetAsyncKeyState(code) & 0x8000) !== 0)
  )
}

export function stopWin32ForegroundHotkeyFallback(): void {
  if (timer) clearInterval(timer)
  timer = null
}

/** Read-only polling of current key state, scoped to the foreground League window. */
export function startWin32ForegroundHotkeyFallback(
  bindings: ForegroundHotkeyBinding[],
  onTrigger: (slot: ForegroundHotkeySlot) => void,
  onRelease: (slot: ForegroundHotkeySlot) => void
): void {
  stopWin32ForegroundHotkeyFallback()
  if (process.platform !== 'win32' || runtime.shortcutRecordingPaused || runtime.isQuitting) return
  const parsed = bindings.flatMap((binding) => {
    const key = parseForegroundHotkey(binding.accelerator)
    if (!key) {
      logDiag('SHORTCUT', `fallback slot=${binding.slot} enabled=false reason=unsupported-binding`)
      return []
    }
    logDiag('SHORTCUT', `fallback slot=${binding.slot} enabled=true intervalMs=50`)
    return [{ slot: binding.slot, key, wasDown: false }]
  })
  if (!parsed.length) return
  let primed = false
  let nativeUnavailableLogged = false
  timer = setInterval(() => {
    if (runtime.shortcutRecordingPaused || runtime.isQuitting) {
      stopWin32ForegroundHotkeyFallback()
      return
    }
    const api = getWin32()
    if (!api) {
      if (!nativeUnavailableLogged) {
        logDiag('SHORTCUT', 'fallback enabled=false reason=win32-unavailable')
        nativeUnavailableLogged = true
      }
      primed = false
      return
    }
    const states = new Map<number, boolean>()
    const isDown = (keyCode: number): boolean => {
      if (!states.has(keyCode)) states.set(keyCode, (api.GetAsyncKeyState(keyCode) & 0x8000) !== 0)
      return states.get(keyCode) === true
    }
    let foreground: boolean | undefined
    for (const binding of parsed) {
      const down = hotkeyIsDown(binding.key, isDown)
      const rising = primed && down && !binding.wasDown
      binding.wasDown = down
      if (!down) onRelease(binding.slot)
      if (rising) {
        foreground ??= getActiveLeagueWindow()?.isForeground === true
        if (foreground) onTrigger(binding.slot)
      }
    }
    primed = true
  }, 50)
  timer.unref()
}
