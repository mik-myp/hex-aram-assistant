import type { AugmentSelectionState, ShoppingAvailability } from './buildTypes'
import type { GameLiveState } from './types'

export function augmentMilestone(level: number): number {
  return level >= 15 ? 15 : level >= 11 ? 11 : level >= 7 ? 7 : 3
}

export function getAugmentSelection(state: GameLiveState): AugmentSelectionState {
  if (state.augmentSelection) return state.augmentSelection
  const milestone = augmentMilestone(state.currentLevel)
  const expectedPicks = [3, 7, 11, 15].filter((lv) => lv <= Math.max(3, state.currentLevel)).length
  return {
    phase: state.candidateAugmentIds.length ? 'offered'
      : state.pickedAugmentIds.length >= expectedPicks ? 'confirmed' : 'unobserved',
    milestone,
    offerId: `legacy-${milestone}-${state.pickedAugmentIds.join('.')}-${state.candidateAugmentIds.join('.')}`,
    candidateIds: state.candidateAugmentIds
  }
}

export function shoppingAvailability(state: GameLiveState): ShoppingAvailability {
  const selection = getAugmentSelection(state)
  if (selection.phase !== 'confirmed' || state.candidateAugmentIds.length > 0) {
    return { status: 'blocked', reason: selection.phase === 'pending-confirmation'
      ? '卡片已消失，请确认游戏中实际选择的海克斯，再查看购装建议'
      : selection.phase === 'offered' ? '先在游戏中选择海克斯，再确认记录；以下仅为条件路线预览'
        : '尚未确认本轮海克斯；如已选择，请搜索补录后继续' }
  }
  if (state.connectionMode === 'disconnected' || state.connectionMode === 'lcu-champ-select' ||
      state.simulatorScene === 'champ-select' || !state.isDead) {
    return { status: 'planning', reason: '下次可购物时的路线规划；当前无法确认商店可用' }
  }
  return { status: 'ready', reason: '已确认本轮海克斯，可按当前路线安排购装' }
}
