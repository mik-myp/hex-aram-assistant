import { beforeEach, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  tray: vi.fn(),
  show: vi.fn(),
  focus: vi.fn(),
  restore: vi.fn(),
  minimized: vi.fn(),
  showHud: vi.fn(),
  destroyHud: vi.fn(),
  visibleHud: vi.fn(),
  runtime: {
    mainWindow: null as unknown,
    hudWindow: null as unknown,
    hudIdleDestroyTimer: null,
    simulatorActive: false,
    userPinnedHudWhileDisconnected: false,
    manuallyHiddenHud: true,
    gameState: { connectionMode: 'disconnected' },
    currentPrefs: { autoHideWhenUnfocused: true }
  }
}))
vi.mock('electron', () => ({
  app: { getAppPath: () => process.cwd() },
  BrowserWindow: vi.fn(),
  nativeImage: {},
  screen: {},
  shell: {}
}))
vi.mock('../src/main/state/runtimeStore', () => ({
  runtime: mocks.runtime,
  broadcastGameState: vi.fn()
}))
vi.mock('../src/main/ocr/augmentOcr', () => ({ terminateOcrWorker: vi.fn() }))
vi.mock('../src/main/window/hudBoundsSync', () => ({
  ensureHudTopmost: vi.fn(),
  isLeagueCurrentlyForeground: () => false,
  normalizeIntegerBounds: vi.fn(),
  registerHudRecreation: vi.fn(),
  syncHudBoundsToLeagueWindow: vi.fn()
}))
vi.mock('../src/main/window/hudInteraction', () => ({
  resetHudInteractiveState: vi.fn(),
  startHudCursorHitTestLoop: vi.fn(),
  stopHudCursorHitTestLoop: vi.fn()
}))
vi.mock('../src/main/window/systemTray', () => ({
  createSystemTray: mocks.tray,
  updateSystemElevationWarning: vi.fn()
}))
import {
  createSystemTray,
  scheduleIdleHudHibernation,
  showMainWindow
} from '../src/main/window/windowManager'

beforeEach(() => {
  vi.clearAllMocks()
  mocks.minimized.mockReturnValue(true)
  mocks.visibleHud.mockReturnValue(false)
  mocks.runtime.mainWindow = {
    isDestroyed: () => false,
    isMinimized: mocks.minimized,
    restore: mocks.restore,
    show: mocks.show,
    focus: mocks.focus
  }
  mocks.runtime.hudWindow = {
    isDestroyed: () => false,
    isVisible: mocks.visibleHud,
    showInactive: mocks.showHud,
    destroy: mocks.destroyHud
  }
  mocks.runtime.userPinnedHudWhileDisconnected = false
  mocks.runtime.manuallyHiddenHud = true
})

it('restores a minimized main window before showing and focusing it', () => {
  showMainWindow()
  expect(mocks.restore).toHaveBeenCalledOnce()
  expect(mocks.restore.mock.invocationCallOrder[0]).toBeLessThan(
    mocks.show.mock.invocationCallOrder[0]
  )
  expect(mocks.show.mock.invocationCallOrder[0]).toBeLessThan(
    mocks.focus.mock.invocationCallOrder[0]
  )
})

it('shows a normal main window without restoring it', () => {
  mocks.minimized.mockReturnValue(false)
  showMainWindow()
  expect(mocks.restore).not.toHaveBeenCalled()
  expect(mocks.show).toHaveBeenCalledOnce()
})

it('treats the tray HUD toggle as a manual call and keeps the disconnected HUD awake', () => {
  createSystemTray(vi.fn())
  mocks.tray.mock.calls[0][1].toggleHud()
  expect(mocks.showHud).toHaveBeenCalledOnce()
  expect(mocks.runtime.manuallyHiddenHud).toBe(false)
  expect(mocks.runtime.userPinnedHudWhileDisconnected).toBe(true)
  scheduleIdleHudHibernation()
  expect(mocks.runtime.hudIdleDestroyTimer).toBeNull()
  expect(mocks.destroyHud).not.toHaveBeenCalled()
})
