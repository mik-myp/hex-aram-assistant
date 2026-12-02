import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { app } from 'electron'
import type { ItemMeta, SeedBundle } from '@shared/types'
import {
  mapRawDatasetTables,
  selfHealMissingCatalogEntries,
  type RawAugmentRow,
  type RawCoreBuildRow,
  type RawHeroRow
} from './catalogSelfHeal'
import {
  collectRecommendedItemIds,
  mapRawRecommendationTables,
  type RawHeroAugmentItems,
  type RawHeroItems,
  type RawHeroSpells
} from './recommendationTables'

export const MIRROR_BASES: Array<{ source: 'mirror' | 'github'; baseUrl: string }> = [
  { source: 'mirror', baseUrl: 'https://cdn.jsdelivr.net/gh/czgreat/aramhex-data@main' },
  { source: 'mirror', baseUrl: 'https://fastly.jsdelivr.net/gh/czgreat/aramhex-data@main' },
  { source: 'github', baseUrl: 'https://raw.githubusercontent.com/czgreat/aramhex-data/main' }
]

const SAFE_DATASET_PATH_RE = /^patches\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/

export function isSafeDatasetPath(value: unknown): value is string {
  return typeof value === 'string' && SAFE_DATASET_PATH_RE.test(value) && !value.includes('..')
}

export function sha256Hex(content: string | Buffer): string {
  return createHash('sha256').update(content).digest('hex')
}

export function resolveBundledSeedPath(): string {
  const prodPath = resolve(process.resourcesPath || '', 'seed-data/seed-bundle.json')
  if (existsSync(prodPath)) return prodPath
  const devPath = resolve(app.getAppPath(), 'resources/seed-data/seed-bundle.json')
  if (existsSync(devPath)) return devPath
  return resolve(process.cwd(), 'resources/seed-data/seed-bundle.json')
}

export function resolveCachedBundlePath(): string {
  return resolve(app.getPath('userData'), 'cached-seed-bundle-v2.json')
}

export interface RawDatasetPayload {
  rawMeta?: unknown
  rawHeroesAll?: Record<string, RawHeroRow>
  rawHeroAugmentsAll?: Record<string, Record<string, { games: number; wins: number; low_sample?: boolean }>>
  rawHeroes: Record<string, RawHeroRow>
  rawAugments: Record<string, RawAugmentRow>
  rawHeroAugments: Record<string, Record<string, { games: number; wins: number; low_sample?: boolean }>>
  rawCoreBuilds: Record<string, RawCoreBuildRow[]>
  rawHeroItems: RawHeroItems
  rawHeroAugmentItems: RawHeroAugmentItems
  rawHeroSpells: RawHeroSpells
}

export async function materializeDatasetTables(
  refBundle: SeedBundle,
  raw: RawDatasetPayload
): Promise<Omit<SeedBundle, 'meta'>> {
  const mapped = mapRawDatasetTables({
    refBundle,
    rawHeroes: raw.rawHeroes,
    rawAugments: raw.rawAugments,
    rawHeroAugments: raw.rawHeroAugments,
    rawCoreBuilds: raw.rawCoreBuilds
  })
  const nextItems: Record<string, ItemMeta> = { ...refBundle.items }
  await selfHealMissingCatalogEntries({
    heroes: mapped.heroes,
    augments: mapped.augments,
    items: nextItems,
    referencedItemIds: collectRecommendedItemIds(raw.rawCoreBuilds, raw.rawHeroItems, raw.rawHeroAugmentItems)
  })
  for (const [heroId, hero] of Object.entries(mapped.heroes)) {
    hero.topShoes = Object.entries(raw.rawHeroItems[heroId] ?? {}).filter(([id, row]) =>
      nextItems[id]?.types.includes('Boots') && row.games >= 80)
      .sort((a, b) => b[1].games - a[1].games).slice(0, 2)
      .map(([itemId, row]) => ({ itemId, pickRate: row.games / Math.max(1, hero.games), winRate: row.wins / row.games }))
  }
  const recommendations = mapRawRecommendationTables(
    raw.rawHeroItems,
    raw.rawHeroAugmentItems,
    raw.rawHeroSpells,
    nextItems
  )
  return {
    heroes: mapped.heroes,
    augments: mapped.augments,
    items: nextItems,
    heroAugments: mapped.heroAugments,
    coreBuilds: mapped.coreBuilds,
    ...recommendations
  }
}
