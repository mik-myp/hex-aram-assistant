import type {
  AugmentRarity,
  GameLiveState,
  HeroSynergySimulationResult,
  SeedBundle
} from '@shared/types'
import { buildHeroDetailGuide } from '../data/synergyEngine'
import { evaluateSituationalAugments } from './augmentScoring'
import { planDynamicItems } from './dynamicItemPlanner'
import { analyzeMatchContext } from './matchContext'

const VALID_RARITIES = new Set<AugmentRarity>(['prismatic', 'gold', 'silver'])

function buildSyntheticLiveState(heroId: string, pickedAugmentIds: string[]): GameLiveState {
  const level = pickedAugmentIds.length >= 2 ? 11 : pickedAugmentIds.length === 1 ? 7 : 3
  return {
    connectionMode: 'simulator',
    modeSupport: {
      status: 'supported',
      queueId: 2400,
      gameId: null,
      ruleset: 'unverified',
      reason: 'hero-synergy-simulator'
    },
    myHeroId: heroId,
    allyHeroIds: [heroId],
    benchHeroIds: [],
    enemyHeroIds: [],
    enemyPlayers: [],
    allyPlayers: [],
    currentLevel: level,
    currentGold: 3200,
    isDead: true,
    isAugmentMilestone: true,
    currentItemIds: [],
    pickedAugmentIds,
    candidateAugmentIds: [],
    cardSlots: [],
    lastUpdatedAt: 0
  }
}

/**
 * Pure read-only "what to pick next + live build route recalc" simulator for HeroGuide.
 * Reuses the exact same in-game augment & dynamic-item engines without duplicating scoring rules.
 */
export function simulateHeroSynergy(
  bundle: SeedBundle,
  heroId: string,
  rawPickedIds: readonly string[],
  rarityFilter: 'all' | AugmentRarity = 'all'
): HeroSynergySimulationResult | null {
  if (!bundle.heroes[heroId]) return null
  const guide = buildHeroDetailGuide(bundle, heroId)
  if (!guide) return null

  const pickedAugmentIds = [...new Set(rawPickedIds)]
    .filter((id) => Boolean(bundle.augments[id]) && !bundle.excludedAugmentIds?.includes(id))
    .slice(0, 2)

  const baselineState = buildSyntheticLiveState(heroId, [])
  const baselineCtx = analyzeMatchContext(bundle, baselineState, heroId)
  const baselinePlan = planDynamicItems(bundle, baselineState, guide, baselineCtx, false, false)
  const baselineItemIds = baselinePlan.dynamicBuildPlan.slice(0, 5).map((step) => step.itemId)

  const simState = buildSyntheticLiveState(heroId, pickedAugmentIds)
  const simCtx = analyzeMatchContext(bundle, simState, heroId)
  const simPlan = planDynamicItems(bundle, simState, guide, simCtx, false, false)
  const simulatedItemIds = simPlan.dynamicBuildPlan.slice(0, 5).map((step) => step.itemId)

  const routeChanged =
    pickedAugmentIds.length > 0 &&
    (baselineCtx.route.style !== simCtx.route.style ||
      baselineItemIds[0] !== simulatedItemIds[0] ||
      baselineItemIds.join(',') !== simulatedItemIds.join(','))

  const pickedSet = new Set(pickedAugmentIds)
  const candidateIds = guide.augments
    .filter((row) => {
      if (pickedSet.has(row.augmentId) || bundle.excludedAugmentIds?.includes(row.augmentId)) {
        return false
      }
      const meta = bundle.augments[row.augmentId]
      if (!meta) return false
      if (
        rarityFilter !== 'all' &&
        VALID_RARITIES.has(rarityFilter) &&
        meta.rarity !== rarityFilter
      ) {
        return false
      }
      return true
    })
    .map((row) => row.augmentId)

  const evaluated = candidateIds.length
    ? evaluateSituationalAugments(
        bundle,
        simState,
        heroId,
        simCtx.threatRadar,
        candidateIds,
        guide,
        simCtx,
        { includeRoutePreview: false }
      )
    : []

  const nextAugments = evaluated
    .filter((ev) => !ev.excluded && !ev.hasConflict)
    .sort((a, b) => {
      // rankingScore already includes combo & situational adjustments; apply only a light
      // synergy tiebreaker so high-WR reliable combos lead without lifting weak negative-WR cards.
      const aScore = a.rankingScore + (pickedAugmentIds.length > 0 && a.comboName ? 0.6 : 0)
      const bScore = b.rankingScore + (pickedAugmentIds.length > 0 && b.comboName ? 0.6 : 0)
      return bScore - aScore
    })
    .slice(0, 10)
    .map((ev) => {
      const meta = bundle.augments[ev.augmentId]
      return {
        augmentId: ev.augmentId,
        name: meta?.name ?? ev.augmentId,
        rarity: meta?.rarity ?? ('gold' as const),
        rankingScore: ev.rankingScore,
        deltaFromHero: ev.statistics?.deltaFromHero ?? 0,
        observedWinRate: ev.statistics?.observedWinRate ?? null,
        games: ev.statistics?.games ?? 0,
        primaryTag: ev.primaryTag,
        comboName: ev.comboName,
        comboPartnerName: ev.comboPartnerName,
        reason: ev.situationReasons[0] ?? ev.primaryTag
      }
    })

  return {
    heroId,
    pickedAugmentIds,
    routeTitle: simCtx.route.title,
    baselineRouteTitle: baselineCtx.route.title,
    routeChanged,
    routeReason: simCtx.route.warning ?? simPlan.dynamicBuildPlan[0]?.reason,
    recommendedShoeId: simPlan.recommendedShoe?.itemId ?? null,
    baselineItemIds,
    simulatedItemIds,
    nextAugments
  }
}
