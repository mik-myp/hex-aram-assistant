import type { GameLiveState } from '@shared/types'
import { modeRestriction } from '@shared/gameMode'
import { getAugmentSelection } from '@shared/augmentSelection'
import { broadcastGameState, runtime, syncService } from '../state/runtimeStore'
import { recordUsageAugmentPickRank, recordUsageHud } from '../telemetry/usageTelemetry'
import { evaluateSituationalAugments } from '../ai/augmentScoring'
import { analyzeMatchContext } from '../ai/matchContext'
import { applyTrackedPick, createPickTracker } from './augmentPickTracker'
import { dismissAugmentOffer } from './augmentSelection'
import { recordPickPerceptionStat, recordPickPerceptionTransition } from './pickPerceptionStats'

function assertLive(): GameLiveState {
  const state = runtime.gameState
  if (state.connectionMode !== 'live-in-game' || modeRestriction(state))
    throw new Error('仅可在本局海克斯实战维护已选记录')
  return state
}
function validateId(id: string): void {
  if (typeof id !== 'string' || !Object.hasOwn(syncService.getBundle().augments, id))
    throw new Error('海克斯不存在')
}
function publish(state: GameLiveState): GameLiveState {
  recordPickPerceptionTransition(runtime.gameState, state)
  runtime.gameState = state
  broadcastGameState()
  return state
}
export function recordLiveAugmentPickRank(
  state: GameLiveState,
  pickedId: string,
  candidateIds: readonly string[]
): void {
  if (!state.myHeroId || candidateIds.length < 2) return
  try {
    const bundle = syncService.getBundle()
    const ctx = analyzeMatchContext(bundle, state, state.myHeroId)
    const ranked = evaluateSituationalAugments(
      bundle,
      state,
      state.myHeroId,
      ctx.threatRadar,
      [...candidateIds],
      null,
      ctx
    )
    const orderedIds = [...ranked]
      .sort(
        (a, b) =>
          Number(b.isRecommendedPick) - Number(a.isRecommendedPick) ||
          b.rankingScore - a.rankingScore
      )
      .map((row) => row.augmentId)
    recordUsageAugmentPickRank(pickedId, orderedIds)
  } catch {}
}

let removalSequence = 0

export function confirmLiveAugmentPick(id: string, offerId?: string): GameLiveState {
  const state = assertLive()
  validateId(id)
  const pending = state.pendingAugmentConfirmation
  const selection = getAugmentSelection(state)
  const currentOffer = pending?.offerId ?? selection.offerId
  const ids = pending?.candidateIds ?? selection.candidateIds
  if (!offerId || offerId !== currentOffer || !ids.includes(id))
    throw new Error('候选已刷新，请确认当前选项')
  if (state.pickedAugmentIds.includes(id) || state.pickedAugmentIds.length >= 6)
    throw new Error('记录重复或已满')
  recordUsageHud('augmentConfirmCount')
  recordLiveAugmentPickRank(state, id, ids)
  runtime.pickTracker = createPickTracker()
  const next = applyTrackedPick(dismissAugmentOffer(state), {
    augmentId: id,
    milestone: pending?.milestone ?? selection.milestone,
    roundId: pending?.roundId ?? currentOffer,
    offerId: currentOffer,
    candidateIds: [...ids],
    source: 'user-confirmed',
    confidence: 1,
    evidence: '玩家点选确认',
    pickedAt: Date.now()
  })
  return publish({
    ...next,
    removedAugment:
      next.removedAugment && next.removedAugment.id !== id && next.pickedAugmentIds.length < 6
        ? next.removedAugment
        : undefined,
    augmentSelection: { ...selection, phase: 'confirmed', candidateIds: [] }
  })
}
export function removeLiveAugmentPick(id: string): GameLiveState {
  const state = assertLive()
  const index = state.pickedAugmentIds.indexOf(id)
  const recordIndex = state.pickedAugments?.findIndex((row) => row.augmentId === id) ?? -1
  const record = recordIndex >= 0 ? state.pickedAugments?.[recordIndex] : undefined
  if (index >= 0) {
    recordPickPerceptionStat('manualRemoved')
    recordUsageHud('augmentRemoveCount')
  }
  if (runtime.pickTracker.lastAutoInferredPick?.augmentId === id) {
    runtime.pickTracker = { ...runtime.pickTracker, lastAutoInferredPick: undefined }
  }
  const suppressed = new Set(state.suppressedInferredAugmentIds ?? [])
  suppressed.add(id)
  return publish({
    ...state,
    removedAugment:
      index >= 0
        ? {
            id,
            index,
            record,
            recordIndex,
            boardSlot: record?.boardSlot,
            token: String(++removalSequence)
          }
        : state.removedAugment,
    pickedAugmentIds: state.pickedAugmentIds.filter((aid) => aid !== id),
    suppressedInferredAugmentIds: [...suppressed],
    pickedAugments: state.pickedAugments?.filter((row) => row.augmentId !== id)
  })
}
export function undoRemovedLiveAugment(token: string): GameLiveState {
  const state = assertLive()
  const removed = state.removedAugment
  if (
    !removed ||
    removed.token !== token ||
    state.pickedAugmentIds.includes(removed.id) ||
    state.pickedAugmentIds.length >= 6
  ) {
    throw new Error('已选记录已更新，无法撤销')
  }
  validateId(removed.id)
  const pickedAugmentIds = [...state.pickedAugmentIds]
  const pickedAugments = [...(state.pickedAugments ?? [])]
  const idInsertAt = Math.max(0, Math.min(removed.index, pickedAugmentIds.length))
  pickedAugmentIds.splice(idInsertAt, 0, removed.id)
  if (removed.record) {
    const recInsertAt = Math.max(0, Math.min(removed.recordIndex, pickedAugments.length))
    pickedAugments.splice(recInsertAt, 0, removed.record)
  }
  return publish({
    ...state,
    pickedAugmentIds,
    pickedAugments,
    removedAugment: undefined,
    suppressedInferredAugmentIds: state.suppressedInferredAugmentIds?.filter(
      (id) => id !== removed.id
    )
  })
}
const TRANSMUTATION_AUGMENT_NAME_RE = /^质变[：:]/

export function calibrateTransmutedAugment(fromId: string, toId: string): GameLiveState {
  const state = assertLive()
  validateId(toId)
  const bundle = syncService.getBundle()
  const fromMeta = bundle.augments[fromId]
  if (!fromMeta || !TRANSMUTATION_AUGMENT_NAME_RE.test(fromMeta.name)) {
    throw new Error('仅支持对随机质变海克斯进行结果校准')
  }
  const index = state.pickedAugmentIds.indexOf(fromId)
  if (index < 0) throw new Error('原海克斯记录不存在')
  if (fromId === toId || state.pickedAugmentIds.includes(toId)) {
    throw new Error('目标海克斯已在已选列表中')
  }
  const pickedAugmentIds = [...state.pickedAugmentIds]
  pickedAugmentIds[index] = toId
  const existingRecord = state.pickedAugments?.find((row) => row.augmentId === fromId)
  const nextRecord = {
    augmentId: toId,
    milestone: existingRecord?.milestone ?? state.currentLevel,
    roundId: existingRecord?.roundId ?? `transmute-${Date.now()}`,
    offerId: existingRecord?.offerId ?? `transmute-${Date.now()}`,
    candidateIds: [toId],
    source: 'user-confirmed' as const,
    confidence: 1,
    evidence: '质变结果手动校准',
    pickedAt: Date.now()
  }
  const pickedAugments = state.pickedAugments
    ? state.pickedAugments.some((row) => row.augmentId === fromId)
      ? state.pickedAugments.map((row) => (row.augmentId === fromId ? nextRecord : row))
      : [...state.pickedAugments, nextRecord]
    : [nextRecord]
  return publish({
    ...state,
    pickedAugmentIds,
    pickedAugments,
    removedAugment: undefined,
    suppressedInferredAugmentIds: state.suppressedInferredAugmentIds?.filter((id) => id !== toId)
  })
}

export function skipLiveAugmentConfirmation(offerId: string): GameLiveState {
  const state = assertLive()
  if (state.pendingAugmentConfirmation?.offerId !== offerId) throw new Error('候选已刷新')
  recordUsageHud('augmentSkipCount')
  runtime.pickTracker = {
    ...runtime.pickTracker,
    offerId: '',
    candidateIds: [],
    click: undefined,
    dismissedAt: 0
  }
  return publish({ ...state, pendingAugmentConfirmation: undefined })
}
