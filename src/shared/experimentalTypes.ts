export type FlashSlotPreference = 'D' | 'F'

export interface ExperimentalClientWritePreferences {
  /** Master switch (default false). Main process hard-blocks all non-GET LCU writes when false. */
  enabled: boolean
  /** Explicit user risk acknowledgment (default false). Reset to false on config import. */
  riskAcknowledged: boolean
  /** L1: Recommended summoner spells sync (manual button + optional auto-sync on hero change). */
  enableSpellSync: boolean
  autoSyncSpellsOnHeroChange: boolean
  flashSlot: FlashSlotPreference
  /** L1: Multi-archetype in-game shop item sets (Presentation A, coexists with WeGame). */
  enableItemSets: boolean
  autoSyncItemSetsOnHeroChange: boolean
  /** true = HexBuddy item sets first (focused), false = WeGame / existing item sets first. */
  focusItemSetByDefault: boolean
  /** L2: Delayed auto-accept for ReadyCheck. */
  enableAutoAccept: boolean
  autoAcceptDelayMs: number
  /** L2: Auto-skip post-game honor ballot (independent from auto play-again). */
  enableAutoSkipHonor: boolean
  /** L2: Delayed auto play-again to return to lobby (cancellable to inspect stats). */
  enableAutoPlayAgain: boolean
  autoPlayAgainDelayMs: number
  /** L3 (High Risk): Manual one-click bench swap bypassing client UI cooldown. */
  enableBenchInstantSwap: boolean
  benchInstantSwapAcknowledged: boolean
  /** L3 (Extreme Risk): Single-target one-shot auto bench snipe from right-side HUD. */
  enableBenchAutoSnipe: boolean
  benchAutoSnipeAcknowledged: boolean
  benchAutoSnipeDelayMs: number
  /** Timeout in seconds (0 = until ChampSelect ends). */
  benchAutoSnipeTimeoutSec: number
}

export type BenchSnipeTargetKind = 'waiting' | 'ally'

export type BenchSnipeStatus =
  | 'idle'
  | 'watching'
  | 'done'
  | 'timeout'
  | 'taken'
  | 'cancelled'
  | 'failed'

export interface BenchSnipeTaskState {
  status: BenchSnipeStatus
  targetHeroId: string | null
  targetKind: BenchSnipeTargetKind | null
  startedAt: number | null
  expiresAt: number | null
  message: string | null
}

export interface ExperimentalFlowState {
  pendingAutoAcceptAt: number | null
  pendingAutoPlayAgainAt: number | null
  lastSyncedItemSetHeroId: string | null
  lastSyncedItemSetCount: number
  snipeTask: BenchSnipeTaskState
}

export interface ExperimentalWriteActionResult {
  ok: boolean
  message: string
  code?: string
}

export const DEFAULT_BENCH_SNIPE_TASK: BenchSnipeTaskState = {
  status: 'idle',
  targetHeroId: null,
  targetKind: null,
  startedAt: null,
  expiresAt: null,
  message: null
}

export const DEFAULT_EXPERIMENTAL_FLOW_STATE: ExperimentalFlowState = {
  pendingAutoAcceptAt: null,
  pendingAutoPlayAgainAt: null,
  lastSyncedItemSetHeroId: null,
  lastSyncedItemSetCount: 0,
  snipeTask: { ...DEFAULT_BENCH_SNIPE_TASK }
}

export const DEFAULT_EXPERIMENTAL_CLIENT_WRITE: ExperimentalClientWritePreferences = {
  enabled: false,
  riskAcknowledged: false,
  enableSpellSync: false,
  autoSyncSpellsOnHeroChange: false,
  flashSlot: 'F',
  enableItemSets: false,
  autoSyncItemSetsOnHeroChange: false,
  focusItemSetByDefault: true,
  enableAutoAccept: false,
  autoAcceptDelayMs: 3000,
  enableAutoSkipHonor: false,
  enableAutoPlayAgain: false,
  autoPlayAgainDelayMs: 4000,
  enableBenchInstantSwap: false,
  benchInstantSwapAcknowledged: false,
  enableBenchAutoSnipe: false,
  benchAutoSnipeAcknowledged: false,
  benchAutoSnipeDelayMs: 600,
  benchAutoSnipeTimeoutSec: 15
}

export function isExperimentalWriteMasterActive(
  prefs: ExperimentalClientWritePreferences | undefined | null
): boolean {
  return Boolean(prefs?.enabled && prefs.riskAcknowledged)
}

export function hasAnyChampSelectExperimentalFeature(
  prefs: ExperimentalClientWritePreferences | undefined | null
): boolean {
  if (!isExperimentalWriteMasterActive(prefs) || !prefs) return false
  return Boolean(
    prefs.enableSpellSync ||
    prefs.enableItemSets ||
    (prefs.enableBenchInstantSwap && prefs.benchInstantSwapAcknowledged) ||
    (prefs.enableBenchAutoSnipe && prefs.benchAutoSnipeAcknowledged)
  )
}
