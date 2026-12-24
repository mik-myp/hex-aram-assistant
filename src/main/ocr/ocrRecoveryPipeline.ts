import { nativeImage } from 'electron'
import { matchAugmentsFromOcrText } from '@shared/pinyin'
import type { AugmentMeta, AugmentOfferSlotIndex, WindowBoundsRect } from '@shared/types'
import { cropBgraSubRegion } from './win32ScreenCapture'
import {
  createOcrSlotRecoveryPlan,
  DEFAULT_OCR_ALIASES,
  normalizeOcrAlias,
  preprocessRecoveryBgra,
  upscaleBgra2x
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

function enrichSingleSlotPass(
  pass: ParsedOcrPass,
  targetSlot: AugmentOfferSlotIndex,
  augments: Record<string, AugmentMeta>,
  usedIds: ReadonlySet<string>
): ParsedOcrPass {
  const existingId = pass.slotMap.get(targetSlot)
  if (existingId && !usedIds.has(existingId)) return pass
  if (pass.rawLines.length === 0) return pass

  const normalizedLines = pass.rawLines.map((line) => normalizeOcrAlias(line, DEFAULT_OCR_ALIASES))
  const joined = normalizedLines.join('')
  const direct = matchAugmentsFromOcrText(
    joined ? [joined, ...normalizedLines] : normalizedLines,
    augments,
    2,
    { singleSlotRecovery: true }
  )
  const directId = direct.matchedIds.find((id) => !usedIds.has(id))
  if (!directId) return pass
  const nextSlotMap = new Map(pass.slotMap)
  nextSlotMap.set(targetSlot, directId)
  return {
    ...pass,
    matchedIds: [...new Set([...pass.matchedIds, directId])],
    slotMap: nextSlotMap,
    avgConf: Math.max(pass.avgConf, direct.confidence)
  }
}

function formatRawSnippet(lines: readonly string[]): string {
  return lines
    .map((line) => line.replace(/[\r\n\t"]+/g, ' ').trim())
    .filter(Boolean)
    .join('|')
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

  const runRawUpscaledRect = async (rect: WindowBoundsRect): Promise<ParsedOcrPass | null> => {
    const sub = cropBgraSubRegion(
      params.bandBgra,
      params.bandRect.width,
      params.bandRect.height,
      rect.x - params.bandRect.x,
      rect.y - params.bandRect.y,
      rect.width,
      rect.height
    )
    if (!sub) return null
    const rawUpscaled = upscaleBgra2x(sub.bgra, sub.width, sub.height)
    const rawGeometry = {
      stripOriginX: rect.x,
      stripScale: rawUpscaled.width / Math.max(1, sub.width),
      gameW: params.gameW,
      gameH: params.gameH
    }
    return runSingleCropOcr(rawUpscaled.bgra, rawUpscaled.width, rawUpscaled.height, rawGeometry)
  }

  for (let i = 0; i < plan.missingSlots.length; i++) {
    const rect = plan.titleRects[i]
    const upperRect = plan.upperTitleRects[i]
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
    const targetSlot = plan.missingSlots[i]
    const usedIds = new Set(recovered.slotMap.values())
    const enhanced = preprocessRecoveryBgra(crop.bgra, crop.width, crop.height)
    const geometry = {
      stripOriginX: rect.x,
      stripScale: enhanced.width / crop.width,
      gameW: params.gameW,
      gameH: params.gameH
    }

    const rawSnippets: string[] = []
    const recordRaw = (lines: readonly string[]): void => {
      const s = formatRawSnippet(lines)
      if (s && !rawSnippets.includes(s)) rawSnippets.push(s)
    }

    // Attempt 1: Contrast-stretched grayscale 1.5x over full expanded title band (0.350H..0.442H).
    let candidate = enrichSingleSlotPass(
      await runSingleCropOcr(enhanced.bgra, enhanced.width, enhanced.height, geometry),
      targetSlot,
      params.augments,
      usedIds
    )
    recordRaw(candidate.rawLines)

    // Attempt 2: Always retry raw 2x color crop whenever Attempt 1 failed to match an augment
    // (even when rawLines was non-empty junk like a "[伤害]" badge pill below the title).
    if (!candidate.slotMap.has(targetSlot)) {
      const rawFull = await runRawUpscaledRect(rect)
      if (rawFull) {
        const enrichedFull = enrichSingleSlotPass(rawFull, targetSlot, params.augments, usedIds)
        recordRaw(enrichedFull.rawLines)
        if (enrichedFull.slotMap.has(targetSlot)) candidate = enrichedFull
      }
    }

    // Attempt 3: Isolate the upper title band (0.350H..0.412H) at 2x raw color so bright category
    // pills ("[伤害]") below the title cannot hijack WinRT line segmentation away from 2-char titles.
    if (!candidate.slotMap.has(targetSlot) && upperRect) {
      const rawUpper = await runRawUpscaledRect(upperRect)
      if (rawUpper) {
        const enrichedUpper = enrichSingleSlotPass(rawUpper, targetSlot, params.augments, usedIds)
        recordRaw(enrichedUpper.rawLines)
        if (enrichedUpper.slotMap.has(targetSlot)) candidate = enrichedUpper
      }
    }

    if (!candidate.slotMap.has(targetSlot)) {
      missedSlotRaw[targetSlot] = rawSnippets.join(' / ').slice(0, 64)
    }
    recovered = combinePasses(recovered, candidate, params.totalSlots)
    if (recovered.matchedIds.length >= params.totalSlots) break
  }
  return Object.keys(missedSlotRaw).length > 0 ? { ...recovered, missedSlotRaw } : recovered
}
