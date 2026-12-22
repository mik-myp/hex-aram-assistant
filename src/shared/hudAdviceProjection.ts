import type { GameLiveState, TacticalAdvice } from './types'
import { hasHudOffer } from './hudProjection'

export function buildHudAdviceRenderKey(
  advice: TacticalAdvice | null,
  state: GameLiveState,
  drawerOpen: boolean
): string {
  if (!advice) return 'null'
  const next = advice.immediateNextItem ?? advice.dynamicBuildPlan.find((step) => !step.owned)
  return JSON.stringify({
    next: next && [next.itemId, next.sourceTag, next.reason],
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
          rationale: advice.fountainRationale,
          routes: advice.availableArchetypes
            ?.filter((route) => route.isRealPath)
            .map((route) => [route.id, route.title, route.itemPivotTip]),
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
