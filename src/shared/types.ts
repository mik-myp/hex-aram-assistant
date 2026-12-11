import type { AllyPlayerLiveInfo, EnemyPlayerLiveInfo, ResistanceFocus } from './teamTypes'
export type { AllyPlayerLiveInfo, EnemyPlayerLiveInfo, ResistanceFocus } from './teamTypes'
import type { SeedBundleV2Extensions } from './seedExtensions'
import type { PickedAugmentRecord, PendingAugmentConfirmation, LivePickSignals } from './liveAugmentTypes'
export type { PickedAugmentRecord, PendingAugmentConfirmation, PickedAugmentSource, LivePickSignals, LiveChampionStats } from './liveAugmentTypes'
import type { AugmentSelectionState, BoundItemRecommendation, BoundItemRow } from './buildTypes'
import type { GameModeSupport } from './gameMode'
export type { GameModeSupport } from './gameMode'
export type { AugmentSelectionState, BoundItemRecommendation, BoundItemRow, BuildRouteDecision,
  EffectiveBuildStyle, ShoppingAvailability } from './buildTypes'

export type AugmentPreferenceMode = 'balanced' | 'fun' | 'winrate'

export type AugmentRarity = 'silver' | 'gold' | 'prismatic'

export type TierGrade = 'T0' | 'T1' | 'T2' | 'T3' | 'T4'

export type AugmentVerdict = 'S+' | 'S' | 'A' | 'B' | 'TRAP'

export type HeroRole = 'mage' | 'marksman' | 'tank' | 'fighter' | 'assassin' | 'support'

export type OverlayOpacityMode = 'solid' | 'glass' | 'clear'

export type HudDensityMode = 'detailed' | 'compact'

export type UiFontScale = 'normal' | 'comfortable' | 'large'

export type OcrEngineMode = 'auto' | 'tesseract'

export type MainViewTab = 'heroes' | 'augments' | 'history' | 'settings'

export type SettingsSectionId =
  | 'general'
  | 'hud'
  | 'hotkeys'
  | 'data'
  | 'about'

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

export interface HeroDetailGuide {
  hero: HeroMeta
  bestSpells: Array<{ spellIds: string[]; label: string; winRate: number; games: number }>
  augments: HeroAugmentStat[]
  trapAugments: HeroAugmentStat[]
  coreBuilds: CoreBuild[]
  augmentPivotBuilds: AugmentPivotBuild[]
  situationalItems: Array<{ itemId: string; winRate: number; deltaWinRate: number; games: number }>
  archetypes: ArchetypeCard[]
}

export interface AugmentHeroFit {
  heroId: string
  games: number
  smoothedWinRate: number
  deltaWinRate: number
  verdict: AugmentVerdict
}

export interface AugmentReverseDetail {
  augment: AugmentMeta
  avgWinRate: number | null
  totalPickGames: number
  bestHeroes: AugmentHeroFit[]
  trapHeroes: AugmentHeroFit[]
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
  activeBand: 'all' | 'high'
  bandsAvailable: boolean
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

export interface UserPreferences {
  schemaVersion: number
  augmentPreferenceMode?: AugmentPreferenceMode
  uiFontScale: UiFontScale
  preferredRoles: HeroRole[]
  favoriteHeroIds: string[]
  favoriteAugmentIds?: string[]
  blacklistedAugmentIds?: string[]
  overlayOpacity: OverlayOpacityMode
  hudScale: number
  hudDensity: HudDensityMode
  enableBenchBadges: boolean
  enableThreePickBadges: boolean
  enableFountainStrip: boolean
  autoSyncDataOnBoot: boolean
  enableCnStatsContribution?: boolean
  enableCnStatsOverlay?: boolean
  cnStatsEndpoint?: string
  ocrEngineMode: OcrEngineMode
  onboardingDismissed: boolean
  autoOcrOnMilestone: boolean
  minimizeToTray: boolean
  releaseMainOnMatch?: boolean
  launchAtLogin?: boolean
  badgePosition: 'top' | 'bottom'
  autoHideWhenUnfocused: boolean
  excludeHudFromCapture?: boolean
  hudOffsetX: number
  hudOffsetY: number
}

export interface BenchSuggestion {
  heroId: string
  benchIndex: number
  tier: TierGrade
  winRate: number
  deltaVsCurrent: number
  isFavorite: boolean
  matchesPreferredRole: boolean
  isMayhemBonusHero: boolean
  score: number
  shortTag: string
  reason: string
  primaryStyleLabel?: string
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

export interface GameLiveState {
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
  allyPlayers?: AllyPlayerLiveInfo[]
  lastKillerHeroId?: string | null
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

export interface OcrRecognizeResult {
  success: boolean
  matchedAugmentIds: string[]
  cardSlots: CardSlotAnchor[]
  totalSlots?: 2 | 3 | 4
  rawTexts: string[]
  confidence: number
  elapsedMs: number
  error?: string
}

export type {
  ArchetypeOption,
  ChampSelectBrief,
  ChaseAugmentPick,
  DiagnosticSummary,
  PickPerceptionStats,
  DynamicBuildStep,
  EffectiveItemCost,
  FountainShoppingPlan,
  LocalMatchHistoryRecord,
  LocalMatchHistorySummary,
  MatchOutcome,
  MatchRecapInsight,
  MatchRecapTag,
  RecipeNode,
  RerollAction,
  RerollOfferAdvice,
  SituationalAugmentEval,
  SubItemBuyOption,
  TacticalAdvice,
  StatAnvilEntry,
  TeamSwapCallout,
  ThreatRadar
} from './tacticalTypes'

export type { AppSettings, ShortcutSlotStatus, ShortcutStatusMap, CacheStatsInfo, UpdatePhase, AppUpdateState } from './appTypes'
