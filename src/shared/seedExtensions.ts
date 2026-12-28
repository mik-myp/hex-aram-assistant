import type { EffectiveBuildStyle } from './buildTypes'
import type { HeroSkillBalanceAdjustment } from './heroBalance'

export interface ItemConstraint {
  purchasable: boolean
  acquisition?: 'shop' | 'grant' | 'quest'
  evolvesInto?: string[]
  exclusiveGroups?: string[]
  rangeReq?: 'melee' | 'ranged'
  armor?: number
  mr?: number
  hp?: number
  ap?: number
  ad?: number
  hasHeal?: boolean
  hasAntiHeal?: boolean
  hasCrit?: boolean
  hasOnHit?: boolean
}
export interface HeroCombatProfile {
  attackRange: number
  damageShareSource?: 'observed' | 'role-prior'
  magicDamageShare: number
  hasHardCc: boolean
  isHeavyHealer: boolean
  isHeavyShielder: boolean
  isHeavyPoke: boolean
  isDiveThreat: boolean
}
export interface ItemRecipe {
  from: string[]
  totalGold: number
  baseGold: number
}
export interface AugmentEffect {
  rangeChange?: 'melee' | 'ranged'
  rangeBonus?: number
  rangeBonusMelee?: number
  requiredItems?: string[]
  anyOfItems?: string[]
  givesItems?: string[]
  laterFreeItems?: string[]
  combinesInto?: string
  grantsGold?: number
  grantsSummonerSpell?: string
  grantsSummonerSpells?: string[]
  shiftsStyleTo?: EffectiveBuildStyle
  synergyTags?: string[]
  allowsExclusiveGroups?: string[]
}
export interface HeroBuildPath {
  id: string
  style: EffectiveBuildStyle
  label: string
  games: number
  wins: number
  coreItems: string[]
  boots: string[]
  laterItems: Array<{ itemId: string; games: number }>
  source?: 'derived-from-aramhex' | 'cn-crowdsourced'
}
export interface SeedBundleV2Extensions {
  /** Calibrated probabilities are separate from the retained integer observation counters. */
  cnCalibratedWinRates?: Record<string, number>
  cnDecisionEvidence?: Record<string, { games: number; wins: number; weight: number }>
  styleAugmentItems?: Partial<
    Record<EffectiveBuildStyle, Record<string, Array<[string, number, number]>>>
  >
  componentSources?: Record<string, string>
  excludedAugmentIds?: string[]
  provisionalAugments?: Record<string, { games: number; wins: number; note?: string }>
  heroAugmentStages?: Record<
    string,
    Partial<Record<'1' | '2' | '3' | '4', Array<[string, number, number]>>>
  >
  heroAugmentCombos?: Record<string, Array<{ augmentIds: string[]; games: number; wins: number }>>
  heroSkillOrders?: Record<string, Array<[string, number, number]>>
  heroBuildPaths?: Record<string, HeroBuildPath[]>
  itemConstraints?: Record<string, ItemConstraint>
  itemRecipes?: Record<string, ItemRecipe>
  heroModeModifiers?: Record<
    string,
    {
      damageDealt?: number
      damageTaken?: number
      healing?: number
      shielding?: number
      tenacity?: number
      abilityHaste?: number
    }
  >
  /** Official Riot ARAM: Mayhem (`Kiwi`/`ARAM`) skill-level balance overrides per champion. */
  heroSkillBalance?: Record<string, HeroSkillBalanceAdjustment[]>
  heroCombatProfiles?: Record<string, HeroCombatProfile>
  augmentEffects?: Record<string, AugmentEffect>
  /** Separate counts retained for empirical-Bayes high-band shrinkage. */
  heroBaseRatesAll?: Record<string, number>
  heroAugmentsAll?: Record<string, Array<[string, number, number, number]>>
  /** Top-5% high-band (display score >= 2400) champion baselines & hero-augment counts (games >= 100). */
  heroBaseRatesHigh?: Record<string, number>
  heroAugmentsHigh?: Record<string, Array<[string, number, number]>>
  extensionSources?: Array<{ source: string; version: string; scope: string; license: string }>
}
