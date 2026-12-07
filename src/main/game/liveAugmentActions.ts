import type { GameLiveState } from '@shared/types'
import { modeRestriction } from '@shared/gameMode'
import { augmentMilestone, getAugmentSelection } from '@shared/augmentSelection'
import { broadcastGameState, runtime, syncService } from '../state/runtimeStore'
import { applyTrackedPick, createPickTracker } from './augmentPickTracker'
import { dismissAugmentOffer } from './augmentSelection'
import { recordPickPerceptionStat, recordPickPerceptionTransition } from './pickPerceptionStats'

function assertLive(): GameLiveState {
  const state = runtime.gameState
  if (state.connectionMode !== 'live-in-game' || modeRestriction(state)) throw new Error('仅可在本局海克斯实战维护已选记录')
  return state
}
function validateId(id: string): void {
  if (typeof id !== 'string' || !Object.hasOwn(syncService.getBundle().augments, id)) throw new Error('海克斯不存在')
}
function publish(state: GameLiveState): GameLiveState {
  recordPickPerceptionTransition(runtime.gameState, state)
  runtime.gameState = state
  broadcastGameState()
  return state
}
export function addManualPickedAugment(id: string): GameLiveState {
  const state = assertLive()
  validateId(id)
  if (state.pickedAugmentIds.includes(id) || state.pickedAugmentIds.length >= 6) throw new Error('记录重复或已满，请先校正')
  return publish(applyTrackedPick(state, { augmentId: id, milestone: augmentMilestone(state.currentLevel),
    source: 'user-confirmed', confidence: 1, evidence: '玩家手动补录', pickedAt: Date.now() }))
}
export function confirmLiveAugmentPick(id: string, offerId?: string): GameLiveState {
  const state = assertLive()
  validateId(id)
  const pending = state.pendingAugmentConfirmation
  const selection = getAugmentSelection(state)
  const currentOffer = pending?.offerId ?? selection.offerId
  const ids = pending?.candidateIds ?? selection.candidateIds
  if (!offerId || offerId !== currentOffer || !ids.includes(id)) throw new Error('候选已刷新，请确认当前选项')
  if (state.pickedAugmentIds.includes(id) || state.pickedAugmentIds.length >= 6) throw new Error('记录重复或已满')
  runtime.pickTracker = createPickTracker()
  const next = applyTrackedPick(dismissAugmentOffer(state), { augmentId: id,
    milestone: pending?.milestone ?? selection.milestone, source: 'user-confirmed', confidence: 1,
    evidence: '玩家点选确认', pickedAt: Date.now() })
  return publish({ ...next, augmentSelection: { ...selection, phase: 'confirmed', candidateIds: [] } })
}
export function removeLiveAugmentPick(id: string): GameLiveState {
  const state = assertLive()
  if (state.pickedAugmentIds.includes(id)) recordPickPerceptionStat('manualRemoved')
  if (runtime.pickTracker.lastAutoInferredPick?.augmentId === id) {
    runtime.pickTracker = { ...runtime.pickTracker, lastAutoInferredPick: undefined }
  }
  return publish({ ...state, pickedAugmentIds: state.pickedAugmentIds.filter(aid => aid !== id),
    suppressedInferredAugmentIds: [...(state.suppressedInferredAugmentIds ?? []), id],
    pickedAugments: state.pickedAugments?.filter(row => row.augmentId !== id) })
}
export function replaceLiveAugmentPick(oldId: string, newId: string): GameLiveState {
  const state = assertLive()
  validateId(newId)
  if (!state.pickedAugmentIds.includes(oldId) || state.pickedAugmentIds.includes(newId)) throw new Error('记录不存在或重复')
  recordPickPerceptionStat('manualRemoved')
  const old = state.pickedAugments?.find(row => row.augmentId === oldId)
  return publish({ ...state, suppressedInferredAugmentIds: [...(state.suppressedInferredAugmentIds ?? []), oldId],
    pickedAugmentIds: state.pickedAugmentIds.map(id => id === oldId ? newId : id),
    pickedAugments: [...(state.pickedAugments ?? []).filter(row => row.augmentId !== oldId),
      { augmentId: newId, milestone: old?.milestone ?? augmentMilestone(state.currentLevel),
        source: 'user-confirmed', confidence: 1, evidence: '玩家纠正记录', pickedAt: Date.now() }] })
}
export function skipLiveAugmentConfirmation(offerId: string): GameLiveState {
  const state = assertLive()
  if (state.pendingAugmentConfirmation?.offerId !== offerId) throw new Error('候选已刷新')
  runtime.pickTracker = createPickTracker()
  return publish({ ...state, pendingAugmentConfirmation: undefined })
}
