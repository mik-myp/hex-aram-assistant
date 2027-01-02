import { augmentItemSynergy } from './augmentItemSynergy'
import { counterSuggestions } from './counterItemPlanner'
import { counterTiming } from './counterTiming'
import type { PurchaseConfirmationForecast } from './purchaseForecast'
import type {
  GameLiveState,
  SeedBundle,
  TacticalAdvice,
  DynamicBuildStep,
  HeroDetailGuide
} from '@shared/types'
import { reachedLateShoppingStage } from '@shared/liveStats'
import { resolveBaseItemId } from '@shared/seedMechanics'
import type { GlobalMatchContext } from './matchContext'
import { shoppingAvailability } from '@shared/augmentSelection'
import { itemFitsStyle, selectBoundFirstItem } from '../data/boundItemSelection'
import {
  canRecommendItem,
  completedItemIds,
  isBootlessHero,
  isBootQuestAugmentPicked,
  ownsItemOrEvolution
} from './itemConstraints'
import { pickedItemRequirements } from './augmentItemRules'
import {
  buildLegalItemPool,
  hasConfidentHeroItem,
  isDerivedBuildPath,
  selectPrimaryBuildPath
} from './heroItemPool'
import { CLOSE_COMBAT_RANGED_IDS } from './teamCompAnalyzer'
import { scoreDynamicItemPool } from './dynamicItemScorer'
import { computeEffectiveItemCost, planFountainSubItems } from './subItemPlanner'
import { computeFountainRationale, isDestinyWeaponPicked } from './fountainRationale'
const BOOT_IDS = new Set(['3020', '3111', '3047', '3158', '3006', '3009', '3008'])
export function planDynamicItems(
  bundle: SeedBundle,
  state: GameLiveState,
  guide: HeroDetailGuide | null,
  ctx: GlobalMatchContext,
  includeFountainShopping = true,
  previewNextOnly = false,
  forecast?: PurchaseConfirmationForecast
) {
  const { myHero, threatRadar, route } = ctx
  const shopping = shoppingAvailability(state)
  const activeArchetype = guide?.archetypes.find((a) => a.id === state.selectedArchetypeId) ?? null
  const ownedSet = new Set(state.currentItemIds)
  const gold = state.currentGold ?? 1400

  const isEffectiveAp = ctx.effectiveStyle === 'AP' || ctx.effectiveStyle === 'SUPPORT'
  const customRoute = route.source !== 'hero-default' || route.style === 'AD_CASTER'

  const heroIdForBoots = myHero?.id ?? state.myHeroId
  const ownedBootId = state.currentItemIds.find((id) => BOOT_IDS.has(id))
  const ownedCompletedCountEarly = completedItemIds(bundle, state.currentItemIds).length
  const bootlessHero = isBootlessHero(heroIdForBoots)
  const soldBootsForSixth =
    !ownedBootId && ownedCompletedCountEarly >= 5 && reachedLateShoppingStage(state)
  const targetCompletedSlots =
    bootlessHero || isBootQuestAugmentPicked(bundle, state.pickedAugmentIds) || soldBootsForSixth
      ? 6
      : 5
  const heroRange =
    state.liveStats?.stats.attackRange ??
    (myHero ? bundle.heroCombatProfiles?.[myHero.id]?.attackRange : undefined) ??
    (route.style === 'TANK' ? 175 : 500)
  const isFrontlineBootUser =
    route.style === 'TANK' ||
    heroRange < 350 ||
    (myHero?.roles.some((role) => role === 'tank' || role === 'fighter') === true &&
      !myHero.roles.includes('marksman') &&
      !myHero.roles.includes('mage'))
  const defensiveBootShare = (bootId: '3111' | '3047'): number =>
    myHero?.topShoes?.find((row) => row.itemId === bootId)?.pickRate ?? 0
  const allowMrBootOverride =
    isFrontlineBootUser ||
    defensiveBootShare('3111') >= 0.18 ||
    (threatRadar.enemyApRatio >= 0.78 && ctx.controlThreats.reducibleHardCcCount >= 3)
  const allowArmorBootOverride =
    isFrontlineBootUser ||
    defensiveBootShare('3047') >= 0.18 ||
    (threatRadar.enemyApRatio <= 0.18 && threatRadar.enemyDiveThreat >= 2)

  const reducibleCcHeavy = ctx.controlThreats.reducibleHardCcCount >= 3
  const displacementOnlyAvoidMercury = ctx.controlThreats.displacementHeavy && !threatRadar.mrFocus

  let recommendedShoe: TacticalAdvice['recommendedShoe'] = null
  if (bootlessHero || soldBootsForSixth) {
    recommendedShoe = null
  } else if (
    ctx.enemies.length >= 3 &&
    allowMrBootOverride &&
    !displacementOnlyAvoidMercury &&
    (threatRadar.mrFocus || reducibleCcHeavy) &&
    bundle.items['3111']
  ) {
    recommendedShoe = {
      itemId: '3111',
      owned: ownedSet.has('3111'),
      reason:
        reducibleCcHeavy && !threatRadar.mrFocus
          ? `敌方 ${ctx.controlThreats.reducibleHardCcNames.slice(0, 3).join('/')} 可减控硬控密集，水银鞋韧性收益高`
          : `防敌方 ${Math.round(threatRadar.enemyApRatio * 100)}% 高法伤${reducibleCcHeavy ? '与可减控硬控' : ''}`
    }
  } else if (
    ctx.enemies.length >= 3 &&
    allowArmorBootOverride &&
    threatRadar.armorFocus &&
    bundle.items['3047']
  ) {
    recommendedShoe = {
      itemId: '3047',
      owned: ownedSet.has('3047'),
      reason: '克制敌方物理菜刀队普攻'
    }
  } else if (bundle.items[route.bootId]) {
    const observedMatch = myHero?.topShoes?.some((row) => row.itemId === route.bootId)
    const cnBoot = Boolean(
      myHero && bundle.componentSources?.[`cn-boots:${myHero.id}`] && observedMatch
    )
    recommendedShoe = {
      itemId: route.bootId,
      owned: ownedSet.has(route.bootId),
      reason: customRoute
        ? `配合${route.title}${cnBoot ? ' · 国服海斗实测常见鞋' : ''}`
        : cnBoot
          ? '国服海斗实测常见鞋'
          : observedMatch
            ? `配合${route.title} · 同版本流派常见鞋`
            : `配合${route.title} · 常规鞋参考`
    }
  } else if (myHero?.topShoes?.[0] && bundle.items[myHero.topShoes[0].itemId]) {
    recommendedShoe = {
      itemId: myHero.topShoes[0].itemId,
      owned: ownedSet.has(myHero.topShoes[0].itemId),
      reason: bundle.componentSources?.[`cn-boots:${myHero.id}`]
        ? '国服海斗实测常见鞋'
        : '同版本 Mayhem 装备池·常见鞋参考'
    }
  }
  if (ownedBootId && recommendedShoe && recommendedShoe.itemId !== ownedBootId) {
    recommendedShoe.reason += '；已有其他鞋子，不要重复买，替换前评估成本'
  }

  // 2. Dynamic 5-item build plan driven by chosen archetype OR live inferred style + augments + enemy items
  const selectedPath = bundle.heroBuildPaths?.[myHero?.id ?? state.myHeroId ?? '']?.find(
    (path) => path.id === state.selectedArchetypeId && !isDerivedBuildPath(path)
  )
  const primaryPath =
    selectedPath ??
    selectPrimaryBuildPath(bundle, myHero ?? { id: state.myHeroId ?? '' }, route.style)
  const pathCore = (primaryPath?.coreItems ?? []).filter((id) =>
    itemFitsStyle(bundle, id, route.style)
  )
  const fallbackCore =
    guide?.coreBuilds
      .find((build) => build.items.some((id) => itemFitsStyle(bundle, id, route.style)))
      ?.items.filter((id) => itemFitsStyle(bundle, id, route.style)) ?? []
  const matchingCore = pathCore.length ? pathCore : fallbackCore
  const baseCore = matchingCore.length ? matchingCore : route.itemIds
  const planMap = new Map<string, DynamicBuildStep>()

  const pushStep = (
    itemId: string | null,
    sourceTag: DynamicBuildStep['sourceTag'],
    reason: string
  ): void => {
    if (!itemId) return
    const existing = planMap.get(itemId)
    if (existing) {
      if (reason && !existing.reason.includes(reason))
        existing.reason = `${existing.reason}；${reason}`
      if (sourceTag === '专治大爹' || sourceTag === '防秒抗性') existing.sourceTag = sourceTag
      return
    }
    if (!canRecommendItem(bundle, state, itemId, [...planMap.keys()])) return
    const totalCost = bundle.items[itemId].totalGold || 3000
    const owned = ownsItemOrEvolution(bundle, state.currentItemIds, itemId)
    const cost = computeEffectiveItemCost(bundle, itemId, state.currentItemIds)
    const effectiveCost = cost.fullGold > 0 ? cost.effectiveCost : totalCost
    const rem = owned ? 0 : Math.max(0, effectiveCost - gold)
    planMap.set(itemId, {
      itemId,
      owned,
      affordableNow:
        shopping.status === 'ready' && !owned && gold >= effectiveCost && effectiveCost > 0,
      goldRemaining: rem,
      sourceTag,
      reason
    })
  }

  const requirements = pickedItemRequirements(
    bundle,
    state.pickedAugmentIds,
    ownedSet,
    threatRadar.enemyApRatio,
    route.style,
    myHero?.id ?? state.myHeroId ?? undefined
  )
  for (const row of requirements.required) pushStep(row.itemId, '海克斯变阵', row.reason)

  const augmentSynergy = augmentItemSynergy(bundle, state, route.style, [...planMap.keys()])
  for (const row of augmentSynergy) {
    pushStep(row.itemId, '海克斯变阵', row.reason)
  }

  if (ownedCompletedCountEarly === 0 && isDestinyWeaponPicked(bundle, state.pickedAugmentIds)) {
    const destinyId = state.pickedAugmentIds.find((id) =>
      /^命[运定]之武器$/.test(bundle.augments[id]?.name ?? '')
    )
    const destinyStat = destinyId
      ? guide?.augments.find((a) => a.augmentId === destinyId)
      : undefined
    const destinyBound = selectBoundFirstItem(
      destinyStat?.boundItems?.filter((row) => canRecommendItem(bundle, state, row.itemId)),
      route.style,
      bundle
    )
    const destinyTargetId =
      destinyBound?.itemId ??
      baseCore.find((id) => itemFitsStyle(bundle, id, route.style) && !BOOT_IDS.has(id)) ??
      null
    if (destinyTargetId) {
      pushStep(
        destinyTargetId,
        '海克斯变阵',
        '命运之武器首件：第一件传说装会随参与击杀成长，优先尽早合成滚雪球'
      )
    }
  }

  const pickedAugStats = state.pickedAugmentIds
    .map((aid) => guide?.augments.find((a) => a.augmentId === aid))
    .filter((x): x is NonNullable<typeof x> => Boolean(x))
  const pickedTags = new Set(ctx.pickedMetas.flatMap((m) => m.tags))
  const timing = counterTiming(bundle, state, ctx)
  const counters = counterSuggestions(bundle, state, ctx, timing)
  const counterItemIds: Array<{ itemId: string; reason: string }> = counters.map(
    ({ itemId, reason }) => ({ itemId, reason })
  )

  // Archetype equipment enters the pool with ordinary scoring, never as a task requirement.
  if (activeArchetype) {
    for (const itemId of activeArchetype.recommendedItems.slice(0, 4)) {
      if (itemFitsStyle(bundle, itemId, route.style))
        pushStep(itemId, '流派定制', `流派【${activeArchetype.title}】机制参考`)
    }
    if (planMap.size === 0)
      for (const id of route.itemIds.slice(0, 4)) {
        pushStep(id, '流派定制', `${route.title} · 机制规则参考`)
      }
  } else {
    // Auto global推演: augment-bound pivot items + inferred build trajectory + standard core
    for (const pst of pickedAugStats) {
      const bound = selectBoundFirstItem(
        pst.boundItems?.filter((row) => canRecommendItem(bundle, state, row.itemId)),
        route.style,
        bundle
      )
      if (bound) {
        const amName = bundle.augments[pst.augmentId]?.name || '已拿海克斯'
        pushStep(
          bound.itemId,
          '海克斯变阵',
          `【${amName}】${bound.style || '未分流派'}首件参考，非套装顺序${bound.lowSample ? '（低样本）' : ''}`
        )
      }
    }
    if (
      (pickedTags.has('crit') || pickedTags.has('spellcrit')) &&
      isEffectiveAp &&
      route.itemIds.includes('4645')
    ) {
      pushStep('4645', '海克斯变阵', '配合暴击海克斯放大斩杀')
    }
    if (customRoute) {
      for (const itemId of route.itemIds.slice(0, 2)) {
        pushStep(
          itemId,
          route.source === 'manual' ? '流派定制' : '海克斯变阵',
          `${route.title} · 机制规则参考`
        )
      }
    } else if (baseCore[0]) {
      pushStep(baseCore[0], '常规核心', bundle.items[baseCore[0]]?.brief || '起手第一核心大件')
    }
  }

  if (!activeArchetype && !customRoute && baseCore[0]) {
    pushStep(baseCore[0], '常规核心', bundle.items[baseCore[0]]?.brief || '第一件英雄核心')
  }

  // Counter items enter slots 2–4 only after a completed core. Ally coverage stays as an optional hint.
  for (const counter of [...counters].sort(
    (a, b) => Number(!a.reason.includes('刚被')) - Number(!b.reason.includes('刚被'))
  )) {
    if (!counter.defer) pushStep(counter.itemId, counter.sourceTag, counter.reason)
  }

  // Fill remaining slots up to 5
  if (!activeArchetype) {
    let fillTag: DynamicBuildStep['sourceTag'] = '常规核心'
    if (customRoute) {
      fillTag = '海克斯变阵'
    }
    if (route.source === 'manual') {
      fillTag = '流派定制'
    }
    for (const cid of customRoute ? route.itemIds : baseCore) {
      pushStep(
        cid,
        fillTag,
        customRoute
          ? `${route.title} · 机制规则参考，非此组合的实测套装`
          : bundle.items[cid]?.brief || '英雄维度常规核心'
      )
    }
  }
  for (const sit of (guide?.situationalItems || []).slice(0, 4)) {
    if (planMap.size >= 5) break
    if (itemFitsStyle(bundle, sit.itemId, route.style))
      pushStep(sit.itemId, '常规核心', bundle.items[sit.itemId]?.brief || '后期补强神装')
  }

  if (recommendedShoe && !canRecommendItem(bundle, state, recommendedShoe.itemId))
    recommendedShoe = null
  const requiredIds = requirements.required.map((row) => row.itemId)
  const urgentCounterIds = counters
    .filter(
      (row) =>
        !row.defer &&
        (ctx.fedBoss !== null ||
          ctx.threatRadar.enemyHealThreat >= 3 ||
          ctx.threatRadar.enemyTankCount >= 3 ||
          ctx.enemyShieldThreat >= 3)
    )
    .map((row) => row.itemId)
  const contextualIds: string[] = []
  const heroId = myHero?.id ?? state.myHeroId ?? ''
  const isTankOrPureFighter =
    route.style === 'TANK' ||
    myHero?.roles.includes('tank') === true ||
    (route.style === 'AD_CASTER' &&
      myHero?.roles.includes('fighter') === true &&
      !myHero.roles.includes('assassin') &&
      !myHero.roles.includes('mage'))
  if (ctx.meleeBrawlLobby && ctx.selfHpStackEligible && isTankOrPureFighter) {
    contextualIds.push('3084', '3748', '2501', '2502')
  }
  if (ctx.heavyPokeLobby && (route.style === 'TANK' || ctx.selfShortRange)) {
    contextualIds.push('3083')
  }
  if ((threatRadar.enemyHeartsteelCount ?? 0) >= 2 || (threatRadar.enemyHealthStackers ?? 0) >= 2) {
    if (route.style.startsWith('AD_')) {
      contextualIds.push('3153')
    }
    if (route.style === 'AP') {
      contextualIds.push('6653')
    }
  }
  if (
    route.style === 'TANK' &&
    (ctx.enemyCritThreats >= 3 || (ctx.enemyCritThreats >= 2 && threatRadar.enemyApRatio <= 0.38))
  ) {
    contextualIds.push('3143')
    urgentCounterIds.unshift('3143')
  }
  if (
    route.style.startsWith('AD_') &&
    ctx.enemyShieldThreat >= 2 &&
    !ctx.team.allyAntiShieldNames.length
  ) {
    contextualIds.push('6695')
  }
  if (ctx.threatRadar.enemyTankCount >= 2 || ctx.enemyArmorStackers + ctx.enemyMrStackers >= 2) {
    if (route.style.startsWith('AD_')) {
      contextualIds.push('3036', '3033')
    }
    if (route.style === 'AP') {
      contextualIds.push('3135')
    }
  }
  const legalPool = buildLegalItemPool(
    bundle,
    state,
    route.style,
    [...requiredIds, ...augmentSynergy.map((row) => row.itemId)],
    contextualIds
  )
  const previousPlan = new Map(planMap)
  const ownedCompleted = completedItemIds(bundle, state.currentItemIds)
  const ownedSteps: DynamicBuildStep[] = ownedCompleted.map((itemId) => ({
    itemId,
    owned: true,
    affordableNow: false,
    goldRemaining: 0,
    sourceTag: '常规核心',
    reason: '已拥有成装，占用装备栏；转型时保留'
  }))
  planMap.clear()
  for (const step of ownedSteps) planMap.set(step.itemId, step)
  const manualLock = route.source === 'manual'
  const routePreferredIds = [
    ...new Set([
      ...(selectedPath
        ? [...selectedPath.coreItems, ...selectedPath.laterItems.map((r) => r.itemId)]
        : []),
      ...(activeArchetype?.recommendedItems ?? []),
      ...route.itemIds
    ])
  ]
  const effectiveBaselineIds =
    manualLock && !selectedPath && route.itemIds.length > 0
      ? [...new Set([...route.itemIds, ...baseCore])]
      : baseCore
  const scored = scoreDynamicItemPool({
    bundle,
    state,
    context: ctx,
    style: route.style,
    candidateIds: [...new Set([...previousPlan.keys(), ...legalPool, ...routePreferredIds])],
    requiredIds,
    preferredIds: augmentSynergy.map((row) => row.itemId),
    preferredAugmentItems: augmentSynergy.map(({ itemId, augmentId, origin }) => ({
      itemId,
      augmentId,
      ...(origin ? { origin } : {})
    })),
    contextualIds,
    priorityIds: urgentCounterIds,
    baselineIds: effectiveBaselineIds,
    routePreferredIds,
    manualLock,
    manualVariant: Boolean(selectedPath),
    take: previewNextOnly ? 1 : Math.max(0, targetCompletedSlots - ownedCompleted.length)
  })
  for (const row of scored) {
    const existing = previousPlan.get(row.itemId)
    const archetypeItem = activeArchetype?.recommendedItems.includes(row.itemId) ?? false
    const counterItem = counters.find((counter) => counter.itemId === row.itemId)
    if (archetypeItem) {
      row.sourceTag = '流派定制'
      row.reason = `流派【${activeArchetype?.title ?? ''}】机制参考`
      if (existing) {
        existing.sourceTag = row.sourceTag
        existing.reason = row.reason
      }
    } else if (existing && counterItem) {
      row.sourceTag = counterItem.sourceTag
      row.reason = counterItem.reason
      existing.sourceTag = counterItem.sourceTag
      existing.reason = counterItem.reason
    } else if (
      existing &&
      !['流派定制', '专治大爹', '防秒抗性', '重伤克制', '打坦穿透'].includes(existing.sourceTag)
    ) {
      existing.sourceTag = row.sourceTag
      if (existing.reason.includes('国服同流派实测常见搭配')) {
        row.reason = existing.reason
      } else {
        existing.reason = row.reason
      }
    }
    pushStep(row.itemId, row.sourceTag, row.reason)
  }
  const dynamicBuildPlan = [...ownedSteps, ...[...planMap.values()].filter((step) => !step.owned)]
  if (previewNextOnly) {
    return {
      recommendedShoe: null,
      dynamicBuildPlan,
      immediateNextItem: dynamicBuildPlan.find((step) => !step.owned) ?? null,
      fountainShopping: undefined,
      fountainRationale: null,
      counterItemIds: []
    }
  }
  const immediateNextItem =
    shopping.status === 'ready' ? (dynamicBuildPlan.find((step) => !step.owned) ?? null) : null
  const shoppingTarget =
    shopping.status === 'blocked'
      ? null
      : (immediateNextItem ?? dynamicBuildPlan.find((step) => !step.owned) ?? null)
  const hasAntiHeal = ['3033', '3165', '3075', '6609', '3123', '3916', '3076'].some((id) =>
    state.currentItemIds.some((owned) => resolveBaseItemId(owned) === id)
  )
  const antiHealTransition =
    timing.heal === 'component' &&
    includeFountainShopping &&
    !hasAntiHeal &&
    gold >= 800 &&
    gold <= 1500
      ? (
          {
            AP: '3916',
            SUPPORT: '3916',
            AD_CRIT: '3123',
            AD_ONHIT: '3123',
            AD_CASTER: '3123',
            TANK: '3076'
          } as const
        )[route.style]
      : undefined
  const fountainShopping =
    includeFountainShopping && shoppingTarget
      ? planFountainSubItems(
          bundle,
          shoppingTarget.itemId,
          state.currentItemIds,
          gold,
          antiHealTransition,
          forecast?.alternatives ?? []
        )
      : undefined
  const firstUnowned = dynamicBuildPlan.find((step) => !step.owned)
  const defenseTarget = firstUnowned
    ? counters.find((row) => row.itemId === firstUnowned.itemId)?.defense
    : undefined
  const activeAntiHealTransition =
    antiHealTransition &&
    fountainShopping?.recommendedComponents.some((comp) => comp.itemId === antiHealTransition)
      ? bundle.items[antiHealTransition]?.name
      : undefined
  const fountainRationale = computeFountainRationale(
    bundle,
    state,
    ctx,
    dynamicBuildPlan,
    scored,
    requirements.required,
    activeAntiHealTransition,
    defenseTarget
  )

  if (counterItemIds.length === 0 && immediateNextItem) {
    counterItemIds.push({
      itemId: immediateNextItem.itemId,
      reason: immediateNextItem.reason
    })
  }

  return {
    recommendedShoe,
    dynamicBuildPlan,
    immediateNextItem,
    fountainShopping,
    fountainRationale,
    counterItemIds
  }
}
