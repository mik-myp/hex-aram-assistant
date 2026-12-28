import { readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { CATALOG_PATCH, selectActivePatch } from './aggregator.ts'
import { latestPatches } from './db.ts'
import { listDiagnosticGroups, queryDiagnosticAnalytics } from './diagnosticsArchive.ts'
import { queryUsageTelemetrySummary } from './telemetry.ts'

// Keep admin reads on .v3 (never synchronously parsing multi-MB .v4 heroDecisions into the 64MB heap).
export function adminStatsPaths(outDir: string, patch: string, joinPath = join) {
  if (!/^\d{2}\.\d{1,2}$/.test(patch)) return { summary: [], overlay: [], adminMeta: [] }
  return {
    summary: [joinPath(outDir, patch, 'summary.json'), joinPath(outDir, 'summary.json')],
    adminMeta: [joinPath(outDir, patch, 'admin-meta.json')],
    overlay: [
      ...['cn-overlay.json.v3', 'cn-overlay.json'].map((name) => joinPath(outDir, patch, name)),
      ...['latest.json.v3', 'latest.json'].map((name) => joinPath(outDir, name))
    ]
  }
}

function readPatchData(paths: string[], targetPatch: string): Record<string, unknown> | null {
  for (const path of paths) {
    try {
      const data = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>
      if (data?.patch === targetPatch) return data
    } catch {}
  }
  return null
}

export function buildAdminOverview(
  db: DatabaseSync,
  dbPath: string,
  days = 14,
  minLatestMatches?: number
) {
  const patches = latestPatches(db, undefined, minLatestMatches).map((patch) => ({
    patch,
    matchesCount: Number(
      (
        db.prepare('SELECT count(*) AS n FROM matches WHERE patch=?').get(patch) as
          | { n: number }
          | undefined
      )?.n ?? 0
    )
  }))
  const active = selectActivePatch(patches, minLatestMatches)
  const totalMatches = Number(
    (db.prepare('SELECT count(*) AS n FROM matches').get() as { n: number } | undefined)?.n ?? 0
  )
  const telemetry = queryUsageTelemetrySummary(db, days)
  const diagnostics = listDiagnosticGroups(db, { limit: 10 })
  const diagnosticsAnalytics = queryDiagnosticAnalytics(db, days)

  let dbSizeMb: number | null = null
  let backup: {
    ok: boolean
    lastBackupAt: string
    fileName: string
    sizeBytes: number
    retentionDays: number
    retainedCount: number
  } | null = null
  if (dbPath !== ':memory:') {
    try {
      dbSizeMb = Number((statSync(dbPath).size / (1024 * 1024)).toFixed(2))
    } catch {}
    try {
      const raw = JSON.parse(
        readFileSync(join(dirname(dbPath), 'backup-status.json'), 'utf8')
      ) as Record<string, unknown>
      if (typeof raw.lastBackupAt === 'string' && typeof raw.fileName === 'string') {
        backup = {
          ok: Boolean(raw.ok),
          lastBackupAt: raw.lastBackupAt,
          fileName: raw.fileName,
          sizeBytes: Number(raw.sizeBytes ?? 0),
          retentionDays: Number(raw.retentionDays ?? 14),
          retainedCount: Number(raw.retainedCount ?? 0)
        }
      }
    } catch {}
  }

  const mem = process.memoryUsage()
  return {
    generatedAt: new Date().toISOString(),
    service: {
      catalogPatch: CATALOG_PATCH,
      activePatch: active?.patch ?? null,
      activePatchMatches: active?.matchesCount ?? 0,
      minLatestMatches: minLatestMatches ?? 30,
      totalMatches,
      dbSizeMb,
      memoryRssMb: Number((mem.rss / (1024 * 1024)).toFixed(1)),
      uptimeSec: Math.floor(process.uptime()),
      backup,
      patches
    },
    diagnosticsCounts: diagnostics.counts,
    diagnosticsAnalytics,
    recentDiagnostics: diagnostics.groups.slice(0, 8),
    telemetry
  }
}

interface OverlayHeroSummaryRow {
  heroId: string
  games: number
  wins: number
  winRate: number
  augmentCount: number
  styleCount: number
  styles: string[]
}

export function buildAdminCnStatsExplorer(
  db: DatabaseSync,
  outDir: string,
  requestedPatch?: string,
  heroQuery?: string,
  minLatestMatches?: number
) {
  const patchRows = db
    .prepare(
      'SELECT patch, count(*) AS matches_count, max(ingested_at) AS last_ingested_at FROM matches GROUP BY patch ORDER BY last_ingested_at DESC'
    )
    .all() as Array<{ patch: string; matches_count: number; last_ingested_at: number }>

  const patches = patchRows.map((row) => ({
    patch: String(row.patch),
    matchesCount: Number(row.matches_count),
    lastIngestedAt: Number(row.last_ingested_at)
  }))
  const targetPatch =
    requestedPatch && /^\d{2}\.\d{1,2}$/.test(requestedPatch)
      ? requestedPatch
      : (patches[0]?.patch ?? null)

  let summary: Record<string, unknown> | null = null
  let heroes: OverlayHeroSummaryRow[] = []
  let decisionHeroes = 0
  let styleBuildHeroes = 0

  if (targetPatch) {
    const paths = adminStatsPaths(outDir, targetPatch)
    summary = readPatchData(paths.summary, targetPatch)
    const adminMeta = readPatchData(paths.adminMeta, targetPatch)
    if (typeof adminMeta?.decisionHeroes === 'number') {
      decisionHeroes = adminMeta.decisionHeroes
    }
    const overlay = readPatchData(paths.overlay, targetPatch)
    if (overlay) {
      const heroMap = (overlay.heroes ?? {}) as Record<string, [number, number]>
      const augMap = (overlay.heroAugments ?? {}) as Record<string, unknown[]>
      const styleMap = (overlay.heroStyleBuilds ?? {}) as Record<string, Record<string, unknown>>
      styleBuildHeroes = Object.keys(styleMap).length
      const filter = heroQuery?.trim().toLowerCase() || ''
      heroes = Object.entries(heroMap)
        .filter(([heroId]) => !filter || heroId.toLowerCase().includes(filter))
        .map(([heroId, stat]) => {
          const games = Array.isArray(stat) ? Number(stat[0] ?? 0) : 0
          const wins = Array.isArray(stat) ? Number(stat[1] ?? 0) : 0
          const styles = Object.keys(styleMap[heroId] ?? {})
          return {
            heroId,
            games,
            wins,
            winRate: games > 0 ? Number(((wins / games) * 100).toFixed(1)) : 0,
            augmentCount: Array.isArray(augMap[heroId]) ? augMap[heroId].length : 0,
            styleCount: styles.length,
            styles
          }
        })
        .sort((a, b) => b.games - a.games)
        .slice(0, 200)
    }
  }

  return {
    targetPatch,
    catalogPatch: CATALOG_PATCH,
    minLatestMatches: minLatestMatches ?? 30,
    patches,
    summary,
    styleBuildHeroes,
    decisionHeroes,
    heroes
  }
}

export function buildAdminCnHeroDetail(
  db: DatabaseSync,
  outDir: string,
  heroId: string,
  requestedPatch?: string
) {
  if (!/^\d{1,5}$/.test(heroId)) return null
  const patchRows = db
    .prepare('SELECT patch FROM matches GROUP BY patch ORDER BY max(ingested_at) DESC LIMIT 1')
    .all() as Array<{ patch: string }>
  const targetPatch =
    requestedPatch && /^\d{2}\.\d{1,2}$/.test(requestedPatch)
      ? requestedPatch
      : (patchRows[0]?.patch ?? null)
  if (!targetPatch) return null
  const overlay = readPatchData(adminStatsPaths(outDir, targetPatch).overlay, targetPatch)
  if (!overlay) return null

  const heroMap = (overlay.heroes ?? {}) as Record<string, [number, number]>
  const stat = heroMap[heroId]
  if (!stat) return null
  const games = Array.isArray(stat) ? Number(stat[0] ?? 0) : 0
  const wins = Array.isArray(stat) ? Number(stat[1] ?? 0) : 0

  const augMap = (overlay.heroAugments ?? {}) as Record<string, Array<[string, number, number]>>
  const rawAugs = Array.isArray(augMap[heroId]) ? augMap[heroId] : []
  const augments = rawAugs
    .map((entry) => {
      const id = String(entry[0] ?? '')
      const g = Number(entry[1] ?? 0)
      const w = Number(entry[2] ?? 0)
      return {
        augmentId: id,
        games: g,
        wins: w,
        winRate: g > 0 ? Number(((w / g) * 100).toFixed(1)) : 0
      }
    })
    .sort((a, b) => b.games - a.games)

  const itemMap = (overlay.heroItems ?? {}) as Record<string, Array<[string, number, number]>>
  const rawItems = Array.isArray(itemMap[heroId]) ? itemMap[heroId] : []
  const items = rawItems
    .map((entry) => {
      const id = String(entry[0] ?? '')
      const g = Number(entry[1] ?? 0)
      const w = Number(entry[2] ?? 0)
      return {
        itemId: id,
        games: g,
        wins: w,
        winRate: g > 0 ? Number(((w / g) * 100).toFixed(1)) : 0
      }
    })
    .sort((a, b) => b.games - a.games)

  const styleMap = (overlay.heroStyleBuilds ?? {}) as Record<
    string,
    Record<string, { games?: number; wins?: number; items?: Array<[string, number, number]> }>
  >
  const styleBuilds = Object.entries(styleMap[heroId] ?? {}).map(([style, data]) => {
    const sg = Number(data?.games ?? 0)
    const sw = Number(data?.wins ?? 0)
    const styleItems = Array.isArray(data?.items)
      ? data.items.map((entry) => {
          const id = String(entry[0] ?? '')
          const g = Number(entry[1] ?? 0)
          const w = Number(entry[2] ?? 0)
          return {
            itemId: id,
            games: g,
            wins: w,
            winRate: g > 0 ? Number(((w / g) * 100).toFixed(1)) : 0
          }
        })
      : []
    return {
      style,
      games: sg,
      wins: sw,
      winRate: sg > 0 ? Number(((sw / sg) * 100).toFixed(1)) : 0,
      items: styleItems
    }
  })

  const skillOrderMap = (overlay.heroSkillOrders ?? {}) as Record<string, unknown>
  return {
    patch: targetPatch,
    heroId,
    games,
    wins,
    winRate: games > 0 ? Number(((wins / games) * 100).toFixed(1)) : 0,
    augments,
    items,
    styleBuilds,
    skillOrder: skillOrderMap[heroId] ?? null
  }
}
