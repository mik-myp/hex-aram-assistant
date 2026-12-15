export type PickedAugmentSource = 'api-verified' | 'auto-inferred' | 'user-confirmed' | 'simulator'
export interface PickedAugmentRecord {
  augmentId: string
  milestone: number
  source: PickedAugmentSource
  confidence: number
  evidence: string
  pickedAt: number
}
export interface PendingAugmentConfirmation {
  offerId: string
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
