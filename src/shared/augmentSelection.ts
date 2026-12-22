import type { AugmentSelectionState, ShoppingAvailability } from './buildTypes'
import type { GameLiveState } from './types'
import { modeRestriction } from './gameMode'

export function augmentMilestone(level: number): number {
  return level >= 15 ? 15 : level >= 11 ? 11 : level >= 7 ? 7 : 3
}

export function getAugmentSelection(state: GameLiveState): AugmentSelectionState {
  if (state.augmentSelection) return state.augmentSelection
  const milestone = augmentMilestone(state.currentLevel)
  const expectedPicks = [3, 7, 11, 15].filter((lv) => lv <= Math.max(3, state.currentLevel)).length
  return {
    phase: state.candidateAugmentIds.length
      ? 'offered'
      : state.pickedAugmentIds.length >= expectedPicks
        ? 'confirmed'
        : 'unobserved',
    milestone,
    offerId: `legacy-${milestone}-${state.pickedAugmentIds.join('.')}-${state.candidateAugmentIds.join('.')}`,
    candidateIds: state.candidateAugmentIds
  }
}

export function shoppingAvailability(state: GameLiveState): ShoppingAvailability {
  const restriction = modeRestriction(state)
  if (restriction) return { status: 'blocked', reason: restriction }
  const selection = getAugmentSelection(state)
  if (
    selection.phase === 'offered' ||
    state.candidateAugmentIds.length > 0 ||
    state.cardSlots.length > 0
  ) {
    return { status: 'blocked', reason: '选卡中，暂停出装面板以避让游戏卡片' }
  }
  if (
    state.connectionMode === 'disconnected' ||
    state.connectionMode === 'lcu-champ-select' ||
    state.simulatorScene === 'champ-select' ||
    !state.isDead
  ) {
    return { status: 'planning', reason: '下次可购物时的路线规划；当前无法确认商店可用' }
  }
  return {
    status: 'ready',
    reason:
      state.pickedAugmentIds.length > 0
        ? '按当前路线参考出装'
        : '按英雄、已有装备与阵容参考出装；尚无可靠的已选海克斯数据'
  }
}
