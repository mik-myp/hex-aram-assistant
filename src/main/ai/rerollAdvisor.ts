import type {
  AugmentRarity,
  RerollAction,
  RerollOfferAdvice,
  SeedBundle,
  SituationalAugmentEval
} from '@shared/types'

const RARITY_LABELS: Record<AugmentRarity, string> = {
  prismatic: '棱彩',
  gold: '黄金',
  silver: '白银'
}

const LIMITATION =
  '仅比较已收录同阶卡的推荐分；缺少候选曝光、实际可抽取池、剩余刷新次数与抽取概率，不是严格重随期望或获胜概率。'

interface ReferenceScores {
  scores: number[]
  average: number | null
  upperQuartile: number | null
}

/** Heuristic comparison of like-for-like ranking points, never a draw-probability model. */
export function evaluateRerollAdvice(
  bundle: SeedBundle,
  pickedAugmentIds: string[],
  candidates: SituationalAugmentEval[],
  referenceCandidates: SituationalAugmentEval[]
): {
  annotatedCandidates: SituationalAugmentEval[]
  rerollAdvice: RerollOfferAdvice | null
} {
  if (candidates.length < 2) return { annotatedCandidates: candidates, rerollAdvice: null }

  const excluded = new Set([...pickedAugmentIds, ...candidates.map((c) => c.augmentId)])
  const references = [...new Map(referenceCandidates.map((c) => [c.augmentId, c])).values()].filter(
    (c) =>
      !excluded.has(c.augmentId) &&
      c.statistics &&
      !c.excluded &&
      !c.hasConflict &&
      Number.isFinite(c.rankingScore)
  )
  const cache = new Map<AugmentRarity, ReferenceScores>()
  const getReference = (rarity: AugmentRarity): ReferenceScores => {
    const cached = cache.get(rarity)
    if (cached) return cached
    const scores = references
      .filter((c) => bundle.augments[c.augmentId]?.rarity === rarity)
      .map((c) => c.rankingScore)
      .sort((a, b) => b - a)
    const result = {
      scores,
      average: scores.length ? scores.reduce((sum, score) => sum + score, 0) / scores.length : null,
      upperQuartile: scores.length ? scores[Math.floor(scores.length * 0.25)] : null
    }
    cache.set(rarity, result)
    return result
  }

  const annotatedCandidates = candidates.map((ev): SituationalAugmentEval => {
    const rarity = bundle.augments[ev.augmentId]?.rarity || 'gold'
    const reference = getReference(rarity)
    const higherCount = reference.scores.filter((score) => score > ev.rankingScore + 0.5).length
    let rerollAction: RerollAction = 'consider'
    let rerollReason = '推荐分接近同阶参考，结合路线与剩余刷新次数决定'

    if (ev.excluded || ev.hasConflict) {
      rerollAction = 'reroll'
      rerollReason = ev.excluded
        ? '结算口径失真，无可靠统计；请按实际机制自行判断'
        : '机制冲突，建议优先刷掉'
    } else if (ev.referenceOnly || ev.lowSampleRelative) {
      if (ev.funSignal?.level === 'high' && ev.comboName) {
        rerollAction = 'keep'
        rerollReason = `${ev.funSignal.label}：${ev.funSignal.reason}；小样本机制提示，非联合胜率`
      } else {
        rerollReason = '样本不足，仅供参考，不据此强推保留或刷新'
      }
    } else if (ev.comboName || (ev.funSignal?.level === 'high' && ev.ruleAdjustment >= 1.5)) {
      rerollAction = 'keep'
      rerollReason = ev.comboName
        ? '机制组合匹配，优先保留；未验证组合胜率'
        : `${ev.funSignal!.label}：${ev.funSignal!.reason}；机制提示，非联合胜率`
    } else if (
      reference.scores.length < 4 ||
      reference.average === null ||
      reference.upperQuartile === null
    ) {
      rerollReason = '同阶参考不足，不能据此判断刷新收益'
    } else if (ev.rankingScore >= Math.max(reference.upperQuartile, reference.average + 1.8)) {
      rerollAction = 'keep'
      rerollReason = '推荐分位于同阶参考前列，可优先保留'
    } else if (ev.funSignal?.level === 'high') {
      rerollAction = 'consider'
      rerollReason = `${ev.funSignal.label}：${ev.funSignal.reason}；机制提示，非联合胜率`
    } else if (ev.rankingScore < reference.average - 0.4 && higherCount >= 4) {
      rerollAction = 'reroll'
      rerollReason = `推荐分低于同阶参考均分${reference.average.toFixed(1)}分，可考虑刷新`
    }
    return { ...ev, rerollAction, rerollReason }
  })

  const usable = annotatedCandidates.filter((c) => !c.excluded && !c.hasConflict)
  const ranked = [...(usable.length ? usable : annotatedCandidates)].sort(
    (a, b) => b.rankingScore - a.rankingScore
  )
  const best = ranked[0]
  const bestName = bundle.augments[best.augmentId]?.name || '当前候选'
  const rarity = bundle.augments[best.augmentId]?.rarity || 'gold'
  const rarityLabel = RARITY_LABELS[rarity]
  const reference = getReference(rarity)
  const shouldReroll = annotatedCandidates.every((c) => c.rerollAction === 'reroll')
  const suggestedRerollIds = annotatedCandidates
    .filter((c) => c.rerollAction === 'reroll' && (shouldReroll || c.augmentId !== best.augmentId))
    .sort((a, b) => a.rankingScore - b.rankingScore)
    .map((c) => c.augmentId)
  const weakest = [...annotatedCandidates].sort((a, b) => a.rankingScore - b.rankingScore)[0]
  const weakestName = bundle.augments[weakest.augmentId]?.name || '较弱候选'
  let summary: string
  if (!usable.length) {
    summary = '候选存在统计排除或机制冲突，结合剩余刷新次数处理'
  } else if (shouldReroll && reference.average !== null) {
    summary = `建议刷新：本轮均低于同阶均分，优先刷【${weakestName}】`
  } else if (best.rerollAction === 'keep') {
    const shortKeepReason = best.comboName
      ? '连招已成型'
      : best.funSignal?.level === 'high'
        ? best.funSignal.label
        : '同阶推荐分靠前'
    summary = `直接锁【${bestName}】 · ${shortKeepReason}`
  } else if (reference.scores.length < 4) {
    summary = `参考不足，按机制考虑【${bestName}】`
  } else if (suggestedRerollIds.length) {
    const name = bundle.augments[suggestedRerollIds[0]]?.name || '较低分候选'
    summary = `可拿【${bestName}】，有刷新可先刷掉【${name}】`
  } else {
    summary = `可拿【${bestName}】，本轮同阶参考接近`
  }

  const higherScoreReferenceCount = reference.scores.filter(
    (score) => score > best.rankingScore + 0.5
  ).length
  const hasPoolReference = reference.scores.length >= 4 && reference.average !== null
  const bestPercentile = hasPoolReference
    ? Math.max(
        1,
        Math.min(
          99,
          Math.round(((higherScoreReferenceCount + 1) / (reference.scores.length + 1)) * 100)
        )
      )
    : null
  const expectedScoreGain = hasPoolReference
    ? Number((reference.average! - best.rankingScore).toFixed(2))
    : null
  let poolRankSummary: string | undefined
  if (hasPoolReference && bestPercentile !== null) {
    if (best.rerollAction === 'keep' || bestPercentile <= 20) {
      poolRankSummary = `本品阶前 ${bestPercentile}% · 稳拿不刷`
    } else if (
      expectedScoreGain !== null &&
      expectedScoreGain > 0.3 &&
      higherScoreReferenceCount >= 3
    ) {
      poolRankSummary = `同品阶还有 ${higherScoreReferenceCount} 张更高分卡（预计 +${expectedScoreGain.toFixed(1)} 分）`
    } else if (higherScoreReferenceCount > 0) {
      poolRankSummary = `本品阶前 ${bestPercentile}% · 同阶还有 ${higherScoreReferenceCount} 张更高分卡`
    } else {
      poolRankSummary = `本品阶前 ${bestPercentile}%`
    }
  }

  return {
    annotatedCandidates,
    rerollAdvice: {
      basis: 'heuristic-ranking',
      shouldReroll,
      rarityLabel,
      poolAverageScore: reference.average === null ? null : Number(reference.average.toFixed(2)),
      bestCandidateScore: best.rankingScore,
      higherScoreReferenceCount,
      referencePoolSize: reference.scores.length,
      bestPercentile,
      expectedScoreGain,
      ...(poolRankSummary ? { poolRankSummary } : {}),
      suggestedRerollIds,
      summary,
      limitation: LIMITATION
    }
  }
}
