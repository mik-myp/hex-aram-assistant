import {
  computeAugmentCardDescriptionRect,
  computeGameAugmentCardBoxesForCount
} from '@shared/layoutGeometry'
import type { AugmentOfferSlotIndex, WindowBoundsRect } from '@shared/types'
import aliases from '../../../resources/seed-data/augment-ocr-aliases.json'
import { expandRecoveryRect } from './layoutCalibration'

export interface OcrSlotRecoveryPlan {
  totalSlots: 3 | 4
  missingSlots: AugmentOfferSlotIndex[]
  titleRects: WindowBoundsRect[]
  upperTitleRects: WindowBoundsRect[]
  centerTitleRects: WindowBoundsRect[]
  innerTitleRects: WindowBoundsRect[]
  descriptionRects: WindowBoundsRect[]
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
  const centerTitleRects: WindowBoundsRect[] = []
  const innerTitleRects: WindowBoundsRect[] = []
  const descriptionRects: WindowBoundsRect[] = []
  const iconRects: WindowBoundsRect[] = []
  // Match computeOcrTitleStripCropRect top (0.35H): at 4:3 / 1920x1440 the card header sits higher
  // (icon dy≈-0.18), so starting at 0.380H clips 2-char titles like "溢流" while catching "[伤害]" below.
  const minTitleTop = Math.round(0.35 * gameH)
  // Clean inner-card title bands exclude both left/right ornate gold card borders ("|") and
  // the bottom of the augment icon (~0.362H at 4:3), plus the "[伤害]" tag pill (~0.414H at 4:3).
  const innerUpperTop = Math.round(0.356 * gameH)
  const innerUpperBottom = Math.round(0.414 * gameH)
  const innerFullTop = Math.round(0.366 * gameH)
  const innerFullBottom = Math.round(0.436 * gameH)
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
    const insetX = Math.round(box.titleBand.width * 0.1)
    const innerX = Math.max(0, Math.min(gameW - 1, box.titleBand.x + insetX))
    const innerW = Math.max(24, Math.min(gameW - innerX, box.titleBand.width - insetX * 2))
    const upperTop = Math.max(titleY, innerUpperTop)
    const upperBottom = Math.min(expandedBottom, Math.max(upperTop + 12, innerUpperBottom))
    upperTitleRects.push({
      x: innerX,
      y: upperTop,
      width: innerW,
      height: Math.max(1, upperBottom - upperTop)
    })
    // Tight center crop (inner 54% card width): concentrates pixel density for short 2-char centered
    // titles like "溢流" / "夜狩" / "快步" so WinRT doesn't drop sparse text lines as empty.
    const centerInsetX = Math.round(box.titleBand.width * 0.23)
    const centerX = Math.max(0, Math.min(gameW - 1, box.titleBand.x + centerInsetX))
    const centerW = Math.max(24, Math.min(gameW - centerX, box.titleBand.width - centerInsetX * 2))
    centerTitleRects.push({
      x: centerX,
      y: upperTop,
      width: centerW,
      height: Math.max(1, upperBottom - upperTop)
    })
    const fullTop = Math.max(titleY, innerFullTop)
    const fullBottom = Math.min(expandedBottom, Math.max(fullTop + 12, innerFullBottom))
    innerTitleRects.push({
      x: innerX,
      y: fullTop,
      width: innerW,
      height: Math.max(1, fullBottom - fullTop)
    })
    descriptionRects.push(computeAugmentCardDescriptionRect(box, gameW, gameH))
    iconRects.push(expandRecoveryRect(box.iconRect, gameW, gameH, 0.08))
  }
  return {
    totalSlots,
    missingSlots,
    titleRects,
    upperTitleRects,
    centerTitleRects,
    innerTitleRects,
    descriptionRects,
    iconRects
  }
}

export function normalizeOcrAlias(text: string, aliases: Record<string, string>): string {
  // WinRT OCR inserts spaces between CJK characters (e.g. "升 级 ， 尧 之 刳", "恶 怏 感");
  // collapse intra-CJK whitespace first so multi-character visual aliases match reliably.
  let normalized = text.replace(/([\u4e00-\u9fa5])\s+(?=[\u4e00-\u9fa5])/g, '$1')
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

/**
 * Converts light-on-dark game title crops into high-contrast black-on-white strokes with white
 * quiet-zone padding so WinRT OCR and Tesseract reliably detect short 2-char titles like "溢流".
 */
export function preprocessInvertedDarkOnWhiteBgra(
  bgra: Buffer,
  width: number,
  height: number,
  scale = 2,
  pad = 24
): { bgra: Buffer; width: number; height: number; pad: number; scale: number } {
  const count = width * height
  const gray = new Uint8Array(count)
  for (let pixel = 0; pixel < count; pixel++) {
    const offset = pixel * 4
    gray[pixel] = Math.round(
      bgra[offset] * 0.114 + bgra[offset + 1] * 0.587 + bgra[offset + 2] * 0.299
    )
  }
  const sorted = [...gray].sort((a, b) => a - b)
  const at = (ratio: number): number =>
    sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * ratio))]
  const p2 = at(0.02)
  const p65 = at(0.65)
  const p98 = at(0.98)
  // 2-char titles like "溢流" occupy <1% of a full title box; use p99.6 so bright strokes are never clipped out.
  const pPeak = at(0.996)
  const contrastSpan = Math.max(1, Math.max(p98, pPeak) - p2)
  const bgCut =
    pPeak - p65 >= 18
      ? Math.min(pPeak - 18, Math.max(p65 + 16, p2 + contrastSpan * 0.44))
      : p2 + contrastSpan * 0.35
  const fgSpan = Math.max(1, pPeak - bgCut)

  const inverted = new Uint8Array(count)
  for (let i = 0; i < count; i++) {
    const v = gray[i]
    if (v <= bgCut) {
      inverted[i] = 255
    } else {
      const t = Math.min(1, (v - bgCut) / fgSpan)
      inverted[i] = Math.max(0, Math.min(255, Math.round((1 - t) * 255)))
    }
  }

  const scaledW = Math.max(1, Math.round(width * scale))
  const scaledH = Math.max(1, Math.round(height * scale))
  const resized = resizeGrayBilinear(inverted, width, height, scaledW, scaledH)
  const safePad = Math.max(0, Math.round(pad))
  const outW = scaledW + safePad * 2
  const outH = scaledH + safePad * 2
  const output = Buffer.alloc(outW * outH * 4, 255)
  for (let y = 0; y < scaledH; y++) {
    const dstRow = (y + safePad) * outW + safePad
    const srcRow = y * scaledW
    for (let x = 0; x < scaledW; x++) {
      const value = resized[srcRow + x]
      const offset = (dstRow + x) * 4
      output[offset] = value
      output[offset + 1] = value
      output[offset + 2] = value
      output[offset + 3] = 255
    }
  }
  return { bgra: output, width: outW, height: outH, pad: safePad, scale }
}

/**
 * Isolates bright low-saturation white/cream card titles while suppressing vivid Prismatic
 * rainbow shimmer (high RGB chroma), then outputs black-on-white 2x padded pixels for OCR.
 */
export function preprocessChromaSuppressedDarkOnWhiteBgra(
  bgra: Buffer,
  width: number,
  height: number,
  scale = 2,
  pad = 24
): { bgra: Buffer; width: number; height: number; pad: number; scale: number } {
  const count = width * height
  const score = new Uint8Array(count)
  for (let pixel = 0; pixel < count; pixel++) {
    const offset = pixel * 4
    const b = bgra[offset]
    const g = bgra[offset + 1]
    const r = bgra[offset + 2]
    const luma = b * 0.114 + g * 0.587 + r * 0.299
    const maxC = Math.max(r, g, b)
    const minC = Math.min(r, g, b)
    const chroma = maxC - minC
    score[pixel] = Math.max(0, Math.min(255, Math.round(luma - chroma * 0.55)))
  }
  const sorted = [...score].sort((a, b) => a - b)
  const at = (ratio: number): number =>
    sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * ratio))]
  const p2 = at(0.02)
  const p65 = at(0.65)
  const p98 = at(0.98)
  const pPeak = at(0.996)
  const contrastSpan = Math.max(1, Math.max(p98, pPeak) - p2)
  const bgCut =
    pPeak - p65 >= 16
      ? Math.min(pPeak - 16, Math.max(p65 + 14, p2 + contrastSpan * 0.42))
      : p2 + contrastSpan * 0.35
  const fgSpan = Math.max(1, pPeak - bgCut)

  const inverted = new Uint8Array(count)
  for (let i = 0; i < count; i++) {
    const v = score[i]
    if (v <= bgCut) {
      inverted[i] = 255
    } else {
      const t = Math.min(1, (v - bgCut) / fgSpan)
      inverted[i] = Math.max(0, Math.min(255, Math.round((1 - t) * 255)))
    }
  }

  const scaledW = Math.max(1, Math.round(width * scale))
  const scaledH = Math.max(1, Math.round(height * scale))
  const resized = resizeGrayBilinear(inverted, width, height, scaledW, scaledH)
  const safePad = Math.max(0, Math.round(pad))
  const outW = scaledW + safePad * 2
  const outH = scaledH + safePad * 2
  const output = Buffer.alloc(outW * outH * 4, 255)
  for (let y = 0; y < scaledH; y++) {
    const dstRow = (y + safePad) * outW + safePad
    const srcRow = y * scaledW
    for (let x = 0; x < scaledW; x++) {
      const value = resized[srcRow + x]
      const offset = (dstRow + x) * 4
      output[offset] = value
      output[offset + 1] = value
      output[offset + 2] = value
      output[offset + 3] = 255
    }
  }
  return { bgra: output, width: outW, height: outH, pad: safePad, scale }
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
