import type { SituationalAugmentEval } from './types'

/** A hard conflict always wins. A weak historical result remains visible,
 * but must not contradict a situational keep or the current crown. */
export function isOfferTrap(ev: SituationalAugmentEval): boolean {
  return (
    ev.hasConflict ||
    (ev.verdict === 'TRAP' &&
      !ev.excluded &&
      ev.rerollAction !== 'keep' &&
      (!ev.isRecommendedPick || Boolean(ev.referenceOnly)))
  )
}

export interface PickDiscrepancyHint {
  label: string
  tone: 'positive' | 'negative' | 'muted'
}

function effectiveShiftPoints(ev: SituationalAugmentEval): number {
  if (!ev.statistics || !Number.isFinite(ev.statistics.smoothedWinRate)) return ev.ruleAdjustment
  return Number((ev.rankingScore - ev.statistics.smoothedWinRate * 100).toFixed(1))
}

function summarizeWinReason(
  best: SituationalAugmentEval,
  outrankedPeers: SituationalAugmentEval[]
): string {
  if (best.comboName) return '连招反超'
  const buckets = best.adjustmentBuckets
  if (buckets) {
    const drivers: Array<{ key: string; score: number }> = [
      { key: '连招反超', score: buckets.combo ?? 0 },
      { key: '装备联动反超', score: buckets.route ?? 0 },
      { key: '本轮成长反超', score: buckets.timing ?? 0 },
      { key: '阵容针对反超', score: buckets.team ?? 0 },
      { key: '对局契合反超', score: buckets.fun ?? 0 }
    ].sort((a, b) => b.score - a.score)
    if (drivers[0].score >= 0.8) return drivers[0].key
  }
  const shift = effectiveShiftPoints(best)
  if (shift >= 0.6) return '分轮/高分反超'
  if (
    outrankedPeers.length > 0 &&
    outrankedPeers.every((p) => p.hasConflict || p.referenceOnly || p.excluded)
  ) {
    return outrankedPeers.some((p) => p.hasConflict) ? '另卡冲突·稳选' : '另卡低样本·稳选'
  }
  if (outrankedPeers.some((p) => p.ruleAdjustment <= -0.6)) return '另卡本局降权'
  if (outrankedPeers.some((p) => effectiveShiftPoints(p) <= -0.5)) return '另卡低样本收缩'
  return '综合更稳'
}

function summarizeLossReason(peer: SituationalAugmentEval): PickDiscrepancyHint {
  if (peer.excluded) return { label: '统计失真不参评', tone: 'muted' }
  if (peer.hasConflict) return { label: '机制冲突不选', tone: 'negative' }
  if (peer.referenceOnly) return { label: '样本<200不参评', tone: 'muted' }

  const buckets = peer.adjustmentBuckets
  if (buckets) {
    if (buckets.conflict <= -1) return { label: '存在互斥扣分', tone: 'negative' }
    if (buckets.timing <= -0.6) return { label: '后期偏慢降权', tone: 'negative' }
    if (buckets.team <= -0.8) return { label: '怕突脸/阵容降权', tone: 'negative' }
    if (buckets.route <= -0.8) return { label: '背离当前路线', tone: 'negative' }
  }
  if (peer.ruleAdjustment <= -0.6) {
    return { label: `本局 ${peer.ruleAdjustment.toFixed(1)}分`, tone: 'negative' }
  }
  const shift = effectiveShiftPoints(peer)
  if (shift <= -0.5) {
    return {
      label: peer.statistics?.lowSample ? '低样本防虚高' : '分轮/高分下调',
      tone: 'muted'
    }
  }
  return { label: '综合略低', tone: 'muted' }
}

/**
 * When the card awarded `首选` does NOT have the highest displayed static win-rate delta
 * (`deltaFromHero`) among visible cards, return concise per-card explanations so players
 * immediately see WHY a lower static `%` card won instead of thinking the algorithm misfired.
 *
 * Returns an empty map when the `首选` card already has the highest static `%` (no visual noise).
 */
export function explainAugmentPickDiscrepancy(
  candidates: readonly SituationalAugmentEval[]
): Map<string, PickDiscrepancyHint> {
  const hints = new Map<string, PickDiscrepancyHint>()
  if (candidates.length < 2) return hints

  const best = candidates.find((c) => c.isRecommendedPick && !c.excluded && !c.referenceOnly)
  if (!best || !best.statistics || !Number.isFinite(best.statistics.deltaFromHero)) {
    return hints
  }

  const bestDelta = best.statistics.deltaFromHero
  const higherStaticPeers = candidates.filter(
    (c) =>
      c.augmentId !== best.augmentId &&
      !c.excluded &&
      c.statistics !== null &&
      Number.isFinite(c.statistics.deltaFromHero) &&
      c.statistics.deltaFromHero > bestDelta + 0.0005
  )
  if (higherStaticPeers.length === 0) return hints

  const bestShift = effectiveShiftPoints(best)
  const reason = summarizeWinReason(best, higherStaticPeers)
  hints.set(best.augmentId, {
    label: bestShift >= 0.6 ? `${reason} (+${bestShift.toFixed(1)})` : reason,
    tone: 'positive'
  })

  for (const peer of higherStaticPeers) {
    hints.set(peer.augmentId, summarizeLossReason(peer))
  }
  return hints
}

/**
 * Selects at most ONE non-crowned candidate as a lightweight "✨ 追梦联动" (dream synergy)
 * secondary badge when an offer already has a safe crowned pick (`稳健首选`), and another
 * non-trap, non-conflict, non-reroll candidate offers a genuine high-ceiling combo/synergy.
 */
export function selectDreamSynergyAlternative(
  candidates: readonly SituationalAugmentEval[]
): string | null {
  if (candidates.length < 2) return null
  const best = candidates.find((c) => c.isRecommendedPick && !c.excluded && !c.referenceOnly)
  if (!best) return null

  const eligible = candidates
    .filter((c) => {
      if (c.augmentId === best.augmentId) return false
      if (c.excluded || c.hasConflict || isOfferTrap(c) || c.rerollAction === 'reroll') return false
      const hasStrongSynergy =
        Boolean(c.comboName) ||
        c.funSignal?.level === 'high' ||
        (c.adjustmentBuckets?.combo ?? 0) >= 1.2 ||
        (c.adjustmentBuckets?.route ?? 0) >= 1.4
      if (!hasStrongSynergy) return false
      // Never label a deeply weak card as a dream alternative.
      const competitiveScore = c.rankingScore >= best.rankingScore - 4.5
      const nonNegativeDelta =
        c.statistics !== null &&
        Number.isFinite(c.statistics.deltaFromHero) &&
        c.statistics.deltaFromHero >= 0
      return competitiveScore || nonNegativeDelta
    })
    .sort((a, b) => {
      const aCombo = a.comboName ? 1 : 0
      const bCombo = b.comboName ? 1 : 0
      if (bCombo !== aCombo) return bCombo - aCombo
      const aSyn = (a.adjustmentBuckets?.combo ?? 0) + (a.adjustmentBuckets?.route ?? 0)
      const bSyn = (b.adjustmentBuckets?.combo ?? 0) + (b.adjustmentBuckets?.route ?? 0)
      if (bSyn !== aSyn) return bSyn - aSyn
      return b.rankingScore - a.rankingScore
    })

  return eligible[0]?.augmentId ?? null
}
