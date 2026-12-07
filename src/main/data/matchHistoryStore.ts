import { existsSync } from 'node:fs'
import { mkdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { app } from 'electron'
import type { LocalMatchHistoryRecord, LocalMatchHistorySummary, SeedBundle } from '@shared/types'
import { MAX_HISTORY_RECORDS, parseLocalMatchHistory, parseLocalMatchHistoryRecord } from '@shared/matchHistorySchema'
import { buildMatchRecap } from '../ai/matchRecap'
import { logDiag } from '../logger/diagLogger'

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
      const tmpPath = `${p}.tmp`
      await mkdir(dirname(p), { recursive: true })
      await writeFile(tmpPath, JSON.stringify(next, null, 2), 'utf-8')
      await rename(tmpPath, p)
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
