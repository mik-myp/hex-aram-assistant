import { buildHeroDetailGuide } from '../data/synergyEngine'
import { shoppingAvailability } from '@shared/augmentSelection'
import { modeRestriction } from '@shared/gameMode'
import { itemFitsStyle, selectBoundFirstItem } from '../data/boundItemSelection'
import { availableBuildStyles, routeId, ROUTE_LABELS } from './buildProfiles'
import type {
  DynamicBuildStep,
  GameLiveState,
  SeedBundle,
  TacticalAdvice,
  UserPreferences
} from '@shared/types'
import { computeStatAnvilFocus } from './augmentCombos'
import { evaluateSituationalAugments } from './augmentScoring'
import { analyzeMatchContext } from './matchContext'
import { evaluateRerollAdvice } from './rerollAdvisor'

const BOOT_IDS = new Set(['3020', '3111', '3047', '3158', '3006', '3009', '3008'])

function pickFirstExistingItem(bundle: SeedBundle, candidates: string[]): string | null {
  for (const id of candidates) {
    if (bundle.items[id]) return id
  }
  return null
}

export { evaluateSituationalAugments }

export function computeLocalTacticalAdvice(
  bundle: SeedBundle,
  state: GameLiveState,
  selectedHeroId: string | null,
  prefs?: Pick<UserPreferences, 'favoriteAugmentIds' | 'blacklistedAugmentIds'>
): TacticalAdvice {
  const heroId = selectedHeroId || state.myHeroId || Object.keys(bundle.heroes)[0]
  const guide = buildHeroDetailGuide(bundle, heroId)
  const ctx = analyzeMatchContext(bundle, state, heroId)
  const { myHero, threatRadar, fedBoss, fedBossHero } = ctx
  const shopping = shoppingAvailability(state)
  const route = ctx.route
  const restriction = modeRestriction(state)
  if (restriction) return {
    route, shopping, headline: restriction, threatRadar, recommendedSpells: null,
    availableArchetypes: [], activeArchetypeId: null, recommendedShoe: null,
    immediateNextItem: null, dynamicBuildPlan: [], situationalCandidates: [], rerollAdvice: null,
    counterItemIds: [], nextAugmentFocus: restriction, playstyleTips: [restriction]
  }
  const availableArchetypes = [...(myHero ? availableBuildStyles(myHero).map((style) => ({
    id: routeId(myHero.id, style), title: ROUTE_LABELS[style], badge: '机制路线',
    itemPivotTip: '手动锁定后统一装备、鞋子、铁砧与海克斯适配；未验证组合胜率'
  })) : []), ...(guide?.archetypes || []).map((a) => ({
    id: a.id,
    title: a.title,
    badge: a.badge,
    itemPivotTip: a.itemPivotTip
  }))]
  const activeArchetype =
    guide?.archetypes.find((a) => a.id === state.selectedArchetypeId) || null

  const ownedSet = new Set(state.currentItemIds)
  const gold = state.currentGold ?? 1400

  const isEffectiveAp = ctx.effectiveStyle === 'AP' || ctx.effectiveStyle === 'SUPPORT'
  const isEffectiveTank = ctx.effectiveStyle === 'TANK'
  const isEffectiveAd = ctx.effectiveStyle.startsWith('AD_')
  const customRoute = route.source !== 'hero-default' || route.style === 'AD_CASTER'

  // 1. Dynamic Boots recommendation
  const ownedBootId = state.currentItemIds.find((id) => BOOT_IDS.has(id))
  let recommendedShoe: TacticalAdvice['recommendedShoe'] = null
  if (ctx.enemies.length >= 3 && threatRadar.enemyApRatio >= 0.68 && bundle.items['3111']) {
    recommendedShoe = {
      itemId: '3111',
      owned: ownedSet.has('3111'),
      reason: `防敌方 ${Math.round(threatRadar.enemyApRatio * 100)}% 高法伤与控制`
    }
  } else if (ctx.enemies.length >= 3 && threatRadar.enemyAdRatio >= 0.72 && bundle.items['3047']) {
    recommendedShoe = {
      itemId: '3047',
      owned: ownedSet.has('3047'),
      reason: '克制敌方物理菜刀队普攻'
    }
  } else if (customRoute && bundle.items[route.bootId]) {
    recommendedShoe = { itemId: route.bootId, owned: ownedSet.has(route.bootId), reason: `配合${route.title}` }
  } else if (myHero?.topShoes?.[0] && bundle.items[myHero.topShoes[0].itemId]) {
    recommendedShoe = {
      itemId: myHero.topShoes[0].itemId,
      owned: ownedSet.has(myHero.topShoes[0].itemId),
      reason: '高胜率常规首选鞋'
    }
  }
  if (ownedBootId && recommendedShoe && recommendedShoe.itemId !== ownedBootId) {
    recommendedShoe.reason += '；已有其他鞋子，不要重复买，替换前评估成本'
  }

  // 2. Dynamic 5-item build plan driven by chosen archetype OR live inferred style + augments + enemy items
  const matchingCore = (guide?.coreBuilds[0]?.items || []).filter((id) => itemFitsStyle(bundle, id, route.style))
  const baseCore = matchingCore.length ? matchingCore : route.itemIds
  const planMap = new Map<string, DynamicBuildStep>()

  const pushStep = (
    itemId: string | null,
    sourceTag: DynamicBuildStep['sourceTag'],
    reason: string
  ): void => {
    if (!itemId || !bundle.items[itemId] || planMap.has(itemId)) return
    const totalCost = bundle.items[itemId].totalGold || 3000
    const owned = ownedSet.has(itemId)
    const rem = owned ? 0 : Math.max(0, totalCost - gold)
    planMap.set(itemId, {
      itemId,
      owned,
      affordableNow: shopping.status === 'ready' && !owned && gold >= totalCost && totalCost > 0,
      goldRemaining: rem,
      sourceTag,
      reason
    })
  }

  const pickedAugStats = state.pickedAugmentIds
    .map((aid) => guide?.augments.find((a) => a.augmentId === aid))
    .filter((x): x is NonNullable<typeof x> => Boolean(x))
  const pickedTags = new Set(ctx.pickedMetas.flatMap((m) => m.tags))
  const counterItemIds: Array<{ itemId: string; reason: string }> = []

  // When the player explicitly picks a build archetype, lead directly with its 4 distinct core items!
  if (activeArchetype) {
    for (const itemId of activeArchetype.recommendedItems.slice(0, 4)) {
      if (itemFitsStyle(bundle, itemId, route.style)) pushStep(itemId, '流派定制', `流派【${activeArchetype.title}】机制参考`)
    }
    if (planMap.size === 0) for (const id of route.itemIds.slice(0, 4)) {
      pushStep(id, '流派定制', `${route.title} · 机制规则参考`)
    }
  } else {
    // Auto global推演: augment-bound pivot items + inferred build trajectory + standard core
    for (const pst of pickedAugStats) {
      const bound = selectBoundFirstItem(pst.boundItems, route.style, bundle)
      if (bound) {
        const amName = bundle.augments[pst.augmentId]?.name || '已拿海克斯'
        pushStep(bound.itemId, '海克斯变阵', `【${amName}】${bound.style || '未分流派'}首件参考，非套装顺序${bound.lowSample ? '（低样本）' : ''}`)
      }
    }
    if (pickedTags.has('crit') && isEffectiveAp) {
      pushStep('4645', '海克斯变阵', '配合暴击海克斯放大斩杀')
    }
    if (customRoute) {
      for (const itemId of route.itemIds.slice(0, 2)) {
        pushStep(itemId, route.source === 'manual' ? '流派定制' : '海克斯变阵', `${route.title} · 机制规则参考`)
      }
    } else if (baseCore[0]) {
      pushStep(baseCore[0], '常规核心', bundle.items[baseCore[0]]?.brief || '起手第一核心大件')
    }
  }

  // Anti-fed-boss counter
  if (fedBossHero) {
    if (fedBossHero.roles.includes('assassin') || fedBossHero.damageType === 'AD') {
      const bossDef = isEffectiveTank
        ? pickFirstExistingItem(bundle, ['3143', '3075'])
        : isEffectiveAp
          ? pickFirstExistingItem(bundle, ['3157'])
          : pickFirstExistingItem(bundle, ['6333', '3026'])
      if (bossDef) {
        const why = `专防敌方 ${fedBoss!.kills} 杀大爹【${fedBossHero.name}】切入秒杀`
        counterItemIds.push({ itemId: bossDef, reason: why })
        if (!activeArchetype && state.currentItemIds.length >= 1) {
          pushStep(bossDef, '专治大爹', why)
        }
      }
    } else if (fedBossHero.roles.includes('tank') || fedBossHero.damageType === 'TANK') {
      const bossBuster = isEffectiveAp
        ? pickFirstExistingItem(bundle, ['6653', '3135'])
        : pickFirstExistingItem(bundle, ['3153', '3036'])
      if (bossBuster) {
        const why = `专克敌方 ${fedBoss!.kills} 杀大肉【${fedBossHero.name}】`
        counterItemIds.push({ itemId: bossBuster, reason: why })
        if (!activeArchetype && state.currentItemIds.length >= 1) {
          pushStep(bossBuster, '专治大爹', why)
        }
      }
    }
  }

  // Anti-heal counter
  if (threatRadar.enemyHealThreat >= 2) {
    const antiHealId = isEffectiveTank
      ? pickFirstExistingItem(bundle, ['3075'])
      : isEffectiveAp
        ? pickFirstExistingItem(bundle, ['3165'])
        : pickFirstExistingItem(bundle, ['3033', '6609'])
    if (antiHealId) {
      const why = '敌方回血极猛，必挂重伤压制续航'
      counterItemIds.push({ itemId: antiHealId, reason: why })
      pushStep(antiHealId, '重伤克制', why)
    }
  }

  // Tank-buster & enemy armor/MR stacking counters
  if ((threatRadar.enemyTankCount >= 2 || ctx.enemyArmorStackers >= 2 || ctx.enemyMrStackers >= 2) && !isEffectiveTank) {
    const penId = isEffectiveAp
      ? ctx.enemyMrStackers >= 2
        ? pickFirstExistingItem(bundle, ['3135', '6653'])
        : pickFirstExistingItem(bundle, ['6653', '3135'])
      : ctx.enemyArmorStackers >= 2
        ? pickFirstExistingItem(bundle, ['3036', '3033', '3153'])
        : pickFirstExistingItem(bundle, ['3153', '3036'])
    if (penId) {
      const why =
        ctx.enemyArmorStackers >= 2 && isEffectiveAd
          ? `敌方 ${ctx.enemyArmorStackers} 人已堆护甲，优先补穿甲`
          : ctx.enemyMrStackers >= 2 && isEffectiveAp
            ? `敌方 ${ctx.enemyMrStackers} 人已堆魔抗，优先补法穿`
            : `打穿敌方 ${threatRadar.enemyTankCount} 名重装前排`
      counterItemIds.push({ itemId: penId, reason: why })
      pushStep(penId, '打坦穿透', why)
    }
  }

  // Tank anti-crit & High AP MR counters
  if (isEffectiveTank && ctx.enemyCritThreats >= 2) {
    const randuin = pickFirstExistingItem(bundle, ['3143'])
    if (randuin) {
      const why = `敌方 ${ctx.enemyCritThreats} 名暴击输出，兰顿大幅减伤`
      counterItemIds.push({ itemId: randuin, reason: why })
      pushStep(randuin, '防秒抗性', why)
    }
  }

  if (threatRadar.enemyApRatio >= 0.65 || (isEffectiveTank && ctx.enemyPokeThreat >= 3)) {
    const mrId = isEffectiveTank
      ? pickFirstExistingItem(bundle, ['2504', '3065'])
      : isEffectiveAd
        ? pickFirstExistingItem(bundle, ['3156'])
        : pickFirstExistingItem(bundle, ['3102'])
    if (mrId) {
      const why = `敌方 ${Math.round(threatRadar.enemyApRatio * 100)}% 法伤/消耗，补魔抗防压血`
      counterItemIds.push({ itemId: mrId, reason: why })
      pushStep(mrId, '防秒抗性', why)
    }
  }

  // Fill remaining slots up to 5
  if (!activeArchetype) {
    const fillTag: DynamicBuildStep['sourceTag'] =
      route.source === 'manual' ? '流派定制' : customRoute ? '海克斯变阵' : '常规核心'
    for (const cid of customRoute ? route.itemIds : baseCore) {
      pushStep(cid, fillTag, customRoute
        ? `${route.title} · 机制规则参考，非此组合的实测套装` : bundle.items[cid]?.brief || '英雄维度常规核心')
    }
  }
  for (const sit of (guide?.situationalItems || []).slice(0, 4)) {
    if (planMap.size >= 5) break
    if (itemFitsStyle(bundle, sit.itemId, route.style)) pushStep(sit.itemId, '常规核心', bundle.items[sit.itemId]?.brief || '后期补强神装')
  }

  const dynamicBuildPlan = [...planMap.values()].slice(0, 5)
  const immediateNextItem = shopping.status === 'ready'
    ? dynamicBuildPlan.find((s) => !s.owned) || null : null

  if (counterItemIds.length === 0 && immediateNextItem) {
    counterItemIds.push({
      itemId: immediateNextItem.itemId,
      reason: immediateNextItem.reason
    })
  }

  const scoringOptions = { activeArchetype,
    favoriteAugmentIds: prefs?.favoriteAugmentIds,
    blacklistedAugmentIds: prefs?.blacklistedAugmentIds }
  const rawSituationalCandidates = evaluateSituationalAugments(
    bundle,
    state,
    heroId,
    threatRadar,
    state.candidateAugmentIds,
    guide,
    ctx,
    scoringOptions
  )
  const offerRarities = new Set(rawSituationalCandidates.map((c) => bundle.augments[c.augmentId]?.rarity))
  const excluded = new Set([...state.pickedAugmentIds, ...state.candidateAugmentIds])
  const referenceIds = rawSituationalCandidates.length < 2 ? [] : (guide?.augments || [])
    .filter((s) => s.games > 0 && !excluded.has(s.augmentId) &&
      offerRarities.has(bundle.augments[s.augmentId]?.rarity)).map((s) => s.augmentId)
  const referenceCandidates = referenceIds.length ? evaluateSituationalAugments(bundle, state, heroId,
    threatRadar, referenceIds, guide, ctx, { ...scoringOptions, includeRoutePreview: false }) : []
  const { annotatedCandidates: situationalCandidates, rerollAdvice } = evaluateRerollAdvice(
    bundle,
    state.pickedAugmentIds,
    rawSituationalCandidates,
    referenceCandidates
  )

  const headline = activeArchetype
    ? `流派路线 · ${activeArchetype.title}（${activeArchetype.badge}）`
    : route.source === 'manual'
      ? `流派路线 · ${route.title}（手动锁定）`
      : fedBossHero
        ? `综合全局 · 留意敌方 ${fedBoss!.kills} 杀【${fedBossHero.name}】威胁`
        : ctx.inferredFromItems && isEffectiveAp && myHero?.damageType === 'TANK'
          ? '综合全局 · 已识别法强变阵，联动出装与海克斯推荐'
          : state.pickedAugmentIds.length > 0
            ? '综合全局 · 联动已出装备、海克斯与敌我阵容动态推演'
            : '综合全局 · 联动已出装备与敌我阵容动态推演'

  const playstyleTips: string[] = route.warning ? [route.warning] : []
  if (threatRadar.allyDamageWarning) playstyleTips.push(threatRadar.allyDamageWarning)
  if (ctx.enemyPokeThreat >= 2) {
    playstyleTips.push(`敌方 ${ctx.enemyPokeThreat} 长手消耗，优先续航或果断开团`)
  }
  if (ctx.enemyShieldThreat >= 2) {
    playstyleTips.push('敌方护盾较厚，AD 刺客/战士可考虑巨蛇之牙破盾')
  }

  const anvilFocus = computeStatAnvilFocus(ctx)

  return {
    route,
    shopping,
    headline,
    threatRadar,
    recommendedSpells: guide?.bestSpells?.[0]?.label || null,
    availableArchetypes,
    activeArchetypeId: route.source === 'manual' ? state.selectedArchetypeId : null,
    recommendedShoe,
    immediateNextItem,
    dynamicBuildPlan,
    situationalCandidates,
    rerollAdvice,
    counterItemIds: counterItemIds.slice(0, 3),
    anvilFocus,
    nextAugmentFocus: headline,
    playstyleTips: playstyleTips.slice(0, 2),
    dataScopeNotice: state.connectionMode === 'live-in-game' || state.connectionMode === 'lcu-champ-select'
      ? `活动规则未自动核验；统计仅参考所选资料 ${bundle.meta.patch} · ${bundle.meta.modeLabel}` : undefined
  }
}
