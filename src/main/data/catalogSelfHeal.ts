import { toPinyinIndex } from '@shared/pinyin'
import type {
  AugmentMeta,
  HeroMeta,
  HeroRole,
  ItemMeta,
  SeedBundle,
  TierGrade
} from '@shared/types'
import { logDiag } from '../logger/diagLogger'

export function computeTierFromSorted(
  smoothedWr: number,
  pickRate: number,
  sortedDesc: number[]
): TierGrade {
  const idx = sortedDesc.findIndex((w) => smoothedWr >= w)
  const pct = idx === -1 ? 1 : idx / Math.max(1, sortedDesc.length)
  const adjusted = pct - (pickRate > 0.01 ? 0.03 : 0)
  if (adjusted <= 0.12) return 'T0'
  if (adjusted <= 0.3) return 'T1'
  if (adjusted <= 0.62) return 'T2'
  if (adjusted <= 0.85) return 'T3'
  return 'T4'
}

export function cleanRiotDescText(raw: string): string {
  return (raw || '')
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/@[^@]+@/g, '')
    .replace(/%i:[^%]+%/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

const GTIMG_KIWI_URL = 'https://game.gtimg.cn/images/lol/act/img/js/kiwi/kiwi_augments.json'
const CDRAGON_CHERRY_AUGMENTS_URL =
  'https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/zh_cn/v1/cherry-augments.json'
const CDRAGON_ASSET_PREFIX =
  'https://raw.communitydragon.org/latest/plugins/rcp-be-lol-game-data/global/default/'
const KIWI_RARITIES: Record<string, AugmentMeta['rarity']> = {
  kPrismatic: 'prismatic',
  kGold: 'gold',
  kSilver: 'silver'
}
const RARITY_FIX: Record<string, AugmentMeta['rarity']> = { '2078': 'gold' }

/** Pure catalog projection for brand-new Riot Kiwi augments (7000-series) before stats tables update. */
export function mergeCdragonKiwiAugments(
  augments: Record<string, AugmentMeta>,
  rawPayload: unknown
): Record<string, AugmentMeta> {
  const merged = { ...augments }
  if (!Array.isArray(rawPayload)) return merged
  for (const raw of rawPayload) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
    const c = raw as Record<string, unknown>
    const numId = Number(c.id)
    const id = typeof c.id === 'number' || typeof c.id === 'string' ? String(c.id) : ''
    const iconPath = String(c.augmentLargeIconPath ?? c.augmentSmallIconPath ?? '')
    if (
      !Number.isFinite(numId) ||
      numId < 7000 ||
      numId >= 10000 ||
      !/\/UX\/Kiwi\//i.test(iconPath)
    )
      continue
    const name = typeof c.nameTRA === 'string' ? c.nameTRA.trim() : ''
    const rarity =
      typeof c.rarity === 'string' ? RARITY_FIX[id] || KIWI_RARITIES[c.rarity] : undefined
    if (
      !/^[1-9]\d{0,6}$/.test(id) ||
      !name ||
      /BlankName|^GoH_|^ARAM_|Test|Placeholder/i.test(name) ||
      !rarity
    )
      continue
    const rel = iconPath.replace(/^\/lol-game-data\/assets\//i, '').toLowerCase()
    const iconUrl = rel ? `${CDRAGON_ASSET_PREFIX}${rel}` : ''
    const desc = cleanRiotDescText(
      typeof c.summaryDescription === 'string' ? c.summaryDescription : ''
    )
    const previous = merged[id]
    if (previous) {
      if (!previous.iconUrl && iconUrl) merged[id] = { ...previous, iconUrl }
      continue
    }
    const py = toPinyinIndex(name)
    merged[id] = {
      id,
      name,
      rarity,
      desc:
        desc ||
        `${rarity === 'prismatic' ? '棱彩阶' : rarity === 'gold' ? '黄金阶' : '白银阶'}海斗专属强化符文`,
      iconUrl,
      tags: ['general'],
      pinyinFull: py.full,
      pinyinInitials: py.initials
    }
  }
  return merged
}

/** Pure catalog projection; live catalog rows never create statistical samples. */
export function mergeGtimgKiwiAugments(
  augments: Record<string, AugmentMeta>,
  rawPayload: unknown
): Record<string, AugmentMeta> {
  const merged = { ...augments }
  if (!Array.isArray(rawPayload)) return merged
  for (const raw of rawPayload) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
    const k = raw as Record<string, unknown>
    if (
      typeof k.mode !== 'string' ||
      !k.mode.toUpperCase().includes('KIWI') ||
      Number(k.isPBE || 0) === 1
    )
      continue
    const id =
      typeof k.augmentID === 'number' || typeof k.augmentID === 'string' ? String(k.augmentID) : ''
    const name = typeof k.name_cn === 'string' ? k.name_cn.trim() : ''
    const rarity =
      typeof k.level === 'string' ? RARITY_FIX[id] || KIWI_RARITIES[k.level] : undefined
    if (!/^[1-9]\d{0,6}$/.test(id) || !name || /BlankName|^GoH_/i.test(name) || !rarity) continue
    const desc =
      cleanRiotDescText(typeof k.tooltip === 'string' ? k.tooltip : '') ||
      cleanRiotDescText(typeof k.desc === 'string' ? k.desc : '')
    const iconUrl =
      [k.large_Icon, k.small_Icon]
        .find((value): value is string => typeof value === 'string' && value.trim().length > 0)
        ?.trim() || ''
    const previous = merged[id]
    if (previous) {
      const missingDesc =
        !previous.desc ||
        previous.desc === previous.name ||
        previous.desc.endsWith('海斗专属强化符文')
      if ((missingDesc && desc) || (!previous.iconUrl && iconUrl)) {
        merged[id] = {
          ...previous,
          desc: missingDesc && desc ? desc : previous.desc,
          iconUrl: previous.iconUrl || iconUrl
        }
      }
    } else {
      const py = toPinyinIndex(name)
      merged[id] = {
        id,
        name,
        rarity,
        desc: desc || name,
        iconUrl,
        tags: ['general'],
        pinyinFull: py.full,
        pinyinInitials: py.initials
      }
    }
  }
  return merged
}

export interface RawHeroRow {
  name: string
  title: string
  games: number
  wins: number
  win_rate: number
  pick_rate: number
  rank: number
}

export interface RawAugmentRow {
  name: string
  rarity: 'silver' | 'gold' | 'prismatic'
}

export interface RawCoreBuildRow {
  items: string[]
  ordered?: boolean
  games: number
  wins: number
  win?: number
  pick?: number
}

export function mapRawDatasetTables(params: {
  refBundle: SeedBundle
  rawHeroes: Record<string, RawHeroRow>
  rawAugments: Record<string, RawAugmentRow>
  rawHeroAugments: Record<
    string,
    Record<string, { games: number; wins: number; low_sample?: boolean }>
  >
  rawCoreBuilds: Record<string, RawCoreBuildRow[]>
}): {
  heroes: Record<string, HeroMeta>
  augments: Record<string, AugmentMeta>
  heroAugments: SeedBundle['heroAugments']
  coreBuilds: SeedBundle['coreBuilds']
} {
  const { refBundle, rawHeroes, rawAugments, rawHeroAugments, rawCoreBuilds } = params
  const sortedWr = Object.values(rawHeroes)
    .map((h) => (h.wins + 150) / (h.games + 300))
    .sort((a, b) => b - a)

  const heroes: Record<string, HeroMeta> = {}
  for (const [id, h] of Object.entries(rawHeroes)) {
    const prev = refBundle.heroes[id]
    const swr = Number(((h.wins + 150) / (h.games + 300)).toFixed(5))
    const py = prev
      ? { full: prev.pinyinFull, initials: prev.pinyinInitials }
      : toPinyinIndex(`${h.name}${h.title}`)
    heroes[id] = {
      id,
      alias: prev?.alias || `Hero${id}`,
      name: h.name,
      title: h.title,
      roles: prev?.roles || ['fighter'],
      damageType: prev?.damageType || 'MIXED',
      avatarUrl: prev?.avatarUrl || '',
      games: h.games,
      wins: h.wins,
      winRate: h.win_rate,
      smoothedWinRate: swr,
      pickRate: h.pick_rate,
      rank: h.rank,
      tier: computeTierFromSorted(swr, h.pick_rate, sortedWr),
      skillOrder: prev?.skillOrder,
      skillOrderSource: prev?.skillOrder ? 'MLOL 通用模式兜底，非 Mayhem 专属统计' : undefined,
      pinyinFull: py.full,
      pinyinInitials: py.initials
    }
  }

  const augments: Record<string, AugmentMeta> = { ...refBundle.augments }
  for (const [id, aug] of Object.entries(rawAugments)) {
    const prev = refBundle.augments[id]
    const py =
      prev && prev.name === aug.name
        ? { full: prev.pinyinFull, initials: prev.pinyinInitials }
        : toPinyinIndex(aug.name)
    augments[id] = {
      id,
      name: aug.name,
      rarity: aug.rarity || prev?.rarity,
      desc: prev?.desc || aug.name,
      iconUrl: prev?.iconUrl || '',
      tags: prev?.tags || ['general'],
      pinyinFull: py.full,
      pinyinInitials: py.initials
    }
  }

  const heroAugments: SeedBundle['heroAugments'] = {}
  for (const [heroId, augMap] of Object.entries(rawHeroAugments)) {
    heroAugments[heroId] = Object.entries(augMap)
      .filter(([, st]) => st.games >= 15)
      .map(([augId, st]) => [augId, st.games, st.wins, st.low_sample ? 1 : 0])
  }

  const coreBuilds: SeedBundle['coreBuilds'] = {}
  for (const [heroId, list] of Object.entries(rawCoreBuilds)) {
    coreBuilds[heroId] = (list || []).slice(0, 8).map((b) => ({
      items: b.items,
      ordered: Boolean(b.ordered),
      games: b.games,
      winRate: Number((b.win ?? b.wins / Math.max(1, b.games)).toFixed(4)),
      pickRate: Number((b.pick ?? 0).toFixed(4))
    }))
  }

  return { heroes, augments, heroAugments, coreBuilds }
}

export async function selfHealMissingCatalogEntries(
  params: {
    heroes: Record<string, HeroMeta>
    augments: Record<string, AugmentMeta>
    items: Record<string, ItemMeta>
    referencedItemIds: Set<string>
  },
  signal?: AbortSignal
): Promise<void> {
  signal?.throwIfAborted()
  const { heroes, augments, items, referencedItemIds } = params

  const missingHeroes = Object.values(heroes).some(
    (h) => !h.avatarUrl || h.alias.startsWith('Hero')
  )
  const missingItems = [...referencedItemIds].some((id) => id && id !== '0' && !items[id])

  const tasks: Promise<void>[] = []

  if (missingHeroes) {
    tasks.push(
      fetch('https://game.gtimg.cn/images/lol/act/img/js/heroList/hero_list.js', {
        signal: AbortSignal.any([AbortSignal.timeout(8000), ...(signal ? [signal] : [])])
      })
        .then((r) =>
          r.ok ? (r.json() as Promise<{ hero?: Array<Record<string, unknown>> }>) : null
        )
        .then((data) => {
          if (!data?.hero) return
          for (const gh of data.hero) {
            const hid = String(gh.heroId || '')
            const target = heroes[hid]
            if (!target || (target.avatarUrl && !target.alias.startsWith('Hero'))) continue
            const alias = String(gh.alias || target.alias)
            const roles = (Array.isArray(gh.roles) ? gh.roles : ['fighter']) as HeroRole[]
            target.alias = alias
            target.roles = roles
            target.avatarUrl = `https://game.gtimg.cn/images/lol/act/img/champion/${alias}.png`
          }
          logDiag('SYNC', 'Auto-healed new champion metadata from game.gtimg.cn')
        })
        .catch(() => {})
    )
  }

  tasks.push(
    fetch(GTIMG_KIWI_URL, {
      signal: AbortSignal.any([AbortSignal.timeout(8000), ...(signal ? [signal] : [])])
    })
      .then((r): Promise<unknown> | null => (r.ok ? r.json() : null))
      .then((data) => {
        if (!Array.isArray(data)) return
        Object.assign(augments, mergeGtimgKiwiAugments(augments, data))
        logDiag('SYNC', 'Auto-healed new augment icons/descriptions from game.gtimg.cn')
      })
      .catch(() => {})
  )

  tasks.push(
    fetch(CDRAGON_CHERRY_AUGMENTS_URL, {
      signal: AbortSignal.any([AbortSignal.timeout(8000), ...(signal ? [signal] : [])])
    })
      .then((r): Promise<unknown> | null => (r.ok ? r.json() : null))
      .then((data) => {
        if (!Array.isArray(data)) return
        const beforeCount = Object.keys(augments).length
        Object.assign(augments, mergeCdragonKiwiAugments(augments, data))
        if (Object.keys(augments).length > beforeCount) {
          logDiag(
            'SYNC',
            `Auto-healed ${Object.keys(augments).length - beforeCount} new Kiwi augments from CommunityDragon`
          )
        }
      })
      .catch(() => {})
  )

  if (missingItems) {
    tasks.push(
      fetch('https://game.gtimg.cn/images/lol/act/img/js/items/items.js', {
        signal: AbortSignal.any([AbortSignal.timeout(8000), ...(signal ? [signal] : [])])
      })
        .then((r) =>
          r.ok ? (r.json() as Promise<{ items?: Array<Record<string, unknown>> }>) : null
        )
        .then((data) => {
          if (!data?.items) return
          for (const it of data.items) {
            const iid = String(it.itemId || '')
            if (!iid || items[iid] || !referencedItemIds.has(iid)) continue
            const name = String(it.name || `装备${iid}`)
            const plain = cleanRiotDescText(String(it.plaintext || ''))
            const desc = cleanRiotDescText(String(it.description || ''))
            items[iid] = {
              id: iid,
              name,
              iconUrl:
                typeof it.iconPath === 'string' && it.iconPath
                  ? it.iconPath
                  : `https://game.gtimg.cn/images/lol/act/img/item/${iid}.png`,
              category: 'other',
              types: Array.isArray(it.types) ? (it.types as string[]) : [],
              totalGold: Number(it.price || 2500),
              brief: plain || desc.slice(0, 36),
              fullDesc: desc || plain
            }
          }
          logDiag('SYNC', 'Auto-healed new patch items from game.gtimg.cn')
        })
        .catch(() => {})
    )
  }

  if (tasks.length > 0) {
    await Promise.all(tasks)
  }
  signal?.throwIfAborted()
}

/**
 * Lightweight live augment catalog sync against Tencent kiwi_augments + CommunityDragon.
 * Discovers newly shipped patch augments before aramhex-data publishes match statistics.
 */
export async function syncLiveKiwiAugments(
  existing: Record<string, AugmentMeta>,
  signal?: AbortSignal
): Promise<{ augments: Record<string, AugmentMeta>; addedIds: string[] }> {
  signal?.throwIfAborted()
  const beforeIds = new Set(Object.keys(existing))
  let next: Record<string, AugmentMeta> = { ...existing }
  const fetchJson = async (url: string): Promise<unknown> => {
    try {
      const res = await fetch(url, {
        signal: AbortSignal.any([AbortSignal.timeout(8000), ...(signal ? [signal] : [])])
      })
      return res.ok ? await res.json() : null
    } catch {
      return null
    }
  }
  const [gtimgData, cdragonData] = await Promise.all([
    fetchJson(GTIMG_KIWI_URL),
    fetchJson(CDRAGON_CHERRY_AUGMENTS_URL)
  ])
  signal?.throwIfAborted()
  if (Array.isArray(gtimgData)) {
    next = mergeGtimgKiwiAugments(next, gtimgData)
  }
  if (Array.isArray(cdragonData)) {
    next = mergeCdragonKiwiAugments(next, cdragonData)
  }
  const addedIds = Object.keys(next).filter((id) => !beforeIds.has(id))
  if (addedIds.length > 0) {
    logDiag(
      'SYNC',
      `Live Kiwi catalog discovered ${addedIds.length} new augments (${addedIds.slice(0, 6).join(',')})`
    )
  }
  return { augments: next, addedIds }
}
