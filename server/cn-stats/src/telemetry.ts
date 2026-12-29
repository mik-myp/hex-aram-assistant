import { createHash } from 'node:crypto'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { DatabaseSync } from 'node:sqlite'

const RETENTION_DAYS = 90
const DAILY_CLIENT_BATCH_QUOTA = 24
const MAX_COUNTER_PER_BATCH = 5000

const VERSION_RE = /^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]{1,24})?$/
const RESOLUTION_BUCKETS = new Set([
  '1920x1080',
  '1920x1440',
  '2560x1440',
  '2560x1600',
  '3440x1440',
  '3840x2160',
  'other'
])
const REFRESH_BUCKETS = new Set(['60', '75-100', '120-165', '180-240', '300+', 'unknown'])
const HUD_DENSITIES = new Set(['compact', 'detailed'])
const OVERLAY_OPACITIES = new Set(['solid', 'glass', 'clear'])
const HUD_SCALE_BUCKETS = new Set(['small', 'normal', 'large'])
const ITEM_ORDERS = new Set(['hexbuddy', 'wegame'])

const HUD_KEYS = [
  'drawerOpenCount',
  'manualRouteSwitchCount',
  'shopCopyCount',
  'augmentConfirmCount',
  'augmentRemoveCount',
  'augmentSkipCount',
  'manualOcrTriggerCount',
  'benchQuickSwapCount',
  'benchSnipeStartCount'
] as const

const AUGMENT_KEYS = [
  'pickRank1Count',
  'pickRank2Count',
  'pickRank3Count',
  'pickUnrankedCount',
  'rerollCount',
  'ocrIconFastHitCount',
  'ocrIconFusionHitCount',
  'ocrWinrtHitCount',
  'ocrTesseractHitCount',
  'auditMatchCount',
  'auditExactMatchCount',
  'auditTruthTotalCount',
  'auditCorrectCount',
  'auditMissingCount',
  'auditFalsePositiveCount',
  'auditAutoInferredCorrectCount',
  'auditAutoInferredWrongCount'
] as const

const APP_KEYS = [
  'launchCount',
  'matchCompletedCount',
  'tabHeroDetailCount',
  'tabAugmentDexCount',
  'tabSettingsCount',
  'commandPaletteOpenCount',
  'onboardingCompletedCount',
  'onboardingSkippedCount'
] as const

const PROFILE_BOOL_KEYS = [
  'autoHideDuringCombat',
  'autoHideWhenUnfocused',
  'enableBenchBadges',
  'enableThreePickBadges',
  'enableFountainStrip',
  'expEnabled',
  'expSpellSync',
  'expAutoSpellSync',
  'expItemSets',
  'expAutoAccept',
  'expAutoSkipHonor',
  'expAutoPlayAgain',
  'expBenchSwap',
  'expBenchSnipe'
] as const

const PROFILE_ENUM_KEYS = [
  'resolutionBucket',
  'refreshBucket',
  'hudDensity',
  'overlayOpacity',
  'hudScaleBucket',
  'expItemOrder'
] as const

export interface TelemetryProfile {
  resolutionBucket: string
  refreshBucket: string
  hudDensity: string
  overlayOpacity: string
  hudScaleBucket: string
  expItemOrder: string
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

export interface ValidatedTelemetryBatch {
  schemaVersion: 1
  version: string
  metrics: Record<string, number>
  profile: TelemetryProfile | null
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value)
}

function parseCounterGroup(
  raw: unknown,
  prefix: string,
  allowedKeys: readonly string[],
  out: Record<string, number>
): boolean {
  if (raw === undefined) return true
  if (!isPlainObject(raw)) return false
  const allowed = new Set(allowedKeys)
  for (const [key, value] of Object.entries(raw)) {
    if (!allowed.has(key)) return false
    if (
      typeof value !== 'number' ||
      !Number.isSafeInteger(value) ||
      value < 0 ||
      value > MAX_COUNTER_PER_BATCH
    ) {
      return false
    }
    if (value > 0) out[`${prefix}.${key}`] = value
  }
  return true
}

function parseProfile(raw: unknown): TelemetryProfile | null | false {
  if (raw === undefined) return null
  if (!isPlainObject(raw)) return false
  const allowed = new Set<string>([...PROFILE_ENUM_KEYS, ...PROFILE_BOOL_KEYS])
  for (const key of Object.keys(raw)) {
    if (!allowed.has(key)) return false
  }
  if (
    typeof raw.resolutionBucket !== 'string' ||
    !RESOLUTION_BUCKETS.has(raw.resolutionBucket) ||
    typeof raw.refreshBucket !== 'string' ||
    !REFRESH_BUCKETS.has(raw.refreshBucket) ||
    typeof raw.hudDensity !== 'string' ||
    !HUD_DENSITIES.has(raw.hudDensity) ||
    typeof raw.overlayOpacity !== 'string' ||
    !OVERLAY_OPACITIES.has(raw.overlayOpacity) ||
    typeof raw.hudScaleBucket !== 'string' ||
    !HUD_SCALE_BUCKETS.has(raw.hudScaleBucket) ||
    typeof raw.expItemOrder !== 'string' ||
    !ITEM_ORDERS.has(raw.expItemOrder)
  ) {
    return false
  }
  for (const key of PROFILE_BOOL_KEYS) {
    if (typeof raw[key] !== 'boolean') return false
  }
  return {
    resolutionBucket: raw.resolutionBucket,
    refreshBucket: raw.refreshBucket,
    hudDensity: raw.hudDensity,
    overlayOpacity: raw.overlayOpacity,
    hudScaleBucket: raw.hudScaleBucket,
    expItemOrder: raw.expItemOrder,
    autoHideDuringCombat: raw.autoHideDuringCombat as boolean,
    autoHideWhenUnfocused: raw.autoHideWhenUnfocused as boolean,
    enableBenchBadges: raw.enableBenchBadges as boolean,
    enableThreePickBadges: raw.enableThreePickBadges as boolean,
    enableFountainStrip: raw.enableFountainStrip as boolean,
    expEnabled: raw.expEnabled as boolean,
    expSpellSync: raw.expSpellSync as boolean,
    expAutoSpellSync: raw.expAutoSpellSync as boolean,
    expItemSets: raw.expItemSets as boolean,
    expAutoAccept: raw.expAutoAccept as boolean,
    expAutoSkipHonor: raw.expAutoSkipHonor as boolean,
    expAutoPlayAgain: raw.expAutoPlayAgain as boolean,
    expBenchSwap: raw.expBenchSwap as boolean,
    expBenchSnipe: raw.expBenchSnipe as boolean
  }
}

export function validateUsageTelemetryBatch(raw: unknown): ValidatedTelemetryBatch | null {
  if (!isPlainObject(raw)) return null
  const topKeys = new Set(['schemaVersion', 'version', 'hud', 'augments', 'app', 'profile'])
  for (const key of Object.keys(raw)) {
    if (!topKeys.has(key)) return null
  }
  if (raw.schemaVersion !== 1) return null
  if (typeof raw.version !== 'string' || !VERSION_RE.test(raw.version)) return null
  const metrics: Record<string, number> = {}
  if (!parseCounterGroup(raw.hud, 'hud', HUD_KEYS, metrics)) return null
  if (!parseCounterGroup(raw.augments, 'augments', AUGMENT_KEYS, metrics)) return null
  if (!parseCounterGroup(raw.app, 'app', APP_KEYS, metrics)) return null
  const profile = parseProfile(raw.profile)
  if (profile === false) return null
  if (Object.keys(metrics).length === 0 && !profile) return null
  return { schemaVersion: 1, version: raw.version, metrics, profile }
}

export function ensureTelemetryTables(db: DatabaseSync): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS telemetry_daily_counters (
      day_key TEXT NOT NULL,
      version TEXT NOT NULL,
      metric_key TEXT NOT NULL,
      total INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(day_key, version, metric_key)
    );
    CREATE INDEX IF NOT EXISTS idx_telemetry_counters_day ON telemetry_daily_counters(day_key);
    CREATE TABLE IF NOT EXISTS telemetry_daily_clients (
      day_key TEXT NOT NULL,
      version TEXT NOT NULL,
      client_hash TEXT NOT NULL,
      batch_count INTEGER NOT NULL DEFAULT 0,
      profile_json TEXT,
      PRIMARY KEY(day_key, version, client_hash)
    );
    CREATE INDEX IF NOT EXISTS idx_telemetry_clients_day ON telemetry_daily_clients(day_key);
  `)
}

export function ingestUsageTelemetry(
  db: DatabaseSync,
  batch: ValidatedTelemetryBatch,
  clientId: string,
  now = Date.now()
): 'inserted' | 'quota' {
  const dayKey = new Date(now).toISOString().slice(0, 10)
  const cutoffDay = new Date(now - RETENTION_DAYS * 86_400_000).toISOString().slice(0, 10)
  const clientHash = createHash('sha256').update(`${dayKey}:${clientId}`).digest('hex').slice(0, 16)
  db.exec('BEGIN IMMEDIATE')
  try {
    const existing = db
      .prepare(
        'SELECT batch_count, profile_json FROM telemetry_daily_clients WHERE day_key=? AND version=? AND client_hash=?'
      )
      .get(dayKey, batch.version, clientHash) as
      | { batch_count: number; profile_json: string | null }
      | undefined
    if (Number(existing?.batch_count ?? 0) >= DAILY_CLIENT_BATCH_QUOTA) {
      db.exec('COMMIT')
      return 'quota'
    }
    const profileJson = batch.profile ? JSON.stringify(batch.profile) : null
    db.prepare(
      `INSERT INTO telemetry_daily_clients (day_key, version, client_hash, batch_count, profile_json)
       VALUES (?, ?, ?, 1, ?)
       ON CONFLICT(day_key, version, client_hash) DO UPDATE SET
         batch_count = batch_count + 1,
         profile_json = COALESCE(excluded.profile_json, telemetry_daily_clients.profile_json)`
    ).run(dayKey, batch.version, clientHash, profileJson)

    const upsertCounter = db.prepare(
      `INSERT INTO telemetry_daily_counters (day_key, version, metric_key, total)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(day_key, version, metric_key) DO UPDATE SET total = total + excluded.total`
    )
    for (const [metricKey, delta] of Object.entries(batch.metrics)) {
      upsertCounter.run(dayKey, batch.version, metricKey, delta)
    }
    db.prepare('DELETE FROM telemetry_daily_counters WHERE day_key < ?').run(cutoffDay)
    db.prepare('DELETE FROM telemetry_daily_clients WHERE day_key < ?').run(cutoffDay)
    db.exec('COMMIT')
    return 'inserted'
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

export interface UsageTelemetrySummary {
  schemaVersion: 1
  windowDays: number
  generatedAt: string
  totals: {
    uniqueClientDays: number
    profileSamples: number
    versions: Record<string, number>
    counters: Record<string, number>
    augmentAdoption: {
      totalRankedPicks: number
      rank1Pct: number
      rank2Pct: number
      rank3Pct: number
      unrankedPct: number
    }
    ocrPathShare: {
      totalHits: number
      iconFastPct: number
      iconFusionPct: number
      winrtPct: number
      tesseractPct: number
    }
    augmentAudit: {
      auditedMatches: number
      exactMatchPct: number
      truthTotal: number
      recallPct: number
      precisionPct: number
      missPct: number
      falsePositivePct: number
      autoInferredPrecisionPct: number
    }
  }
  profileDistribution: {
    enums: Record<string, Record<string, number>>
    booleans: Record<string, { enabled: number; total: number; rate: number }>
  }
  daily: Array<{
    dayKey: string
    activeClients: number
    counters: Record<string, number>
  }>
}

function pct(part: number, total: number): number {
  return total > 0 ? Number(((part / total) * 100).toFixed(1)) : 0
}

export function queryUsageTelemetrySummary(
  db: DatabaseSync,
  rawDays = 14,
  now = Date.now()
): UsageTelemetrySummary {
  const windowDays = Math.max(1, Math.min(RETENTION_DAYS, Math.trunc(rawDays) || 14))
  const startDay = new Date(now - (windowDays - 1) * 86_400_000).toISOString().slice(0, 10)
  const counterRows = db
    .prepare(
      'SELECT day_key, version, metric_key, total FROM telemetry_daily_counters WHERE day_key >= ? ORDER BY day_key DESC'
    )
    .all(startDay) as Array<{
    day_key: string
    version: string
    metric_key: string
    total: number
  }>
  const clientRows = db
    .prepare(
      'SELECT day_key, version, client_hash, profile_json FROM telemetry_daily_clients WHERE day_key >= ? ORDER BY day_key DESC'
    )
    .all(startDay) as Array<{
    day_key: string
    version: string
    client_hash: string
    profile_json: string | null
  }>

  const totalCounters: Record<string, number> = {}
  const dayCounters = new Map<string, Record<string, number>>()
  for (const row of counterRows) {
    const val = Number(row.total) || 0
    totalCounters[row.metric_key] = (totalCounters[row.metric_key] ?? 0) + val
    const bucket = dayCounters.get(row.day_key) ?? {}
    bucket[row.metric_key] = (bucket[row.metric_key] ?? 0) + val
    dayCounters.set(row.day_key, bucket)
  }

  const dayClients = new Map<string, Set<string>>()
  const versionClients = new Map<string, number>()
  const enumCounts: Record<string, Record<string, number>> = {}
  const boolCounts: Record<string, { enabled: number; total: number }> = {}
  let profileSamples = 0

  for (const row of clientRows) {
    let set = dayClients.get(row.day_key)
    if (!set) {
      set = new Set<string>()
      dayClients.set(row.day_key, set)
    }
    set.add(row.client_hash)
    versionClients.set(row.version, (versionClients.get(row.version) ?? 0) + 1)
    if (row.profile_json) {
      try {
        const parsed = JSON.parse(row.profile_json) as Record<string, unknown>
        profileSamples++
        for (const key of PROFILE_ENUM_KEYS) {
          const val = typeof parsed[key] === 'string' ? parsed[key] : 'unknown'
          enumCounts[key] ??= {}
          enumCounts[key][val] = (enumCounts[key][val] ?? 0) + 1
        }
        for (const key of PROFILE_BOOL_KEYS) {
          if (typeof parsed[key] !== 'boolean') continue
          boolCounts[key] ??= { enabled: 0, total: 0 }
          boolCounts[key].total++
          if (parsed[key]) boolCounts[key].enabled++
        }
      } catch {}
    }
  }

  const allDays = [...new Set([...dayCounters.keys(), ...dayClients.keys()])].sort((a, b) =>
    b.localeCompare(a)
  )
  const r1 = totalCounters['augments.pickRank1Count'] ?? 0
  const r2 = totalCounters['augments.pickRank2Count'] ?? 0
  const r3 = totalCounters['augments.pickRank3Count'] ?? 0
  const ru = totalCounters['augments.pickUnrankedCount'] ?? 0
  const totalPicks = r1 + r2 + r3 + ru

  const fast = totalCounters['augments.ocrIconFastHitCount'] ?? 0
  const fusion = totalCounters['augments.ocrIconFusionHitCount'] ?? 0
  const winrt = totalCounters['augments.ocrWinrtHitCount'] ?? 0
  const tess = totalCounters['augments.ocrTesseractHitCount'] ?? 0
  const totalOcr = fast + fusion + winrt + tess

  const auditMatches = totalCounters['augments.auditMatchCount'] ?? 0
  const auditExact = totalCounters['augments.auditExactMatchCount'] ?? 0
  const auditTruth = totalCounters['augments.auditTruthTotalCount'] ?? 0
  const auditCorrect = totalCounters['augments.auditCorrectCount'] ?? 0
  const auditMissing = totalCounters['augments.auditMissingCount'] ?? 0
  const auditFp = totalCounters['augments.auditFalsePositiveCount'] ?? 0
  const auditAutoOk = totalCounters['augments.auditAutoInferredCorrectCount'] ?? 0
  const auditAutoWrong = totalCounters['augments.auditAutoInferredWrongCount'] ?? 0
  const auditRecordedTotal = auditCorrect + auditFp
  const auditAutoTotal = auditAutoOk + auditAutoWrong

  const booleans: Record<string, { enabled: number; total: number; rate: number }> = {}
  for (const [key, stat] of Object.entries(boolCounts)) {
    booleans[key] = { ...stat, rate: pct(stat.enabled, stat.total) }
  }

  return {
    schemaVersion: 1,
    windowDays,
    generatedAt: new Date(now).toISOString(),
    totals: {
      uniqueClientDays: [...dayClients.values()].reduce((sum, set) => sum + set.size, 0),
      profileSamples,
      versions: Object.fromEntries([...versionClients.entries()].sort((a, b) => b[1] - a[1])),
      counters: totalCounters,
      augmentAdoption: {
        totalRankedPicks: totalPicks,
        rank1Pct: pct(r1, totalPicks),
        rank2Pct: pct(r2, totalPicks),
        rank3Pct: pct(r3, totalPicks),
        unrankedPct: pct(ru, totalPicks)
      },
      ocrPathShare: {
        totalHits: totalOcr,
        iconFastPct: pct(fast, totalOcr),
        iconFusionPct: pct(fusion, totalOcr),
        winrtPct: pct(winrt, totalOcr),
        tesseractPct: pct(tess, totalOcr)
      },
      augmentAudit: {
        auditedMatches: auditMatches,
        exactMatchPct: pct(auditExact, auditMatches),
        truthTotal: auditTruth,
        recallPct: pct(auditCorrect, auditTruth),
        precisionPct: pct(auditCorrect, auditRecordedTotal),
        missPct: pct(auditMissing, auditTruth),
        falsePositivePct: pct(auditFp, auditRecordedTotal),
        autoInferredPrecisionPct: pct(auditAutoOk, auditAutoTotal)
      }
    },
    profileDistribution: {
      enums: enumCounts,
      booleans
    },
    daily: allDays.map((dayKey) => ({
      dayKey,
      activeClients: dayClients.get(dayKey)?.size ?? 0,
      counters: dayCounters.get(dayKey) ?? {}
    }))
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const dbPath = resolve(process.argv[2] ?? process.env.DB_PATH ?? 'data/matches.db')
  const days = Number(process.argv[3] ?? 14)
  const db = new DatabaseSync(dbPath, { readOnly: true })
  try {
    console.log(JSON.stringify(queryUsageTelemetrySummary(db, days), null, 2))
  } finally {
    db.close()
  }
}
