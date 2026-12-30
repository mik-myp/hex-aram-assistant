import type {
  ArchetypeCard,
  EffectiveBuildStyle,
  HeroAugmentStat,
  HeroMeta,
  SeedBundle
} from '@shared/types'
import type { HeroBuildPath } from '@shared/seedExtensions'
import { smoothWinRate } from '@shared/statistics'
import { defaultBuildStyle } from '../ai/buildProfiles'
import {
  effectiveBuildPathStyle,
  isDerivedBuildPath,
  preferredStylePaths,
  rankHeroStyleItems
} from '../ai/heroItemPool'
import {
  canRecommendItem,
  isBootlessHero,
  type ItemRecommendationState
} from '../ai/itemConstraints'
import { itemFitsStyle, selectBoundFirstItem } from './boundItemSelection'

interface StylePresentation {
  title: string
  shortTitle: string
  fallbackTip: string
  preferredTags: readonly string[]
}

export const STYLE_ARCHETYPE_META: Record<EffectiveBuildStyle, StylePresentation> = {
  AP: {
    title: 'AP 法强爆发流',
    shortTitle: 'AP爆发',
    fallbackTip: '海克斯未成套时沿用法强常规核心，按敌方魔抗补法穿或中娅保命。',
    preferredTags: ['burn', 'haste', 'crit', 'mobility', 'ap']
  },
  AD_CRIT: {
    title: '暴击攻速流',
    shortTitle: '暴击攻速',
    fallbackTip: '抽歪时优先保证前两件暴击攻速成型，第三件按前排坦度补穿甲或无尽。',
    preferredTags: ['crit', 'onhit', 'mobility', 'haste']
  },
  AD_ONHIT: {
    title: '攻速特效流',
    shortTitle: '攻速特效',
    fallbackTip: '未抽到攻速特效海克斯时仍可凭破败/羊刀稳定打前排，注意补保命装。',
    preferredTags: ['onhit', 'crit', 'mobility', 'heal']
  },
  AD_CASTER: {
    title: '技能消耗/战士流',
    shortTitle: '技能战士',
    fallbackTip: '抽歪时按常规技能急速与穿甲核心发育，遇爆发阵容适时补死舞或血手。',
    preferredTags: ['haste', 'mobility', 'crit', 'tank', 'heal']
  },
  TANK: {
    title: '坦克开团承伤流',
    shortTitle: '坦克开团',
    fallbackTip: '未抽到叠血或巨神海克斯时优先按敌方主伤害类型补抗性与开团装。',
    preferredTags: ['tank', 'heal', 'mobility', 'haste']
  },
  SUPPORT: {
    title: '辅助护盾续航流',
    shortTitle: '辅助续航',
    fallbackTip: '未抽到回复护盾海克斯时优先月石/救赎保核心，按敌方控制补坩埚。',
    preferredTags: ['heal', 'shield', 'haste', 'tank']
  }
}

const TAG_LABELS: Record<string, string> = {
  crit: '暴击联动',
  tank: '生命承伤',
  burn: '灼烧',
  haste: '技能急速',
  onhit: '普攻特效',
  heal: '治疗续航',
  shield: '护盾',
  mobility: '机动进场'
}

const STYLE_FALLBACK_BOOTS: Record<EffectiveBuildStyle, readonly string[]> = {
  AP: ['3020', '3158'],
  AD_CRIT: ['3006', '3047'],
  AD_ONHIT: ['3006', '3047'],
  AD_CASTER: ['3158', '3111'],
  TANK: ['3111', '3047'],
  SUPPORT: ['3158', '3009']
}

const STYLE_COMPATIBLE_BOOTS: Record<EffectiveBuildStyle, readonly string[]> = {
  AP: ['3008', '3020', '3158', '3111', '3047', '3009'],
  AD_CRIT: ['3008', '3006', '3047', '3111', '3009', '3158'],
  AD_ONHIT: ['3008', '3006', '3047', '3111', '3009', '3158'],
  AD_CASTER: ['3008', '3158', '3111', '3047', '3009', '3006'],
  TANK: ['3111', '3047', '3009', '3008', '3158'],
  SUPPORT: ['3158', '3009', '3111', '3047', '3020']
}

export function resolveStyleBoots(
  bundle: SeedBundle,
  hero: HeroMeta,
  style: EffectiveBuildStyle,
  pathBoots?: readonly string[],
  preferExplicitPathBoots = false
): string[] {
  if (isBootlessHero(hero.id)) return []
  const compatible = STYLE_COMPATIBLE_BOOTS[style]
  const preferred = STYLE_FALLBACK_BOOTS[style]
  const isOffensiveStyle = style === 'AP' || style === 'AD_CRIT' || style === 'AD_ONHIT'
  const shoeStats = new Map((hero.topShoes ?? []).map((s) => [s.itemId, s]))
  const explicitPathBoot =
    preferExplicitPathBoots && pathBoots?.[0] && bundle.items[pathBoots[0]]
      ? pathBoots[0]
      : undefined
  const candidates = [...(pathBoots ?? []), ...(hero.topShoes?.map((s) => s.itemId) ?? [])].filter(
    (id, idx, arr) =>
      arr.indexOf(id) === idx && Boolean(bundle.items[id]) && compatible.includes(id)
  )
  // Promote observed Gluttonous Greaves (3008) when a champion actually builds it reliably
  // (>= 8% pick rate) and it outperforms default fallback boots in win rate.
  const reliableGlutton = shoeStats.get('3008')
  const allowObservedGlutton = Boolean(
    !explicitPathBoot &&
    compatible.includes('3008') &&
    bundle.items['3008'] &&
    reliableGlutton &&
    reliableGlutton.pickRate >= 0.08 &&
    reliableGlutton.winRate >= hero.smoothedWinRate + 0.005
  )
  const effectivePreferred = allowObservedGlutton ? ['3008', ...preferred] : preferred
  const prefRank = (id: string): number => {
    const idx = effectivePreferred.indexOf(id)
    return idx === -1 ? 99 : idx
  }
  const bootQualityScore = (id: string): number => {
    const stat = shoeStats.get(id)
    const fallbackBonus = Math.max(0, 4 - prefRank(id)) * 0.003
    if (!stat) return hero.smoothedWinRate - 0.015 + fallbackBonus
    const reliablePick = stat.pickRate >= 0.08
    const shrunkWr = reliablePick
      ? stat.winRate
      : stat.winRate * 0.5 + hero.smoothedWinRate * 0.5 - 0.005
    return shrunkWr + Math.min(0.006, stat.pickRate * 0.015) + fallbackBonus
  }
  if (explicitPathBoot) {
    const rest = candidates.filter((id) => id !== explicitPathBoot)
    return [explicitPathBoot, ...rest].slice(0, 2)
  }
  const styleMatched = candidates.filter((id) => effectivePreferred.includes(id))
  if (styleMatched.length > 0) {
    styleMatched.sort(
      (a, b) =>
        bootQualityScore(b) - bootQualityScore(a) ||
        prefRank(a) - prefRank(b) ||
        compatible.indexOf(a) - compatible.indexOf(b)
    )
    const extras = candidates
      .filter((id) => !styleMatched.includes(id))
      .sort((a, b) => bootQualityScore(b) - bootQualityScore(a))
    return [...styleMatched, ...extras].slice(0, 2)
  }
  if (isOffensiveStyle || style === 'AD_CASTER') {
    const fallback = effectivePreferred.filter((id) => Boolean(bundle.items[id]))
    if (fallback.length > 0) return [...fallback, ...candidates].slice(0, 2)
  }
  candidates.sort(
    (a, b) =>
      bootQualityScore(b) - bootQualityScore(a) ||
      Number(effectivePreferred.includes(b)) - Number(effectivePreferred.includes(a)) ||
      compatible.indexOf(a) - compatible.indexOf(b)
  )
  if (candidates.length > 0) return candidates.slice(0, 2)
  return effectivePreferred.filter((id) => Boolean(bundle.items[id])).slice(0, 2)
}

function appendLegalStyleItems(
  bundle: SeedBundle,
  state: ItemRecommendationState,
  style: EffectiveBuildStyle,
  result: string[],
  ids: readonly string[],
  maxCount = 4,
  strictStyle = true
): void {
  for (const id of ids) {
    if (result.length >= maxCount) break
    if (
      !result.includes(id) &&
      bundle.items[id] &&
      (!strictStyle || itemFitsStyle(bundle, id, style, style === 'AD_CRIT')) &&
      canRecommendItem(bundle, state, id, result)
    ) {
      result.push(id)
    }
  }
}

const EXACT_SHORT_ITEM_NAMES: Readonly<Record<string, string>> = {
  海克斯科技枪刃: '科技枪',
  裂隙制造者: '裂隙',
  瑞莱的冰晶节杖: '冰杖',
  兰德里的折磨: '兰德里',
  黯炎火炬: '黑火炬',
  海克斯镜片: '镜片',
  '海克斯镜片 C44': '镜片',
  无终恨意: '无终',
  千变者贾修: '贾修',
  放血者的诅咒: '放血者',
  灭世者的死亡之帽: '帽子',
  多米尼克领主的致意: '多米尼克',
  育恩塔尔荒野箭: '育恩塔尔',
  卢安娜的飓风: '飓风',
  卢登的回声: '卢登',
  无尽之刃: '无尽',
  破败王者之刃: '破败',
  鬼索的狂暴之刃: '羊刀',
  收集者: '收集者',
  三相之力: '三相',
  夺萃之镰: '吸蓝刀',
  心之钢: '心之钢',
  月石再生器: '月石',
  风暴狂涌: '风暴狂涌',
  星界驱驰: '星界驱驰',
  斯塔缇克电刃: '电刃',
  海妖杀手: '海妖',
  毁坏仪式: '毁坏仪式',
  霸王血铠: '血铠',
  凛冬之临: '凛冬',
  炽热香炉: '香炉',
  黎明核心: '黎明核心'
}

export function shortItemLabel(name: string): string {
  const trimmed = name.trim()
  if (EXACT_SHORT_ITEM_NAMES[trimmed]) return EXACT_SHORT_ITEM_NAMES[trimmed]
  const cleaned = trimmed
    .replace(/^灭世者的/, '')
    .replace(/^多米尼克领主的/, '多米尼克')
    .replace(/^海克斯科技/, '科技')
    .replace(/^卢安娜的/, '')
    .replace(/^卢登的/, '卢登')
    .replace(/的.+$/, '')
  return Array.from(cleaned).slice(0, 4).join('')
}

function flexTagsForStyle(
  augments: HeroAugmentStat[],
  bundle: SeedBundle,
  style: EffectiveBuildStyle
): string[] {
  const preferred = STYLE_ARCHETYPE_META[style].preferredTags
  const counts = new Map<string, number>()
  for (const row of augments.filter((r) => r.games >= 80 && !r.lowSample)) {
    for (const tag of bundle.augments[row.augmentId]?.tags ?? []) {
      if (TAG_LABELS[tag]) counts.set(tag, (counts.get(tag) ?? 0) + 1)
    }
  }
  return [...counts.keys()]
    .sort((a, b) => {
      const pa = preferred.includes(a) ? preferred.indexOf(a) : 99
      const pb = preferred.includes(b) ? preferred.indexOf(b) : 99
      if (pa !== pb) return pa - pb
      return (counts.get(b) ?? 0) - (counts.get(a) ?? 0)
    })
    .slice(0, 3)
    .map((tag) => TAG_LABELS[tag])
}

function selectStyleStarters(
  bundle: SeedBundle,
  state: ItemRecommendationState,
  augments: HeroAugmentStat[],
  style: EffectiveBuildStyle,
  items: readonly string[]
): HeroAugmentStat[] {
  const preferredTags = STYLE_ARCHETYPE_META[style].preferredTags
  const compatible = augments.filter((row) =>
    items.every((id, index) =>
      canRecommendItem(
        bundle,
        { ...state, pickedAugmentIds: [row.augmentId] },
        id,
        items.slice(0, index)
      )
    )
  )
  const qualified = compatible.filter((row) => row.games >= 80 && !row.lowSample)
  const pool = qualified.length >= 2 ? qualified : compatible
  const ranked = [...pool].sort((a, b) => {
    const scoreOf = (row: HeroAugmentStat): number => {
      const tags = bundle.augments[row.augmentId]?.tags ?? []
      const tagAffinity = tags.some((tag) => preferredTags.includes(tag)) ? 0.018 : 0
      const boundMatch = row.boundItems?.some((bi) => !bi.lowSample && items.includes(bi.itemId))
        ? 0.015
        : 0
      return row.smoothedWinRate + tagAffinity + boundMatch
    }
    return scoreOf(b) - scoreOf(a)
  })
  return ranked.slice(0, 4)
}

function pathQualityScore(path: HeroBuildPath, heroPrior: number): number {
  const swr = smoothWinRate(path.wins, path.games, heroPrior, 300)
  return swr + Math.min(0.02, Math.log10(Math.max(50, path.games)) * 0.004)
}

function formatGamesCompact(games: number): string {
  return games >= 10_000 ? `${(games / 10_000).toFixed(1)}万场` : `${games}场`
}

function buildItemsForPath(
  bundle: SeedBundle,
  hero: HeroMeta,
  path: HeroBuildPath,
  style: EffectiveBuildStyle,
  augments: HeroAugmentStat[]
): string[] {
  const state: ItemRecommendationState = {
    myHeroId: hero.id,
    currentItemIds: [],
    pickedAugmentIds: []
  }
  const items: string[] = []
  // When a measured path only has 2 core items (e.g. partial build evidence), allow a high-sample
  // style-matched bound first item ahead of the path's own items.
  if (path.coreItems.length < 3) {
    const bound = selectBoundFirstItem(
      augments
        .filter((row) => row.deltaWinRate >= 0.01 && row.games >= 80 && !row.lowSample)
        .flatMap((row) => row.boundItems ?? [])
        .filter((row) => row.games >= 80 && canRecommendItem(bundle, state, row.itemId))
        .sort((a, b) => b.games - a.games),
      style,
      bundle
    )
    if (bound) appendLegalStyleItems(bundle, state, style, items, [bound.itemId], 4, false)
  }
  // Core items from the measured path always come first (without cross-style pollution).
  appendLegalStyleItems(bundle, state, style, items, path.coreItems, 4, false)
  // Fill 4th slot strictly from this style's later items, then hero's style-filtered pool.
  appendLegalStyleItems(
    bundle,
    state,
    style,
    items,
    path.laterItems.map((row) => row.itemId),
    4,
    true
  )
  appendLegalStyleItems(
    bundle,
    state,
    style,
    items,
    rankHeroStyleItems(bundle, hero.id, style),
    4,
    true
  )
  return items
}

function makeCardFromPath(params: {
  bundle: SeedBundle
  hero: HeroMeta
  augments: HeroAugmentStat[]
  path: HeroBuildPath
  style: EffectiveBuildStyle
  title: string
  shortTitle: string
  badge: string
  isMeasured: boolean
  items: string[]
}): ArchetypeCard | null {
  const { bundle, hero, augments, path, style, title, shortTitle, badge, isMeasured, items } =
    params
  if (items.length < 3) return null
  const state: ItemRecommendationState = {
    myHeroId: hero.id,
    currentItemIds: [],
    pickedAugmentIds: []
  }
  const starters = selectStyleStarters(bundle, state, augments, style, items)
  const augmentNames = starters.map((row) => bundle.augments[row.augmentId]?.name ?? row.augmentId)
  const itemNames = items.map((id) => bundle.items[id]?.name ?? id)
  const rawWr = path.games > 0 ? path.wins / path.games : hero.smoothedWinRate
  const boots = resolveStyleBoots(bundle, hero, style, path.boots)
  const meta = STYLE_ARCHETYPE_META[style]
  const statsPrefix = isMeasured
    ? `实测 ${formatGamesCompact(path.games)} · 胜率 ${(rawWr * 100).toFixed(1)}%`
    : '单品观测衍生方向'
  const augmentText = augmentNames.length ? `，适配【${augmentNames.slice(0, 2).join(' / ')}】` : ''
  return {
    buildPathId: isMeasured ? path.id : undefined,
    buildPathGames: isMeasured ? path.games : undefined,
    style,
    shortTitle,
    winRate: isMeasured ? Number(rawWr.toFixed(4)) : undefined,
    boots,
    id: isMeasured ? path.id : `${hero.id}-derived-${style.toLowerCase().replaceAll('_', '-')}`,
    title,
    badge,
    starterAugmentIds: starters.map((row) => row.augmentId),
    flexTagPool: flexTagsForStyle(augments, bundle, style),
    pivotFallbackTip: meta.fallbackTip,
    summary: `${statsPrefix}${augmentText}；核心参考【${itemNames.slice(0, 3).join(' → ')}】。`,
    coreAugmentIds: starters.map((row) => row.augmentId),
    recommendedItems: items,
    itemPivotTip: `${title}实测核心：【${itemNames.slice(0, 3).join('、')}】；后续按敌方阵容灵活调整。`,
    meanSingleAugmentDelta: starters.length
      ? Number(
          (starters.reduce((sum, row) => sum + row.deltaWinRate, 0) / starters.length).toFixed(4)
        )
      : 0
  }
}

export function deriveHeroArchetypes(
  hero: HeroMeta,
  augments: HeroAugmentStat[],
  bundle: SeedBundle
): ArchetypeCard[] {
  const defaultStyle = defaultBuildStyle(hero, bundle)
  const allPaths = (bundle.heroBuildPaths?.[hero.id] ?? []).map((path) => ({
    path,
    style: effectiveBuildPathStyle(bundle, path),
    measured: !isDerivedBuildPath(path)
  }))
  const measuredPaths = allPaths.filter((entry) => entry.measured && entry.path.games > 0)

  const cards: ArchetypeCard[] = []
  const seenSignatures = new Set<string>()
  const pushCard = (card: ArchetypeCard | null): void => {
    if (!card || cards.length >= 3) return
    const sig = [...card.recommendedItems.slice(0, 3)].sort().join(',')
    if (seenSignatures.has(sig)) return
    seenSignatures.add(sig)
    cards.push(card)
  }

  // Group measured paths by effective build style.
  const byStyle = new Map<EffectiveBuildStyle, HeroBuildPath[]>()
  for (const entry of measuredPaths) {
    const list = byStyle.get(entry.style) ?? []
    list.push(entry.path)
    byStyle.set(entry.style, list)
  }

  const realStyles = [...byStyle.keys()].sort((a, b) => {
    if (a === defaultStyle) return -1
    if (b === defaultStyle) return 1
    const bestA = Math.max(...byStyle.get(a)!.map((p) => pathQualityScore(p, hero.smoothedWinRate)))
    const bestB = Math.max(...byStyle.get(b)!.map((p) => pathQualityScore(p, hero.smoothedWinRate)))
    return bestB - bestA
  })

  if (realStyles.length >= 2) {
    // Multi-style hero (e.g. Ashe AD_CRIT + AP, Malphite TANK + AP, Kai'Sa AD_ONHIT + AP)
    let leadWr = 0
    for (let idx = 0; idx < realStyles.length && cards.length < 3; idx++) {
      const style = realStyles[idx]
      const stylePaths = [...byStyle.get(style)!].sort(
        (a, b) =>
          pathQualityScore(b, hero.smoothedWinRate) - pathQualityScore(a, hero.smoothedWinRate) ||
          b.games - a.games
      )
      for (const path of stylePaths) {
        const items = buildItemsForPath(bundle, hero, path, style, augments)
        if (items.length < 3) continue
        const wr = path.wins / Math.max(1, path.games)
        if (idx === 0) leadWr = wr
        let badge = '热门流派'
        if (idx === 0) {
          badge = '主力上分'
        } else if (wr <= leadWr - 0.035) {
          badge = '热门娱乐'
        } else if (wr >= leadWr + 0.01) {
          badge = '高胜变阵'
        }
        const meta = STYLE_ARCHETYPE_META[style]
        pushCard(
          makeCardFromPath({
            bundle,
            hero,
            augments,
            path,
            style,
            title: meta.title,
            shortTitle: meta.shortTitle,
            badge,
            isMeasured: true,
            items
          })
        )
        break
      }
    }
  } else if (realStyles.length === 1) {
    // Single-style hero: pick up to 2-3 genuinely distinct measured core variants
    const style = realStyles[0]
    const meta = STYLE_ARCHETYPE_META[style]
    const stylePaths = [...byStyle.get(style)!].sort(
      (a, b) =>
        pathQualityScore(b, hero.smoothedWinRate) - pathQualityScore(a, hero.smoothedWinRate) ||
        b.games - a.games
    )
    const distinctCandidates: Array<{ path: HeroBuildPath; items: string[] }> = []
    const sigs = new Set<string>()
    for (const path of stylePaths) {
      const items = buildItemsForPath(bundle, hero, path, style, augments)
      if (items.length < 3) continue
      const sig = [...items.slice(0, 3)].sort().join(',')
      if (sigs.has(sig)) continue
      // Keep the primary path plus any meaningful secondary variant (>= 500 games or >= 15% of lead)
      if (
        distinctCandidates.length > 0 &&
        path.games < 500 &&
        path.games < distinctCandidates[0].path.games * 0.15
      )
        continue
      sigs.add(sig)
      distinctCandidates.push({ path, items })
      if (distinctCandidates.length >= 3) break
    }
    const leadFirstItem = distinctCandidates[0]?.items[0]
    const usedShortTitles = new Set<string>()
    for (let idx = 0; idx < distinctCandidates.length; idx++) {
      const { path, items } = distinctCandidates[idx]
      const distinguishingItem =
        idx === 0
          ? items[0]
          : (items.find((id) => !distinctCandidates[0].items.slice(0, 3).includes(id)) ?? items[0])
      const distName = shortItemLabel(bundle.items[distinguishingItem]?.name ?? '')
      const useVariantTitle = distinctCandidates.length >= 2 && Boolean(distName)
      let shortTitle =
        idx === 0
          ? useVariantTitle && leadFirstItem
            ? `${shortItemLabel(bundle.items[leadFirstItem]?.name ?? '')}主力`
            : meta.shortTitle
          : `${distName}变阵`
      let title =
        idx === 0
          ? useVariantTitle && leadFirstItem
            ? `${meta.shortTitle} · ${shortItemLabel(bundle.items[leadFirstItem]?.name ?? '')}流`
            : meta.title
          : `${meta.shortTitle} · ${distName}变阵`
      if (usedShortTitles.has(shortTitle)) {
        const firstShort = shortItemLabel(bundle.items[items[0]]?.name ?? '')
        const secondShort = shortItemLabel(bundle.items[items[1]]?.name ?? '')
        const combo =
          firstShort && secondShort && firstShort !== secondShort
            ? `${Array.from(firstShort).slice(0, 2).join('')}+${Array.from(secondShort).slice(0, 2).join('')}`
            : `${distName}${idx + 1}`
        shortTitle = combo
        title = `${meta.shortTitle} · ${firstShort}＋${secondShort}`
      }
      usedShortTitles.add(shortTitle)
      pushCard(
        makeCardFromPath({
          bundle,
          hero,
          augments,
          path,
          style,
          title,
          shortTitle,
          badge: idx === 0 ? '主力上分' : '核心变体',
          isMeasured: true,
          items
        })
      )
    }
  }

  // Fallback when hero has no measured paths (e.g. sparse unit-test bundle)
  if (cards.length === 0) {
    const style = defaultStyle
    const state: ItemRecommendationState = {
      myHeroId: hero.id,
      currentItemIds: [],
      pickedAugmentIds: []
    }
    const items: string[] = []
    const fallbackCore = bundle.coreBuilds[hero.id]?.[0]?.items ?? []
    appendLegalStyleItems(bundle, state, style, items, fallbackCore, 4, false)
    appendLegalStyleItems(
      bundle,
      state,
      style,
      items,
      rankHeroStyleItems(bundle, hero.id, style),
      4,
      true
    )
    if (items.length >= 3) {
      const meta = STYLE_ARCHETYPE_META[style]
      const measuredPath = preferredStylePaths(bundle, hero.id, style).find(
        (path) => !isDerivedBuildPath(path) && path.games >= 500
      )
      const pseudoPath: HeroBuildPath = measuredPath ?? {
        id: `${hero.id}-staple`,
        style,
        label: '常规核心',
        games: hero.games,
        wins: hero.wins,
        coreItems: items.slice(0, 3),
        boots: resolveStyleBoots(bundle, hero, style),
        laterItems: []
      }
      pushCard(
        makeCardFromPath({
          bundle,
          hero,
          augments,
          path: pseudoPath,
          style,
          title: meta.title,
          shortTitle: meta.shortTitle,
          badge: '稳健上分',
          isMeasured: Boolean(measuredPath),
          items
        })
      )
    }
  }

  return cards.slice(0, 3)
}
