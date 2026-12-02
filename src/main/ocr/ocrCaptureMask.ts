import type { HudCaptureMaskRect, WindowBoundsRect } from '@shared/types'

/** Black out our own rendered HUD labels before OCR consumes a captured card band. */
export function maskHudPixelsFromCapture(
  source: Buffer,
  imageWidth: number,
  imageHeight: number,
  imageRect: WindowBoundsRect,
  gameWidth: number,
  gameHeight: number,
  masks: readonly HudCaptureMaskRect[]
): Buffer {
  if (masks.length === 0) return source
  const output = Buffer.from(source)
  const imageRight = imageRect.x + imageWidth
  const imageBottom = imageRect.y + imageHeight
  for (const mask of masks) {
    const left = Math.max(imageRect.x, Math.floor(mask.xRatio * gameWidth))
    const top = Math.max(imageRect.y, Math.floor(mask.yRatio * gameHeight))
    const right = Math.min(imageRight, Math.ceil((mask.xRatio + mask.widthRatio) * gameWidth))
    const bottom = Math.min(imageBottom, Math.ceil((mask.yRatio + mask.heightRatio) * gameHeight))
    for (let y = top; y < bottom; y++) {
      let pixel = ((y - imageRect.y) * imageWidth + left - imageRect.x) * 4
      for (let x = left; x < right; x++, pixel += 4) {
        output[pixel] = 0
        output[pixel + 1] = 0
        output[pixel + 2] = 0
        output[pixel + 3] = 255
      }
    }
  }
  return output
}
