import * as pathApi from 'node:path'
import type { GameLiveState, PickedAugmentRecord, SeedBundle } from '@shared/types'
import type { SerializedIconFingerprintMap } from '@shared/iconMatcher'
import {
  applyTrackedPick,
  closeTrackedOffer,
  createPickTracker,
  inferredPick,
  markFirstMissingFrame,
  observeLiveRangeStability,
  recordCardClick,
  refreshPreDismissBaseline,
  trackOffer
} from './augmentPickTracker'
import { dismissAugmentOffer, observeAugmentOffer } from './augmentSelection'
import {
  createMidGameRecoveryState,
  observeMidGameProgress,
  recordOfferMiss,
  shouldRetainOfferAfterMiss
} from './midGameRecovery'
import {
  confirmationVisibilityReducer,
  createConfirmationVisibility
} from '@shared/confirmationVisibility'
import {
  probeReplayImage,
  synthesizeReplayCardBand,
  decodeReplayPng,
  type ReplayImageResult
} from './replayImageProbe'

export type PerceptionReplayEvent =
  | { type: 'offer'; atMs: number; candidateIds: string[] }
  | {
      type: 'refresh'
      atMs: number
      candidateIds: string[]
      slotIndex: number
      oldAugmentId: string
    }
  | {
      type: 'state'
      atMs: number
      patch?: Partial<
        Pick<
          GameLiveState,
          'currentLevel' | 'currentGold' | 'isDead' | 'currentItemIds' | 'liveStats'
        >
      >
      applyRecord?: PickedAugmentRecord
      expectPickedAugmentIds?: string[]
      expectPendingConfirmation?: boolean
    }
  | { type: 'click'; atMs: number; augmentId: string }
  | { type: 'pre-dismiss'; atMs: number }
  | { type: 'missing'; atMs: number }
  | { type: 'miss'; atMs: number; expectRetained?: boolean }
  | {
      type: 'new_match'
      atMs: number
      expectPickedAugmentIds?: string[]
      expectPendingConfirmation?: boolean
    }
  | {
      type: 'visibility'
      atMs: number
      action: 'sync' | 'timeout' | 'hover'
      offerId?: string | null
      isDead?: boolean
      hovering?: boolean
      expectVisible?: boolean
    }
  | {
      type: 'image'
      atMs: number
      fixture?: string
      regions?: { x: number; y: number; width: number; height: number }[]
      syntheticAugmentIds?: string[]
      flat?: boolean
      expectedMatchedIds: string[]
      expectedLowContrast?: boolean
    }

export interface PerceptionReplayCase {
  schemaVersion: 1
  id: string
  events: PerceptionReplayEvent[]
  expected: {
    pickedAugmentIds: string[]
    recordedAugmentIds?: string[]
    pendingConfirmation: boolean
    exactDeltaId?: string
    longCycleId?: string
  }
}

export interface PerceptionReplayMetrics {
  trackingCorrect: number
  trackingTotal: number
  falseRecords: number
  totalRecords: number
  exactDeltaCorrect: number
  exactDeltaTotal: number
  longCycleCorrect: number
  longCycleTotal: number
  confirmationCorrect: number
  confirmationTotal: number
  imageCorrect: number
  imageTotal: number
}

export interface PerceptionReplayCaseResult {
  id: string
  passed: boolean
  failures: string[]
  metrics: PerceptionReplayMetrics
  pickedAugmentIds: string[]
  pendingConfirmation: boolean
  imageResults: ReplayImageResult[]
}

export interface PerceptionReplaySuiteSummary {
  cases: number
  passed: number
  failed: number
  recognitionTrackingAccuracy: number
  falseRecordRate: number
  preciseSixSecondDeltaAccuracy: number
  longCycleBackgroundAutoSettleRate: number
  confirmationTransitionAccuracy: number
  imageFixturePassRate: number
  totals: PerceptionReplayMetrics
}

export interface ReplayDependencies {
  bundle: SeedBundle
  fixtureBaseDir: string
  fingerprints: SerializedIconFingerprintMap
  readFixture: (relativePath: string) => Buffer
  pathApi?: typeof pathApi
}

export function isSafeFixturePath(
  baseDir: string,
  relPath: string,
  path: typeof pathApi = pathApi
): boolean {
  if (
    !relPath ||
    path.isAbsolute(relPath) ||
    pathApi.posix.isAbsolute(relPath.replace(/\\/g, '/')) ||
    pathApi.win32.isAbsolute(relPath)
  )
    return false
  const base = path.resolve(baseDir)
  const target = path.resolve(base, relPath.replace(/\\/g, '/'))
  const relative = path.relative(base, target).replace(/\\/g, '/')
  return (
    relative !== '' &&
    relative !== '..' &&
    !relative.startsWith('../') &&
    !path.isAbsolute(relative)
  )
}

const PII_KEY = /puuid|summoner.?name|riot.?id|account.?id|remoting-auth-token/i
const PII_TEXT = /puuid|summoner.?name|riot.?id|account.?id|--remoting-auth-token|data:image\//i
const HOME_PATH = /[A-Z]:[\\/]Users[\\/][^\\/\s"']+|\/(?:Users|home)\/[^/\s"']+|\/root(?:\/|$)/i

export function assertSanitizedReplayCase(
  replayCase: PerceptionReplayCase,
  baseDir: string,
  path: typeof pathApi = pathApi
): void {
  if (replayCase.schemaVersion !== 1 || !/^[a-z0-9][a-z0-9-]*$/.test(replayCase.id)) {
    throw new Error('Invalid replay case schema or id')
  }
  const scan = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(scan)
      return
    }
    if (typeof value === 'string') {
      if (PII_TEXT.test(value) || HOME_PATH.test(value))
        throw new Error('Replay case contains unsanitized personal data')
      return
    }
    if (!value || typeof value !== 'object') return
    for (const [key, nested] of Object.entries(value)) {
      if (PII_KEY.test(key)) throw new Error('Replay case contains a prohibited personal-data key')
      scan(nested)
    }
  }
  scan(replayCase)
  if (
    !Array.isArray(replayCase.events) ||
    !replayCase.events.length ||
    !replayCase.expected ||
    !Array.isArray(replayCase.expected.pickedAugmentIds) ||
    typeof replayCase.expected.pendingConfirmation !== 'boolean'
  ) {
    throw new Error('Invalid replay events or expectations')
  }
  const eventTypes = new Set([
    'offer',
    'refresh',
    'state',
    'click',
    'pre-dismiss',
    'missing',
    'miss',
    'new_match',
    'visibility',
    'image'
  ])
  const idsValid = (ids: unknown): boolean =>
    Array.isArray(ids) && ids.every((id) => typeof id === 'string' && /^\d+$/.test(id))
  if (
    !idsValid(replayCase.expected.pickedAugmentIds) ||
    (replayCase.expected.recordedAugmentIds && !idsValid(replayCase.expected.recordedAugmentIds))
  )
    throw new Error('Invalid expected augment IDs')
  for (const event of replayCase.events) {
    if (!event || !eventTypes.has(event.type) || !Number.isFinite(event.atMs) || event.atMs < 0)
      throw new Error('Invalid replay event')
    if (
      (event.type === 'offer' || event.type === 'refresh') &&
      (!idsValid(event.candidateIds) ||
        event.candidateIds.length < 2 ||
        event.candidateIds.length > 4 ||
        new Set(event.candidateIds).size !== event.candidateIds.length)
    ) {
      throw new Error('Invalid offer candidates')
    }
    if (
      event.type === 'refresh' &&
      (!Number.isInteger(event.slotIndex) ||
        event.slotIndex < 0 ||
        event.slotIndex >= event.candidateIds.length ||
        !/^\d+$/.test(event.oldAugmentId))
    )
      throw new Error('Invalid refresh slot')
    if (event.type === 'click' && !/^\d+$/.test(event.augmentId))
      throw new Error('Invalid clicked augment ID')
    if (event.type === 'state' && event.patch) {
      const allowed = new Set([
        'currentLevel',
        'currentGold',
        'isDead',
        'currentItemIds',
        'liveStats'
      ])
      if (Object.keys(event.patch).some((key) => !allowed.has(key)))
        throw new Error('Replay state patch must contain observed signals only')
    }
    if (event.type === 'visibility' && !['sync', 'timeout', 'hover'].includes(event.action))
      throw new Error('Invalid visibility action')
    if (
      event.type === 'image' &&
      (!idsValid(event.expectedMatchedIds) ||
        Boolean(event.fixture) === Boolean(event.syntheticAugmentIds?.length))
    )
      throw new Error('Invalid image probe')
    if (
      event.type === 'image' &&
      event.fixture &&
      !isSafeFixturePath(baseDir, event.fixture, path)
    ) {
      throw new Error('Replay fixture path escapes its fixture directory')
    }
  }
}

function initialState(): GameLiveState {
  return {
    connectionMode: 'live-in-game',
    modeSupport: {
      status: 'supported',
      queueId: 2400,
      gameId: 'replay',
      ruleset: 'unverified',
      reason: 'Offline replay fixture'
    },
    myHeroId: '22',
    allyHeroIds: [],
    benchHeroIds: [],
    enemyHeroIds: [],
    enemyPlayers: [],
    currentLevel: 3,
    currentGold: 1400,
    isDead: false,
    isAugmentMilestone: false,
    liveStats: {
      observedAt: 0,
      stats: {},
      summonerSpells: [],
      lastCombatEventAt: null,
      gameTime: 0
    },
    currentItemIds: [],
    pickedAugmentIds: [],
    candidateAugmentIds: [],
    cardSlots: [],
    lastUpdatedAt: 0
  }
}

function makeSlots(candidateIds: readonly string[]): GameLiveState['cardSlots'] {
  return candidateIds.map((augmentId, slotIndex) => ({
    augmentId,
    slotIndex: slotIndex as 0 | 1 | 2 | 3,
    totalSlots: candidateIds.length as 2 | 3 | 4,
    xRatio: 0.2 + slotIndex * 0.3,
    yRatio: 0.4
  }))
}

function visibilityValue(state: ReturnType<typeof createConfirmationVisibility>): boolean {
  return Boolean(state.offerId && !state.snoozed)
}

export function runPerceptionReplayCase(
  replayCase: PerceptionReplayCase,
  dependencies: ReplayDependencies
): PerceptionReplayCaseResult {
  assertSanitizedReplayCase(
    replayCase,
    dependencies.fixtureBaseDir,
    dependencies.pathApi ?? pathApi
  )
  const failures: string[] = []
  const metrics: PerceptionReplayMetrics = {
    trackingCorrect: 0,
    trackingTotal: 0,
    falseRecords: 0,
    totalRecords: 0,
    exactDeltaCorrect: 0,
    exactDeltaTotal: Number(Boolean(replayCase.expected.exactDeltaId)),
    longCycleCorrect: 0,
    longCycleTotal: Number(Boolean(replayCase.expected.longCycleId)),
    confirmationCorrect: 0,
    confirmationTotal: 0,
    imageCorrect: 0,
    imageTotal: 0
  }
  let state = initialState()
  let tracker = createPickTracker()
  let recovery = createMidGameRecoveryState(0, state.currentLevel, state.currentItemIds)
  let visibility = createConfirmationVisibility(null, false, 0)
  let lastAt = 0
  let sequence = 0
  const imageResults: ReplayImageResult[] = []
  const checkTracking = (
    expected: readonly string[],
    actual: readonly string[],
    label: string
  ): void => {
    metrics.trackingTotal++
    const correct = expected.join(',') === actual.join(',')
    if (correct) metrics.trackingCorrect++
    else failures.push(label + ': recognized candidates diverged')
  }
  const syncVisibility = (now: number): void => {
    visibility = confirmationVisibilityReducer(visibility, {
      type: 'sync',
      offerId: state.pendingAugmentConfirmation?.offerId ?? null,
      isDead: state.isDead,
      now
    })
  }
  const accountRecord = (record: PickedAugmentRecord, atMs: number): void => {
    metrics.totalRecords++
    if (
      !(replayCase.expected.recordedAugmentIds ?? replayCase.expected.pickedAugmentIds).includes(
        record.augmentId
      )
    )
      metrics.falseRecords++
    const age = atMs - tracker.dismissedAt
    if (
      record.source === 'api-verified' &&
      record.evidence === 'Live Client 面板属性差分唯一吻合' &&
      age >= 0 &&
      age <= 6000 &&
      replayCase.expected.exactDeltaId === record.augmentId
    ) {
      metrics.exactDeltaCorrect = 1
    }
    if (
      record.source === 'api-verified' &&
      age >= 6000 &&
      replayCase.expected.longCycleId === record.augmentId
    ) {
      metrics.longCycleCorrect = 1
    }
  }
  const checkpoint = (
    event: { expectPickedAugmentIds?: string[]; expectPendingConfirmation?: boolean },
    atMs: number
  ): void => {
    if (event.expectPickedAugmentIds)
      checkTracking(event.expectPickedAugmentIds, state.pickedAugmentIds, 'records@' + atMs)
    if (event.expectPendingConfirmation !== undefined) {
      metrics.confirmationTotal++
      if (Boolean(state.pendingAugmentConfirmation) === event.expectPendingConfirmation)
        metrics.confirmationCorrect++
      else failures.push('pending@' + atMs + ': confirmation state mismatch')
    }
  }

  for (const event of replayCase.events) {
    if (!Number.isFinite(event.atMs) || event.atMs < lastAt)
      throw new Error('Replay event times must be finite and monotonic')
    if (visibility.deadline !== null && visibility.deadline <= event.atMs) {
      visibility = confirmationVisibilityReducer(visibility, {
        type: 'timeout',
        now: visibility.deadline
      })
    }
    lastAt = event.atMs
    sequence++
    if (event.type === 'offer' || event.type === 'refresh') {
      if (event.type === 'refresh') {
        tracker = {
          ...tracker,
          lastRerollClickAt: event.atMs,
          rerolledSlots: {
            ...tracker.rerolledSlots,
            [event.slotIndex]: { oldAugmentId: event.oldAugmentId, at: event.atMs }
          }
        }
      }
      state = observeAugmentOffer(state, event.candidateIds, makeSlots(event.candidateIds), {
        now: event.atMs,
        sequence
      })
      tracker = trackOffer(tracker, state, event.atMs)
      recovery = observeMidGameProgress(recovery, {
        now: event.atMs,
        level: state.currentLevel,
        currentItemIds: state.currentItemIds,
        hadCompleteOffer: event.candidateIds.length >= 2
      })
      checkTracking(event.candidateIds, tracker.candidateIds, event.type + '@' + event.atMs)
      continue
    }
    if (event.type === 'state') {
      if (event.patch) state = { ...state, ...event.patch, lastUpdatedAt: event.atMs }
      if (event.applyRecord) {
        const next = applyTrackedPick(state, event.applyRecord)
        if (next !== state) accountRecord(event.applyRecord, event.atMs)
        state = next
      }
      tracker = observeLiveRangeStability(tracker, state, event.atMs)
      const inferred = inferredPick(dependencies.bundle, state, tracker, event.atMs)
      if (inferred && inferred.confidence >= 0.82) {
        const next = applyTrackedPick(state, inferred)
        if (next !== state) accountRecord(inferred, event.atMs)
        state = next
      }
      syncVisibility(event.atMs)
      checkpoint(event, event.atMs)
      continue
    }
    if (event.type === 'click') {
      tracker = recordCardClick(tracker, event.augmentId, event.atMs)
      continue
    }
    if (event.type === 'pre-dismiss') {
      tracker = refreshPreDismissBaseline(tracker, state)
      continue
    }
    if (event.type === 'missing') {
      tracker = markFirstMissingFrame(tracker, event.atMs)
      continue
    }
    if (event.type === 'miss') {
      recovery = recordOfferMiss(recovery)
      const retained = shouldRetainOfferAfterMiss(recovery, event.atMs, tracker.click?.at ?? 0)
      if (event.expectRetained !== undefined) {
        metrics.confirmationTotal++
        if (retained === event.expectRetained) metrics.confirmationCorrect++
        else failures.push('miss@' + event.atMs + ': retention state mismatch')
      }
      if (!retained && tracker.candidateIds.length) {
        tracker = { ...tracker, dismissedAt: event.atMs }
        const before = state.pickedAugmentIds.length
        state = closeTrackedOffer(dependencies.bundle, state, tracker, event.atMs)
        const added = state.pickedAugments?.at(-1)
        if (added && state.pickedAugmentIds.length > before) accountRecord(added, event.atMs)
        state = dismissAugmentOffer(state)
        syncVisibility(event.atMs)
      }
      continue
    }
    if (event.type === 'new_match') {
      state = initialState()
      state.lastUpdatedAt = event.atMs
      tracker = createPickTracker()
      recovery = createMidGameRecoveryState(event.atMs, state.currentLevel, state.currentItemIds)
      visibility = createConfirmationVisibility(null, false, event.atMs)
      checkpoint(event, event.atMs)
      continue
    }
    if (event.type === 'visibility') {
      if (event.action === 'sync')
        visibility = confirmationVisibilityReducer(visibility, {
          type: 'sync',
          offerId:
            event.offerId === undefined
              ? (state.pendingAugmentConfirmation?.offerId ?? null)
              : event.offerId,
          isDead: event.isDead ?? state.isDead,
          now: event.atMs
        })
      else if (event.action === 'hover')
        visibility = confirmationVisibilityReducer(visibility, {
          type: 'hover',
          hovering: event.hovering ?? false,
          now: event.atMs
        })
      else
        visibility = confirmationVisibilityReducer(visibility, { type: 'timeout', now: event.atMs })
      if (event.expectVisible !== undefined) {
        metrics.confirmationTotal++
        if (visibilityValue(visibility) === event.expectVisible) metrics.confirmationCorrect++
        else failures.push('visibility@' + event.atMs + ': confirmation visibility mismatch')
      }
      continue
    }
    if (event.type === 'image') {
      let image: ReturnType<typeof decodeReplayPng>
      let regions = event.regions ?? []
      let synthetic = false
      if (event.fixture) image = decodeReplayPng(dependencies.readFixture(event.fixture))
      else if (event.syntheticAugmentIds?.length) {
        const generated = synthesizeReplayCardBand(
          dependencies.fingerprints,
          event.syntheticAugmentIds,
          event.flat
        )
        image = generated.image
        regions = generated.regions
        synthetic = true
      } else throw new Error('Image event needs a PNG fixture or synthetic augment ids')
      const result = probeReplayImage(image, dependencies.fingerprints, regions, synthetic)
      imageResults.push(result)
      metrics.imageTotal++
      const expectedMatches = event.expectedMatchedIds.join(',') === result.matchedIds.join(',')
      const expectedContrast =
        event.expectedLowContrast === undefined || event.expectedLowContrast === result.lowContrast
      if (expectedMatches && expectedContrast) metrics.imageCorrect++
      else failures.push('image@' + event.atMs + ': fixture gate mismatch')
    }
  }

  const pickedAugmentIds = [...state.pickedAugmentIds]
  const pendingConfirmation = Boolean(state.pendingAugmentConfirmation)
  if (pickedAugmentIds.join(',') !== replayCase.expected.pickedAugmentIds.join(','))
    failures.push('final picked augment records mismatch')
  if (pendingConfirmation !== replayCase.expected.pendingConfirmation)
    failures.push('final confirmation state mismatch')
  checkTracking(replayCase.expected.pickedAugmentIds, pickedAugmentIds, 'final records')
  if (metrics.falseRecords) failures.push('unexpected augment records were created')
  if (replayCase.expected.exactDeltaId && !metrics.exactDeltaCorrect)
    failures.push('six-second unique stat delta was not recorded')
  if (replayCase.expected.longCycleId && !metrics.longCycleCorrect)
    failures.push('long-cycle background pick was not settled')
  return {
    id: replayCase.id,
    passed: failures.length === 0,
    failures,
    metrics,
    pickedAugmentIds,
    pendingConfirmation,
    imageResults
  }
}

export function summarizeReplaySuite(
  results: readonly PerceptionReplayCaseResult[]
): PerceptionReplaySuiteSummary {
  const totals: PerceptionReplayMetrics = {
    trackingCorrect: 0,
    trackingTotal: 0,
    falseRecords: 0,
    totalRecords: 0,
    exactDeltaCorrect: 0,
    exactDeltaTotal: 0,
    longCycleCorrect: 0,
    longCycleTotal: 0,
    confirmationCorrect: 0,
    confirmationTotal: 0,
    imageCorrect: 0,
    imageTotal: 0
  }
  for (const result of results)
    for (const [key, value] of Object.entries(result.metrics) as [
      keyof PerceptionReplayMetrics,
      number
    ][]) {
      totals[key] += value
    }
  const rate = (correct: number, total: number): number =>
    total === 0 ? 1 : Number((correct / total).toFixed(4))
  return {
    cases: results.length,
    passed: results.filter((result) => result.passed).length,
    failed: results.filter((result) => !result.passed).length,
    recognitionTrackingAccuracy: rate(totals.trackingCorrect, totals.trackingTotal),
    falseRecordRate:
      totals.totalRecords === 0
        ? 0
        : Number((totals.falseRecords / totals.totalRecords).toFixed(4)),
    preciseSixSecondDeltaAccuracy: rate(totals.exactDeltaCorrect, totals.exactDeltaTotal),
    longCycleBackgroundAutoSettleRate: rate(totals.longCycleCorrect, totals.longCycleTotal),
    confirmationTransitionAccuracy: rate(totals.confirmationCorrect, totals.confirmationTotal),
    imageFixturePassRate: rate(totals.imageCorrect, totals.imageTotal),
    totals
  }
}
