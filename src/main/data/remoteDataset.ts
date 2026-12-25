import type { SeedBundle } from '@shared/types'
import { datasetExtensions } from '@shared/datasetExtensions'
import { buildSeedMechanics } from '@shared/seedMechanics'
import type { SeedBundleV2Extensions } from '@shared/seedExtensions'
import { isRecord } from '@shared/seedExtensionSchema'
import { logDiag } from '../logger/diagLogger'
import type { RawDatasetPayload } from './syncHelpers'

export interface RemoteLatestManifest {
  patch: string
  mode: string
  mode_label?: string
  bands?: boolean
  seq: number
  matches: number
  snapshot_at: string
  path: string
  files?: Record<string, { sha256: string; size: number }>
}
export type DatasetReader = <T>(path: string, optional?: boolean) => Promise<T>

export async function fetchDatasetPayload(
  read: DatasetReader,
  root: string,
  includeHighBand = false
): Promise<RawDatasetPayload> {
  const [
    rawHeroes,
    rawAugments,
    rawHeroAugments,
    rawCoreBuilds,
    rawHeroItems,
    rawHeroAugmentItems,
    rawHeroSpells,
    rawMeta,
    rawHighHeroes,
    rawHighHeroAugments
  ] = await Promise.all([
    read<RawDatasetPayload['rawHeroes']>(`${root}/heroes.json`),
    read<RawDatasetPayload['rawAugments']>(`${root}/augments.json`),
    read<RawDatasetPayload['rawHeroAugments']>(`${root}/hero_augments.json`),
    read<RawDatasetPayload['rawCoreBuilds']>(`${root}/core_builds.json`, true),
    read<RawDatasetPayload['rawHeroItems']>(`${root}/hero_items.json`, true),
    read<RawDatasetPayload['rawHeroAugmentItems']>(`${root}/hero_augment_items.json`, true),
    read<RawDatasetPayload['rawHeroSpells']>(`${root}/hero_spells.json`, true),
    read<unknown>(`${root}/meta.json`, true),
    includeHighBand
      ? read<RawDatasetPayload['rawHighHeroes']>(`${root}/bands/high/heroes.json`, true).catch(
          () => undefined
        )
      : Promise.resolve(undefined),
    includeHighBand
      ? read<RawDatasetPayload['rawHighHeroAugments']>(
          `${root}/bands/high/hero_augments.json`,
          true
        ).catch(() => undefined)
      : Promise.resolve(undefined)
  ])
  return {
    rawHeroes,
    rawAugments,
    rawHeroAugments,
    rawCoreBuilds,
    rawHeroItems,
    rawHeroAugmentItems,
    rawHeroSpells,
    rawMeta,
    rawHighHeroes,
    rawHighHeroAugments
  }
}

function buildHighBandExtensions(
  raw: RawDatasetPayload
): Pick<SeedBundleV2Extensions, 'heroBaseRatesHigh' | 'heroAugmentsHigh'> {
  const heroBaseRatesHigh: Record<string, number> = {}
  for (const [id, hero] of Object.entries(raw.rawHighHeroes ?? {})) {
    if (hero && Number.isSafeInteger(hero.games) && hero.games > 0 && hero.wins <= hero.games) {
      heroBaseRatesHigh[id] = Number(((hero.wins + 150) / (hero.games + 300)).toFixed(5))
    }
  }
  const heroAugmentsHigh: Record<string, Array<[string, number, number]>> = {}
  for (const [heroId, augMap] of Object.entries(raw.rawHighHeroAugments ?? {})) {
    if (!augMap || typeof augMap !== 'object') continue
    const rows = Object.entries(augMap)
      .filter(
        ([, st]) => st && Number.isSafeInteger(st.games) && st.games >= 100 && st.wins <= st.games
      )
      .map(([augId, st]): [string, number, number] => [augId, st.games, st.wins])
    if (rows.length > 0) heroAugmentsHigh[heroId] = rows
  }
  return {
    ...(Object.keys(heroBaseRatesHigh).length > 0 ? { heroBaseRatesHigh } : {}),
    ...(Object.keys(heroAugmentsHigh).length > 0 ? { heroAugmentsHigh } : {})
  }
}

function parseStatFromDesc(text: string, pattern: RegExp): number | undefined {
  const match = pattern.exec(text)
  if (!match) return undefined
  const value = Number(match[1])
  return Number.isFinite(value) && value > 0 ? value : undefined
}

function synthesizeFallbackItemRecord(item: SeedBundle['items'][string]): Record<string, unknown> {
  const desc = `${item.brief ?? ''} ${item.fullDesc ?? ''}`
  const ap =
    parseStatFromDesc(desc, /\+(\d+)\s*(?:法术强度|法强)/) ??
    (item.types.includes('SpellDamage') ? 60 : 0)
  const ad = parseStatFromDesc(desc, /\+(\d+)\s*攻击力/) ?? (item.types.includes('Damage') ? 45 : 0)
  const hp =
    parseStatFromDesc(desc, /\+(\d+)\s*(?:最大)?生命值/) ??
    (item.types.includes('Health') ? 350 : 0)
  const armor = parseStatFromDesc(desc, /\+(\d+)\s*护甲/) ?? (item.types.includes('Armor') ? 45 : 0)
  const mr =
    parseStatFromDesc(desc, /\+(\d+)\s*(?:魔法抗性|魔抗)/) ??
    (item.types.includes('SpellBlock') ? 45 : 0)
  const hasCrit = item.types.includes('CriticalStrike') || /\+\d+%\s*暴击几率/.test(desc)
  const hasOnHit = item.types.includes('OnHit') || /攻击特效|普攻命中.{0,8}额外/.test(desc)
  return {
    gold: { purchasable: item.totalGold > 0 },
    tags: item.types,
    description: item.fullDesc || item.brief || '',
    effect: { onHit: hasOnHit },
    stats: {
      FlatArmorMod: armor || undefined,
      FlatSpellBlockMod: mr || undefined,
      FlatHPPoolMod: hp || undefined,
      FlatMagicDamageMod: ap || undefined,
      FlatPhysicalDamageMod: ad || undefined,
      FlatCritChanceMod: hasCrit ? 0.25 : 0
    }
  }
}

function cachedMechanics(
  ref: SeedBundle,
  draft: SeedBundle,
  samePatch: boolean
): SeedBundleV2Extensions {
  const cachedItemConstraints = samePatch
    ? ref.itemConstraints
    : Object.fromEntries(
        Object.entries(ref.itemConstraints ?? {})
          .filter(([id]) => Boolean(draft.items[id]))
          .map(([id, rule]) => [
            id,
            { ...rule, evolvesInto: rule.evolvesInto?.filter((next) => Boolean(draft.items[next])) }
          ])
      )
  const itemRecipes = samePatch
    ? ref.itemRecipes
    : Object.fromEntries(
        Object.entries(ref.itemRecipes ?? {}).filter(
          ([id, recipe]) =>
            draft.items[id] && recipe.from.every((component) => Boolean(draft.items[component]))
        )
      )
  // Reuse cached descriptive item measurements AND synthesize domestic-catalog fallbacks for
  // brand-new items added in a new patch when overseas Data Dragon is unreachable.
  const data: Record<string, unknown> = {}
  for (const [id, item] of Object.entries(draft.items)) {
    const rule = cachedItemConstraints?.[id]
    if (rule) {
      data[id] = {
        gold: { purchasable: rule.purchasable },
        tags: item.types,
        description: item.fullDesc || item.brief || '',
        effect: { onHit: rule.hasOnHit },
        stats: {
          FlatArmorMod: rule.armor,
          FlatSpellBlockMod: rule.mr,
          FlatHPPoolMod: rule.hp,
          FlatMagicDamageMod: rule.ap,
          FlatPhysicalDamageMod: rule.ad,
          FlatCritChanceMod: rule.hasCrit ? 1 : 0
        }
      }
    } else if (!samePatch) {
      data[id] = synthesizeFallbackItemRecord(item)
    }
  }
  const rebuilt = buildSeedMechanics(draft, { data }, {})
  const itemConstraints = samePatch
    ? cachedItemConstraints
    : {
        ...rebuilt.itemConstraints,
        ...cachedItemConstraints
      }
  const heroCombatProfiles = samePatch
    ? ref.heroCombatProfiles
    : {
        ...rebuilt.heroCombatProfiles,
        ...Object.fromEntries(
          Object.entries(ref.heroCombatProfiles ?? {}).filter(([id]) => Boolean(draft.heroes[id]))
        )
      }
  return {
    itemConstraints,
    itemRecipes,
    heroCombatProfiles,
    augmentEffects: samePatch
      ? ref.augmentEffects
      : {
          ...Object.fromEntries(
            Object.entries(rebuilt.augmentEffects ?? {}).filter(([id]) => !ref.augmentEffects?.[id])
          ),
          ...Object.fromEntries(
            Object.entries(ref.augmentEffects ?? {}).filter(
              ([id, effect]) =>
                draft.augments[id] &&
                [
                  ...(effect.requiredItems ?? []),
                  ...(effect.anyOfItems ?? []),
                  ...(effect.givesItems ?? []),
                  ...(effect.laterFreeItems ?? []),
                  ...(effect.combinesInto ? [effect.combinesInto] : [])
                ].every((itemId) => Boolean(draft.items[itemId]))
            )
          )
        },
    heroBuildPaths: rebuilt.heroBuildPaths
  }
}

export async function remoteExtensions(
  ref: SeedBundle,
  patch: string,
  mode: string,
  raw: RawDatasetPayload,
  tables: Omit<SeedBundle, 'meta'>,
  signal?: AbortSignal
) {
  signal?.throwIfAborted()
  const draft: SeedBundle = { ...ref, ...tables, items: { ...tables.items } }
  const extension = {
    ...datasetExtensions(raw.rawMeta, patch, `${mode}/all`),
    ...buildHighBandExtensions(raw)
  }
  const fallback = () => ({
    ...cachedMechanics(ref, draft, patch === ref.meta.patch),
    ...extension,
    items: draft.items,
    extensionSources: [
      ...(extension.extensionSources ?? []),
      ...(ref.extensionSources?.filter((s) => s.source.includes('riotgames')) ?? [])
    ]
  })
  if (patch === ref.meta.patch) return fallback()
  try {
    const response = await fetch('https://ddragon.leagueoflegends.com/api/versions.json', {
      signal: AbortSignal.any([AbortSignal.timeout(8000), ...(signal ? [signal] : [])])
    })
    if (!response.ok) throw new Error(`Data Dragon versions HTTP ${response.status}`)
    const versions: unknown = await response.json()
    const version = Array.isArray(versions)
      ? versions.find((v: unknown) => typeof v === 'string' && v.startsWith(`${patch}.`))
      : undefined
    if (typeof version !== 'string') throw new Error(`Data Dragon version unavailable: ${patch}`)
    const [items, champions] = await Promise.all(
      ['item', 'champion'].map(async (name) => {
        const r = await fetch(
          `https://ddragon.leagueoflegends.com/cdn/${version}/data/zh_CN/${name}.json`,
          {
            signal: AbortSignal.any([AbortSignal.timeout(15000), ...(signal ? [signal] : [])])
          }
        )
        if (!r.ok) throw new Error(`Data Dragon ${r.status}`)
        return r.json() as Promise<unknown>
      })
    )
    signal?.throwIfAborted()
    if (
      !isRecord(items) ||
      !isRecord(items.data) ||
      !Object.keys(items.data).length ||
      !isRecord(champions) ||
      !isRecord(champions.data) ||
      !Object.keys(champions.data).length
    ) {
      throw new Error('Data Dragon mechanics payload is empty or invalid')
    }
    const mechanics = buildSeedMechanics(draft, items, champions)
    mechanics.itemRecipes = Object.fromEntries(
      Object.entries(mechanics.itemRecipes ?? {}).filter(([, recipe]) =>
        recipe.from.every((id) => Boolean(draft.items[id]))
      )
    )
    return {
      ...mechanics,
      items: draft.items,
      ...extension,
      extensionSources: [
        ...(extension.extensionSources ?? []),
        {
          source: 'https://developer.riotgames.com/docs/lol#data-dragon',
          version,
          scope: 'descriptive mechanics; damage share uses labeled role priors',
          license: 'Riot Games Legal Jibber Jabber'
        }
      ]
    }
  } catch (error) {
    signal?.throwIfAborted()
    logDiag(
      'DataSync',
      `Data Dragon mechanics fallback for ${patch}: ${error instanceof Error ? error.message : String(error)}`
    )
    return fallback()
  }
}
