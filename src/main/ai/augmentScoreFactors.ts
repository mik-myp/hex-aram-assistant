import type { AugmentMeta, GameLiveState, HeroAugmentStat, SeedBundle } from '@shared/types'
import { evaluateSpecialConflicts, findGoldenAugmentCombo } from './augmentCombos'
import type { GlobalMatchContext } from './matchContext'
import { evaluateAugmentFunSignal } from './augmentFunSignals'
import { itemToAugmentSynergy } from './itemToAugmentSynergy'
import { augmentEffect } from './augmentItemRules'
import { ROUTE_LABELS } from './buildProfiles'
import {
  completedItemIds,
  findAugmentRequiredItemConflict,
  isUltimateDependentItem,
  itemConstraint
} from './itemConstraints'
import { smoothWinRate } from '../data/synergyEngine'
import { cnRate } from '../data/cnPriorCalibration'
import { currentAugmentStage } from './scoringBaseline'
import { classifyCardTraits, type ScoreBucket, type ScoreFactor } from './augmentTraits'
const clamp = (n: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, n))

const RANDOM_TRANSMUTE_RE = /^质变[：:]|全能龙魂/
const PANDORA_REROLL_RE = /潘朵拉的盒子|潘多拉的魔盒/
const RANDOM_STAT_ANVIL_RE = /^属性(?:叠属性)*！$/

export function scoreFactors(
  bundle: SeedBundle,
  state: GameLiveState,
  ctx: GlobalMatchContext,
  meta: AugmentMeta,
  baseline: number,
  hasStage: boolean,
  highBandSignal?: { highGames: number; highDelta: number; allDelta: number },
  statMap?: ReadonlyMap<string, HeroAugmentStat>
) {
  const tags = [
    ...new Set([...meta.tags, ...(bundle.augmentEffects?.[meta.id]?.synergyTags ?? [])])
  ]
  const traits = classifyCardTraits(meta, tags)
  const factors: ScoreFactor[] = []
  const add = (
    bucket: ScoreBucket,
    deltaPoints: number,
    reason: string,
    tag?: string,
    priority = 50
  ): void => {
    factors.push({ bucket, deltaPoints, reason, tag, priority })
  }
  const stage = currentAugmentStage(state)
  const heroStages = ctx.myHero ? bundle.heroAugmentStages?.[ctx.myHero.id] : undefined
  const s1Row = heroStages?.['1']?.find((row) => row[0] === meta.id)
  const s4Row = heroStages?.['4']?.find((row) => row[0] === meta.id)
  const empiricalStageDiff =
    s1Row && s4Row && s1Row[1] >= 30 && s4Row[1] >= 30
      ? s1Row[2] / s1Row[1] - s4Row[2] / s4Row[1]
      : null
  if (empiricalStageDiff !== null && stage === '1' && empiricalStageDiff >= 0.03) {
    add(
      'timing',
      0,
      `国服分轮实测：1 轮胜率高于末轮 +${(empiricalStageDiff * 100).toFixed(1)}pp`,
      '国服前期强卡',
      71
    )
  } else if (empiricalStageDiff !== null && stage === '4' && empiricalStageDiff >= 0.03) {
    add(
      'timing',
      0,
      `国服分轮实测：末轮胜率低于 1 轮 ${(empiricalStageDiff * 100).toFixed(1)}pp，末轮慎拿`,
      '末轮慎拿',
      71
    )
  } else if (empiricalStageDiff !== null && stage === '4' && empiricalStageDiff <= -0.03) {
    add(
      'timing',
      0,
      `国服分轮实测：末轮胜率高于 1 轮 +${(-empiricalStageDiff * 100).toFixed(1)}pp`,
      '国服后期强卡',
      71
    )
  } else if (
    hasStage &&
    bundle.componentSources?.[`cn-stage:${ctx.myHero?.id}:${stage}:${meta.id}`]
  ) {
    add('timing', 0, `第 ${stage} 轮国服实测胜率`, '国服分轮观测', 70)
  }
  if (
    highBandSignal &&
    highBandSignal.highGames >= 300 &&
    highBandSignal.highDelta >= 0.025 &&
    highBandSignal.highDelta - highBandSignal.allDelta >= 0.015
  ) {
    add(
      'timing',
      0,
      `前 5% 高分段相对胜率 +${(highBandSignal.highDelta * 100).toFixed(1)}%（${highBandSignal.highGames} 场）`,
      '前5%高分强卡',
      69
    )
  }
  const hasHardCc = ctx.myHero ? bundle.heroCombatProfiles?.[ctx.myHero.id]?.hasHardCc : undefined
  const itemNames = (ids: readonly string[]): string[] => [
    ...new Set(
      ids.map((id) => bundle.items[id]?.name).filter((name): name is string => Boolean(name))
    )
  ]
  const ownedUltimateItemNames = itemNames(
    state.currentItemIds.filter((id) => isUltimateDependentItem(bundle, id))
  )
  const ownedRangedOnlyItemNames = itemNames(
    state.currentItemIds.filter((id) => itemConstraint(bundle, id).rangeReq === 'ranged')
  )
  const requiredExclusiveConflict = findAugmentRequiredItemConflict(bundle, state, meta.id)
  const conflict =
    ctx.myHero &&
    evaluateSpecialConflicts(
      ctx.pickedMetas,
      meta,
      ctx.myHero,
      ctx.isManalessHero,
      hasHardCc,
      ownedUltimateItemNames,
      {
        ownedRangedOnlyItemNames,
        requiredExclusiveConflict
      }
    )
  if (conflict) add('conflict', conflict.penaltyPoints, conflict.reason, conflict.tag, 100)
  let comboName: string | undefined
  let comboPartnerName: string | undefined
  let comboPartnerId: string | undefined
  let comboDeltaFromPicked: number | undefined
  let comboObservedWinRate: number | undefined
  let comboObservedGames: number | undefined
  if (!conflict?.hardConflict) {
    const observed = (bundle.heroAugmentCombos?.[ctx.myHero?.id ?? ''] ?? [])
      .filter(
        (row) =>
          row.games >= 100 &&
          row.augmentIds.length === 2 &&
          row.augmentIds.includes(meta.id) &&
          row.augmentIds.every((id) => id === meta.id || state.pickedAugmentIds.includes(id))
      )
      .sort((a, b) => b.games - a.games)[0]
    if (observed) {
      const prior = ctx.myHero?.smoothedWinRate ?? baseline / 100
      const wr = cnRate(
        bundle,
        `pair:${ctx.myHero?.id}:${[...observed.augmentIds].sort().join('_')}`,
        smoothWinRate(observed.wins, observed.games, prior, 200)
      )
      const fused = Boolean(
        bundle.componentSources?.[
          `cn-pair:${ctx.myHero?.id}:${[...observed.augmentIds].sort().join('_')}`
        ]
      )
      const label = fused ? '国服融合组合' : '同英雄观测组合'
      const matchedPartnerId = observed.augmentIds.find(
        (id) => id !== meta.id && state.pickedAugmentIds.includes(id)
      )
      const partnerSingleWr = matchedPartnerId
        ? statMap?.get(matchedPartnerId)?.smoothedWinRate
        : undefined
      const deltaVsPicked = Number((wr - (partnerSingleWr ?? prior)).toFixed(4))
      comboPartnerId = matchedPartnerId
      comboDeltaFromPicked = deltaVsPicked
      comboObservedWinRate = wr
      comboObservedGames = observed.games
      add(
        'combo',
        clamp((wr - prior) * 45, -2, 2.8),
        `${label}（${observed.games}${fused ? '加权样本' : '场'} · ${(wr * 100).toFixed(1)}%胜率，较已选卡${deltaVsPicked >= 0 ? '+' : ''}${(deltaVsPicked * 100).toFixed(1)}pp）；相关关系不代表选择收益`,
        '组合观测参考',
        88
      )
      comboName = '已观测组合'
      comboPartnerName = matchedPartnerId ? bundle.augments[matchedPartnerId]?.name : undefined
    } else {
      const golden = findGoldenAugmentCombo(ctx.pickedMetas, meta)
      if (golden) {
        add('combo', golden.bonusPoints, golden.reason, '⚡ 黄金连招', 92)
        comboName = golden.comboName
        comboPartnerName = golden.partnerName
      }
    }
  }
  const ownedSynergy = conflict?.hardConflict
    ? undefined
    : itemToAugmentSynergy(bundle, state, meta)
  if (ownedSynergy) add('route', ownedSynergy.score, ownedSynergy.reason, ownedSynergy.label, 89)
  if (!conflict?.hardConflict) {
    if (PANDORA_REROLL_RE.test(meta.name)) {
      const hasExisting = state.pickedAugmentIds.length > 0
      add(
        'timing',
        hasExisting ? -1.8 : -1.2,
        hasExisting
          ? '会重掷全部已选海克斯，极易破坏现有连招与出装路线'
          : '随机重掷全部强化符文，结果波动大且不稳定',
        '🎲 随机重掷',
        74
      )
    } else if (RANDOM_TRANSMUTE_RE.test(meta.name)) {
      add(
        'timing',
        -1.2,
        '随机盲盒波动较大，可能开出与现有海克斯或出装脱节的组合',
        '🎲 随机盲盒',
        74
      )
    } else if (RANDOM_STAT_ANVIL_RE.test(meta.name)) {
      add('timing', -1.0, '属性锻造器词条完全随机，成型稳定性低于确定性核心强化', '🎲 随机锻砧', 74)
    }
  }
  const completedCount = completedItemIds(bundle, state.currentItemIds).length
  // Option B: during the 1-3 completed-item window, keep strong cross-style pivot cards visible
  // with a clear mid-match pivot hint instead of suppressing them.
  const shiftTarget = augmentEffect(bundle, meta.id).shiftsStyleTo
  if (
    !conflict?.hardConflict &&
    shiftTarget &&
    shiftTarget !== ctx.effectiveStyle &&
    completedCount >= 1 &&
    completedCount <= 3 &&
    baseline >= 45
  ) {
    add(
      'route',
      0,
      `已有 ${completedCount} 件成装仍可中途转型至 ${ROUTE_LABELS[shiftTarget]}（保留已有成装）`,
      '🔄 可中途转型',
      76
    )
  }
  const fun = evaluateAugmentFunSignal(bundle, state, ctx, meta)
  if (ctx.builtTankCount >= 2 && traits.isFragilePenalty) {
    add('route', -1.2, '减生命机制背离已有坦克投入', '与肉装背离', 65)
  }
  if (!hasStage && traits.isScalingQuest) {
    if (stage === '1') {
      add('timing', 1.4, '第 1 轮满额成长或任务周期；机制参考', '第1轮·满额成长', 52)
    } else if (stage === '2') {
      add('timing', 0.6, '第 2 轮仍有充足成长节奏；机制参考', '第2轮·成长节奏佳', 48)
    } else if (stage === '3') {
      add('timing', -0.6, '第 3 轮剩余成长时间偏紧；机制参考', '第3轮·成长偏紧', 54)
    } else if (stage === '4') {
      add(
        'timing',
        -1.8,
        '第 4 轮剩余成长时间极短，慢热/任务卡慎选；机制参考',
        '第4轮·后期慢热',
        60
      )
    }
  }
  const radar = ctx.threatRadar
  const burnOnlyTankBuster =
    tags.includes('burn') &&
    !tags.includes('onhit') &&
    !/巨人杀手|侵蚀|腐蚀|真实伤害|最大生命值(?:的)?(?:额外)?(?:魔法|物理|真实)?伤害|百分比(?:最大)?生命/.test(
      traits.text
    )
  const pureAdStyle = ctx.effectiveStyle.startsWith('AD_') && ctx.myHero?.damageType === 'AD'
  if (
    (radar.enemyTankCount >= 2 || (radar.enemyHealthStackers ?? 0) >= 2) &&
    traits.isTankBuster &&
    !(burnOnlyTankBuster && pureAdStyle)
  ) {
    const reason =
      radar.enemyTankCount >= 2
        ? `针对敌方 ${radar.enemyTankCount} 名前排`
        : `针对敌方 ${radar.enemyHealthStackers} 名高血量目标`
    add('team', 1.5, reason, '🎯 敌方前排·融血牛', 68)
  }
  if (radar.enemyDiveThreat >= 2) {
    if (traits.isFragilePenalty)
      add(
        'team',
        -2,
        `敌 ${radar.enemyDiveThreat} 名突进，减血加剧生存风险`,
        `⚠️ 敌${radar.enemyDiveThreat}突脸慎选`,
        85
      )
    else if (traits.isAntiDive)
      add('team', 1.2, `防敌方 ${radar.enemyDiveThreat} 名突进`, '防突脸容错', 65)
  }
  if (ctx.fedBossHero) {
    if (traits.isAntiDive)
      add(
        'team',
        1.2,
        `防 ${radar.fedBossKills} 杀【${ctx.fedBossHero.name}】`,
        `🎯 防${ctx.fedBossHero.name}`,
        78
      )
    if (traits.isFragilePenalty)
      add(
        'team',
        -1.5,
        `敌方【${ctx.fedBossHero.name}】发育领先，慎减生命`,
        `防${ctx.fedBossHero.name}秒杀`,
        80
      )
  }
  if (ctx.enemyPokeThreat >= 2 && traits.isSustainAntiPoke)
    add('team', 1, `敌 ${ctx.enemyPokeThreat} 名消耗英雄，续航有助拉扯`, '抵抗消耗', 54)
  const invested = completedItemIds(bundle, state.currentItemIds).length > 0
  const isCarryFighter =
    ctx.myHero?.roles.includes('fighter') === true &&
    !ctx.myHero.roles.includes('tank') &&
    (ctx.myHero.roles.includes('assassin') ||
      ctx.myHero.roles.includes('mage') ||
      ctx.effectiveStyle === 'AD_CRIT' ||
      ctx.effectiveStyle === 'AP')
  const ownFrontline =
    (invested && ctx.effectiveStyle === 'TANK') ||
    ctx.myHero?.roles.includes('tank') === true ||
    (ctx.myHero?.roles.includes('fighter') === true && !isCarryFighter)
  const ownProtector =
    (invested && (ctx.effectiveStyle === 'TANK' || ctx.effectiveStyle === 'SUPPORT')) ||
    ctx.myHero?.roles.includes('support') === true ||
    ctx.myHero?.roles.includes('tank') === true
  const hasProtectionOrCc =
    traits.isAntiDive ||
    /禁锢|定身|击飞|晕眩|眩晕|压制|恐惧|嘲讽|魅惑|stun|root|knock.?up|suppress/i.test(traits.text)
  if (ctx.allyHasNoTank && traits.isTankCard && ownFrontline) {
    add('team', 1.3, '我方实际阵容缺少坦克前排', '🤝 补全队前排', 66)
  }
  if (
    ctx.team.allyHasStrongEnchanter &&
    tags.some((tag) => ['heal', 'shield', 'haste', 'onhit'].includes(tag))
  ) {
    add('team', 0.8, '队友软辅可放大续航或持续作战收益', '🤝 联动软辅续航', 63)
  }
  if (
    ctx.team.allyHasNoEngage &&
    ownFrontline &&
    (tags.includes('mobility') || /雪球|突进|位移|进场/.test(traits.text))
  ) {
    add('team', 1, '我方缺少先手开团，进场能力可补足阵容', '🤝 补全队先手开团', 64)
  }
  if (ctx.team.allyFedCarry && ownProtector && hasProtectionOrCc) {
    add('team', 1, `保护我方发育领先的【${ctx.team.allyFedCarry.name}】`, '🤝 保护我方大核', 67)
  }
  if (
    ctx.allyApCount >= 3 &&
    (traits.isTankBuster ||
      tags.includes('onhit') ||
      /护甲穿透|穿甲|减抗|侵蚀|撕裂/.test(traits.text))
  ) {
    add('team', 1, '我方偏法伤，物理穿透或特效可补充伤害结构', '🤝 破魔抗/混伤补位', 62)
  }
  const mixedDamageHero =
    ctx.myHero?.damageType === 'MIXED' || (invested && ctx.effectiveStyle === 'AD_ONHIT')
  if (ctx.allyAdCount >= 3 && mixedDamageHero && (tags.includes('burn') || traits.isApFriendly)) {
    add('team', 1, '我方偏物理，混伤英雄补充法术伤害可避免叠甲', '🤝 补法伤防叠甲', 61)
  }
  const buckets = { combo: 0, route: 0, team: 0, timing: 0, conflict: 0 }
  for (const factor of factors) buckets[factor.bucket] += factor.deltaPoints
  buckets.combo = clamp(buckets.combo, -2, 2.8)
  buckets.route = clamp(buckets.route, -2.5, ownedSynergy?.immediateUpgrade ? 2.4 : 1.8)
  buckets.team = clamp(buckets.team, -1.2, 1.2)
  buckets.timing = clamp(buckets.timing, -1.8, 1.4)
  buckets.conflict = clamp(buckets.conflict, -6, 0)
  const funBonus = fun.balancedBonus
  // Soft situational heuristics (team/timing/fun) should break close ties without overriding
  // a 3-4% stronger base augment; reserve wider swings for real combos or immediate owned upgrades.
  const hasConcreteAnchor = Boolean(comboName || ownedSynergy?.immediateUpgrade)
  const positiveNonConflictCap = hasConcreteAnchor ? 4.2 : 2.6
  const nonConflict = clamp(
    buckets.combo + buckets.route + buckets.team + buckets.timing + funBonus,
    -3,
    positiveNonConflictCap
  )
  const contributions = conflict?.hardConflict
    ? { combo: 0, route: 0, team: 0, timing: 0, conflict: -20, fun: 0, cap: 0 }
    : {
        ...buckets,
        fun: funBonus,
        cap: nonConflict - buckets.combo - buckets.route - buckets.team - buckets.timing - funBonus
      }
  return {
    hasConflict: Boolean(conflict?.hardConflict),
    comboName,
    comboPartnerName,
    comboPartnerId,
    comboDeltaFromPicked,
    comboObservedWinRate,
    comboObservedGames,
    funSignal: conflict?.hardConflict
      ? undefined
      : ownedSynergy
        ? {
            level: 'high' as const,
            label: ownedSynergy.label,
            reason: ownedSynergy.reason,
            bonusPoints: ownedSynergy.score
          }
        : fun.signal,
    routeFitTag: fun.routeFitTag,
    factors: factors.sort((a, b) => b.priority - a.priority),
    buckets: contributions,
    adjustment: conflict?.hardConflict ? -20 : buckets.conflict + nonConflict
  }
}
