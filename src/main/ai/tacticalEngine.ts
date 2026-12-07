import { planDynamicItems } from './dynamicItemPlanner'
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
import { buildChampSelectBrief } from './champSelectBrief'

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
  const availableArchetypes = [...(myHero ? availableBuildStyles(myHero, bundle).map((style) => ({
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

  const { recommendedShoe, dynamicBuildPlan, immediateNextItem, fountainShopping, counterItemIds } = planDynamicItems(bundle, state, guide, ctx)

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
        : ctx.inferredFromItems && ctx.effectiveStyle === 'AP' && myHero?.damageType === 'TANK'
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

  const anvilFocus = computeStatAnvilFocus(ctx, { bundle, state, pendingItems: dynamicBuildPlan })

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
    fountainShopping,
    champSelectBrief: buildChampSelectBrief(bundle, guide, ctx, state),
    dynamicBuildPlan,
    situationalCandidates,
    rerollAdvice,
    counterItemIds: counterItemIds.slice(0, 3),
    anvilFocus,
    nextAugmentFocus: headline,
    playstyleTips: playstyleTips.slice(0, 2),
    dataScopeNotice: state.connectionMode === 'live-in-game' || state.connectionMode === 'lcu-champ-select'
      ? `活动规则未自动核验；统计仅参考所选资料 ${bundle.meta.patch} · ${bundle.meta.modeLabel}${bundle.componentSources?.core?.includes('reused_from') ? '；三件套含上游跨版本沿用，仅供参考' : ''}` : undefined
  }
}
