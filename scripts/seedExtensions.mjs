import { readFile } from 'node:fs/promises'
import { buildSeedMechanics } from '../src/shared/seedMechanics.ts'
import { extractObservedTopShoes } from '../src/shared/seedMechanics.ts'
import { extractChampionModeBalanceOverrides } from '../src/shared/heroBalance.ts'
import { validSeedExtensions } from '../src/shared/seedExtensionSchema.ts'
import { fetchJsonWithFallback } from './seedCatalogHelpers.mjs'

/** Plug-in input must be explicitly licensed and scoped. No third-party site is scraped implicitly. */
async function licensedStatistics(bundle) {
  const adapterPath = process.env.HEXBUDDY_LICENSED_STATS_FILE
  if (!adapterPath) return {}
  const adapter = JSON.parse(await readFile(adapterPath, 'utf8'))
  if (
    adapter.redistributionAllowed !== true ||
    adapter.patch !== bundle.meta.patch ||
    adapter.mode !== bundle.meta.mode ||
    !validSeedExtensions(adapter.extensions ?? {}) ||
    !adapter.extensions?.extensionSources?.length
  ) {
    throw new Error(
      'Licensed statistics adapter: explicit redistribution, matching patch/mode and validated provenance are required'
    )
  }
  return adapter.extensions
}

async function fetchChampionDetails(patch, heroIds) {
  const pending = [...heroIds]
  const details = {}
  await Promise.all(
    Array.from({ length: 16 }, async () => {
      while (pending.length) {
        const id = pending.shift()
        if (!id) return
        try {
          details[id] = await fetchJsonWithFallback([
            `https://raw.communitydragon.org/${patch}/plugins/rcp-be-lol-game-data/global/zh_cn/v1/champions/${id}.json`
          ])
        } catch {
          // A missing champion detail falls back to the maintained hard-CC seed set.
        }
      }
    })
  )
  return details
}

async function fetchChampionSkillBalances(patch, heroes, championDetails) {
  const pending = Object.values(heroes)
  const balances = {}
  await Promise.all(
    Array.from({ length: 12 }, async () => {
      while (pending.length) {
        const hero = pending.shift()
        if (!hero?.alias) continue
        const slug = hero.alias.toLowerCase()
        try {
          const bin = await fetchJsonWithFallback([
            `https://raw.communitydragon.org/${patch}/game/data/characters/${slug}/${slug}.bin.json`
          ])
          const overrides = extractChampionModeBalanceOverrides(bin, championDetails[hero.id])
          if (overrides.length > 0) {
            balances[hero.id] = overrides
          }
        } catch {
          // Missing per-champion bin does not block seed generation.
        }
      }
    })
  )
  return balances
}

export async function enrichSeedBundle(bundle, fetchPatchFile, rawHeroItems = {}) {
  const ddVersions = await fetchJsonWithFallback([
    'https://ddragon.leagueoflegends.com/api/versions.json'
  ])
  const version = ddVersions.find((v) => v.startsWith(`${bundle.meta.patch}.`))
  if (!version)
    throw new Error(
      `No Data Dragon version matching ${bundle.meta.patch}; refusing mixed-patch mechanics`
    )
  const [rawMeta, ddItems, ddChampions, licensed, championDetails, arenaData] = await Promise.all([
    fetchPatchFile('meta.json'),
    fetchJsonWithFallback([
      `https://ddragon.leagueoflegends.com/cdn/${version}/data/zh_CN/item.json`
    ]),
    fetchJsonWithFallback([
      `https://ddragon.leagueoflegends.com/cdn/${version}/data/zh_CN/champion.json`
    ]),
    licensedStatistics(bundle),
    fetchChampionDetails(bundle.meta.patch, Object.keys(bundle.heroes)),
    fetchJsonWithFallback([
      `https://raw.communitydragon.org/${bundle.meta.patch}/cdragon/arena/zh_cn.json`
    ]).catch(() => ({ augments: [] }))
  ])
  let bootsPool = rawHeroItems
  const hasObservedBoots = (pool) =>
    Object.entries(pool ?? {}).some(
      ([heroId, rows]) =>
        Boolean(bundle.heroes[heroId]) &&
        extractObservedTopShoes(rows, bundle.items, bundle.heroes[heroId].games).length > 0
    )
  let bootsSource = hasObservedBoots(bootsPool) ? 'hero_items.json' : 'unavailable'
  if (bootsSource === 'unavailable') {
    for (const filename of ['hero_items_raw.json', 'hero_item_holdings.json']) {
      try {
        const candidate = await fetchPatchFile(filename)
        if (hasObservedBoots(candidate)) {
          bootsPool = candidate
          bootsSource = filename
          break
        }
      } catch {
        // Optional same-patch item tables do not block seed generation.
      }
    }
  }
  // Boots come from this mode's observed item counts, never the generic MLOL endpoint.
  for (const [heroId, pool] of Object.entries(bootsPool ?? {})) {
    const hero = bundle.heroes[heroId]
    if (!hero) continue
    hero.topShoes = extractObservedTopShoes(pool, bundle.items, hero.games).map(
      ({ itemId, pickRate, winRate }) => ({ itemId, pickRate, winRate })
    )
  }
  const mechanics = buildSeedMechanics(bundle, ddItems, ddChampions, championDetails, arenaData)
  const heroSkillBalance = await fetchChampionSkillBalances(
    bundle.meta.patch,
    bundle.heroes,
    championDetails
  )
  const extension = {
    ...mechanics,
    ...(Object.keys(heroSkillBalance).length > 0 ? { heroSkillBalance } : {}),
    ...licensed,
    heroBaseRatesAll: Object.fromEntries(
      Object.entries(bundle.heroes).map(([id, hero]) => [id, hero.smoothedWinRate])
    ),
    excludedAugmentIds: Object.keys(rawMeta.excluded_augments ?? {}),
    ...(rawMeta.provisional_augments &&
    validSeedExtensions({ provisionalAugments: rawMeta.provisional_augments })
      ? { provisionalAugments: rawMeta.provisional_augments }
      : {}),
    componentSources: {
      ...Object.fromEntries(
        Object.entries(rawMeta.components ?? {}).map(([key, value]) => [
          key,
          typeof value === 'string' ? value : JSON.stringify(value)
        ])
      ),
      boots:
        bootsSource === 'unavailable'
          ? 'same-patch source unavailable'
          : 'same-patch ' + bootsSource
    },
    extensionSources: [
      {
        source: bundle.meta.sourceRepo,
        version: `${bundle.meta.patch}#${bundle.meta.seq}`,
        scope: `${bundle.meta.mode}/all; final-slot holdings`,
        license: bundle.meta.license
      },
      {
        source: 'https://developer.riotgames.com/docs/lol#data-dragon',
        version,
        scope:
          'item stats, same-patch from recipe trees and referenced component metadata; damage share is a labeled role prior, not observed damage',
        license: 'Riot Games Legal Jibber Jabber'
      },
      {
        source: 'https://raw.communitydragon.org',
        version: bundle.meta.patch,
        scope: 'localized champion passive/spell descriptions and augment mechanics',
        license: 'CommunityDragon data; game assets remain publisher property'
      },
      ...(licensed.extensionSources ?? [])
    ]
  }
  if (!validSeedExtensions(extension)) throw new Error('Invalid generated v2 extensions')
  return extension
}
