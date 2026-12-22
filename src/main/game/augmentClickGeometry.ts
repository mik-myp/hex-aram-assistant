import {
  computeGameAugmentCardBoxesForCount,
  GAME_CARD_REROLL_TOP_BY_H,
  GAME_CARD_REROLL_BOTTOM_BY_H
} from '@shared/layoutGeometry'
import type { CardSlotAnchor, WindowBoundsRect } from '@shared/types'

const CARD_CLICK_TOP_BY_H = 0.21
const CARD_CLICK_BOTTOM_BY_H = 0.655
// Keep the horizontal allowance for the dice artwork, scaled to the observed card width.
const REROLL_CLICK_WIDTH_BY_CARD = 0.62

export interface AugmentClickRegion {
  slotIndex: CardSlotAnchor['slotIndex']
  card: WindowBoundsRect
  reroll: WindowBoundsRect
}

function hitRect(
  centerX: number,
  hitWidth: number,
  viewportWidth: number,
  top: number,
  bottom: number
): WindowBoundsRect {
  const left = Math.max(0, centerX - hitWidth / 2)
  const right = Math.min(viewportWidth, centerX + hitWidth / 2)
  return { x: left, y: top, width: right - left, height: bottom - top }
}

export function buildAugmentClickRegions(
  width: number,
  height: number,
  slots: readonly CardSlotAnchor[],
  count: 2 | 3 | 4
): AugmentClickRegion[] {
  const boxes = computeGameAugmentCardBoxesForCount(width, height, count)
  return slots.flatMap((slot) => {
    const box = boxes[slot.slotIndex]
    if (!box) return []
    const centerX =
      Number.isFinite(slot.xRatio) && slot.xRatio > 0 && slot.xRatio < 1
        ? slot.xRatio * width
        : box.centerX
    const widthRatio = slot.cardWidthRatio ?? 0
    const cardWidth = widthRatio > 0 && widthRatio < 1 ? widthRatio * width : box.cardFrame.width
    return [
      {
        slotIndex: slot.slotIndex,
        card: hitRect(
          centerX,
          cardWidth,
          width,
          height * CARD_CLICK_TOP_BY_H,
          height * CARD_CLICK_BOTTOM_BY_H
        ),
        reroll: hitRect(
          centerX,
          cardWidth * REROLL_CLICK_WIDTH_BY_CARD,
          width,
          height * GAME_CARD_REROLL_TOP_BY_H,
          height * GAME_CARD_REROLL_BOTTOM_BY_H
        )
      }
    ]
  })
}

export function containsPoint(rect: WindowBoundsRect, x: number, y: number): boolean {
  return x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height
}
