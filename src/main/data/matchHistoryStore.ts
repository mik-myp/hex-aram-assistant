import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { app } from 'electron'
import type { LocalMatchHistoryRecord, LocalMatchHistorySummary, SeedBundle } from '@shared/types'
import { MAX_HISTORY_RECORDS, parseLocalMatchHistory, parseLocalMatchHistoryRecord } from '@shared/matchHistorySchema'
import { buildMatchRecap, matchGoldenComboNames } from '../ai/matchRecap'
import { logDiag } from '../logger/diagLogger'

/** Local gameplay whitelist. Player identity never enters persistence or IPC. */
export interface LcuAuthoritativeMatchSnapshot {
  gameId?: string
  heroId: string
  gameCreationMs: number
  durationSec: number
  patch?: string
  finalLevel?: number
  pickedAugmentIds: string[]
  finalItemIds: string[]
  kills?: number
  deaths?: number
  assists?: number
  result: 'win' | 'loss' | 'unknown'
  allyHeroIds?: string[]
  enemyHeroIds?: string[]
}

let historyQueue: Promise<void> = Promise.resolve()

function enqueueHistory<T>(fn: () => Promise<T>): Promise<T> {
  const next = historyQueue.then(fn)
  historyQueue = next.then(() => {}, () => {})
  return next
}

function getHistoryPath(): string | null {
  if (typeof app?.getPath !== 'function') return null
  return join(app.getPath('userData'), 'match-history.json')
}

export function summarizeMatchHistoryRecords(
  records: LocalMatchHistoryRecord[],
  bundle?: SeedBundle | null,
  favoriteAugmentIds: readonly string[] = []
): LocalMatchHistorySummary {
  const heroStats = new Map<string, { count: number; wins: number; decided: number }>()
  const augStats = new Map<string, { count: number; wins: number; decided: number }>()
  let wins = 0
  let losses = 0

  for (const r of records) {
    const isWin = r.result === 'win'
    const isLoss = r.result === 'loss'
    const isDecided = isWin || isLoss
    if (isWin) wins++
    if (isLoss) losses++

    if (r.heroId) {
      const cur = heroStats.get(r.heroId) ?? { count: 0, wins: 0, decided: 0 }
      cur.count++
      if (isWin) cur.wins++
      if (isDecided) cur.decided++
      heroStats.set(r.heroId, cur)
    }
    for (const aid of new Set(r.pickedAugmentIds)) {
      const cur = augStats.get(aid) ?? { count: 0, wins: 0, decided: 0 }
      cur.count++
      if (isWin) cur.wins++
      if (isDecided) cur.decided++
      augStats.set(aid, cur)
    }
  }

  const topHeroes = [...heroStats.entries()]
    .sort((a, b) => b[1].count - a[1].count)
    .slice(0, 6)
    .map(([heroId, st]) => ({ heroId, ...st }))

  const topAugments = [...augStats.entries()]
    .sort((a, b) => b[1].count - a[1].count)
    .slice(0, 8)
    .map(([augmentId, st]) => ({ augmentId, ...st }))

  return {
    totalMatches: records.length,
    wins,
    losses,
    decidedMatches: wins + losses,
    records,
    topHeroes,
    topAugments,
    recapsById: Object.fromEntries(records.map(record => [record.id, buildMatchRecap(record, bundle, favoriteAugmentIds)])),
    availablePatches: [...new Set(records.flatMap(record => record.patch ? [record.patch] : []))]
      .sort((a, b) => b.localeCompare(a, 'en', { numeric: true })),
    wishlistStats: [...new Set(favoriteAugmentIds)].flatMap(augmentId => {
      const stats = augStats.get(augmentId)
      return stats ? [{ augmentId, ...stats }] : []
    }).sort((a, b) => b.count - a.count)
  }
}

async function readHistoryUnlocked(): Promise<LocalMatchHistoryRecord[]> {
  const p = getHistoryPath()
  if (!p || !existsSync(p)) return []
  try {
    if ((await stat(p)).size > 4 * 1024 * 1024) {
      logDiag('HISTORY', 'Local history exceeded the size limit; skipped')
      return []
    }
    const parsed = JSON.parse(await readFile(p, 'utf-8')) as unknown
    return parseLocalMatchHistory(parsed)
  } catch {
    logDiag('HISTORY', 'Local history unavailable or invalid; using empty history')
    return []
  }
}

export function readLocalMatchHistory(): Promise<LocalMatchHistoryRecord[]> {
  return enqueueHistory(() => readHistoryUnlocked())
}

export async function getLocalMatchHistorySummary(
  bundle?: SeedBundle | null, favoriteAugmentIds: readonly string[] = []
): Promise<LocalMatchHistorySummary> {
  const records = await readLocalMatchHistory()
  return summarizeMatchHistoryRecords(records, bundle, favoriteAugmentIds)
}

export function clearLocalMatchHistory(): Promise<LocalMatchHistorySummary> {
  return enqueueHistory(async () => {
    const p = getHistoryPath()
    if (p && existsSync(p)) {
      await rm(p, { force: true }).catch(() => {})
    }
    return summarizeMatchHistoryRecords([])
  })
}

const validId = (id: unknown): id is string => typeof id === 'string' && /^[1-9]\d{0,6}$/.test(id)
const validNumber = (value: unknown, min: number, max: number): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max

/** Resolve all exact matches before consuming any legacy time-window candidates. */
export function reconcileMatchHistoryRecords(
  records: readonly LocalMatchHistoryRecord[], snapshots: readonly LcuAuthoritativeMatchSnapshot[], bundle?: SeedBundle | null
): { records: LocalMatchHistoryRecord[]; updatedCount: number } {
  const safe = snapshots.filter(s => (s.gameId === undefined || typeof s.gameId === 'string' && /^[1-9]\d{0,19}$/.test(s.gameId)) &&
    validId(s.heroId) && validNumber(s.gameCreationMs, 1, 8_640_000_000_000_000) && validNumber(s.durationSec, 1, 21_600))
  const matches = new Map<number, LcuAuthoritativeMatchSnapshot>()
  const claimedGameIds = new Set(records.flatMap(record => record.verifiedByLcu && record.gameId ? [record.gameId] : []))
  const usedSnapshots = new Set<LcuAuthoritativeMatchSnapshot>()
  for (const [index, record] of records.entries()) {
    if (record.verifiedByLcu && record.result !== 'unknown' || !record.gameId) continue
    const isUnresolvedVerifiedRecord = record.verifiedByLcu && record.result === 'unknown'
    const hit = safe.find(s => s.gameId !== undefined && !usedSnapshots.has(s) &&
      (!claimedGameIds.has(s.gameId) || isUnresolvedVerifiedRecord && s.gameId === record.gameId) &&
      s.gameId === record.gameId && (!record.heroId || record.heroId === s.heroId))
    if (hit) { matches.set(index, hit); usedSnapshots.add(hit); claimedGameIds.add(hit.gameId!) }
  }
  const candidates = safe.flatMap(s => usedSnapshots.has(s) || s.gameId !== undefined && claimedGameIds.has(s.gameId) ? [] : records.flatMap((r, index) => {
    if (r.verifiedByLcu && r.result !== 'unknown' || r.gameId || r.heroId !== s.heroId) return []
    const durationDelta = Math.abs(r.durationSec - s.durationSec)
    if (durationDelta > 120) return []
    const signedDelta = Date.parse(r.endedAt) - (s.gameCreationMs + s.durationSec * 1000)
    const delta = Math.abs(signedDelta)
    const hasBothKda = (['kills', 'deaths', 'assists'] as const).every(key => r[key] !== undefined && s[key] !== undefined)
    const kdaCompatible = !hasBothKda || (r.kills! <= s.kills! + 2 && r.deaths! <= s.deaths! + 2 &&
      r.assists! <= s.assists! + 2 && r.kills! >= s.kills! - 2)
    const longLoading = signedDelta > 180_000 && signedDelta <= 480_000 &&
      r.durationSec >= 180 && durationDelta <= 30 && kdaCompatible
    return delta <= 180_000 || longLoading ? [{ index, snapshot: s, delta, durationDelta }] : []
  })).sort((a, b) => a.durationDelta - b.durationDelta || a.delta - b.delta)
  for (const candidate of candidates) {
    if (matches.has(candidate.index) || usedSnapshots.has(candidate.snapshot) ||
        candidate.snapshot.gameId !== undefined && claimedGameIds.has(candidate.snapshot.gameId)) continue
    matches.set(candidate.index, candidate.snapshot)
    usedSnapshots.add(candidate.snapshot)
    if (candidate.snapshot.gameId !== undefined) claimedGameIds.add(candidate.snapshot.gameId)
  }
  const next = records.map((record, index) => {
    const s = matches.get(index)
    if (!s) return record
    const picked = [...new Set(s.pickedAugmentIds.filter(validId))].slice(0, 6)
    const items = s.finalItemIds.filter(validId).slice(0, 6)
    const changedPicks = picked.length > 0 && JSON.stringify(picked) !== JSON.stringify(record.pickedAugmentIds)
    const updated = { ...record, ...(s.gameId ? { gameId: s.gameId } : {}) }
    if (picked.length) updated.pickedAugmentIds = picked
    if (items.length) updated.finalItemIds = items
    if (s.result === 'win' || s.result === 'loss') updated.result = s.result
    updated.verifiedByLcu = updated.result === 'win' || updated.result === 'loss'
    for (const key of ['kills', 'deaths', 'assists'] as const) {
      if (validNumber(s[key], 0, 1000)) updated[key] = s[key]
    }
    if (validNumber(s.finalLevel, 1, 30)) updated.finalLevel = s.finalLevel
    updated.durationSec = s.durationSec
    if (typeof s.patch === 'string' && /^\d{2}\.\d{1,2}$/.test(s.patch)) updated.patch = s.patch
    for (const key of ['allyHeroIds', 'enemyHeroIds'] as const) {
      if (!record[key]?.length && s[key]?.length === 5 && s[key].every(validId)) updated[key] = [...s[key]]
    }
    if (changedPicks && bundle) updated.goldenComboNames = matchGoldenComboNames(picked, bundle)
    const clean = parseLocalMatchHistoryRecord(updated)
    return clean && JSON.stringify(clean) !== JSON.stringify(record) ? clean : record
  })
  return { records: next, updatedCount: next.filter((record, index) => record !== records[index]).length }
}

async function writeHistoryUnlocked(
  path: string, records: readonly LocalMatchHistoryRecord[], shouldApply: () => boolean = () => true
): Promise<boolean> {
  const temporary = `${path}.tmp`
  await mkdir(dirname(path), { recursive: true })
  if (!shouldApply()) return false
  await writeFile(temporary, JSON.stringify(records, null, 2), 'utf-8')
  if (!shouldApply()) { await rm(temporary, { force: true }); return false }
  await rename(temporary, path)
  return true
}

export function reconcileLocalMatchHistory(
  snapshots: readonly LcuAuthoritativeMatchSnapshot[], bundle?: SeedBundle | null, shouldApply: () => boolean = () => true
): Promise<number> {
  return enqueueHistory(async () => {
    const path = getHistoryPath()
    if (!path || !shouldApply()) return 0
    try {
      const existing = await readHistoryUnlocked()
      if (!shouldApply()) return 0
      const result = reconcileMatchHistoryRecords(existing, snapshots, bundle)
      return result.updatedCount && shouldApply() && await writeHistoryUnlocked(path, result.records, shouldApply)
        ? result.updatedCount : 0
    } catch {
      logDiag('HISTORY', 'Failed to reconcile local match history')
      return 0
    }
  })
}

export function appendLocalMatchRecord(
  record: Omit<LocalMatchHistoryRecord, 'id' | 'endedAt'>
): Promise<boolean> {
  return enqueueHistory(async () => {
    const p = getHistoryPath()
    if (!p || !record.heroId) return false
    if (
      record.durationSec < 60 &&
      record.pickedAugmentIds.length === 0 &&
      record.finalItemIds.length === 0
    ) {
      return false
    }

    try {
      const existing = await readHistoryUnlocked()
      const entry = parseLocalMatchHistoryRecord({
        ...record,
        id: `${Date.now()}-${record.heroId}`,
        endedAt: new Date().toISOString()
      })
      if (!entry) return false
      const next = [entry, ...existing].slice(0, MAX_HISTORY_RECORDS)
      await writeHistoryUnlocked(p, next)
      logDiag(
        'HISTORY',
        `Recorded local match: hero=${entry.heroId}, lv=${entry.finalLevel}, augs=${entry.pickedAugmentIds.length}, dur=${entry.durationSec}s`
      )
      return true
    } catch {
      logDiag('HISTORY', 'Failed to persist local match history')
      return false
    }
  })
}
