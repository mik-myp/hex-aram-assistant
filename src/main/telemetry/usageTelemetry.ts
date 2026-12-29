import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { parseCnStatsEndpoint } from '@shared/cnStatsEndpoint'
import type { OcrTelemetryStats, UserPreferences } from '@shared/types'
import {
  buildUsageTelemetryProfile,
  USAGE_TELEMETRY_AUDIT_KEYS,
  type UsageTelemetryAppKey,
  type UsageTelemetryAugmentKey,
  type UsageTelemetryBatch,
  type UsageTelemetryHudKey,
  type UsageTelemetryUiEvent
} from '@shared/usageTelemetry'
import type { AugmentAuditComparison } from './postMatchAugmentAudit'

const SAFE_PHASES = new Set(['None', 'Lobby', 'EndOfGame', 'PreEndOfGame', 'WaitingForStats'])
const MATCH_PHASES = new Set(['InProgress', 'Reconnect'])
const END_PHASES = new Set(['EndOfGame', 'Lobby', 'None'])
const MAX_COUNTER = 5000
const BOOT_FLUSH_DELAY_MS = 20_000
const POST_MATCH_FLUSH_DELAY_MS = 10_000

interface PersistedTelemetryState {
  installId: string
  lastProfileDay: string | null
}

export interface UsageTelemetryDependencies {
  statePath: string | (() => string)
  version: () => string
  preferences: () => UserPreferences
  displayInfo: () => { width?: number; height?: number; refreshHz?: number }
  ocrStats: () => OcrTelemetryStats
  networkBlocked: () => boolean
  development?: boolean | (() => boolean)
  fetch?: typeof fetch
  now?: () => number
}

const UUID_RE = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/

function clampIncrement(current: number | undefined, delta: number): number {
  return Math.min(MAX_COUNTER, (current ?? 0) + Math.max(0, Math.trunc(delta)))
}

function cleanVersion(raw: string): string {
  const trimmed = raw.trim()
  return /^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]{1,24})?$/.test(trimmed) ? trimmed : '0.0.0'
}

export class UsageTelemetryService {
  private installId = ''
  private lastProfileDay: string | null = null
  private profileNeedsSave = false
  private phase: string | null = 'None'
  private matchState: 'idle' | 'playing' | 'completed' = 'idle'
  private stopped = false
  private initialized = false
  private timer: ReturnType<typeof setTimeout> | null = null
  private controller: AbortController | null = null
  private inFlight: Promise<boolean> | null = null

  private hud: Partial<Record<UsageTelemetryHudKey, number>> = {}
  private augments: Partial<Record<UsageTelemetryAugmentKey, number>> = {}
  private app: Partial<Record<UsageTelemetryAppKey, number>> = {}
  private lastOcr = { iconFastHit: 0, iconFusionHit: 0, winrtHits: 0, tesseractHits: 0 }

  constructor(private readonly deps: UsageTelemetryDependencies) {}

  async init(): Promise<void> {
    if (this.initialized || this.stopped) return
    this.initialized = true
    await this.loadState()
    if (this.stopped) return
    this.recordApp('launchCount', 1)
    this.scheduleFlush(BOOT_FLUSH_DELAY_MS)
  }

  recordHud(key: UsageTelemetryHudKey, delta = 1): void {
    if (this.stopped || delta <= 0) return
    this.hud[key] = clampIncrement(this.hud[key], delta)
  }

  recordAugment(key: UsageTelemetryAugmentKey, delta = 1): void {
    if (this.stopped || delta <= 0) return
    this.augments[key] = clampIncrement(this.augments[key], delta)
  }

  recordApp(key: UsageTelemetryAppKey, delta = 1): void {
    if (this.stopped || delta <= 0) return
    this.app[key] = clampIncrement(this.app[key], delta)
  }

  recordAugmentPickRank(augmentId: string, orderedCandidateIds: readonly string[]): void {
    if (this.stopped || !augmentId) return
    const index = orderedCandidateIds.indexOf(augmentId)
    if (index === 0) this.recordAugment('pickRank1Count', 1)
    else if (index === 1) this.recordAugment('pickRank2Count', 1)
    else if (index === 2) this.recordAugment('pickRank3Count', 1)
    else this.recordAugment('pickUnrankedCount', 1)
  }

  recordAugmentAudit(result: AugmentAuditComparison): void {
    if (this.stopped || result.truthTotal <= 0) return
    this.recordAugment('auditMatchCount', 1)
    if (result.exactMatch) this.recordAugment('auditExactMatchCount', 1)
    this.recordAugment('auditTruthTotalCount', result.truthTotal)
    if (result.correct > 0) this.recordAugment('auditCorrectCount', result.correct)
    if (result.missing > 0) this.recordAugment('auditMissingCount', result.missing)
    if (result.falsePositive > 0) {
      this.recordAugment('auditFalsePositiveCount', result.falsePositive)
    }
    if (result.autoInferredCorrect > 0) {
      this.recordAugment('auditAutoInferredCorrectCount', result.autoInferredCorrect)
    }
    if (result.autoInferredWrong > 0) {
      this.recordAugment('auditAutoInferredWrongCount', result.autoInferredWrong)
    }
    if (this.canFlush() && !this.timer && !this.inFlight) {
      this.scheduleFlush(5_000)
    }
  }

  recordUiEvent(event: UsageTelemetryUiEvent): void {
    switch (event) {
      case 'shopCopy':
        this.recordHud('shopCopyCount', 1)
        break
      case 'tabHeroDetail':
        this.recordApp('tabHeroDetailCount', 1)
        break
      case 'tabAugmentDex':
        this.recordApp('tabAugmentDexCount', 1)
        break
      case 'tabSettings':
        this.recordApp('tabSettingsCount', 1)
        break
      case 'commandPaletteOpen':
        this.recordApp('commandPaletteOpenCount', 1)
        break
      case 'onboardingCompleted':
        this.recordApp('onboardingCompletedCount', 1)
        break
      case 'onboardingSkipped':
        this.recordApp('onboardingSkippedCount', 1)
        break
    }
  }

  onPhase(phase: string | null): void {
    if (this.stopped) return
    this.phase = phase ?? 'None'
    if (phase === 'ChampSelect' || phase === 'GameStart') this.matchState = 'idle'
    if (phase && MATCH_PHASES.has(phase)) {
      // LCU may still report the old game as active after Live has sent GameEnd.
      if (this.matchState !== 'completed') this.matchState = 'playing'
      this.suspend()
      return
    }
    if (!this.canFlush()) {
      this.suspend()
      return
    }
    if (this.matchState !== 'idle' && END_PHASES.has(this.phase)) {
      this.completeMatch()
      this.matchState = 'idle'
      this.scheduleFlush(POST_MATCH_FLUSH_DELAY_MS)
    }
  }

  onLiveMatchEnded(): void {
    if (this.stopped) return
    this.completeMatch()
    this.scheduleFlush(POST_MATCH_FLUSH_DELAY_MS)
  }

  private completeMatch(): void {
    if (this.matchState !== 'playing') return
    this.matchState = 'completed'
    this.recordApp('matchCompletedCount', 1)
  }

  suspend(): void {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    this.controller?.abort()
    this.controller = null
  }

  stop(): void {
    this.stopped = true
    this.suspend()
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now()
  }

  private todayKey(): string {
    return new Date(this.now()).toISOString().slice(0, 10)
  }

  private canFlush(): boolean {
    return (
      !this.stopped &&
      !this.deps.networkBlocked() &&
      this.phase !== null &&
      SAFE_PHASES.has(this.phase)
    )
  }

  private scheduleFlush(delayMs: number): void {
    if (this.stopped) return
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      void this.flush()
    }, delayMs)
    this.timer.unref?.()
  }

  private absorbOcrDelta(): void {
    try {
      const current = this.deps.ocrStats()
      const fast = Math.max(0, current.iconFastHit - this.lastOcr.iconFastHit)
      const fusion = Math.max(0, current.iconFusionHit - this.lastOcr.iconFusionHit)
      const winrt = Math.max(0, current.winrtHits - this.lastOcr.winrtHits)
      const tess = Math.max(0, current.tesseractHits - this.lastOcr.tesseractHits)
      this.lastOcr = {
        iconFastHit: current.iconFastHit,
        iconFusionHit: current.iconFusionHit,
        winrtHits: current.winrtHits,
        tesseractHits: current.tesseractHits
      }
      if (fast > 0) this.recordAugment('ocrIconFastHitCount', fast)
      if (fusion > 0) this.recordAugment('ocrIconFusionHitCount', fusion)
      if (winrt > 0) this.recordAugment('ocrWinrtHitCount', winrt)
      if (tess > 0) this.recordAugment('ocrTesseractHitCount', tess)
    } catch {}
  }

  async flush(): Promise<boolean> {
    if (this.inFlight) return this.inFlight
    if (!this.canFlush()) return false
    const controller = new AbortController()
    this.controller = controller
    const run = this.doFlush(controller.signal).finally(() => {
      if (this.controller === controller) this.controller = null
      this.inFlight = null
    })
    this.inFlight = run
    return run
  }

  private async doFlush(signal: AbortSignal): Promise<boolean> {
    if (!this.installId) await this.loadState(signal)
    if (this.profileNeedsSave) await this.saveState(signal)
    if (signal.aborted || !this.canFlush()) return false

    this.absorbOcrDelta()

    const today = this.todayKey()
    const includeProfile = this.lastProfileDay !== today
    const hudSnapshot = { ...this.hud }
    const augmentsSnapshot = { ...this.augments }
    const appSnapshot = { ...this.app }
    const hasMetrics =
      Object.keys(hudSnapshot).length > 0 ||
      Object.keys(augmentsSnapshot).length > 0 ||
      Object.keys(appSnapshot).length > 0
    if (!hasMetrics && !includeProfile) return false

    const prefs = this.deps.preferences()
    const development =
      typeof this.deps.development === 'function' ? this.deps.development() : this.deps.development
    const endpoint = parseCnStatsEndpoint(prefs.cnStatsEndpoint, development)
    if (!endpoint || new URL(endpoint).hostname.endsWith('.invalid')) return false

    const payload: UsageTelemetryBatch = {
      schemaVersion: 1,
      version: cleanVersion(this.deps.version()),
      ...(Object.keys(hudSnapshot).length > 0 ? { hud: hudSnapshot } : {}),
      ...(Object.keys(augmentsSnapshot).length > 0 ? { augments: augmentsSnapshot } : {}),
      ...(Object.keys(appSnapshot).length > 0 ? { app: appSnapshot } : {}),
      ...(includeProfile
        ? { profile: buildUsageTelemetryProfile(prefs, this.deps.displayInfo()) }
        : {})
    }

    try {
      if (signal.aborted || !this.canFlush()) return false
      const post = (body: UsageTelemetryBatch) =>
        (this.deps.fetch ?? fetch)(`${endpoint}/api/v1/telemetry/events`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-HexBuddy-Client': this.installId
          },
          body: JSON.stringify(body),
          redirect: 'error',
          signal: AbortSignal.any([signal, AbortSignal.timeout(8000)])
        })
      let sentAugments = augmentsSnapshot
      let response = await post(payload)
      const hasAuditKeys = USAGE_TELEMETRY_AUDIT_KEYS.some(
        (key) => augmentsSnapshot[key] !== undefined
      )
      if (response.status === 400 && hasAuditKeys && !signal.aborted && this.canFlush()) {
        void response.body?.cancel().catch(() => {})
        const strippedAugments: Partial<Record<UsageTelemetryAugmentKey, number>> = {}
        const auditKeySet = new Set<string>(USAGE_TELEMETRY_AUDIT_KEYS)
        for (const [k, v] of Object.entries(augmentsSnapshot) as Array<
          [UsageTelemetryAugmentKey, number | undefined]
        >) {
          if (!auditKeySet.has(k) && v !== undefined) strippedAugments[k] = v
        }
        const hasFallbackMetrics =
          Object.keys(hudSnapshot).length > 0 ||
          Object.keys(strippedAugments).length > 0 ||
          Object.keys(appSnapshot).length > 0
        if (!hasFallbackMetrics && !includeProfile) return false
        sentAugments = strippedAugments
        response = await post({
          schemaVersion: 1,
          version: payload.version,
          ...(Object.keys(hudSnapshot).length > 0 ? { hud: hudSnapshot } : {}),
          ...(Object.keys(strippedAugments).length > 0 ? { augments: strippedAugments } : {}),
          ...(Object.keys(appSnapshot).length > 0 ? { app: appSnapshot } : {}),
          ...(payload.profile ? { profile: payload.profile } : {})
        })
      }
      void response.body?.cancel().catch(() => {})
      if (!response.ok) return false
      this.subtractSent(this.hud, hudSnapshot)
      this.subtractSent(this.augments, sentAugments)
      this.subtractSent(this.app, appSnapshot)
      if (includeProfile) {
        this.lastProfileDay = today
        this.profileNeedsSave = true
        await this.saveState(signal)
      }
      return true
    } catch {
      return false
    }
  }

  private subtractSent<K extends string>(
    live: Partial<Record<K, number>>,
    sent: Partial<Record<K, number>>
  ): void {
    for (const [key, value] of Object.entries(sent) as Array<[K, number | undefined]>) {
      if (!value) continue
      const remaining = (live[key] ?? 0) - value
      if (remaining > 0) live[key] = remaining
      else delete live[key]
    }
  }

  private resolveStatePath(): string {
    return typeof this.deps.statePath === 'function' ? this.deps.statePath() : this.deps.statePath
  }

  private async loadState(signal?: AbortSignal): Promise<void> {
    const filePath = this.resolveStatePath()
    try {
      const raw = JSON.parse(await readFile(filePath, 'utf8')) as Partial<PersistedTelemetryState>
      if (typeof raw.installId === 'string' && UUID_RE.test(raw.installId)) {
        this.installId = raw.installId
      }
      if (
        typeof raw.lastProfileDay === 'string' &&
        /^\d{4}-\d{2}-\d{2}$/.test(raw.lastProfileDay)
      ) {
        this.lastProfileDay = raw.lastProfileDay
      }
    } catch {}
    if (!this.installId) {
      this.installId = randomUUID()
      this.profileNeedsSave = true
      await this.saveState(signal)
    }
  }

  private async saveState(signal?: AbortSignal): Promise<void> {
    const paused = () => Boolean(signal && (signal.aborted || !this.canFlush()))
    if (paused()) return
    const filePath = this.resolveStatePath()
    try {
      await mkdir(dirname(filePath), { recursive: true })
      if (paused()) return
      const tempPath = `${filePath}.tmp`
      await writeFile(
        tempPath,
        JSON.stringify({ installId: this.installId, lastProfileDay: this.lastProfileDay }),
        'utf8'
      )
      if (paused()) return
      await rename(tempPath, filePath)
      this.profileNeedsSave = false
    } catch {}
  }
}

let activeUsageTelemetry: UsageTelemetryService | null = null

export function setActiveUsageTelemetry(service: UsageTelemetryService | null): void {
  activeUsageTelemetry = service
}

export function initUsageTelemetry(): Promise<void> {
  return activeUsageTelemetry?.init() ?? Promise.resolve()
}

export function recordUsageHud(key: UsageTelemetryHudKey, delta = 1): void {
  activeUsageTelemetry?.recordHud(key, delta)
}

export function recordUsageAugment(key: UsageTelemetryAugmentKey, delta = 1): void {
  activeUsageTelemetry?.recordAugment(key, delta)
}

export function recordUsageAugmentPickRank(
  augmentId: string,
  orderedCandidateIds: readonly string[]
): void {
  activeUsageTelemetry?.recordAugmentPickRank(augmentId, orderedCandidateIds)
}

export function recordUsageAugmentAudit(result: AugmentAuditComparison): void {
  activeUsageTelemetry?.recordAugmentAudit(result)
}

export function recordUsageUiEvent(event: UsageTelemetryUiEvent): void {
  activeUsageTelemetry?.recordUiEvent(event)
}

export function onUsageTelemetryPhase(phase: string | null): void {
  activeUsageTelemetry?.onPhase(phase)
}

export function onUsageTelemetryLiveMatchEnded(): void {
  activeUsageTelemetry?.onLiveMatchEnded()
}

export function suspendUsageTelemetry(): void {
  activeUsageTelemetry?.suspend()
}

export function stopUsageTelemetry(): void {
  activeUsageTelemetry?.stop()
}
