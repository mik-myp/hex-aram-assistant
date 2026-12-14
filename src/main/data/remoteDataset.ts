import type { SeedBundle } from '@shared/types'
import { datasetExtensions } from '@shared/datasetExtensions'
import { buildSeedMechanics } from '@shared/seedMechanics'
import type { SeedBundleV2Extensions } from '@shared/seedExtensions'
import { isRecord } from '@shared/seedExtensionSchema'
import { logDiag } from '../logger/diagLogger'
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

function cachedMechanics(ref: SeedBundle, draft: SeedBundle, samePatch: boolean): SeedBundleV2Extensions {
  const itemConstraints = samePatch ? ref.itemConstraints : Object.fromEntries(
    Object.entries(ref.itemConstraints ?? {}).filter(([id]) => Boolean(draft.items[id]))
      .map(([id, rule]) => [id, { ...rule, evolvesInto: rule.evolvesInto?.filter(next => Boolean(draft.items[next])) }]))
  const itemRecipes = samePatch ? ref.itemRecipes : Object.fromEntries(
    Object.entries(ref.itemRecipes ?? {}).filter(([id, recipe]) =>
      draft.items[id] && recipe.from.every(component => Boolean(draft.items[component]))))
  // Reuse cached descriptive item measurements to classify NEW statistical builds.
  // No recipe edges are supplied here, so the offline rebuild cannot add old components.
  const data = Object.fromEntries(Object.entries(itemConstraints ?? {}).map(([id, rule]) => [id, {
    gold: { purchasable: rule.purchasable }, effect: { onHit: rule.hasOnHit },
    stats: { FlatArmorMod: rule.armor, FlatSpellBlockMod: rule.mr, FlatHPPoolMod: rule.hp,
      FlatMagicDamageMod: rule.ap, FlatPhysicalDamageMod: rule.ad, FlatCritChanceMod: rule.hasCrit ? 1 : 0 }
  }]))
  return {
    itemConstraints, itemRecipes,
    heroCombatProfiles: samePatch ? ref.heroCombatProfiles : Object.fromEntries(
      Object.entries(ref.heroCombatProfiles ?? {}).filter(([id]) => Boolean(draft.heroes[id]))),
    augmentEffects: samePatch ? ref.augmentEffects : Object.fromEntries(
      Object.entries(ref.augmentEffects ?? {}).filter(([id, effect]) => draft.augments[id] &&
        [...effect.requiredItems ?? [], ...effect.anyOfItems ?? [], ...effect.givesItems ?? [],
          ...effect.laterFreeItems ?? [], ...(effect.combinesInto ? [effect.combinesInto] : [])]
          .every(itemId => Boolean(draft.items[itemId])))),
    heroBuildPaths: buildSeedMechanics(draft, { data }, {}).heroBuildPaths
  }
}

export async function remoteExtensions(ref: SeedBundle, patch: string, mode: string, band: 'all' | 'high',
  raw: RawDatasetPayload, tables: Omit<SeedBundle, 'meta'>) {
  const draft: SeedBundle = { ...ref, ...tables, items: { ...tables.items } }
  const extension = datasetExtensions(raw.rawMeta, patch, `${mode}/${band}`)
  if (raw.rawHeroAugmentsAll) extension.heroAugmentsAll = Object.fromEntries(Object.entries(raw.rawHeroAugmentsAll).map(([id, table]) =>
    [id, Object.entries(table).map(([aid, row]) => [aid, row.games, row.wins, row.low_sample ? 1 : 0])]))
  if (raw.rawHeroesAll) extension.heroBaseRatesAll = Object.fromEntries(Object.entries(raw.rawHeroesAll).map(([id, row]) =>
    [id, (row.wins + 150) / (row.games + 300)]))
  const fallback = () => ({ ...cachedMechanics(ref, draft, patch === ref.meta.patch), ...extension,
    items: draft.items,
    extensionSources: [...extension.extensionSources ?? [], ...ref.extensionSources?.filter(s => s.source.includes('riotgames')) ?? []] })
  if (patch === ref.meta.patch) return fallback()
  try {
    const response = await fetch('https://ddragon.leagueoflegends.com/api/versions.json', { signal: AbortSignal.timeout(8000) })
    if (!response.ok) throw new Error(`Data Dragon versions HTTP ${response.status}`)
    const versions: unknown = await response.json()
    const version = Array.isArray(versions) ? versions.find((v: unknown) => typeof v === 'string' && v.startsWith(`${patch}.`)) : undefined
    if (typeof version !== 'string') throw new Error(`Data Dragon version unavailable: ${patch}`)
    const [items, champions] = await Promise.all(['item', 'champion'].map(async name => {
      const r = await fetch(`https://ddragon.leagueoflegends.com/cdn/${version}/data/zh_CN/${name}.json`, { signal: AbortSignal.timeout(15000) })
      if (!r.ok) throw new Error(`Data Dragon ${r.status}`)
      return r.json() as Promise<unknown>
    }))
    if (!isRecord(items) || !isRecord(items.data) || !Object.keys(items.data).length ||
        !isRecord(champions) || !isRecord(champions.data) || !Object.keys(champions.data).length) {
      throw new Error('Data Dragon mechanics payload is empty or invalid')
    }
    const mechanics = buildSeedMechanics(draft, items, champions)
    mechanics.itemRecipes = Object.fromEntries(Object.entries(mechanics.itemRecipes ?? {})
      .filter(([, recipe]) => recipe.from.every(id => Boolean(draft.items[id]))))
    return { ...mechanics, items: draft.items, ...extension,
      extensionSources: [...extension.extensionSources ?? [],
      { source: 'https://developer.riotgames.com/docs/lol#data-dragon', version,
        scope: 'descriptive mechanics; damage share uses labeled role priors', license: 'Riot Games Legal Jibber Jabber' }] }
  } catch (error) {
    logDiag('DataSync', `Data Dragon mechanics fallback for ${patch}: ${error instanceof Error ? error.message : String(error)}`)
    return fallback()
  }
}
