import { readFileSync } from 'node:fs'
import { mkdir, readdir, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { setImmediate } from 'node:timers/promises'
import type { DatabaseSync } from 'node:sqlite'
import { latestPatches, MIN_RETAINED_MATCHES } from './db.ts'
import { isValidPatch } from './validator.ts'
import type { BuildStyle, HeroStyleBucket, OverlaySummary, Participant, Row } from './types.ts'
import { inferInventoryStyle, StyleAugmentItemCounts } from './styleAugmentItems.ts'
import {
  publishLatest,
  writeIndex,
  writeOverlay,
  type OverlayData,
  type OverlayMetadata
} from './overlayWriter.ts'

export const MIN_LATEST_MATCHES = MIN_RETAINED_MATCHES
/** Numeric patch order also supplies the tie break when every patch is still small. */
export function selectActivePatch<T extends { patch: string; matchesCount: number }>(
  summaries: readonly T[],
  minimum = MIN_LATEST_MATCHES
): T | null {
  const ordered = summaries
    .filter((row) => isValidPatch(row.patch))
    .sort((a, b) => {
      const av = a.patch.split('.').map(Number),
        bv = b.patch.split('.').map(Number)
      return bv[0] - av[0] || bv[1] - av[1]
    })
  return (
    ordered.find((row) => row.matchesCount >= minimum) ??
    ordered.reduce<T | null>(
      (best, row) => (!best || row.matchesCount > best.matchesCount ? row : best),
      null
    )
  )
}

const MAX_DECISIONS_PER_HERO = 2048

function addBoundedDecision(table: Counts, key: string, win: boolean): void {
  const existing = table.get(key)
  if (existing) {
    existing[0]++
    existing[1] += Number(win)
    return
  }
  // Cap per-hero cardinality inside the 64MB server heap budget before flushHero trims to top 512.
  if (table.size >= MAX_DECISIONS_PER_HERO) {
    const kept = [...table.entries()]
      .sort((a, b) => b[1][0] - a[1][0] || a[0].localeCompare(b[0]))
      .slice(0, Math.floor(MAX_DECISIONS_PER_HERO / 2))
    table.clear()
    for (const [k, v] of kept) table.set(k, v)
  }
  table.set(key, [1, Number(win)])
}

const specialRoutes = new Set(['1156', '1361', '2141', '3081'])
const upgrades: Record<string, string[]> = {
  '1318': ['3157'],
  '1319': ['3068', '6664'],
  '1320': ['6676'],
  '1336': ['3031'],
  '1379': ['124011'],
  '1996': ['3100', '3078', '6662', '3508', '2510'],
  '2140': ['3074'],
  '2143': ['6610'],
  '2157': ['6333'],
  '3150': ['4646']
}
export function isOrdinaryInventory(player: Pick<Participant, 'augments' | 'items'>): boolean {
  return (
    !player.augments.some(
      (a) => specialRoutes.has(a) || upgrades[a]?.some((i) => player.items.includes(i))
    ) && !player.items.some((i) => ['228002', '223069', '226668'].includes(i))
  )
}

interface ItemCatalog {
  patch: string
  boots: string[]
  completedItems: string[]
  itemStyles?: Record<string, BuildStyle>
}
const TEAR_EVOLUTION_TO_BASE: Readonly<Record<string, string>> = {
  '3040': '3003', // Seraph's Embrace -> Archangel's Staff
  '3042': '3004', // Muramana -> Manamune
  '3121': '3119', // Fimbulwinter -> Winter's Approach
  '2530': '2526' // Crown of Song -> Whispering Circlet
}

const canonicalItemId = (id: string): string => TEAR_EVOLUTION_TO_BASE[id] ?? id

const catalog: ItemCatalog = JSON.parse(
  readFileSync(new URL('../data/item-catalog.json', import.meta.url), 'utf8')
)
export { CATALOG_PATCH } from './validator.ts'
let catalogMismatchWarned = false
type Counts = Map<string, [number, number]>
function add(table: Counts, key: string, win: boolean): void {
  const value = table.get(key) ?? [0, 0]
  value[0]++
  value[1] += Number(win)
  table.set(key, value)
}
function combinations(values: string[], size: number): string[][] {
  const output: string[][] = []
  const visit = (start: number, chosen: string[]) => {
    if (chosen.length === size) {
      output.push(chosen)
      return
    }
    for (let i = start; i < values.length; i++) visit(i + 1, [...chosen, values[i]])
  }
  visit(0, [])
  return output
}
const triples = (table: Counts): Row[] =>
  [...table].sort(([a], [b]) => a.localeCompare(b)).map(([id, [g, w]]) => [id, g, w])
async function* aggregateHeroes(
  db: DatabaseSync,
  patch: string,
  cancelled: () => boolean
): AsyncGenerator<OverlayData> {
  const styleItems = new StyleAugmentItemCounts()
  const augmentItems: Counts = new Map()
  const augments: Counts = new Map(),
    stages: Counts = new Map(),
    pairs: Counts = new Map()
  const boots: Counts = new Map(),
    items: Counts = new Map(),
    spells: Counts = new Map(),
    cores: Counts = new Map()
  const decisions: Counts = new Map()
  const skills: Counts = new Map()
  interface StyleBucketAcc {
    games: number
    wins: number
    boots: Counts
    items: Counts
    cores: Counts
  }
  const styleBuckets = new Map<BuildStyle, StyleBucketAcc>()
  const bootIds = new Set(catalog.boots)
  const itemIds = new Set(catalog.completedItems)
  if (catalog.patch !== patch && !catalogMismatchWarned) {
    console.warn('[cn-stats] Item catalog patch differs from match data; update item-catalog.json')
    catalogMismatchWarned = true
  }
  let hero = '',
    games = 0,
    wins = 0,
    samples = 0
  const flushHero = (): OverlayData => {
    const overlay: OverlayData = {
      heroes: {},
      heroAugments: {},
      heroAugmentStages: {},
      heroAugmentCombos: {},
      heroBoots: {},
      heroItems: {},
      heroSpells: {},
      coreBuilds: {}
    }
    const decisionRows: NonNullable<OverlayData['heroDecisions']>[string] = [...decisions]
      .filter(([, [g]]) => g >= 5)
      .sort(([a, [n]], [b, [m]]) => m - n || a.localeCompare(b))
      .slice(0, 512)
      .map(([key, [g, w]]) => {
        const [condition, id] = key.split('|')
        return [condition, id, g, w]
      })
    if (decisionRows.length) overlay.heroDecisions = { [hero]: decisionRows }
    decisions.clear()
    overlay.heroes[hero] = [games, wins]
    overlay.heroAugments[hero] = triples(augments)
    overlay.heroBoots[hero] = triples(boots)
    overlay.heroSkillOrders = { [hero]: triples(skills) }
    overlay.heroItems[hero] = triples(items)
    overlay.heroSpells[hero] = triples(spells)
    for (const [key, [g, w]] of stages) {
      const [stage, id] = key.split(':')
      ;((overlay.heroAugmentStages[hero] ??= {})[stage as '1' | '2' | '3' | '4'] ??= []).push([
        id,
        g,
        w
      ])
    }
    for (const [pair, [g, w]] of pairs)
      if (g >= 5) {
        ;(overlay.heroAugmentCombos[hero] ??= []).push({
          augmentIds: pair.split('_') as [string, string],
          games: g,
          wins: w
        })
      }
    for (const [key, [g, w]] of augmentItems) {
      if (g < 5) continue
      const [augmentId, itemId] = key.split(':')
      ;(((overlay.heroAugmentItems ??= {})[hero] ??= {})[augmentId] ??= []).push([itemId, g, w])
    }
    for (const [core, [g, w]] of cores) {
      if (g < 5) continue
      ;(overlay.coreBuilds[hero] ??= []).push({ items: core.split('_'), games: g, wins: w })
    }
    const perHeroStyles: Partial<Record<BuildStyle, HeroStyleBucket>> = {}
    for (const [style, bucket] of styleBuckets) {
      if (bucket.games < 10) continue
      const bucketBoots = [...bucket.boots]
        .sort((a, b) => b[1][0] - a[1][0] || a[0].localeCompare(b[0]))
        .slice(0, 3)
        .map(([id, [g, w]]): Row => [id, g, w])
      const bucketItems = [...bucket.items]
        .filter(([, [g]]) => g >= 5)
        .sort((a, b) => b[1][0] - a[1][0] || a[0].localeCompare(b[0]))
        .slice(0, 12)
        .map(([id, [g, w]]): Row => [id, g, w])
      const bucketCores = [...bucket.cores]
        .filter(([, [g]]) => g >= 5)
        .sort((a, b) => b[1][0] - a[1][0] || a[0].localeCompare(b[0]))
        .slice(0, 4)
        .map(([core, [g, w]]) => ({ items: core.split('_'), games: g, wins: w }))
      if (bucketItems.length > 0 || bucketCores.length > 0) {
        perHeroStyles[style] = {
          games: bucket.games,
          wins: bucket.wins,
          boots: bucketBoots,
          items: bucketItems,
          coreBuilds: bucketCores
        }
      }
    }
    if (Object.keys(perHeroStyles).length > 0) {
      overlay.heroStyleBuilds = { [hero]: perHeroStyles }
    }
    styleBuckets.clear()
    for (const table of [
      augmentItems,
      augments,
      stages,
      pairs,
      boots,
      items,
      spells,
      cores,
      skills
    ])
      table.clear()
    games = 0
    wins = 0
    return overlay
  }
  // SQLite sorts on disk with a bounded page cache; only one hero's intermediate maps stay live.
  const players = db.prepare(`SELECT p.value AS player_json FROM matches AS m,
    json_each(m.payload_json, '$.participants') AS p WHERE m.patch=?
    ORDER BY CAST(json_extract(p.value, '$.championId') AS INTEGER)`)
  for (const row of players.iterate(patch)) {
    if (cancelled()) throw new Error('Aggregation cancelled')
    const p = JSON.parse(String(row.player_json)) as Participant,
      win = p.win
    if (p.championId !== hero) {
      if (hero) yield flushHero()
      hero = p.championId
    }
    games++
    wins += Number(win)
    if (p.skillOrder) add(skills, p.skillOrder, win)
    for (const id of new Set(p.augments)) add(augments, id, win)
    for (let i = 0; i < Math.min(4, p.augments.length); i++)
      add(stages, `${i + 1}:${p.augments[i]}`, win)
    for (const ids of combinations([...new Set(p.augments)].sort(), 2))
      add(pairs, ids.join('_'), win)
    const uniqueItems = [...new Set(p.items.map(canonicalItemId))]
    const playerBoots = uniqueItems.filter((id) => bootIds.has(id))
    for (const id of playerBoots) add(boots, id, win)
    const complete = uniqueItems.filter((id) => itemIds.has(id) && !bootIds.has(id)).sort()
    styleItems.add(p, complete, catalog.itemStyles ?? {})
    // Upgrade, granted or combined equipment biases ordinary item/core tables; keep for conditional dimensions.
    const ordinary = isOrdinaryInventory(p)
    if (ordinary && p.decisionPath) {
      const order = [...new Set(p.decisionPath.items.map(canonicalItemId))]
      const { picks } = p.decisionPath
      if (order.length === complete.length && complete.every((id) => order.includes(id))) {
        const observe = (condition: string, id: string) =>
          addBoundedDecision(decisions, condition + '|' + id, win)
        for (const [augment, n] of picks)
          if (n > 0 && patch === catalog.patch) observe('r' + order[n - 1], augment)
        for (const [n, item] of order.entries()) {
          const prefix = order.slice(0, n)
          const style = inferInventoryStyle(prefix, catalog.itemStyles ?? {})
          observe('n' + n, item)
          if (patch !== catalog.patch) continue
          if (n === 1) observe('i' + order[0], item)
          if (style) observe('s' + n + ':' + style, item)
          const latest = picks.filter(([, position]) => position === n).map(([id]) => id)
          for (const id of latest) {
            observe('a' + n + ':' + id, item)
            if (style) observe('s' + n + ':' + style + ':' + id, item)
          }
          const active = picks
            .filter(([, position]) => position <= n)
            .map(([id]) => id)
            .sort()
          for (const pair of combinations(active, 2))
            if (pair.some((id) => latest.includes(id)))
              observe('p' + n + ':' + pair.join(':'), item)
        }
      }
    }
    if (ordinary) for (const id of complete) add(items, id, win)
    for (const augmentId of new Set(p.augments))
      for (const itemId of complete) add(augmentItems, `${augmentId}:${itemId}`, win)
    // Final inventories provide unordered co-occurrence evidence, never a purchase sequence.
    const coreTriples = ordinary ? combinations(complete, 3) : []
    for (const ids of coreTriples) add(cores, ids.join('_'), win)
    const invStyle = inferInventoryStyle(complete, catalog.itemStyles ?? {})
    if (ordinary && invStyle && complete.length >= 2) {
      let bucket = styleBuckets.get(invStyle)
      if (!bucket) {
        bucket = { games: 0, wins: 0, boots: new Map(), items: new Map(), cores: new Map() }
        styleBuckets.set(invStyle, bucket)
      }
      bucket.games++
      bucket.wins += Number(win)
      for (const id of playerBoots) add(bucket.boots, id, win)
      for (const id of complete) add(bucket.items, id, win)
      for (const ids of coreTriples) add(bucket.cores, ids.join('_'), win)
    }
    add(spells, [...p.spells].sort((a, b) => Number(a) - Number(b)).join('_'), win)
    if (++samples % 1000 === 0) await setImmediate()
  }
  if (hero) yield flushHero()
  yield {
    heroes: {},
    heroAugments: {},
    heroAugmentStages: {},
    heroAugmentCombos: {},
    heroBoots: {},
    heroItems: {},
    heroSpells: {},
    coreBuilds: {},
    styleAugmentItems: styleItems.rows()
  }
}
export async function aggregate(
  db: DatabaseSync,
  outDir: string,
  cancelled: () => boolean = () => false,
  minimum = MIN_LATEST_MATCHES,
  referencePatch?: string
): Promise<OverlayMetadata | null> {
  await mkdir(outDir, { recursive: true, mode: 0o700 })
  const patches = latestPatches(db, referencePatch, minimum)
  const summaries: OverlaySummary[] = []
  for (const patch of patches) {
    const matchesCount = Number(
      db.prepare('SELECT count(*) n FROM matches WHERE patch=?').get(patch)?.n ?? 0
    )
    const meta: OverlayMetadata = {
      schemaVersion: 1,
      patch,
      generatedAt: new Date().toISOString(),
      matchesCount,
      playerSamples: matchesCount * 10
    }
    await mkdir(join(outDir, patch), { recursive: true })
    summaries.push(
      await writeOverlay(
        join(outDir, patch, 'cn-overlay.json'),
        meta,
        aggregateHeroes(db, patch, cancelled),
        cancelled
      )
    )
  }
  if (cancelled()) throw new Error('Aggregation cancelled')
  const latest = selectActivePatch(summaries, minimum)
  if (latest) {
    await publishLatest(join(outDir, latest.patch, 'cn-overlay.json'), join(outDir, 'latest.json'))
    await publishLatest(join(outDir, latest.patch, 'summary.json'), join(outDir, 'summary.json'))
    await writeIndex(
      join(outDir, 'index.json'),
      {
        schemaVersion: 1,
        generatedAt: summaries[0].generatedAt,
        activePatch: latest.patch,
        latestPatch: patches[0],
        totalMatchesCount: summaries.reduce((total, row) => total + row.matchesCount, 0),
        patches: summaries.map(({ schemaVersion: _schema, ...summary }) => summary)
      },
      cancelled
    )
  }
  for (const entry of await readdir(outDir, { withFileTypes: true })) {
    if (entry.isDirectory() && isValidPatch(entry.name) && !patches.includes(entry.name)) {
      await rm(join(outDir, entry.name), { recursive: true, force: true })
    }
  }
  return latest
}
