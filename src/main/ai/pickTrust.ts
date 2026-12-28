import type { GameLiveState, PickedAugmentRecord, SeedBundle } from '@shared/types'
import { augmentEffect } from './augmentItemRules'

const HIGH_IMPACT_AUGMENT_NAME_RE = /回归基本功|命运之武器|物法皆修|纯粹主义者|鞋子|靴子/

export function isUnverifiedHighImpactPick(bundle: SeedBundle, pick: PickedAugmentRecord): boolean {
  if (pick.source !== 'auto-inferred') return false
  if (pick.confidence < 0.82) return true
  const effect = augmentEffect(bundle, pick.augmentId)
  return Boolean(
    effect.rangeChange ||
    effect.shiftsStyleTo ||
    effect.requiredItems?.length ||
    effect.anyOfItems?.length ||
    effect.combinesInto ||
    effect.allowsExclusiveGroups?.length ||
    HIGH_IMPACT_AUGMENT_NAME_RE.test(bundle.augments[pick.augmentId]?.name ?? '')
  )
}

/** Keep the visible record, but do not force expensive pivots from an unverified click alone. */
export function trustedBuildState(bundle: SeedBundle, state: GameLiveState): GameLiveState {
  if (!state.pickedAugments?.length) return state
  const uncertain = new Set(
    state.pickedAugments
      .filter((pick) => isUnverifiedHighImpactPick(bundle, pick))
      .map((pick) => pick.augmentId)
  )
  return uncertain.size
    ? { ...state, pickedAugmentIds: state.pickedAugmentIds.filter((id) => !uncertain.has(id)) }
    : state
}

/** Returns unverified auto-inferred picks that are eligible to change the build upon verification. */
export function pendingConfirmationPicks(
  bundle: SeedBundle,
  state: GameLiveState
): PickedAugmentRecord[] {
  if (!state.pickedAugments?.length) return []
  return state.pickedAugments.filter(
    (pick) =>
      pick.source === 'auto-inferred' &&
      pick.confidence >= 0.82 &&
      state.pickedAugmentIds.includes(pick.augmentId) &&
      isUnverifiedHighImpactPick(bundle, pick)
  )
}
