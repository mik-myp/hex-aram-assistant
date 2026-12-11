import { cnRecord } from '@shared/cnStatsSchema'
import type { LcuAuthoritativeMatchSnapshot } from './matchHistoryStore'

export interface LcuLocalIdentity { puuid?: string; summonerId?: string; accountId?: string }
const numericId = (v: unknown): string | undefined =>
  (typeof v === 'string' && /^[1-9]\d{0,19}$/.test(v) ||
    typeof v === 'number' && Number.isSafeInteger(v) && v > 0) ? String(v) : undefined
const gameplayId = (v: unknown): string | undefined => {
  const id = numericId(v)
  return id && id.length <= 7 ? id : undefined
}
const bounded = (v: unknown, min: number, max: number): number | undefined =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max ? v : undefined
const rows = (v: unknown): Record<string, unknown>[] => Array.isArray(v) ? v.filter(cnRecord) : []
const augmentKeys = Array.from({ length: 6 }, (_, i) => `playerAugment${i + 1}`)

/** Single-scan memory only; never persisted or logged. */
export function readLcuLocalIdentity(raw: unknown): LcuLocalIdentity | null {
  if (!cnRecord(raw)) return null
  const puuid = typeof raw.puuid === 'string' && raw.puuid.length > 0 && raw.puuid.length <= 128 ? raw.puuid : undefined
  const summonerId = numericId(raw.summonerId), accountId = numericId(raw.accountId)
  return puuid || summonerId || accountId ? { puuid, summonerId, accountId } : null
}

function locateSummaryPlayer(
  players: Record<string, unknown>[], summary: Record<string, unknown> | null
): Record<string, unknown> | null {
  if (!Array.isArray(summary?.participants) || summary.participants.length !== 1 || !cnRecord(summary.participants[0])) return null
  const me = summary.participants[0], participantId = numericId(me.participantId)
  const byId = participantId ? players.filter(p => numericId(p.participantId) === participantId) : []
  if (byId.length) return byId.length === 1 ? byId[0] : null
  if (!gameplayId(me.championId) || (me.teamId !== 100 && me.teamId !== 200)) return null
  const hits = players.filter(p => gameplayId(p.championId) === gameplayId(me.championId) && p.teamId === me.teamId)
  return hits.length === 1 ? hits[0] : null
}

function locatePlayer(
  detail: Record<string, unknown>, summary: Record<string, unknown> | null, identity: LcuLocalIdentity | null
): Record<string, unknown> | null {
  const players = rows(detail.participants)
  for (const key of ['puuid', 'summonerId', 'accountId'] as const) {
    if (!identity?.[key]) continue
    const ids = new Set(rows(detail.participantIdentities).filter(item => {
      const nested = cnRecord(item.player) ? readLcuLocalIdentity(item.player) : null
      return (nested?.[key] ?? readLcuLocalIdentity(item)?.[key]) === identity[key]
    }).map(item => numericId(item.participantId)).filter(id => id !== undefined))
    if (ids.size > 1) return null
    if (ids.size === 1) {
      const hits = players.filter(p => { const id = numericId(p.participantId); return id !== undefined && ids.has(id) })
      return hits.length === 1 ? hits[0] : null
    }
  }
  return locateSummaryPlayer(players, summary)
}

/** Explicit gameplay projection: no raw LCU object or identity can escape this boundary. */
export function extractLcuAuthoritativeMatch(
  detailRaw: unknown, summaryRaw: unknown, identity: LcuLocalIdentity | null
): LcuAuthoritativeMatchSnapshot | null {
  if (!cnRecord(detailRaw) || detailRaw.queueId !== 2400 || detailRaw.gameMode !== 'KIWI' || detailRaw.mapId !== 12) return null
  const gameId = numericId(detailRaw.gameId), gameCreationMs = bounded(detailRaw.gameCreation, 1, 8_640_000_000_000_000)
  const durationSec = bounded(detailRaw.gameDuration, 1, 21_600)
  if (!gameId || !gameCreationMs || !durationSec) return null
  const summary = cnRecord(summaryRaw) && (!summaryRaw.gameId || numericId(summaryRaw.gameId) === gameId) ? summaryRaw : null
  const player = locatePlayer(detailRaw, summary, identity)
  if (!player || !gameplayId(player.championId) || (player.teamId !== 100 && player.teamId !== 200)) return null
  const stats = cnRecord(player.stats) ? player.stats : {}
  const summaryPlayer = rows(summary?.participants).length === 1 ? rows(summary?.participants)[0] : null
  const samePlayer = locateSummaryPlayer(rows(detailRaw.participants), summary) === player
  const summaryStats = samePlayer && summaryPlayer && cnRecord(summaryPlayer.stats) ? summaryPlayer.stats : null
  const augmentStats = augmentKeys.some(key => stats[key] !== undefined) ? stats :
    summaryStats && augmentKeys.every(key => bounded(summaryStats[key], 0, 9_999_999) !== undefined) ? summaryStats : {}
  const pickedAugmentIds = [...new Set(augmentKeys.flatMap(key => gameplayId(augmentStats[key]) ?? []))]
  const finalItemIds = Array.from({ length: 6 }, (_, i) => gameplayId(stats[`item${i}`])).filter((v): v is string => !!v)
  const snapshot: LcuAuthoritativeMatchSnapshot = {
    gameId, heroId: gameplayId(player.championId)!, gameCreationMs, durationSec, pickedAugmentIds, finalItemIds,
    result: stats.win === true ? 'win' : stats.win === false ? 'loss' : 'unknown',
    patch: typeof detailRaw.gameVersion === 'string' ? /^(\d{2}\.\d{1,2})(?:\.|$)/.exec(detailRaw.gameVersion)?.[1] : undefined,
    finalLevel: bounded(stats.champLevel, 1, 30), kills: bounded(stats.kills, 0, 1000),
    deaths: bounded(stats.deaths, 0, 1000), assists: bounded(stats.assists, 0, 1000)
  }
  const roster = rows(detailRaw.participants)
  if (roster.length === 10 && roster.every(p => gameplayId(p.championId) && (p.teamId === 100 || p.teamId === 200))) {
    const allies = roster.filter(p => p.teamId === player.teamId), enemies = roster.filter(p => p.teamId !== player.teamId)
    if (allies.length === 5 && enemies.length === 5) {
      snapshot.allyHeroIds = allies.map(p => gameplayId(p.championId)!)
      snapshot.enemyHeroIds = enemies.map(p => gameplayId(p.championId)!)
    }
  }
  return snapshot
}
