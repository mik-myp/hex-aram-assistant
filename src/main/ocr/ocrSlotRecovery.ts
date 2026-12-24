import { computeGameAugmentCardBoxesForCount } from '@shared/layoutGeometry'
import type { AugmentOfferSlotIndex, WindowBoundsRect } from '@shared/types'
import aliases from '../../../resources/seed-data/augment-ocr-aliases.json'
import { expandRecoveryRect } from './layoutCalibration'

export interface OcrSlotRecoveryPlan {
  totalSlots: 3 | 4
  missingSlots: AugmentOfferSlotIndex[]
  titleRects: WindowBoundsRect[]
  upperTitleRects: WindowBoundsRect[]
  iconRects: WindowBoundsRect[]
}

export interface RecoveryFrameStats {
  lowPercentile: number
  highPercentile: number
  contrastSpan: number
}

export const DEFAULT_OCR_ALIASES: Readonly<Record<string, string>> = aliases

export function createOcrSlotRecoveryPlan(
  totalSlots: 3 | 4,
  matchedSlots: readonly number[],
  gameW: number,
  gameH: number
): OcrSlotRecoveryPlan {
  const boxes = computeGameAugmentCardBoxesForCount(gameW, gameH, totalSlots)
  const present = new Set(matchedSlots.filter((slot) => slot >= 0 && slot < totalSlots))
  const missingSlots: AugmentOfferSlotIndex[] = []
  const titleRects: WindowBoundsRect[] = []
  const upperTitleRects: WindowBoundsRect[] = []
  const iconRects: WindowBoundsRect[] = []
  // Match computeOcrTitleStripCropRect top (0.35H): at 4:3 / 1920x1440 the card header sits higher
  // (icon dy≈-0.18), so starting at 0.380H clips 2-char titles like "溢流" while catching "[伤害]" below.
  const minTitleTop = Math.round(0.35 * gameH)
  const upperTitleBottom = Math.round(0.412 * gameH)
  for (const box of boxes) {
    if (present.has(box.slotIndex)) continue
    missingSlots.push(box.slotIndex)
    const expanded = expandRecoveryRect(box.titleBand, gameW, gameH)
    const expandedBottom = Math.min(gameH, expanded.y + expanded.height)
    const titleY = Math.max(0, Math.min(expanded.y, minTitleTop))
    const titleRect: WindowBoundsRect = {
      x: expanded.x,
      y: titleY,
      width: expanded.width,
      height: Math.max(1, expandedBottom - titleY)
    }
    titleRects.push(titleRect)
    const upperBottom = Math.min(expandedBottom, Math.max(titleY + 12, upperTitleBottom))
    upperTitleRects.push({
      x: titleRect.x,
      y: titleY,
      width: titleRect.width,
      height: Math.max(1, upperBottom - titleY)
    })
    iconRects.push(expandRecoveryRect(box.iconRect, gameW, gameH, 0.08))
  }
  return { totalSlots, missingSlots, titleRects, upperTitleRects, iconRects }
}

export function normalizeOcrAlias(text: string, aliases: Record<string, string>): string {
  let normalized = text
  for (const [from, to] of Object.entries(aliases)) normalized = normalized.replaceAll(from, to)
  return normalized
}

export function computeRecoveryFrameStats(grayValues: readonly number[]): RecoveryFrameStats {
  if (grayValues.length === 0) return { lowPercentile: 0, highPercentile: 0, contrastSpan: 0 }
  const sorted = [...grayValues].sort((a, b) => a - b)
  const at = (ratio: number): number =>
    sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * ratio))]
  const lowPercentile = at(0.02)
  const highPercentile = at(0.98)
  return { lowPercentile, highPercentile, contrastSpan: highPercentile - lowPercentile }
}

export function stretchGrayValue(value: number, stats: RecoveryFrameStats): number {
  if (stats.highPercentile <= stats.lowPercentile)
    return Math.max(0, Math.min(255, Math.round(value)))
  const scaled = ((value - stats.lowPercentile) * 255) / stats.contrastSpan
  return Math.max(0, Math.min(255, Math.round(scaled)))
}

export function preprocessRecoveryBgra(
  bgra: Buffer,
  width: number,
  height: number,
  scale = 1.5
): { bgra: Buffer; width: number; height: number } {
  const gray = new Uint8Array(width * height)
  for (let pixel = 0; pixel < gray.length; pixel++) {
    const offset = pixel * 4
    gray[pixel] = Math.round(
      bgra[offset] * 0.114 + bgra[offset + 1] * 0.587 + bgra[offset + 2] * 0.299
    )
  }
  const stats = computeRecoveryFrameStats([...gray])
  const stretched = gray.map((value) => stretchGrayValue(value, stats))
  const scaledWidth = Math.max(1, Math.round(width * scale))
  const scaledHeight = Math.max(1, Math.round(height * scale))
  const resized = resizeGrayBilinear(stretched, width, height, scaledWidth, scaledHeight)
  const sharpened = sharpenGray(resized, scaledWidth, scaledHeight)
  const output = Buffer.allocUnsafe(scaledWidth * scaledHeight * 4)
  for (let pixel = 0; pixel < sharpened.length; pixel++) {
    const offset = pixel * 4
    const value = sharpened[pixel]
    output[offset] = value
    output[offset + 1] = value
    output[offset + 2] = value
    output[offset + 3] = 255
  }
  return { bgra: output, width: scaledWidth, height: scaledHeight }
}

/** Pure-JS 2x bilinear BGRA upscaler for color OCR recovery without nativeImage bitmap overhead. */
export function upscaleBgra2x(
  bgra: Buffer,
  width: number,
  height: number
): { bgra: Buffer; width: number; height: number } {
  const outW = Math.max(1, width * 2)
  const outH = Math.max(1, height * 2)
  const out = Buffer.allocUnsafe(outW * outH * 4)
  for (let y = 0; y < outH; y++) {
    const sy = Math.min(height - 1, Math.max(0, (y + 0.5) * 0.5 - 0.5))
    const y0 = Math.floor(sy)
    const y1 = Math.min(height - 1, y0 + 1)
    const fy = sy - y0
    const w0y = 1 - fy
    for (let x = 0; x < outW; x++) {
      const sx = Math.min(width - 1, Math.max(0, (x + 0.5) * 0.5 - 0.5))
      const x0 = Math.floor(sx)
      const x1 = Math.min(width - 1, x0 + 1)
      const fx = sx - x0
      const w0x = 1 - fx
      const i00 = (y0 * width + x0) * 4
      const i10 = (y0 * width + x1) * 4
      const i01 = (y1 * width + x0) * 4
      const i11 = (y1 * width + x1) * 4
      const dst = (y * outW + x) * 4
      for (let c = 0; c < 3; c++) {
        const top = bgra[i00 + c] * w0x + bgra[i10 + c] * fx
        const bot = bgra[i01 + c] * w0x + bgra[i11 + c] * fx
        out[dst + c] = Math.round(top * w0y + bot * fy)
      }
      out[dst + 3] = 255
    }
  }
  return { bgra: out, width: outW, height: outH }
}

function resizeGrayBilinear(
  input: Uint8Array,
  inputWidth: number,
  inputHeight: number,
  outputWidth: number,
  outputHeight: number
): Uint8Array {
  const output = new Uint8Array(outputWidth * outputHeight)
  for (let y = 0; y < outputHeight; y++) {
    const sourceY = ((y + 0.5) * inputHeight) / outputHeight - 0.5
    const y0 = Math.max(0, Math.floor(sourceY))
    const y1 = Math.min(inputHeight - 1, y0 + 1)
    const fy = Math.max(0, sourceY - y0)
    for (let x = 0; x < outputWidth; x++) {
      const sourceX = ((x + 0.5) * inputWidth) / outputWidth - 0.5
      const x0 = Math.max(0, Math.floor(sourceX))
      const x1 = Math.min(inputWidth - 1, x0 + 1)
      const fx = Math.max(0, sourceX - x0)
      const top = input[y0 * inputWidth + x0] * (1 - fx) + input[y0 * inputWidth + x1] * fx
      const bottom = input[y1 * inputWidth + x0] * (1 - fx) + input[y1 * inputWidth + x1] * fx
      output[y * outputWidth + x] = Math.round(top * (1 - fy) + bottom * fy)
    }
  }
  return output
}

function sharpenGray(input: Uint8Array, width: number, height: number): Uint8Array {
  const output = new Uint8Array(input)
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const center = y * width + x
      const neighbors =
        input[center - 1] + input[center + 1] + input[center - width] + input[center + width]
      output[center] = Math.max(
        0,
        Math.min(255, Math.round(input[center] * 1.18 - neighbors * 0.045))
      )
    }
  }
  return output
}
