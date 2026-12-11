import { computeGameAugmentCardBoxesForCount } from '@shared/layoutGeometry'
import type { CardSlotAnchor, WindowBoundsRect } from '@shared/types'

export interface AugmentClickRegion { slotIndex: number; card: WindowBoundsRect; reroll: WindowBoundsRect }

export function buildAugmentClickRegions(
  width: number, height: number, slots: readonly CardSlotAnchor[], count: 2 | 3 | 4
): AugmentClickRegion[] {
  const boxes = computeGameAugmentCardBoxesForCount(width, height, count)
  return slots.flatMap(slot => {
    const box = boxes[slot.slotIndex]
    if (!box) return []
    const centerX = Number.isFinite(slot.xRatio) && slot.xRatio > 0 && slot.xRatio < 1
      ? slot.xRatio * width : box.centerX
    const cardWidth = Number.isFinite(slot.cardWidthRatio) && (slot.cardWidthRatio ?? 0) > 0 &&
      (slot.cardWidthRatio ?? 0) < 1 ? (slot.cardWidthRatio ?? 0) * width : box.cardFrame.width
    const rerollWidth = box.rerollRect.width * 1.35
    const rerollHeight = box.rerollRect.height * 1.2
    return [{ slotIndex: slot.slotIndex,
      card: { x: centerX - cardWidth / 2, y: height * 0.21, width: cardWidth, height: height * 0.44 },
      reroll: { x: centerX - rerollWidth / 2, y: box.rerollRect.y - box.rerollRect.height * 0.1,
        width: rerollWidth, height: rerollHeight } }]
  })
}

export function containsPoint(rect: WindowBoundsRect, x: number, y: number): boolean {
  return x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height
}
