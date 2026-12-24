import {
  matchIconSlotFromBuffer,
  probeKnownIconAlignment,
  scanIconSlotCandidates,
  type CompiledIconTemplate,
  type IconCoarseScan,
  type IconSlotMatchResult,
  type KnownIconAlignmentProbe
} from '@shared/iconMatcher'
import { computeGameAugmentCardBoxesForCount } from '@shared/layoutGeometry'
import type { AugmentMeta, AugmentOfferSlotIndex, AugmentRarity } from '@shared/types'
import { getCompiledIconTemplates } from './iconFingerprintStore'
import type { ParsedOcrPass } from './winrtOcrAdapter'

export interface IconBandMatchPass {
  slotMatches: Map<AugmentOfferSlotIndex, IconSlotMatchResult>
  totalSlots: 2 | 3 | 4
  confidentCount: number
  matchedIds: string[]
  avgScore: number
  bestScore: number
  hasCardEvidence: boolean
  elapsedMs: number
}

export type IconOcrMergedPass = ParsedOcrPass & { ocrSlotCount: number; iconFilledCount: number }

interface LayoutMatchPass extends Omit<IconBandMatchPass, 'elapsedMs'> {}

interface LocalIconRect {
  slotIndex: AugmentOfferSlotIndex
  rect: { x: number; y: number; width: number; height: number }
}

function makeLocalRects(
  bandW: number,
  bandH: number,
  bandOffsetX: number,
  bandOffsetY: number,
  gameW: number,
  gameH: number,
  cardCount: 3 | 4
): LocalIconRect[] {
  return computeGameAugmentCardBoxesForCount(gameW, gameH, cardCount)
    .filter((box) => {
      const { x, y, width, height } = box.iconRect
      return (
        x >= bandOffsetX - 10 &&
        y >= bandOffsetY - 10 &&
        x + width <= bandOffsetX + bandW + 10 &&
        y + height <= bandOffsetY + bandH + 10
      )
    })
    .map((box) => ({
      slotIndex: box.slotIndex,
      rect: {
        x: box.iconRect.x - bandOffsetX,
        y: box.iconRect.y - bandOffsetY,
        width: box.iconRect.width,
        height: box.iconRect.height
      }
    }))
}

function emptyLayoutPass(cardCount: 3 | 4): LayoutMatchPass {
  return {
    slotMatches: new Map(),
    totalSlots: cardCount,
    confidentCount: 0,
    matchedIds: [],
    avgScore: 0,
    bestScore: 0,
    hasCardEvidence: false
  }
}

export interface IconRecoveryConstraints {
  excludeIds?: ReadonlySet<string>
  strictRarity?: AugmentRarity
}

/** Infers the shared offer tier when >=2 already-matched slots agree on the exact same rarity. */
export function inferConfirmedOfferRarity(
  slotMap: ReadonlyMap<AugmentOfferSlotIndex, string>,
  augments: Record<string, AugmentMeta>
): AugmentRarity | undefined {
  if (slotMap.size < 2) return undefined
  const rarities = new Set<AugmentRarity>()
  for (const id of slotMap.values()) {
    const rarity = augments[id]?.rarity
    if (!rarity) return undefined
    rarities.add(rarity)
  }
  return rarities.size === 1 ? [...rarities][0] : undefined
}

function layoutPassFromScans(
  rects: LocalIconRect[],
  scans: Map<AugmentOfferSlotIndex, IconCoarseScan>,
  templates: CompiledIconTemplate[],
  cardCount: 3 | 4,
  augments: Record<string, AugmentMeta>,
  bgra: Uint8Array,
  bandW: number,
  bandH: number,
  isBgra: boolean,
  recoverySlots: readonly number[],
  constraints?: IconRecoveryConstraints
): LayoutMatchPass {
  const out = emptyLayoutPass(cardCount)
  for (const { slotIndex, rect } of rects) {
    const scan = scans.get(slotIndex)
    if (!scan || scan.contrast < 14 || scan.bestScore < 0.2) continue
    const isRecoverySlot = recoverySlots.includes(slotIndex)
    const hit = matchIconSlotFromBuffer(bgra, bandW, bandH, rect, templates, isBgra, undefined, {
      coarseScan: scan,
      exhaustive: isRecoverySlot,
      offsetRatio: isRecoverySlot ? 0.075 : 0.055,
      scales: isRecoverySlot ? [0.64, 0.72, 0.82, 0.92, 1.02] : undefined,
      excludeIds: isRecoverySlot ? constraints?.excludeIds : undefined,
      strictRarity: isRecoverySlot ? constraints?.strictRarity : undefined
    })
    if (hit && hit.score >= 0.62) out.slotMatches.set(slotIndex, hit)
  }
  if (!constraints?.strictRarity) {
    refineRarityConsensus(
      out,
      rects,
      scans,
      templates,
      augments,
      bgra,
      bandW,
      bandH,
      isBgra,
      recoverySlots
    )
  }
  removeDuplicateMatches(out.slotMatches)
  finishLayoutScores(out, scans)
  return out
}

function refineRarityConsensus(
  out: LayoutMatchPass,
  rects: LocalIconRect[],
  scans: Map<AugmentOfferSlotIndex, IconCoarseScan>,
  templates: CompiledIconTemplate[],
  augments: Record<string, AugmentMeta>,
  bgra: Uint8Array,
  bandW: number,
  bandH: number,
  isBgra: boolean,
  recoverySlots: readonly number[]
): void {
  const rarityCounts = new Map<AugmentRarity, number>()
  for (const hit of out.slotMatches.values()) {
    if (!hit.confident) continue
    const rarity = augments[hit.augmentId]?.rarity
    if (rarity) rarityCounts.set(rarity, (rarityCounts.get(rarity) ?? 0) + 1)
  }
  const majorityRarity = [...rarityCounts.entries()].find(([, count]) => count >= 2)?.[0]
  if (!majorityRarity) return
  for (const { slotIndex, rect } of rects) {
    if (out.slotMatches.get(slotIndex)?.confident) continue
    const scan = scans.get(slotIndex)
    if (!scan) continue
    const hit = matchIconSlotFromBuffer(
      bgra,
      bandW,
      bandH,
      rect,
      templates,
      isBgra,
      majorityRarity,
      {
        coarseScan: scan,
        exhaustive: recoverySlots.includes(slotIndex),
        offsetRatio: recoverySlots.includes(slotIndex) ? 0.075 : 0.055,
        scales: recoverySlots.includes(slotIndex) ? [0.64, 0.72, 0.82, 0.92, 1.02] : undefined
      }
    )
    const current = out.slotMatches.get(slotIndex)
    if (hit && hit.score >= 0.62 && (!current || hit.score > current.score)) {
      out.slotMatches.set(slotIndex, hit)
    }
  }
}

function removeDuplicateMatches(
  slotMatches: Map<AugmentOfferSlotIndex, IconSlotMatchResult>
): void {
  const bestById = new Map<
    string,
    { slotIndex: AugmentOfferSlotIndex; score: number; confident: boolean }
  >()
  for (const [slotIndex, match] of slotMatches) {
    const previous = bestById.get(match.augmentId)
    if (!previous) {
      bestById.set(match.augmentId, { slotIndex, score: match.score, confident: match.confident })
      continue
    }
    if (
      (match.confident && !previous.confident) ||
      (match.confident === previous.confident && match.score > previous.score)
    ) {
      slotMatches.delete(previous.slotIndex)
      bestById.set(match.augmentId, { slotIndex, score: match.score, confident: match.confident })
    } else {
      slotMatches.delete(slotIndex)
    }
  }
}

export function resolveIconLayoutBestScore(
  slotMatches: ReadonlyMap<AugmentOfferSlotIndex, IconSlotMatchResult>,
  scans: ReadonlyMap<AugmentOfferSlotIndex, IconCoarseScan>
): number {
  const templateScores = [...slotMatches.values()].map(({ score }) => score)
  return templateScores.length > 0
    ? Math.max(...templateScores)
    : Math.max(0, ...[...scans.values()].map(({ bestScore }) => bestScore))
}

function finishLayoutScores(
  out: LayoutMatchPass,
  scans: Map<AugmentOfferSlotIndex, IconCoarseScan>
): void {
  const confidentIds = new Set<string>()
  let totalScore = 0
  let highSharedSlots = 0
  let solidSharedSlots = 0
  for (const [, match] of out.slotMatches) {
    if (match.score >= 0.78) highSharedSlots++
    if (match.score >= 0.72) solidSharedSlots++
    if (!match.confident) continue
    confidentIds.add(match.augmentId)
    totalScore += match.score
    out.confidentCount++
    out.hasCardEvidence = true
  }
  if (!out.hasCardEvidence && (highSharedSlots >= 1 || solidSharedSlots >= 2)) {
    // Shared Riot icons (40+ duplicate groups) have margin=0 so cannot fast-hit an ID,
    // but a >=0.78 silhouette match is still strong proof that augment cards are on screen.
    out.hasCardEvidence = true
  }
  out.matchedIds = [...out.slotMatches.entries()]
    .filter(([, match]) => match.confident)
    .sort(([left], [right]) => left - right)
    .map(([, match]) => match.augmentId)
  out.avgScore = out.confidentCount > 0 ? Number((totalScore / out.confidentCount).toFixed(3)) : 0
  out.bestScore = resolveIconLayoutBestScore(out.slotMatches, scans)
  if (confidentIds.size !== out.matchedIds.length) out.hasCardEvidence = false
}

export function matchIconsForCardCount(
  bgra: Uint8Array,
  bandW: number,
  bandH: number,
  bandOffsetX: number,
  bandOffsetY: number,
  gameW: number,
  gameH: number,
  cardCount: 3 | 4,
  templates: CompiledIconTemplate[],
  augments: Record<string, AugmentMeta>,
  isBgra: boolean,
  recoverySlots: readonly number[] = [],
  constraints?: IconRecoveryConstraints
): Omit<IconBandMatchPass, 'elapsedMs'> {
  const rects = makeLocalRects(bandW, bandH, bandOffsetX, bandOffsetY, gameW, gameH, cardCount)
  const scans = new Map<AugmentOfferSlotIndex, IconCoarseScan>()
  for (const { slotIndex, rect } of rects) {
    scans.set(slotIndex, scanIconSlotCandidates(bgra, bandW, bandH, rect, templates, isBgra))
  }
  const layout = layoutPassFromScans(
    rects,
    scans,
    templates,
    cardCount,
    augments,
    bgra,
    bandW,
    bandH,
    isBgra,
    recoverySlots,
    constraints
  )
  return {
    slotMatches: layout.slotMatches,
    totalSlots: layout.totalSlots,
    confidentCount: layout.confidentCount,
    matchedIds: layout.matchedIds,
    avgScore: layout.avgScore,
    bestScore: layout.bestScore,
    hasCardEvidence: layout.hasCardEvidence
  }
}

function uniqueCompleteLayout(layout: Omit<IconBandMatchPass, 'elapsedMs'>): boolean {
  return (
    layout.confidentCount === layout.totalSlots &&
    new Set(layout.matchedIds).size === layout.totalSlots &&
    layout.matchedIds.length === layout.totalSlots &&
    layout.avgScore >= 0.78
  )
}

function completeOffersCompete(
  left: Omit<IconBandMatchPass, 'elapsedMs'>,
  right: Omit<IconBandMatchPass, 'elapsedMs'>
): boolean {
  if (!uniqueCompleteLayout(left) || !uniqueCompleteLayout(right)) return false
  const sameIds = left.matchedIds.every((id) => right.matchedIds.includes(id))
  return !sameIds && Math.abs(left.avgScore - right.avgScore) < 0.055
}

function supportsLayout(
  shortPass: Omit<IconBandMatchPass, 'elapsedMs'>,
  longPass: Omit<IconBandMatchPass, 'elapsedMs'>
): boolean {
  let strongerSharedSlots = 0
  for (const [slotIndex, shortMatch] of shortPass.slotMatches) {
    const longMatch = longPass.slotMatches.get((slotIndex + 1) as AugmentOfferSlotIndex)
    if (longMatch && longMatch.confident && longMatch.score >= shortMatch.score + 0.035) {
      strongerSharedSlots++
    }
  }
  return strongerSharedSlots >= 2
}

function chooseLayout(
  three: Omit<IconBandMatchPass, 'elapsedMs'>,
  four: Omit<IconBandMatchPass, 'elapsedMs'>
): Omit<IconBandMatchPass, 'elapsedMs'> {
  if (completeOffersCompete(three, four)) return four
  if (uniqueCompleteLayout(four) && !uniqueCompleteLayout(three)) return four
  if (uniqueCompleteLayout(three)) return three
  if (three.confidentCount >= 2 && supportsLayout(four, three)) return three
  if (four.confidentCount >= 2 && supportsLayout(three, four)) return four
  if (three.confidentCount !== four.confidentCount) {
    return four.confidentCount > three.confidentCount ? four : three
  }
  if (three.hasCardEvidence !== four.hasCardEvidence) return three.hasCardEvidence ? three : four
  return three.bestScore >= four.bestScore ? three : four
}

function copyWithElapsed(
  pass: Omit<IconBandMatchPass, 'elapsedMs'>,
  startedAt: number
): IconBandMatchPass {
  return { ...pass, elapsedMs: Math.max(0, Date.now() - startedAt) }
}

/** Returns true only for a complete, unique and confident offer recognition. */
export function isFullIconOffer(pass: IconBandMatchPass): boolean {
  return uniqueCompleteLayout(pass) && pass.bestScore >= 0.8
}

export function runIconMatchOnCardBand(
  bgra: Uint8Array,
  bandW: number,
  bandH: number,
  bandOffsetX: number,
  bandOffsetY: number,
  gameW: number,
  gameH: number,
  augments: Record<string, AugmentMeta>,
  isBgra = true
): IconBandMatchPass {
  const startedAt = Date.now()
  const templates = getCompiledIconTemplates(augments)
  if (templates.length === 0)
    return copyWithElapsed(
      {
        ...emptyLayoutPass(3),
        bestScore: 0,
        hasCardEvidence: false
      },
      startedAt
    )
  const rects3 = makeLocalRects(bandW, bandH, bandOffsetX, bandOffsetY, gameW, gameH, 3)
  const rects4 = makeLocalRects(bandW, bandH, bandOffsetX, bandOffsetY, gameW, gameH, 4)
  const centerRect = rects3.find(({ slotIndex }) => slotIndex === 1)?.rect
  const centerScan = centerRect
    ? scanIconSlotCandidates(bgra, bandW, bandH, centerRect, templates, isBgra)
    : { bestScore: 0, contrast: 0, candidateTemplates: [], coarseDotProducts: 0 }
  const fourCenterRects = rects4.filter(({ slotIndex }) => slotIndex === 1 || slotIndex === 2)
  const fourCenterScans = fourCenterRects.map(({ rect }) =>
    scanIconSlotCandidates(bgra, bandW, bandH, rect, templates, isBgra)
  )
  const cardLikeCenter = (scan: IconCoarseScan): boolean =>
    scan.contrast >= 24 && scan.bestScore >= 0.42
  const possibleThree = cardLikeCenter(centerScan)
  const possibleFour = fourCenterScans.some(cardLikeCenter)
  if (!possibleThree && !possibleFour)
    return copyWithElapsed(
      {
        ...emptyLayoutPass(3),
        bestScore: Math.max(
          centerScan.bestScore,
          ...fourCenterScans.map(({ bestScore }) => bestScore)
        ),
        hasCardEvidence: false
      },
      startedAt
    )
  const scans3 = new Map<AugmentOfferSlotIndex, IconCoarseScan>([[1, centerScan]])
  if (possibleThree) {
    for (const { slotIndex, rect } of rects3) {
      if (slotIndex !== 1)
        scans3.set(slotIndex, scanIconSlotCandidates(bgra, bandW, bandH, rect, templates, isBgra))
    }
  }
  const pass3 = layoutPassFromScans(
    rects3,
    scans3,
    templates,
    3,
    augments,
    bgra,
    bandW,
    bandH,
    isBgra,
    []
  )
  if (uniqueCompleteLayout(pass3) && pass3.avgScore >= 0.84)
    return copyWithElapsed(pass3, startedAt)

  const scans4 = new Map<AugmentOfferSlotIndex, IconCoarseScan>()
  if (possibleFour)
    for (const { slotIndex, rect } of rects4) {
      const centerScanForSlot = fourCenterRects.find(
        (candidate) => candidate.slotIndex === slotIndex
      )
      const scan = centerScanForSlot
        ? fourCenterScans[fourCenterRects.indexOf(centerScanForSlot)]
        : scanIconSlotCandidates(bgra, bandW, bandH, rect, templates, isBgra)
      scans4.set(slotIndex, scan ?? { bestScore: 0, contrast: 0, candidateTemplates: [] })
    }
  const pass4 = layoutPassFromScans(
    rects4,
    scans4,
    templates,
    4,
    augments,
    bgra,
    bandW,
    bandH,
    isBgra,
    []
  )
  return copyWithElapsed(
    chooseLayout(
      possibleThree ? pass3 : emptyLayoutPass(3),
      possibleFour ? pass4 : emptyLayoutPass(4)
    ),
    startedAt
  )
}

/** Re-runs only the layout selected by spatial OCR, with broader recovery scales for missing slots. */
export function rerunIconMatchForCardCount(
  bgra: Uint8Array,
  bandW: number,
  bandH: number,
  bandOffsetX: number,
  bandOffsetY: number,
  gameW: number,
  gameH: number,
  cardCount: 3 | 4,
  augments: Record<string, AugmentMeta>,
  isBgra = true,
  recoverySlots: readonly number[] = [],
  constraints?: IconRecoveryConstraints
): IconBandMatchPass {
  const startedAt = Date.now()
  const templates = getCompiledIconTemplates(augments)
  const pass = matchIconsForCardCount(
    bgra,
    bandW,
    bandH,
    bandOffsetX,
    bandOffsetY,
    gameW,
    gameH,
    cardCount,
    templates,
    augments,
    isBgra,
    recoverySlots,
    constraints
  )
  return copyWithElapsed(pass, startedAt)
}

/**
 * Probes one OCR-identified slot against its own compiled icon template across a wider
 * scale/offset grid so sanitized shadow logs can pinpoint real-game alignment drift.
 */
export function probeOcrMatchedSlotIcon(
  bgra: Uint8Array,
  bandW: number,
  bandH: number,
  bandOffsetX: number,
  bandOffsetY: number,
  gameW: number,
  gameH: number,
  cardCount: 3 | 4,
  slotIndex: AugmentOfferSlotIndex,
  augmentId: string,
  augments: Record<string, AugmentMeta>,
  isBgra = true
): KnownIconAlignmentProbe | null {
  const template = getCompiledIconTemplates(augments).find((item) => item.augmentId === augmentId)
  if (!template) return null
  const local = makeLocalRects(
    bandW,
    bandH,
    bandOffsetX,
    bandOffsetY,
    gameW,
    gameH,
    cardCount
  ).find((entry) => entry.slotIndex === slotIndex)
  if (!local) return null
  return probeKnownIconAlignment(bgra, bandW, bandH, local.rect, template, isBgra)
}

/** OCR titles have first claim to a slot. Unique confident icons fill the remaining positions. */
export function mergeIconAndOcrPasses(
  iconPass: IconBandMatchPass | null,
  ocrPass: ParsedOcrPass | null
): IconOcrMergedPass {
  const totalSlots: 2 | 3 | 4 =
    ocrPass?.totalSlots && ocrPass.matchedIds.length >= 2
      ? ocrPass.totalSlots
      : iconPass && iconPass.confidentCount >= 2
        ? iconPass.totalSlots
        : (ocrPass?.totalSlots ?? 3)
  const slotMap = new Map<AugmentOfferSlotIndex, string>()
  const usedIds = new Set<string>()
  const iconMatchesLayout = iconPass?.totalSlots === totalSlots ? iconPass : null
  const ocrMatchesLayout =
    ocrPass && (ocrPass.totalSlots === totalSlots || ocrPass.matchedIds.length === 1)
      ? ocrPass
      : null
  const ocrSlots = resolveOcrSlots(ocrMatchesLayout, totalSlots)
  let confidenceSum = 0
  for (let index = 0; index < totalSlots; index++) {
    const slotIndex = index as AugmentOfferSlotIndex
    const ocrId = ocrSlots.get(slotIndex)
    if (!ocrId || usedIds.has(ocrId)) continue
    const iconHit = iconMatchesLayout?.slotMatches.get(slotIndex)
    slotMap.set(slotIndex, ocrId)
    usedIds.add(ocrId)
    const ocrConfidence = ocrMatchesLayout?.avgConf || 0.84
    confidenceSum +=
      iconHit?.augmentId === ocrId ? Math.min(0.99, ocrConfidence + 0.1) : ocrConfidence
  }
  const ocrSlotCount = slotMap.size
  let iconFilledCount = 0
  for (let index = 0; index < totalSlots; index++) {
    const slotIndex = index as AugmentOfferSlotIndex
    if (slotMap.has(slotIndex)) continue
    const iconHit = iconMatchesLayout?.slotMatches.get(slotIndex)
    if (!iconHit?.confident || usedIds.has(iconHit.augmentId)) continue
    slotMap.set(slotIndex, iconHit.augmentId)
    usedIds.add(iconHit.augmentId)
    confidenceSum += iconHit.score
    iconFilledCount++
  }
  const matchedIds = [...slotMap.entries()]
    .sort(([left], [right]) => left - right)
    .map(([, augmentId]) => augmentId)
  return {
    matchedIds,
    slotMap,
    totalSlots,
    slotCentersRatio: ocrMatchesLayout?.slotCentersRatio,
    slotOffsetsByStep: ocrMatchesLayout?.slotOffsetsByStep,
    rawLines: ocrPass?.rawLines || [],
    avgConf: matchedIds.length > 0 ? Number((confidenceSum / matchedIds.length).toFixed(3)) : 0,
    ocrSlotCount,
    iconFilledCount
  }
}

function resolveOcrSlots(
  ocrPass: ParsedOcrPass | null,
  totalSlots: 2 | 3 | 4
): Map<AugmentOfferSlotIndex, string> {
  const result = new Map<AugmentOfferSlotIndex, string>()
  if (!ocrPass) return result
  const targetCenters = Array.from(
    { length: totalSlots },
    (_, index) => index - (totalSlots - 1) / 2
  )
  for (const [slot, augmentId] of ocrPass.slotMap) {
    if (ocrPass.totalSlots === totalSlots || ocrPass.matchedIds.length !== 1) {
      result.set(slot, augmentId)
      continue
    }
    const offset = ocrPass.slotOffsetsByStep?.[slot]
    const nearest: AugmentOfferSlotIndex =
      offset === undefined
        ? slot
        : targetCenters.reduce<AugmentOfferSlotIndex>(
            (best, center, index) =>
              Math.abs(center - offset) < Math.abs(targetCenters[best] - offset)
                ? (index as AugmentOfferSlotIndex)
                : best,
            0 as AugmentOfferSlotIndex
          )
    result.set(nearest, augmentId)
  }
  return result
}
