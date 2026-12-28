import type { DynamicBuildStep, GameLiveState, ItemMeta, TacticalAdvice } from './types'
import { ITEM_EVOLUTIONS, resolveBaseItemId } from './seedMechanics'
import { hasHudOffer } from './hudProjection'

export function inventoryHasItem(inventory: readonly string[], id: string): boolean {
  const base = resolveBaseItemId(id)
  return inventory.some((item) => {
    const owned = resolveBaseItemId(item)
    return owned === base || ITEM_EVOLUTIONS[base]?.includes(owned)
  })
}

/** Use one target for the bar and the drawer, even while a newer inventory awaits advice. */
export function nextBuildStep(
  advice: TacticalAdvice | null,
  inventory: readonly string[],
  items?: Record<string, ItemMeta>
): DynamicBuildStep | undefined {
  if (!advice || advice.shopping?.status === 'blocked') return
  const owned = [
    ...inventory,
    ...advice.dynamicBuildPlan.filter((step) => step.owned).map((step) => step.itemId)
  ]
  const available = (step: DynamicBuildStep) =>
    !step.owned && !inventoryHasItem(owned, step.itemId) && (!items || Boolean(items[step.itemId]))
  const next = advice.immediateNextItem
  return next && available(next) ? next : advice.dynamicBuildPlan.find(available)
}

/** Only measured routes are permanent. A chosen pivot stays visible while
 * locked, even after the engine stops suggesting the transition. */
export function visibleHudRoutes(advice: TacticalAdvice) {
  const active = advice.activeArchetypeId
  const routes = advice.availableArchetypes?.filter((r) => r.isRealPath || r.id === active) ?? []
  if (active && !routes.some((r) => r.id === active)) {
    routes.push({
      id: active,
      title: advice.route.title,
      badge: '手动锁定',
      itemPivotTip: '已锁定后续出装方向，选择自动可解除'
    })
  }
  return routes
}

export function buildHudAdviceRenderKey(
  advice: TacticalAdvice | null,
  state: GameLiveState,
  drawerOpen: boolean
): string {
  if (!advice) return 'null'
  const next = nextBuildStep(advice, state.currentItemIds)
  return JSON.stringify({
    next: next && [next.itemId, next.sourceTag, next.reason],
    purchaseNote: advice.purchaseNote,
    pendingPurchase: advice.pendingPurchase,
    drawer: drawerOpen
      ? {
          shoe: advice.recommendedShoe,
          steps: advice.dynamicBuildPlan.map((step) => [
            step.itemId,
            step.owned,
            step.sourceTag,
            step.reason
          ]),
          shield: advice.threatRadar.enemyShieldThreat,
          shopping: advice.fountainShopping,
          rationale: advice.fountainRationale,
          routes: visibleHudRoutes(advice).map((route) => [
            route.id,
            route.title,
            route.itemPivotTip
          ]),
          active: advice.activeArchetypeId,
          pivot: advice.route.pivotSuggestion,
          anvil: advice.anvilFocus
        }
      : null,
    offer: hasHudOffer(state) ? [advice.situationalCandidates, advice.rerollAdvice] : null,
    briefing:
      state.connectionMode === 'lcu-champ-select' || state.simulatorScene === 'champ-select'
        ? advice.champSelectBrief
        : null
  })
}
