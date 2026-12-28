import type {
  EffectiveBuildStyle,
  FountainShoppingPlan,
  GameLiveState,
  HeroDetailGuide,
  PickedAugmentRecord,
  SeedBundle,
  TacticalAdvice
} from '@shared/types'
import { analyzeMatchContext } from './matchContext'
import { planDynamicItems } from './dynamicItemPlanner'
import { computeEffectiveItemCost } from './subItemPlanner'
import { pendingConfirmationPicks, trustedBuildState } from './pickTrust'

export interface PurchaseConfirmationForecast {
  augmentId: string
  ifConfirmedItemId: string
  style: EffectiveBuildStyle
  pendingIds: string[]
  /** All deduplicated reachable next-item targets across every non-empty confirmation subset. */
  alternatives: string[]
}

function removeMatches(inventory: string[], ids: readonly string[]): string[] {
  for (const id of ids) {
    const index = inventory.indexOf(id)
    if (index >= 0) inventory.splice(index, 1)
  }
  return inventory
}

/**
 * A pick stays active until its base items at pick time were actually sold (not merely upgraded
 * into a completed item or supplemented by unrelated defensive components like Cloth Armor).
 */
function pickBaseStillIntact(
  bundle: SeedBundle,
  state: GameLiveState,
  pick: PickedAugmentRecord
): boolean {
  if (!pick.itemsAtPick?.length) return true
  const added = removeMatches([...state.currentItemIds], pick.itemsAtPick)
  const missing = removeMatches([...pick.itemsAtPick], state.currentItemIds)
  for (const id of added) {
    if (!missing.length) break
    const used = computeEffectiveItemCost(bundle, id, missing).matchedOwnedIds
    removeMatches(missing, used)
  }
  return missing.length === 0
}

/**
 * Evaluates all non-empty confirmation subsets (up to 3 pending picks => at most 7 subsets)
 * against the current inventory so partial verification never leaves a recommended component
 * with zero deduction on a reachable confirmed target.
 */
export function forecastConfirmation(
  bundle: SeedBundle,
  state: GameLiveState,
  guide: HeroDetailGuide,
  heroId: string
): PurchaseConfirmationForecast | undefined {
  const pending = pendingConfirmationPicks(bundle, state)
    .filter((pick) => pickBaseStillIntact(bundle, state, pick))
    .slice(0, 3)
  if (!pending.length) return undefined

  const projectSubset = (subset: readonly PickedAugmentRecord[]) => {
    const confirmedSet = new Set(subset)
    const verified = trustedBuildState(bundle, {
      ...state,
      pickedAugments: state.pickedAugments?.map((p) =>
        confirmedSet.has(p) ? { ...p, source: 'scoreboard' as const, confidence: 1 } : p
      )
    })
    const ctx = analyzeMatchContext(bundle, verified, heroId)
    const next = planDynamicItems(bundle, verified, guide, ctx, false, true).dynamicBuildPlan.find(
      (step) => !step.owned
    )
    if (!next) return undefined
    return { itemId: next.itemId, style: ctx.route.style }
  }

  // Enumerate all 2^k - 1 non-empty subsets (k <= 3 -> at most 7 lightweight preview runs).
  const subsetCount = (1 << pending.length) - 1
  const reachableTargets = new Set<string>()
  let joint: { itemId: string; style: EffectiveBuildStyle } | undefined
  let firstSingle: { augmentId: string; itemId: string; style: EffectiveBuildStyle } | undefined

  for (let mask = 1; mask <= subsetCount; mask++) {
    const subset = pending.filter((_, idx) => (mask & (1 << idx)) !== 0)
    const result = projectSubset(subset)
    if (!result) continue
    reachableTargets.add(result.itemId)
    if (mask === subsetCount) joint = result
    if (subset.length === 1 && !firstSingle) {
      firstSingle = { augmentId: subset[0].augmentId, ...result }
    }
  }

  const primary = joint ?? firstSingle
  if (!primary) return undefined

  const primaryAugmentId =
    firstSingle && firstSingle.itemId === primary.itemId
      ? firstSingle.augmentId
      : pending[0].augmentId

  return {
    augmentId: primaryAugmentId,
    ifConfirmedItemId: primary.itemId,
    style: primary.style,
    pendingIds: pending.map((p) => p.augmentId),
    alternatives: [...reachableTargets]
  }
}

/**
 * Generates general, data-driven purchase guidance whenever a pending high-impact augment
 * could redirect the next completed item upon verification.
 */
export function buildPurchaseNote(
  bundle: SeedBundle,
  currentTargetId: string | undefined,
  forecast: PurchaseConfirmationForecast | undefined,
  shoppingPlan: FountainShoppingPlan | undefined
): TacticalAdvice['purchaseNote'] {
  if (!currentTargetId || !forecast) return undefined
  const divergentTargets = forecast.alternatives.filter((id) => id !== currentTargetId)
  if (!divergentTargets.length) return undefined

  const primaryAltId =
    forecast.ifConfirmedItemId !== currentTargetId
      ? forecast.ifConfirmedItemId
      : divergentTargets[0]
  const altName = bundle.items[primaryAltId]?.name ?? primaryAltId
  const augName = bundle.augments[forecast.augmentId]?.name
  const prefix = augName ? `待核验【${augName}】` : '待核验海克斯'
  const hasSharedComponents = (shoppingPlan?.recommendedComponents.length ?? 0) > 0

  return {
    augmentId: forecast.augmentId,
    itemId: currentTargetId,
    holdSynthesis: true,
    text: hasSharedComponents
      ? `${prefix}：先买通用散件，核验后若转【${altName}】可抵扣`
      : `${prefix}：暂缓合成，核验后将转【${altName}】`
  }
}
