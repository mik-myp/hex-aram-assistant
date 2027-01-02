import { buildHeroDetailGuide } from '../data/synergyEngine'
import type {
  ArchetypeCard,
  GameLiveState,
  HeroDetailGuide,
  SeedBundle,
  SituationalAugmentEval,
  ThreatRadar
} from '@shared/types'
import { analyzeMatchContext, type GlobalMatchContext } from './matchContext'
import { inferBuildRoute } from './playstyleEngine'
import { selectBoundFirstItem } from '../data/boundItemSelection'
import { scoringBaseline } from './scoringBaseline'
import { scoreFactors } from './augmentScoreFactors'
import { buildAugmentActionDirective } from './augmentActionDirective'
import { canRecommendItem } from './itemConstraints'

export interface AugmentScoringOptions {
  activeArchetype?: ArchetypeCard | null
  includeRoutePreview?: boolean
}
export function evaluateSituationalAugments(
  bundle: SeedBundle,
  state: GameLiveState,
  heroId: string,
  _threat: ThreatRadar,
  candidateIds: string[],
  precomputedGuide?: HeroDetailGuide | null,
  precomputedCtx?: GlobalMatchContext,
  options?: AugmentScoringOptions
): SituationalAugmentEval[] {
  const guide = precomputedGuide ?? buildHeroDetailGuide(bundle, heroId)
  if (!guide) return []
  const cleanState = { ...state, selectedArchetypeId: null }
  const scoringCtx =
    state.selectedArchetypeId || !precomputedCtx
      ? analyzeMatchContext(bundle, cleanState, heroId)
      : precomputedCtx
  const statMap = new Map(guide.augments.map((s) => [s.augmentId, s]))
  const slotMap = new Map(state.cardSlots.map((slot) => [slot.augmentId, slot.slotIndex]))
  const maxSample = Math.max(0, ...candidateIds.map((id) => statMap.get(id)?.games ?? 0))
  const raw = candidateIds.flatMap((id): SituationalAugmentEval[] => {
    const meta = bundle.augments[id]
    if (!meta) return []
    const excluded = bundle.excludedAugmentIds?.includes(id) ?? false
    const stat = excluded ? undefined : statMap.get(id)
    const { baseline, hasStage, highBandSignal, rarityRank } = scoringBaseline(
      bundle,
      state,
      heroId,
      id,
      guide,
      stat
    )
    const result = scoreFactors(
      bundle,
      cleanState,
      scoringCtx,
      meta,
      baseline,
      hasStage,
      highBandSignal,
      statMap
    )
    const lowSampleRelative =
      (stat?.games ?? 0) < 200 ||
      ((stat?.games ?? 0) < 500 && (stat?.games ?? 0) < maxSample * 0.08)
    const reasons = excluded
      ? ['任务替换卡·无可靠结算统计，不参与评分与首选']
      : result.factors.map((f) => f.reason)
    if (!stat && !excluded) reasons.unshift('暂无有效单卡统计，仅供机制参考')
    if (lowSampleRelative) reasons.unshift('样本偏少，谨防虚高（低于200场或相对同屏样本偏少）')
    // Keep base augment scoring independent of manual archetype, but preserve the player's
    // manually selected archetype in post-pick route preview so preview matches post-pick items.
    const previewState = {
      ...state,
      pickedAugmentIds: [...new Set([...state.pickedAugmentIds, id])]
    }
    const preview =
      options?.includeRoutePreview === false || excluded
        ? null
        : inferBuildRoute(bundle, previewState, guide.hero)
    const topBound =
      preview && !result.hasConflict
        ? selectBoundFirstItem(
            stat?.boundItems?.filter((row) => canRecommendItem(bundle, previewState, row.itemId)),
            preview.style,
            bundle
          )
        : null
    return [
      {
        augmentId: id,
        slotIndex: slotMap.get(id),
        excluded,
        lowSampleRelative,
        rarityRank,
        isRecommendedPick: false,
        referenceOnly: (stat?.games ?? 0) < 200,
        funSignal: result.funSignal,
        routeFitTag: result.routeFitTag,
        hasConflict: result.hasConflict,
        comboName: result.comboName,
        comboPartnerName: result.comboPartnerName,
        comboPartnerId: result.comboPartnerId,
        comboDeltaFromPicked: result.comboDeltaFromPicked,
        comboObservedWinRate: result.comboObservedWinRate,
        comboObservedGames: result.comboObservedGames,
        statistics: stat
          ? {
              games: stat.games,
              wins: stat.wins,
              observedWinRate: stat.rawWinRate,
              smoothedWinRate: stat.smoothedWinRate,
              deltaFromHero: stat.deltaWinRate,
              lowSample: stat.lowSample
            }
          : null,
        baselineScore: excluded ? 0 : baseline,
        rankingScore: excluded ? 0 : Number((baseline + result.adjustment).toFixed(2)),
        ruleAdjustment: excluded ? 0 : Number(result.adjustment.toFixed(2)),
        adjustmentBuckets: excluded ? undefined : result.buckets,
        verdict: result.hasConflict ? 'TRAP' : (stat?.verdict ?? 'B'),
        verdictLabel: excluded
          ? '已排除'
          : result.hasConflict
            ? '避坑 · 机制冲突'
            : (stat?.verdictLabel ?? '机制参考'),
        primaryTag: excluded
          ? '任务替换卡·无可靠结算统计'
          : (result.factors.find((f) => f.tag)?.tag ?? stat?.verdictLabel ?? '暂无统计·机制参考'),
        situationReasons: reasons.length
          ? [...new Set(reasons)].slice(0, 2)
          : ['基于同英雄单卡平滑统计排序，非选择收益'],
        routePreview: preview
          ? {
              title: `若选【${meta.name}】：${result.hasConflict ? '与已有机制冲突' : preview.title}`,
              itemIds: result.hasConflict ? [] : preview.itemIds.slice(0, 3),
              reason: preview.evidence.join('；'),
              warning: preview.warning,
              style: preview.style
            }
          : undefined,
        pivotItem: topBound
          ? { itemId: topBound.itemId, name: topBound.name, winRate: topBound.winRate }
          : undefined
      }
    ]
  })
  const heroBaseScore = guide.hero.smoothedWinRate * 100
  const reliable = raw
    .filter((ev) => !ev.excluded && !ev.hasConflict && (ev.statistics?.games ?? 0) >= 200)
    .sort((a, b) => b.rankingScore - a.rankingScore)
  const topCandidate = reliable[0]
  // Never crown an outright TRAP card whose situational ranking score is still deeply negative
  // (e.g. all 3 offers are bad traps -> let reroll advice surface instead of crowning a trap).
  const topIsCrownEligible =
    Boolean(topCandidate) &&
    !(topCandidate.verdict === 'TRAP' && topCandidate.rankingScore < heroBaseScore - 1.5)
  const directiveCtx = state.selectedArchetypeId
    ? (precomputedCtx ?? analyzeMatchContext(bundle, state, heroId))
    : scoringCtx
  return raw.map((ev) => {
    const evaluated = {
      ...ev,
      isRecommendedPick:
        raw.length >= 2 && topIsCrownEligible && ev.augmentId === topCandidate?.augmentId
    }
    return {
      ...evaluated,
      actionDirective: buildAugmentActionDirective(bundle, evaluated, directiveCtx, guide, state)
    }
  })
}
