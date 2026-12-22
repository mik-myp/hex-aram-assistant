import { createHash } from 'node:crypto'
import type { SanitizedMayhemMatch, SanitizedParticipant, SkillOrder } from '@shared/cnStatsTypes'
import { cnId, cnMatchFingerprintInput, cnRecord, parseSanitizedMatch } from '@shared/cnStatsSchema'

function positiveId(value: unknown): string | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && cnId(String(value))
    ? String(value)
    : null
}

function participant(raw: unknown): SanitizedParticipant | null {
  if (
    !cnRecord(raw) ||
    !cnRecord(raw.stats) ||
    typeof raw.stats.win !== 'boolean' ||
    (raw.teamId !== 100 && raw.teamId !== 200)
  )
    return null
  const championId = positiveId(raw.championId),
    s1 = positiveId(raw.spell1Id),
    s2 = positiveId(raw.spell2Id)
  if (!championId || !s1 || !s2) return null
  const items: string[] = [],
    augments: string[] = []
  let augmentGap = false
  for (let i = 0; i < 6; i++) {
    const item = raw.stats[`item${i}`],
      augment = raw.stats[`playerAugment${i + 1}`]
    if (
      typeof item !== 'number' ||
      !Number.isSafeInteger(item) ||
      item < 0 ||
      typeof augment !== 'number' ||
      !Number.isSafeInteger(augment) ||
      augment < 0
    )
      return null
    if (item > 0) {
      const id = positiveId(item)
      if (!id) return null
      items.push(id)
    }
    if (augment > 0) {
      if (augmentGap) return null
      const id = positiveId(augment)
      if (!id) return null
      augments.push(id)
    } else augmentGap = true
  }
  return {
    teamId: raw.teamId,
    championId,
    win: raw.stats.win,
    spells: [s1, s2].sort((a, b) => Number(a) - Number(b)) as [string, string],
    items,
    augments
  }
}

export type SkillTimelineDiagStatus =
  | 'ok'
  | 'null'
  | 'not-object'
  | 'no-frames'
  | 'empty-frames'
  | 'no-events'
  | 'no-skill-events'
  | 'bad-participants'
  | 'incomplete-slots'

export interface SkillTimelineDiagnostic {
  status: SkillTimelineDiagStatus
  frames: number
  events: number
  skillEvents: number
  matched: number
  levelUpTypes: string[]
  eventTypes: string[]
}

const SAFE_ENUM_TOKEN = /^[A-Z0-9_]{2,32}$/

function collectSafeTokens(values: unknown[], limit: number): string[] {
  const seen = new Set<string>()
  for (const value of values) {
    if (typeof value === 'string' && SAFE_ENUM_TOKEN.test(value)) {
      seen.add(value)
      if (seen.size >= limit) break
    }
  }
  return [...seen]
}

export function formatSkillTimelineDiagnostic(diag: SkillTimelineDiagnostic): string {
  const lut = diag.levelUpTypes.length ? diag.levelUpTypes.join(',') : '-'
  const ev = diag.eventTypes.length ? diag.eventTypes.join(',') : '-'
  return `status=${diag.status} frames=${diag.frames} events=${diag.events} skillEvents=${diag.skillEvents} matched=${diag.matched}/10 lut=${lut} types=${ev}`
}

export function inspectLcuSkillOrderTimeline(
  timeline: unknown,
  detail: unknown
): { orders: Record<string, SkillOrder>; diagnostic: SkillTimelineDiagnostic } {
  const emptyDiag = (
    status: SkillTimelineDiagStatus,
    partial: Partial<SkillTimelineDiagnostic> = {}
  ): { orders: Record<string, SkillOrder>; diagnostic: SkillTimelineDiagnostic } => ({
    orders: {},
    diagnostic: {
      status,
      frames: 0,
      events: 0,
      skillEvents: 0,
      matched: 0,
      levelUpTypes: [],
      eventTypes: [],
      ...partial
    }
  })

  if (timeline === null || timeline === undefined) return emptyDiag('null')
  if (!cnRecord(timeline)) return emptyDiag('not-object')
  if (!Array.isArray(timeline.frames)) return emptyDiag('no-frames')
  if (timeline.frames.length === 0) return emptyDiag('empty-frames')
  if (!cnRecord(detail) || !Array.isArray(detail.participants) || detail.participants.length !== 10)
    return emptyDiag('bad-participants', { frames: timeline.frames.length })

  const rawEvents = timeline.frames
    .flatMap((frame) => (cnRecord(frame) && Array.isArray(frame.events) ? frame.events : []))
    .filter(cnRecord)
  if (rawEvents.length === 0) {
    return emptyDiag('no-events', { frames: timeline.frames.length })
  }

  const allSkillEvents = rawEvents.filter((event) => event.type === 'SKILL_LEVEL_UP')
  const levelUpTypes = collectSafeTokens(
    allSkillEvents.map((event) => event.levelUpType),
    4
  )
  const eventTypes = collectSafeTokens(
    rawEvents.map((event) => event.type),
    4
  )

  const events = allSkillEvents
    .filter(
      (event) =>
        event.levelUpType === 'NORMAL' &&
        Number.isInteger(event.participantId) &&
        Number.isInteger(event.skillSlot) &&
        Number(event.skillSlot) >= 1 &&
        Number(event.skillSlot) <= 4 &&
        typeof event.timestamp === 'number' &&
        Number.isFinite(event.timestamp)
    )
    .sort((left, right) => Number(left.timestamp) - Number(right.timestamp))

  if (events.length === 0) {
    return emptyDiag('no-skill-events', {
      frames: timeline.frames.length,
      events: rawEvents.length,
      skillEvents: allSkillEvents.length,
      levelUpTypes,
      eventTypes
    })
  }

  const result: Record<string, SkillOrder> = {}
  const participantIds = detail.participants.filter(cnRecord).map((player) => player.participantId)
  if (
    new Set(participantIds).size !== 10 ||
    participantIds.some(
      (value) => !Number.isInteger(value) || Number(value) < 1 || Number(value) > 10
    )
  ) {
    return emptyDiag('bad-participants', {
      frames: timeline.frames.length,
      events: rawEvents.length,
      skillEvents: allSkillEvents.length,
      levelUpTypes,
      eventTypes
    })
  }

  for (const player of detail.participants) {
    if (!cnRecord(player) || (player.teamId !== 100 && player.teamId !== 200)) continue
    const heroId = positiveId(player.championId)
    const levels = events.filter((event) => event.participantId === player.participantId)
    if (!heroId || levels.length < 4) continue
    const counts = [1, 2, 3].map((slot) => ({
      slot,
      count: levels.filter((event) => event.skillSlot === slot).length,
      last: levels.reduce((latest, event, index) => (event.skillSlot === slot ? index : latest), -1)
    }))
    if (counts.some((row) => row.count === 0)) continue
    counts.sort((left, right) => right.count - left.count || left.last - right.last)
    result[`${player.teamId}:${heroId}`] = counts
      .map((row) => 'QWE'[row.slot - 1])
      .join('') as SkillOrder
  }
  const matched = Object.keys(result).length
  return {
    orders: result,
    diagnostic: {
      status: matched > 0 ? 'ok' : 'incomplete-slots',
      frames: timeline.frames.length,
      events: rawEvents.length,
      skillEvents: allSkillEvents.length,
      matched,
      levelUpTypes,
      eventTypes
    }
  }
}

export function extractLcuSkillOrders(
  timeline: unknown,
  detail: unknown
): Record<string, SkillOrder> {
  return inspectLcuSkillOrderTimeline(timeline, detail).orders
}

/** Whitelist construction only: neither gameId nor identity fields ever enter the result or hash. */
export function sanitizeLcuMatchDetail(raw: unknown): SanitizedMayhemMatch | null {
  if (
    !cnRecord(raw) ||
    raw.queueId !== 2400 ||
    raw.gameMode !== 'KIWI' ||
    raw.mapId !== 12 ||
    typeof raw.gameDuration !== 'number' ||
    !Number.isSafeInteger(raw.gameDuration) ||
    raw.gameDuration < 300 ||
    raw.gameDuration > 7200 ||
    typeof raw.gameVersion !== 'string' ||
    typeof raw.gameCreation !== 'number' ||
    !Number.isSafeInteger(raw.gameCreation) ||
    raw.gameCreation <= 0 ||
    !Array.isArray(raw.participants) ||
    raw.participants.length !== 10
  )
    return null
  const patch = /^(\d{2}\.\d{1,2})(?:\.|$)/.exec(raw.gameVersion)?.[1]
  const players = raw.participants.map(participant)
  if (!patch || players.some((p) => p === null)) return null
  const data = {
    schemaVersion: 1 as const,
    patch,
    queueId: 2400 as const,
    gameMode: 'KIWI' as const,
    mapId: 12 as const,
    gameDurationSec: raw.gameDuration,
    gameCreationBucket: Math.floor(raw.gameCreation / 300_000),
    participants: players as SanitizedParticipant[]
  }
  return parseSanitizedMatch({
    ...data,
    matchHash: createHash('sha256').update(cnMatchFingerprintInput(data)).digest('hex')
  })
}
