import type { ArchetypeCard, AugmentPreferenceMode, AugmentMeta, GameLiveState, SeedBundle } from '@shared/types'
import { evaluateSpecialConflicts, findGoldenAugmentCombo } from './augmentCombos'
import type { GlobalMatchContext } from './matchContext'
import { evaluateAugmentFunSignal } from './augmentFunSignals'
import { smoothWinRate } from '../data/synergyEngine'
import { classifyCardTraits, type ScoreBucket, type ScoreFactor } from './augmentTraits'
const clamp = (n: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, n))

export function scoreFactors(bundle: SeedBundle, state: GameLiveState, ctx: GlobalMatchContext, meta: AugmentMeta,
  baseline: number, hasStage: boolean, _activeArchetype?: ArchetypeCard | null, preference?: 'favorite' | 'blacklisted',
  mode: AugmentPreferenceMode = 'balanced') {
  const tags = [...new Set([...meta.tags, ...bundle.augmentEffects?.[meta.id]?.synergyTags ?? []])]
  const traits = classifyCardTraits(meta, tags)
  const factors: ScoreFactor[] = []
  const add = (bucket: ScoreBucket, deltaPoints: number, reason: string, tag?: string, priority = 50): void => {
    factors.push({ bucket, deltaPoints, reason, tag, priority })
  }
  const hasHardCc = ctx.myHero ? bundle.heroCombatProfiles?.[ctx.myHero.id]?.hasHardCc : undefined
  const conflict = ctx.myHero && evaluateSpecialConflicts(ctx.pickedMetas, meta, ctx.myHero, ctx.isManalessHero, hasHardCc)
  if (conflict) add(conflict.hardConflict ? 'conflict' : 'conflict', conflict.penaltyPoints, conflict.reason, conflict.tag, 100)
  let comboName: string | undefined
  let comboPartnerName: string | undefined
  const observed = (bundle.heroAugmentCombos?.[ctx.myHero?.id ?? ''] ?? []).filter(row => row.games >= 100 && row.augmentIds.length === 2 &&
    row.augmentIds.includes(meta.id) && row.augmentIds.every(id => id === meta.id || state.pickedAugmentIds.includes(id)))
    .sort((a, b) => b.games - a.games)[0]
  if (observed) {
    const prior = ctx.myHero?.smoothedWinRate ?? baseline / 100
    const wr = smoothWinRate(observed.wins, observed.games, prior, 200)
    const fused = Boolean(bundle.componentSources?.[`cn-pair:${ctx.myHero?.id}:${[...observed.augmentIds].sort().join('_')}`])
    const label = fused ? '国服融合组合' : '同英雄观测组合'
    add('combo', clamp((wr - prior) * 45, -2, 2.8),
      `${label}（${observed.games}${fused ? '加权样本' : '场'} · ${(wr * 100).toFixed(1)}%胜率）；相关关系不代表选择收益`, '组合观测参考', 88)
    comboName = '已观测组合'
    comboPartnerName = bundle.augments[observed.augmentIds.find(id => id !== meta.id && state.pickedAugmentIds.includes(id)) ?? '']?.name
  } else {
    const golden = findGoldenAugmentCombo(ctx.pickedMetas, meta)
    if (golden) {
      comboName = golden.comboName
      comboPartnerName = golden.partnerName
    }
  }
  const fun = evaluateAugmentFunSignal(bundle, state, ctx, meta)
  if (ctx.builtTankCount >= 2 && traits.isFragilePenalty) {
    add('route', -1.2, '减生命机制背离已有坦克投入', '与肉装背离', 65)
  }
  if (preference === 'favorite') add('route', 0.8, '个人心愿单偏好', undefined, 30)
  if (preference === 'blacklisted') add('route', -2.5, '个人避坑名单', '⊘ 个人避坑名单', 90)
  if (!hasStage && traits.isScalingQuest) {
    if (state.currentLevel < 7) add('timing', 1.2, '早期有更多时间完成成长或任务；机制参考', '前期成长空间', 48)
    if (state.currentLevel >= 14) add('timing', -1.5, '本轮剩余成长时间有限；机制参考', '后期慢热风险', 58)
  }
  const radar = ctx.threatRadar
  if ((radar.enemyTankCount >= 2 || (radar.enemyHealthStackers ?? 0) >= 2) && traits.isTankBuster) {
    const reason = radar.enemyTankCount >= 2
      ? `针对敌方 ${radar.enemyTankCount} 名前排`
      : `针对敌方 ${radar.enemyHealthStackers} 名高血量目标`
    add('team', 1.5, reason, '🎯 敌方前排·融血牛', 68)
  }
  if (radar.enemyDiveThreat >= 2) {
    if (traits.isFragilePenalty) add('team', -2, `敌 ${radar.enemyDiveThreat} 名突进，减血加剧生存风险`, `⚠️ 敌${radar.enemyDiveThreat}突脸慎选`, 85)
    else if (traits.isAntiDive) add('team', 1.2, `防敌方 ${radar.enemyDiveThreat} 名突进`, '防突脸容错', 65)
  }
  if (ctx.fedBossHero) {
    if (traits.isAntiDive) add('team', 1.2, `防 ${radar.fedBossKills} 杀【${ctx.fedBossHero.name}】`, `🎯 防${ctx.fedBossHero.name}`, 78)
    if (traits.isFragilePenalty) add('team', -1.5, `敌方【${ctx.fedBossHero.name}】发育领先，慎减生命`, `防${ctx.fedBossHero.name}秒杀`, 80)
  }
  if (ctx.enemyPokeThreat >= 2 && traits.isSustainAntiPoke) add('team', 1, `敌 ${ctx.enemyPokeThreat} 名消耗英雄，续航有助拉扯`, '抵抗消耗', 54)
  const ownFrontline = ctx.effectiveStyle === 'TANK' || ctx.myHero?.roles.includes('fighter') === true
  const ownProtector = ctx.effectiveStyle === 'TANK' || ctx.effectiveStyle === 'SUPPORT' ||
    ctx.myHero?.roles.includes('support') === true || ctx.myHero?.roles.includes('tank') === true
  const hasProtectionOrCc = traits.isAntiDive || /禁锢|定身|击飞|晕眩|眩晕|压制|恐惧|嘲讽|魅惑|stun|root|knock.?up|suppress/i.test(traits.text)
  if (ctx.allyHasNoTank && traits.isTankCard && ownFrontline) {
    add('team', 1.3, '我方实际阵容缺少坦克前排', '🤝 补全队前排', 66)
  }
  if (ctx.team.allyHasStrongEnchanter && tags.some(tag => ['heal', 'shield', 'haste', 'onhit'].includes(tag))) {
    add('team', 0.8, '队友软辅可放大续航或持续作战收益', '🤝 联动软辅续航', 63)
  }
  if (ctx.team.allyHasNoEngage && ownFrontline && (tags.includes('mobility') || /雪球|突进|位移|进场/.test(traits.text))) {
    add('team', 1, '我方缺少先手开团，进场能力可补足阵容', '🤝 补全队先手开团', 64)
  }
  if (ctx.team.allyFedCarry && ownProtector && hasProtectionOrCc) {
    add('team', 1, `保护我方发育领先的【${ctx.team.allyFedCarry.name}】`, '🤝 保护我方大核', 67)
  }
  if (ctx.allyApCount >= 3 && (traits.isTankBuster || tags.includes('onhit') || /护甲穿透|穿甲|减抗|侵蚀|撕裂/.test(traits.text))) {
    add('team', 1, '我方偏法伤，物理穿透或特效可补充伤害结构', '🤝 破魔抗/混伤补位', 62)
  }
  const mixedDamageHero = ctx.myHero?.damageType === 'MIXED' || ctx.effectiveStyle === 'AD_ONHIT'
  if (ctx.allyAdCount >= 3 && mixedDamageHero && (tags.includes('burn') || traits.isApFriendly)) {
    add('team', 1, '我方偏物理，混伤英雄补充法术伤害可避免叠甲', '🤝 补法伤防叠甲', 61)
  }
  const buckets = { combo: 0, route: 0, team: 0, timing: 0, conflict: 0 }
  for (const factor of factors) buckets[factor.bucket] += factor.deltaPoints
  buckets.combo = clamp(buckets.combo, -2, 2.8)
  buckets.route = clamp(buckets.route, -2.5, 1.8)
  buckets.team = clamp(buckets.team, -1.2, 1.2)
  buckets.timing = clamp(buckets.timing, -1.2, 1)
  buckets.conflict = clamp(buckets.conflict, -6, 0)
  const funBonus = mode === 'fun' ? fun.signal?.bonusPoints ?? 0 : mode === 'balanced' ? fun.balancedBonus : 0
  const contextual = mode === 'winrate' ? (buckets.team + buckets.timing) * 0.2 : buckets.team + buckets.timing
  const nonConflict = clamp(buckets.combo + (mode === 'winrate' ? 0 : buckets.route) + contextual + funBonus,
    mode === 'winrate' ? -1.8 : -2.5, mode === 'fun' ? 3.8 : mode === 'winrate' ? 2 : 2.6)
  // Publish actual contributions, including the global cap, so their sum is the displayed delta.
  const contributions = conflict?.hardConflict
    ? { combo: 0, route: 0, team: 0, timing: 0, conflict: -20, fun: 0, cap: 0 }
    : { ...buckets, route: mode === 'winrate' ? 0 : buckets.route,
      team: buckets.team * (mode === 'winrate' ? 0.2 : 1), timing: buckets.timing * (mode === 'winrate' ? 0.2 : 1),
      fun: funBonus, cap: nonConflict - buckets.combo - (mode === 'winrate' ? 0 : buckets.route) - contextual - funBonus }
  return { hasConflict: Boolean(conflict?.hardConflict), comboName, comboPartnerName,
    funSignal: fun.signal, routeFitTag: fun.routeFitTag,
    factors: factors.sort((a, b) => b.priority - a.priority), buckets: contributions,
    adjustment: conflict?.hardConflict ? -20 : buckets.conflict + nonConflict }
}
