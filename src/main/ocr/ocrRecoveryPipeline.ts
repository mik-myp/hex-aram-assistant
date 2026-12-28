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

export interface CapturedSlotRegion {
  bgra: Buffer
  width: number
  height: number
  release?: () => void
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
  captureSlotRegion?: (rect: WindowBoundsRect) => CapturedSlotRegion | null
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

const ICON_CANDIDATE_CONFUSABLE_CHARS: Readonly<Record<string, string>> = {
  亿: '溢',
  益: '溢',
  液: '溢',
  守: '狩',
  红: '虹'
}

const RIOT_DESC_KEYWORD_REPLACEMENTS: ReadonlyArray<readonly [RegExp, string]> = [
  [/\{\{\s*Item_Keyword_OnHit\s*\}\}/gi, '攻击特效'],
  [/\{\{[^}]+\}\}/g, ''],
  [/(?:棱彩|黄金|白银)阶海斗专属强化符文/g, '']
]

function extractChineseBigrams(text: string): Set<string> {
  const clean = normalizeChineseText(text)
  const bigrams = new Set<string>()
  for (let i = 0; i + 1 < clean.length; i++) {
    bigrams.add(clean.slice(i, i + 2))
  }
  return bigrams
}

function cleanAugmentDescription(desc: string): string {
  let out = desc
  for (const [pattern, replacement] of RIOT_DESC_KEYWORD_REPLACEMENTS) {
    out = out.replace(pattern, replacement)
  }
  return out
}

/**
 * Disambiguates a shared-icon augment slot using OCR text read from its card description body
 * (e.g. "溢流" vs "虚幻武器" / "活力焕发" / "魔法飞弹" when the 2-char title returns empty).
 * Restricted strictly to high-confidence shared-icon candidates so false positives cannot occur.
 */
export function disambiguateByDescriptionText(
  rawLines: readonly string[],
  iconHint: SlotIconCandidateHint | undefined,
  augments: Record<string, AugmentMeta>,
  usedIds: ReadonlySet<string>
): string | undefined {
  if (!iconHint || iconHint.score < 0.8 || rawLines.length === 0) return undefined
  const remaining = iconHint.candidateIds.filter((id) => !usedIds.has(id) && Boolean(augments[id]))
  if (remaining.length === 1) return remaining[0]
  if (remaining.length < 2 || remaining.length > 14) return undefined

  const observedText = normalizeChineseText(rawLines.join(''))
  if (observedText.length < 2) return undefined
  const observedBigrams = extractChineseBigrams(observedText)
  if (observedBigrams.size === 0) return undefined

  const candidateBigrams = remaining.map((id) => {
    const aug = augments[id]
    const desc = cleanAugmentDescription(aug?.desc ?? '')
    return {
      id,
      bigrams: extractChineseBigrams(`${aug?.name ?? ''}${desc}`)
    }
  })

  const docFreq = new Map<string, number>()
  for (const entry of candidateBigrams) {
    for (const bg of entry.bigrams) {
      docFreq.set(bg, (docFreq.get(bg) ?? 0) + 1)
    }
  }

  const maxSharedOwners = Math.max(1, Math.floor(remaining.length / 2))
  const scored = candidateBigrams
    .map((entry) => {
      let score = 0
      for (const bg of observedBigrams) {
        if (!entry.bigrams.has(bg)) continue
        const owners = docFreq.get(bg) ?? remaining.length
        if (owners === 1) score += 2
        else if (owners <= maxSharedOwners) score += 1
      }
      return { id: entry.id, score }
    })
    .sort((a, b) => b.score - a.score)

  const top = scored[0]
  const second = scored[1]
  if (!top || top.score < 2) return undefined
  if (second && top.score < second.score + 2) return undefined
  return top.id
}

/**
 * When shared official icons already narrowed a slot to 2-14 high-confidence candidates
 * (e.g. "溢流" vs "虚幻武器" at score>=0.80), a single uniquely-owned Chinese title character
 * cleanly disambiguates them without opening false positives across the full 260-augment catalog.
 */
export function disambiguateByIconCandidates(
  normalizedLines: readonly string[],
  iconHint: SlotIconCandidateHint | undefined,
  augments: Record<string, AugmentMeta>,
  usedIds: ReadonlySet<string>
): string | undefined {
  if (!iconHint || iconHint.score < 0.8) return undefined
  const remaining = iconHint.candidateIds.filter((id) => !usedIds.has(id) && Boolean(augments[id]))
  if (remaining.length === 1) return remaining[0]
  if (remaining.length < 2 || remaining.length > 14) return undefined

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
  if (matchedCandidates.size === 1) {
    const id = [...matchedCandidates][0]
    const title = candidateChars.find((row) => row.id === id)!
    // One generic glyph (e.g. 法 from a description under 大法师) is not a title.
    if (title.chars.size >= 3 && [...observedChars].filter((c) => title.chars.has(c)).length < 2)
      return undefined
    return id
  }
  if (matchedCandidates.size > 1) return undefined

  // Targeted confusable fallback strictly inside the high-confidence shared-icon candidate set
  // (e.g. WinRT reading "溢流" as "亿" when icon matched 1311|1029|1067|1133@0.96).
  const confusableMatches = new Set<string>()
  for (const ch of observedChars) {
    const mapped = ICON_CANDIDATE_CONFUSABLE_CHARS[ch]
    if (!mapped) continue
    const owners = candidateChars.filter((entry) => entry.chars.has(mapped))
    if (owners.length === 1) confusableMatches.add(owners[0].id)
  }
  return confusableMatches.size === 1 ? [...confusableMatches][0] : undefined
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
    const centerRect = plan.centerTitleRects[i]
    const innerRect = plan.innerTitleRects[i]
    const descRect = plan.descriptionRects[i]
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

    // Attempt 2b: Tight center-cropped dark-on-white 2x (inner 54% width) so sparse 2-char
    // centered titles ("溢流", "夜狩", "快步") have >=2x higher text pixel density for WinRT.
    if (!candidate.slotMap.has(targetSlot) && centerRect) {
      const invCenter = await runInvertedRect(centerRect, false)
      if (invCenter) {
        const enrichedCenter = enrichSingleSlotPass(
          invCenter,
          targetSlot,
          params.augments,
          usedIds,
          iconHint
        )
        recordRaw(enrichedCenter.rawLines)
        if (enrichedCenter.slotMap.has(targetSlot)) candidate = enrichedCenter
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

    // Attempt 6 (On-Demand Shared-Icon Silver Bullet): Only when title OCR still missed AND
    // icon matching already narrowed this slot to 2..14 high-confidence candidates, capture just
    // this card's description body (~2ms GDI) and disambiguate by distinctive description bigrams.
    if (
      !candidate.slotMap.has(targetSlot) &&
      iconHint &&
      iconHint.score >= 0.8 &&
      iconHint.candidateIds.length >= 2 &&
      params.captureSlotRegion &&
      descRect
    ) {
      const descCapture = params.captureSlotRegion(descRect)
      if (descCapture) {
        try {
          const invDesc = preprocessInvertedDarkOnWhiteBgra(
            descCapture.bgra,
            descCapture.width,
            descCapture.height,
            1.5,
            16
          )
          const descGeom = {
            stripOriginX: descRect.x - invDesc.pad / invDesc.scale,
            stripScale: invDesc.scale,
            gameW: params.gameW,
            gameH: params.gameH
          }
          let descPass = await runSingleCropOcr(
            invDesc.bgra,
            invDesc.width,
            invDesc.height,
            descGeom,
            false
          )
          let descMatchedId = disambiguateByDescriptionText(
            descPass.rawLines,
            iconHint,
            params.augments,
            usedIds
          )
          if (!descMatchedId && descPass.rawLines.length === 0) {
            const rawDescPass = await runSingleCropOcr(
              descCapture.bgra,
              descCapture.width,
              descCapture.height,
              {
                stripOriginX: descRect.x,
                stripScale: 1,
                gameW: params.gameW,
                gameH: params.gameH
              },
              false
            )
            descPass = rawDescPass
            descMatchedId = disambiguateByDescriptionText(
              rawDescPass.rawLines,
              iconHint,
              params.augments,
              usedIds
            )
          }
          if (descMatchedId) {
            const nextSlotMap = new Map(candidate.slotMap)
            nextSlotMap.set(targetSlot, descMatchedId)
            candidate = {
              ...candidate,
              matchedIds: [...new Set([...candidate.matchedIds, descMatchedId])],
              slotMap: nextSlotMap,
              rawLines: [...candidate.rawLines, ...descPass.rawLines].slice(0, 12),
              avgConf: Math.max(candidate.avgConf, Math.min(0.95, iconHint.score))
            }
          }
        } finally {
          descCapture.release?.()
        }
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
