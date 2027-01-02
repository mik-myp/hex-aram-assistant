import type { AllyPlayerLiveInfo, EnemyPlayerLiveInfo, ResistanceFocus } from './teamTypes'
export type { AllyPlayerLiveInfo, EnemyPlayerLiveInfo, ResistanceFocus } from './teamTypes'
import type { SeedBundleV2Extensions } from './seedExtensions'
import type { HeroSkillBalanceAdjustment } from './heroBalance'
export type { BalanceSkillSlot, HeroSkillBalanceAdjustment } from './heroBalance'
import type {
  PickedAugmentRecord,
  PendingAugmentConfirmation,
  PickRoundRecord,
  RemovedAugmentRecord,
  LivePickSignals
} from './liveAugmentTypes'
export type {
  PickedAugmentRecord,
  PendingAugmentConfirmation,
  PickedAugmentSource,
  PickRoundRecord,
  RemovedAugmentRecord,
  LivePickSignals,
  LiveChampionStats
} from './liveAugmentTypes'
import type {
  AugmentSelectionState,
  BoundItemRecommendation,
  BoundItemRow,
  EffectiveBuildStyle
} from './buildTypes'
import type { ExperimentalClientWritePreferences, ExperimentalFlowState } from './experimentalTypes'
import type { GameModeSupport } from './gameMode'
export type {
  BenchSnipeStatus,
  BenchSnipeTargetKind,
  BenchSnipeTaskState,
  ExperimentalClientWritePreferences,
  ExperimentalFlowState,
  ExperimentalWriteActionResult,
  FlashSlotPreference
} from './experimentalTypes'
import type { AllyTeamGapKind } from './tacticalTypes'
export type { GameModeSupport } from './gameMode'
export type {
  AugmentSelectionState,
  BoundItemRecommendation,
  BoundItemRow,
  BuildRouteDecision,
  EffectiveBuildStyle,
  ShoppingAvailability
} from './buildTypes'

export type AugmentRarity = 'silver' | 'gold' | 'prismatic'

export type TierGrade = 'T0' | 'T1' | 'T2' | 'T3' | 'T4'

export type AugmentVerdict = 'S+' | 'S' | 'A' | 'B' | 'TRAP'

export type HeroRole = 'mage' | 'marksman' | 'tank' | 'fighter' | 'assassin' | 'support'

export type OverlayOpacityMode = 'solid' | 'glass' | 'clear'

export type HudDensityMode = 'detailed' | 'compact' | 'minimal'

export type UiFontScale = 'normal' | 'comfortable' | 'large'

export type OcrEngineMode = 'auto' | 'tesseract'

export type MainViewTab = 'heroes' | 'augments' | 'settings'

export type SettingsSectionId = 'general' | 'hud' | 'hotkeys' | 'data' | 'experimental' | 'about'

export interface HeroMeta {
  id: string
  alias: string
  name: string
  title: string
  roles: HeroRole[]
  damageType: 'AD' | 'AP' | 'MIXED' | 'TANK'
  avatarUrl: string
  games: number
  wins: number
  winRate: number
  smoothedWinRate: number
  pickRate: number
  rank: number
  tier: TierGrade
  skillOrder?: string
  skillOrderSource?: string
  topShoes?: Array<{ itemId: string; pickRate: number; winRate: number }>
  pinyinFull: string
  pinyinInitials: string
}

export interface AugmentMeta {
  id: string
  name: string
  rarity: AugmentRarity
  desc: string
  iconUrl: string
  tags: string[]
  pinyinFull: string
  pinyinInitials: string
}

export interface ItemMeta {
  id: string
  name: string
  iconUrl: string
  category: string
  types: string[]
  totalGold: number
  brief: string
  fullDesc: string
}

export interface StageAugmentStat {
  games: number
  winRate: number
  deltaWinRate: number
  empirical: boolean
}

export interface HeroAugmentStat {
  augmentId: string
  games: number
  wins: number
  rawWinRate: number
  smoothedWinRate: number
  deltaWinRate: number
  pickShare: number
  lowSample: boolean
  verdict: AugmentVerdict
  verdictLabel: string
  boundItems?: BoundItemRecommendation[]
  stageStats?: Partial<Record<'1' | '2' | '3' | '4', StageAugmentStat>>
  stageBias?: 'early' | 'late' | 'neutral'
}

export interface CoreBuild {
  items: string[]
  ordered: boolean
  games: number
  winRate: number
  pickRate: number
}

export interface ArchetypeCard {
  buildPathId?: string
  buildPathGames?: number
  style?: EffectiveBuildStyle
  shortTitle?: string
  winRate?: number
  boots?: string[]
  id: string
  title: string
  badge: string
  summary: string
  starterAugmentIds?: string[]
  flexTagPool?: string[]
  pivotFallbackTip?: string
  coreAugmentIds: string[]
  recommendedItems: string[]
  itemPivotTip: string
  /** Mean of separate single-augment deltas; never a joint build or combo win rate. */
  meanSingleAugmentDelta: number
}

export interface AugmentPivotBuild {
  augmentId: string
  items: BoundItemRecommendation[]
}

export interface HeroAugmentComboCard {
  augmentIds: [string, string]
  comboName?: string
  desc?: string
  games?: number
  winRate?: number
  deltaWinRate?: number
  source: 'cn-observed' | 'golden-rule'
}

export interface HeroDetailGuide {
  hero: HeroMeta
  bestSpells: Array<{ spellIds: string[]; label: string; winRate: number; games: number }>
  augments: HeroAugmentStat[]
  trapAugments: HeroAugmentStat[]
  coreBuilds: CoreBuild[]
  augmentPivotBuilds: AugmentPivotBuild[]
  situationalItems: Array<{ itemId: string; winRate: number; deltaWinRate: number; games: number }>
  allItems?: Array<{ itemId: string; winRate: number; deltaWinRate: number; games: number }>
  archetypes: ArchetypeCard[]
  readonly referenceBootIds?: string[]
  readonly skillBalance?: HeroSkillBalanceAdjustment[]
  readonly skillOrders?: Array<{
    order: string
    games: number
    winRate: number
    pickShare: number
  }>
  readonly augmentCombos?: HeroAugmentComboCard[]
  /** Map from augmentId -> rule-driven required/quest itemIds for scope filtering. */
  readonly augmentRuleItems?: Record<string, string[]>
}

export interface AugmentHeroFit {
  heroId: string
  games: number
  smoothedWinRate: number
  deltaWinRate: number
  verdict: AugmentVerdict
}

export interface AugmentPartnerDetail {
  augmentId: string
  comboName: string
  desc: string
  observedGames?: number
  observedWinRate?: number
}

export interface AugmentReverseDetail {
  augment: AugmentMeta
  avgWinRate: number | null
  totalPickGames: number
  bestHeroes: AugmentHeroFit[]
  trapHeroes: AugmentHeroFit[]
  stageStats?: Partial<Record<'1' | '2' | '3' | '4', { games: number; winRate: number }>>
  stageBias?: 'early' | 'late' | 'neutral'
  partnerAugments?: AugmentPartnerDetail[]
  linkedItemIds?: string[]
}

export interface DatasetOption {
  id: string
  patch: string
  mode: string
  modeLabel: string
  path: string
  bandsAvailable: boolean
  activeBand: 'all' | 'high'
  matchesValid: number
  snapshotAt?: string
}

export interface DatasetMetadata {
  patch: string
  mode: string
  modeLabel: string
  activeBand?: 'all' | 'high'
  bandsAvailable?: boolean
  seq: number
  matchesValid: number
  snapshotAt: string
  sourceRepo: string
  license: string
  syncedAt: string
  fromSource: 'bundled' | 'cache' | 'mirror' | 'github'
  availableDatasets?: DatasetOption[]
}

export interface SeedBundle extends SeedBundleV2Extensions {
  meta: DatasetMetadata
  heroes: Record<string, HeroMeta>
  augments: Record<string, AugmentMeta>
  items: Record<string, ItemMeta>
  heroAugments: Record<string, Array<[string, number, number, number]>>
  coreBuilds: Record<string, CoreBuild[]>
  heroItems: Record<string, Array<[string, number, number]>>
  heroAugmentItems: Record<string, Record<string, BoundItemRow[]>>
  heroSpells: Record<string, Array<[string, number, number]>>
}

export type UpdateChannel = 'stable' | 'prerelease'
export type MinSampleThreshold = 0 | 200 | 500 | 1000 | 3000 | 10000 | 30000

export interface HudAnchorPosition {
  /** Normalized horizontal anchor (0..1) relative to tracked client/game viewport width. */
  x: number
  /** Normalized vertical top anchor (0..1) relative to tracked client/game viewport height. */
  y: number
}

export interface UserPreferences {
  schemaVersion: number
  uiFontScale: UiFontScale
  favoriteHeroIds: string[]
  overlayOpacity: OverlayOpacityMode
  hudScale: number
  hudDensity: HudDensityMode
  enableBenchBadges: boolean
  enableThreePickBadges: boolean
  enableFountainStrip: boolean
  autoSyncDataOnBoot: boolean
  updateChannel?: UpdateChannel
  ignoredUpdateVersion?: string | null
  minSampleThreshold?: MinSampleThreshold
  defaultItemStatScope?: 'all' | 'exclude-augment'
  enableCnStatsContribution?: boolean
  enableCnStatsOverlay?: boolean
  enableAutomaticDiagnostics?: boolean
  cnStatsEndpoint?: string
  ocrEngineMode: OcrEngineMode
  onboardingDismissed: boolean
  autoOcrOnMilestone: boolean
  minimizeToTray: boolean
  releaseMainOnMatch?: boolean
  launchAtLogin?: boolean
  badgePosition: 'top' | 'bottom'
  autoHideWhenUnfocused: boolean
  autoHideDuringCombat: boolean
  hideHudFromCapture?: boolean
  hudOffsetX: number
  hudOffsetY: number
  hudLiveTopBarPos?: HudAnchorPosition | null
  hudChampTopBarPos?: HudAnchorPosition | null
  hudChampBriefPos?: HudAnchorPosition | null
  hudChampSubsetPos?: HudAnchorPosition | null
  hudChampActionPanelPos?: HudAnchorPosition | null
  experimentalClientWrite?: ExperimentalClientWritePreferences
}

export interface BenchSuggestion {
  heroId: string
  benchIndex: number
  tier: TierGrade
  winRate: number
  deltaVsCurrent: number
  isFavorite: boolean
  isMayhemBonusHero: boolean
  score: number
  shortTag: string
  reason: string
  matchedGap?: AllyTeamGapKind
  primaryStyleLabel?: string
  swapImpact?: {
    gains: string[]
    losses: string[]
  }
}

export type AugmentOfferSlotIndex = 0 | 1 | 2 | 3

export interface CardSlotAnchor {
  slotIndex: AugmentOfferSlotIndex
  totalSlots?: 2 | 3 | 4
  augmentId: string
  xRatio: number
  yRatio: number
  cardWidthRatio?: number
}

export interface HudCaptureMaskRect {
  xRatio: number
  yRatio: number
  widthRatio: number
  heightRatio: number
}

export interface WindowBoundsRect {
  x: number
  y: number
  width: number
  height: number
}

export interface EnemyPurchaseEvent {
  heroId: string
  itemId: string
  atSec: number
}

export interface GameLiveState {
  isMelee?: boolean
  lcuClientConnected?: boolean
  champSelectRefreshRevision?: number
  champSelectBenchEnabled?: boolean
  champSelectBenchPayloadState?: 'array' | 'missing' | 'invalid'
  champSelectTimerPhase?: string | null
  subsetHeroIds?: string[]
  waitingBenchHeroIds?: string[]
  teammateHeroIds?: string[]
  mySpellIds?: [number, number] | null
  clientZoomScale?: number | null
  experimentalFlow?: ExperimentalFlowState
  hudWindowContext?: {
    mode: 'compact-bar' | 'full-canvas'
    clientDipHeight: number
    clientZoomScale?: number | null
  }
  connectionMode: 'disconnected' | 'lcu-champ-select' | 'live-in-game' | 'simulator'
  modeSupport?: GameModeSupport
  simulatorScene?: 'champ-select' | 'level-7-pick' | 'fountain-buy'
  buildPathId?: string
  selectedArchetypeId?: string | null
  augmentSelection?: AugmentSelectionState
  myHeroId: string | null
  allyHeroIds: string[]
  benchHeroIds: string[]
  enemyHeroIds: string[]
  enemyPlayers: EnemyPlayerLiveInfo[]
  enemyPurchases?: EnemyPurchaseEvent[]
  allyPlayers?: AllyPlayerLiveInfo[]
  lastKillerHeroId?: string | null
  repeatedKiller?: boolean
  resistanceFocus?: ResistanceFocus
  currentLevel: number
  currentGold: number
  isDead: boolean
  isAugmentMilestone: boolean
  currentItemIds: string[]
  /** Observed acquisitions still owned, in time order. Undefined before the first live snapshot. */
  itemAcquisitionOrder?: string[]
  suppressedInferredAugmentIds?: string[]
  pickedAugments?: PickedAugmentRecord[]
  pickRounds?: PickRoundRecord[]
  removedAugment?: RemovedAugmentRecord
  pendingAugmentConfirmation?: PendingAugmentConfirmation
  liveStats?: LivePickSignals
  pickedAugmentIds: string[]
  candidateAugmentIds: string[]
  cardSlots: CardSlotAnchor[]
  unrecognizedCardSlots?: AugmentOfferSlotIndex[]
  offerTotalSlots?: 2 | 3 | 4
  targetBounds?: WindowBoundsRect
  targetWindowKind?: 'client' | 'game'
  lastUpdatedAt: number
}

export interface ChampSelectHudDiagnostics {
  modeStatus: 'supported' | 'unsupported' | 'unknown'
  modeBlocked: boolean
  benchEnabled: boolean | null
  benchFieldState: 'array' | 'missing' | 'invalid' | 'unknown'
  benchBadgesEnabled: boolean
  benchRequestState: 'idle' | 'loading' | 'retrying' | 'ready' | 'failed'
  benchIdsCount: number
  suggestionsCount: number
  mappedSuggestionsCount: number
  badgeElements: number
  badgesInViewport: number
  firstBadgeRect: { x: number; y: number; width: number; height: number } | null
  viewport: { width: number; height: number }
  targetWindowKind: 'client' | 'game' | null
  windowMode: 'compact-bar' | 'full-canvas' | null
  clientHeight: number | null
}

export interface OcrRecognizeResult {
  success: boolean
  matchedAugmentIds: string[]
  cardSlots: CardSlotAnchor[]
  totalSlots?: 2 | 3 | 4
  rawTexts: string[]
  confidence: number
  elapsedMs: number
  capturedAt?: number
  error?: string
}

export type {
  ArchetypeOption,
  ChampSelectBrief,
  ChaseAugmentPick,
  SubsetCardCandidate,
  DiagnosticSummary,
  OcrTelemetryStats,
  PickPerceptionStats,
  DynamicBuildStep,
  EffectiveItemCost,
  FountainShoppingPlan,
  HeroSynergyNextAugment,
  HeroSynergySimulationResult,
  RecipeNode,
  RerollAction,
  RerollOfferAdvice,
  SituationalAugmentEval,
  SubItemBuyOption,
  TacticalAdvice,
  FountainRationale,
  AllyTeamGapKind,
  StatAnvilEntry,
  TeamSwapCallout,
  ThreatRadar
} from './tacticalTypes'

export type {
  AppSettings,
  ShortcutSlotStatus,
  ShortcutStatusMap,
  CacheStatsInfo,
  UpdatePhase,
  AppUpdateState
} from './appTypes'
