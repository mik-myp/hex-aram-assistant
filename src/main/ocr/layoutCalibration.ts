import type { WindowBoundsRect } from '@shared/types'

export function expandRecoveryRect(
  rect: WindowBoundsRect,
  imageW: number,
  imageH: number,
  marginRatio = 0.15
): WindowBoundsRect {
  const dx = rect.width * marginRatio
  const dy = rect.height * marginRatio
  const x = Math.max(0, Math.floor(rect.x - dx))
  const y = Math.max(0, Math.floor(rect.y - dy))
  const right = Math.min(imageW, Math.ceil(rect.x + rect.width + dx))
  const bottom = Math.min(imageH, Math.ceil(rect.y + rect.height + dy))
  return { x, y, width: Math.max(1, right - x), height: Math.max(1, bottom - y) }
}
