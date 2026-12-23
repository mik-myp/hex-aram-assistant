import { toPinyinIndex } from '@shared/pinyin'
import type { AugmentMeta, HeroMeta, HeroRole, ItemMeta, SeedBundle } from '@shared/types'
import { cleanRiotDescText, mergeCdragonKiwiAugments } from './catalogSelfHeal'

export const LCU_STATIC_CATALOG_PATHS = {
  champions: '/lol-game-data/assets/v1/champion-summary.json',
  items: '/lol-game-data/assets/v1/items.json',
  perks: '/lol-game-data/assets/v1/perks.json',
  perkStyles: '/lol-game-data/assets/v1/perkstyles.json',
  cherryAugments: '/lol-game-data/assets/v1/cherry-augments.json'
} as const

export const LCU_STATIC_ASSET_MAX_BYTES = 12_000_000

const VALID_HERO_ROLES = new Set<HeroRole>([
  'mage',
  'marksman',
  'tank',
  'fighter',
  'assassin',
  'support'
])

export interface LcuPerkEntry {
  id: string
  name: string
  shortDesc: string
}

export interface LcuPerkStyleEntry {
  id: string
  name: string
}

export interface LcuPerksCatalog {
  perks: Record<string, LcuPerkEntry>
  styles: Record<string, LcuPerkStyleEntry>
}

export interface LcuCatalogHealSummary {
  changed: boolean
  healedHeroes: number
  healedItems: number
  healedAugments: number
  perksCount: number
  perkStylesCount: number
}

function normalizeHeroRoles(raw: unknown): HeroRole[] {
  if (!Array.isArray(raw)) return ['fighter']
  const roles = raw
    .map((item) => (typeof item === 'string' ? item.trim().toLowerCase() : ''))
    .filter((role): role is HeroRole => VALID_HERO_ROLES.has(role as HeroRole))
  return roles.length > 0 ? [...new Set(roles)] : ['fighter']
}

function safeNumericId(value: unknown): string | null {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return String(value)
  if (typeof value === 'string' && /^[1-9]\d{0,7}$/.test(value.trim())) return value.trim()
  return null
}

function safeChampionAlias(value: unknown): string {
  if (typeof value !== 'string') return ''
  const trimmed = value.trim()
  return /^[A-Za-z][A-Za-z0-9_]{0,40}$/.test(trimmed) ? trimmed : ''
}

/**
 * Pure read-only merge for `/lol-game-data/assets/v1/champion-summary.json`.
 * Never fabricates statistical samples; fills missing heroes or placeholder aliases/avatars only.
 */
export function mergeLcuChampionSummary(
  heroes: Record<string, HeroMeta>,
  rawPayload: unknown
): { heroes: Record<string, HeroMeta>; healedCount: number } {
  if (!Array.isArray(rawPayload)) return { heroes, healedCount: 0 }
  let merged: Record<string, HeroMeta> | null = null
  let healedCount = 0

  for (const raw of rawPayload) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
    const row = raw as Record<string, unknown>
    const id = safeNumericId(row.id)
    const name = typeof row.name === 'string' ? row.name.trim() : ''
    if (!id || !name || /^none$/i.test(name)) continue
    const alias = safeChampionAlias(row.alias)
    const roles = normalizeHeroRoles(row.roles)
    const avatarUrl = alias ? `https://game.gtimg.cn/images/lol/act/img/champion/${alias}.png` : ''
    const existing = (merged ?? heroes)[id]

    if (!existing) {
      merged ??= { ...heroes }
      const py = toPinyinIndex(`${name}${alias}`)
      merged[id] = {
        id,
        alias: alias || `Hero${id}`,
        name,
        title: '',
        roles,
        damageType: 'MIXED',
        avatarUrl,
        games: 0,
        wins: 0,
        winRate: 0.5,
        smoothedWinRate: 0.5,
        pickRate: 0,
        rank: 0,
        tier: 'T3',
        pinyinFull: py.full,
        pinyinInitials: py.initials
      }
      healedCount++
      continue
    }

    const needsAlias = Boolean(alias) && (!existing.alias || existing.alias.startsWith('Hero'))
    const needsAvatar = Boolean(avatarUrl) && !existing.avatarUrl
    const needsName = !existing.name
    if (needsAlias || needsAvatar || needsName) {
      merged ??= { ...heroes }
      const nextName = existing.name || name
      const py = needsName
        ? toPinyinIndex(`${nextName}${existing.title}`)
        : { full: existing.pinyinFull, initials: existing.pinyinInitials }
      merged[id] = {
        ...existing,
        name: nextName,
        alias: needsAlias ? alias : existing.alias,
        avatarUrl: needsAvatar ? avatarUrl : existing.avatarUrl,
        pinyinFull: py.full,
        pinyinInitials: py.initials
      }
      healedCount++
    }
  }

  return { heroes: merged ?? heroes, healedCount }
}

/**
 * Pure read-only merge for `/lol-game-data/assets/v1/items.json`.
 * Adds missing item metadata or fills missing descriptions without altering existing catalog items.
 */
export function mergeLcuItems(
  items: Record<string, ItemMeta>,
  rawPayload: unknown
): { items: Record<string, ItemMeta>; healedCount: number } {
  if (!Array.isArray(rawPayload)) return { items, healedCount: 0 }
  let merged: Record<string, ItemMeta> | null = null
  let healedCount = 0

  for (const raw of rawPayload) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
    const row = raw as Record<string, unknown>
    const id = safeNumericId(row.id)
    const name = typeof row.name === 'string' ? row.name.trim() : ''
    if (!id || !name) continue

    const desc = cleanRiotDescText(typeof row.description === 'string' ? row.description : '')
    const priceRaw = Number(row.priceTotal ?? row.price ?? 0)
    const totalGold = Number.isFinite(priceRaw) && priceRaw >= 0 ? Math.round(priceRaw) : 0
    const categories = Array.isArray(row.categories)
      ? row.categories.filter((c): c is string => typeof c === 'string' && c.trim().length > 0)
      : []
    const existing = (merged ?? items)[id]

    if (!existing) {
      merged ??= { ...items }
      merged[id] = {
        id,
        name,
        iconUrl: `https://game.gtimg.cn/images/lol/act/img/item/${id}.png`,
        category: 'other',
        types: categories,
        totalGold,
        brief: desc.slice(0, 48) || name,
        fullDesc: desc || name
      }
      healedCount++
      continue
    }

    const needsDesc = Boolean(desc) && (!existing.fullDesc || existing.fullDesc === existing.name)
    const needsBrief = Boolean(desc) && (!existing.brief || existing.brief === existing.name)
    if (needsDesc || needsBrief) {
      merged ??= { ...items }
      merged[id] = {
        ...existing,
        brief: needsBrief ? desc.slice(0, 48) : existing.brief,
        fullDesc: needsDesc ? desc : existing.fullDesc
      }
      healedCount++
    }
  }

  return { items: merged ?? items, healedCount }
}

/**
 * Pure read-only merge for `/lol-game-data/assets/v1/cherry-augments.json`.
 * Reuses the CommunityDragon Kiwi augment rules so brand-new 7000-series augments heal completely offline.
 */
export function mergeLcuCherryAugments(
  augments: Record<string, AugmentMeta>,
  rawPayload: unknown
): { augments: Record<string, AugmentMeta>; healedCount: number } {
  if (!Array.isArray(rawPayload)) return { augments, healedCount: 0 }
  const merged = mergeCdragonKiwiAugments(augments, rawPayload)
  let healedCount = 0
  for (const [id, meta] of Object.entries(merged)) {
    const prev = augments[id]
    if (!prev || prev !== meta) healedCount++
  }
  return { augments: healedCount > 0 ? merged : augments, healedCount }
}

/**
 * Pure read-only parser for `/lol-game-data/assets/v1/perks.json` and `perkstyles.json`.
 */
export function parseLcuPerksCatalog(perksRaw: unknown, stylesRaw: unknown): LcuPerksCatalog {
  const perks: Record<string, LcuPerkEntry> = {}
  if (Array.isArray(perksRaw)) {
    for (const raw of perksRaw) {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
      const row = raw as Record<string, unknown>
      const id = safeNumericId(row.id)
      const name = typeof row.name === 'string' ? row.name.trim() : ''
      if (!id || !name) continue
      const shortDesc = cleanRiotDescText(
        typeof row.shortDesc === 'string' ? row.shortDesc : ''
      ).slice(0, 180)
      perks[id] = { id, name, shortDesc }
    }
  }

  const styles: Record<string, LcuPerkStyleEntry> = {}
  const styleList = Array.isArray(stylesRaw)
    ? stylesRaw
    : stylesRaw &&
        typeof stylesRaw === 'object' &&
        !Array.isArray(stylesRaw) &&
        Array.isArray((stylesRaw as Record<string, unknown>).styles)
      ? ((stylesRaw as Record<string, unknown>).styles as unknown[])
      : []
  for (const raw of styleList) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
    const row = raw as Record<string, unknown>
    const id = safeNumericId(row.id)
    const name = typeof row.name === 'string' ? row.name.trim() : ''
    if (!id || !name) continue
    styles[id] = { id, name }
  }

  return { perks, styles }
}

export async function readAndMergeLcuStaticCatalog(
  baseBundle: SeedBundle,
  readJson: (path: string, maxBytes: number) => Promise<unknown>
): Promise<{
  bundle: SeedBundle
  perksCatalog: LcuPerksCatalog
  summary: LcuCatalogHealSummary
}> {
  const [championsRaw, itemsRaw, perksRaw, perkStylesRaw, augmentsRaw] = await Promise.all([
    readJson(LCU_STATIC_CATALOG_PATHS.champions, LCU_STATIC_ASSET_MAX_BYTES).catch(() => null),
    readJson(LCU_STATIC_CATALOG_PATHS.items, LCU_STATIC_ASSET_MAX_BYTES).catch(() => null),
    readJson(LCU_STATIC_CATALOG_PATHS.perks, LCU_STATIC_ASSET_MAX_BYTES).catch(() => null),
    readJson(LCU_STATIC_CATALOG_PATHS.perkStyles, LCU_STATIC_ASSET_MAX_BYTES).catch(() => null),
    readJson(LCU_STATIC_CATALOG_PATHS.cherryAugments, LCU_STATIC_ASSET_MAX_BYTES).catch(() => null)
  ])

  const heroResult = mergeLcuChampionSummary(baseBundle.heroes, championsRaw)
  const itemResult = mergeLcuItems(baseBundle.items, itemsRaw)
  const augmentResult = mergeLcuCherryAugments(baseBundle.augments, augmentsRaw)
  const perksCatalog = parseLcuPerksCatalog(perksRaw, perkStylesRaw)

  const changed =
    heroResult.healedCount > 0 || itemResult.healedCount > 0 || augmentResult.healedCount > 0
  const bundle = changed
    ? {
        ...baseBundle,
        heroes: heroResult.heroes,
        items: itemResult.items,
        augments: augmentResult.augments
      }
    : baseBundle

  return {
    bundle,
    perksCatalog,
    summary: {
      changed,
      healedHeroes: heroResult.healedCount,
      healedItems: itemResult.healedCount,
      healedAugments: augmentResult.healedCount,
      perksCount: Object.keys(perksCatalog.perks).length,
      perkStylesCount: Object.keys(perksCatalog.styles).length
    }
  }
}
