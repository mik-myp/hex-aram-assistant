import { useCallback, useEffect, useRef, useState } from 'react'
import type React from 'react'

export interface HudDragOffset {
  dx: number
  dy: number
}

export interface HudDragHandleProps {
  onPointerDown: (event: React.PointerEvent<HTMLElement>) => void
  onPointerMove: (event: React.PointerEvent<HTMLElement>) => void
  onPointerUp: (event: React.PointerEvent<HTMLElement>) => void
  onPointerCancel: (event: React.PointerEvent<HTMLElement>) => void
  onDoubleClick: (event: React.MouseEvent<HTMLElement>) => void
}

interface UseHudDraggableOptions {
  /** 'compact-window' translates the small compact-bar BrowserWindow in main process; 'canvas' translates inside full-canvas HUD. */
  mode: 'compact-window' | 'canvas'
  /** Scale factor dividing pointer deltas in simulator fitted viewport (defaults to 1). */
  stageScale?: number
  /** Commit final canvas drag delta (dx, dy in viewport pixels) when user releases pointer in 'canvas' mode. */
  onCommitCanvasDelta?: (dx: number, dy: number) => void
  /** Reset saved custom position to default on double-click. */
  onReset?: () => void
  /** Enter/leave interactive hooks so hover/drag stays synced with hit-test lock. */
  enterInteractive?: () => void
  leaveInteractive?: () => void
}

const DRAG_THRESHOLD_PX = 3

/**
 * Pointer-driven HUD drag controller that never uses `-webkit-app-region: drag`,
 * preventing Windows focus stealing while keeping compact-bar windows lightweight.
 */
export function useHudDraggable({
  mode,
  stageScale = 1,
  onCommitCanvasDelta,
  onReset,
  enterInteractive,
  leaveInteractive
}: UseHudDraggableOptions) {
  const [dragging, setDragging] = useState(false)
  const [canvasOffset, setCanvasOffset] = useState<HudDragOffset>({ dx: 0, dy: 0 })
  const activeRef = useRef<{
    pointerId: number
    startClientX: number
    startClientY: number
    startScreenX: number
    startScreenY: number
    moved: boolean
    lastDx: number
    lastDy: number
  } | null>(null)
  const rafRef = useRef<number | null>(null)

  const cancelPendingRaf = useCallback(() => {
    if (rafRef.current !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(rafRef.current)
      rafRef.current = null
    }
  }, [])

  useEffect(
    () => () => {
      cancelPendingRaf()
      if (activeRef.current) {
        activeRef.current = null
        if (mode === 'compact-window') {
          window.hexbuddy?.dragCompactHud?.({ phase: 'cancel', dx: 0, dy: 0 })
        } else {
          window.hexbuddy?.setHudDragActive?.(false)
        }
      }
    },
    [cancelPendingRaf, mode]
  )

  const onPointerDown = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      if (event.button !== 0) return
      event.preventDefault()
      event.stopPropagation()
      event.currentTarget.setPointerCapture?.(event.pointerId)
      enterInteractive?.()
      activeRef.current = {
        pointerId: event.pointerId,
        startClientX: event.clientX,
        startClientY: event.clientY,
        startScreenX: event.screenX,
        startScreenY: event.screenY,
        moved: false,
        lastDx: 0,
        lastDy: 0
      }
      setDragging(true)
      if (mode === 'compact-window') {
        window.hexbuddy?.dragCompactHud?.({ phase: 'start', dx: 0, dy: 0 })
      } else {
        window.hexbuddy?.setHudDragActive?.(true)
      }
    },
    [enterInteractive, mode]
  )

  const onPointerMove = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      const state = activeRef.current
      if (!state || state.pointerId !== event.pointerId) return
      const safeScale = Math.max(0.1, stageScale)
      const rawDx =
        mode === 'compact-window'
          ? Math.round(event.screenX - state.startScreenX)
          : (event.clientX - state.startClientX) / safeScale
      const rawDy =
        mode === 'compact-window'
          ? Math.round(event.screenY - state.startScreenY)
          : (event.clientY - state.startClientY) / safeScale
      if (!state.moved && Math.hypot(rawDx, rawDy) >= DRAG_THRESHOLD_PX) {
        state.moved = true
      }
      state.lastDx = rawDx
      state.lastDy = rawDy
      if (!state.moved) return

      if (mode === 'compact-window') {
        if (rafRef.current === null && typeof requestAnimationFrame === 'function') {
          rafRef.current = requestAnimationFrame(() => {
            rafRef.current = null
            const current = activeRef.current
            if (current?.moved) {
              window.hexbuddy?.dragCompactHud?.({
                phase: 'move',
                dx: current.lastDx,
                dy: current.lastDy
              })
            }
          })
        } else if (typeof requestAnimationFrame !== 'function') {
          window.hexbuddy?.dragCompactHud?.({ phase: 'move', dx: rawDx, dy: rawDy })
        }
        return
      }
      setCanvasOffset({ dx: rawDx, dy: rawDy })
    },
    [mode, stageScale]
  )

  const finishDrag = useCallback(
    (event: React.PointerEvent<HTMLElement>, cancelled: boolean) => {
      const state = activeRef.current
      if (!state || state.pointerId !== event.pointerId) return
      activeRef.current = null
      cancelPendingRaf()
      event.currentTarget.releasePointerCapture?.(event.pointerId)
      setDragging(false)
      setCanvasOffset({ dx: 0, dy: 0 })

      if (mode === 'compact-window') {
        if (!cancelled && state.moved) {
          window.hexbuddy?.dragCompactHud?.({ phase: 'end', dx: state.lastDx, dy: state.lastDy })
        } else {
          window.hexbuddy?.dragCompactHud?.({ phase: 'cancel', dx: 0, dy: 0 })
        }
      } else {
        window.hexbuddy?.setHudDragActive?.(false)
        if (!cancelled && state.moved) {
          onCommitCanvasDelta?.(state.lastDx, state.lastDy)
        }
      }
      leaveInteractive?.()
    },
    [cancelPendingRaf, leaveInteractive, mode, onCommitCanvasDelta]
  )

  const onPointerUp = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      finishDrag(event, false)
    },
    [finishDrag]
  )

  const onPointerCancel = useCallback(
    (event: React.PointerEvent<HTMLElement>) => {
      finishDrag(event, true)
    },
    [finishDrag]
  )

  const onDoubleClick = useCallback(
    (event: React.MouseEvent<HTMLElement>) => {
      event.preventDefault()
      event.stopPropagation()
      onReset?.()
    },
    [onReset]
  )

  return {
    dragging,
    canvasOffset,
    dragHandleProps: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel,
      onDoubleClick
    }
  }
}
