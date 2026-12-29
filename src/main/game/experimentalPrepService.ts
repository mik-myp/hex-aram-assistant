import type {
  EffectiveBuildStyle,
  ExperimentalClientWritePreferences,
  ExperimentalWriteActionResult,
  FlashSlotPreference,
  HeroMeta,
  SeedBundle
} from '@shared/types'
import { resolveStyleBoots } from '../data/archetypeBuilder'
import { itemFitsStyle } from '../data/boundItemSelection'
import { buildHeroDetailGuide } from '../data/synergyEngine'
import { defaultBuildStyle } from '../ai/buildProfiles'
import { MANALESS_HERO_IDS } from '../ai/heroResources'
import { rankHeroStyleItems } from '../ai/heroItemPool'
import { canRecommendItem, isBootlessHero, itemConstraint } from '../ai/itemConstraints'
import { logDiag } from '../logger/diagLogger'
import type { LcuCredentials } from './lcuCredentials'
import { lcuReadOnlyGet } from './lcuReadOnly'
import {
  assertExperimentalWriteAllowed,
  lcuExperimentalWrite,
  type ExperimentalWriteTransport
} from './lcuExperimentalWrite'

export const HEXBUDDY_ITEM_SET_UID_PREFIX = 'hexbuddy-aram-mayhem-'

/**
 * League of Legends in-game shop sorts custom item sets by `sortrank` DESCENDING (higher = top).
 * Use a high int32 lead band (2,000,000,000..) so HexBuddy outranks third-party tools that use
 * large ranks (e.g. 1,000,000,000 or Unix timestamps ~1.8e9) while staying safely within int32.
 */
export const PRIMARY_SORTRANK_BASE = 2_000_000_000
export const SECONDARY_SORTRANK_BASE = 1_000

export const SUMMONER_SPELL_NAMES: Record<number, string> = {
  1: '净化',
  3: '虚弱',
  4: '闪现',
  6: '疾跑',
  7: '治疗',
  11: '惩戒',
  13: '清晰术',
  14: '引燃',
  21: '屏障',
  32: '雪球'
}

export interface LcuItemSetBlock {
  type: string
  recMath: boolean
  minSummonerLevel: number
  maxSummonerLevel: number
  showIfSummonerSpell: string
  hideIfSummonerSpell: string
  items: Array<{ id: string; count: number }>
}

export interface LcuItemSetEntry {
  uid: string
  title: string
  type: string
  map: string
  mode: string
  priority: boolean
  sortrank: number
  startedFrom: string
  associatedMaps: number[]
  associatedChampions: number[]
  preferredItemSlots: unknown[]
  blocks: LcuItemSetBlock[]
}

export interface LcuItemSetsEnvelope {
  accountId: number
  timestamp: number
  itemSets: LcuItemSetEntry[]
}

const FLASH_SPELL_ID = 4
const SNOWBALL_SPELL_ID = 32

function validPositiveInt(value: unknown): number | null {
  if (typeof value !== 'number' && (typeof value !== 'string' || !/^\d+$/.test(value))) return null
  const num = typeof value === 'number' ? value : Number(value)
  return Number.isSafeInteger(num) && num > 0 ? num : null
}

/**
 * Resolves the target [D, F] summoner spell pair for a champion.
 * Places Flash on the player's preferred slot (D or F) only when Flash is part of the recommended pair.
 */
export function resolveRecommendedSpellIds(
  bundle: SeedBundle,
  heroId: string,
  flashSlot: FlashSlotPreference
): { spellIds: [number, number]; label: string } {
  const guide = buildHeroDetailGuide(bundle, heroId)
  const rawIds = guide?.bestSpells[0]?.spellIds ?? [
    String(FLASH_SPELL_ID),
    String(SNOWBALL_SPELL_ID)
  ]
  const parsed = rawIds
    .map(validPositiveInt)
    .filter((id): id is number => id !== null)
    .filter((id, idx, arr) => arr.indexOf(id) === idx)

  const first = parsed[0] ?? FLASH_SPELL_ID
  const second = parsed[1] ?? (first === FLASH_SPELL_ID ? SNOWBALL_SPELL_ID : FLASH_SPELL_ID)
  let ordered: [number, number] = [first, second]

  if (ordered[0] === FLASH_SPELL_ID || ordered[1] === FLASH_SPELL_ID) {
    const other = ordered[0] === FLASH_SPELL_ID ? ordered[1] : ordered[0]
    ordered = flashSlot === 'D' ? [FLASH_SPELL_ID, other] : [other, FLASH_SPELL_ID]
  }

  const label = `${SUMMONER_SPELL_NAMES[ordered[0]] ?? ordered[0]} + ${SUMMONER_SPELL_NAMES[ordered[1]] ?? ordered[1]}`
  return { spellIds: ordered, label }
}

function makeBlock(title: string, itemIds: string[]): LcuItemSetBlock | null {
  const unique = [...new Set(itemIds.filter((id) => /^[1-9]\d{0,6}$/.test(id)))]
  if (unique.length === 0) return null
  return {
    type: title,
    recMath: false,
    minSummonerLevel: -1,
    maxSummonerLevel: -1,
    showIfSummonerSpell: '',
    hideIfSummonerSpell: '',
    items: unique.map((id) => ({ id, count: 1 }))
  }
}

const STYLE_STARTER_ITEMS: Record<EffectiveBuildStyle, readonly string[]> = {
  AP: ['3112', '3802', '1001', '2031', '2003'],
  AD_CRIT: ['3184', '1036', '1001', '2031', '2003'],
  AD_ONHIT: ['3184', '1053', '1001', '2031', '2003'],
  AD_CASTER: ['3177', '3134', '1001', '2031', '2003'],
  TANK: ['2051', '1028', '1001', '2031', '2003'],
  SUPPORT: ['3112', '3070', '1001', '2031', '2003']
}

const STYLE_COUNTER_AND_DEFENSE_ITEMS: Record<EffectiveBuildStyle, readonly string[]> = {
  AP: ['3916', '3165', '3135', '3137', '3157', '3102'],
  AD_CRIT: ['3123', '3033', '3036', '6673', '3139', '3072'],
  AD_ONHIT: ['3123', '3033', '3302', '3091', '3139', '3072'],
  AD_CASTER: ['3123', '6609', '6694', '3071', '6695', '6333', '3156', '3814'],
  TANK: ['3076', '3075', '3143', '2504', '4401', '3065', '6665'],
  SUPPORT: ['3916', '3165', '3222', '3190', '3107', '3504', '6616']
}

function isShopPurchasable(bundle: SeedBundle, itemId: string): boolean {
  if (!bundle.items[itemId]) return false
  const constraint = itemConstraint(bundle, itemId)
  return constraint.purchasable !== false && constraint.acquisition !== 'quest'
}

const MANA_STARTER_IDS = new Set(['3802', '3070', '1027', '3803'])
const PURE_AP_COMPONENT_IDS = new Set([
  '3108',
  '3113',
  '1052',
  '1026',
  '1058',
  '3802',
  '3145',
  '2508'
])
const PURE_AD_COMPONENT_IDS = new Set([
  '1036',
  '1037',
  '1038',
  '3134',
  '3133',
  '1053',
  '3077',
  '3144'
])

function buildStarterBlockItems(
  bundle: SeedBundle,
  heroId: string,
  style: EffectiveBuildStyle,
  coreItems: readonly string[]
): string[] {
  const manaless = MANALESS_HERO_IDS.has(heroId)
  const bootless = isBootlessHero(heroId)
  const result: string[] = []
  const push = (id: string, checkStyleFit = false): void => {
    if (result.length >= 6) return
    if (result.includes(id) || !isShopPurchasable(bundle, id)) return
    if (bootless && (id === '1001' || bundle.items[id]?.types.includes('Boots'))) return
    if (manaless && (MANA_STARTER_IDS.has(id) || bundle.items[id]?.types.includes('Mana'))) return
    if (checkStyleFit) {
      if (style.startsWith('AD_') && PURE_AP_COMPONENT_IDS.has(id)) return
      if (style === 'AP' && PURE_AD_COMPONENT_IDS.has(id)) return
    }
    result.push(id)
  }
  const firstCore = coreItems[0]
  const recipeFrom = firstCore ? (bundle.itemRecipes?.[firstCore]?.from ?? []) : []
  // Prioritize key 400g-1350g style-consistent recipe components of the first core item
  for (const compId of recipeFrom) {
    const gold = bundle.items[compId]?.totalGold ?? 0
    if (gold >= 400 && gold <= 1350) push(compId, true)
  }
  for (const id of STYLE_STARTER_ITEMS[style]) {
    push(id, false)
  }
  return result
}

function buildStyleShoeItems(
  bundle: SeedBundle,
  hero: HeroMeta,
  style: EffectiveBuildStyle,
  preferredBoots?: readonly string[]
): string[] {
  if (isBootlessHero(hero.id)) return []
  const base = resolveStyleBoots(bundle, hero, style, preferredBoots)
  const result = [...base]
  for (const defBoot of ['3111', '3047']) {
    if (!result.includes(defBoot) && isShopPurchasable(bundle, defBoot)) result.push(defBoot)
  }
  return result.slice(0, 4)
}

function buildStyleCounterBlockItems(
  bundle: SeedBundle,
  heroId: string,
  style: EffectiveBuildStyle,
  coreItems: readonly string[],
  situationalIds: readonly string[]
): string[] {
  const state = { myHeroId: heroId, currentItemIds: [], pickedAugmentIds: [] }
  const coreSet = new Set(coreItems)
  const result: string[] = []
  const push = (id: string, requireFit = false): void => {
    if (result.length >= 8) return
    if (result.includes(id) || coreSet.has(id) || !isShopPurchasable(bundle, id)) return
    const item = bundle.items[id]
    if (!item) return
    // Allow 800g anti-heal components directly; full items must pass champion/range legality.
    if (item.totalGold >= 2000) {
      if (!canRecommendItem(bundle, state, id)) return
      if (requireFit && !itemFitsStyle(bundle, id, style, style === 'AD_CRIT')) return
    }
    result.push(id)
  }
  for (const id of STYLE_COUNTER_AND_DEFENSE_ITEMS[style]) {
    push(id, false)
  }
  for (const id of situationalIds) {
    push(id, true)
  }
  return result
}

/**
 * Builds Presentation-A multi-archetype independent LCU Item Sets for the given hero.
 * Each distinct playstyle becomes its own clean, strictly style-isolated 4-block item set
 * under the `hexbuddy-aram-mayhem-*` UID namespace.
 */
export function buildHeroItemSetPayloads(bundle: SeedBundle, heroId: string): LcuItemSetEntry[] {
  const hero = bundle.heroes[heroId]
  const heroNum = validPositiveInt(heroId)
  if (!hero || !heroNum) return []

  const guide = buildHeroDetailGuide(bundle, heroId)
  const situationalIds = (guide?.situationalItems ?? []).map((row) => row.itemId)
  const state = { myHeroId: heroId, currentItemIds: [], pickedAugmentIds: [] }

  interface StyleDraft {
    title: string
    style: EffectiveBuildStyle
    coreItems: string[]
    boots?: string[]
  }
  const drafts: StyleDraft[] = []
  const seenTitles = new Set<string>()
  const seenCoreSets = new Set<string>()

  for (const arch of guide?.archetypes ?? []) {
    const style = arch.style ?? defaultBuildStyle(hero, bundle)
    const matchedPath = arch.buildPathId
      ? bundle.heroBuildPaths?.[heroId]?.find((p) => p.id === arch.buildPathId)
      : undefined
    const core: string[] = []
    const pushCore = (id: string, strictStyle: boolean): void => {
      if (core.length >= 6) return
      if (core.includes(id) || !isShopPurchasable(bundle, id)) return
      if (strictStyle && !itemFitsStyle(bundle, id, style, style === 'AD_CRIT')) return
      if (!canRecommendItem(bundle, state, id, core)) return
      core.push(id)
    }
    for (const id of arch.recommendedItems) pushCore(id, false)
    for (const row of matchedPath?.laterItems ?? []) pushCore(row.itemId, true)
    for (const id of rankHeroStyleItems(bundle, heroId, style)) pushCore(id, true)

    const cleanTitle = arch.title.trim()
    const coreSetSig = `${style}:${[...core].sort().join(',')}`
    if (
      !cleanTitle ||
      core.length === 0 ||
      seenTitles.has(cleanTitle) ||
      seenCoreSets.has(coreSetSig)
    )
      continue
    seenTitles.add(cleanTitle)
    seenCoreSets.add(coreSetSig)
    drafts.push({ title: cleanTitle, style, coreItems: core, boots: arch.boots })
    if (drafts.length >= 3) break
  }

  if (drafts.length === 0) {
    const style = defaultBuildStyle(hero, bundle)
    const fallbackCore = rankHeroStyleItems(bundle, heroId, style).slice(0, 6)
    if (fallbackCore.length > 0) {
      drafts.push({ title: `${hero.name} 核心推荐`, style, coreItems: fallbackCore })
    }
  }

  return drafts.flatMap((draft, index) => {
    const suffix = index === 0 ? '（主）' : '（副）'
    const starterIds = buildStarterBlockItems(bundle, heroId, draft.style, draft.coreItems)
    const bootIds = buildStyleShoeItems(bundle, hero, draft.style, draft.boots)
    const counterIds = buildStyleCounterBlockItems(
      bundle,
      heroId,
      draft.style,
      draft.coreItems,
      situationalIds
    )
    const blocks = [
      makeBlock('开局出门（1400金）', starterIds),
      makeBlock(`核心出装 · ${draft.title}`, draft.coreItems),
      makeBlock('推荐鞋靴', bootIds),
      makeBlock('局势针对与保命（重伤 / 穿透 / 防秒）', counterIds)
    ].filter((block): block is LcuItemSetBlock => block !== null)
    if (blocks.length === 0) return []
    return [
      {
        uid: `${HEXBUDDY_ITEM_SET_UID_PREFIX}${index}`,
        title: `HexBuddy · ${draft.title}${suffix}`,
        type: 'custom',
        map: 'any',
        mode: 'any',
        priority: index === 0,
        sortrank: PRIMARY_SORTRANK_BASE - index,
        startedFrom: 'blank',
        associatedMaps: [12],
        associatedChampions: [heroNum],
        preferredItemSlots: [],
        blocks
      }
    ]
  })
}

function extractExistingItemSets(
  raw: unknown,
  fallbackAccountId = 0
): {
  accountId: number
  allEntries: LcuItemSetEntry[]
  preserved: LcuItemSetEntry[]
  removedCount: number
} {
  const obj =
    raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const accountId = validPositiveInt(obj.accountId) ?? fallbackAccountId
  const list = Array.isArray(obj.itemSets) ? obj.itemSets : []
  const allEntries: LcuItemSetEntry[] = []
  const preserved: LcuItemSetEntry[] = []
  let removedCount = 0

  for (const entry of list) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
    const typed = entry as LcuItemSetEntry
    allEntries.push(typed)
    const uid = typeof typed.uid === 'string' ? typed.uid : ''
    if (uid.startsWith(HEXBUDDY_ITEM_SET_UID_PREFIX)) {
      removedCount++
      continue
    }
    preserved.push(typed)
  }

  return { accountId, allEntries, preserved, removedCount }
}

/**
 * Verifies whether the current LCU item-set list already contains HexBuddy's sets for `heroId`
 * in the desired lead/trailing order (both array position and descending `sortrank`).
 * Used to skip redundant PUTs and ignore our own LCU WebSocket echo events.
 */
export function isItemSetOrderSatisfied(
  existingRaw: unknown,
  heroId: string,
  expectedCount: number,
  focusByDefault: boolean,
  options?: { allowRankOnlyOrder?: boolean }
): boolean {
  const heroNum = validPositiveInt(heroId)
  if (!heroNum || expectedCount <= 0) return false
  const { allEntries } = extractExistingItemSets(existingRaw)
  const hexEntries: Array<{ idx: number; entry: LcuItemSetEntry }> = []
  const preservedEntries: Array<{ idx: number; entry: LcuItemSetEntry }> = []

  for (let idx = 0; idx < allEntries.length; idx++) {
    const entry = allEntries[idx]
    const uid = typeof entry.uid === 'string' ? entry.uid : ''
    if (uid.startsWith(HEXBUDDY_ITEM_SET_UID_PREFIX)) {
      hexEntries.push({ idx, entry })
    } else {
      preservedEntries.push({ idx, entry })
    }
  }

  const allowRankOnlyOrder = options?.allowRankOnlyOrder === true
  const matchingHexEntries = allowRankOnlyOrder
    ? (() => {
        const byUid = new Map<string, { idx: number; entry: LcuItemSetEntry }>()
        for (const row of hexEntries) {
          const champs = Array.isArray(row.entry.associatedChampions)
            ? row.entry.associatedChampions
            : []
          const maps = Array.isArray(row.entry.associatedMaps) ? row.entry.associatedMaps : []
          if (!champs.includes(heroNum) || !maps.includes(12)) continue
          const prev = byUid.get(row.entry.uid)
          if (!prev || row.entry.sortrank > prev.entry.sortrank) {
            byUid.set(row.entry.uid, row)
          }
        }
        const ordered: Array<{ idx: number; entry: LcuItemSetEntry }> = []
        for (let i = 0; i < expectedCount; i++) {
          const found = byUid.get(`${HEXBUDDY_ITEM_SET_UID_PREFIX}${i}`)
          if (!found) return null
          ordered.push(found)
        }
        return ordered
      })()
    : hexEntries

  if (!matchingHexEntries || matchingHexEntries.length !== expectedCount) return false
  for (let i = 0; i < expectedCount; i++) {
    const row = matchingHexEntries[i]
    if (row.entry.uid !== `${HEXBUDDY_ITEM_SET_UID_PREFIX}${i}`) return false
    const champs = Array.isArray(row.entry.associatedChampions) ? row.entry.associatedChampions : []
    const maps = Array.isArray(row.entry.associatedMaps) ? row.entry.associatedMaps : []
    if (!champs.includes(heroNum) || !maps.includes(12)) return false
    if (typeof row.entry.sortrank !== 'number' || !Number.isFinite(row.entry.sortrank)) return false
    if (i > 0 && row.entry.sortrank >= matchingHexEntries[i - 1].entry.sortrank) return false
  }

  const firstHexIdx = matchingHexEntries[0].idx
  const lastHexIdx = matchingHexEntries[matchingHexEntries.length - 1].idx
  const minHexRank = matchingHexEntries[matchingHexEntries.length - 1].entry.sortrank
  const maxHexRank = matchingHexEntries[0].entry.sortrank

  if (focusByDefault) {
    if (!allowRankOnlyOrder && (firstHexIdx !== 0 || lastHexIdx !== expectedCount - 1)) return false
    if (maxHexRank < PRIMARY_SORTRANK_BASE - expectedCount) return false
    for (const { entry } of preservedEntries) {
      const rank =
        typeof entry.sortrank === 'number' && Number.isFinite(entry.sortrank) ? entry.sortrank : 0
      if (rank >= minHexRank) return false
    }
    return true
  }

  if (preservedEntries.length === 0) return true
  const lastPreservedIdx = preservedEntries[preservedEntries.length - 1].idx
  if (!allowRankOnlyOrder && firstHexIdx <= lastPreservedIdx) return false
  for (const { entry } of preservedEntries) {
    const rank =
      typeof entry.sortrank === 'number' && Number.isFinite(entry.sortrank) ? entry.sortrank : 0
    if (
      allowRankOnlyOrder
        ? rank < maxHexRank || (rank > 0 && rank <= maxHexRank)
        : rank <= maxHexRank
    )
      return false
  }
  return true
}

/**
 * Pure Read-Modify-Write merge preserving all non-HexBuddy item sets (WeGame + player custom sets).
 * Harmonizes array order, `priority`, and DESCENDING `sortrank` (higher = top in LoL in-game shop)
 * so the chosen ordering (HexBuddy first vs WeGame first) is honored cleanly.
 */
export function mergeHeroItemSets(
  existingRaw: unknown,
  nextSets: LcuItemSetEntry[],
  focusByDefault: boolean,
  fallbackAccountId = 0
): { envelope: LcuItemSetsEnvelope; removedCount: number; preserved: LcuItemSetEntry[] } {
  const { accountId, preserved, removedCount } = extractExistingItemSets(
    existingRaw,
    fallbackAccountId
  )
  if (nextSets.length === 0) {
    return {
      envelope: {
        accountId,
        timestamp: Date.now(),
        itemSets: preserved
      },
      removedCount,
      preserved
    }
  }
  const orderedHexSets = nextSets.map((entry, idx) => ({
    ...entry,
    priority: focusByDefault ? idx === 0 : false,
    sortrank: Math.max(0, (focusByDefault ? PRIMARY_SORTRANK_BASE : SECONDARY_SORTRANK_BASE) - idx)
  }))
  const orderedPreserved = preserved.map((entry, idx) => ({
    ...entry,
    priority: focusByDefault ? false : entry.priority,
    sortrank: Math.max(0, (focusByDefault ? SECONDARY_SORTRANK_BASE : PRIMARY_SORTRANK_BASE) - idx)
  }))
  const combined = focusByDefault
    ? [...orderedHexSets, ...orderedPreserved]
    : [...orderedPreserved, ...orderedHexSets]
  return {
    envelope: {
      accountId,
      timestamp: Date.now(),
      itemSets: combined
    },
    removedCount,
    preserved
  }
}

export async function applyRecommendedSpellsToClient(params: {
  creds: LcuCredentials | null
  prefs: ExperimentalClientWritePreferences | undefined | null
  bundle: SeedBundle
  heroId: string | null
  transport?: ExperimentalWriteTransport
}): Promise<ExperimentalWriteActionResult> {
  const { creds, prefs, bundle, heroId, transport } = params
  if (!heroId || !bundle.heroes[heroId]) {
    return { ok: false, code: 'NO_HERO', message: '请先选定英雄后再同步召唤师技能' }
  }
  const flashSlot: FlashSlotPreference = prefs?.flashSlot === 'D' ? 'D' : 'F'
  const { spellIds, label } = resolveRecommendedSpellIds(bundle, heroId, flashSlot)
  const res = await lcuExperimentalWrite({
    creds,
    prefs,
    feature: 'spell-sync',
    path: '/lol-champ-select/v1/session/my-selection',
    method: 'PATCH',
    body: { spell1Id: spellIds[0], spell2Id: spellIds[1] },
    transport
  })
  logDiag(
    'EXP-SPELL',
    `apply hero=${heroId} spells=${spellIds[0]}+${spellIds[1]} flash=${flashSlot} ok=${res.ok}`
  )
  return res.ok
    ? { ok: true, message: `已同步推荐技能：${label}` }
    : { ok: false, code: res.errorCode, message: res.errorMessage ?? '同步召唤师技能失败' }
}

type ItemSetPrefs = ExperimentalClientWritePreferences | undefined | null

interface ItemSetAccess {
  creds: LcuCredentials | null
  prefs: ItemSetPrefs | (() => ItemSetPrefs)
  readJson?: <T>(path: string) => Promise<T | null>
  transport?: ExperimentalWriteTransport
}

function itemSetPrefs(access: ItemSetAccess): ItemSetPrefs {
  return typeof access.prefs === 'function' ? access.prefs() : access.prefs
}

/** Both operations PUT the whole list. A missing or partial snapshot is never an empty list. */
async function readItemSetSnapshot(
  creds: LcuCredentials,
  readJson: NonNullable<ItemSetAccess['readJson']> = (path) => lcuReadOnlyGet(creds, path, 3000)
) {
  const summoner = await readJson<Record<string, unknown>>(
    '/lol-summoner/v1/current-summoner'
  ).catch(() => null)
  const summonerId = validPositiveInt(summoner?.summonerId)
  if (!summonerId) {
    logDiag('EXP-ITEMS', 'read failed reason=summoner-unavailable')
    return {
      ok: false,
      code: 'SUMMONER_UNAVAILABLE',
      message: '暂时无法读取当前客户端账号信息'
    } as const
  }
  const path = `/lol-item-sets/v1/item-sets/${summonerId}/sets`
  const existing = await readJson<Record<string, unknown>>(path).catch(() => null)
  const accountId = validPositiveInt(summoner?.accountId) ?? 0
  const owner = validPositiveInt(existing?.accountId)
  // Legacy / third-party (e.g. WeGame) sets may omit `uid`; only require every entry to be an object.
  if (
    !Array.isArray(existing?.itemSets) ||
    !existing.itemSets.every(
      (entry) => entry !== null && typeof entry === 'object' && !Array.isArray(entry)
    ) ||
    (existing.accountId !== undefined && existing.accountId !== 0 && owner === null) ||
    (accountId > 0 && owner !== null && owner !== accountId)
  ) {
    logDiag('EXP-ITEMS', 'read failed reason=item-sets-unavailable')
    return {
      ok: false,
      code: 'ITEM_SETS_UNAVAILABLE',
      message: '无法完整读取现有商店方案，已停止操作，请稍后重试'
    } as const
  }
  return { ok: true, existing, accountId, path } as const
}

export async function syncHeroItemSetsToClient(
  params: ItemSetAccess & {
    bundle: SeedBundle
    heroId: string | null
    skipIfSatisfied?: boolean
    allowRankOnlyOrder?: boolean
    trigger?: string
  }
): Promise<
  ExperimentalWriteActionResult & {
    syncedCount?: number
    skipped?: boolean
    usedSingleSetFallback?: boolean
  }
> {
  const {
    creds,
    bundle,
    heroId,
    skipIfSatisfied = false,
    allowRankOnlyOrder = false,
    trigger = 'manual',
    transport
  } = params
  const gate = assertExperimentalWriteAllowed(itemSetPrefs(params), 'item-sets')
  if (!gate.allowed) {
    return { ok: false, code: gate.code, message: gate.reason }
  }
  if (!creds) {
    return { ok: false, code: 'CLIENT_OFFLINE', message: '未检测到正在运行的英雄联盟客户端' }
  }
  if (!heroId || !bundle.heroes[heroId]) {
    return { ok: false, code: 'NO_HERO', message: '请先选定英雄后再写入商店出装方案' }
  }
  const sets = buildHeroItemSetPayloads(bundle, heroId)
  if (sets.length === 0) {
    return { ok: false, code: 'NO_BUILD', message: '该英雄暂无可写入的推荐出装方案' }
  }

  const snapshot = await readItemSetSnapshot(creds, params.readJson)
  if (!snapshot.ok) return snapshot
  const { existing, path, accountId } = snapshot
  const prefs = itemSetPrefs(params)
  const focusByDefault = prefs?.focusItemSetByDefault !== false
  if (
    skipIfSatisfied &&
    isItemSetOrderSatisfied(existing, heroId, sets.length, focusByDefault, { allowRankOnlyOrder })
  ) {
    logDiag(
      'EXP-ITEMS',
      `sync hero=${heroId} trigger=${trigger} sets=${sets.length} focus=${focusByDefault} skipped=already-ordered ok=true`
    )
    return {
      ok: true,
      syncedCount: sets.length,
      skipped: true,
      ...(allowRankOnlyOrder ? { usedSingleSetFallback: true } : {}),
      message: '商店出装方案已就绪'
    }
  }
  const { envelope, preserved } = mergeHeroItemSets(existing, sets, focusByDefault, accountId)
  const envelopeBytes = Buffer.byteLength(JSON.stringify(envelope), 'utf-8')
  const heroNum = validPositiveInt(heroId)
  const sameHeroPreservedEntries = preserved.filter((entry) => {
    const champs = Array.isArray(entry.associatedChampions) ? entry.associatedChampions : []
    return champs.length === 0 || (heroNum !== null && champs.includes(heroNum))
  })
  const sameHeroPreserved = sameHeroPreservedEntries.length
  const maxPreservedRank = preserved.reduce(
    (max, entry) =>
      typeof entry.sortrank === 'number' && Number.isFinite(entry.sortrank)
        ? Math.max(max, entry.sortrank)
        : max,
    0
  )
  const minPreservedRank =
    preserved.length > 0
      ? preserved.reduce(
          (min, entry) =>
            typeof entry.sortrank === 'number' && Number.isFinite(entry.sortrank)
              ? Math.min(min, entry.sortrank)
              : min,
          Number.POSITIVE_INFINITY
        )
      : 0
  const topPreservedType =
    typeof sameHeroPreservedEntries[0]?.type === 'string'
      ? sameHeroPreservedEntries[0].type.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 16) || 'none'
      : 'none'
  const res = await lcuExperimentalWrite({
    creds,
    prefs: itemSetPrefs(params),
    feature: 'item-sets',
    path,
    method: 'PUT',
    body: envelope,
    transport
  })
  logDiag(
    'EXP-ITEMS',
    `sync hero=${heroId} trigger=${trigger} sets=${sets.length} focus=${focusByDefault} preserved=${preserved.length} sameHero=${sameHeroPreserved} maxRank=${maxPreservedRank} minRank=${Number.isFinite(minPreservedRank) ? minPreservedRank : 0} topType=${topPreservedType} bytes=${envelopeBytes} ok=${res.ok}`
  )
  if (res.ok) {
    return {
      ok: true,
      syncedCount: sets.length,
      message: `已写入 ${sets.length} 套流派出装方案`
    }
  }

  // Riot LCU PUT /lol-item-sets/v1/item-sets/{summonerId}/sets rejects large envelopes with HTTP 413
  // when the player already has many saved item sets (~25+). Fall back to single-set POST so all
  // existing player sets stay intact without exceeding LCU's Content-Length limit.
  if (res.statusCode === 413) {
    if (
      isItemSetOrderSatisfied(existing, heroId, sets.length, focusByDefault, {
        allowRankOnlyOrder: true
      })
    ) {
      logDiag(
        'EXP-ITEMS',
        `sync hero=${heroId} trigger=${trigger} fallback=post-single skipped=already-ranked preserved=${preserved.length} ok=true`
      )
      return {
        ok: true,
        syncedCount: sets.length,
        skipped: true,
        usedSingleSetFallback: true,
        message: '商店出装方案已就绪'
      }
    }
    const safeMinPreserved = Number.isFinite(minPreservedRank) ? minPreservedRank : 0
    const primaryRankBase = Math.min(
      2_147_483_000,
      Math.max(PRIMARY_SORTRANK_BASE, maxPreservedRank + sets.length + 100)
    )
    const secondaryRankBase =
      safeMinPreserved > sets.length ? Math.min(SECONDARY_SORTRANK_BASE, safeMinPreserved - 1) : 0
    const singleSets: LcuItemSetEntry[] = sets.map((entry, idx) => ({
      ...entry,
      priority: focusByDefault ? idx === 0 : false,
      sortrank: Math.max(0, (focusByDefault ? primaryRankBase : secondaryRankBase) - idx)
    }))
    let postFailed: { errorCode?: string; errorMessage?: string; statusCode: number } | null = null
    for (const singleSet of singleSets) {
      const postRes = await lcuExperimentalWrite({
        creds,
        prefs: itemSetPrefs(params),
        feature: 'item-sets',
        path,
        method: 'POST',
        body: singleSet,
        transport
      })
      if (!postRes.ok) {
        postFailed = postRes
        break
      }
    }
    logDiag(
      'EXP-ITEMS',
      `sync hero=${heroId} trigger=${trigger} fallback=post-single sets=${singleSets.length} preserved=${preserved.length} ok=${!postFailed}${postFailed ? ` status=${postFailed.statusCode}` : ''}`
    )
    if (!postFailed) {
      return {
        ok: true,
        syncedCount: singleSets.length,
        usedSingleSetFallback: true,
        message: `已写入 ${singleSets.length} 套流派出装方案（客户端原有方案较多，已自动切换单套写入）`
      }
    }
    if (postFailed.statusCode === 413) {
      return {
        ok: false,
        code: 'HTTP_413',
        message: `客户端现有 ${preserved.length} 套出装方案已超出容量上限（HTTP 413），请在 LOL 客户端「藏品 → 装备」中删除部分闲置方案后重试`
      }
    }
    return {
      ok: false,
      code: postFailed.errorCode,
      message: postFailed.errorMessage ?? '写入商店出装方案失败'
    }
  }

  return { ok: false, code: res.errorCode, message: res.errorMessage ?? '写入商店出装方案失败' }
}

export async function clearHexBuddyItemSetsFromClient(
  params: ItemSetAccess
): Promise<ExperimentalWriteActionResult> {
  const { creds, transport } = params
  const gate = assertExperimentalWriteAllowed(itemSetPrefs(params), 'item-sets')
  if (!gate.allowed) {
    return { ok: false, code: gate.code, message: gate.reason }
  }
  if (!creds) {
    return { ok: false, code: 'CLIENT_OFFLINE', message: '未检测到正在运行的英雄联盟客户端' }
  }
  const snapshot = await readItemSetSnapshot(creds, params.readJson)
  if (!snapshot.ok) return snapshot
  const { existing, path, accountId } = snapshot
  const { envelope, removedCount, preserved } = mergeHeroItemSets(existing, [], false, accountId)
  if (removedCount === 0) {
    logDiag('EXP-ITEMS', 'clear removed=0 ok=true')
    return { ok: true, message: '客户端中当前没有 HexBuddy 写入的商店方案' }
  }
  const res = await lcuExperimentalWrite({
    creds,
    prefs: itemSetPrefs(params),
    feature: 'item-sets',
    path,
    method: 'PUT',
    body: envelope,
    transport
  })
  logDiag('EXP-ITEMS', `clear removed=${removedCount} preserved=${preserved.length} ok=${res.ok}`)
  if (!res.ok && res.statusCode === 413) {
    return {
      ok: false,
      code: 'HTTP_413',
      message: `客户端现有 ${preserved.length} 套出装方案体积超出接口上限（HTTP 413），请先在 LOL 客户端「藏品 → 装备」中手动删除部分闲置方案后再试`
    }
  }
  return res.ok
    ? { ok: true, message: `已清除 ${removedCount} 套 HexBuddy 商店出装方案` }
    : { ok: false, code: res.errorCode, message: res.errorMessage ?? '清除商店方案失败' }
}
