import { cnRecord } from '@shared/cnStatsSchema'
import type { SanitizedMayhemMatch } from '@shared/cnStatsTypes'
import type { GameLiveState, SeedBundle } from '@shared/types'

interface TimedId {
  id: string
  time: number
}
export interface LiveDecisionTrace {
  hero: string
  items: TimedId[]
  picks: (TimedId & { roundId: string; pickedAt: number })[]
  complete: boolean
  last: number
}

function shopCore(bundle: SeedBundle, id: string): boolean {
  const item = bundle.items[id],
    rule = bundle.itemConstraints?.[id]
  return (
    item?.category === 'complete_equipment' &&
    !item.types.includes('Boots') &&
    rule?.purchasable === true &&
    rule.acquisition === 'shop' &&
    id !== '994403' &&
    id !== '223069'
  )
}

export function reconcileDecisionPicks(trace: LiveDecisionTrace, state: GameLiveState): void {
  for (let i = trace.picks.length - 1; i >= 0; i--) {
    const pick = trace.picks[i]
    const record = state.pickedAugments?.find((p) => p.offerId === pick.roundId)
    if (
      record?.augmentId !== pick.id ||
      record.pickedAt !== pick.pickedAt ||
      record.source === 'user-confirmed' ||
      record.source === 'simulator' ||
      !(record.confidence >= 0.82)
    )
      trace.picks.splice(i, 1)
  }
}

/** Existing live polls only. A gap, sale or multiple completions in one snapshot loses order. */
export function observeDecisionTrace(
  prior: LiveDecisionTrace | undefined,
  state: GameLiveState,
  bundle: SeedBundle,
  now: number
): LiveDecisionTrace | undefined {
  const time = state.liveStats?.gameTime
  if (
    !state.myHeroId ||
    time === undefined ||
    !Number.isFinite(time) ||
    time < 0 ||
    state.modeSupport?.status !== 'supported'
  )
    return undefined
  const held = state.currentItemIds.filter((id) => shopCore(bundle, id))
  const trace: LiveDecisionTrace =
    prior?.hero === state.myHeroId
      ? prior
      : {
          hero: state.myHeroId,
          items: [],
          picks: [],
          complete: time <= 90 && !held.length,
          last: time
        }
  const added = held.filter((id) => !trace.items.some((x) => x.id === id))
  if (
    time < trace.last ||
    time - trace.last > 12 ||
    added.length > 1 ||
    trace.items.some((x) => !held.includes(x.id)) ||
    new Set(held).size !== held.length
  )
    trace.complete = false
  if (trace.complete && added.length === 1)
    trace.items.push({ id: added[0], time: Math.round(time * 1000) })
  trace.last = time
  reconcileDecisionPicks(trace, state)
  for (const record of state.pickedAugments ?? []) {
    const age = now - record.pickedAt
    if (
      !record.offerId ||
      !(record.confidence >= 0.82) ||
      !Number.isFinite(age) ||
      (record.source !== 'auto-inferred' && record.source !== 'api-verified') ||
      age < 0 ||
      age > 3000 ||
      trace.picks.length >= 6 ||
      trace.picks.some((x) => x.id === record.augmentId)
    )
      continue
    trace.picks.push({
      id: record.augmentId,
      time: Math.max(0, Math.round(time * 1000 - age)),
      roundId: record.offerId,
      pickedAt: record.pickedAt
    })
  }
  return trace
}

/**
 * Only veto timeline branches where a completed shop core was undone, sold, destroyed, or gifted.
 * Selling a Guardian starter item or undoing a component/potion does not invalidate core order.
 */
function isUnreliableCoreEvent(bundle: SeedBundle, e: Record<string, unknown>): boolean {
  if (e.type === 'ITEM_UNDO') {
    const beforeId = e.beforeId !== undefined ? String(e.beforeId) : ''
    const afterId = e.afterId !== undefined ? String(e.afterId) : ''
    const itemId = e.itemId !== undefined ? String(e.itemId) : ''
    // If LCU omits beforeId/afterId/itemId completely, fail closed; otherwise check shop cores only.
    if (!beforeId && !afterId && !itemId) return true
    return (
      (Boolean(beforeId) && shopCore(bundle, beforeId)) ||
      (Boolean(afterId) && shopCore(bundle, afterId)) ||
      (Boolean(itemId) && shopCore(bundle, itemId))
    )
  }
  if (e.type === 'ITEM_SOLD' || e.type === 'ITEM_DESTROYED') {
    return shopCore(bundle, String(e.itemId))
  }
  if (e.type === 'ITEM_PURCHASED') {
    return !Number.isSafeInteger(e.itemId) || e.isGift === true || e.isGranted === true
  }
  return false
}

/** No time, participant ID or account reference is copied to the wire. */
export function attachDecisionPaths(
  timeline: unknown,
  detail: unknown,
  match: SanitizedMayhemMatch,
  bundle: SeedBundle,
  trace?: LiveDecisionTrace,
  vetoed = new Set<string>()
) {
  const frames = cnRecord(timeline) && Array.isArray(timeline.frames) ? timeline.frames : []
  const events = frames
    .flatMap((frame) => (cnRecord(frame) && Array.isArray(frame.events) ? frame.events : []))
    .filter(cnRecord)
  const purchases = events.filter((e) => e.type === 'ITEM_PURCHASED').length
  const roster =
    cnRecord(detail) && Array.isArray(detail.participants)
      ? detail.participants.filter(cnRecord)
      : []
  const validRoster =
    roster.length === 10 &&
    new Set(roster.map((p) => p.participantId)).size === 10 &&
    roster.every(
      (p) =>
        Number.isInteger(p.participantId) &&
        Number(p.participantId) > 0 &&
        Number(p.participantId) <= 10
    )
  const unknownCoreBranch = events.some(
    (e) =>
      isUnreliableCoreEvent(bundle, e) &&
      (!validRoster || !roster.some((p) => p.participantId === e.participantId))
  )
  const duration = match.gameDurationSec * 1000
  let fromEvents = 0,
    fromLive = 0,
    linked = 0,
    excluded = 0
  if (match.patch === bundle.meta.patch) {
    for (const player of match.participants) {
      const real = player.items.filter((id) => shopCore(bundle, id))
      if (!real.length || real.length !== new Set(real).size) continue
      const self =
        trace?.hero === player.championId &&
        match.participants.filter((p) => p.championId === trace.hero).length === 1
          ? trace
          : undefined
      const who = validRoster
        ? roster.find(
            (p) => p.teamId === player.teamId && String(p.championId) === player.championId
          )
        : undefined
      const mine = who ? events.filter((e) => e.participantId === who.participantId) : []
      const timed = (e: Record<string, unknown>) =>
        Number.isSafeInteger(e.timestamp) &&
        Number(e.timestamp) >= 0 &&
        Number(e.timestamp) <= duration
      const buys = mine.filter(
        (e) => e.type === 'ITEM_PURCHASED' && shopCore(bundle, String(e.itemId))
      )
      const key = player.teamId + ':' + player.championId
      const hasUnreliableTimeline =
        unknownCoreBranch ||
        mine.some((e) => isUnreliableCoreEvent(bundle, e)) ||
        buys.some((e) => !timed(e))
      if (vetoed.has(key) || (hasUnreliableTimeline && !self?.complete)) {
        vetoed.add(key)
        excluded++
        continue
      }
      const ordered = hasUnreliableTimeline
        ? []
        : buys
            .map((e) => ({ id: String(e.itemId), time: Number(e.timestamp) }))
            .sort((a, b) => a.time - b.time)
      const useLive =
        !ordered.length && Boolean(self?.complete) && Math.abs(self!.last * 1000 - duration) < 15000
      const items = useLive ? self!.items : ordered
      if (
        items.length !== real.length ||
        !real.every((id) => items.some((x) => x.id === id)) ||
        new Set(items.map((x) => x.time)).size !== items.length
      )
        continue
      const selected = mine.filter(
        (e) => e.type === 'AUGMENT_SELECTED' && timed(e) && Number.isSafeInteger(e.augmentId)
      )
      const picks: [string, number][] = []
      for (const id of player.augments) {
        const confirmed = selected.filter((x) => String(x.augmentId) === id)
        const inferred = self?.picks.find((x) => x.id === id)
        const t = confirmed.length === 1 ? Number(confirmed[0].timestamp) : inferred?.time
        // Exclude picks whose uncertainty window (7.5s for inferred/live) straddles a core purchase.
        const ambiguityMs = confirmed.length === 1 && !useLive ? 0 : 7500
        if (
          confirmed.length > 1 ||
          t === undefined ||
          t > duration ||
          items.some((i) => Math.abs(i.time - t) <= ambiguityMs)
        )
          continue
        picks.push([id, items.filter((i) => i.time < t).length])
      }
      player.decisionPath = {
        items: items.map((x) => x.id),
        picks: picks.sort((a, b) => a[1] - b[1])
      }
      if (useLive) fromLive++
      else fromEvents++
      linked += picks.length
    }
  }
  return {
    purchases,
    fromEvents,
    fromLive,
    linked,
    excluded,
    summary: `purchases=${purchases} ordered=${fromEvents} live=${fromLive} linked=${linked} excluded=${excluded}`
  }
}
