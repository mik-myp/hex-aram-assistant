import { getAugmentSelection } from '@shared/augmentSelection'
import type { GameLiveState } from '@shared/types'
import { availableBuildStyles, routeId } from '../ai/buildProfiles'
import { buildRouteOptions } from '../ai/buildRouteOptions'
import { buildHeroDetailGuide } from '../data/synergyEngine'
import { broadcastGameState, runtime, syncService } from '../state/runtimeStore'
import { recordUsageHud } from '../telemetry/usageTelemetry'
import {
  confirmAugmentChoice,
  dismissAugmentOffer,
  observeAugmentOffer,
  unobservedSelection
} from './augmentSelection'
import { makeDefaultCardSlots } from './mockSimulator'

export function pickSimulatorAugment(augmentId: string, offerId: string): GameLiveState {
  if (!runtime.simulatorActive) throw new Error('仅可在位置校准台中选择模拟海克斯')
  if (getAugmentSelection(runtime.gameState).offerId !== offerId)
    throw new Error('候选已刷新，请选择当前卡片')
  if (!getAugmentSelection(runtime.gameState).candidateIds.includes(augmentId))
    throw new Error('请选择当前模拟卡片')
  const selection = getAugmentSelection(runtime.gameState)
  const next = confirmAugmentChoice(runtime.gameState, syncService.getBundle(), augmentId, offerId)
  runtime.gameState = next
  runtime.closedOfferMilestones.add(selection.milestone)
  broadcastGameState()
  return runtime.gameState
}

export function selectBuildArchetype(id: string | null): GameLiveState {
  const bundle = syncService.getBundle()
  const heroId = runtime.gameState.myHeroId
  const hero = heroId ? bundle.heroes[heroId] : null
  const guide = heroId ? buildHeroDetailGuide(bundle, heroId) : null
  const validIds = new Set([
    ...(hero ? availableBuildStyles(hero, bundle).map((s) => routeId(hero.id, s)) : []),
    ...(guide?.archetypes.map((a) => a.id) || []),
    ...buildRouteOptions(bundle, hero ?? undefined, guide).map((option) => option.id)
  ])
  if (id !== null && !validIds.has(id)) throw new Error('该路线不适用于当前英雄')
  if (!runtime.simulatorActive && id !== null && runtime.gameState.selectedArchetypeId !== id) {
    recordUsageHud('manualRouteSwitchCount')
  }
  runtime.gameState = { ...runtime.gameState, selectedArchetypeId: id }
  broadcastGameState()
  return runtime.gameState
}

export function updateSimulatorState(payload: {
  pickedAugmentIds?: string[]
  candidateAugmentIds?: string[]
  myHeroId?: string | null
  benchHeroIds?: string[]
  subsetHeroIds?: string[]
  waitingBenchHeroIds?: string[]
  teammateHeroIds?: string[]
}): GameLiveState {
  if (!runtime.simulatorActive) throw new Error('仅可修改位置校准台状态')
  const bundle = syncService.getBundle()
  const unique = (ids: string[], catalog: object, limit: number): string[] => {
    if (
      !Array.isArray(ids) ||
      ids.some((id) => typeof id !== 'string' || !Object.hasOwn(catalog, id))
    ) {
      throw new Error('记录中包含无效 ID')
    }
    return [...new Set(ids)].slice(0, limit)
  }
  const previous = runtime.gameState
  let next = { ...previous }
  // Validate all fields before touching the shared state.
  if (payload.pickedAugmentIds !== undefined)
    next.pickedAugmentIds = unique(payload.pickedAugmentIds, bundle.augments, 6)
  if (payload.benchHeroIds !== undefined)
    next.benchHeroIds = unique(payload.benchHeroIds, bundle.heroes, 10)
  if (payload.subsetHeroIds !== undefined) {
    next.subsetHeroIds = unique(payload.subsetHeroIds, bundle.heroes, 4)
  }
  if (payload.waitingBenchHeroIds !== undefined)
    next.waitingBenchHeroIds = unique(payload.waitingBenchHeroIds, bundle.heroes, 10)
  if (payload.teammateHeroIds !== undefined)
    next.teammateHeroIds = unique(payload.teammateHeroIds, bundle.heroes, 5)
  if (payload.myHeroId !== undefined) {
    if (
      payload.myHeroId !== null &&
      (typeof payload.myHeroId !== 'string' || !Object.hasOwn(bundle.heroes, payload.myHeroId))
    ) {
      throw new Error('英雄不存在')
    }
    next.myHeroId = payload.myHeroId
    if (next.myHeroId !== previous.myHeroId) next.selectedArchetypeId = null
  }
  if (payload.candidateAugmentIds !== undefined) {
    const ids = unique(payload.candidateAugmentIds, bundle.augments, 4)
    next = ids.length
      ? observeAugmentOffer(
          next,
          ids,
          makeDefaultCardSlots(
            ids,
            runtime.lastTrackedDipBounds?.width || 1920,
            runtime.lastTrackedDipBounds?.height || 1080
          )
        )
      : getAugmentSelection(next).phase === 'offered'
        ? dismissAugmentOffer(next)
        : next
  }
  if (
    getAugmentSelection(previous).phase === 'confirmed' &&
    next.pickedAugmentIds.length < previous.pickedAugmentIds.length
  ) {
    next.augmentSelection = unobservedSelection(next.currentLevel)
    runtime.closedOfferMilestones.delete(getAugmentSelection(previous).milestone)
  }
  runtime.gameState = next
  broadcastGameState()
  return runtime.gameState
}
