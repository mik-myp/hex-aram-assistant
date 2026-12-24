import type {
  ExperimentalClientWritePreferences,
  ExperimentalWriteActionResult,
  FlashSlotPreference,
  SeedBundle
} from '@shared/types'
import { buildHeroDetailGuide } from '../data/synergyEngine'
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
 * Keep the chosen lead group at 50000.. and trailing group at 1000.. so both array order,
 * `priority`, and descending `sortrank` agree cleanly.
 */
const PRIMARY_SORTRANK_BASE = 50_000
const SECONDARY_SORTRANK_BASE = 1_000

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

/**
 * Builds Presentation-A multi-archetype independent LCU Item Sets for the given hero.
 * Each distinct playstyle becomes its own clean item set under the `hexbuddy-aram-mayhem-*` UID namespace.
 */
export function buildHeroItemSetPayloads(bundle: SeedBundle, heroId: string): LcuItemSetEntry[] {
  const hero = bundle.heroes[heroId]
  const heroNum = validPositiveInt(heroId)
  if (!hero || !heroNum) return []

  const guide = buildHeroDetailGuide(bundle, heroId)
  const bootIds = [
    ...(hero.topShoes?.map((s) => s.itemId) ?? []),
    ...(guide?.referenceBootIds ?? [])
  ].slice(0, 3)
  const situationalIds = (guide?.situationalItems ?? []).map((row) => row.itemId).slice(0, 6)
  const fallbackCore = guide?.coreBuilds[0]?.items ?? []

  interface StyleDraft {
    title: string
    coreItems: string[]
  }
  const drafts: StyleDraft[] = []
  const seenTitles = new Set<string>()

  for (const arch of guide?.archetypes ?? []) {
    const core = [...new Set([...arch.recommendedItems, ...fallbackCore])].slice(0, 6)
    const cleanTitle = arch.title.trim()
    if (!cleanTitle || core.length === 0 || seenTitles.has(cleanTitle)) continue
    seenTitles.add(cleanTitle)
    drafts.push({ title: cleanTitle, coreItems: core })
    if (drafts.length >= 3) break
  }

  if (drafts.length === 0 && fallbackCore.length > 0) {
    drafts.push({ title: `${hero.name} 核心推荐`, coreItems: fallbackCore.slice(0, 6) })
  }

  return drafts.flatMap((draft, index) => {
    const suffix = index === 0 ? '（主）' : '（副）'
    const blocks = [
      makeBlock('推荐鞋靴', bootIds),
      makeBlock(`核心大件 · ${draft.title}`, draft.coreItems),
      makeBlock('局势备选与克制', situationalIds)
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

function extractExistingItemSets(raw: unknown): {
  accountId: number
  preserved: LcuItemSetEntry[]
  removedCount: number
} {
  const obj =
    raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {}
  const accountId = validPositiveInt(obj.accountId) ?? 0
  const list = Array.isArray(obj.itemSets) ? obj.itemSets : []
  const preserved: LcuItemSetEntry[] = []
  let removedCount = 0

  for (const entry of list) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
    const rec = entry as Record<string, unknown>
    const uid = typeof rec.uid === 'string' ? rec.uid : ''
    if (uid.startsWith(HEXBUDDY_ITEM_SET_UID_PREFIX)) {
      removedCount++
      continue
    }
    preserved.push(entry as LcuItemSetEntry)
  }

  return { accountId, preserved, removedCount }
}

/**
 * Pure Read-Modify-Write merge preserving all non-HexBuddy item sets (WeGame + player custom sets).
 * Harmonizes array order, `priority`, and DESCENDING `sortrank` (higher = top in LoL in-game shop)
 * so the chosen ordering (HexBuddy first vs WeGame first) is honored cleanly.
 */
export function mergeHeroItemSets(
  existingRaw: unknown,
  nextSets: LcuItemSetEntry[],
  focusByDefault: boolean
): { envelope: LcuItemSetsEnvelope; removedCount: number; preserved: LcuItemSetEntry[] } {
  const { accountId, preserved, removedCount } = extractExistingItemSets(existingRaw)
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

async function readCurrentSummonerId(
  creds: LcuCredentials,
  readJson: <T>(path: string) => Promise<T | null>
): Promise<number | null> {
  const summoner = await readJson<Record<string, unknown>>('/lol-summoner/v1/current-summoner')
  return validPositiveInt(summoner?.summonerId)
}

export async function syncHeroItemSetsToClient(params: {
  creds: LcuCredentials | null
  prefs: ExperimentalClientWritePreferences | undefined | null
  bundle: SeedBundle
  heroId: string | null
  readJson?: <T>(path: string) => Promise<T | null>
  transport?: ExperimentalWriteTransport
}): Promise<ExperimentalWriteActionResult & { syncedCount?: number }> {
  const { creds, prefs, bundle, heroId, transport } = params
  const gate = assertExperimentalWriteAllowed(prefs, 'item-sets')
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

  const readJson = params.readJson ?? (<T>(path: string) => lcuReadOnlyGet<T>(creds, path, 3000))
  const summonerId = await readCurrentSummonerId(creds, readJson)
  if (!summonerId) {
    logDiag('EXP-ITEMS', `sync hero=${heroId} ok=false reason=summoner-unavailable`)
    return { ok: false, code: 'SUMMONER_UNAVAILABLE', message: '暂时无法读取当前客户端账号信息' }
  }

  const existing = await readJson<unknown>(`/lol-item-sets/v1/item-sets/${summonerId}/sets`)
  const focusByDefault = prefs?.focusItemSetByDefault !== false
  const { envelope, preserved } = mergeHeroItemSets(existing, sets, focusByDefault)
  const heroNum = validPositiveInt(heroId)
  const sameHeroPreserved = preserved.filter((entry) => {
    const champs = Array.isArray(entry.associatedChampions) ? entry.associatedChampions : []
    return champs.length === 0 || (heroNum !== null && champs.includes(heroNum))
  }).length
  const maxPreservedRank = preserved.reduce(
    (max, entry) =>
      typeof entry.sortrank === 'number' && Number.isFinite(entry.sortrank)
        ? Math.max(max, entry.sortrank)
        : max,
    0
  )
  const res = await lcuExperimentalWrite({
    creds,
    prefs,
    feature: 'item-sets',
    path: `/lol-item-sets/v1/item-sets/${summonerId}/sets`,
    method: 'PUT',
    body: envelope,
    transport
  })
  logDiag(
    'EXP-ITEMS',
    `sync hero=${heroId} sets=${sets.length} focus=${focusByDefault} preserved=${preserved.length} sameHero=${sameHeroPreserved} maxRank=${maxPreservedRank} ok=${res.ok}`
  )
  return res.ok
    ? {
        ok: true,
        syncedCount: sets.length,
        message: `已写入 ${sets.length} 套流派出装方案（${focusByDefault ? 'HexBuddy 装备在前' : 'WeGame 装备在前'}）`
      }
    : { ok: false, code: res.errorCode, message: res.errorMessage ?? '写入商店出装方案失败' }
}

export async function clearHexBuddyItemSetsFromClient(params: {
  creds: LcuCredentials | null
  prefs: ExperimentalClientWritePreferences | undefined | null
  readJson?: <T>(path: string) => Promise<T | null>
  transport?: ExperimentalWriteTransport
}): Promise<ExperimentalWriteActionResult> {
  const { creds, prefs, transport } = params
  const gate = assertExperimentalWriteAllowed(prefs, 'item-sets')
  if (!gate.allowed) {
    return { ok: false, code: gate.code, message: gate.reason }
  }
  if (!creds) {
    return { ok: false, code: 'CLIENT_OFFLINE', message: '未检测到正在运行的英雄联盟客户端' }
  }
  const readJson = params.readJson ?? (<T>(path: string) => lcuReadOnlyGet<T>(creds, path, 3000))
  const summonerId = await readCurrentSummonerId(creds, readJson)
  if (!summonerId) {
    return { ok: false, code: 'SUMMONER_UNAVAILABLE', message: '暂时无法读取当前客户端账号信息' }
  }
  const existing = await readJson<unknown>(`/lol-item-sets/v1/item-sets/${summonerId}/sets`)
  const { envelope, removedCount } = mergeHeroItemSets(existing, [], false)
  if (removedCount === 0) {
    logDiag('EXP-ITEMS', 'clear removed=0 ok=true')
    return { ok: true, message: '客户端中当前没有 HexBuddy 写入的商店方案' }
  }
  const res = await lcuExperimentalWrite({
    creds,
    prefs,
    feature: 'item-sets',
    path: `/lol-item-sets/v1/item-sets/${summonerId}/sets`,
    method: 'PUT',
    body: envelope,
    transport
  })
  logDiag('EXP-ITEMS', `clear removed=${removedCount} ok=${res.ok}`)
  return res.ok
    ? { ok: true, message: `已清除 ${removedCount} 套 HexBuddy 商店出装方案` }
    : { ok: false, code: res.errorCode, message: res.errorMessage ?? '清除商店方案失败' }
}
