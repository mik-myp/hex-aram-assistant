import type { DynamicBuildStep, GameLiveState, SeedBundle } from '@shared/types'
import type { GlobalMatchContext } from './matchContext'
import { ANTI_HEAL_COMPONENT_IDS, canRecommendItem, completedItemIds } from './itemConstraints'
import { COUNTER_ITEMS } from './counterItemCategories'
import { heroItemScore } from './heroItemPool'
export interface CounterSuggestion {
  itemId: string
  reason: string
  sourceTag: DynamicBuildStep['sourceTag']
  defer?: boolean
}

/** Rules promote this hero's measured pool. Explicit category-specific defensive exceptions are allowed. */
export function counterSuggestions(
  bundle: SeedBundle,
  state: GameLiveState,
  ctx: GlobalMatchContext
): CounterSuggestion[] {
  const { team, effectiveStyle: style, threatRadar: radar } = ctx
  const ap = style === 'AP'
  const tank = style === 'TANK'
  const support = style === 'SUPPORT'
  const heroId = ctx.myHero?.id ?? state.myHeroId ?? ''
  const pool = new Set([
    ...(bundle.heroItems[heroId] ?? []).map((row) => row[0]),
    ...(bundle.coreBuilds[heroId] ?? []).flatMap((row) => row.items)
  ])
  const result: CounterSuggestion[] = []
  const manaPenalty = (id: string) =>
    Number(ctx.isManalessHero && bundle.items[id].types.includes('Mana'))
  const choose = (
    category: keyof typeof COUNTER_ITEMS,
    sourceTag: CounterSuggestion['sourceTag'],
    reason: string,
    defer = false
  ): void => {
    const planned = result.map((row) => row.itemId)
    const legal = COUNTER_ITEMS[category][style]
      .filter((id) => bundle.items[id] && canRecommendItem(bundle, state, id, planned))
      .sort((a, b) => manaPenalty(a) - manaPenalty(b))
    const measured = legal
      .filter((id) => pool.has(id))
      .sort(
        (a, b) =>
          manaPenalty(a) - manaPenalty(b) ||
          heroItemScore(bundle, heroId, b) - heroItemScore(bundle, heroId, a)
      )
    // Category tables explicitly allow route-specific utility and defensive exceptions.
    const itemId = measured[0] ?? legal[0]
    if (!itemId) return
    const prior = result.find((row) => row.itemId === itemId)
    if (prior) {
      prior.reason = `${prior.reason}；${reason}`
      if (sourceTag === '专治大爹' || sourceTag === '防秒抗性') prior.sourceTag = sourceTag
      prior.defer ||= defer
    } else
      result.push({
        itemId,
        sourceTag,
        reason: bundle.componentSources?.[`cn-item:${heroId}:${itemId}`]
          ? `${reason}；国服实测出装参考（相关性不代表克制收益）`
          : reason,
        defer
      })
  }
  const healerNames = team.enemies
    .filter((p) => p.isHealer)
    .map((p) => p.name)
    .slice(0, 3)
    .join('/')
  if (radar.enemyHealThreat >= 2) {
    const ally = team.allyAntiHealNames[0]
    const completedCount = completedItemIds(bundle, state.currentItemIds).length
    const hasAntiHealComponent = state.currentItemIds.some((id) => ANTI_HEAL_COMPONENT_IDS.has(id))
    const deferForComponent = hasAntiHealComponent && completedCount < 2
    choose(
      'antiHeal',
      '重伤克制',
      ally
        ? `队友【${ally}】已出重伤，可延后或省格；对方 ${healerNames}`
        : deferForComponent
          ? `已备 800 重伤小件，先出完前两件核心再升级成装；针对 ${healerNames}`
          : `补全队缺重伤，克制 ${healerNames}`,
      Boolean(ally) || deferForComponent
    )
  }
  if (ctx.enemyShieldThreat >= 2) {
    const ally = team.allyAntiShieldNames[0]
    choose(
      'antiShield',
      ally ? '团队补位' : '打坦穿透',
      ally
        ? `队友【${ally}】已有破盾，可延后`
        : `全队缺破盾，针对 ${team.enemies
            .filter((p) => p.isShielder)
            .map((p) => p.name)
            .join('/')}`,
      Boolean(ally)
    )
  }
  if (!tank && !support) {
    const resistant = ap
      ? team.enemies.filter((p) => p.mrStacker)
      : team.enemies.filter((p) => p.armorStacker)
    const heavyResistant = ap
      ? team.enemies.filter((p) => p.mrItemCount >= 2)
      : team.enemies.filter((p) => p.armorItemCount >= 2)
    const frontlines = team.enemies.filter((p) => p.style === 'TANK')
    if (frontlines.length >= 2 || resistant.length >= 2 || heavyResistant.length >= 1)
      choose(
        'penetration',
        '打坦穿透',
        heavyResistant.length >= 1
          ? `敌方【${heavyResistant.map((p) => p.name).join('/')}】已堆 2+ 件${ap ? '魔抗' : '护甲'}装，提前补百分比穿透`
          : frontlines.length >= 2
            ? `对抗敌方前排 ${frontlines.map((p) => p.name).join('/')}，考虑百分比穿透`
            : `敌方 ${resistant.map((p) => p.name).join('/')} 堆${ap ? '魔抗' : '护甲'}，考虑百分比穿透`
      )
    else {
      const health = team.enemies.filter((p) => p.healthStacker)
      if (health.length >= 2)
        choose(
          'health',
          '打坦穿透',
          `克制 ${health.map((p) => p.name).join('/')} 堆生命，补百分比生命伤害`
        )
    }
  }
  if (team.killer && team.killerWarning) {
    const physical = team.killer.magicShare < 0.5
    choose(
      physical ? 'armor' : 'mr',
      '防秒抗性',
      `${team.killerWarning} → 优先考虑${physical ? '护甲/金身' : '魔抗'}防爆发`
    )
  } else if (ctx.fedBossHero) {
    const boss = team.enemies.find((p) => p.heroId === ctx.fedBossHero?.id)
    const physical = boss ? boss.magicShare < 0.5 : ctx.fedBossHero.damageType === 'AD'
    choose(
      physical ? 'armor' : 'mr',
      '专治大爹',
      `防 ${ctx.fedBoss?.kills} 杀【${ctx.fedBossHero.name}】${physical ? '物理' : '法术'}爆发`
    )
  }
  if (team.resistanceFocus.mr)
    choose(
      'mr',
      '防秒抗性',
      `敌方法伤约 ${Math.round(team.magicShare * 100)}%（装备金币估计），补魔抗`
    )
  if (tank && (team.resistanceFocus.armor || ctx.enemyCritThreats >= 2))
    choose(
      'armor',
      '防秒抗性',
      `敌方物理/暴击压力，针对 ${team.enemies
        .filter((p) => p.magicShare < 0.5 || p.isCrit)
        .map((p) => p.name)
        .join('/')}`
    )
  if ((tank || support) && team.allyFedCarry)
    choose('peel', '团队补位', `保护我方超神大核【${team.allyFedCarry.name}】，优先保排`)
  // Delay counters before the first core unless the live matchup is already high pressure.
  const early = completedItemIds(bundle, state.currentItemIds).length === 0
  const hasHeavyEnemyResist = ap
    ? team.enemies.some((p) => p.mrItemCount >= 2)
    : team.enemies.some((p) => p.armorItemCount >= 2)
  const urgent =
    (radar.enemyHealThreat >= 3 && team.allyAntiHealNames.length === 0) ||
    radar.enemyTankCount >= 3 ||
    hasHeavyEnemyResist ||
    Boolean(ctx.fedBoss) ||
    (ctx.enemyShieldThreat >= 3 && team.allyAntiShieldNames.length === 0)
  return result.map((row) => ({ ...row, defer: row.defer || (early && !urgent) }))
}
