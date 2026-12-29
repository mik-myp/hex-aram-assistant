import {
  DEFAULT_BENCH_SNIPE_TASK,
  DEFAULT_EXPERIMENTAL_FLOW_STATE,
  isExperimentalWriteMasterActive
} from '@shared/experimentalTypes'
import type {
  BenchSnipeTargetKind,
  BenchSnipeTaskState,
  ExperimentalClientWritePreferences,
  ExperimentalFlowState,
  ExperimentalWriteActionResult,
  SeedBundle
} from '@shared/types'
import { logDiag } from '../logger/diagLogger'
import type { LcuCredentials } from './lcuCredentials'
import { lcuReadOnlyGet } from './lcuReadOnly'
import type { LcuChampSelectSnapshot } from './lcuWatcher'
import {
  assertExperimentalWriteAllowed,
  lcuExperimentalWrite,
  type ExperimentalWriteFeature,
  type ExperimentalWriteTransport
} from './lcuExperimentalWrite'
import {
  applyRecommendedSpellsToClient,
  buildHeroItemSetPayloads,
  clearHexBuddyItemSetsFromClient,
  isItemSetOrderSatisfied,
  resolveRecommendedSpellIds,
  syncHeroItemSetsToClient
} from './experimentalPrepService'

export interface ExperimentalAutomationDeps {
  getPrefs: () => ExperimentalClientWritePreferences | undefined
  getBundle: () => SeedBundle
  getCredentials: () => LcuCredentials | null
  getChampSelectSnapshot: () => LcuChampSelectSnapshot | null
  refreshChampSelect?: () => Promise<unknown>
  onFlowStateChanged: (state: ExperimentalFlowState) => void
  readJson?: <T>(creds: LcuCredentials, path: string) => Promise<T | null>
  transport?: ExperimentalWriteTransport
}

export interface ReadyCheckSnapshot {
  state: string
  playerResponse: string
  timer?: number
}

export class ExperimentalAutomationController {
  private flowState: ExperimentalFlowState = {
    ...DEFAULT_EXPERIMENTAL_FLOW_STATE,
    snipeTask: { ...DEFAULT_BENCH_SNIPE_TASK }
  }
  private currentPhase: string | null = null
  private latestCreds: LcuCredentials | null = null
  private lastChampHeroId: string | null = null
  private lastChampGameId: string | null = null

  private autoAcceptTimer: NodeJS.Timeout | null = null
  private autoAcceptRetryTimer: NodeJS.Timeout | null = null
  private readyCheckEpoch = 0
  private autoAcceptHandledEpoch = -1
  private userSkippedReadyCheck = false
  private lastReadyCheckTimer: number | null = null
  private lastObservedReadyCheckResponse: string | null = null

  private honorTimer: NodeJS.Timeout | null = null
  private playAgainTimer: NodeJS.Timeout | null = null
  private playAgainTimerPhase: string | null = null
  private postGameEpoch = 0
  private honorHandledEpoch = -1
  private playAgainHandledEpoch = -1

  private autoSpellSyncTimer: NodeJS.Timeout | null = null
  private autoSpellSyncKey = ''
  private autoItemSetTimer: NodeJS.Timeout | null = null
  private autoItemSetKey = ''
  private pendingItemSetWrite: { automatic: boolean } | null = null
  private gameStartItemSetTimer: NodeJS.Timeout | null = null
  private externalItemSetTimer: NodeJS.Timeout | null = null
  private lastSupportedChampHeroId: string | null = null
  private lastSupportedChampGameId: string | null = null
  private gameStartEnteredAt: number | null = null
  private externalItemSetReassertKey = ''
  private externalItemSetReassertCount = 0
  private itemSetPutOverLimit = false

  private benchSwapInFlight = false
  private snipeTimeoutTimer: NodeJS.Timeout | null = null
  private snipeExecuteTimer: NodeJS.Timeout | null = null
  private snipeExecuteTargetId: string | null = null
  private snipeWaitingUnlocked = false

  constructor(private deps: ExperimentalAutomationDeps) {}

  getFlowState(): ExperimentalFlowState {
    return {
      ...this.flowState,
      snipeTask: { ...this.flowState.snipeTask }
    }
  }

  private emit(): void {
    this.deps.onFlowStateChanged(this.getFlowState())
  }

  private readJson<T>(creds: LcuCredentials, path: string): Promise<T | null> {
    return this.deps.readJson
      ? this.deps.readJson<T>(creds, path)
      : lcuReadOnlyGet<T>(creds, path, 2500)
  }

  private activeCreds(): LcuCredentials | null {
    return this.deps.getCredentials() ?? this.latestCreds
  }

  private heroName(heroId: string | null): string {
    if (!heroId) return ''
    return this.deps.getBundle().heroes[heroId]?.name ?? heroId
  }

  stop(): void {
    this.pendingItemSetWrite = null
    this.clearAutoAccept()
    this.clearPostGameTimers()
    this.clearAutoSpellSyncTimer()
    this.clearAutoItemSetTimer()
    this.clearGameStartItemSetTimer()
    this.clearExternalItemSetTimer()
    this.clearSnipeTimers()
    this.autoSpellSyncKey = ''
    this.autoItemSetKey = ''
    this.latestCreds = null
    this.currentPhase = null
    this.lastChampHeroId = null
    this.lastChampGameId = null
    this.lastSupportedChampHeroId = null
    this.lastSupportedChampGameId = null
    this.gameStartEnteredAt = null
    this.externalItemSetReassertKey = ''
    this.externalItemSetReassertCount = 0
    this.itemSetPutOverLimit = false
    this.flowState = {
      ...DEFAULT_EXPERIMENTAL_FLOW_STATE,
      snipeTask: { ...DEFAULT_BENCH_SNIPE_TASK }
    }
    this.emit()
  }

  onPreferencesChanged(): void {
    const prefs = this.deps.getPrefs()
    if (
      !assertExperimentalWriteAllowed(prefs, 'item-sets').allowed ||
      (this.pendingItemSetWrite?.automatic && !prefs?.autoSyncItemSetsOnHeroChange)
    ) {
      this.pendingItemSetWrite = null
      this.autoItemSetKey = ''
    }
    if (!isExperimentalWriteMasterActive(prefs) || !prefs) {
      this.clearAutoAccept()
      this.clearPostGameTimers()
      this.clearAutoSpellSyncTimer()
      this.clearAutoItemSetTimer()
      this.clearGameStartItemSetTimer()
      this.clearExternalItemSetTimer()
      if (this.flowState.snipeTask.status === 'watching') {
        this.finishSnipeTask('cancelled', '实验性客户端交互已关闭')
      }
      this.emit()
      return
    }
    if (!prefs.enableAutoAccept) this.clearAutoAccept()
    if (!prefs.enableAutoSkipHonor && this.honorTimer) {
      clearTimeout(this.honorTimer)
      this.honorTimer = null
    }
    if (!prefs.enableAutoPlayAgain) this.clearPlayAgainTimer()
    if (!prefs.enableSpellSync || !prefs.autoSyncSpellsOnHeroChange) {
      this.clearAutoSpellSyncTimer()
    }
    if (!prefs.enableItemSets || !prefs.autoSyncItemSetsOnHeroChange) {
      this.clearAutoItemSetTimer()
      this.clearGameStartItemSetTimer()
      this.clearExternalItemSetTimer()
    }
    if (!prefs.enableBenchAutoSnipe || !prefs.benchAutoSnipeAcknowledged) {
      if (this.flowState.snipeTask.status === 'watching') {
        this.finishSnipeTask('cancelled', '自动抢替补席已关闭')
      }
    }
    if (this.currentPhase && this.activeCreds()) {
      this.onPhase(this.currentPhase, this.activeCreds())
    }
    const snap = this.deps.getChampSelectSnapshot()
    if (snap?.inChampSelect && this.activeCreds()) {
      this.scheduleAutoSpellsIfNeeded(snap)
      this.scheduleAutoItemSetsIfNeeded(snap)
    }
    this.emit()
  }

  // ==================== L2: ReadyCheck & Post-Game Flow ====================

  onPhase(phase: string | null, credentials: LcuCredentials | null): void {
    this.latestCreds = credentials
    const prevPhase = this.currentPhase
    this.currentPhase = phase

    if (prevPhase === 'ChampSelect' && phase !== prevPhase) {
      this.clearAutoItemSetTimer()
      this.clearAutoSpellSyncTimer()
      this.clearExternalItemSetTimer()
      if (this.pendingItemSetWrite?.automatic) this.pendingItemSetWrite = null
    }
    if (!credentials) {
      this.pendingItemSetWrite = null
      this.clearAutoAccept()
      this.clearPostGameTimers()
      this.clearAutoSpellSyncTimer()
      this.clearAutoItemSetTimer()
      this.clearGameStartItemSetTimer()
      this.clearExternalItemSetTimer()
      this.lastSupportedChampHeroId = null
      this.lastSupportedChampGameId = null
      this.gameStartEnteredAt = null
      this.itemSetPutOverLimit = false
      if (this.flowState.snipeTask.status === 'watching') {
        this.finishSnipeTask('cancelled', '客户端连接已断开')
      }
      return
    }

    if (phase === 'GameStart' && prevPhase !== 'GameStart') {
      this.gameStartEnteredAt = Date.now()
      this.scheduleGameStartItemSetReassertIfNeeded()
    } else if (phase !== 'GameStart' && phase !== 'ChampSelect') {
      this.clearGameStartItemSetTimer()
      this.clearExternalItemSetTimer()
      this.gameStartEnteredAt = null
      if (phase !== 'InProgress' && phase !== 'Reconnect') {
        this.lastSupportedChampHeroId = null
        this.lastSupportedChampGameId = null
      }
    }

    if (phase === 'ReadyCheck' && prevPhase !== 'ReadyCheck') {
      this.readyCheckEpoch++
      this.userSkippedReadyCheck = false
      this.lastReadyCheckTimer = null
      this.lastObservedReadyCheckResponse = null
    }
    if (phase !== 'ReadyCheck') {
      this.clearAutoAccept()
      this.userSkippedReadyCheck = false
      this.lastReadyCheckTimer = null
      this.lastObservedReadyCheckResponse = null
    } else {
      this.scheduleAutoAccept(credentials)
    }

    if (
      (phase === 'PreEndOfGame' || phase === 'EndOfGame' || phase === 'WaitingForStats') &&
      prevPhase !== 'PreEndOfGame' &&
      prevPhase !== 'EndOfGame' &&
      prevPhase !== 'WaitingForStats'
    ) {
      this.postGameEpoch++
    }
    if (phase !== 'PreEndOfGame' && phase !== 'EndOfGame' && phase !== 'WaitingForStats') {
      this.clearPostGameTimers()
    } else {
      this.schedulePostGameFlow(phase, credentials)
    }
  }

  /**
   * Handles live ReadyCheck updates (from WS or poll) so back-to-back ReadyChecks across
   * consecutive games / dodges / declines never stall behind a stale epoch or phase latch.
   */
  onReadyCheckUpdate(
    readyCheck: ReadyCheckSnapshot | null,
    credentials: LcuCredentials | null
  ): void {
    if (credentials) this.latestCreds = credentials
    // A failed detail GET is not evidence of a new queue pop. Preserve both the
    // player's skip and the last timer so a real reset can still be recognized.
    if (credentials && !readyCheck) {
      this.clearAutoAccept()
      return
    }
    if (!credentials || !readyCheck || readyCheck.state !== 'InProgress') {
      this.clearAutoAccept()
      this.userSkippedReadyCheck = false
      this.lastReadyCheckTimer = null
      this.lastObservedReadyCheckResponse = null
      // Also cancel an in-flight final GET whose result predates this terminal event.
      this.readyCheckEpoch++
      return
    }

    this.currentPhase = 'ReadyCheck'
    const prevTimer = this.lastReadyCheckTimer
    const timerReset =
      typeof readyCheck.timer === 'number' && prevTimer !== null && readyCheck.timer + 1 < prevTimer
    if (typeof readyCheck.timer === 'number') {
      this.lastReadyCheckTimer = readyCheck.timer
    }

    const response = readyCheck.playerResponse || 'None'
    if (response === 'Accepted' || response === 'Declined') {
      this.lastObservedReadyCheckResponse = response
      this.clearAutoAccept()
      this.autoAcceptHandledEpoch = this.readyCheckEpoch
      return
    }

    // playerResponse === 'None' while ReadyCheck is InProgress:
    // If a previous ReadyCheck was already accepted/declined, or the timer reset for a new queue pop,
    // or we finished an earlier epoch without the user clicking skip, treat this as a fresh ReadyCheck!
    const wasRespondedBefore =
      this.lastObservedReadyCheckResponse === 'Accepted' ||
      this.lastObservedReadyCheckResponse === 'Declined'
    const isFreshReadyCheck =
      timerReset ||
      wasRespondedBefore ||
      (this.autoAcceptHandledEpoch === this.readyCheckEpoch && !this.userSkippedReadyCheck)

    this.lastObservedReadyCheckResponse = 'None'
    if (isFreshReadyCheck) {
      this.clearAutoAccept()
      this.userSkippedReadyCheck = false
      this.readyCheckEpoch++
    }
    if (!this.userSkippedReadyCheck) {
      this.scheduleAutoAccept(credentials)
    }
  }

  private clearAutoAccept(): void {
    if (this.autoAcceptTimer) {
      clearTimeout(this.autoAcceptTimer)
      this.autoAcceptTimer = null
    }
    if (this.autoAcceptRetryTimer) {
      clearTimeout(this.autoAcceptRetryTimer)
      this.autoAcceptRetryTimer = null
    }
    if (this.flowState.pendingAutoAcceptAt !== null) {
      this.flowState.pendingAutoAcceptAt = null
      this.emit()
    }
  }

  private scheduleAutoAccept(creds: LcuCredentials): void {
    const prefs = this.deps.getPrefs()
    const gate = assertExperimentalWriteAllowed(prefs, 'auto-accept')
    if (!gate.allowed || !prefs) return
    const epoch = this.readyCheckEpoch
    if (this.autoAcceptHandledEpoch === epoch || this.autoAcceptTimer || this.autoAcceptRetryTimer)
      return

    const delayMs = Math.max(2000, Math.min(5000, prefs.autoAcceptDelayMs))
    this.flowState.pendingAutoAcceptAt = Date.now() + delayMs
    this.emit()
    logDiag('EXP-FLOW', `auto-accept scheduled delayMs=${delayMs}`)

    this.autoAcceptTimer = setTimeout(() => {
      this.autoAcceptTimer = null
      this.flowState.pendingAutoAcceptAt = null
      this.emit()
      if (this.currentPhase !== 'ReadyCheck' || this.readyCheckEpoch !== epoch) return
      const latestPrefs = this.deps.getPrefs()
      if (!assertExperimentalWriteAllowed(latestPrefs, 'auto-accept').allowed) return
      void this.executeAutoAccept(creds, epoch, false)
    }, delayMs)
    this.autoAcceptTimer.unref()
  }

  private async executeAutoAccept(
    creds: LcuCredentials,
    epoch: number,
    isRetry: boolean
  ): Promise<void> {
    const activeCreds = this.activeCreds() ?? creds
    const ready = await this.readJson<Record<string, unknown>>(
      activeCreds,
      '/lol-matchmaking/v1/ready-check'
    )
    if (
      this.currentPhase !== 'ReadyCheck' ||
      this.readyCheckEpoch !== epoch ||
      this.userSkippedReadyCheck ||
      this.autoAcceptHandledEpoch === epoch ||
      !ready
    )
      return
    if (ready.state !== 'InProgress' || ready.playerResponse !== 'None') {
      this.autoAcceptHandledEpoch = epoch
      if (typeof ready.playerResponse === 'string') {
        this.lastObservedReadyCheckResponse = ready.playerResponse
      }
      logDiag('EXP-FLOW', 'auto-accept skipped reason=already-responded')
      return
    }
    const res = await lcuExperimentalWrite({
      creds: activeCreds,
      prefs: this.deps.getPrefs(),
      feature: 'auto-accept',
      path: '/lol-matchmaking/v1/ready-check/accept',
      method: 'POST',
      transport: this.deps.transport
    })
    logDiag(
      'EXP-FLOW',
      `auto-accept executed ok=${res.ok} status=${res.statusCode}${isRetry ? ' retry=1' : ''}`
    )
    if (res.ok) {
      this.autoAcceptHandledEpoch = epoch
      this.lastObservedReadyCheckResponse = 'Accepted'
      return
    }
    const retryable = !isRetry && (res.statusCode === 0 || res.statusCode >= 500)
    if (retryable && this.currentPhase === 'ReadyCheck' && this.readyCheckEpoch === epoch) {
      this.autoAcceptRetryTimer = setTimeout(() => {
        this.autoAcceptRetryTimer = null
        if (this.currentPhase !== 'ReadyCheck' || this.readyCheckEpoch !== epoch) return
        void this.executeAutoAccept(activeCreds, epoch, true)
      }, 1000)
      this.autoAcceptRetryTimer.unref()
    } else {
      this.autoAcceptHandledEpoch = epoch
    }
  }

  skipPendingAutoAccept(): ExperimentalWriteActionResult {
    this.userSkippedReadyCheck = true
    this.autoAcceptHandledEpoch = this.readyCheckEpoch
    this.clearAutoAccept()
    logDiag('EXP-FLOW', 'auto-accept skipped-by-user')
    return { ok: true, message: '已跳过本次自动接受' }
  }

  private clearPlayAgainTimer(): void {
    if (this.playAgainTimer) {
      clearTimeout(this.playAgainTimer)
      this.playAgainTimer = null
    }
    this.playAgainTimerPhase = null
    if (this.flowState.pendingAutoPlayAgainAt !== null) {
      this.flowState.pendingAutoPlayAgainAt = null
      this.emit()
    }
  }

  private clearPostGameTimers(): void {
    if (this.honorTimer) {
      clearTimeout(this.honorTimer)
      this.honorTimer = null
    }
    this.clearPlayAgainTimer()
  }

  private schedulePostGameFlow(phase: string, creds: LcuCredentials): void {
    const prefs = this.deps.getPrefs()
    const epoch = this.postGameEpoch

    if (
      phase === 'PreEndOfGame' &&
      assertExperimentalWriteAllowed(prefs, 'auto-skip-honor').allowed &&
      this.honorHandledEpoch !== epoch &&
      !this.honorTimer
    ) {
      this.honorTimer = setTimeout(() => {
        this.honorTimer = null
        if (this.currentPhase !== 'PreEndOfGame' || this.postGameEpoch !== epoch) return
        this.honorHandledEpoch = epoch
        void this.executeAutoSkipHonor(creds)
      }, 700)
      this.honorTimer.unref()
    }

    // Leaving EndOfGame back to PreEndOfGame cancels any stale WaitingForStats fallback timer.
    if (phase === 'PreEndOfGame') {
      this.clearPlayAgainTimer()
      return
    }

    if (
      (phase === 'EndOfGame' || phase === 'WaitingForStats') &&
      assertExperimentalWriteAllowed(prefs, 'auto-play-again').allowed &&
      prefs &&
      this.playAgainHandledEpoch !== epoch
    ) {
      // WaitingForStats is an intermediate phase before Honor/EndOfGame; only trigger a longer
      // fallback there if the client stalls, and replace ONLY that WaitingForStats fallback on EndOfGame.
      if (this.playAgainTimer) {
        if (phase === 'EndOfGame' && this.playAgainTimerPhase === 'WaitingForStats') {
          this.clearPlayAgainTimer()
        } else {
          return
        }
      }
      const delayMs =
        phase === 'WaitingForStats'
          ? Math.max(12_000, prefs.autoPlayAgainDelayMs)
          : Math.max(3000, Math.min(10000, prefs.autoPlayAgainDelayMs))
      this.playAgainTimerPhase = phase
      this.flowState.pendingAutoPlayAgainAt = Date.now() + delayMs
      this.emit()
      logDiag('EXP-FLOW', `auto-play-again scheduled phase=${phase} delayMs=${delayMs}`)
      this.playAgainTimer = setTimeout(() => {
        this.playAgainTimer = null
        this.playAgainTimerPhase = null
        this.flowState.pendingAutoPlayAgainAt = null
        this.emit()
        if (
          (this.currentPhase !== 'EndOfGame' && this.currentPhase !== 'WaitingForStats') ||
          this.postGameEpoch !== epoch
        ) {
          return
        }
        this.playAgainHandledEpoch = epoch
        void this.executeAutoPlayAgain(creds)
      }, delayMs)
      this.playAgainTimer.unref()
    }
  }

  private async executeAutoSkipHonor(creds: LcuCredentials): Promise<void> {
    // 1. Dismiss any blocking PreEndOfGame sequence event (e.g. missions-celebration) if active.
    const seqEvent = await this.readJson<Record<string, unknown>>(
      creds,
      '/lol-pre-end-of-game/v1/currentSequenceEvent'
    ).catch(() => null)
    const seqName = typeof seqEvent?.name === 'string' ? seqEvent.name.trim() : ''
    if (seqName && /^[A-Za-z0-9._-]+$/.test(seqName)) {
      await lcuExperimentalWrite({
        creds,
        prefs: this.deps.getPrefs(),
        feature: 'auto-skip-honor',
        path: `/lol-pre-end-of-game/v1/complete/${encodeURIComponent(seqName)}`,
        method: 'POST',
        transport: this.deps.transport
      })
    }

    // 2. Modern League client honor v1 ballot submission (empty POST skips remaining votes).
    const v1Res = await lcuExperimentalWrite({
      creds,
      prefs: this.deps.getPrefs(),
      feature: 'auto-skip-honor',
      path: '/lol-honor/v1/ballot',
      method: 'POST',
      transport: this.deps.transport
    })
    if (v1Res.ok) {
      logDiag(
        'EXP-FLOW',
        `auto-skip-honor executed via=honor-v1 ok=true status=${v1Res.statusCode}`
      )
      return
    }

    // 3. Fallback for legacy honor-v2 clients: read real gameId from GET ballot, then POST honor-player OPT_OUT.
    if (v1Res.statusCode === 404 || v1Res.statusCode === 405) {
      const ballot = await this.readJson<Record<string, unknown>>(
        creds,
        '/lol-honor-v2/v1/ballot'
      ).catch(() => null)
      const gameIdNum = typeof ballot?.gameId === 'number' ? ballot.gameId : 0
      const v2Res = await lcuExperimentalWrite({
        creds,
        prefs: this.deps.getPrefs(),
        feature: 'auto-skip-honor',
        path: '/lol-honor-v2/v1/honor-player',
        method: 'POST',
        body: { gameId: gameIdNum, honorCategory: 'OPT_OUT', summonerId: 0 },
        transport: this.deps.transport
      })
      logDiag(
        'EXP-FLOW',
        `auto-skip-honor executed via=honor-v2 ok=${v2Res.ok} status=${v2Res.statusCode}`
      )
      return
    }

    logDiag('EXP-FLOW', `auto-skip-honor executed via=honor-v1 ok=false status=${v1Res.statusCode}`)
  }

  private async executeAutoPlayAgain(creds: LcuCredentials): Promise<void> {
    const res = await lcuExperimentalWrite({
      creds,
      prefs: this.deps.getPrefs(),
      feature: 'auto-play-again',
      path: '/lol-lobby/v2/play-again',
      method: 'POST',
      transport: this.deps.transport
    })
    if (res.ok) {
      logDiag('EXP-FLOW', `auto-play-again executed ok=true status=${res.statusCode}`)
      return
    }

    // Some client states reject play-again until end-of-game stats are dismissed; dismiss once and retry.
    if (res.statusCode === 400 || res.statusCode === 404 || res.statusCode === 405) {
      await lcuExperimentalWrite({
        creds,
        prefs: this.deps.getPrefs(),
        feature: 'auto-play-again',
        path: '/lol-end-of-game/v1/state/dismiss-stats',
        method: 'POST',
        transport: this.deps.transport
      })
      const retry = await lcuExperimentalWrite({
        creds,
        prefs: this.deps.getPrefs(),
        feature: 'auto-play-again',
        path: '/lol-lobby/v2/play-again',
        method: 'POST',
        transport: this.deps.transport
      })
      logDiag(
        'EXP-FLOW',
        `auto-play-again executed retry=true ok=${retry.ok} status=${retry.statusCode}`
      )
      return
    }

    logDiag('EXP-FLOW', `auto-play-again executed ok=false status=${res.statusCode}`)
  }

  cancelPendingAutoPlayAgain(): ExperimentalWriteActionResult {
    this.playAgainHandledEpoch = this.postGameEpoch
    this.clearPlayAgainTimer()
    logDiag('EXP-FLOW', 'auto-play-again cancelled-by-user')
    return { ok: true, message: '已取消自动回房，留在结算页' }
  }

  // ==================== L1: Spells & Multi-Build Item Sets ====================

  async applyRecommendedSpells(): Promise<ExperimentalWriteActionResult> {
    const snap = this.deps.getChampSelectSnapshot()
    if (!snap?.inChampSelect || !snap.myHeroId) {
      return { ok: false, code: 'NO_HERO', message: '请在选人阶段选定英雄后再同步技能' }
    }
    const res = await applyRecommendedSpellsToClient({
      creds: this.activeCreds(),
      prefs: this.deps.getPrefs(),
      bundle: this.deps.getBundle(),
      heroId: snap.myHeroId,
      transport: this.deps.transport
    })
    if (res.ok) void this.deps.refreshChampSelect?.().catch(() => {})
    return res
  }

  // The read-modify-write flow can span multiple GETs. A newer command or a revoked
  // permission must invalidate the old command even if the switch is turned on again.
  private beginItemSetWrite(creds: LcuCredentials | null, automaticHeroId: string | null) {
    const command = { automatic: Boolean(automaticHeroId) }
    this.pendingItemSetWrite = command
    const phase = this.currentPhase
    const gameId =
      phase === 'GameStart'
        ? this.lastSupportedChampGameId
        : this.deps.getChampSelectSnapshot()?.gameId
    return () => {
      const current = this.activeCreds()
      if (
        this.pendingItemSetWrite !== command ||
        current?.port !== creds?.port ||
        current?.token !== creds?.token
      )
        return undefined
      const prefs = this.deps.getPrefs()
      if (!automaticHeroId) return prefs
      if (!prefs?.autoSyncItemSetsOnHeroChange || phase !== this.currentPhase) return undefined
      // GameStart has a dedicated reassertion after the selection session is gone.
      if (phase === 'GameStart') {
        return this.lastSupportedChampHeroId === automaticHeroId &&
          this.lastSupportedChampGameId === gameId
          ? prefs
          : undefined
      }
      const snap = this.deps.getChampSelectSnapshot()
      if (
        !snap?.inChampSelect ||
        snap.modeSupport?.status !== 'supported' ||
        snap.myHeroId !== automaticHeroId ||
        snap.gameId !== gameId
      )
        return undefined
      return prefs
    }
  }

  async syncCurrentHeroItemSets(options?: {
    heroIdOverride?: string | null
    skipIfSatisfied?: boolean
    trigger?: string
  }): Promise<ExperimentalWriteActionResult> {
    const snap = this.deps.getChampSelectSnapshot()
    const heroId = options?.heroIdOverride ?? (snap?.inChampSelect ? snap.myHeroId : null)
    const creds = this.activeCreds()
    const res = await syncHeroItemSetsToClient({
      creds,
      prefs: this.beginItemSetWrite(
        creds,
        options?.trigger && options.trigger !== 'manual' ? heroId : null
      ),
      bundle: this.deps.getBundle(),
      heroId,
      skipIfSatisfied: options?.skipIfSatisfied,
      allowRankOnlyOrder: this.itemSetPutOverLimit,
      trigger: options?.trigger,
      readJson: creds ? (path) => this.readJson(creds, path) : undefined,
      transport: this.deps.transport
    })
    if (res.ok && heroId) {
      this.itemSetPutOverLimit = res.usedSingleSetFallback === true
      this.flowState.lastSyncedItemSetHeroId = heroId
      this.flowState.lastSyncedItemSetCount = res.syncedCount ?? 0
      this.emit()
    }
    return res
  }

  async clearItemSets(): Promise<ExperimentalWriteActionResult> {
    const creds = this.activeCreds()
    const res = await clearHexBuddyItemSetsFromClient({
      creds,
      prefs: this.beginItemSetWrite(creds, null),
      readJson: creds ? (path) => this.readJson(creds, path) : undefined,
      transport: this.deps.transport
    })
    if (res.ok) {
      this.flowState.lastSyncedItemSetHeroId = null
      this.flowState.lastSyncedItemSetCount = 0
      this.emit()
    }
    return res
  }

  private clearAutoSpellSyncTimer(): void {
    if (this.autoSpellSyncTimer) {
      clearTimeout(this.autoSpellSyncTimer)
      this.autoSpellSyncTimer = null
    }
  }

  private scheduleAutoSpellsIfNeeded(snap: LcuChampSelectSnapshot): void {
    const prefs = this.deps.getPrefs()
    if (
      !assertExperimentalWriteAllowed(prefs, 'spell-sync').allowed ||
      !prefs?.autoSyncSpellsOnHeroChange ||
      snap.modeSupport?.status !== 'supported' ||
      !snap.myHeroId ||
      snap.timerPhase === 'GAME_STARTING'
    ) {
      return
    }
    const key = `${snap.gameId ?? ''}:${snap.myHeroId}:${prefs.flashSlot}`
    if (key === this.autoSpellSyncKey) return
    const target = resolveRecommendedSpellIds(this.deps.getBundle(), snap.myHeroId, prefs.flashSlot)
    if (
      snap.mySpellIds &&
      snap.mySpellIds[0] === target.spellIds[0] &&
      snap.mySpellIds[1] === target.spellIds[1]
    ) {
      this.autoSpellSyncKey = key
      return
    }
    this.clearAutoSpellSyncTimer()
    this.autoSpellSyncTimer = setTimeout(() => {
      this.autoSpellSyncTimer = null
      const latest = this.deps.getChampSelectSnapshot()
      if (
        !latest?.inChampSelect ||
        latest.myHeroId !== snap.myHeroId ||
        latest.timerPhase === 'GAME_STARTING'
      ) {
        return
      }
      const latestPrefs = this.deps.getPrefs()
      if (
        !assertExperimentalWriteAllowed(latestPrefs, 'spell-sync').allowed ||
        !latestPrefs?.autoSyncSpellsOnHeroChange
      ) {
        return
      }
      this.autoSpellSyncKey = key
      if (
        latest.mySpellIds &&
        latest.mySpellIds[0] === target.spellIds[0] &&
        latest.mySpellIds[1] === target.spellIds[1]
      ) {
        return
      }
      void this.applyRecommendedSpells()
    }, 650)
    this.autoSpellSyncTimer.unref()
  }

  private clearAutoItemSetTimer(): void {
    if (this.autoItemSetTimer) {
      clearTimeout(this.autoItemSetTimer)
      this.autoItemSetTimer = null
    }
  }

  private clearGameStartItemSetTimer(): void {
    if (this.gameStartItemSetTimer) {
      clearTimeout(this.gameStartItemSetTimer)
      this.gameStartItemSetTimer = null
    }
  }

  private clearExternalItemSetTimer(): void {
    if (this.externalItemSetTimer) {
      clearTimeout(this.externalItemSetTimer)
      this.externalItemSetTimer = null
    }
  }

  private scheduleAutoItemSetsIfNeeded(snap: LcuChampSelectSnapshot): void {
    const prefs = this.deps.getPrefs()
    if (
      !assertExperimentalWriteAllowed(prefs, 'item-sets').allowed ||
      !prefs?.autoSyncItemSetsOnHeroChange ||
      snap.modeSupport?.status !== 'supported' ||
      !snap.myHeroId
    ) {
      return
    }
    const phaseBucket = snap.timerPhase === 'GAME_STARTING' ? 'starting' : 'select'
    const key = `${snap.gameId ?? ''}:${snap.myHeroId}:${prefs.focusItemSetByDefault}:${phaseBucket}`
    if (key === this.autoItemSetKey) return
    this.clearAutoItemSetTimer()
    // Wait for WeGame's own hero-switch (1100ms) or GAME_STARTING lock-in (1500ms) item-set write
    // to settle first so our Read-Modify-Write preserves WeGame and cleanly applies the chosen order.
    const delayMs = phaseBucket === 'starting' ? 1500 : 1100
    this.autoItemSetTimer = setTimeout(() => {
      this.autoItemSetTimer = null
      const latest = this.deps.getChampSelectSnapshot()
      if (!latest?.inChampSelect || latest.myHeroId !== snap.myHeroId) return
      this.autoItemSetKey = key
      void this.syncCurrentHeroItemSets({
        trigger: phaseBucket === 'starting' ? 'game-starting' : 'champ-select'
      })
    }, delayMs)
    this.autoItemSetTimer.unref()
  }

  private scheduleGameStartItemSetReassertIfNeeded(): void {
    const prefs = this.deps.getPrefs()
    const heroId = this.lastSupportedChampHeroId
    if (
      !heroId ||
      !assertExperimentalWriteAllowed(prefs, 'item-sets').allowed ||
      !prefs?.autoSyncItemSetsOnHeroChange
    ) {
      return
    }
    this.clearGameStartItemSetTimer()
    // Re-check once right as loading starts in case WeGame pushed its build at ChampSelect exit / GameStart.
    this.gameStartItemSetTimer = setTimeout(() => {
      this.gameStartItemSetTimer = null
      if (this.currentPhase !== 'GameStart' || this.lastSupportedChampHeroId !== heroId) return
      const latestPrefs = this.deps.getPrefs()
      if (
        !assertExperimentalWriteAllowed(latestPrefs, 'item-sets').allowed ||
        !latestPrefs?.autoSyncItemSetsOnHeroChange
      ) {
        return
      }
      void this.syncCurrentHeroItemSets({
        heroIdOverride: heroId,
        skipIfSatisfied: true,
        trigger: 'game-start'
      })
    }, 400)
    this.gameStartItemSetTimer.unref()
  }

  /**
   * Reacts to external LCU `/lol-item-sets/v1/item-sets/*` updates (e.g. WeGame writing its build
   * after HexBuddy) during ChampSelect or the initial GameStart handoff window, re-asserting the
   * user's chosen HexBuddy/WeGame order without ping-pong loops.
   */
  onItemSetsChanged(payload: unknown, credentials: LcuCredentials | null): void {
    if (credentials) this.latestCreds = credentials
    const prefs = this.deps.getPrefs()
    if (
      !assertExperimentalWriteAllowed(prefs, 'item-sets').allowed ||
      !prefs?.autoSyncItemSetsOnHeroChange
    ) {
      return
    }
    const snap = this.deps.getChampSelectSnapshot()
    const inSupportedChampSelect = Boolean(
      snap?.inChampSelect && snap.modeSupport?.status === 'supported' && snap.myHeroId
    )
    const inGameStartWindow = Boolean(
      this.currentPhase === 'GameStart' &&
      this.lastSupportedChampHeroId &&
      this.gameStartEnteredAt !== null &&
      Date.now() - this.gameStartEnteredAt <= 10_000
    )
    if (!inSupportedChampSelect && !inGameStartWindow) return

    const heroId = inSupportedChampSelect ? snap!.myHeroId! : this.lastSupportedChampHeroId!
    const gameId = inSupportedChampSelect
      ? (snap?.gameId ?? '')
      : (this.lastSupportedChampGameId ?? '')
    const expectedSets = buildHeroItemSetPayloads(this.deps.getBundle(), heroId)
    if (expectedSets.length === 0) return

    const focusByDefault = prefs.focusItemSetByDefault !== false
    if (
      isItemSetOrderSatisfied(payload, heroId, expectedSets.length, focusByDefault, {
        allowRankOnlyOrder: this.itemSetPutOverLimit
      })
    ) {
      return
    }

    const budgetKey = `${gameId}:${heroId}:${focusByDefault}`
    if (this.externalItemSetReassertKey !== budgetKey) {
      this.externalItemSetReassertKey = budgetKey
      this.externalItemSetReassertCount = 0
    }
    if (this.externalItemSetReassertCount >= 4) return

    this.clearExternalItemSetTimer()
    this.externalItemSetTimer = setTimeout(() => {
      this.externalItemSetTimer = null
      const latestPrefs = this.deps.getPrefs()
      if (
        !assertExperimentalWriteAllowed(latestPrefs, 'item-sets').allowed ||
        !latestPrefs?.autoSyncItemSetsOnHeroChange
      ) {
        return
      }
      const latestSnap = this.deps.getChampSelectSnapshot()
      const stillChampSelect = Boolean(
        latestSnap?.inChampSelect &&
        latestSnap.modeSupport?.status === 'supported' &&
        latestSnap.myHeroId === heroId
      )
      const stillGameStart = Boolean(
        this.currentPhase === 'GameStart' && this.lastSupportedChampHeroId === heroId
      )
      if (!stillChampSelect && !stillGameStart) return
      this.externalItemSetReassertCount++
      void this.syncCurrentHeroItemSets({
        heroIdOverride: heroId,
        skipIfSatisfied: true,
        trigger: 'external-change'
      })
    }, 600)
    this.externalItemSetTimer.unref()
  }

  // ==================== L3: Manual Instant Swap & Single-Target One-Shot Snipe ====================

  private clearSnipeTimers(): void {
    if (this.snipeTimeoutTimer) {
      clearTimeout(this.snipeTimeoutTimer)
      this.snipeTimeoutTimer = null
    }
    if (this.snipeExecuteTimer) {
      clearTimeout(this.snipeExecuteTimer)
      this.snipeExecuteTimer = null
    }
    this.snipeExecuteTargetId = null
  }

  private finishSnipeTask(status: BenchSnipeTaskState['status'], message: string | null): void {
    const prevTarget = this.flowState.snipeTask.targetHeroId
    this.clearSnipeTimers()
    this.snipeWaitingUnlocked = false
    this.flowState.snipeTask = {
      status,
      targetHeroId: status === 'idle' ? null : prevTarget,
      targetKind: null,
      startedAt: null,
      expiresAt: null,
      message
    }
    if (prevTarget) {
      logDiag('EXP-SNIPE', `end target=${prevTarget} status=${status}`)
    }
    this.emit()
  }

  private resolveManualSwapFeature(
    prefs: ExperimentalClientWritePreferences | undefined
  ): ExperimentalWriteFeature | null {
    if (assertExperimentalWriteAllowed(prefs, 'bench-instant-swap').allowed) {
      return 'bench-instant-swap'
    }
    if (assertExperimentalWriteAllowed(prefs, 'bench-auto-snipe').allowed) {
      return 'bench-auto-snipe'
    }
    return null
  }

  async manualBenchSwap(heroId: string): Promise<ExperimentalWriteActionResult> {
    if (!/^[1-9]\d{0,6}$/.test(heroId)) {
      return { ok: false, code: 'INVALID_HERO', message: '无效的英雄 ID' }
    }
    const prefs = this.deps.getPrefs()
    const feature = this.resolveManualSwapFeature(prefs)
    if (!feature) {
      return {
        ok: false,
        code: 'FEATURE_DISABLED',
        message: '请先在设置中确认风险并开启「手动 CD 内直换」'
      }
    }
    const snap = this.deps.getChampSelectSnapshot()
    if (!snap?.inChampSelect || snap.modeSupport?.status !== 'supported') {
      return { ok: false, code: 'INVALID_PHASE', message: '仅在海克斯大乱斗选人阶段可用' }
    }
    if (!snap.myHeroId) {
      return {
        ok: false,
        code: 'PICK_CARD_FIRST',
        message: '请先在客户端完成开局英雄卡片选择'
      }
    }
    if (snap.myHeroId === heroId) {
      return { ok: false, code: 'ALREADY_OWNED', message: '当前已持有该英雄' }
    }
    if ((snap.waitingBenchHeroIds ?? []).includes(heroId)) {
      return {
        ok: false,
        code: 'WAITING_LOCKED',
        message: '该英雄处于开局选卡锁定阶段，暂不可换用'
      }
    }
    if (!snap.benchHeroIds.includes(heroId)) {
      return { ok: false, code: 'NOT_ON_BENCH', message: '该英雄当前不在可换备选席中' }
    }
    if (this.benchSwapInFlight) {
      return { ok: false, code: 'SWAP_BUSY', message: '正在执行换人请求，请稍候' }
    }

    // Manual action always overrides any active snipe task so the app never fights the player.
    if (this.flowState.snipeTask.status === 'watching') {
      this.finishSnipeTask('cancelled', '已由手动换人接管')
    }

    this.benchSwapInFlight = true
    try {
      const res = await lcuExperimentalWrite({
        creds: this.activeCreds(),
        prefs,
        feature,
        path: `/lol-champ-select/v1/session/bench/swap/${heroId}`,
        method: 'POST',
        transport: this.deps.transport
      })
      logDiag('EXP-BENCH', `manual-swap hero=${heroId} ok=${res.ok} status=${res.statusCode}`)
      if (res.ok) {
        void this.deps.refreshChampSelect?.().catch(() => {})
        return { ok: true, message: `已换用 ${this.heroName(heroId)}` }
      }
      return {
        ok: false,
        code: res.errorCode,
        message: res.errorMessage ?? '换用备选席英雄未成功'
      }
    } finally {
      this.benchSwapInFlight = false
    }
  }

  startSingleTargetSnipe(
    heroId: string,
    targetKind: BenchSnipeTargetKind
  ): ExperimentalWriteActionResult {
    if (!/^[1-9]\d{0,6}$/.test(heroId)) {
      return { ok: false, code: 'INVALID_HERO', message: '无效的英雄 ID' }
    }
    const prefs = this.deps.getPrefs()
    const gate = assertExperimentalWriteAllowed(prefs, 'bench-auto-snipe')
    if (!gate.allowed) {
      return { ok: false, code: gate.code, message: gate.reason }
    }
    if (!prefs) {
      return { ok: false, code: 'EXPERIMENTAL_DISABLED', message: '实验性客户端交互未开启' }
    }
    const snap = this.deps.getChampSelectSnapshot()
    if (!snap?.inChampSelect || snap.modeSupport?.status !== 'supported') {
      return { ok: false, code: 'INVALID_PHASE', message: '仅在海克斯大乱斗选人阶段可用' }
    }
    if (!snap.myHeroId) {
      return {
        ok: false,
        code: 'PICK_CARD_FIRST',
        message: '请先在客户端完成开局英雄卡片选择，再开启自动盯防'
      }
    }
    if (snap.myHeroId === heroId) {
      return { ok: false, code: 'ALREADY_OWNED', message: '当前已持有该英雄' }
    }

    // Clicking the active target toggles it off cleanly.
    if (
      this.flowState.snipeTask.status === 'watching' &&
      this.flowState.snipeTask.targetHeroId === heroId
    ) {
      this.finishSnipeTask('cancelled', `已取消盯防 ${this.heroName(heroId)}`)
      return { ok: true, message: `已取消盯防 ${this.heroName(heroId)}` }
    }

    this.clearSnipeTimers()
    this.snipeWaitingUnlocked = false
    const now = Date.now()
    const timeoutSec = prefs.benchAutoSnipeTimeoutSec
    const expiresAt = targetKind === 'ally' && timeoutSec > 0 ? now + timeoutSec * 1000 : null

    this.flowState.snipeTask = {
      status: 'watching',
      targetHeroId: heroId,
      targetKind,
      startedAt: now,
      expiresAt,
      message:
        targetKind === 'waiting'
          ? `盯防 ${this.heroName(heroId)}（选卡解锁即抢）`
          : expiresAt
            ? `盯防 ${this.heroName(heroId)}（${timeoutSec}秒内掉入备选席即抢）`
            : `盯防 ${this.heroName(heroId)}（选人结束前掉入备选席即抢）`
    }
    logDiag(
      'EXP-SNIPE',
      `start target=${heroId} kind=${targetKind} delayMs=${prefs.benchAutoSnipeDelayMs} timeoutSec=${timeoutSec}`
    )

    if (expiresAt !== null) {
      this.snipeTimeoutTimer = setTimeout(() => {
        this.snipeTimeoutTimer = null
        if (
          this.flowState.snipeTask.status === 'watching' &&
          this.flowState.snipeTask.targetHeroId === heroId
        ) {
          this.finishSnipeTask('timeout', `未抢到 ${this.heroName(heroId)}（已超时结束）`)
        }
      }, timeoutSec * 1000)
      this.snipeTimeoutTimer.unref()
    }

    this.emit()
    this.evaluateSnipeAgainstSnapshot(snap)
    return { ok: true, message: this.flowState.snipeTask.message ?? '已开启盯防' }
  }

  cancelSnipeTask(): ExperimentalWriteActionResult {
    if (this.flowState.snipeTask.status === 'watching') {
      const name = this.heroName(this.flowState.snipeTask.targetHeroId)
      this.finishSnipeTask('cancelled', `已取消盯防 ${name}`)
    } else {
      this.finishSnipeTask('idle', null)
    }
    return { ok: true, message: '已取消自动抢任务' }
  }

  onChampSelectUpdate(snap: LcuChampSelectSnapshot | null): void {
    if (!snap?.inChampSelect) {
      this.clearAutoSpellSyncTimer()
      this.clearAutoItemSetTimer()
      this.autoSpellSyncKey = ''
      this.autoItemSetKey = ''
      this.lastChampHeroId = null
      this.lastChampGameId = null
      if (this.flowState.snipeTask.status !== 'idle') {
        this.finishSnipeTask('idle', null)
      }
      return
    }

    const prevHeroId = this.lastChampHeroId
    const prevGameId = this.lastChampGameId
    this.lastChampHeroId = snap.myHeroId
    this.lastChampGameId = snap.gameId ?? null
    if (snap.modeSupport?.status === 'supported' && snap.myHeroId) {
      this.lastSupportedChampHeroId = snap.myHeroId
      this.lastSupportedChampGameId = snap.gameId ?? null
    } else if (snap.modeSupport?.status === 'unsupported') {
      this.lastSupportedChampHeroId = null
      this.lastSupportedChampGameId = null
    }

    if (prevGameId !== null && snap.gameId && prevGameId !== snap.gameId) {
      this.autoSpellSyncKey = ''
      this.autoItemSetKey = ''
      if (this.flowState.snipeTask.status !== 'idle') {
        this.finishSnipeTask('idle', null)
      }
    }

    this.scheduleAutoSpellsIfNeeded(snap)
    this.scheduleAutoItemSetsIfNeeded(snap)

    const task = this.flowState.snipeTask
    if (task.status !== 'watching' || !task.targetHeroId) return

    if (snap.myHeroId === task.targetHeroId) {
      this.finishSnipeTask('done', `已抢到 ${this.heroName(task.targetHeroId)}`)
      return
    }

    // Respect manual champion switch: if player swapped to another hero while watching, cancel task.
    if (
      prevHeroId &&
      snap.myHeroId &&
      snap.myHeroId !== prevHeroId &&
      snap.myHeroId !== task.targetHeroId &&
      !this.benchSwapInFlight
    ) {
      this.finishSnipeTask('cancelled', '检测到手动换人，已自动停止盯防')
      return
    }

    this.evaluateSnipeAgainstSnapshot(snap)
  }

  private evaluateSnipeAgainstSnapshot(snap: LcuChampSelectSnapshot): void {
    const task = this.flowState.snipeTask
    if (task.status !== 'watching' || !task.targetHeroId) return
    const targetId = task.targetHeroId
    const waitingSet = new Set(snap.waitingBenchHeroIds ?? [])
    const onBench = snap.benchHeroIds.includes(targetId)
    const isWaiting = waitingSet.has(targetId)

    if (onBench && !isWaiting) {
      this.snipeWaitingUnlocked = true
      this.scheduleSingleSnipeExecution(targetId)
      return
    }

    if (task.targetKind === 'waiting' && snap.timerPhase !== 'BAN_PICK') {
      // Unlocked phase reached, yet target is neither owned by self nor on bench -> taken by someone else.
      if (!onBench && snap.myHeroId !== targetId) {
        this.finishSnipeTask('taken', `${this.heroName(targetId)} 已被队友抢先换走`)
        return
      }
    }

    if (task.targetKind === 'ally') {
      const heldByAlly = (snap.teammateHeroIds ?? []).includes(targetId)
      if (!heldByAlly && !onBench && snap.myHeroId !== targetId) {
        this.finishSnipeTask('taken', `${this.heroName(targetId)} 已不在可选范围内`)
        return
      }
    }

    if (this.snipeWaitingUnlocked && !onBench && snap.myHeroId !== targetId) {
      this.finishSnipeTask('taken', `${this.heroName(targetId)} 已被抢走`)
    }
  }

  private scheduleSingleSnipeExecution(targetId: string): void {
    if (this.snipeExecuteTimer && this.snipeExecuteTargetId === targetId) return
    const prefs = this.deps.getPrefs()
    if (!assertExperimentalWriteAllowed(prefs, 'bench-auto-snipe').allowed || !prefs) {
      this.finishSnipeTask('cancelled', '自动抢替补席已关闭')
      return
    }
    const delayMs = Math.max(400, Math.min(2000, prefs.benchAutoSnipeDelayMs))
    this.snipeExecuteTargetId = targetId
    this.snipeExecuteTimer = setTimeout(() => {
      this.snipeExecuteTimer = null
      this.snipeExecuteTargetId = null
      void this.executeSingleSnipe(targetId)
    }, delayMs)
    this.snipeExecuteTimer.unref()
  }

  private async executeSingleSnipe(targetId: string): Promise<void> {
    if (
      this.flowState.snipeTask.status !== 'watching' ||
      this.flowState.snipeTask.targetHeroId !== targetId
    ) {
      return
    }
    const snap = this.deps.getChampSelectSnapshot()
    if (!snap?.inChampSelect || snap.modeSupport?.status !== 'supported' || !snap.myHeroId) {
      this.finishSnipeTask('cancelled', '选人状态已变化，自动抢已停止')
      return
    }
    if (snap.myHeroId === targetId) {
      this.finishSnipeTask('done', `已抢到 ${this.heroName(targetId)}`)
      return
    }
    if (
      !snap.benchHeroIds.includes(targetId) ||
      (snap.waitingBenchHeroIds ?? []).includes(targetId)
    ) {
      this.finishSnipeTask('taken', `${this.heroName(targetId)} 已被抢走`)
      return
    }
    if (this.benchSwapInFlight) {
      this.finishSnipeTask('cancelled', '已有进行中的换人请求，本次自动抢已取消')
      return
    }

    this.benchSwapInFlight = true
    try {
      const res = await lcuExperimentalWrite({
        creds: this.activeCreds(),
        prefs: this.deps.getPrefs(),
        feature: 'bench-auto-snipe',
        path: `/lol-champ-select/v1/session/bench/swap/${targetId}`,
        method: 'POST',
        transport: this.deps.transport
      })
      logDiag('EXP-SNIPE', `execute target=${targetId} ok=${res.ok} status=${res.statusCode}`)
      if (res.ok) {
        this.finishSnipeTask('done', `已自动抢到 ${this.heroName(targetId)}`)
        void this.deps.refreshChampSelect?.().catch(() => {})
      } else {
        this.finishSnipeTask('failed', res.errorMessage ?? `未能抢到 ${this.heroName(targetId)}`)
      }
    } finally {
      this.benchSwapInFlight = false
    }
  }
}
