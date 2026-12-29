import type { AugmentOfferSlotIndex, AugmentVerdict, GameLiveState } from './types'
import type { BuildRouteDecision, ShoppingAvailability } from './buildTypes'

export interface ThreatRadar {
  damageEstimateBasis?: string
  allyAntiHealNames?: string[]
  allyAntiShieldNames?: string[]
  allyHasStrongEnchanter?: boolean
  allyHasNoEngage?: boolean
  allyFedCarryName?: string | null
  enemyHealthStackers?: number
  enemyShortRangeCount?: number
  totalShortRangeCount?: number
  enemyHeartsteelCount?: number
  meleeBrawlLobby?: boolean
  heavyPokeLobby?: boolean
  enemyCcThreat?: number
  armorFocus?: boolean
  mrFocus?: boolean
  killerWarning?: string | null
  enemyAdRatio: number
  enemyApRatio: number
  enemyTankCount: number
  enemyHealThreat: number
  enemyDiveThreat: number
  enemyPokeThreat?: number
  enemyShieldThreat?: number
  enemyArmorStackers?: number
  enemyMrStackers?: number
  allyApCount?: number
  allyAdCount?: number
  allyTankCount?: number
  fedBossHeroId: string | null
  fedBossKills: number
  allyDamageWarning: string | null
}

export type RerollAction = 'keep' | 'consider' | 'reroll'

export interface RerollOfferAdvice {
  basis: 'heuristic-ranking'
  shouldReroll: boolean
  rarityLabel: string
  poolAverageScore: number | null
  bestCandidateScore: number
  higherScoreReferenceCount: number
  referencePoolSize: number
  suggestedRerollIds: string[]
  summary: string
  limitation: string
}

export interface ArchetypeOption {
  id: string
  title: string
  badge: string
  itemPivotTip: string
  isRealPath?: boolean
}

export interface ChaseAugmentPick {
  augmentId: string
  name: string
  rarity: import('./types').AugmentRarity
  iconUrl: string
  deltaWinRate: number
  games: number
}

export interface SubsetCardCandidate {
  heroId: string
  heroName: string
  tier: import('./types').HeroMeta['tier']
  winRate: number
  isFavorite: boolean
  isMayhemBonusHero: boolean
  score: number
  shortTag: string
  primaryStyleLabel: string
  secondaryStyleLabel?: string
  recommendedSpells?: string
  modeModifierNotice?: string
  matchedGap?: AllyTeamGapKind
  topAugments: ChaseAugmentPick[]
  recommended: boolean
}

export interface ChampSelectBrief {
  teamCallout?: TeamSwapCallout
  heroId: string
  heroName: string
  heroTier: import('./types').HeroMeta['tier']
  primaryStyleLabel: string
  secondaryStyleLabel?: string
  skillOrder?: string
  skillOrderNotice?: string
  recommendedSpells?: string
  chaseAugments: {
    prismatic: ChaseAugmentPick[]
    gold: ChaseAugmentPick[]
    silver: ChaseAugmentPick[]
  }
  compSummary: {
    adCount: number
    apCount: number
    tankCount: number
    warning?: string
  }
  modeModifierNotice?: string
}

export type AllyTeamGapKind = 'frontline' | 'engage' | 'ad' | 'ap' | 'waveclear-range'

export interface TeamSwapCallout {
  kind: 'frontline' | 'damage-balance' | 'power-upgrade' | 'balanced' | 'waveclear-range'
  headline: string
  candidateHeroIds: string[]
  gapKind?: AllyTeamGapKind
}

export interface FountainRationale {
  kind: 'counter' | 'augment' | 'condition'
  text: string
  detail?: string
}

export interface StatAnvilEntry {
  stat: string
  tier: 'top' | 'good' | 'avoid'
  reason: string
}

export interface RecipeNode {
  itemId: string
  children?: RecipeNode[]
  combineGold?: number
  matchedOwnedIds?: string[]
}

export interface EffectiveItemCost {
  itemId: string
  fullGold: number
  effectiveCost: number
  matchedOwnedIds: string[]
  missingTree: RecipeNode[]
}

export interface SubItemBuyOption {
  itemId: string
  name: string
  cost: number
  combinesOwned: boolean
  reason: string
}

export interface FountainShoppingPlan {
  targetItemId: string
  targetFullGold: number
  targetEffectiveCost: number
  targetGoldRemaining: number
  canCompleteNow: boolean
  freeSlots: number
  recommendedComponents: SubItemBuyOption[]
}

export interface SituationalAugmentEval {
  funSignal?: { level: 'high' | 'medium'; label: string; reason: string }
  routeFitTag?: string
  augmentId: string
  slotIndex?: AugmentOfferSlotIndex
  isRecommendedPick: boolean
  excluded?: boolean
  lowSampleRelative?: boolean
  referenceOnly?: boolean
  rarityRank?: { rank: number; total: number; label: string }
  baselineScore?: number
  adjustmentBuckets?: {
    combo: number
    route: number
    team: number
    timing: number
    conflict: number
    fun?: number
    cap?: number
  }
  hasConflict: boolean
  statistics: {
    games: number
    wins: number
    observedWinRate: number
    smoothedWinRate: number
    deltaFromHero: number
    lowSample: boolean
  } | null
  /** Ranking points, not a probability or a calibrated 0–100 scale. */
  rankingScore: number
  ruleAdjustment: number
  verdict: AugmentVerdict
  verdictLabel: string
  primaryTag: string
  comboName?: string
  comboPartnerName?: string
  rerollAction?: RerollAction
  rerollReason?: string
  situationReasons: string[]
  routePreview?: {
    title: string
    itemIds: string[]
    reason: string
    warning: string | null
    style?: import('./buildTypes').EffectiveBuildStyle
  }
  actionDirective?: string
  pivotItem?: {
    itemId: string
    name: string
    winRate: number
  }
}

export interface DynamicBuildStep {
  itemId: string
  owned: boolean
  affordableNow: boolean
  goldRemaining: number
  sourceTag:
    | '常规核心'
    | '流派定制'
    | '海克斯变阵'
    | '专治大爹'
    | '重伤克制'
    | '打坦穿透'
    | '防秒抗性'
    | '团队补位'
  reason: string
}

export interface TacticalAdvice {
  fountainRationale?: FountainRationale | null
  pendingPurchase?: {
    augmentId: string
    ifConfirmedItemId: string
    pendingIds?: string[]
    alternatives?: string[]
  }
  purchaseNote?: {
    augmentId: string
    text: string
    itemId: string
    holdSynthesis?: boolean
  }
  dataScopeNotice?: string
  route: BuildRouteDecision
  shopping: ShoppingAvailability
  headline: string
  threatRadar: ThreatRadar
  recommendedSpells?: string | null
  availableArchetypes?: ArchetypeOption[]
  activeArchetypeId?: string | null
  recommendedShoe: { itemId: string; owned: boolean; reason: string } | null
  immediateNextItem: DynamicBuildStep | null
  fountainShopping?: FountainShoppingPlan
  champSelectBrief?: ChampSelectBrief
  dynamicBuildPlan: DynamicBuildStep[]
  situationalCandidates: SituationalAugmentEval[]
  rerollAdvice?: RerollOfferAdvice | null
  counterItemIds: Array<{ itemId: string; reason: string }>
  anvilFocus?: {
    primary: string
    secondary: string
    reason: string
    avoid?: string
    rankedStats?: StatAnvilEntry[]
    highlightInFountain?: boolean
    highlightReason?: string
  }
  nextAugmentFocus: string
  playstyleTips: string[]
}

export interface PickPerceptionStats {
  apiVerified: number
  clickInferred: number
  userConfirmed: number
  /** Published pending fallbacks; this is not a measured HUD impression. */
  pendingFallbackShown: number
  manualRemoved: number
}

export interface OcrTelemetryStats {
  iconFastHit: number
  iconFusionHit: number
  winrtAttempts: number
  winrtHits: number
  winrtEmpty: number
  winrtErrors: number
  tesseractTriggers: number
  tesseractHits: number
  tesseractEmpty: number
  tesseractFailures: number
  tesseractTimeouts: number
  tesseractLangSource: 'unused' | 'local-cache' | 'mirror' | 'jsdelivr' | 'failed'
  lastIconShadow?: string
}

export interface DiagnosticSummary {
  perfTelemetry?: import('./perfTypes').PerfTelemetrySnapshot
  ocrTelemetry?: OcrTelemetryStats
  pickPerceptionStats?: PickPerceptionStats
  winrtOcrBackend?: 'native-helper' | 'none'
  isWindows: boolean
  isSelfElevated: boolean
  leagueElevatedMismatch: boolean
  win32NativeError?: string
  exclusiveFullscreenSuspected?: boolean
  connectionMode: GameLiveState['connectionMode']
  trackedWindowSummary: string
  ocrEngineSummary: string
  datasetSummary: string
  cnSkillTimelineSummary?: string
  memoryRssMb: number
  logDirPath: string
  formattedReport: string
}
