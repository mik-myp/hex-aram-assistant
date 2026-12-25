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
    recordUsageAugmentPickRank(
      pickedId,
      ranked.map((row) => row.augmentId)
    )
  } catch {}
}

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
    source: 'user-confirmed',
    confidence: 1,
    evidence: '玩家点选确认',
    pickedAt: Date.now()
  })
  return publish({
    ...next,
    augmentSelection: { ...selection, phase: 'confirmed', candidateIds: [] }
  })
}
export function removeLiveAugmentPick(id: string): GameLiveState {
  const state = assertLive()
  if (state.pickedAugmentIds.includes(id)) {
    recordPickPerceptionStat('manualRemoved')
    recordUsageHud('augmentRemoveCount')
  }
  if (runtime.pickTracker.lastAutoInferredPick?.augmentId === id) {
    runtime.pickTracker = { ...runtime.pickTracker, lastAutoInferredPick: undefined }
  }
  return publish({
    ...state,
    pickedAugmentIds: state.pickedAugmentIds.filter((aid) => aid !== id),
    suppressedInferredAugmentIds: [...(state.suppressedInferredAugmentIds ?? []), id],
    pickedAugments: state.pickedAugments?.filter((row) => row.augmentId !== id)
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
