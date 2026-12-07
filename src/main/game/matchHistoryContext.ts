import type { GameLiveState, LocalMatchHistoryRecord, SeedBundle } from '@shared/types'
import { analyzeMatchContext } from '../ai/matchContext'
import { matchGoldenComboNames } from '../ai/matchRecap'
import { logDiag } from '../logger/diagLogger'

/** Optional read-only snapshot. Missing telemetry stays unknown instead of becoming a negative finding. */
export function matchHistoryContext(state: GameLiveState, bundle: SeedBundle): Partial<LocalMatchHistoryRecord> {
  const snapshot: Partial<LocalMatchHistoryRecord> = {
    patch: bundle.meta.patch,
    enemyHeroIds: [...state.enemyHeroIds], allyHeroIds: [...state.allyHeroIds],
    goldenComboNames: matchGoldenComboNames(state.pickedAugmentIds, bundle)
  }
  if (!state.myHeroId || !bundle.heroes[state.myHeroId]) return snapshot
  try {
    const context = analyzeMatchContext(bundle, state, state.myHeroId)
    snapshot.buildStyle = context.effectiveStyle
    snapshot.routeTitle = context.route.title
    if (state.enemyHeroIds.length > 0 && context.enemies.length === state.enemyHeroIds.length) {
      snapshot.enemyApRatio = context.threatRadar.enemyApRatio
      snapshot.enemyTankCount = context.threatRadar.enemyTankCount
      snapshot.enemyHealThreat = context.threatRadar.enemyHealThreat
      snapshot.enemyShieldThreat = context.threatRadar.enemyShieldThreat
    }
    const others = state.allyHeroIds.filter(id => id !== state.myHeroId)
    if ((context.threatRadar.allyAntiHealNames?.length ?? 0) > 0) snapshot.allyHasAntiHeal = true
    else if (others.length === 4 && others.every(id => bundle.heroes[id] &&
      state.allyPlayers?.some(player => player.heroId === id && Array.isArray(player.itemIds)))) {
      snapshot.allyHasAntiHeal = false
    }
  } catch {
    logDiag('HISTORY', 'Optional match context unavailable; archiving base record')
  }
  return snapshot
}
