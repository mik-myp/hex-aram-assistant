import type { UserPreferences } from './types'

export type UsageTelemetryHudKey =
  | 'drawerOpenCount'
  | 'manualRouteSwitchCount'
  | 'shopCopyCount'
  | 'augmentConfirmCount'
  | 'augmentRemoveCount'
  | 'augmentSkipCount'
  | 'manualOcrTriggerCount'
  | 'benchQuickSwapCount'
  | 'benchSnipeStartCount'

export type UsageTelemetryAugmentKey =
  | 'pickRank1Count'
  | 'pickRank2Count'
  | 'pickRank3Count'
  | 'pickUnrankedCount'
  | 'rerollCount'
  | 'ocrIconFastHitCount'
  | 'ocrIconFusionHitCount'
  | 'ocrWinrtHitCount'
  | 'ocrTesseractHitCount'
  | 'auditMatchCount'
  | 'auditExactMatchCount'
  | 'auditTruthTotalCount'
  | 'auditCorrectCount'
  | 'auditMissingCount'
  | 'auditFalsePositiveCount'
  | 'auditAutoInferredCorrectCount'
  | 'auditAutoInferredWrongCount'

export const USAGE_TELEMETRY_AUDIT_KEYS: readonly UsageTelemetryAugmentKey[] = [
  'auditMatchCount',
  'auditExactMatchCount',
  'auditTruthTotalCount',
  'auditCorrectCount',
  'auditMissingCount',
  'auditFalsePositiveCount',
  'auditAutoInferredCorrectCount',
  'auditAutoInferredWrongCount'
]

export type UsageTelemetryAppKey =
  | 'launchCount'
  | 'matchCompletedCount'
  | 'tabHeroDetailCount'
  | 'tabAugmentDexCount'
  | 'tabSettingsCount'
  | 'commandPaletteOpenCount'
  | 'onboardingCompletedCount'
  | 'onboardingSkippedCount'

export type UsageTelemetryUiEvent =
  | 'shopCopy'
  | 'tabHeroDetail'
  | 'tabAugmentDex'
  | 'tabSettings'
  | 'commandPaletteOpen'
  | 'onboardingCompleted'
  | 'onboardingSkipped'

export interface UsageTelemetryProfile {
  resolutionBucket:
    | '1920x1080'
    | '1920x1440'
    | '2560x1440'
    | '2560x1600'
    | '3440x1440'
    | '3840x2160'
    | 'other'
  refreshBucket: '60' | '75-100' | '120-165' | '180-240' | '300+' | 'unknown'
  hudDensity: 'compact' | 'detailed'
  overlayOpacity: 'solid' | 'glass' | 'clear'
  hudScaleBucket: 'small' | 'normal' | 'large'
  expItemOrder: 'hexbuddy' | 'wegame'
  autoHideDuringCombat: boolean
  autoHideWhenUnfocused: boolean
  enableBenchBadges: boolean
  enableThreePickBadges: boolean
  enableFountainStrip: boolean
  expEnabled: boolean
  expSpellSync: boolean
  expAutoSpellSync: boolean
  expItemSets: boolean
  expAutoAccept: boolean
  expAutoSkipHonor: boolean
  expAutoPlayAgain: boolean
  expBenchSwap: boolean
  expBenchSnipe: boolean
}

export interface UsageTelemetryBatch {
  schemaVersion: 1
  version: string
  hud?: Partial<Record<UsageTelemetryHudKey, number>>
  augments?: Partial<Record<UsageTelemetryAugmentKey, number>>
  app?: Partial<Record<UsageTelemetryAppKey, number>>
  profile?: UsageTelemetryProfile
}

export const VALID_UI_TELEMETRY_EVENTS = new Set<UsageTelemetryUiEvent>([
  'shopCopy',
  'tabHeroDetail',
  'tabAugmentDex',
  'tabSettings',
  'commandPaletteOpen',
  'onboardingCompleted',
  'onboardingSkipped'
])

export function isUsageTelemetryUiEvent(value: unknown): value is UsageTelemetryUiEvent {
  return typeof value === 'string' && VALID_UI_TELEMETRY_EVENTS.has(value as UsageTelemetryUiEvent)
}

export function bucketResolution(
  width: number | undefined,
  height: number | undefined
): UsageTelemetryProfile['resolutionBucket'] {
  if (!width || !height || !Number.isFinite(width) || !Number.isFinite(height)) return 'other'
  const key = `${Math.round(width)}x${Math.round(height)}`
  switch (key) {
    case '1920x1080':
    case '1920x1440':
    case '2560x1440':
    case '2560x1600':
    case '3440x1440':
    case '3840x2160':
      return key
    default:
      return 'other'
  }
}

export function bucketRefreshRate(hz: number | undefined): UsageTelemetryProfile['refreshBucket'] {
  if (!hz || !Number.isFinite(hz) || hz <= 0) return 'unknown'
  if (hz <= 65) return '60'
  if (hz <= 105) return '75-100'
  if (hz <= 170) return '120-165'
  if (hz <= 250) return '180-240'
  return '300+'
}

export function bucketHudScale(scale: number | undefined): UsageTelemetryProfile['hudScaleBucket'] {
  if (typeof scale !== 'number' || !Number.isFinite(scale)) return 'normal'
  if (scale < 0.95) return 'small'
  if (scale > 1.05) return 'large'
  return 'normal'
}

export function buildUsageTelemetryProfile(
  prefs: UserPreferences,
  display?: { width?: number; height?: number; refreshHz?: number }
): UsageTelemetryProfile {
  const exp = prefs.experimentalClientWrite
  return {
    resolutionBucket: bucketResolution(display?.width, display?.height),
    refreshBucket: bucketRefreshRate(display?.refreshHz),
    hudDensity: prefs.hudDensity === 'detailed' ? 'detailed' : 'compact',
    overlayOpacity:
      prefs.overlayOpacity === 'glass' || prefs.overlayOpacity === 'clear'
        ? prefs.overlayOpacity
        : 'solid',
    hudScaleBucket: bucketHudScale(prefs.hudScale),
    expItemOrder: exp?.focusItemSetByDefault === false ? 'wegame' : 'hexbuddy',
    autoHideDuringCombat: prefs.autoHideDuringCombat !== false,
    autoHideWhenUnfocused: prefs.autoHideWhenUnfocused !== false,
    enableBenchBadges: prefs.enableBenchBadges !== false,
    enableThreePickBadges: prefs.enableThreePickBadges !== false,
    enableFountainStrip: prefs.enableFountainStrip !== false,
    expEnabled: exp?.enabled === true,
    expSpellSync: exp?.enabled === true && exp.enableSpellSync === true,
    expAutoSpellSync:
      exp?.enabled === true &&
      exp.enableSpellSync === true &&
      exp.autoSyncSpellsOnHeroChange === true,
    expItemSets: exp?.enabled === true && exp.enableItemSets === true,
    expAutoAccept: exp?.enabled === true && exp.enableAutoAccept === true,
    expAutoSkipHonor: exp?.enabled === true && exp.enableAutoSkipHonor === true,
    expAutoPlayAgain: exp?.enabled === true && exp.enableAutoPlayAgain === true,
    expBenchSwap: exp?.enabled === true && exp.enableBenchInstantSwap === true,
    expBenchSnipe: exp?.enabled === true && exp.enableBenchAutoSnipe === true
  }
}
