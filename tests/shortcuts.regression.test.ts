import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_APP_SETTINGS, sanitizeAppSettings } from '../src/shared/configSchema'
import {
  canonicalShortcut,
  keyboardEventToAccelerator,
  matchesShortcut
} from '../src/shared/shortcutKeys'

const mocks = vi.hoisted(() => ({
  register: vi.fn((_accelerator: string, _handler: () => void) => true),
  unregisterAll: vi.fn(),
  logDiag: vi.fn(),
  runtime: {} as typeof import('../src/main/state/runtimeStore').runtime
}))
vi.mock('electron', () => ({
  globalShortcut: { register: mocks.register, unregisterAll: mocks.unregisterAll }
}))
vi.mock('../src/main/state/runtimeStore', () => ({ runtime: mocks.runtime }))
vi.mock('../src/main/logger/diagLogger', () => ({ logDiag: mocks.logDiag }))
vi.mock('../src/main/game/win32Native', () => ({ getWin32: () => ({ GetAsyncKeyState: () => 0 }) }))
vi.mock('../src/main/game/windowTracker', () => ({
  getActiveLeagueWindow: () => ({ isForeground: true })
}))
import {
  registerGlobalShortcuts,
  setShortcutRecordingPaused
} from '../src/main/shortcuts/shortcutManager'
const handlers = { onToggleHud: vi.fn(), onManualOcr: vi.fn() }
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-21T00:00:00.000Z'))
  vi.clearAllMocks()
  mocks.register.mockReturnValue(true)
  Object.assign(mocks.runtime, {
    currentSettings: { ...DEFAULT_APP_SETTINGS },
    shortcutRecordingPaused: false
  })
})
afterEach(() => {
  setShortcutRecordingPaused(true, handlers, undefined, undefined, true)
  vi.clearAllTimers()
  vi.useRealTimers()
})

describe('shortcut controls and lifecycle', () => {
  it('coalesces duplicate global callbacks per slot and records the trigger result', () => {
    registerGlobalShortcuts(handlers)
    const callback = mocks.register.mock.calls[0][1] as () => void
    callback()
    callback()
    expect(handlers.onToggleHud).toHaveBeenCalledOnce()
    expect(mocks.logDiag).toHaveBeenCalledWith(
      'SHORTCUT',
      expect.stringContaining('source=globalShortcut')
    )
    vi.advanceTimersByTime(350)
    callback()
    expect(handlers.onToggleHud).toHaveBeenCalledTimes(2)
  })
  it('persists an empty binding for every shortcut across sanitization and reload', () => {
    const disabled = { shortcutOverlay: '', shortcutOcr: '', shortcutCommand: '' }
    expect(sanitizeAppSettings(JSON.parse(JSON.stringify(disabled)))).toEqual(disabled)
    mocks.runtime.currentSettings = disabled
    registerGlobalShortcuts(handlers)
    expect(mocks.register).not.toHaveBeenCalled()
  })
  it('replaces and resets bindings without retaining the old global registration', () => {
    mocks.runtime.currentSettings.shortcutOverlay = 'Control+Shift+H'
    registerGlobalShortcuts(handlers)
    expect(mocks.register).toHaveBeenCalledWith('Control+Shift+H', expect.any(Function))
    mocks.register.mock.calls[0][1]()
    expect(handlers.onToggleHud).toHaveBeenCalledOnce()
    mocks.runtime.currentSettings = { ...DEFAULT_APP_SETTINGS }
    const status = registerGlobalShortcuts(handlers)
    expect(mocks.unregisterAll).toHaveBeenCalledTimes(2)
    expect(status.overlay).toMatchObject({ accelerator: 'Alt+H', registered: true })
  })
  it('detects aliases and reordered modifier duplicates', () => {
    mocks.runtime.currentSettings = {
      shortcutOverlay: 'Control+Alt+H',
      shortcutOcr: 'alt+ctrl+h',
      shortcutCommand: ''
    }
    const status = registerGlobalShortcuts(handlers)
    expect(status.ocr.registered).toBe(false)
    expect(mocks.register).toHaveBeenCalledTimes(1)
    expect(canonicalShortcut('CmdOrCtrl+K', true)).toBe(canonicalShortcut('Command+K', true))
  })
  it('reports OS refusal and also protects the local command shortcut from global duplicates', () => {
    mocks.register.mockReturnValue(false)
    expect(registerGlobalShortcuts(handlers).overlay.registered).toBe(false)
    mocks.runtime.currentSettings.shortcutCommand = 'Alt+H'
    expect(registerGlobalShortcuts(handlers).command.registered).toBe(false)
  })
  it('BUG-009 restores global shortcuts if the recording renderer is destroyed', () => {
    const owner = new EventEmitter()
    setShortcutRecordingPaused(true, handlers, owner)
    expect(mocks.runtime.shortcutRecordingPaused).toBe(true)
    owner.emit('destroyed')
    expect(mocks.runtime.shortcutRecordingPaused).toBe(false)
    expect(mocks.register).toHaveBeenCalledWith('Alt+H', expect.any(Function))
    mocks.register.mock.calls[0][1]()
    expect(handlers.onToggleHud).toHaveBeenCalledOnce()
    expect(owner.listenerCount('render-process-gone')).toBe(0)
  })
  it('releases renderer listeners after recording cancellation', () => {
    const owner = new EventEmitter()
    setShortcutRecordingPaused(true, handlers, owner)
    setShortcutRecordingPaused(false, handlers)
    expect(owner.listenerCount('destroyed')).toBe(0)
  })
  it('does not let delayed cancellation of an old row stop a newer recording', () => {
    const owner = new EventEmitter()
    setShortcutRecordingPaused(true, handlers, owner, 'first')
    setShortcutRecordingPaused(true, handlers, owner, 'second')
    setShortcutRecordingPaused(false, handlers, owner, 'first')
    expect(mocks.runtime.shortcutRecordingPaused).toBe(true)
    setShortcutRecordingPaused(false, handlers, owner, 'second')
    expect(mocks.runtime.shortcutRecordingPaused).toBe(false)
  })
  it('uses physical letters and digits under Alt/Shift and rejects non-ASCII layout glyphs', () => {
    const event = {
      key: '˙',
      code: 'KeyH',
      ctrlKey: false,
      metaKey: false,
      altKey: true,
      shiftKey: false
    }
    expect(keyboardEventToAccelerator(event)).toBe('Alt+H')
    expect(keyboardEventToAccelerator({ ...event, key: '¡', code: 'Digit1' })).toBe('Alt+1')
    expect(
      keyboardEventToAccelerator({
        ...event,
        key: '!',
        code: 'Digit1',
        altKey: false,
        shiftKey: true
      })
    ).toBe('Shift+1')
    expect(keyboardEventToAccelerator({ ...event, key: '…', code: 'Semicolon' })).toBeNull()
    expect(keyboardEventToAccelerator({ ...event, key: '+', code: 'Equal', shiftKey: true })).toBe(
      'Alt+Shift+Plus'
    )
    expect(keyboardEventToAccelerator({ ...event, repeat: true })).toBeNull()
    expect(
      matchesShortcut({ ...event, key: 'k', code: 'KeyK', altKey: false, ctrlKey: true }, '', false)
    ).toBe(false)
  })
})
