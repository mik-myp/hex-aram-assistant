import { nativeImage } from 'electron'
import { matchAugmentsFromOcrText } from '@shared/pinyin'
import type { AugmentMeta } from '@shared/types'
import { cropBgraSubRegion } from './win32ScreenCapture'
import {
  createOcrSlotRecoveryPlan,
  DEFAULT_OCR_ALIASES,
  normalizeOcrAlias,
  preprocessRecoveryBgra
} from './ocrSlotRecovery'
import type { ParsedOcrPass } from './ocrColumnMatcher'

export interface OcrRecoveryParams {
  bandBgra: Buffer
  bandRect: { x: number; y: number; width: number; height: number }
  gameW: number
  gameH: number
  totalSlots: 3 | 4
  current: ParsedOcrPass
  augments: Record<string, AugmentMeta>
  runOcr: (
    png: Buffer,
    stripWidth: number,
    augments: Record<string, AugmentMeta>,
    geom: { stripOriginX: number; stripScale: number; gameW: number; gameH: number }
  ) => Promise<ParsedOcrPass>
  runOcrBgra?: (
    bgra: Buffer,
    width: number,
    height: number,
    augments: Record<string, AugmentMeta>,
    geom: { stripOriginX: number; stripScale: number; gameW: number; gameH: number }
  ) => Promise<ParsedOcrPass>
}

function combinePasses(
  base: ParsedOcrPass,
  extra: ParsedOcrPass,
  totalSlots: 3 | 4
): ParsedOcrPass {
  const slotMap = new Map(base.slotMap)
  for (let slot = 0; slot < totalSlots; slot++) {
    const index = slot as 0 | 1 | 2 | 3
    const id = extra.slotMap.get(index)
    if (id && !slotMap.has(index) && ![...slotMap.values()].includes(id)) slotMap.set(index, id)
  }
  const matchedIds: string[] = []
  let confidenceSum = 0
  for (let slot = 0; slot < totalSlots; slot++) {
    const id = slotMap.get(slot as 0 | 1 | 2 | 3)
    if (!id) continue
    matchedIds.push(id)
    confidenceSum +=
      slotMap.get(slot as 0 | 1 | 2 | 3) === base.slotMap.get(slot as 0 | 1 | 2 | 3)
        ? base.avgConf
        : extra.avgConf
  }
  return {
    matchedIds,
    slotMap,
    totalSlots,
    rawLines: [...base.rawLines, ...extra.rawLines].slice(0, 12),
    avgConf: matchedIds.length ? Number((confidenceSum / matchedIds.length).toFixed(3)) : 0
  }
}

/** OCR only the missing title boxes; this keeps the recovery pass bounded to one or two cards. */
export async function recoverMissingOcrSlots(params: OcrRecoveryParams): Promise<ParsedOcrPass> {
  const matchedSlots = [...params.current.slotMap.keys()]
  const plan = createOcrSlotRecoveryPlan(
    params.totalSlots,
    matchedSlots,
    params.gameW,
    params.gameH
  )
  let recovered = params.current
  const missedSlotRaw: Partial<Record<0 | 1 | 2 | 3, string>> = {}
  for (let i = 0; i < plan.missingSlots.length; i++) {
    const rect = plan.titleRects[i]
    const crop = cropBgraSubRegion(
      params.bandBgra,
      params.bandRect.width,
      params.bandRect.height,
      rect.x - params.bandRect.x,
      rect.y - params.bandRect.y,
      rect.width,
      rect.height
    )
    if (!crop) continue
    const enhanced = preprocessRecoveryBgra(crop.bgra, crop.width, crop.height)
    const scale = enhanced.width / crop.width
    const width = enhanced.width
    const geometry = {
      stripOriginX: rect.x,
      stripScale: scale,
      gameW: params.gameW,
      gameH: params.gameH
    }
    const targetSlot = plan.missingSlots[i]
    const runSingleCropOcr = async (
      bgraBuf: Buffer,
      w: number,
      h: number,
      geom: { stripOriginX: number; stripScale: number; gameW: number; gameH: number }
    ): Promise<ParsedOcrPass> =>
      params.runOcrBgra
        ? params.runOcrBgra(bgraBuf, w, h, params.augments, geom)
        : params.runOcr(
            nativeImage
              .createFromBitmap(bgraBuf, {
                width: w,
                height: h
              })
              .toPNG(),
            w,
            params.augments,
            geom
          )

    let pass = await runSingleCropOcr(enhanced.bgra, width, enhanced.height, geometry)
    // If grayscale contrast stretching washed out thin strokes on gold/glow titles, retry once on raw 2x color crop.
    if (!pass.slotMap.has(targetSlot) && pass.rawLines.length === 0) {
      const rawUpscaled = nativeImage
        .createFromBitmap(crop.bgra, { width: crop.width, height: crop.height })
        .resize({ width: crop.width * 2, height: crop.height * 2, quality: 'good' })
      const rawSize = rawUpscaled.getSize()
      const rawGeometry = {
        stripOriginX: rect.x,
        stripScale: rawSize.width / Math.max(1, crop.width),
        gameW: params.gameW,
        gameH: params.gameH
      }
      const rawPass = await runSingleCropOcr(
        rawUpscaled.toBitmap(),
        rawSize.width,
        rawSize.height,
        rawGeometry
      )
      if (rawPass.slotMap.has(targetSlot) || rawPass.rawLines.length > 0) {
        pass = rawPass
      }
    }
    let enrichedPass = pass
    if (!pass.slotMap.has(targetSlot) && pass.rawLines.length > 0) {
      const normalizedLines = pass.rawLines.map((line) =>
        normalizeOcrAlias(line, DEFAULT_OCR_ALIASES)
      )
      const joined = normalizedLines.join('')
      const direct = matchAugmentsFromOcrText(
        joined ? [joined, ...normalizedLines] : normalizedLines,
        params.augments,
        1,
        { singleSlotRecovery: true }
      )
      const directId = direct.matchedIds[0]
      if (directId) {
        const nextSlotMap = new Map(pass.slotMap)
        nextSlotMap.set(targetSlot, directId)
        enrichedPass = {
          ...pass,
          matchedIds: [...new Set([...pass.matchedIds, directId])],
          slotMap: nextSlotMap,
          avgConf: Math.max(pass.avgConf, direct.confidence)
        }
      }
    }
    if (!enrichedPass.slotMap.has(targetSlot)) {
      const rawSnippet = pass.rawLines
        .map((line) => line.replace(/[\r\n\t"]+/g, ' ').trim())
        .filter(Boolean)
        .join('|')
        .slice(0, 48)
      missedSlotRaw[targetSlot] = rawSnippet
    }
    recovered = combinePasses(recovered, enrichedPass, params.totalSlots)
    if (recovered.matchedIds.length >= params.totalSlots) break
  }
  return Object.keys(missedSlotRaw).length > 0 ? { ...recovered, missedSlotRaw } : recovered
}
