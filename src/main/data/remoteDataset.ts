import type { SeedBundle } from '@shared/types'
import { datasetExtensions } from '@shared/datasetExtensions'
import { buildSeedMechanics } from '@shared/seedMechanics'
import type { RawDatasetPayload } from './syncHelpers'

export interface RemoteLatestManifest {
  patch: string; mode: string; mode_label?: string; bands?: boolean; seq: number; matches: number
  snapshot_at: string; path: string; files?: Record<string, { sha256: string; size: number }>
}
export interface RemoteIndexManifest {
  datasets?: Array<{
    patch: string; mode: string; mode_label?: string; path: string; bands?: boolean; matches?: number
    matches_detail?: { valid?: number }; snapshot_at?: string; files?: Record<string, { sha256: string; size: number }>
  }>
}
export type DatasetReader = <T>(path: string, optional?: boolean) => Promise<T>

export async function fetchDatasetPayload(read: DatasetReader, root: string, prefix: string): Promise<RawDatasetPayload> {
  const [rawHeroes, rawAugments, rawHeroAugments, rawCoreBuilds, rawHeroItems, rawHeroAugmentItems, rawHeroSpells, rawMeta, all, allHeroes] = await Promise.all([
    read<RawDatasetPayload['rawHeroes']>(`${prefix}/heroes.json`),
    read<RawDatasetPayload['rawAugments']>(`${root}/augments.json`),
    read<RawDatasetPayload['rawHeroAugments']>(`${prefix}/hero_augments.json`),
    read<RawDatasetPayload['rawCoreBuilds']>(`${prefix}/core_builds.json`, true),
    read<RawDatasetPayload['rawHeroItems']>(`${prefix}/hero_items.json`, true),
    read<RawDatasetPayload['rawHeroAugmentItems']>(`${prefix}/hero_augment_items.json`, true),
    read<RawDatasetPayload['rawHeroSpells']>(`${prefix}/hero_spells.json`, true),
    read<unknown>(`${root}/meta.json`, true),
    prefix === root ? Promise.resolve(undefined) : read<RawDatasetPayload['rawHeroAugments']>(`${root}/hero_augments.json`),
    prefix === root ? Promise.resolve(undefined) : read<RawDatasetPayload['rawHeroes']>(`${root}/heroes.json`)
  ])
  return { rawHeroes, rawAugments, rawHeroAugments, rawCoreBuilds, rawHeroItems, rawHeroAugmentItems, rawHeroSpells, rawMeta, rawHeroAugmentsAll: all, rawHeroesAll: allHeroes }
}

export async function remoteExtensions(ref: SeedBundle, patch: string, mode: string, band: 'all' | 'high', raw: RawDatasetPayload) {
  const extension = datasetExtensions(raw.rawMeta, patch, `${mode}/${band}`)
  if (raw.rawHeroAugmentsAll) extension.heroAugmentsAll = Object.fromEntries(Object.entries(raw.rawHeroAugmentsAll).map(([id, table]) =>
    [id, Object.entries(table).map(([aid, row]) => [aid, row.games, row.wins, row.low_sample ? 1 : 0])]))
  if (raw.rawHeroesAll) extension.heroBaseRatesAll = Object.fromEntries(Object.entries(raw.rawHeroesAll).map(([id, row]) =>
    [id, (row.wins + 150) / (row.games + 300)]))
  // Same-version descriptive mechanics may be reused; statistical extensions are always rebuilt.
  if (patch === ref.meta.patch) return { itemConstraints: ref.itemConstraints, heroCombatProfiles: ref.heroCombatProfiles,
    augmentEffects: ref.augmentEffects, ...extension,
    extensionSources: [...extension.extensionSources ?? [], ...ref.extensionSources?.filter(s => s.source.includes('riotgames')) ?? []] }
  try {
    const response = await fetch('https://ddragon.leagueoflegends.com/api/versions.json', { signal: AbortSignal.timeout(8000) })
    if (!response.ok) return extension
    const versions: unknown = await response.json()
    const version = Array.isArray(versions) ? versions.find((v: unknown) => typeof v === 'string' && v.startsWith(`${patch}.`)) : undefined
    if (typeof version !== 'string') return extension
    const [items, champions] = await Promise.all(['item', 'champion'].map(async name => {
      const r = await fetch(`https://ddragon.leagueoflegends.com/cdn/${version}/data/zh_CN/${name}.json`, { signal: AbortSignal.timeout(15000) })
      if (!r.ok) throw new Error(`Data Dragon ${r.status}`)
      return r.json() as Promise<unknown>
    }))
    return { ...buildSeedMechanics(ref, items, champions), ...extension, extensionSources: [...extension.extensionSources ?? [],
      { source: 'https://developer.riotgames.com/docs/lol#data-dragon', version,
        scope: 'descriptive mechanics; damage share uses labeled role priors', license: 'Riot Games Legal Jibber Jabber' }] }
  } catch { return extension }
}
