// Standalone wire contract. Do not import the Electron application, including its shared directory.
export type SkillOrder = 'QWE' | 'QEW' | 'WQE' | 'WEQ' | 'EQW' | 'EWQ'
export interface Participant {
  teamId: 100 | 200
  championId: string
  win: boolean
  spells: [string, string]
  items: string[]
  augments: string[]
  skillOrder?: SkillOrder
  /** Retained purchases, with each verified pick indexed by the number already acquired. */
  decisionPath?: { items: string[]; picks: [string, number][] }
}
export interface Match {
  schemaVersion: 1
  matchHash: string
  patch: string
  queueId: 2400
  gameMode: 'KIWI'
  mapId: 12
  gameDurationSec: number
  gameCreationBucket: number
  participants: Participant[]
}
export type Row = [string, number, number]
export type BuildStyle = 'AP' | 'AD_CRIT' | 'AD_ONHIT' | 'AD_CASTER' | 'TANK' | 'SUPPORT'
export interface OverlaySummary {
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
export interface HeroStyleBucket {
  games: number
  wins: number
  boots: Row[]
  items: Row[]
  coreBuilds: Array<{ items: string[]; games: number; wins: number }>
}
export interface Overlay {
  schemaVersion: 1
  patch: string
  generatedAt: string
  matchesCount: number
  playerSamples: number
  heroes: Record<string, [number, number]>
  heroAugments: Record<string, Row[]>
  heroAugmentStages: Record<string, Partial<Record<'1' | '2' | '3' | '4', Row[]>>>
  heroAugmentCombos: Record<
    string,
    Array<{ augmentIds: [string, string]; games: number; wins: number }>
  >
  heroBoots: Record<string, Row[]>
  heroSkillOrders?: Record<string, Row[]>
  heroAugmentItems?: Record<string, Record<string, Row[]>>
  styleAugmentItems?: Partial<Record<BuildStyle, Record<string, Row[]>>>
  heroDecisions?: Record<string, [string, string, number, number][]>
  heroStyleBuilds?: Record<string, Partial<Record<BuildStyle, HeroStyleBucket>>>
  heroItems: Record<string, Row[]>
  heroSpells: Record<string, Row[]>
  coreBuilds: Record<string, Array<{ items: string[]; games: number; wins: number }>>
}
