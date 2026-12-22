export interface ShortcutKeyEvent {
  key: string
  code?: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
  shiftKey: boolean
  repeat?: boolean
  isComposing?: boolean
}

const IGNORED_SHORTCUT_KEYS = new Set([
  'Control',
  'Shift',
  'Alt',
  'AltGraph',
  'Meta',
  'OS',
  'CapsLock',
  'NumLock',
  'ScrollLock',
  'ContextMenu',
  'Dead',
  'Process',
  'Unidentified'
])

export function keyboardEventToAccelerator(event: ShortcutKeyEvent): string | null {
  if (event.repeat || event.isComposing || IGNORED_SHORTCUT_KEYS.has(event.key)) return null
  const modifiers: string[] = []
  if (event.ctrlKey) modifiers.push('Control')
  if (event.metaKey) modifiers.push('Super')
  if (event.altKey) modifiers.push('Alt')
  if (event.shiftKey) modifiers.push('Shift')
  let key = event.key
  if (/^Key[A-Z]$/.test(event.code || '')) key = event.code!.slice(3)
  else if (/^Digit[0-9]$/.test(event.code || '')) key = event.code!.slice(5)
  else if (key === ' ') key = 'Space'
  else if (key === '+') key = 'Plus'
  else if (key.startsWith('Arrow')) key = key.slice(5)
  else if (key.length === 1) {
    if (!/^[\x21-\x7E]$/.test(key)) return null
    key = key.toUpperCase()
  }
  if (modifiers.length === 0 && !/^F([1-9]|1\d|2[0-4])$/.test(key)) return null
  return [...modifiers, key].join('+')
}

/** Normalize aliases and modifier order, including platform-specific CmdOrCtrl. */
export function canonicalShortcut(value: string, isMac: boolean): string {
  const aliases: Record<string, string> = {
    ctrl: 'control',
    cmd: 'command',
    option: 'alt',
    cmdorctrl: isMac ? 'command' : 'control',
    commandorcontrol: isMac ? 'command' : 'control',
    esc: 'escape',
    return: 'enter',
    super: isMac ? 'command' : 'super'
  }
  return value
    .toLowerCase()
    .split('+')
    .map((s) => aliases[s.trim()] || s.trim())
    .sort()
    .join('+')
}

export function matchesShortcut(event: ShortcutKeyEvent, value: string, isMac: boolean): boolean {
  const actual = keyboardEventToAccelerator(event)
  return Boolean(
    value && actual && canonicalShortcut(actual, isMac) === canonicalShortcut(value, isMac)
  )
}
