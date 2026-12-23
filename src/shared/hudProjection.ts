import type { GameLiveState } from './types'
import { normalizeCritChance } from './liveStats'

export function hasHudOffer(state: GameLiveState): boolean {
  return state.cardSlots.length > 0 || state.candidateAugmentIds.length > 0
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
    allyPlayers:
      detailed || hasHudOffer(state) ? livePlayerProjection(state.allyPlayers ?? []) : '',
    killer: state.isDead ? state.lastKillerHeroId : null,
    level: state.currentLevel,
    dead: state.isDead,
    milestone: state.isAugmentMilestone,
    items: [...state.currentItemIds].sort(),
    acquisition: state.itemAcquisitionOrder,
    melee: state.isMelee ?? (state.liveStats?.stats.attackRange ?? 0) < 300,
    spells: state.liveStats?.summonerSpells,
    critCapped: detailed && normalizeCritChance(state.liveStats?.stats.critChance ?? 0) >= 0.9,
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
