import { nativeImage } from 'electron'
import { matchAugmentsFromOcrText, normalizeChineseText } from '@shared/pinyin'
import type { AugmentMeta, AugmentOfferSlotIndex, WindowBoundsRect } from '@shared/types'
import { cropBgraSubRegion } from './win32ScreenCapture'
import {
  createOcrSlotRecoveryPlan,
  DEFAULT_OCR_ALIASES,
  normalizeOcrAlias,
  preprocessChromaSuppressedDarkOnWhiteBgra,
  preprocessInvertedDarkOnWhiteBgra,
  preprocessRecoveryBgra,
  upscaleBgra2x
} from './ocrSlotRecovery'
import type { ParsedOcrPass } from './ocrColumnMatcher'

export interface SlotIconCandidateHint {
  score: number
  candidateIds: readonly string[]
}

export interface OcrRecoveryParams {
  bandBgra: Buffer
  bandRect: { x: number; y: number; width: number; height: number }
  gameW: number
  gameH: number
  totalSlots: 3 | 4
  current: ParsedOcrPass
  augments: Record<string, AugmentMeta>
  slotIconCandidates?: ReadonlyMap<AugmentOfferSlotIndex, SlotIconCandidateHint>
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
    geom: { stripOriginX: number; stripScale: number; gameW: number; gameH: number },
    allowAutoTesseractRescue?: boolean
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

const GENERIC_TAG_PILL_WORDS = new Set([
  '伤害',
  '伤宝',
  '作宝',
  '治疗',
  '护盾',
  '坦克',
  '暴击',
  '冷却',
  '攻速',
  '移动',
  '法力',
  '生命',
  '普攻',
  '特效',
  '防御',
  '增益',
  '控制',
  '经济',
  '综合',
  '辅助',
  '功能',
  '通用',
  '混合',
  '召唤',
  '攻击',
  '法术'
])

/**
 * When shared official icons already narrowed a slot to 2-4 high-confidence candidates
 * (e.g. "溢流" vs "虚幻武器" at score>=0.80), a single uniquely-owned Chinese title character
 * cleanly disambiguates them without opening false positives across the full 260-augment catalog.
 */
function disambiguateByIconCandidates(
  normalizedLines: readonly string[],
  iconHint: SlotIconCandidateHint | undefined,
  augments: Record<string, AugmentMeta>,
  usedIds: ReadonlySet<string>
): string | undefined {
  if (!iconHint || iconHint.score < 0.8) return undefined
  const remaining = iconHint.candidateIds.filter((id) => !usedIds.has(id) && Boolean(augments[id]))
  if (remaining.length === 1) return remaining[0]
  if (remaining.length < 2 || remaining.length > 4) return undefined

  const candidateChars = remaining.map((id) => ({
    id,
    chars: new Set([...normalizeChineseText(augments[id]?.name ?? '')])
  }))

  const observedChars = new Set<string>()
  for (const rawLine of normalizedLines) {
    const clean = normalizeChineseText(rawLine)
    if (!clean || GENERIC_TAG_PILL_WORDS.has(clean)) continue
    for (const ch of clean) observedChars.add(ch)
  }
  if (observedChars.size === 0) return undefined

  const matchedCandidates = new Set<string>()
  for (const ch of observedChars) {
    const owners = candidateChars.filter((entry) => entry.chars.has(ch))
    if (owners.length === 1) matchedCandidates.add(owners[0].id)
  }
  return matchedCandidates.size === 1 ? [...matchedCandidates][0] : undefined
}

function enrichSingleSlotPass(
  pass: ParsedOcrPass,
  targetSlot: AugmentOfferSlotIndex,
  augments: Record<string, AugmentMeta>,
  usedIds: ReadonlySet<string>,
  iconHint?: SlotIconCandidateHint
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
  const directId =
    direct.matchedIds.find((id) => !usedIds.has(id)) ??
    disambiguateByIconCandidates(normalizedLines, iconHint, augments, usedIds)
  if (!directId) return pass
  const nextSlotMap = new Map(pass.slotMap)
  nextSlotMap.set(targetSlot, directId)
  return {
    ...pass,
    matchedIds: [...new Set([...pass.matchedIds, directId])],
    slotMap: nextSlotMap,
    avgConf: Math.max(pass.avgConf, direct.matchedIds.includes(directId) ? direct.confidence : 0.84)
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
    geom: { stripOriginX: number; stripScale: number; gameW: number; gameH: number },
    allowAutoTesseractRescue = false
  ): Promise<ParsedOcrPass> =>
    params.runOcrBgra
      ? params.runOcrBgra(bgraBuf, w, h, params.augments, geom, allowAutoTesseractRescue)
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

  const runInvertedRect = async (
    rect: WindowBoundsRect,
    allowAutoTesseractRescue = false,
    chromaSuppressed = false
  ): Promise<ParsedOcrPass | null> => {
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
    const inv = chromaSuppressed
      ? preprocessChromaSuppressedDarkOnWhiteBgra(sub.bgra, sub.width, sub.height, 2, 24)
      : preprocessInvertedDarkOnWhiteBgra(sub.bgra, sub.width, sub.height, 2, 24)
    const invGeometry = {
      stripOriginX: rect.x - inv.pad / inv.scale,
      stripScale: inv.scale,
      gameW: params.gameW,
      gameH: params.gameH
    }
    return runSingleCropOcr(inv.bgra, inv.width, inv.height, invGeometry, allowAutoTesseractRescue)
  }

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
    const innerRect = plan.innerTitleRects[i]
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
    const iconHint = params.slotIconCandidates?.get(targetSlot)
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
      usedIds,
      iconHint
    )
    recordRaw(candidate.rawLines)

    // Attempt 2: Dark-on-white inverted + 24px white-padded 2x over inner upper title band
    // (0.362H..0.414H, inner 80% card width): strips ornate "|" borders, icon bottom, and "[伤害]"
    // pill so WinRT/Tesseract read isolated 2-char titles like "溢流" / "夜狩" as clean print.
    if (!candidate.slotMap.has(targetSlot) && upperRect) {
      const invUpper = await runInvertedRect(upperRect, Boolean(iconHint && iconHint.score >= 0.8))
      if (invUpper) {
        const enrichedInvUpper = enrichSingleSlotPass(
          invUpper,
          targetSlot,
          params.augments,
          usedIds,
          iconHint
        )
        recordRaw(enrichedInvUpper.rawLines)
        if (enrichedInvUpper.slotMap.has(targetSlot)) candidate = enrichedInvUpper
      }
    }

    // Attempt 3: Chroma-suppressed dark-on-white 2x over inner upper title band to strip vivid
    // Prismatic rainbow shimmer behind white title strokes; allow cooldown-gated Tesseract rescue
    // whenever other slots already proved an augment offer is on screen.
    if (!candidate.slotMap.has(targetSlot) && upperRect) {
      const allowSlotTesseractRescue = recovered.slotMap.size >= 1
      const chromaUpper = await runInvertedRect(upperRect, allowSlotTesseractRescue, true)
      if (chromaUpper) {
        const enrichedChroma = enrichSingleSlotPass(
          chromaUpper,
          targetSlot,
          params.augments,
          usedIds,
          iconHint
        )
        recordRaw(enrichedChroma.rawLines)
        if (enrichedChroma.slotMap.has(targetSlot)) candidate = enrichedChroma
      }
    }

    // Attempt 4: Dark-on-white inverted + white-padded 2x over inner full title band
    // (0.366H..0.436H, inner 80% card width) for 16:9 / 16:10 / 2-line wrapped titles.
    if (!candidate.slotMap.has(targetSlot) && innerRect) {
      const invFull = await runInvertedRect(innerRect)
      if (invFull) {
        const enrichedInvFull = enrichSingleSlotPass(
          invFull,
          targetSlot,
          params.augments,
          usedIds,
          iconHint
        )
        recordRaw(enrichedInvFull.rawLines)
        if (enrichedInvFull.slotMap.has(targetSlot)) candidate = enrichedInvFull
      }
    }

    // Attempt 5: Raw 2x color fallback on clean inner upper title band.
    if (!candidate.slotMap.has(targetSlot) && upperRect) {
      const rawUpper = await runRawUpscaledRect(upperRect)
      if (rawUpper) {
        const enrichedUpper = enrichSingleSlotPass(
          rawUpper,
          targetSlot,
          params.augments,
          usedIds,
          iconHint
        )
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
