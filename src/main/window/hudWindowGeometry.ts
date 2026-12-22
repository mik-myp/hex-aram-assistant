import type {
  GameLiveState,
  HudAnchorPosition,
  HudCaptureMaskRect,
  WindowBoundsRect
} from '@shared/types'
import { hasHudOffer, hudUiScaleForClientHeight } from '@shared/hudProjection'

export function normalizeIntegerBounds(
  rect: WindowBoundsRect,
  minimumHeight = 240
): WindowBoundsRect | null {
  if (!rect || ![rect.x, rect.y, rect.width, rect.height].every(Number.isFinite)) return null
  const width = Math.round(rect.width),
    height = Math.round(rect.height)
  if (width < 320 || height < minimumHeight || width > 16384 || height > 16384) return null
  return { x: Math.round(rect.x), y: Math.round(rect.y), width, height }
}

export function clampCompactBarPosition(
  origin: WindowBoundsRect,
  dx: number,
  dy: number,
  client: WindowBoundsRect
): WindowBoundsRect {
  const maxX = client.x + Math.max(0, client.width - origin.width)
  const maxY = client.y + Math.max(0, client.height - origin.height)
  return {
    x: Math.round(Math.max(client.x, Math.min(maxX, origin.x + dx))),
    y: Math.round(Math.max(client.y, Math.min(maxY, origin.y + dy))),
    width: origin.width,
    height: origin.height
  }
}

export function computeCompactBarAnchorFromBounds(
  bounds: WindowBoundsRect,
  client: WindowBoundsRect
): HudAnchorPosition {
  const xRatio = (bounds.x + bounds.width / 2 - client.x) / Math.max(1, client.width)
  const yRatio = (bounds.y - client.y) / Math.max(1, client.height)
  return {
    x: Number(Math.max(0.05, Math.min(0.95, xRatio)).toFixed(4)),
    y: Number(Math.max(0, Math.min(0.92, yRatio)).toFixed(4))
  }
}

export function computeHudWindowGeometry(
  dipRect: WindowBoundsRect,
  state: GameLiveState,
  simulatorActive: boolean,
  drawerOpen: boolean,
  userScale: number,
  coversFullMonitor: boolean,
  liveTopBarPos: HudAnchorPosition | null = null
): { mode: 'compact-bar' | 'full-canvas'; bounds: WindowBoundsRect } | null {
  const client = normalizeIntegerBounds(dipRect)
  if (!client) return null
  const compact = !simulatorActive && state.connectionMode === 'live-in-game' && !hasHudOffer(state)
  if (!compact) {
    const bounds = normalizeIntegerBounds({
      ...client,
      height: client.height - (coversFullMonitor ? 1 : 0)
    })
    return bounds ? { mode: 'full-canvas', bounds } : null
  }
  const scale = hudUiScaleForClientHeight(client.height, userScale)
  const width = Math.min(client.width, Math.max(drawerOpen ? 520 : 480, Math.round(760 * scale)))
  const requestedHeight = Math.round((drawerOpen ? 300 : 72) * scale)
  const height = Math.min(client.height - (drawerOpen ? 16 : 0), Math.max(48, requestedHeight))
  const defaultX = client.x + Math.round((client.width - width) / 2)
  const maxX = client.x + Math.max(0, client.width - width)
  const maxY = client.y + Math.max(0, client.height - height)
  const x = liveTopBarPos
    ? Math.max(
        client.x,
        Math.min(maxX, Math.round(client.x + liveTopBarPos.x * client.width - width / 2))
      )
    : defaultX
  const y = liveTopBarPos
    ? Math.max(client.y, Math.min(maxY, Math.round(client.y + liveTopBarPos.y * client.height)))
    : client.y
  const bounds = normalizeIntegerBounds({ x, y, width, height }, 48)
  return bounds ? { mode: 'compact-bar', bounds } : null
}

export function hudMasksToClient(
  masks: HudCaptureMaskRect[],
  hudBounds: WindowBoundsRect,
  client: WindowBoundsRect
): HudCaptureMaskRect[] {
  if (client.width <= 0 || client.height <= 0) return []
  return masks.flatMap((mask) => {
    const left = Math.max(0, hudBounds.x - client.x + mask.xRatio * hudBounds.width)
    const top = Math.max(0, hudBounds.y - client.y + mask.yRatio * hudBounds.height)
    const right = Math.min(
      client.width,
      hudBounds.x - client.x + (mask.xRatio + mask.widthRatio) * hudBounds.width
    )
    const bottom = Math.min(
      client.height,
      hudBounds.y - client.y + (mask.yRatio + mask.heightRatio) * hudBounds.height
    )
    return right > left && bottom > top
      ? [
          {
            xRatio: left / client.width,
            yRatio: top / client.height,
            widthRatio: (right - left) / client.width,
            heightRatio: (bottom - top) / client.height
          }
        ]
      : []
  })
}
