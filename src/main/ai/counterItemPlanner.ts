import { counterTiming } from './counterTiming'
import type { DynamicBuildStep, GameLiveState, SeedBundle } from '@shared/types'
import type { GlobalMatchContext } from './matchContext'
import { canRecommendItem } from './itemConstraints'
import { COUNTER_ITEMS, defenseBenefit } from './counterItemCategories'
import { heroItemScore } from './heroItemPool'

export interface CounterSuggestion {
  itemId: string
  reason: string
  sourceTag: DynamicBuildStep['sourceTag']
  defer?: boolean
  defense?: { resistance: 'armor' | 'mr'; heroId?: string }
}

/** Rules promote this hero's measured pool. Explicit category-specific defensive exceptions are allowed. */
export function counterSuggestions(
  bundle: SeedBundle,
  state: GameLiveState,
  ctx: GlobalMatchContext,
  timing = counterTiming(bundle, state, ctx)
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
    Number(ctx.isManalessHero && bundle.items[id]?.types.includes('Mana'))
  const resolve = (
    category: keyof typeof COUNTER_ITEMS,
    sourceTag: CounterSuggestion['sourceTag'],
    reason: string,
    defer = false,
    threatHeroId?: string
  ): void => {
    const planned = result.map((row) => row.itemId)
    const candidates = COUNTER_ITEMS[category][style]
      .filter((id) => bundle.items[id] && canRecommendItem(bundle, state, id, planned))
      .sort((a, b) => manaPenalty(a) - manaPenalty(b))
    let legal = candidates
    if (category === 'penetration' && candidates.includes('3033')) {
      if (timing.heal === 'covered' && candidates.length > 1)
        legal = candidates.filter((id) => id !== '3033')
      else if (timing.combineAntiHeal) legal = ['3033']
    }
    const allyAuraOwners = team.allyUniqueAuraOwners ?? {}
    const nonDuplicateLegal = legal.filter(
      (id) => !allyAuraOwners[id as keyof typeof allyAuraOwners]
    )
    const skippedAuraId =
      nonDuplicateLegal.length > 0 && nonDuplicateLegal.length < legal.length
        ? legal.find((id) => Boolean(allyAuraOwners[id as keyof typeof allyAuraOwners]))
        : undefined
    if (nonDuplicateLegal.length > 0) legal = nonDuplicateLegal
    const measured = legal
      .filter((id) => pool.has(id))
      .sort(
        (a, b) =>
          manaPenalty(a) - manaPenalty(b) ||
          heroItemScore(bundle, heroId, b) - heroItemScore(bundle, heroId, a)
      )
    let itemId = measured[0] ?? legal[0]
    // Avoid force-injecting Terminus (3302) on heroes where Terminus is unmeasured or a tiny niche
    // (<4% pick share) when standard % armor-pen alternatives are legal.
    const heroGames = bundle.heroes[heroId]?.games ?? 0
    const heroBaseWr = bundle.heroes[heroId]?.smoothedWinRate ?? 0.5
    const terminusRow = bundle.heroItems[heroId]?.find((row) => row[0] === '3302')
    const terminusCoreOnHero = Boolean(
      terminusRow &&
      terminusRow[1] >= 500 &&
      (heroGames < 10_000 ||
        terminusRow[1] >= heroGames * 0.04 ||
        terminusRow[2] / terminusRow[1] >= heroBaseWr + 0.01)
    )
    if (
      category === 'penetration' &&
      itemId === '3302' &&
      !terminusCoreOnHero &&
      legal.some((id) => id !== '3302')
    ) {
      itemId = measured.find((id) => id !== '3302') ?? legal.find((id) => id !== '3302') ?? itemId
    }
    // For melee AP bruisers/tanks whose hero pool has 0 games on Banshee's Veil (3102) but real
    // observed MR items (Spirit Visage 3065 / Kaenic Rookern 2504 / Abyssal Mask 8020 / Force of
    // Nature 4401), recommend their actual measured MR item instead of a 0-sample Banshee's Veil.
    if (category === 'mr' && style === 'AP' && itemId === '3102' && !pool.has('3102')) {
      const measuredBruiserMr = ['3065', '2504', '8020', '4401']
        .filter((id) => pool.has(id) && canRecommendItem(bundle, state, id, planned))
        .sort((a, b) => heroItemScore(bundle, heroId, b) - heroItemScore(bundle, heroId, a))
      if (measuredBruiserMr.length > 0) itemId = measuredBruiserMr[0]
    }
    // For defensive armor/MR counters on AD carries/fighters, never force-inject a 0-sample item
    // (such as Maw 3156 on Tryndamere/Caitlyn/Ezreal) ahead of core damage items.
    const effectiveDefer =
      defer ||
      (category === 'mr' && style.startsWith('AD_') && measured.length === 0 && pool.size >= 5)
    // Against 3+ crit threats (or 2+ when Randuin's isn't severely underperforming on this tank),
    // prioritize Randuin's Omen (3143) when legal; otherwise let hero-observed armor ranking decide.
    const randuinRow = bundle.heroItems[heroId]?.find((row) => row[0] === '3143')
    const randuinSeverelyWeak = Boolean(
      randuinRow && randuinRow[1] >= 1000 && randuinRow[2] / randuinRow[1] - heroBaseWr <= -0.035
    )
    if (
      category === 'armor' &&
      tank &&
      legal.includes('3143') &&
      (ctx.enemyCritThreats >= 3 || (ctx.enemyCritThreats >= 2 && !randuinSeverelyWeak))
    ) {
      itemId = '3143'
    }
    if (!itemId) return
    if (skippedAuraId && itemId !== skippedAuraId) {
      const owner = allyAuraOwners[skippedAuraId as keyof typeof allyAuraOwners]
      const skippedName = bundle.items[skippedAuraId]?.name
      if (owner && skippedName) {
        reason += `（队友【${owner}】已出${skippedName}，避重不叠）`
      }
    }
    const defense: CounterSuggestion['defense'] =
      category === 'armor' || category === 'mr'
        ? { resistance: category, heroId: threatHeroId }
        : undefined
    const prior = result.find((row) => row.itemId === itemId)
    if (defense && !effectiveDefer && !prior?.defense) {
      const benefit = defenseBenefit(bundle, itemId, defense.resistance)
      if (benefit) reason += '，考虑' + benefit
    }
    if (prior) {
      if (!prior.defer && effectiveDefer) {
        const threatName = threatHeroId ? bundle.heroes[threatHeroId]?.name : undefined
        if (threatName && prior.defense?.resistance === category)
          prior.reason += `，留意【${threatName}】`
        return
      }
      prior.reason = `${prior.reason}；${reason}`
      if (defense && !prior.defense) {
        prior.sourceTag = sourceTag
        prior.defense = defense
      }
      prior.defer = Boolean(prior.defer && effectiveDefer)
    } else {
      if (category === 'penetration' && timing.ally && radar.enemyHealThreat >= 2)
        reason += `，队友【${timing.ally}】已出重伤`
      result.push({
        itemId,
        sourceTag,
        defense,
        reason: bundle.componentSources?.[`cn-item:${heroId}:${itemId}`]
          ? `${reason}；国服实测出装参考（相关性不代表克制收益）`
          : reason,
        defer: effectiveDefer
      })
    }
  }
  // Apply optional hints only after active purchases have claimed exclusive item groups.
  const deferred: Parameters<typeof resolve>[] = []
  const choose = (...request: Parameters<typeof resolve>) => {
    if (request[3]) deferred.push(request)
    else resolve(...request)
  }
  const healerNames = team.enemies
    .filter((p) => p.isHealer)
    .map((p) => p.name)
    .slice(0, 3)
    .join('/')
  if (radar.enemyHealThreat >= 2) {
    const { ally, heal, reflected } = timing
    if (heal !== 'covered' || ally)
      choose(
        'antiHeal',
        '重伤克制',
        ally
          ? '队友【' + ally + '】已出重伤，可延后，注意实际覆盖'
          : heal === 'hold'
            ? '已有重伤小件，先完成两件核心'
            : heal === 'component'
              ? '强回复，先补重伤小件，继续核心'
              : heal === 'core'
                ? '先完成首件核心，再考虑重伤'
                : (reflected ? '队友反伤依赖挨打，留意覆盖，' : '') + '补重伤克制 ' + healerNames,
        heal !== 'finish'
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
      !timing.canShieldBreak
    )
  }
  if (!tank && !support) {
    const { stacked: resistant, heavy: heavyResistant, tanks: frontlines } = timing
    if (timing.penetration || (ap && frontlines.length >= 2))
      choose(
        'penetration',
        '打坦穿透',
        heavyResistant.length >= 1
          ? `敌方【${heavyResistant.map((p) => p.name).join('/')}】已堆 2+ 件${ap ? '魔抗' : '护甲'}装，提前补百分比穿透`
          : frontlines.length >= 2
            ? `对抗敌方前排 ${frontlines.map((p) => p.name).join('/')}，考虑百分比穿透`
            : `敌方 ${resistant.map((p) => p.name).join('/')} 堆${ap ? '魔抗' : '护甲'}，考虑百分比穿透`,
        timing.core === 0 || !timing.penetration
      )
    if (!timing.penetration) {
      const health = team.enemies.filter((p) => p.healthStacker)
      if (health.length >= 2)
        choose(
          'health',
          '打坦穿透',
          `克制 ${health.map((p) => p.name).join('/')} 堆生命，补百分比生命伤害`
        )
    }
  }
  if (
    team.killer &&
    team.killerWarning &&
    (!ctx.fedBossHero || team.killer.isFed || state.repeatedKiller)
  ) {
    const resistance = team.killer.magicShare < 0.5 ? 'armor' : 'mr'
    const protectedMatch = timing.protectedFor(resistance)
    const activeDefense = timing.defenseFor(resistance)
    choose(
      resistance,
      '防秒抗性',
      `${team.killerWarning} · ${protectedMatch ? '已有保命，继续核心' : activeDefense ? '持续威胁' : '先保留核心进度'}`,
      !activeDefense,
      team.killer.heroId
    )
  } else if (ctx.fedBossHero) {
    const boss = team.enemies.find((p) => p.heroId === ctx.fedBossHero?.id)
    const physical = boss ? boss.magicShare < 0.5 : ctx.fedBossHero.damageType === 'AD'
    const resistance = physical ? 'armor' : 'mr'
    const protectedMatch = timing.protectedFor(resistance)
    const activeDefense = timing.defenseFor(resistance)
    choose(
      resistance,
      '专治大爹',
      `防 ${ctx.fedBoss?.kills} 杀【${ctx.fedBossHero.name}】${physical ? '物理' : '法术'}爆发` +
        (protectedMatch ? '，已有保命，继续核心' : ''),
      !activeDefense,
      ctx.fedBossHero.id
    )
  }
  if (team.resistanceFocus.mr)
    choose('mr', '防秒抗性', `敌方法伤约 ${Math.round(team.magicShare * 100)}%（装备金币估计）`)
  if (tank && (team.resistanceFocus.armor || ctx.enemyCritThreats >= 2))
    choose(
      'armor',
      '防秒抗性',
      ctx.enemyCritThreats >= 2
        ? `敌方多核暴击成型（${team.enemies
            .filter((p) => p.isCrit)
            .map((p) => p.name)
            .join('/')}），优先兰顿减暴击`
        : `敌方物理/暴击压力，针对 ${team.enemies
            .filter((p) => p.magicShare < 0.5 || p.isCrit)
            .map((p) => p.name)
            .join('/')}`
    )
  if (
    style.startsWith('AD_') &&
    ctx.controlThreats.suppressionHeroNames.length >= 1 &&
    !state.currentItemIds.includes('3140') &&
    !state.currentItemIds.includes('3139')
  ) {
    const supNames = ctx.controlThreats.suppressionHeroNames.slice(0, 2).join('/')
    const urgentSuppression =
      timing.core >= 2 ||
      Boolean(
        state.lastKillerHeroId &&
        ctx.controlThreats.suppressionHeroIds.includes(state.lastKillerHeroId)
      )
    choose(
      'qss',
      '防秒抗性',
      `敌方【${supNames}】压制大招（韧性无效），留意水银饰带/水银弯刀`,
      !urgentSuppression
    )
  }
  if ((tank || support) && team.allyFedCarry)
    choose('peel', '团队补位', `保护我方超神大核【${team.allyFedCarry.name}】，优先保排`)
  for (const request of deferred) resolve(...request)
  // Delay counters before the first core unless the live matchup is already high pressure.
  const early = timing.core === 0
  const hasHeavyEnemyResist = timing.heavy.length > 0
  const urgent =
    (radar.enemyHealThreat >= 3 && !timing.ally) ||
    radar.enemyTankCount >= 3 ||
    hasHeavyEnemyResist ||
    Boolean(ctx.fedBoss) ||
    (ctx.enemyShieldThreat >= 3 && team.allyAntiShieldNames.length === 0)
  return result.map((row) => ({ ...row, defer: row.defer || (early && !urgent) }))
}
