import { createHash, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import type { Match, Participant } from './types.ts'

const catalog: { patch: string } = JSON.parse(
  readFileSync(new URL('../data/item-catalog.json', import.meta.url), 'utf8')
)
export const CATALOG_PATCH = catalog.patch
export const isValidPatch = (patch: string): boolean => /^[1-9]\d\.(?:0|[1-9]\d?)$/.test(patch)

/** Admission follows the standalone catalog; explicit references take precedence over the environment. */
export function isAcceptedPatch(
  patch: string,
  referencePatch = process.env.CN_STATS_REFERENCE_PATCH ?? CATALOG_PATCH
): boolean {
  if (!isValidPatch(patch) || !isValidPatch(referencePatch)) return false
  const [major, minor] = patch.split('.').map(Number)
  const [referenceMajor, referenceMinor] = referencePatch.split('.').map(Number)
  return (
    (major === referenceMajor &&
      minor >= Math.max(0, referenceMinor - 2) &&
      minor <= referenceMinor + 1) ||
    (referenceMinor >= 20 && major === referenceMajor + 1 && (minor === 1 || minor === 2))
  )
}

const record = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === 'object' && !Array.isArray(v)
const id = (v: unknown): v is string => typeof v === 'string' && /^[1-9]\d{0,6}$/.test(v)
const keys = (v: Record<string, unknown>, fields: string[]) =>
  Object.keys(v).length === fields.length && fields.every((k) => Object.hasOwn(v, k))
const ids = (v: unknown, max: number): v is string[] =>
  Array.isArray(v) && v.length <= max && v.every(id)
function validDecisionPath(value: unknown, items: string[], augments: string[]): boolean {
  if (
    !record(value) ||
    !keys(value, ['items', 'picks']) ||
    !ids(value.items, 6) ||
    !value.items.length ||
    new Set(value.items).size !== value.items.length ||
    !value.items.every((itemId) => items.includes(itemId)) ||
    !Array.isArray(value.picks) ||
    value.picks.length > 6
  )
    return false
  const seen = new Set<string>()
  const size = value.items.length
  let position = 0
  for (const row of value.picks) {
    if (
      !Array.isArray(row) ||
      row.length !== 2 ||
      !id(row[0]) ||
      !augments.includes(row[0]) ||
      seen.has(row[0]) ||
      typeof row[1] !== 'number' ||
      !Number.isSafeInteger(row[1]) ||
      row[1] < position ||
      row[1] > size
    )
      return false
    seen.add(row[0])
    position = row[1]
  }
  return true
}
function participant(v: unknown): v is Participant {
  return (
    record(v) &&
    keys(v, [
      'teamId',
      'championId',
      'win',
      'spells',
      'items',
      'augments',
      ...(Object.hasOwn(v, 'skillOrder') ? ['skillOrder'] : []),
      ...(Object.hasOwn(v, 'decisionPath') ? ['decisionPath'] : [])
    ]) &&
    (!Object.hasOwn(v, 'skillOrder') ||
      (typeof v.skillOrder === 'string' &&
        ['QWE', 'QEW', 'WQE', 'WEQ', 'EQW', 'EWQ'].includes(v.skillOrder))) &&
    (v.teamId === 100 || v.teamId === 200) &&
    id(v.championId) &&
    typeof v.win === 'boolean' &&
    ids(v.spells, 2) &&
    v.spells.length === 2 &&
    ids(v.items, 6) &&
    ids(v.augments, 6) &&
    new Set(v.augments).size === v.augments.length &&
    (!Object.hasOwn(v, 'decisionPath') || validDecisionPath(v.decisionPath, v.items, v.augments))
  )
}
export function matchHash(match: Omit<Match, 'matchHash'>): string {
  const rows = match.participants
    .map((p) =>
      [
        p.teamId,
        p.championId,
        Number(p.win),
        [...p.spells].sort().join('+'),
        [...p.items].sort().join(','),
        p.augments.join(',')
      ].join('|')
    )
    .sort()
  return createHash('sha256')
    .update(
      [`v1|${match.patch}|${match.gameDurationSec}|${match.gameCreationBucket}`, ...rows].join('\n')
    )
    .digest('hex')
}
export function validateMatch(v: unknown, referencePatch?: string): Match | null {
  if (
    !record(v) ||
    !keys(v, [
      'schemaVersion',
      'matchHash',
      'patch',
      'queueId',
      'gameMode',
      'mapId',
      'gameDurationSec',
      'gameCreationBucket',
      'participants'
    ]) ||
    v.schemaVersion !== 1 ||
    v.queueId !== 2400 ||
    v.gameMode !== 'KIWI' ||
    v.mapId !== 12 ||
    typeof v.patch !== 'string' ||
    !isAcceptedPatch(v.patch, referencePatch) ||
    typeof v.matchHash !== 'string' ||
    !/^[a-f0-9]{64}$/.test(v.matchHash) ||
    typeof v.gameDurationSec !== 'number' ||
    !Number.isSafeInteger(v.gameDurationSec) ||
    v.gameDurationSec < 300 ||
    v.gameDurationSec > 7200 ||
    typeof v.gameCreationBucket !== 'number' ||
    !Number.isSafeInteger(v.gameCreationBucket) ||
    v.gameCreationBucket <= 0 ||
    v.gameCreationBucket > 100_000_000 ||
    !Array.isArray(v.participants) ||
    v.participants.length !== 10 ||
    !v.participants.every(participant)
  )
    return null
  const a = v.participants.filter((p) => p.teamId === 100),
    b = v.participants.filter((p) => p.teamId === 200)
  if (
    a.length !== 5 ||
    b.length !== 5 ||
    a[0].win === b[0].win ||
    [a, b].some(
      (team) =>
        team.some((p) => p.win !== team[0].win) || new Set(team.map((p) => p.championId)).size !== 5
    ) ||
    v.participants.filter((p) => p.augments.length > 0).length < 8
  )
    return null
  const match = v as unknown as Match
  return timingSafeEqual(Buffer.from(matchHash(match), 'hex'), Buffer.from(match.matchHash, 'hex'))
    ? match
    : null
}
