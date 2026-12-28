import type { GameLiveState } from './types'
import { critPurchaseDiscount, projectedMelee, reachedLateShoppingStage } from './liveStats'

export function hasHudOffer(state: GameLiveState): boolean {
  return state.cardSlots.length > 0 || state.candidateAugmentIds.length > 0
}

/** Keep Live polling, HUD refreshes and purchase calculations on the same price step. */
export function hudShoppingGold(currentGold: number): number {
  return Math.floor(Math.max(0, currentGold) / 50) * 50
}

export function isIncompleteOffer(state: GameLiveState): boolean {
  const expected = state.offerTotalSlots ?? state.cardSlots[0]?.totalSlots
  return Boolean(
    state.unrecognizedCardSlots?.length || (expected && state.candidateAugmentIds.length < expected)
  )
}

export function hudUiScaleForClientHeight(height: number, userScale = 1): number {
  return Math.max(0.66, Math.min(2.15, height / 1080)) * userScale
}

export function livePlayerProjection(
  players: readonly { heroId: string; itemIds: string[]; kills: number; deaths: number }[],
  detailed = false
): string {
  return players
    .map((player) => [
      player.heroId,
      [...player.itemIds].sort(),
      player.kills >= 6 && player.kills - player.deaths >= 4,
      ...(detailed ? [player.kills, player.deaths] : [])
    ])
    .sort((left, right) => String(left[0]).localeCompare(String(right[0])))
    .map((row) => JSON.stringify(row))
    .join(';')
}

export function buildHudStateProjectionKey(state: GameLiveState, hudDrawerOpen: boolean): string {
  const detailed = state.isDead || hudDrawerOpen
  return JSON.stringify({
    connectionMode: state.connectionMode,
    modeSupport: state.modeSupport,
    simulatorScene: state.simulatorScene,
    champSelectRefreshRevision: state.champSelectRefreshRevision,
    champSelectBenchEnabled: state.champSelectBenchEnabled,
    champSelectBenchPayloadState: state.champSelectBenchPayloadState,
    champSelectTimerPhase: state.champSelectTimerPhase ?? null,
    subset: state.subsetHeroIds ?? [],
    waitingBench: state.waitingBenchHeroIds ?? [],
    teammates: state.teammateHeroIds ?? [],
    mySpells: state.mySpellIds ?? null,
    clientZoomScale: state.clientZoomScale ?? null,
    experimentalFlow: state.experimentalFlow ?? null,
    hero: state.myHeroId,
    allies: state.allyHeroIds,
    bench: state.benchHeroIds,
    enemies: state.enemyHeroIds,
    enemyPlayers: livePlayerProjection(state.enemyPlayers, detailed),
    allyPlayers: livePlayerProjection(state.allyPlayers ?? []),
    repeated: state.isDead && state.repeatedKiller,
    killer: state.isDead ? state.lastKillerHeroId : null,
    level: state.currentLevel,
    sixthItemStage: reachedLateShoppingStage(state),
    shoppingGold: hudDrawerOpen ? hudShoppingGold(state.currentGold) : undefined,
    dead: state.isDead,
    milestone: state.isAugmentMilestone,
    items: [...state.currentItemIds].sort(),
    acquisition: state.itemAcquisitionOrder,
    melee: projectedMelee(state),
    spells: state.liveStats?.summonerSpells,
    critCapped: critPurchaseDiscount(state.liveStats?.stats.critChance),
    archetype: state.selectedArchetypeId,
    path: state.buildPathId,
    resistance: state.resistanceFocus,
    picked: state.pickedAugmentIds,
    records: state.pickedAugments,
    suppressed: state.suppressedInferredAugmentIds,
    pending: state.pendingAugmentConfirmation,
    candidates: state.candidateAugmentIds,
    slots: state.cardSlots,
    missing: state.unrecognizedCardSlots,
    total: state.offerTotalSlots,
    selection: state.augmentSelection,
    windowKind: state.targetWindowKind,
    windowContext: state.hudWindowContext,
    drawer: hudDrawerOpen
  })
}
