import type {
  AppSettings,
  HeroRole,
  HudDensityMode,
  OcrEngineMode,
  OverlayOpacityMode,
  UiFontScale,
  UserPreferences
} from './types'
import { DEFAULT_CN_STATS_ENDPOINT, parseCnStatsEndpoint } from './cnStatsEndpoint'

export const CURRENT_CONFIG_SCHEMA_VERSION = 4

const VALID_ROLES = new Set<HeroRole>(['mage', 'marksman', 'tank', 'fighter', 'assassin', 'support'])
const VALID_OPACITY = new Set<OverlayOpacityMode>(['solid', 'glass', 'clear'])
const VALID_DENSITY = new Set<HudDensityMode>(['detailed', 'compact'])
const VALID_FONT_SCALE = new Set<UiFontScale>(['normal', 'comfortable', 'large'])
const VALID_OCR_MODE = new Set<OcrEngineMode>(['auto', 'tesseract'])

export const DEFAULT_USER_PREFERENCES: UserPreferences = {
  schemaVersion: CURRENT_CONFIG_SCHEMA_VERSION,
  augmentPreferenceMode: 'balanced',
  uiFontScale: 'comfortable',
  preferredRoles: [],
  favoriteHeroIds: [],
  favoriteAugmentIds: [],
  blacklistedAugmentIds: [],
  overlayOpacity: 'solid',
  hudScale: 1,
  hudDensity: 'compact',
  enableBenchBadges: true,
  enableThreePickBadges: true,
  enableFountainStrip: true,
  autoSyncDataOnBoot: true,
  enableCnStatsContribution: true,
  enableCnStatsOverlay: true,
  cnStatsEndpoint: DEFAULT_CN_STATS_ENDPOINT,
  ocrEngineMode: 'auto',
  onboardingDismissed: false,
  autoOcrOnMilestone: true,
  minimizeToTray: true,
  releaseMainOnMatch: true,
  launchAtLogin: false,
  badgePosition: 'top',
  autoHideWhenUnfocused: true,
  excludeHudFromCapture: true,
  hudOffsetX: 0,
  hudOffsetY: 0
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

export function hasOlderConfigSchema(raw: unknown): boolean {
  if (!isPlainObject(raw)) return false
  return typeof raw.schemaVersion === 'number' && Number.isFinite(raw.schemaVersion) &&
    raw.schemaVersion < CURRENT_CONFIG_SCHEMA_VERSION
}

/**
 * Schema-safe sanitizer & migrator for `UserPreferences`.
 * Guarantees upgrades from v0.2/v0.3 or malformed JSON never crash the renderer or main process.
 */
export function sanitizeUserPreferences(raw: unknown): UserPreferences {
  const src = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}
  const hasOlderSchema = hasOlderConfigSchema(raw)

  const preferredRoles = Array.isArray(src.preferredRoles)
    ? Array.from(
        new Set(
          src.preferredRoles.filter(
            (r): r is HeroRole => typeof r === 'string' && VALID_ROLES.has(r as HeroRole)
          )
        )
      )
    : [...DEFAULT_USER_PREFERENCES.preferredRoles]

  const favoriteHeroIds = Array.isArray(src.favoriteHeroIds)
    ? Array.from(
        new Set(
          src.favoriteHeroIds
            .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
            .map((id) => id.trim())
        )
      ).slice(0, 200)
    : [...DEFAULT_USER_PREFERENCES.favoriteHeroIds]

  const favoriteAugmentIds = Array.isArray(src.favoriteAugmentIds)
    ? Array.from(
        new Set(
          src.favoriteAugmentIds
            .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
            .map((id) => id.trim())
        )
      ).slice(0, 120)
    : []
  const favAugSet = new Set(favoriteAugmentIds)
  const blacklistedAugmentIds = Array.isArray(src.blacklistedAugmentIds)
    ? Array.from(
        new Set(
          src.blacklistedAugmentIds
            .filter(
              (id): id is string =>
                typeof id === 'string' && id.trim().length > 0 && !favAugSet.has(id.trim())
            )
            .map((id) => id.trim())
        )
      ).slice(0, 120)
    : []

  const overlayOpacity =
    typeof src.overlayOpacity === 'string' && VALID_OPACITY.has(src.overlayOpacity as OverlayOpacityMode)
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

  const ocrEngineMode =
    typeof src.ocrEngineMode === 'string' && VALID_OCR_MODE.has(src.ocrEngineMode as OcrEngineMode)
      ? (src.ocrEngineMode as OcrEngineMode)
      : DEFAULT_USER_PREFERENCES.ocrEngineMode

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
    augmentPreferenceMode: src.augmentPreferenceMode === 'fun' || src.augmentPreferenceMode === 'winrate'
      ? src.augmentPreferenceMode : 'balanced',
    preferredRoles,
    favoriteHeroIds,
    favoriteAugmentIds,
    blacklistedAugmentIds,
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
    enableCnStatsContribution: hasOlderSchema ? true : asBool(src.enableCnStatsContribution, true),
    enableCnStatsOverlay: asBool(src.enableCnStatsOverlay, true),
    cnStatsEndpoint: src.cnStatsEndpoint === 'https://cn-stats.hexbuddy.invalid'
      ? DEFAULT_CN_STATS_ENDPOINT : parseCnStatsEndpoint(src.cnStatsEndpoint, true) ?? DEFAULT_CN_STATS_ENDPOINT,
    ocrEngineMode,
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
    excludeHudFromCapture: asBool(src.excludeHudFromCapture, true),
    hudOffsetX,
    hudOffsetY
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

export function parseConfigBackupJson(jsonText: string): { prefs: UserPreferences; settings: AppSettings } {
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
  if (!hasEnvelope && !Object.keys(parsed).some((k) => KNOWN_PREF_KEYS.has(k))) {
    throw new Error('未在文件中识别到有效的 HexBuddy 配置项')
  }

  const rawPrefs = isPlainObject(parsed.prefs) ? parsed.prefs : hasEnvelope ? {} : parsed
  const rawSettings = isPlainObject(parsed.settings) ? parsed.settings : {}

  const prefs = sanitizeUserPreferences(rawPrefs)
  // Importing a backup never constitutes fresh consent to contribute from this installation.
  prefs.enableCnStatsContribution = false
  const settings = sanitizeAppSettings(rawSettings)
  return { prefs, settings }
}
