import { planDynamicItems } from './dynamicItemPlanner'
import { buildPurchaseNote, forecastConfirmation } from './purchaseForecast'
import { trustedBuildState } from './pickTrust'
import { buildHeroDetailGuide } from '../data/synergyEngine'
import { shoppingAvailability } from '@shared/augmentSelection'
import { modeRestriction } from '@shared/gameMode'
import { hudShoppingGold } from '@shared/hudProjection'
import { buildRouteOptions } from './buildRouteOptions'
import type { GameLiveState, SeedBundle, TacticalAdvice } from '@shared/types'
import { computeStatAnvilFocus } from './augmentCombos'
import { evaluateSituationalAugments } from './augmentScoring'
import { analyzeMatchContext } from './matchContext'
import { evaluateRerollAdvice } from './rerollAdvisor'
import { buildChampSelectBrief } from './champSelectBrief'
import { buildEnemyPurchaseNote } from './enemyPurchaseNote'

function buildTargetChangeReason(
  bundle: SeedBundle,
  state: GameLiveState,
  targetStep: TacticalAdvice['dynamicBuildPlan'][number] | undefined,
  enemyPurchaseNote: string | undefined
): string | undefined {
  if (!targetStep || targetStep.owned) return undefined
  const itemName = bundle.items[targetStep.itemId]?.name
  if (!itemName) return undefined
  if (enemyPurchaseNote && enemyPurchaseNote.includes(itemName)) {
    return enemyPurchaseNote
  }
  if (targetStep.sourceTag === '海克斯变阵') {
    const pickedNames = state.pickedAugmentIds
      .map((id) => bundle.augments[id]?.name)
      .filter((name): name is string => Boolean(name))
      .slice(-2)
    return pickedNames.length
      ? `因持有【${pickedNames.join('/')}】→ 下件切【${itemName}】`
      : `海克斯联动变阵 → 下件切【${itemName}】`
  }
  if (
    targetStep.sourceTag === '专治大爹' ||
    targetStep.sourceTag === '打坦穿透' ||
    targetStep.sourceTag === '重伤克制' ||
    targetStep.sourceTag === '防秒抗性'
  ) {
    const shortReason = targetStep.reason.split(/[；。]/)[0]?.trim()
    return shortReason ? `${shortReason} → 优先【${itemName}】` : undefined
  }
  return undefined
}

export { evaluateSituationalAugments }

export function computeLocalTacticalAdvice(
  bundle: SeedBundle,
  state: GameLiveState,
  selectedHeroId: string | null,
  options: { forHud?: boolean; drawerOpen?: boolean } = {}
): TacticalAdvice {
  const original = state
  state = trustedBuildState(bundle, state)
  const hudDetailed = !options.forHud || Boolean(state.isDead || options.drawerOpen)
  if (options.forHud) {
    const detailed = Boolean(state.isDead || options.drawerOpen)
    const normalizePlayer = <Player extends { kills: number; deaths: number }>(
      player: Player
    ): Player => ({
      ...player,
      kills: detailed
        ? player.kills
        : player.kills >= 6 && player.kills - player.deaths >= 4
          ? 6
          : 0,
      deaths: detailed ? player.deaths : 0
    })
    const quantizedGold = detailed ? hudShoppingGold(state.currentGold) : 0
    state = {
      ...state,
      currentGold: quantizedGold,
      allyPlayers: state.allyPlayers?.map(normalizePlayer),
      enemyPlayers: state.enemyPlayers.map(normalizePlayer),
      lastKillerHeroId: state.isDead ? state.lastKillerHeroId : null,
      liveStats: state.liveStats
        ? {
            ...state.liveStats,
            stats: {
              ...state.liveStats.stats,
              attackRange:
                state.isMelee === undefined
                  ? state.liveStats.stats.attackRange
                  : state.isMelee
                    ? 150
                    : 550
            }
          }
        : state.liveStats
    }
  }
  const heroId = selectedHeroId || state.myHeroId || Object.keys(bundle.heroes)[0]
  const guide = buildHeroDetailGuide(bundle, heroId)
  const ctx = analyzeMatchContext(bundle, state, heroId)
  const { myHero, threatRadar, fedBoss, fedBossHero } = ctx
  const shopping = shoppingAvailability(state)
  const route = ctx.route
  const restriction = modeRestriction(state)
  if (restriction)
    return {
      route,
      shopping,
      headline: restriction,
      threatRadar,
      recommendedSpells: null,
      availableArchetypes: [],
      activeArchetypeId: null,
      recommendedShoe: null,
      immediateNextItem: null,
      dynamicBuildPlan: [],
      situationalCandidates: [],
      rerollAdvice: null,
      counterItemIds: [],
      fountainRationale: null,
      nextAugmentFocus: restriction,
      playstyleTips: [restriction]
    }
  const availableArchetypes = buildRouteOptions(bundle, myHero, guide)
  const activeArchetype = guide?.archetypes.find((a) => a.id === state.selectedArchetypeId) || null

  const forecast =
    guide && shopping.status !== 'blocked' && heroId === state.myHeroId
      ? forecastConfirmation(
          bundle,
          { ...state, pickedAugmentIds: original.pickedAugmentIds },
          guide,
          heroId
        )
      : undefined
  const {
    recommendedShoe,
    dynamicBuildPlan,
    immediateNextItem,
    fountainShopping,
    fountainRationale,
    counterItemIds
  } = planDynamicItems(bundle, state, guide, ctx, hudDetailed, false, forecast)
  const currentTarget = dynamicBuildPlan.find((step) => !step.owned)?.itemId
  const note = buildPurchaseNote(bundle, currentTarget, forecast, fountainShopping)

  const rawSituationalCandidates = evaluateSituationalAugments(
    bundle,
    state,
    heroId,
    threatRadar,
    state.candidateAugmentIds,
    guide,
    ctx
  )
  const offerRarities = new Set(
    rawSituationalCandidates.map((c) => bundle.augments[c.augmentId]?.rarity)
  )
  const excluded = new Set([...state.pickedAugmentIds, ...state.candidateAugmentIds])
  const referenceIds =
    rawSituationalCandidates.length < 2
      ? []
      : (guide?.augments || [])
          .filter(
            (s) =>
              s.games > 0 &&
              !excluded.has(s.augmentId) &&
              offerRarities.has(bundle.augments[s.augmentId]?.rarity)
          )
          .map((s) => s.augmentId)
  const referenceCandidates = referenceIds.length
    ? evaluateSituationalAugments(bundle, state, heroId, threatRadar, referenceIds, guide, ctx, {
        includeRoutePreview: false
      })
    : []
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
        : ctx.inferredFromItems && ctx.effectiveStyle === 'AP' && myHero?.damageType === 'TANK'
          ? '综合全局 · 已识别法强变阵，后续装备按法术方向补齐'
          : state.pickedAugmentIds.length > 0
            ? '综合全局 · 联动已出装备、海克斯与敌我阵容动态推演'
            : '综合全局 · 联动已出装备与敌我阵容动态推演'

  const playstyleTips: string[] = route.warning ? [route.warning] : []
  if (threatRadar.allyDamageWarning) playstyleTips.push(threatRadar.allyDamageWarning)
  if (ctx.controlThreats.summaryNote) playstyleTips.push(ctx.controlThreats.summaryNote)
  if (ctx.enemyPokeThreat >= 2) {
    playstyleTips.push(`敌方 ${ctx.enemyPokeThreat} 长手消耗，优先续航或果断开团`)
  }
  if (ctx.enemyShieldThreat >= 2) {
    playstyleTips.push('敌方护盾较厚，AD 刺客/战士可考虑巨蛇之牙破盾')
  }

  const enemyPurchaseNote = buildEnemyPurchaseNote(bundle, state, ctx, dynamicBuildPlan)
  const targetStep = dynamicBuildPlan.find((step) => !step.owned)
  const targetChangeReason = buildTargetChangeReason(bundle, state, targetStep, enemyPurchaseNote)
  const anvilFocus = computeStatAnvilFocus(ctx, { bundle, state, pendingItems: dynamicBuildPlan })

  return {
    purchaseNote: note,
    ...(enemyPurchaseNote ? { enemyPurchaseNote } : {}),
    ...(targetChangeReason ? { targetChangeReason } : {}),
    pendingPurchase:
      forecast && currentTarget && forecast.alternatives.some((id) => id !== currentTarget)
        ? {
            augmentId: forecast.augmentId,
            ifConfirmedItemId:
              forecast.ifConfirmedItemId !== currentTarget
                ? forecast.ifConfirmedItemId
                : forecast.alternatives.find((id) => id !== currentTarget)!,
            pendingIds: forecast.pendingIds,
            alternatives: forecast.alternatives.filter((id) => id !== currentTarget)
          }
        : undefined,
    route,
    shopping,
    headline,
    threatRadar,
    recommendedSpells: guide?.bestSpells?.[0]?.label || null,
    availableArchetypes,
    activeArchetypeId: route.source === 'manual' ? state.selectedArchetypeId : null,
    recommendedShoe,
    immediateNextItem,
    fountainShopping,
    fountainRationale,
    champSelectBrief: buildChampSelectBrief(bundle, guide, ctx, state),
    dynamicBuildPlan,
    situationalCandidates,
    rerollAdvice,
    counterItemIds: counterItemIds.slice(0, 3),
    anvilFocus,
    nextAugmentFocus: headline,
    playstyleTips: playstyleTips.slice(0, 2),
    dataScopeNotice: `统计参考当前版本 ${bundle.meta.patch} · ${bundle.meta.modeLabel}`
  }
}
