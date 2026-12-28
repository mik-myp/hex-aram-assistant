export type SkillOrder = 'QWE' | 'QEW' | 'WQE' | 'WEQ' | 'EQW' | 'EWQ'
export interface SanitizedParticipant {
  teamId: 100 | 200
  championId: string
  win: boolean
  spells: [string, string]
  items: string[]
  augments: string[]
  skillOrder?: SkillOrder
  /** Retained shop-core purchase order and verified augment pick positions. */
  decisionPath?: { items: string[]; picks: [string, number][] }
}

export interface SanitizedMayhemMatch {
  schemaVersion: 1
  matchHash: string
  patch: string
  queueId: 2400
  gameMode: 'KIWI'
  mapId: 12
  gameDurationSec: number
  /** Coarse five-minute bucket required to recompute the fingerprint; never a game/account ID. */
  gameCreationBucket: number
  participants: SanitizedParticipant[]
}

export type CnCountRow = [string, number, number]
export interface CnStatsSummary {
  schemaVersion: 1
  patch: string
  generatedAt: string
  matchesCount: number
  playerSamples: number
  coveredHeroes: number
  qualifiedAugmentStages: number
  qualifiedAugmentCombos: number
  qualifiedAugmentItems: number
}
export interface CnStatsIndex {
  schemaVersion: 1
  generatedAt: string
  activePatch: string
  latestPatch: string
  totalMatchesCount: number
  patches: Array<Omit<CnStatsSummary, 'schemaVersion'>>
}
export interface CnHeroStyleBucket {
  games: number
  wins: number
  boots: CnCountRow[]
  items: CnCountRow[]
  coreBuilds: Array<{ items: string[]; games: number; wins: number }>
}
export interface CnStatsOverlay {
  schemaVersion: 1
  patch: string
  generatedAt: string
  matchesCount: number
  playerSamples: number
  heroes: Record<string, [number, number]>
  heroAugments: Record<string, CnCountRow[]>
  heroAugmentStages: Record<string, Partial<Record<'1' | '2' | '3' | '4', CnCountRow[]>>>
  heroAugmentCombos: Record<
    string,
    Array<{ augmentIds: [string, string]; games: number; wins: number }>
  >
  heroBoots: Record<string, CnCountRow[]>
  heroSkillOrders?: Record<string, CnCountRow[]>
  heroAugmentItems?: Record<string, Record<string, CnCountRow[]>>
  styleAugmentItems?: Partial<
    Record<import('./buildTypes').EffectiveBuildStyle, Record<string, CnCountRow[]>>
  >
  heroDecisions?: Record<string, [string, string, number, number][]>
  heroStyleBuilds?: Record<
    string,
    Partial<Record<import('./buildTypes').EffectiveBuildStyle, CnHeroStyleBucket>>
  >
  heroItems: Record<string, CnCountRow[]>
  heroSpells: Record<string, CnCountRow[]>
  coreBuilds: Record<string, Array<{ items: string[]; games: number; wins: number }>>
}

export interface CnStatsFlushResult {
  uploaded: number
  message: string
}

export interface CnStatsStatus {
  canFlush?: boolean
  totalContributedMatches: number
  overlayPatch: string | null
  overlayMatchesCount: number
  remoteSummary?: CnStatsSummary | null
  remoteIndex?: CnStatsIndex | null
  lastPreviewMatch: SanitizedMayhemMatch | null
}
