export type PickedAugmentSource =
  | 'api-verified'
  | 'scoreboard'
  | 'auto-inferred'
  | 'user-confirmed'
  | 'simulator'
export interface PickedAugmentRecord {
  augmentId: string
  milestone: number
  source: PickedAugmentSource
  confidence: number
  evidence: string
  pickedAt: number
  offerId?: string
  roundId?: string
  boardSlot?: number
  itemsAtPick?: string[]
  candidateIds?: string[]
}
export interface PickRoundRecord {
  roundId: string
  offerId: string
  milestone: number
  candidateIds: string[]
  complete: boolean
  settledByBoard?: boolean
}
export interface RemovedAugmentRecord {
  id: string
  index: number
  record?: PickedAugmentRecord
  recordIndex: number
  boardSlot?: number
  token: string
}
export interface PendingAugmentConfirmation {
  offerId: string
  roundId?: string
  milestone: number
  candidateIds: string[]
  inferredAugmentId?: string
  inferredReason?: string
  createdAt: number
  expiresAt?: number
}
export interface LiveChampionStats {
  attackRange?: number
  abilityHaste?: number
  attackSpeed?: number
  critChance?: number
  maxHealth?: number
  maxMana?: number
  abilityPower?: number
  attackDamage?: number
  armor?: number
  magicResist?: number
  moveSpeed?: number
}
export interface LivePickSignals {
  observedAt: number
  stats: LiveChampionStats
  summonerSpells: string[]
  /** Latest local kill OR assist event, also rejects bounty-related gold jumps. */
  lastCombatEventAt: number | null
  gameTime: number
}
