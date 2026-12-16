import type { GameLiveState, HudCaptureMaskRect, WindowBoundsRect } from '@shared/types'
import { hasHudOffer, hudUiScaleForClientHeight } from '@shared/hudProjection'

export function normalizeIntegerBounds(rect: WindowBoundsRect, minimumHeight = 240): WindowBoundsRect | null {
  if (!rect || ![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite)) return null
  const width = Math.round(rect.width), height = Math.round(rect.height)
  if (width < 320 || height < minimumHeight || width > 16384 || height > 16384) return null
  return { x: Math.round(rect.x), y: Math.round(rect.y), width, height }
}

export function computeHudWindowGeometry(
  dipRect: WindowBoundsRect, state: GameLiveState, simulatorActive: boolean, drawerOpen: boolean,
  userScale: number, coversFullMonitor: boolean
): { mode: 'compact-bar' | 'full-canvas'; bounds: WindowBoundsRect } | null {
  const client = normalizeIntegerBounds(dipRect)
  if (!client) return null
  const compact = !simulatorActive && state.connectionMode === 'live-in-game' && !hasHudOffer(state)
  if (!compact) {
    const bounds = normalizeIntegerBounds({ ...client, height: client.height - (coversFullMonitor ? 1 : 0) })
    return bounds ? { mode: 'full-canvas', bounds } : null
  }
  const scale = hudUiScaleForClientHeight(client.height, userScale)
  const width = Math.min(client.width, Math.max(drawerOpen ? 520 : 480, Math.round(760 * scale)))
  const requestedHeight = Math.round((drawerOpen ? 300 : state.pendingAugmentConfirmation ? 140 : 72) * scale)
  const height = Math.min(client.height - (drawerOpen ? 16 : 0), Math.max(48, requestedHeight))
  const bounds = normalizeIntegerBounds({ x: client.x + Math.round((client.width - width) / 2),
    y: client.y, width, height }, 48)
  return bounds ? { mode: 'compact-bar', bounds } : null
}

export function hudMasksToClient(
  masks: HudCaptureMaskRect[], hudBounds: WindowBoundsRect, client: WindowBoundsRect
): HudCaptureMaskRect[] {
  if (client.width <= 0 || client.height <= 0) return []
  return masks.flatMap(mask => {
    const left = Math.max(0, hudBounds.x - client.x + mask.xRatio * hudBounds.width)
    const top = Math.max(0, hudBounds.y - client.y + mask.yRatio * hudBounds.height)
    const right = Math.min(client.width, hudBounds.x - client.x + (mask.xRatio + mask.widthRatio) * hudBounds.width)
    const bottom = Math.min(client.height, hudBounds.y - client.y + (mask.yRatio + mask.heightRatio) * hudBounds.height)
    return right > left && bottom > top ? [{ xRatio: left / client.width, yRatio: top / client.height,
      widthRatio: (right - left) / client.width, heightRatio: (bottom - top) / client.height }] : []
  })
}
