import type {
  AppSettings,
  HudAnchorPosition,
  HudDensityMode,
  OverlayOpacityMode,
  UiFontScale,
  UserPreferences
} from './types'
import { DEFAULT_CN_STATS_ENDPOINT, parseCnStatsEndpoint } from './cnStatsEndpoint'
import { DEFAULT_EXPERIMENTAL_CLIENT_WRITE } from './experimentalTypes'
import type { ExperimentalClientWritePreferences } from './experimentalTypes'

export const CURRENT_CONFIG_SCHEMA_VERSION = 9

const VALID_OPACITY = new Set<OverlayOpacityMode>(['solid', 'glass', 'clear'])
const VALID_DENSITY = new Set<HudDensityMode>(['detailed', 'compact', 'minimal'])
const VALID_FONT_SCALE = new Set<UiFontScale>(['normal', 'comfortable', 'large'])
const LEGACY_CN_STATS_ENDPOINTS = new Set([
  'https://cn-stats.hexbuddy.invalid',
  'https://hex.000328.xyz'
])

export const DEFAULT_USER_PREFERENCES: UserPreferences = {
  schemaVersion: CURRENT_CONFIG_SCHEMA_VERSION,
  uiFontScale: 'comfortable',
  favoriteHeroIds: [],
  overlayOpacity: 'solid',
  hudScale: 1,
  hudDensity: 'compact',
  enableBenchBadges: true,
  enableThreePickBadges: true,
  enableFountainStrip: true,
  autoSyncDataOnBoot: true,
  updateChannel: 'stable',
  ignoredUpdateVersion: null,
  minSampleThreshold: 0,
  defaultItemStatScope: 'all',
  enableCnStatsContribution: true,
  enableCnStatsOverlay: true,
  enableAutomaticDiagnostics: true,
  cnStatsEndpoint: DEFAULT_CN_STATS_ENDPOINT,
  ocrEngineMode: 'auto',
  onboardingDismissed: false,
  autoOcrOnMilestone: true,
  minimizeToTray: true,
  releaseMainOnMatch: true,
  launchAtLogin: false,
  badgePosition: 'top',
  autoHideWhenUnfocused: true,
  autoHideDuringCombat: true,
  hideHudFromCapture: false,
  hudOffsetX: 0,
  hudOffsetY: 0,
  hudLiveTopBarPos: null,
  hudChampTopBarPos: null,
  hudChampBriefPos: null,
  hudChampSubsetPos: null,
  hudChampActionPanelPos: null,
  experimentalClientWrite: { ...DEFAULT_EXPERIMENTAL_CLIENT_WRITE }
}

export const DEFAULT_APP_SETTINGS: AppSettings = {
  shortcutCommand: 'CommandOrControl+K',
  shortcutOverlay: 'Alt+H',
  shortcutOcr: 'Alt+S'
}

function clampFinite(val: unknown, min: number, max: number, fallback: number): number {
  let num: number
  if (typeof val === 'number') {
    num = val
  } else if (typeof val === 'string' && val.trim().length > 0) {
    num = Number(val.trim())
  } else {
    return fallback
  }
  if (!Number.isFinite(num)) return fallback
  return Math.min(max, Math.max(min, num))
}

function asBool(val: unknown, fallback: boolean): boolean {
  return typeof val === 'boolean' ? val : fallback
}

function sanitizeHudAnchorPosition(
  raw: unknown,
  minX: number,
  maxX: number,
  minY: number,
  maxY: number
): HudAnchorPosition | null {
  if (!isPlainObject(raw)) return null
  if (
    typeof raw.x !== 'number' ||
    !Number.isFinite(raw.x) ||
    typeof raw.y !== 'number' ||
    !Number.isFinite(raw.y)
  ) {
    return null
  }
  return {
    x: Number(Math.min(maxX, Math.max(minX, raw.x)).toFixed(4)),
    y: Number(Math.min(maxY, Math.max(minY, raw.y)).toFixed(4))
  }
}

function sanitizeExperimentalClientWrite(raw: unknown): ExperimentalClientWritePreferences {
  const src = isPlainObject(raw) ? raw : {}
  const riskAcknowledged = asBool(src.riskAcknowledged, false)
  const enabled = riskAcknowledged && asBool(src.enabled, false)
  const benchInstantSwapAcknowledged = asBool(src.benchInstantSwapAcknowledged, false)
  const benchAutoSnipeAcknowledged = asBool(src.benchAutoSnipeAcknowledged, false)
  const rawTimeout = clampFinite(
    src.benchAutoSnipeTimeoutSec,
    0,
    60,
    DEFAULT_EXPERIMENTAL_CLIENT_WRITE.benchAutoSnipeTimeoutSec
  )
  const benchAutoSnipeTimeoutSec =
    rawTimeout === 0
      ? 0
      : [10, 15, 30].includes(Math.round(rawTimeout))
        ? Math.round(rawTimeout)
        : 15
  return {
    enabled,
    riskAcknowledged,
    enableSpellSync: asBool(src.enableSpellSync, false),
    autoSyncSpellsOnHeroChange: asBool(src.autoSyncSpellsOnHeroChange, false),
    flashSlot: src.flashSlot === 'D' ? 'D' : 'F',
    enableItemSets: asBool(src.enableItemSets, false),
    autoSyncItemSetsOnHeroChange: asBool(src.autoSyncItemSetsOnHeroChange, false),
    focusItemSetByDefault: true,
    enableAutoAccept: asBool(src.enableAutoAccept, false),
    autoAcceptDelayMs: Math.round(clampFinite(src.autoAcceptDelayMs, 2000, 5000, 3000)),
    enableAutoSkipHonor: asBool(src.enableAutoSkipHonor, false),
    enableAutoPlayAgain: asBool(src.enableAutoPlayAgain, false),
    autoPlayAgainDelayMs: Math.round(clampFinite(src.autoPlayAgainDelayMs, 3000, 10000, 4000)),
    enableBenchInstantSwap:
      benchInstantSwapAcknowledged && asBool(src.enableBenchInstantSwap, false),
    benchInstantSwapAcknowledged,
    enableBenchAutoSnipe: benchAutoSnipeAcknowledged && asBool(src.enableBenchAutoSnipe, false),
    benchAutoSnipeAcknowledged,
    benchAutoSnipeDelayMs: Math.round(clampFinite(src.benchAutoSnipeDelayMs, 400, 2000, 600)),
    benchAutoSnipeTimeoutSec
  }
}

export function hasOlderConfigSchema(raw: unknown): boolean {
  if (!isPlainObject(raw)) return false
  return (
    typeof raw.schemaVersion !== 'number' ||
    !Number.isFinite(raw.schemaVersion) ||
    raw.schemaVersion < CURRENT_CONFIG_SCHEMA_VERSION
  )
}

/**
 * Schema-safe sanitizer & migrator for `UserPreferences`.
 * Guarantees upgrades from v0.2/v0.3 or malformed JSON never crash the renderer or main process.
 */
export function sanitizeUserPreferences(raw: unknown): UserPreferences {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const rawSchemaVersion =
    typeof src.schemaVersion === 'number' && Number.isFinite(src.schemaVersion)
      ? src.schemaVersion
      : 0

  const favoriteHeroIds = Array.isArray(src.favoriteHeroIds)
    ? Array.from(
        new Set(
          src.favoriteHeroIds
            .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
            .map((id) => id.trim())
        )
      ).slice(0, 200)
    : [...DEFAULT_USER_PREFERENCES.favoriteHeroIds]

  const overlayOpacity =
    typeof src.overlayOpacity === 'string' &&
    VALID_OPACITY.has(src.overlayOpacity as OverlayOpacityMode)
      ? (src.overlayOpacity as OverlayOpacityMode)
      : DEFAULT_USER_PREFERENCES.overlayOpacity

  const hudDensity =
    typeof src.hudDensity === 'string' && VALID_DENSITY.has(src.hudDensity as HudDensityMode)
      ? (src.hudDensity as HudDensityMode)
      : DEFAULT_USER_PREFERENCES.hudDensity

  const uiFontScale =
    typeof src.uiFontScale === 'string' && VALID_FONT_SCALE.has(src.uiFontScale as UiFontScale)
      ? (src.uiFontScale as UiFontScale)
      : DEFAULT_USER_PREFERENCES.uiFontScale

  const badgePosition =
    src.badgePosition === 'bottom' || src.badgePosition === 'top'
      ? src.badgePosition
      : DEFAULT_USER_PREFERENCES.badgePosition

  const hudScale = Number(
    clampFinite(src.hudScale, 0.8, 1.3, DEFAULT_USER_PREFERENCES.hudScale).toFixed(2)
  )
  const hudOffsetX = Number(
    clampFinite(src.hudOffsetX, -8, 8, DEFAULT_USER_PREFERENCES.hudOffsetX).toFixed(1)
  )
  const hudOffsetY = Number(
    clampFinite(src.hudOffsetY, -8, 8, DEFAULT_USER_PREFERENCES.hudOffsetY).toFixed(1)
  )

  return {
    schemaVersion: CURRENT_CONFIG_SCHEMA_VERSION,
    uiFontScale,
    favoriteHeroIds,
    overlayOpacity,
    hudScale,
    hudDensity,
    enableBenchBadges: asBool(src.enableBenchBadges, DEFAULT_USER_PREFERENCES.enableBenchBadges),
    enableThreePickBadges: asBool(
      src.enableThreePickBadges,
      DEFAULT_USER_PREFERENCES.enableThreePickBadges
    ),
    enableFountainStrip: asBool(
      src.enableFountainStrip,
      DEFAULT_USER_PREFERENCES.enableFountainStrip
    ),
    autoSyncDataOnBoot: asBool(src.autoSyncDataOnBoot, DEFAULT_USER_PREFERENCES.autoSyncDataOnBoot),
    updateChannel: src.updateChannel === 'prerelease' ? 'prerelease' : 'stable',
    ignoredUpdateVersion:
      typeof src.ignoredUpdateVersion === 'string' &&
      /^\d+\.\d+\.\d+$/.test(src.ignoredUpdateVersion.trim())
        ? src.ignoredUpdateVersion.trim()
        : null,
    minSampleThreshold:
      src.minSampleThreshold === 200 ||
      src.minSampleThreshold === 500 ||
      src.minSampleThreshold === 1000 ||
      src.minSampleThreshold === 3000 ||
      src.minSampleThreshold === 10000 ||
      src.minSampleThreshold === 30000
        ? src.minSampleThreshold
        : 0,
    defaultItemStatScope:
      src.defaultItemStatScope === 'exclude-augment' ? 'exclude-augment' : 'all',
    enableCnStatsContribution:
      rawSchemaVersion > 0 && rawSchemaVersion < 4
        ? true
        : asBool(src.enableCnStatsContribution, true),
    enableCnStatsOverlay: asBool(src.enableCnStatsOverlay, true),
    enableAutomaticDiagnostics:
      rawSchemaVersion < 9 ? true : asBool(src.enableAutomaticDiagnostics, true),
    cnStatsEndpoint: (() => {
      const parsed = parseCnStatsEndpoint(src.cnStatsEndpoint, true)
      return parsed && !LEGACY_CN_STATS_ENDPOINTS.has(parsed) ? parsed : DEFAULT_CN_STATS_ENDPOINT
    })(),
    ocrEngineMode: 'auto',
    onboardingDismissed: asBool(
      src.onboardingDismissed,
      DEFAULT_USER_PREFERENCES.onboardingDismissed
    ),
    autoOcrOnMilestone: asBool(src.autoOcrOnMilestone, DEFAULT_USER_PREFERENCES.autoOcrOnMilestone),
    minimizeToTray: asBool(src.minimizeToTray, DEFAULT_USER_PREFERENCES.minimizeToTray),
    releaseMainOnMatch: asBool(src.releaseMainOnMatch, true),
    launchAtLogin: asBool(src.launchAtLogin, false),
    badgePosition,
    autoHideWhenUnfocused: asBool(
      src.autoHideWhenUnfocused,
      DEFAULT_USER_PREFERENCES.autoHideWhenUnfocused
    ),
    autoHideDuringCombat: rawSchemaVersion < 6 ? true : asBool(src.autoHideDuringCombat, true),
    hideHudFromCapture: asBool(
      src.hideHudFromCapture,
      DEFAULT_USER_PREFERENCES.hideHudFromCapture === true
    ),
    hudOffsetX,
    hudOffsetY,
    hudLiveTopBarPos: sanitizeHudAnchorPosition(src.hudLiveTopBarPos, 0.05, 0.95, 0, 0.92),
    hudChampTopBarPos: sanitizeHudAnchorPosition(src.hudChampTopBarPos, 0.05, 0.95, 0, 0.92),
    hudChampBriefPos: sanitizeHudAnchorPosition(src.hudChampBriefPos, 0, 0.9, 0, 0.9),
    hudChampSubsetPos: sanitizeHudAnchorPosition(src.hudChampSubsetPos, 0.1, 0.9, 0, 0.85),
    hudChampActionPanelPos: sanitizeHudAnchorPosition(src.hudChampActionPanelPos, 0, 0.9, 0, 0.9),
    experimentalClientWrite: sanitizeExperimentalClientWrite(src.experimentalClientWrite)
  }
}

export function sanitizeAppSettings(raw: unknown): AppSettings {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  return {
    shortcutCommand:
      typeof src.shortcutCommand === 'string'
        ? src.shortcutCommand.trim().slice(0, 64)
        : DEFAULT_APP_SETTINGS.shortcutCommand,
    shortcutOverlay:
      typeof src.shortcutOverlay === 'string'
        ? src.shortcutOverlay.trim().slice(0, 64)
        : DEFAULT_APP_SETTINGS.shortcutOverlay,
    shortcutOcr:
      typeof src.shortcutOcr === 'string'
        ? src.shortcutOcr.trim().slice(0, 64)
        : DEFAULT_APP_SETTINGS.shortcutOcr
  }
}

export interface ConfigBackupEnvelope {
  app: 'HexBuddy'
  schemaVersion: number
  exportedAt: string
  prefs: UserPreferences
  settings: AppSettings
}

export function buildConfigBackupJson(prefs: UserPreferences, settings: AppSettings): string {
  const payload: ConfigBackupEnvelope = {
    app: 'HexBuddy',
    schemaVersion: CURRENT_CONFIG_SCHEMA_VERSION,
    exportedAt: new Date().toISOString(),
    prefs: sanitizeUserPreferences(prefs),
    settings: sanitizeAppSettings(settings)
  }
  return JSON.stringify(payload, null, 2)
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return val !== null && typeof val === 'object' && !Array.isArray(val)
}

const KNOWN_PREF_KEYS = new Set(Object.keys(DEFAULT_USER_PREFERENCES))

export function parseConfigBackupJson(jsonText: string): {
  prefs: UserPreferences
  settings: AppSettings
} {
  const parsed: unknown = JSON.parse(jsonText)
  if (!isPlainObject(parsed)) {
    throw new Error('配置文件格式无效')
  }
  if ('app' in parsed && parsed.app !== 'HexBuddy') {
    throw new Error('该配置文件不属于 HexBuddy')
  }
  if ('prefs' in parsed && !isPlainObject(parsed.prefs)) {
    throw new Error('配置文件 prefs 字段格式无效')
  }
  if ('settings' in parsed && !isPlainObject(parsed.settings)) {
    throw new Error('配置文件 settings 字段格式无效')
  }
  const hasEnvelope = 'prefs' in parsed || 'settings' in parsed
  if (
    !hasEnvelope &&
    !Object.keys(parsed).some(
      (k) =>
        KNOWN_PREF_KEYS.has(k) ||
        [
          'augmentPreferenceMode',
          'preferredRoles',
          'favoriteAugmentIds',
          'blacklistedAugmentIds'
        ].includes(k)
    )
  ) {
    throw new Error('未在文件中识别到有效的 HexBuddy 配置项')
  }

  const rawPrefs = isPlainObject(parsed.prefs) ? parsed.prefs : hasEnvelope ? {} : parsed
  const rawSettings = isPlainObject(parsed.settings) ? parsed.settings : {}

  const prefs = sanitizeUserPreferences(rawPrefs)
  // Importing a backup never constitutes fresh consent to contribute or enable experimental writes.
  prefs.enableCnStatsContribution = false
  prefs.enableAutomaticDiagnostics = false
  prefs.experimentalClientWrite = { ...DEFAULT_EXPERIMENTAL_CLIENT_WRITE }
  const settings = sanitizeAppSettings(rawSettings)
  return { prefs, settings }
}
