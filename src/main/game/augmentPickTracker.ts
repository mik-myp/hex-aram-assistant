import type { GameLiveState, PickedAugmentRecord, SeedBundle } from '@shared/types'
import { augmentMilestone, getAugmentSelection } from '@shared/augmentSelection'
import { augmentEffect } from '../ai/augmentItemRules'
import { isGlobalHasteAugment, matchUniqueAugmentStatDelta } from './augmentStatDelta'
import { normalizeCritChance } from '@shared/liveStats'

const SHAPESHIFT_OR_DISGUISE_HERO_IDS = new Set(['60', '76', '126', '150', '234', '518'])
export const REROLL_STALE_SLOT_WINDOW_MS = 2500
export const RESIDUAL_MAX_CAPTURE_GAP_MS = 1800

export interface PickTrackerState {
  offerId: string
  candidateIds: string[]
  milestone: number
  baseline: GameLiveState | null
  preDismissBaseline: GameLiveState | null
  firstMissingAt: number
  firstMissingCapturedAt?: number
  lastEmptyCapturedAt?: number
  dismissedAt: number
  click?: { augmentId: string; at: number; slotIndex?: number }
  /** True once a post-click empty/blank frame was observed; persists across partial flashes until offer closes or click is invalidated. */
  clickDisrupted?: boolean
  /** Known slotIndex -> augmentId map for the current offer to detect cross-slot shifts (P0-02). */
  slotMap?: Partial<Record<number, string>>
  /** Timestamp when a previously complete offer entered continuous partial/alternating degradation (P0-08). */
  partialStuckSince?: number
  /** Slot indices whose personal reroll has already been consumed in the current offer. */
  consumedRerollSlots?: number[]
  lastRerollClickAt: number
  lastRerollOfferId?: string
  rerolledSlots?: Partial<Record<number, { oldAugmentId: string; at: number }>>
  meleeRangeSince?: number
  meleeRangeSamples?: number
  lastAutoInferredPick?: {
    augmentId: string
    milestone: number
    offerId: string
    candidateIds: string[]
    at: number
    source: PickedAugmentRecord['source']
  }
  residualId?: string
  residualFrames: number
  residualLastAt?: number
}
export function createPickTracker(): PickTrackerState {
  return {
    offerId: '',
    candidateIds: [],
    milestone: 3,
    baseline: null,
    preDismissBaseline: null,
    firstMissingAt: 0,
    firstMissingCapturedAt: 0,
    lastEmptyCapturedAt: 0,
    dismissedAt: 0,
    clickDisrupted: false,
    slotMap: {},
    partialStuckSince: 0,
    consumedRerollSlots: [],
    residualFrames: 0,
    residualLastAt: undefined,
    lastRerollClickAt: 0,
    lastRerollOfferId: '',
    rerolledSlots: {},
    meleeRangeSamples: 0
  }
}

export function buildSlotMap(
  slots: readonly { slotIndex: number; augmentId: string }[]
): Partial<Record<number, string>> {
  const map: Partial<Record<number, string>> = {}
  for (const slot of slots) map[slot.slotIndex] = slot.augmentId
  return map
}

/** Detect a previously observed augment shifting into a different slot (e.g. left -> previously empty right, P0-02). */
export function detectCardSlotShift(
  previousMap: Partial<Record<number, string>> | undefined,
  incomingSlots: readonly { slotIndex: number; augmentId: string }[]
): boolean {
  if (!previousMap || incomingSlots.length === 0) return false
  const prevEntries = Object.entries(previousMap).filter(([, id]) => Boolean(id)) as Array<
    [string, string]
  >
  if (prevEntries.length === 0) return false
  for (const incoming of incomingSlots) {
    for (const [prevIndex, prevId] of prevEntries) {
      if (prevId === incoming.augmentId && Number(prevIndex) !== incoming.slotIndex) return true
    }
  }
  return false
}

export function mergeSlotMap(
  previousMap: Partial<Record<number, string>> | undefined,
  incomingSlots: readonly { slotIndex: number; augmentId: string }[]
): Partial<Record<number, string>> {
  const next: Partial<Record<number, string>> = { ...previousMap }
  for (const slot of incomingSlots) next[slot.slotIndex] = slot.augmentId
  return next
}

export function invalidatePendingClick(tracker: PickTrackerState): PickTrackerState {
  if (!tracker.click && !tracker.clickDisrupted) return tracker
  return { ...tracker, click: undefined, clickDisrupted: false }
}

function clickTargetsRerolledSlot(
  click: PickTrackerState['click'],
  rerolledSlots: PickTrackerState['rerolledSlots']
): boolean {
  if (!click) return false
  const staleSlots =
    click.slotIndex === undefined
      ? Object.values(rerolledSlots ?? {})
      : [rerolledSlots?.[click.slotIndex]]
  return staleSlots.some(
    (stale) =>
      stale &&
      stale.oldAugmentId === click.augmentId &&
      click.at >= stale.at &&
      click.at - stale.at <= REROLL_STALE_SLOT_WINDOW_MS
  )
}

function clickedCardWasReplaced(click: PickTrackerState['click'], state: GameLiveState): boolean {
  if (!click || click.slotIndex === undefined) return false
  const currentSlot = state.cardSlots.find((slot) => slot.slotIndex === click.slotIndex)
  return Boolean(currentSlot && currentSlot.augmentId !== click.augmentId)
}

export function observeLiveRangeStability(
  tracker: PickTrackerState,
  state: GameLiveState,
  now: number
): PickTrackerState {
  const range = state.liveStats?.stats.attackRange
  return !state.isDead && range !== undefined && range >= 100 && range < 300
    ? {
        ...tracker,
        meleeRangeSince: tracker.meleeRangeSince ?? now,
        meleeRangeSamples: (tracker.meleeRangeSamples ?? 0) + 1
      }
    : { ...tracker, meleeRangeSince: undefined, meleeRangeSamples: 0 }
}
export function needsMeleeRangeConfirmation(
  bundle: SeedBundle,
  state: GameLiveState,
  tracker: PickTrackerState,
  now: number
): boolean {
  const heroId = state.myHeroId
  const baseRange = heroId ? bundle.heroCombatProfiles?.[heroId]?.attackRange : undefined
  if (
    !heroId ||
    baseRange === undefined ||
    baseRange < 300 ||
    SHAPESHIFT_OR_DISGUISE_HERO_IDS.has(heroId)
  )
    return false
  if (!tracker.meleeRangeSince || state.isDead) return false
  const hasUnpickedMeleeAugment = Object.keys(bundle.augments).some(
    (id) =>
      !state.pickedAugmentIds.includes(id) &&
      !state.suppressedInferredAugmentIds?.includes(id) &&
      augmentEffect(bundle, id).rangeChange === 'melee'
  )
  return (
    hasUnpickedMeleeAugment &&
    ((tracker.meleeRangeSamples ?? 0) < 3 || now - tracker.meleeRangeSince < 3000)
  )
}
function snapshot(state: GameLiveState): GameLiveState {
  return {
    ...state,
    currentItemIds: [...state.currentItemIds],
    liveStats: state.liveStats
      ? {
          ...state.liveStats,
          stats: { ...state.liveStats.stats },
          summonerSpells: [...state.liveStats.summonerSpells]
        }
      : undefined
  }
}
function sameInventory(left: readonly string[], right: readonly string[]): boolean {
  if (left.length !== right.length) return false
  const sortedLeft = [...left].sort()
  const sortedRight = [...right].sort()
  return sortedLeft.every((id, index) => id === sortedRight[index])
}
export function trackOffer(
  tracker: PickTrackerState,
  state: GameLiveState,
  now = Date.now()
): PickTrackerState {
  const selection = getAugmentSelection(state)
  const rerolledSlots: PickTrackerState['rerolledSlots'] = {}
  for (const [index, stale] of Object.entries(tracker.rerolledSlots ?? {})) {
    const slot = state.cardSlots.find((card) => card.slotIndex === Number(index))
    if (
      stale &&
      now >= stale.at &&
      now - stale.at <= REROLL_STALE_SLOT_WINDOW_MS &&
      (!slot || slot.augmentId === stale.oldAugmentId)
    ) {
      rerolledSlots[Number(index)] = stale
    }
  }
  const shifted = detectCardSlotShift(tracker.slotMap, state.cardSlots)
  if (selection.offerId === tracker.offerId)
    return {
      ...tracker,
      slotMap: shifted
        ? buildSlotMap(state.cardSlots)
        : mergeSlotMap(tracker.slotMap, state.cardSlots),
      rerolledSlots,
      click:
        shifted ||
        clickTargetsRerolledSlot(tracker.click, rerolledSlots) ||
        clickedCardWasReplaced(tracker.click, state)
          ? undefined
          : tracker.click,
      clickDisrupted: shifted ? false : tracker.clickDisrupted
    }
  const baseline = snapshot(state)
  const sameActiveOffer =
    tracker.offerId !== '' &&
    tracker.dismissedAt === 0 &&
    tracker.milestone === selection.milestone &&
    selection.candidateIds.some((id) => tracker.candidateIds.includes(id))
  if (sameActiveOffer) {
    const click = tracker.click
    const clickIsStaleReroll = clickTargetsRerolledSlot(click, rerolledSlots)
    const clickIsRecent = click && now >= click.at && now - click.at <= 5000
    const candidateIds = [...selection.candidateIds]
    const clickedSlotReplaced = clickedCardWasReplaced(click, state) || shifted
    if (
      clickIsRecent &&
      !clickIsStaleReroll &&
      !clickedSlotReplaced &&
      !candidateIds.includes(click.augmentId)
    ) {
      candidateIds.push(click.augmentId)
    }
    return {
      ...tracker,
      offerId: selection.offerId,
      candidateIds,
      slotMap: shifted
        ? buildSlotMap(state.cardSlots)
        : mergeSlotMap(tracker.slotMap, state.cardSlots),
      baseline: tracker.baseline ?? baseline,
      preDismissBaseline: tracker.preDismissBaseline ?? tracker.baseline ?? baseline,
      click:
        clickIsRecent && !clickIsStaleReroll && !clickedSlotReplaced ? tracker.click : undefined,
      clickDisrupted:
        clickIsRecent && !clickIsStaleReroll && !clickedSlotReplaced
          ? tracker.clickDisrupted
          : false,
      rerolledSlots
    }
  }
  return {
    ...createPickTracker(),
    offerId: selection.offerId,
    candidateIds: [...selection.candidateIds],
    slotMap: buildSlotMap(state.cardSlots),
    milestone: selection.milestone,
    baseline,
    preDismissBaseline: baseline,
    rerolledSlots,
    meleeRangeSince: tracker.meleeRangeSince,
    meleeRangeSamples: tracker.meleeRangeSamples,
    lastRerollClickAt: tracker.lastRerollClickAt,
    lastAutoInferredPick: tracker.lastAutoInferredPick
  }
}
export function refreshPreDismissBaseline(
  tracker: PickTrackerState,
  state: GameLiveState
): PickTrackerState {
  if (tracker.click || tracker.firstMissingAt > 0 || tracker.dismissedAt > 0) return tracker
  if (!tracker.offerId || (!state.cardSlots.length && !state.candidateAugmentIds.length))
    return tracker
  return { ...tracker, preDismissBaseline: snapshot(state) }
}
export function recordCardClick(
  tracker: PickTrackerState,
  augmentId: string,
  at: number,
  slotIndex?: number
): PickTrackerState {
  return {
    ...tracker,
    click: { augmentId, at, ...(slotIndex === undefined ? {} : { slotIndex }) },
    clickDisrupted: false,
    firstMissingAt:
      tracker.firstMissingAt > 0 && tracker.firstMissingAt < at ? 0 : tracker.firstMissingAt,
    firstMissingCapturedAt:
      (tracker.firstMissingCapturedAt ?? 0) > 0 && (tracker.firstMissingCapturedAt ?? 0) < at
        ? 0
        : tracker.firstMissingCapturedAt
  }
}
export function markFirstMissingFrame(
  tracker: PickTrackerState,
  now: number,
  capturedAt = now
): PickTrackerState {
  // Frames captured BEFORE the click cannot mark post-click disappearance or confirm that click (P0-01).
  if (tracker.click && capturedAt < tracker.click.at) {
    return { ...tracker, lastEmptyCapturedAt: capturedAt }
  }
  const postClick = Boolean(tracker.click && capturedAt >= tracker.click.at)
  return {
    ...tracker,
    firstMissingAt: tracker.firstMissingAt > 0 ? tracker.firstMissingAt : now,
    firstMissingCapturedAt:
      (tracker.firstMissingCapturedAt ?? 0) > 0 ? tracker.firstMissingCapturedAt : capturedAt,
    lastEmptyCapturedAt: capturedAt,
    clickDisrupted: tracker.clickDisrupted || postClick
  }
}
export function clearFirstMissingFrame(tracker: PickTrackerState): PickTrackerState {
  if (tracker.firstMissingAt === 0 && (tracker.firstMissingCapturedAt ?? 0) === 0) return tracker
  // Preserve clickDisrupted across partial flashes so a restored complete offer invalidates the stale click.
  return { ...tracker, firstMissingAt: 0, firstMissingCapturedAt: 0 }
}
export function trackResidual(
  tracker: PickTrackerState,
  ids: string[],
  capturedAt?: number
): PickTrackerState {
  if (!ids.length) return tracker
  const id = ids.length === 1 && tracker.candidateIds.includes(ids[0]) ? ids[0] : undefined
  if (!id) {
    return { ...tracker, residualId: undefined, residualFrames: 0, residualLastAt: capturedAt }
  }
  const withinCaptureWindow =
    capturedAt === undefined ||
    tracker.residualLastAt === undefined ||
    (capturedAt >= tracker.residualLastAt &&
      capturedAt - tracker.residualLastAt <= RESIDUAL_MAX_CAPTURE_GAP_MS)
  const consecutive = id === tracker.residualId && withinCaptureWindow
  return {
    ...tracker,
    residualId: id,
    residualFrames: consecutive ? tracker.residualFrames + 1 : 1,
    residualLastAt: capturedAt ?? tracker.residualLastAt
  }
}

function multisetDiff(
  before: readonly string[],
  after: readonly string[]
): { gained: string[]; lost: string[] } {
  const counts = new Map<string, number>()
  for (const id of before) counts.set(id, (counts.get(id) ?? 0) - 1)
  for (const id of after) counts.set(id, (counts.get(id) ?? 0) + 1)
  const gained: string[] = []
  const lost: string[] = []
  for (const [id, delta] of counts.entries()) {
    for (let i = 0; i < delta; i++) gained.push(id)
    for (let i = 0; i < -delta; i++) lost.push(id)
  }
  return { gained, lost }
}

function recipeContainsItem(
  bundle: SeedBundle,
  parentId: string,
  targetChildId: string,
  visited = new Set<string>()
): boolean {
  if (visited.has(parentId)) return false
  visited.add(parentId)
  const from = bundle.itemRecipes?.[parentId]?.from ?? []
  for (const child of from) {
    if (child === targetChildId || recipeContainsItem(bundle, child, targetChildId, visited))
      return true
  }
  return false
}

/** Reject gift-item verification when gained item is plausibly explained by undoing a combine or selling + buying (P0-04). */
export function isPlausibleShopTransactionForGainedItem(
  bundle: SeedBundle,
  itemId: string,
  previousItems: readonly string[],
  currentItems: readonly string[],
  deltaGold: number
): boolean {
  const { gained, lost } = multisetDiff(previousItems, currentItems)
  if (!gained.includes(itemId)) return true
  if (lost.length === 0) return false
  // Undoing a completed item (e.g. Shadowflame -> Rod + Alternator + gold refund) always exposes a lost parent recipe.
  if (lost.some((lostId) => recipeContainsItem(bundle, lostId, itemId))) return true
  const lostGold = lost.reduce((sum, id) => sum + (bundle.items[id]?.totalGold ?? 0), 0)
  const gainedGold = gained.reduce((sum, id) => sum + (bundle.items[id]?.totalGold ?? 0), 0)
  // Selling an item (~70% refund) or undoing (100% refund) and buying the component yields deltaGold <= 1.05*lostGold - gainedGold + tolerance.
  if (lostGold > 0 && deltaGold <= lostGold * 1.05 - gainedGold + 250) return true
  return false
}
export function inferredPick(
  bundle: SeedBundle,
  state: GameLiveState,
  tracker: PickTrackerState,
  now: number
): PickedAugmentRecord | null {
  if (state.connectionMode !== 'live-in-game' || state.modeSupport?.status !== 'supported')
    return null
  const previous = tracker.preDismissBaseline ?? tracker.baseline
  const justClosed =
    tracker.dismissedAt > 0 && now >= tracker.dismissedAt && now - tracker.dismissedAt <= 6000
  const candidates = justClosed ? tracker.candidateIds : Object.keys(bundle.augments)
  const { gained: newItems } = previous
    ? multisetDiff(previous.currentItemIds, state.currentItemIds)
    : { gained: [] as string[] }
  const stats = state.liveStats?.stats
  const baseStats = previous?.liveStats?.stats
  const baseRange = state.myHeroId
    ? bundle.heroCombatProfiles?.[state.myHeroId]?.attackRange
    : undefined
  const deltaGold = previous ? state.currentGold - previous.currentGold : 0
  const signals: PickedAugmentRecord[] = []
  const add = (
    id: string,
    confidence: number,
    evidence: string,
    source: PickedAugmentRecord['source']
  ): void => {
    signals.push({
      augmentId: id,
      milestone: tracker.milestone || augmentMilestone(state.currentLevel),
      source,
      confidence,
      evidence,
      pickedAt: now,
      ...(tracker.offerId ? { roundId: tracker.offerId, offerId: tracker.offerId } : {}),
      ...(tracker.candidateIds.length ? { candidateIds: [...tracker.candidateIds] } : {}),
      ...(previous ? { itemsAtPick: [...previous.currentItemIds] } : {})
    })
  }
  const levelDelta = previous ? state.currentLevel - previous.currentLevel : -1
  if (
    justClosed &&
    previous &&
    (levelDelta === 0 || levelDelta === 1) &&
    sameInventory(state.currentItemIds, previous.currentItemIds)
  ) {
    const statMatch = matchUniqueAugmentStatDelta(
      bundle,
      candidates,
      baseStats,
      stats,
      levelDelta === 1
    )
    if (
      statMatch &&
      !state.pickedAugmentIds.includes(statMatch) &&
      !state.suppressedInferredAugmentIds?.includes(statMatch)
    ) {
      add(statMatch, 0.89, 'Live Client 面板属性差分唯一吻合', 'api-verified')
    }
  }
  for (const id of candidates) {
    if (state.pickedAugmentIds.includes(id) || state.suppressedInferredAugmentIds?.includes(id))
      continue
    const effect = augmentEffect(bundle, id)
    if (
      effect.rangeChange === 'melee' &&
      baseRange !== undefined &&
      baseRange >= 300 &&
      (!state.myHeroId || !SHAPESHIFT_OR_DISGUISE_HERO_IDS.has(state.myHeroId)) &&
      stats?.attackRange !== undefined &&
      stats.attackRange >= 100 &&
      stats.attackRange < 300 &&
      (justClosed ||
        (!state.isDead &&
          (tracker.meleeRangeSamples ?? 0) >= 3 &&
          tracker.meleeRangeSince !== undefined &&
          now - tracker.meleeRangeSince >= 3000))
    ) {
      add(id, 0.99, '实时射程变为近战', 'api-verified')
    }
    const rangeBonus =
      baseRange !== undefined && baseRange < 300
        ? (effect.rangeBonusMelee ?? effect.rangeBonus)
        : effect.rangeBonus
    if (
      justClosed &&
      rangeBonus &&
      stats?.attackRange !== undefined &&
      baseStats?.attackRange !== undefined &&
      Math.abs(stats.attackRange - baseStats.attackRange - rangeBonus) <= 5
    )
      add(id, 0.99, '实时射程增量吻合', 'api-verified')
    const grantedSpells = [
      ...(effect.grantsSummonerSpells ?? []),
      ...(effect.grantsSummonerSpell ? [effect.grantsSummonerSpell] : [])
    ]
    if (
      grantedSpells.some(
        (spell) =>
          state.liveStats?.summonerSpells.includes(spell) &&
          !previous?.liveStats?.summonerSpells.includes(spell)
      )
    )
      add(id, 0.98, '专属召唤师技能替换', 'api-verified')
    if (
      justClosed &&
      previous &&
      deltaGold >= -50 &&
      effect.givesItems?.some(
        (item) =>
          newItems.includes(item) &&
          !isPlausibleShopTransactionForGainedItem(
            bundle,
            item,
            previous.currentItemIds,
            state.currentItemIds,
            deltaGold
          )
      )
    ) {
      add(id, 0.95, '选卡后免费赠装入包', 'api-verified')
    }
    if (
      effect.requiredItems &&
      effect.requiredItems.length >= 2 &&
      effect.allowsExclusiveGroups?.length &&
      effect.requiredItems.every((item) => state.currentItemIds.includes(item))
    )
      add(id, 0.95, '任务互斥装备共存', 'api-verified')
    const combatAt = state.liveStats?.lastCombatEventAt
    if (
      justClosed &&
      now - tracker.dismissedAt <= 5000 &&
      effect.grantsGold &&
      effect.grantsGold >= 200 &&
      previous &&
      state.liveStats &&
      previous.liveStats &&
      state.liveStats.gameTime - previous.liveStats.gameTime >= 0 &&
      (combatAt === null || combatAt === undefined || combatAt < previous.liveStats.gameTime) &&
      (() => {
        const deltaTime = state.liveStats.gameTime - previous.liveStats.gameTime
        const adjustedGold = deltaGold - deltaTime * 3.5
        const tolerance = Math.max(45, deltaTime * 5)
        return (
          adjustedGold >= -20 &&
          adjustedGold <= effect.grantsGold + tolerance &&
          Math.abs(adjustedGold - effect.grantsGold) <= tolerance
        )
      })()
    )
      add(id, 0.86, '无击杀/助攻的赠金增量吻合', 'auto-inferred')
    const clickBlockedByReroll = clickTargetsRerolledSlot(tracker.click, tracker.rerolledSlots)
    const closureCapturedBeforeClick = Boolean(
      tracker.click &&
      ((tracker.firstMissingCapturedAt !== undefined &&
        tracker.firstMissingCapturedAt > 0 &&
        tracker.firstMissingCapturedAt < tracker.click.at) ||
        (tracker.lastEmptyCapturedAt !== undefined &&
          tracker.lastEmptyCapturedAt > 0 &&
          tracker.lastEmptyCapturedAt < tracker.click.at))
    )
    const clickClosedQuickly =
      !clickBlockedByReroll &&
      !closureCapturedBeforeClick &&
      tracker.click &&
      tracker.firstMissingAt >= tracker.click.at
        ? tracker.firstMissingAt - tracker.click.at <= 5000
        : tracker.click && tracker.firstMissingAt === 0
          ? !clickBlockedByReroll &&
            !closureCapturedBeforeClick &&
            tracker.dismissedAt >= tracker.click.at &&
            tracker.dismissedAt - tracker.click.at <= 5000
          : false
    if (justClosed && tracker.click?.augmentId === id && clickClosedQuickly) {
      add(id, 0.86, '只读点击落点与选卡闭合吻合（已排除刷新区）', 'auto-inferred')
    }
    if (justClosed && tracker.residualId === id && tracker.residualFrames >= 2) {
      const hasteJumpEligible =
        (stats?.abilityHaste ?? 0) - (baseStats?.abilityHaste ?? 0) >= 50 &&
        isGlobalHasteAugment(bundle, id)
      const jumped =
        stats &&
        baseStats &&
        (normalizeCritChance(stats.critChance ?? 0) -
          normalizeCritChance(baseStats.critChance ?? 0) >=
          0.25 ||
          hasteJumpEligible ||
          (stats.maxHealth ?? 0) - (baseStats.maxHealth ?? 0) >= 300)
      add(
        id,
        jumped ? 0.88 : 0.8,
        jumped ? '连续单卡残留与面板跃升交叉验证' : '连续两帧单卡残留，待人工确认',
        'auto-inferred'
      )
    }
  }
  // Ambiguous independent signals never silently choose one candidate.
  const unique = [...new Set(signals.map((signal) => signal.augmentId))]
  const selected =
    unique.length === 1 ? signals.sort((a, b) => b.confidence - a.confidence)[0] : null
  const previousAuto = tracker.lastAutoInferredPick
  if (
    selected?.source !== 'auto-inferred' ||
    previousAuto?.source !== 'auto-inferred' ||
    previousAuto.milestone !== selected.milestone ||
    now - previousAuto.at < 0 ||
    now - previousAuto.at > 45_000
  )
    return selected
  const overlapCount = tracker.candidateIds.filter((id) =>
    previousAuto.candidateIds.includes(id)
  ).length
  const sameOfferThreshold = Math.max(
    1,
    Math.min(tracker.candidateIds.length, previousAuto.candidateIds.length) - 1
  )
  const isSameRound =
    tracker.offerId === previousAuto.offerId ||
    selected.augmentId === previousAuto.augmentId ||
    tracker.candidateIds.includes(previousAuto.augmentId) ||
    (previousAuto.candidateIds.length > 0 && overlapCount >= sameOfferThreshold) ||
    !(tracker.click && tracker.click.at > previousAuto.at)
  return isSameRound ? null : selected
}

export function rememberAutoInferredPick(
  tracker: PickTrackerState,
  record: PickedAugmentRecord,
  offerId: string,
  candidateIds: string[]
): PickTrackerState {
  return record.source !== 'auto-inferred'
    ? tracker
    : {
        ...tracker,
        lastAutoInferredPick: {
          augmentId: record.augmentId,
          milestone: record.milestone,
          offerId,
          candidateIds: [...candidateIds],
          at: record.pickedAt,
          source: record.source
        }
      }
}

export function retractOverlappingAutoPick(
  state: GameLiveState,
  tracker: PickTrackerState,
  candidateIds: readonly string[],
  milestone: number,
  now: number
): { state: GameLiveState; retracted: boolean } {
  const last = tracker.lastAutoInferredPick
  if (
    !last ||
    last.source === 'user-confirmed' ||
    last.milestone !== milestone ||
    now - last.at > 12_000
  ) {
    return { state, retracted: false }
  }
  const overlapCount = candidateIds.filter((id) => last.candidateIds.includes(id)).length
  const pickedStillVisible = candidateIds.includes(last.augmentId)
  const sameOfferThreshold = Math.max(1, last.candidateIds.length - 1)
  if (!pickedStillVisible && overlapCount < sameOfferThreshold) return { state, retracted: false }
  const record = state.pickedAugments?.find((row) => row.augmentId === last.augmentId)
  if (record?.source !== 'auto-inferred' || record.milestone !== milestone)
    return { state, retracted: false }
  return {
    state: {
      ...state,
      pickedAugmentIds: state.pickedAugmentIds.filter((id) => id !== last.augmentId),
      pickedAugments: state.pickedAugments?.filter((row) => row.augmentId !== last.augmentId)
    },
    retracted: true
  }
}
function pickSourceRank(source: PickedAugmentRecord['source']): number {
  if (source === 'user-confirmed' || source === 'simulator') return 4
  if (source === 'scoreboard') return 3
  if (source === 'api-verified') return 2
  return 1
}

export function applyTrackedPick(state: GameLiveState, record: PickedAugmentRecord): GameLiveState {
  const existingRecords = state.pickedAugments ?? []
  const roundKey = record.roundId ?? record.offerId
  const sameRoundIndex = roundKey
    ? existingRecords.findIndex((row) => (row.roundId ?? row.offerId) === roundKey)
    : -1
  if (sameRoundIndex >= 0) {
    const existing = existingRecords[sameRoundIndex]
    const existingRank = pickSourceRank(existing.source)
    const incomingRank = pickSourceRank(record.source)
    // Never overwrite a confirmed/scoreboard record or append a second pick for the same round.
    if (
      existingRank >= 3 ||
      incomingRank < existingRank ||
      (incomingRank === existingRank && record.confidence <= existing.confidence)
    ) {
      return state
    }
    if (
      record.augmentId !== existing.augmentId &&
      state.pickedAugmentIds.includes(record.augmentId)
    ) {
      return state
    }
    const nextRecords = existingRecords.map((row, idx) => (idx === sameRoundIndex ? record : row))
    const nextIds = state.pickedAugmentIds.map((id) =>
      id === existing.augmentId ? record.augmentId : id
    )
    return {
      ...state,
      pickedAugmentIds: nextIds,
      pickedAugments: nextRecords,
      pendingAugmentConfirmation:
        !state.pendingAugmentConfirmation ||
        state.pendingAugmentConfirmation.candidateIds.includes(record.augmentId) ||
        state.pendingAugmentConfirmation.milestone === record.milestone
          ? undefined
          : state.pendingAugmentConfirmation
    }
  }
  if (state.pickedAugmentIds.includes(record.augmentId) || state.pickedAugmentIds.length >= 6)
    return state
  return {
    ...state,
    pickedAugmentIds: [...state.pickedAugmentIds, record.augmentId],
    pickedAugments: [...existingRecords, record],
    pendingAugmentConfirmation:
      !state.pendingAugmentConfirmation ||
      state.pendingAugmentConfirmation.candidateIds.includes(record.augmentId) ||
      state.pendingAugmentConfirmation.milestone === record.milestone
        ? undefined
        : state.pendingAugmentConfirmation
  }
}
export function closeTrackedOffer(
  bundle: SeedBundle,
  state: GameLiveState,
  tracker: PickTrackerState,
  now: number
): GameLiveState {
  const record = inferredPick(bundle, state, tracker, now)
  if (record && record.confidence >= 0.82) return applyTrackedPick(state, record)
  if (!tracker.candidateIds.length) return state
  return {
    ...state,
    pendingAugmentConfirmation: {
      offerId: tracker.offerId,
      milestone: tracker.milestone,
      candidateIds: [...tracker.candidateIds],
      inferredAugmentId: record?.augmentId,
      inferredReason: record?.evidence,
      createdAt: now
    }
  }
}
