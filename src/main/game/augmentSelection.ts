import { augmentMilestone, getAugmentSelection } from '@shared/augmentSelection'
import type {
  AugmentSelectionState,
  CardSlotAnchor,
  GameLiveState,
  SeedBundle
} from '@shared/types'

let offerSequence = 0
export function unobservedSelection(
  level: number,
  now?: number,
  sequence?: number
): AugmentSelectionState {
  return {
    phase: 'unobserved',
    milestone: augmentMilestone(level),
    offerId: `offer-${now ?? Date.now()}-${sequence ?? ++offerSequence}`,
    candidateIds: []
  }
}

export function observeAugmentOffer(
  state: GameLiveState,
  candidateIds: string[],
  cardSlots: CardSlotAnchor[],
  timing?: { now: number; sequence: number }
): GameLiveState {
  const previous = getAugmentSelection(state)
  const sameOffer =
    previous.phase !== 'confirmed' && previous.candidateIds.join(',') === candidateIds.join(',')
  const selection = sameOffer
    ? previous
    : unobservedSelection(state.currentLevel, timing?.now, timing?.sequence)
  return {
    ...state,
    candidateAugmentIds: candidateIds,
    cardSlots,
    pendingAugmentConfirmation: sameOffer ? state.pendingAugmentConfirmation : undefined,
    augmentSelection: { ...selection, phase: 'offered', candidateIds: [...candidateIds] }
  }
}

export function dismissAugmentOffer(state: GameLiveState): GameLiveState {
  const selection = getAugmentSelection(state)
  return {
    ...state,
    candidateAugmentIds: [],
    cardSlots: [],
    augmentSelection: { ...selection, phase: 'dismissed', candidateIds: [] }
  }
}

/** Explicit human/simulator confirmation only. OCR disappearance and hover are not evidence. */
export function confirmAugmentChoice(
  state: GameLiveState,
  bundle: SeedBundle,
  augmentId: string,
  offerId: string
): GameLiveState {
  const selection = getAugmentSelection(state)
  if (offerId !== selection.offerId) throw new Error('候选已刷新，请重新确认当前选择')
  if (selection.phase === 'confirmed') throw new Error('本轮已确认，请使用已选列表校正记录')
  if (!Object.hasOwn(bundle.augments, augmentId)) throw new Error('海克斯不存在，请重新搜索')
  if (state.pickedAugmentIds.includes(augmentId)) throw new Error('该海克斯已在记录中')
  if (state.pickedAugmentIds.length >= 6) throw new Error('已选记录已满，请先校正记录')
  return {
    ...state,
    pickedAugmentIds: [...state.pickedAugmentIds, augmentId],
    pickedAugments: [
      ...(state.pickedAugments ?? []),
      {
        augmentId,
        milestone: selection.milestone,
        source: state.connectionMode === 'simulator' ? 'simulator' : 'user-confirmed',
        confidence: 1,
        evidence: '玩家点选确认',
        pickedAt: Date.now()
      }
    ],
    candidateAugmentIds: [],
    cardSlots: [],
    augmentSelection:
      selection.milestone < augmentMilestone(state.currentLevel)
        ? unobservedSelection(state.currentLevel)
        : { ...selection, phase: 'confirmed' }
  }
}

/** Prevent an in-flight OCR result from reopening an offer after confirmation or a new match. */
export function selectionToken(state: GameLiveState): string {
  const s = getAugmentSelection(state)
  return [
    state.connectionMode,
    state.modeSupport?.status,
    state.modeSupport?.gameId,
    state.myHeroId,
    s.offerId,
    s.phase
  ].join('|')
}
