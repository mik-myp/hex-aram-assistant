import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'node:events'
import { DEFAULT_APP_SETTINGS } from '../src/shared/configSchema'

const mocks = vi.hoisted(() => ({
  register: vi.fn((_accelerator: string, _handler: () => void) => true),
  unregisterAll: vi.fn(),
  logDiag: vi.fn(),
  down: new Set<number>(),
  lowBitOnly: false,
  foreground: true,
  getActiveLeagueWindow: vi.fn(() => ({ isForeground: mocks.foreground })),
  nativeAvailable: true,
  getAsyncKeyState: vi.fn((keyCode: number): number =>
    mocks.lowBitOnly ? 1 : mocks.down.has(keyCode) ? 0x8000 : 0
  ),
  runtime: {} as typeof import('../src/main/state/runtimeStore').runtime
}))
vi.mock('electron', () => ({
  globalShortcut: { register: mocks.register, unregisterAll: mocks.unregisterAll }
}))
vi.mock('../src/main/state/runtimeStore', () => ({ runtime: mocks.runtime }))
vi.mock('../src/main/logger/diagLogger', () => ({ logDiag: mocks.logDiag }))
vi.mock('../src/main/game/win32Native', () => ({
  getWin32: () => (mocks.nativeAvailable ? { GetAsyncKeyState: mocks.getAsyncKeyState } : null)
}))
vi.mock('../src/main/game/windowTracker', () => ({
  getActiveLeagueWindow: mocks.getActiveLeagueWindow
}))
import {
  registerGlobalShortcuts,
  setShortcutRecordingPaused,
  stopGlobalShortcuts
} from '../src/main/shortcuts/shortcutManager'
import {
  parseForegroundHotkey,
  startWin32ForegroundHotkeyFallback
} from '../src/main/shortcuts/win32ForegroundHotkeyFallback'

const handlers = { onToggleHud: vi.fn(() => true), onManualOcr: vi.fn(() => Promise.resolve()) }

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-21T00:00:00.000Z'))
  vi.clearAllMocks()
  mocks.register.mockReset().mockReturnValue(true)
  mocks.down.clear()
  mocks.lowBitOnly = false
  mocks.foreground = true
  mocks.nativeAvailable = true
  Object.assign(mocks.runtime, {
    currentSettings: { ...DEFAULT_APP_SETTINGS },
    shortcutRecordingPaused: false,
    isQuitting: false
  })
})
afterEach(() => {
  stopGlobalShortcuts()
  vi.clearAllTimers()
  vi.useRealTimers()
})

function primeFallback(): void {
  registerGlobalShortcuts(handlers)
  vi.advanceTimersByTime(50)
}

function press(...codes: number[]): void {
  mocks.down = new Set(codes)
  vi.advanceTimersByTime(50)
}

describe('read-only foreground hotkeys on Windows', () => {
  it('parses backquote, punctuation, numpad and F13-F24 custom hotkeys', () => {
    expect(parseForegroundHotkey('Alt+`')).toEqual({
      keyCode: 0xc0,
      alt: true,
      control: false,
      shift: false,
      super: false
    })
    expect(parseForegroundHotkey('Ctrl+-')).toEqual({
      keyCode: 0xbd,
      alt: false,
      control: true,
      shift: false,
      super: false
    })
    expect(parseForegroundHotkey('Alt+[')).toEqual({
      keyCode: 0xdb,
      alt: true,
      control: false,
      shift: false,
      super: false
    })
    expect(parseForegroundHotkey('Alt+num0')).toEqual({
      keyCode: 0x60,
      alt: true,
      control: false,
      shift: false,
      super: false
    })
    expect(parseForegroundHotkey('F13')).toEqual({
      keyCode: 0x7c,
      alt: false,
      control: false,
      shift: false,
      super: false
    })
  })

  it.each([true, false])(
    'samples idle key state without querying the foreground when foreground=%s',
    (foreground) => {
      mocks.foreground = foreground
      primeFallback()
      vi.advanceTimersByTime(1000)
      expect(mocks.getAsyncKeyState).toHaveBeenCalled()
      expect(mocks.getActiveLeagueWindow).not.toHaveBeenCalled()
      expect(handlers.onToggleHud).not.toHaveBeenCalled()
    }
  )

  it('queries the foreground once on a rising edge and skips it while held or released', () => {
    primeFallback()
    mocks.getActiveLeagueWindow.mockClear()
    press(0x12, 0x48)
    expect(mocks.getActiveLeagueWindow).toHaveBeenCalledOnce()
    expect(handlers.onToggleHud).toHaveBeenCalledOnce()
    mocks.getActiveLeagueWindow.mockClear()
    mocks.getAsyncKeyState.mockClear()
    vi.advanceTimersByTime(1000)
    expect(mocks.getAsyncKeyState).toHaveBeenCalled()
    expect(mocks.getActiveLeagueWindow).not.toHaveBeenCalled()
    press()
    vi.advanceTimersByTime(500)
    expect(mocks.getActiveLeagueWindow).not.toHaveBeenCalled()
    expect(handlers.onToggleHud).toHaveBeenCalledOnce()
  })

  it('continues background release tracking and queries the foreground only for a new press', () => {
    const onTrigger = vi.fn()
    const onRelease = vi.fn()
    startWin32ForegroundHotkeyFallback(
      [{ slot: 'overlay', accelerator: 'Alt+H' }],
      onTrigger,
      onRelease
    )
    vi.advanceTimersByTime(50)
    onRelease.mockClear()
    mocks.getActiveLeagueWindow.mockClear()
    mocks.foreground = false
    press(0x12, 0x48)
    expect(mocks.getActiveLeagueWindow).toHaveBeenCalledOnce()
    expect(onTrigger).not.toHaveBeenCalled()
    mocks.getActiveLeagueWindow.mockClear()
    mocks.foreground = true
    vi.advanceTimersByTime(500)
    expect(mocks.getActiveLeagueWindow).not.toHaveBeenCalled()
    expect(onTrigger).not.toHaveBeenCalled()
    mocks.foreground = false
    press()
    expect(onRelease).toHaveBeenCalledWith('overlay')
    expect(mocks.getActiveLeagueWindow).not.toHaveBeenCalled()
    mocks.foreground = true
    press(0x12, 0x48)
    expect(mocks.getActiveLeagueWindow).toHaveBeenCalledOnce()
    expect(onTrigger).toHaveBeenCalledExactlyOnceWith('overlay')
  })

  it('shares a single foreground query across simultaneous rising slots', () => {
    const onTrigger = vi.fn()
    startWin32ForegroundHotkeyFallback(
      [
        { slot: 'overlay', accelerator: 'Alt+H' },
        { slot: 'ocr', accelerator: 'Alt+G' }
      ],
      onTrigger,
      vi.fn()
    )
    vi.advanceTimersByTime(50)
    mocks.getActiveLeagueWindow.mockClear()
    press(0x12, 0x48, 0x47)
    expect(mocks.getActiveLeagueWindow).toHaveBeenCalledOnce()
    expect(onTrigger.mock.calls).toEqual([['overlay'], ['ocr']])
  })

  it.each([
    ['Alt+H', 0x48, { alt: true }],
    ['Ctrl+Shift+9', 0x39, { control: true, shift: true }],
    ['F1', 0x70, {}],
    ['Alt+F12', 0x7b, { alt: true }],
    ['CmdOrCtrl+K', 0x4b, { control: true }],
    ['Super+Space', 0x20, { super: true }]
  ])('parses %s with the Windows key map', (binding, keyCode, flags) => {
    expect(parseForegroundHotkey(binding)).toMatchObject({ keyCode, ...flags })
  })

  it.each(['', 'Alt', 'Alt+F25', 'Alt+猫', 'Alt+H+J', 'Control+Ctrl+H'])(
    'rejects unsupported or malformed %s',
    (binding) => {
      expect(parseForegroundHotkey(binding)).toBeNull()
    }
  )

  it.each([0x12, 0xa4, 0xa5])('detects Alt code %i only on a rising edge', (altCode) => {
    primeFallback()
    press(altCode, 0x48)
    expect(handlers.onToggleHud).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(1000)
    expect(handlers.onToggleHud).toHaveBeenCalledOnce()
    press()
    press(altCode, 0x48)
    expect(handlers.onToggleHud).toHaveBeenCalledTimes(2)
    expect(mocks.logDiag).toHaveBeenCalledWith(
      'SHORTCUT',
      expect.stringContaining('source=win32-fallback')
    )
  })

  it.each([
    [0x11, 0x10],
    [0xa2, 0xa0],
    [0xa3, 0xa1]
  ])('accepts Control/Shift codes %i/%i with a function key', (control, shift) => {
    mocks.runtime.currentSettings.shortcutOverlay = 'Ctrl+Shift+F12'
    primeFallback()
    press(control, shift, 0x7b)
    expect(handlers.onToggleHud).toHaveBeenCalledOnce()
  })

  it('ignores the unreliable least significant GetAsyncKeyState bit and extra modifiers', () => {
    primeFallback()
    mocks.lowBitOnly = true
    vi.advanceTimersByTime(100)
    expect(handlers.onToggleHud).not.toHaveBeenCalled()
    mocks.lowBitOnly = false
    press(0x12, 0x11, 0x48)
    expect(handlers.onToggleHud).not.toHaveBeenCalled()
    press()
    press(0x12, 0x48)
    expect(handlers.onToggleHud).toHaveBeenCalledOnce()
  })

  it('accepts signed int16 key states and preserves the same press when switching Alt sides', () => {
    mocks.getAsyncKeyState.mockImplementation((key) => (mocks.down.has(key) ? -32768 : 0))
    primeFallback()
    press(0xa4, 0x48)
    vi.advanceTimersByTime(700)
    press(0xa4, 0xa5, 0x48)
    press(0xa5, 0x48)
    mocks.register.mock.calls[0][1]()
    expect(handlers.onToggleHud).toHaveBeenCalledOnce()
  })

  it('primes held keys when starting or regaining the foreground without triggering them', () => {
    mocks.down = new Set([0x12, 0x48])
    primeFallback()
    expect(handlers.onToggleHud).not.toHaveBeenCalled()
    mocks.foreground = false
    press()
    press(0x12, 0x48)
    expect(handlers.onToggleHud).not.toHaveBeenCalled()
    mocks.foreground = true
    vi.advanceTimersByTime(50)
    expect(handlers.onToggleHud).not.toHaveBeenCalled()
    press()
    press(0x12, 0x48)
    expect(handlers.onToggleHud).toHaveBeenCalledOnce()
  })

  it.each(['global-first', 'fallback-first'])(
    'deduplicates both sources in %s order with independent slots',
    (order) => {
      primeFallback()
      const global = mocks.register.mock.calls.find((call) => call[0] === 'Alt+H')![1]
      if (order === 'global-first') global()
      press(0x12, 0x48)
      if (order === 'fallback-first') global()
      expect(handlers.onToggleHud).toHaveBeenCalledOnce()
      const ocrGlobal = mocks.register.mock.calls.find(
        (call) => call[0] === DEFAULT_APP_SETTINGS.shortcutOcr
      )![1]
      ocrGlobal()
      expect(handlers.onManualOcr).toHaveBeenCalledOnce()
      press()
      vi.advanceTimersByTime(350)
      press(0x12, 0x48)
      expect(handlers.onToggleHud).toHaveBeenCalledTimes(2)
    }
  )

  it.each(['global-first', 'fallback-first'])(
    'suppresses OS auto-repeat while a physical chord is held in %s order',
    (order) => {
      primeFallback()
      const global = mocks.register.mock.calls[0][1]
      mocks.down = new Set([0x12, 0x48])
      if (order === 'global-first') global()
      vi.advanceTimersByTime(50)
      if (order === 'fallback-first') global()
      vi.advanceTimersByTime(700)
      global()
      expect(handlers.onToggleHud).toHaveBeenCalledOnce()
      press()
      mocks.down = new Set([0xa5, 0x48])
      global()
      vi.advanceTimersByTime(50)
      expect(handlers.onToggleHud).toHaveBeenCalledTimes(2)
    }
  )

  it('keeps the fallback available when RegisterHotKey refuses the configured binding', () => {
    mocks.register.mockReturnValue(false)
    primeFallback()
    expect(mocks.runtime.shortcutStatus.overlay.registered).toBe(false)
    expect(mocks.logDiag).toHaveBeenCalledWith(
      'SHORTCUT',
      'register slot=overlay registered=false reason=os-refused'
    )
    press(0x12, 0x48)
    expect(handlers.onToggleHud).toHaveBeenCalledOnce()
  })

  it('logs invalid registration, disabled, duplicate and local shortcut outcomes without raw exception data', () => {
    mocks.register.mockImplementationOnce(() => {
      throw new Error('private exception data')
    })
    mocks.runtime.currentSettings.shortcutOcr = ''
    mocks.runtime.currentSettings.shortcutCommand = 'Alt+H'
    registerGlobalShortcuts(handlers)
    expect(mocks.logDiag).toHaveBeenCalledWith(
      'SHORTCUT',
      'register slot=overlay registered=false reason=registration-threw'
    )
    expect(mocks.logDiag).toHaveBeenCalledWith(
      'SHORTCUT',
      'register slot=ocr registered=true active=false reason=disabled'
    )
    expect(mocks.logDiag).toHaveBeenCalledWith(
      'SHORTCUT',
      'register slot=command registered=false reason=duplicate-binding'
    )
    expect(JSON.stringify(mocks.logDiag.mock.calls)).not.toContain('private exception data')
  })

  it('does not dispatch an internally duplicated fallback slot', () => {
    mocks.runtime.currentSettings.shortcutOcr = 'alt+h'
    primeFallback()
    press(0x12, 0x48)
    expect(handlers.onToggleHud).toHaveBeenCalledOnce()
    expect(handlers.onManualOcr).not.toHaveBeenCalled()
  })

  it('uses updated bindings after settings are saved and removes disabled bindings', () => {
    primeFallback()
    mocks.runtime.currentSettings.shortcutOverlay = 'Control+9'
    registerGlobalShortcuts(handlers)
    vi.advanceTimersByTime(50)
    press(0x12, 0x48)
    expect(handlers.onToggleHud).not.toHaveBeenCalled()
    press()
    press(0x11, 0x39)
    expect(handlers.onToggleHud).toHaveBeenCalledOnce()
    mocks.runtime.currentSettings.shortcutOverlay = ''
    mocks.runtime.currentSettings.shortcutOcr = ''
    registerGlobalShortcuts(handlers)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('clears the timer during recording and on shutdown, restoring it when recording ends', () => {
    primeFallback()
    expect(vi.getTimerCount()).toBe(1)
    setShortcutRecordingPaused(true, handlers)
    expect(vi.getTimerCount()).toBe(0)
    press(0x12, 0x48)
    expect(handlers.onToggleHud).not.toHaveBeenCalled()
    setShortcutRecordingPaused(false, handlers)
    expect(vi.getTimerCount()).toBe(1)
    press()
    press(0x12, 0x48)
    expect(handlers.onToggleHud).toHaveBeenCalledOnce()
    mocks.runtime.isQuitting = true
    stopGlobalShortcuts()
    expect(vi.getTimerCount()).toBe(0)
    vi.advanceTimersByTime(1000)
    expect(handlers.onToggleHud).toHaveBeenCalledOnce()
  })

  it('handles absent native bindings and the asynchronous recording guard without polling after pause', () => {
    mocks.nativeAvailable = false
    primeFallback()
    press(0x12, 0x48)
    expect(handlers.onToggleHud).not.toHaveBeenCalled()
    expect(
      mocks.logDiag.mock.calls.filter((call) => call[1].includes('win32-unavailable'))
    ).toHaveLength(1)
    mocks.runtime.shortcutRecordingPaused = true
    vi.advanceTimersByTime(50)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('removes recording owner listeners on exit and blocks retained callbacks after shutdown', () => {
    primeFallback()
    const global = mocks.register.mock.calls[0][1]
    const owner = new EventEmitter()
    setShortcutRecordingPaused(true, handlers, owner, 'exit-recording')
    mocks.runtime.isQuitting = true
    stopGlobalShortcuts()
    expect(owner.listenerCount('destroyed')).toBe(0)
    expect(owner.listenerCount('render-process-gone')).toBe(0)
    owner.emit('destroyed')
    global()
    expect(vi.getTimerCount()).toBe(0)
    expect(handlers.onToggleHud).not.toHaveBeenCalled()
    expect(mocks.register).toHaveBeenCalledTimes(2)
  })

  it('logs synchronous action outcomes and async failures from both sources', async () => {
    primeFallback()
    const global = mocks.register.mock.calls[0][1]
    global()
    await Promise.resolve()
    expect(mocks.logDiag).toHaveBeenCalledWith(
      'SHORTCUT',
      'result slot=overlay source=globalShortcut outcome=true'
    )
    handlers.onManualOcr.mockRejectedValueOnce(new Error('private rejection data'))
    const ocrGlobal = mocks.register.mock.calls[1][1]
    ocrGlobal()
    await Promise.resolve()
    expect(mocks.logDiag).toHaveBeenCalledWith(
      'SHORTCUT',
      'result slot=ocr source=globalShortcut outcome=failed reason=action-rejected'
    )
    handlers.onToggleHud.mockImplementationOnce(() => {
      throw new Error('private thrown data')
    })
    vi.advanceTimersByTime(350)
    press(0x12, 0x48)
    expect(mocks.logDiag).toHaveBeenCalledWith(
      'SHORTCUT',
      'result slot=overlay source=win32-fallback outcome=failed reason=action-threw'
    )
    expect(JSON.stringify(mocks.logDiag.mock.calls)).not.toContain('private rejection data')
    expect(JSON.stringify(mocks.logDiag.mock.calls)).not.toContain('private thrown data')
  })
})
