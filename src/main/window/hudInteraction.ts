import { type BrowserWindow, screen } from 'electron'
import type { WindowBoundsRect } from '@shared/types'
import { runtime } from '../state/runtimeStore'

const HIT_TEST_INTERVAL_MS = 65
const HIT_PADDING_PX = 4

let interactiveRects: WindowBoundsRect[] = []
let lastAppliedInteractive: boolean | null = null
let lastAppliedWindow: BrowserWindow | null = null
let hitTestTimer: NodeJS.Timeout | null = null
let hudDragActive = false

export function isHudDragActive(): boolean {
  return hudDragActive
}

export function setHudDragActive(active: boolean): void {
  hudDragActive = active
  const win = runtime.hudWindow
  if (!win || win.isDestroyed() || !win.isVisible()) {
    if (!active) runtime.hudInteractiveHovered = false
    return
  }
  if (active) {
    runtime.hudInteractiveHovered = true
    applyHudMouseInteractive(win, true)
  } else {
    syncHudInteractiveFromCursor()
  }
}

export function isPointInsideInteractiveRects(
  localX: number,
  localY: number,
  rects: WindowBoundsRect[],
  pad = HIT_PADDING_PX
): boolean {
  if (!Number.isFinite(localX) || !Number.isFinite(localY)) return false
  for (const r of rects) {
    if (
      localX >= r.x - pad &&
      localX <= r.x + r.width + pad &&
      localY >= r.y - pad &&
      localY <= r.y + r.height + pad
    ) {
      return true
    }
  }
  return false
}

function applyHudMouseInteractive(
  win: BrowserWindow,
  interactive: boolean
): void {
  if (lastAppliedWindow === win && lastAppliedInteractive === interactive) return
  try {
    // Cursor polling owns hit testing; forwarding would install a global Windows mouse hook.
    win.setIgnoreMouseEvents(!interactive)
    lastAppliedWindow = win
    lastAppliedInteractive = interactive
  } catch {
    // ignore transient window teardown race
  }
}

export function syncHudInteractiveFromCursor(): void {
  const win = runtime.hudWindow
  if (!win || win.isDestroyed() || !win.isVisible()) {
    runtime.hudInteractiveHovered = false
    return
  }
  if (hudDragActive) {
    runtime.hudInteractiveHovered = true
    applyHudMouseInteractive(win, true)
    return
  }
  if (interactiveRects.length === 0) {
    runtime.hudInteractiveHovered = false
    applyHudMouseInteractive(win, false)
    return
  }

  try {
    const pt = screen.getCursorScreenPoint()
    const b = win.getBounds()
    const localX = pt.x - b.x
    const localY = pt.y - b.y
    const hitRect = isPointInsideInteractiveRects(localX, localY, interactiveRects, HIT_PADDING_PX)
    runtime.hudInteractiveHovered = hitRect
    applyHudMouseInteractive(win, hitRect)
  } catch {
    // ignore transient screen cursor query errors
  }
}

export function setHudInteractiveRects(rects: WindowBoundsRect[]): void {
  interactiveRects = Array.isArray(rects)
    ? rects
        .filter(
          (r) =>
            r &&
            Number.isFinite(r.x) &&
            Number.isFinite(r.y) &&
            Number.isFinite(r.width) &&
            Number.isFinite(r.height) &&
            r.width >= 4 &&
            r.height >= 4
        )
        .slice(0, 24)
    : []
  if (interactiveRects.length > 0) startHudCursorHitTestLoop()
  else stopHudCursorHitTestLoop()
  syncHudInteractiveFromCursor()
}

export function setHudRendererHover(interactive: boolean): void {
  const win = runtime.hudWindow
  if (!win || win.isDestroyed() || !win.isVisible()) {
    runtime.hudInteractiveHovered = false
    return
  }
  if (interactive && interactiveRects.length > 0) {
    runtime.hudInteractiveHovered = true
    applyHudMouseInteractive(win, true)
  } else {
    runtime.hudInteractiveHovered = false
    syncHudInteractiveFromCursor()
  }
}

export function startHudCursorHitTestLoop(): void {
  if (hitTestTimer) return
  const win = runtime.hudWindow
  if (interactiveRects.length === 0 || !win || win.isDestroyed() || !win.isVisible()) return
  syncHudInteractiveFromCursor()
  hitTestTimer = setInterval(() => {
    const win = runtime.hudWindow
    if (interactiveRects.length === 0 || !win || win.isDestroyed() || !win.isVisible()) {
      stopHudCursorHitTestLoop()
      return
    }
    syncHudInteractiveFromCursor()
  }, HIT_TEST_INTERVAL_MS)
}

export function stopHudCursorHitTestLoop(): void {
  if (hitTestTimer) {
    clearInterval(hitTestTimer)
    hitTestTimer = null
  }
  hudDragActive = false
  runtime.hudInteractiveHovered = false
}

export function resetHudInteractiveState(): void {
  stopHudCursorHitTestLoop()
  interactiveRects = []
  lastAppliedInteractive = null
  lastAppliedWindow = null
  runtime.hudInteractiveHovered = false
}
