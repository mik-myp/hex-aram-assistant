import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path, { resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  ARAMHEX_BASES,
  RARITY_FIX,
  fetchJsonWithFallback,
  pyIndex,
  cleanAugmentDesc,
  extractItemBrief,
  inferTags,
  computeTier,
  fetchHeroMlolExtras
} from './seedCatalogHelpers.mjs'
import { enrichSeedBundle } from './seedExtensions.mjs'

const __dirname = dirname(fileURLToPath(import.meta.url))
export function resolveSeedOutputDir(scriptDir, pathApi = path) {
  return pathApi.resolve(scriptDir, '..', 'resources', 'seed-data')
}
const OUT_DIR = resolveSeedOutputDir(__dirname)

const DEFAULT_FALLBACK_SKILL_SOURCE = 'MLOL 通用模式兜底，非 Mayhem 专属统计'

/** Preserve previously bundled fallback skill order when overseas CI cannot reach mlol.qt.qq.com. */
export function resolveFallbackSkillOrder(freshOrder, existingHero) {
  const fresh = typeof freshOrder === 'string' ? freshOrder.trim() : ''
  if (fresh) {
    return { skillOrder: fresh, skillOrderSource: DEFAULT_FALLBACK_SKILL_SOURCE }
  }
  const existing =
    typeof existingHero?.skillOrder === 'string' ? existingHero.skillOrder.trim() : ''
  if (existing) {
    return {
      skillOrder: existing,
      skillOrderSource: existingHero.skillOrderSource || DEFAULT_FALLBACK_SKILL_SOURCE
    }
  }
  return { skillOrder: undefined, skillOrderSource: undefined }
}

/** Keep measured rows authoritative; supplement only the live recognition catalog. */
export function mergeActiveKiwiAugmentRows(rawAugments, kiwiRows, cdragonCherryRows = []) {
  const merged = Object.fromEntries(
    Object.entries(rawAugments).filter(([, info]) => !/BlankName|^GoH_/i.test(info.name))
  )
  const rarities = { kPrismatic: 'prismatic', kGold: 'gold', kSilver: 'silver' }
  for (const k of Array.isArray(kiwiRows) ? kiwiRows : []) {
    if (
      !k ||
      !String(k.mode || '')
        .toUpperCase()
        .includes('KIWI') ||
      Number(k.isPBE || 0) === 1
    )
      continue
    const id = String(k.augmentID ?? '')
    const name = typeof k.name_cn === 'string' ? k.name_cn.trim() : ''
    const rarity = rarities[k.level]
    if (
      !/^[1-9]\d{0,6}$/.test(id) ||
      !name ||
      /BlankName|^GoH_/i.test(name) ||
      !rarity ||
      merged[id]
    )
      continue
    merged[id] = { name, rarity: RARITY_FIX[id] || rarity }
  }
  for (const c of Array.isArray(cdragonCherryRows) ? cdragonCherryRows : []) {
    if (!c || typeof c !== 'object') continue
    const numId = Number(c.id)
    const id = String(c.id ?? '')
    const iconPath = String(c.augmentLargeIconPath || c.augmentSmallIconPath || '')
    if (
      !Number.isFinite(numId) ||
      numId < 7000 ||
      numId >= 10000 ||
      !/\/UX\/Kiwi\//i.test(iconPath)
    )
      continue
    const name = typeof c.nameTRA === 'string' ? c.nameTRA.trim() : ''
    const rarity = rarities[c.rarity]
    if (
      !/^[1-9]\d{0,6}$/.test(id) ||
      !name ||
      /BlankName|^GoH_|^ARAM_|Test|Placeholder/i.test(name) ||
      !rarity ||
      merged[id]
    )
      continue
    merged[id] = { name, rarity: RARITY_FIX[id] || rarity }
  }
  return merged
}

async function main() {
  console.log('1/5 Fetching latest.json & index.json from aramhex-data...')
  const [latest, indexManifest] = await Promise.all([
    fetchJsonWithFallback(ARAMHEX_BASES.map((b) => `${b}/latest.json`)),
    fetchJsonWithFallback(ARAMHEX_BASES.map((b) => `${b}/index.json`)).catch(() => ({
      datasets: []
    }))
  ])
  const patchPath = latest.path
  console.log(
    `   -> Patch ${latest.patch} (${patchPath}, seq=${latest.seq}, matches=${latest.matches})`
  )

  const fetchPatchFile = (file) =>
    fetchJsonWithFallback(ARAMHEX_BASES.map((b) => `${b}/${patchPath}/${file}`))

  console.log('2/5 Fetching stats tables, Tencent kiwi_augments, items.js, and CDragon...')
  // Fetch Tencent game.gtimg.cn endpoints sequentially to reuse keep-alive connections
  // and avoid simultaneous overseas TCP handshakes hitting 1s-TTL bad edge IPs.
  const fetchTencentAssets = async () => {
    const heroList = await fetchJsonWithFallback([
      'https://game.gtimg.cn/images/lol/act/img/js/heroList/hero_list.js'
    ])
    const kiwiAugments = await fetchJsonWithFallback([
      'https://game.gtimg.cn/images/lol/act/img/js/kiwi/kiwi_augments.json'
    ])
    const itemsJs = await fetchJsonWithFallback([
      'https://game.gtimg.cn/images/lol/act/img/js/items/items.js'
    ])
    return [heroList, kiwiAugments, itemsJs]
  }
  const [
    rawHeroes,
    rawAugments,
    rawHeroAugments,
    rawCoreBuilds,
    rawHeroItems,
    rawHeroAugmentItems,
    rawHeroSpells,
    rawItemMeta,
    rawHighHeroes,
    rawHighHeroAugments,
    [gtimgHeroList, gtimgKiwiAugments, gtimgItemsJs],
    cdragonCherry,
    cdragonArenaZh
  ] = await Promise.all([
    fetchPatchFile('heroes.json'),
    fetchPatchFile('augments.json'),
    fetchPatchFile('hero_augments.json'),
    fetchPatchFile('core_builds.json'),
    fetchPatchFile('hero_items.json'),
    fetchPatchFile('hero_augment_items.json'),
    fetchPatchFile('hero_spells.json'),
    fetchPatchFile('item_metadata.json'),
    latest.bands
      ? fetchPatchFile('bands/high/heroes.json').catch(() => null)
      : Promise.resolve(null),
    latest.bands
      ? fetchPatchFile('bands/high/hero_augments.json').catch(() => null)
      : Promise.resolve(null),
    fetchTencentAssets(),
    fetchJsonWithFallback([
      'https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/zh_cn/v1/cherry-augments.json'
    ]),
    fetchJsonWithFallback(['https://raw.communitydragon.org/latest/cdragon/arena/zh_cn.json'])
  ])

  console.log('3/5 Fetching Q/W/E skill max orders (non-Mayhem fallback) for 173 champions...')
  let existingHeroes = {}
  try {
    const existingRaw = await readFile(resolve(OUT_DIR, 'seed-bundle.json'), 'utf8')
    const existingParsed = JSON.parse(existingRaw)
    if (existingParsed && typeof existingParsed.heroes === 'object' && existingParsed.heroes) {
      existingHeroes = existingParsed.heroes
    }
  } catch {
    // First-time seed fetch with no previous bundle on disk.
  }
  const heroExtras = await fetchHeroMlolExtras(Object.keys(rawHeroes))
  let preservedSkillCount = 0
  for (const id of Object.keys(rawHeroes)) {
    if (!heroExtras.get(id)?.skillOrder && existingHeroes[id]?.skillOrder) preservedSkillCount++
  }
  console.log(
    `   -> Enriched ${heroExtras.size}/${Object.keys(rawHeroes).length} champions from MLOL` +
      (preservedSkillCount > 0 ? ` (preserved ${preservedSkillCount} from existing seed)` : '')
  )

  console.log('4/5 Indexing champions, 100% complete augments, items with 1-line briefs...')
  const gtimgById = new Map()
  for (const h of gtimgHeroList.hero || []) {
    gtimgById.set(String(h.heroId), h)
  }

  const kiwiById = new Map()
  const kiwiByName = new Map()
  for (const k of gtimgKiwiAugments || []) {
    kiwiById.set(String(k.augmentID), k)
    if (k.name_cn) kiwiByName.set(k.name_cn.trim(), k)
  }

  const gtItemById = new Map()
  for (const it of gtimgItemsJs?.items || []) {
    gtItemById.set(String(it.itemId), it)
  }

  const cherryById = new Map()
  const cherryByName = new Map()
  for (const c of cdragonCherry || []) {
    cherryById.set(String(c.id), c)
    if (c.nameTRA) cherryByName.set(c.nameTRA.trim(), c)
  }

  const arenaById = new Map()
  const arenaByName = new Map()
  const arenaByApi = new Map()
  for (const a of cdragonArenaZh?.augments || []) {
    arenaById.set(String(a.id), a)
    if (a.name) arenaByName.set(a.name.trim(), a)
    if (a.apiName) arenaByApi.set(a.apiName.toLowerCase(), a)
  }

  const augments = {}
  let missingDescCount = 0
  for (const [id, info] of Object.entries(
    mergeActiveKiwiAugmentRows(rawAugments, gtimgKiwiAugments, cdragonCherry)
  )) {
    const name = info.name
    const kiwi = kiwiById.get(id) || kiwiByName.get(name)
    const cherry = cherryById.get(id) || cherryByName.get(name)
    const strippedApi = cherry?.augmentNameId
      ? cherry.augmentNameId.replace(/^ARAM_/i, '').toLowerCase()
      : ''
    const arena =
      arenaById.get(id) ||
      arenaByName.get(name) ||
      (strippedApi ? arenaByApi.get(strippedApi) : undefined)

    let iconUrl = ''
    if (cherry?.augmentLargeIconPath) {
      const rel = cherry.augmentLargeIconPath
        .replace(/^\/lol-game-data\/assets\//i, '')
        .toLowerCase()
      iconUrl = `https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/${rel}`
    } else if (arena?.iconLarge) {
      iconUrl = `https://raw.communitydragon.org/latest/game/${arena.iconLarge.toLowerCase()}`
    } else {
      iconUrl = kiwi?.large_Icon || kiwi?.small_Icon || ''
    }

    const rawDescSource =
      arena?.desc || kiwi?.tooltip || kiwi?.desc || cherry?.summaryDescription || ''
    const desc = cleanAugmentDesc(rawDescSource, arena?.dataValues || {})
    if (!desc) missingDescCount++

    const py = pyIndex(name)
    const dTags = cherry?.augmentDisplayTags || []
    const rarity = RARITY_FIX[id] || info.rarity

    augments[id] = {
      id,
      name,
      rarity,
      desc:
        desc ||
        `${rarity === 'prismatic' ? '棱彩阶' : rarity === 'gold' ? '黄金阶' : '白银阶'}海斗专属强化符文`,
      iconUrl,
      tags: inferTags(name, desc, dTags),
      pinyinFull: py.full,
      pinyinInitials: py.initials
    }
  }
  console.log(
    `   -> Augments missing detailed text: ${missingDescCount}/${Object.keys(augments).length}`
  )

  const tempHeroWr = Object.values(rawHeroes)
    .map((h) => (h.wins + 150) / (h.games + 300))
    .sort((a, b) => b - a)

  const heroes = {}
  for (const [id, h] of Object.entries(rawHeroes)) {
    const gt = gtimgById.get(id)
    const ex = heroExtras.get(id)
    const alias = gt?.alias || `Hero${id}`
    const roles = (gt?.roles || ['fighter']).filter(Boolean)
    const atk = Number(gt?.attack || 5)
    const mag = Number(gt?.magic || 5)
    const def = Number(gt?.defense || 5)
    let damageType = 'MIXED'
    if (roles.includes('tank') && def >= 7 && mag < 8 && atk < 8) damageType = 'TANK'
    else if (mag >= atk + 3) damageType = 'AP'
    else if (atk >= mag + 2) damageType = 'AD'

    const smoothedWinRate = Number(((h.wins + 150) / (h.games + 300)).toFixed(5))
    const kw = gt?.keywords || `${h.name},${h.title},${alias}`
    const py = pyIndex(`${h.name}${h.title}`)

    const resolvedSkill = resolveFallbackSkillOrder(ex?.skillOrder, existingHeroes[id])
    heroes[id] = {
      id,
      alias,
      name: h.name,
      title: h.title,
      roles,
      damageType,
      avatarUrl: `https://game.gtimg.cn/images/lol/act/img/champion/${alias}.png`,
      games: h.games,
      wins: h.wins,
      winRate: h.win_rate,
      smoothedWinRate,
      pickRate: h.pick_rate,
      rank: h.rank,
      tier: computeTier(smoothedWinRate, h.pick_rate, tempHeroWr),
      skillOrder: resolvedSkill.skillOrder,
      skillOrderSource: resolvedSkill.skillOrderSource,
      pinyinFull: `${py.full},${kw.toLowerCase()}`,
      pinyinInitials: py.initials
    }
  }

  const items = {}
  for (const [id, im] of Object.entries(rawItemMeta)) {
    const gtIt = gtItemById.get(id)
    const fullDesc = String(gtIt?.item_desc || '').trim()
    const brief = extractItemBrief(fullDesc, gtIt?.plaintext || '')
    items[id] = {
      id,
      name: im.name,
      iconUrl: im.icon || `https://game.gtimg.cn/images/lol/act/img/item/${id}.png`,
      category: im.category || 'other',
      types: im.types || [],
      totalGold: im.total || Number(gtIt?.total || 0),
      brief,
      fullDesc
    }
  }

  const heroAugments = {}
  for (const [heroId, augMap] of Object.entries(rawHeroAugments)) {
    heroAugments[heroId] = Object.entries(augMap)
      .filter(([, st]) => st.games >= 15)
      .map(([augId, st]) => [augId, st.games, st.wins, st.low_sample ? 1 : 0])
  }

  const coreBuilds = {}
  for (const [heroId, list] of Object.entries(rawCoreBuilds)) {
    coreBuilds[heroId] = (list || []).slice(0, 8).map((b) => ({
      items: b.items,
      ordered: Boolean(b.ordered),
      games: b.games,
      winRate: Number((b.win ?? b.wins / Math.max(1, b.games)).toFixed(4)),
      pickRate: Number((b.pick ?? 0).toFixed(4))
    }))
  }

  const heroItems = {}
  for (const [heroId, itemMap] of Object.entries(rawHeroItems)) {
    heroItems[heroId] = Object.entries(itemMap)
      .filter(
        ([itemId, st]) =>
          st.games >= 80 && items[itemId] && !(items[itemId].types || []).includes('Boots')
      )
      .sort((a, b) => b[1].games - a[1].games)
      .slice(0, 28)
      .map(([itemId, st]) => [itemId, st.games, st.wins])
  }

  const heroAugmentItems = {}
  for (const [heroId, augMap] of Object.entries(rawHeroAugmentItems)) {
    const sub = {}
    for (const [augId, obj] of Object.entries(augMap)) {
      if (!obj.items || obj.items.length === 0) continue
      const top = obj.items.map((it) => [
        String(it.item),
        it.name || items[it.item]?.name || '',
        it.games,
        it.wins,
        { style: it.style, styleHolders: it.style_holders, lowSample: it.low_sample }
      ])
      if (top.length > 0) sub[augId] = top
    }
    if (Object.keys(sub).length > 0) heroAugmentItems[heroId] = sub
  }

  const heroSpells = {}
  for (const [heroId, spMap] of Object.entries(rawHeroSpells)) {
    heroSpells[heroId] = Object.entries(spMap)
      .filter(([, st]) => st.games >= 30)
      .sort((a, b) => b[1].games - a[1].games)
      .slice(0, 3)
      .map(([combo, st]) => [combo, st.games, st.wins])
  }

  const availableDatasets = (indexManifest.datasets || []).slice(0, 4).map((ds) => ({
    id: `${ds.patch}-${ds.mode}`,
    patch: ds.patch,
    mode: ds.mode,
    modeLabel: ds.mode_label || (ds.mode === 'normal' ? '常规' : ds.mode),
    path: ds.path,
    bandsAvailable: Boolean(ds.bands),
    activeBand: 'all',
    matchesValid: ds.matches_detail?.valid || ds.matches || 0
  }))

  const heroBaseRatesHigh = {}
  for (const [heroId, h] of Object.entries(rawHighHeroes || {})) {
    if (h && Number.isSafeInteger(h.games) && h.games > 0 && h.wins <= h.games) {
      heroBaseRatesHigh[heroId] = Number(((h.wins + 150) / (h.games + 300)).toFixed(5))
    }
  }
  const heroAugmentsHigh = {}
  for (const [heroId, augMap] of Object.entries(rawHighHeroAugments || {})) {
    if (!augMap || typeof augMap !== 'object') continue
    const rows = Object.entries(augMap)
      .filter(
        ([, st]) => st && Number.isSafeInteger(st.games) && st.games >= 100 && st.wins <= st.games
      )
      .map(([augId, st]) => [augId, st.games, st.wins])
    if (rows.length > 0) heroAugmentsHigh[heroId] = rows
  }

  const bundle = {
    meta: {
      patch: latest.patch,
      mode: latest.mode,
      modeLabel: latest.mode_label || '常规',
      activeBand: 'all',
      bandsAvailable: Boolean(latest.bands),
      seq: latest.seq,
      matchesValid: latest.matches,
      snapshotAt: latest.snapshot_at,
      sourceRepo: 'https://github.com/czgreat/aramhex-data',
      license: 'CC BY-NC 4.0',
      syncedAt: new Date().toISOString(),
      fromSource: 'bundled',
      availableDatasets
    },
    heroes,
    augments,
    items,
    heroAugments,
    ...(Object.keys(heroBaseRatesHigh).length > 0 ? { heroBaseRatesHigh } : {}),
    ...(Object.keys(heroAugmentsHigh).length > 0 ? { heroAugmentsHigh } : {}),
    coreBuilds,
    heroItems,
    heroAugmentItems,
    heroSpells
  }

  Object.assign(bundle, await enrichSeedBundle(bundle, fetchPatchFile, rawHeroItems))

  await mkdir(OUT_DIR, { recursive: true })
  const outPath = resolve(OUT_DIR, 'seed-bundle.json')
  const jsonStr = JSON.stringify(bundle)
  await writeFile(outPath, jsonStr, 'utf-8')
  const mb = (Buffer.byteLength(jsonStr) / 1024 / 1024).toFixed(2)
  console.log(
    `5/5 Wrote ${outPath} (${mb} MB) — ${Object.keys(heroes).length} heroes, ${Object.keys(augments).length} augments, ${Object.keys(items).length} items.`
  )
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error('Failed to build seed bundle:', err)
    process.exit(1)
  })
}
