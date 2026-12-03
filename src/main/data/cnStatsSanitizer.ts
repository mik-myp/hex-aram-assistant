import { createHash } from 'node:crypto'
import type { SanitizedMayhemMatch, SanitizedParticipant } from '@shared/cnStatsTypes'
import { cnId, cnMatchFingerprintInput, cnRecord, parseSanitizedMatch } from '@shared/cnStatsSchema'

function positiveId(value: unknown): string | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && cnId(String(value)) ? String(value) : null
}

function participant(raw: unknown): SanitizedParticipant | null {
  if (!cnRecord(raw) || !cnRecord(raw.stats) || typeof raw.stats.win !== 'boolean' ||
    (raw.teamId !== 100 && raw.teamId !== 200)) return null
  const championId = positiveId(raw.championId), s1 = positiveId(raw.spell1Id), s2 = positiveId(raw.spell2Id)
  if (!championId || !s1 || !s2) return null
  const items: string[] = [], augments: string[] = []
  for (let i = 0; i < 6; i++) {
    const item = raw.stats[`item${i}`], augment = raw.stats[`playerAugment${i + 1}`]
    if (typeof item !== 'number' || !Number.isSafeInteger(item) || item < 0 ||
      typeof augment !== 'number' || !Number.isSafeInteger(augment) || augment < 0) return null
    if (item > 0) { const id = positiveId(item); if (!id) return null; items.push(id) }
    if (augment > 0) { const id = positiveId(augment); if (!id) return null; augments.push(id) }
  }
  return { teamId: raw.teamId, championId, win: raw.stats.win,
    spells: [s1, s2].sort((a, b) => Number(a) - Number(b)) as [string, string], items, augments }
}

/** Whitelist construction only: neither gameId nor identity fields ever enter the result or hash. */
export function sanitizeLcuMatchDetail(raw: unknown): SanitizedMayhemMatch | null {
  if (!cnRecord(raw) || raw.queueId !== 2400 || raw.gameMode !== 'KIWI' || raw.mapId !== 12 ||
    typeof raw.gameDuration !== 'number' || !Number.isSafeInteger(raw.gameDuration) ||
    raw.gameDuration < 300 || raw.gameDuration > 7200 || typeof raw.gameVersion !== 'string' ||
    typeof raw.gameCreation !== 'number' || !Number.isSafeInteger(raw.gameCreation) || raw.gameCreation <= 0 ||
    !Array.isArray(raw.participants) || raw.participants.length !== 10) return null
  const patch = /^(\d{2}\.\d{1,2})(?:\.|$)/.exec(raw.gameVersion)?.[1]
  const players = raw.participants.map(participant)
  if (!patch || players.some(p => p === null)) return null
  const data = { schemaVersion: 1 as const, patch, queueId: 2400 as const, gameMode: 'KIWI' as const,
    mapId: 12 as const, gameDurationSec: raw.gameDuration, gameCreationBucket: Math.floor(raw.gameCreation / 300_000),
    participants: players as SanitizedParticipant[] }
  return parseSanitizedMatch({ ...data, matchHash: createHash('sha256').update(cnMatchFingerprintInput(data)).digest('hex') })
}
