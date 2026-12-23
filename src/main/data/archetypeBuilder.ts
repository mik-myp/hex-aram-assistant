import type { ArchetypeCard, HeroAugmentStat, HeroMeta, SeedBundle } from '@shared/types'
import { archetypeBuildStyle } from '../ai/buildProfiles'
import { isDerivedBuildPath, preferredStylePaths, rankHeroStyleItems } from '../ai/heroItemPool'
import { canRecommendItem, type ItemRecommendationState } from '../ai/itemConstraints'
import { itemFitsStyle, selectBoundFirstItem } from './boundItemSelection'

interface ArchetypeTemplate {
  tag: string
  title: string
  badge: string
  summary: string
}

/** Presentation and mechanics only: every equipment ID comes from this hero's observations. */
const ARCHETYPE_TEMPLATES: ArchetypeTemplate[] = [
  {
    tag: 'crit',
    title: '暴击核弹爆发流',
    badge: '质变爽局',
    summary: '围绕暴击海克斯强化爆发'
  },
  {
    tag: 'tank',
    title: '巨神叠肉战神流',
    badge: '极高容错',
    summary: '围绕生命与双抗提升承伤'
  },
  {
    tag: 'burn',
    title: '炼狱灼烧折磨流',
    badge: '融化前排',
    summary: '围绕持续伤害与减抗处理前排'
  },
  {
    tag: 'haste',
    title: '无限火力急速流',
    badge: '丝滑连招',
    summary: '围绕技能急速缩短技能真空期'
  },
  {
    tag: 'onhit',
    title: '攻速特效机关枪',
    badge: '打坦神器',
    summary: '围绕普攻特效维持持续输出'
  },
  {
    tag: 'heal',
    title: '永动机续航护盾流',
    badge: '残血反杀',
    summary: '围绕回复与护盾提升续航'
  },
  {
    tag: 'mobility',
    title: '雪球切入爆发流',
    badge: '进场质变',
    summary: '围绕机动与进场寻找团战机会'
  }
]

function appendLegalItems(
  bundle: SeedBundle,
  state: ItemRecommendationState,
  result: string[],
  ids: string[]
): void {
  for (const id of ids) {
    if (result.length >= 4) break
    if (!result.includes(id) && canRecommendItem(bundle, state, id, result)) result.push(id)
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
function flexTags(augments: HeroAugmentStat[], bundle: SeedBundle, primary?: string): string[] {
  const counts = new Map<string, number>()
  for (const row of augments.filter((row) => row.games >= 80 && !row.lowSample)) {
    for (const tag of bundle.augments[row.augmentId]?.tags ?? []) {
      if (TAG_LABELS[tag]) counts.set(tag, (counts.get(tag) ?? 0) + 1)
    }
  }
  return [...counts.keys()]
    .sort(
      (a, b) => Number(b === primary) - Number(a === primary) || counts.get(b)! - counts.get(a)!
    )
    .slice(0, 3)
    .map((tag) => TAG_LABELS[tag])
}
function compatibleStarters(
  bundle: SeedBundle,
  state: ItemRecommendationState,
  rows: HeroAugmentStat[],
  items: string[]
): HeroAugmentStat[] {
  return rows.filter((row) =>
    items.every((id, index) =>
      canRecommendItem(
        bundle,
        { ...state, pickedAugmentIds: [row.augmentId] },
        id,
        items.slice(0, index)
      )
    )
  )
}

export function deriveHeroArchetypes(
  hero: HeroMeta,
  augments: HeroAugmentStat[],
  bundle: SeedBundle
): ArchetypeCard[] {
  const byTag = new Map<string, HeroAugmentStat[]>()
  for (const stat of augments.filter(
    (row) => row.deltaWinRate >= 0.01 && row.games >= 80 && !row.lowSample
  )) {
    for (const tag of bundle.augments[stat.augmentId]?.tags ?? []) {
      const list = byTag.get(tag) ?? []
      list.push(stat)
      byTag.set(tag, list)
    }
  }
  const defaultCore = bundle.coreBuilds[hero.id]?.[0]?.items ?? []
  const cards: ArchetypeCard[] = []
  const signatures = new Set<string>()
  const state: ItemRecommendationState = {
    myHeroId: hero.id,
    currentItemIds: [],
    pickedAugmentIds: []
  }
  for (const template of ARCHETYPE_TEMPLATES) {
    const matched = byTag.get(template.tag) ?? []
    if (!matched.length) continue
    const style = archetypeBuildStyle(hero, bundle, template.tag)
    const topAugments = [...matched]
      .sort((a, b) => b.smoothedWinRate - a.smoothedWinRate)
      .slice(0, 4)
    const cardState = {
      ...state,
      pickedAugmentIds: [topAugments[0].augmentId]
    }
    const bound = selectBoundFirstItem(
      topAugments
        .flatMap((row) => row.boundItems ?? [])
        .filter((row) => row.games >= 80 && canRecommendItem(bundle, cardState, row.itemId))
        .sort((a, b) => b.games - a.games),
      style,
      bundle
    )
    const paths = preferredStylePaths(bundle, hero.id, style)
    const recommendedItems: string[] = []
    appendLegalItems(bundle, cardState, recommendedItems, bound ? [bound.itemId] : [])
    appendLegalItems(
      bundle,
      cardState,
      recommendedItems,
      paths.flatMap((path) => [...path.coreItems, ...path.laterItems.map((row) => row.itemId)])
    )
    appendLegalItems(
      bundle,
      cardState,
      recommendedItems,
      rankHeroStyleItems(bundle, hero.id, style)
    )
    if (recommendedItems.length < 3)
      appendLegalItems(
        bundle,
        cardState,
        recommendedItems,
        defaultCore.filter((id) => itemFitsStyle(bundle, id, style))
      )
    if (recommendedItems.length < 3) continue
    const signature = recommendedItems.slice(0, 3).join(',')
    if (signatures.has(signature)) continue
    signatures.add(signature)
    const starters = compatibleStarters(bundle, state, topAugments, recommendedItems)
    const augmentNames = starters.map(
      (row) => bundle.augments[row.augmentId]?.name ?? row.augmentId
    )
    const itemNames = recommendedItems.map((id) => bundle.items[id].name)
    const measuredPath = paths.find(
      (path) =>
        !isDerivedBuildPath(path) &&
        path.games >= 500 &&
        recommendedItems.slice(0, 3).every((id) => path.coreItems.includes(id))
    )
    cards.push({
      buildPathId: measuredPath?.id,
      buildPathGames: measuredPath?.games,
      id: `${hero.id}-${template.tag}`,
      title: template.title,
      badge: template.badge,
      starterAugmentIds: starters.map((row) => row.augmentId),
      flexTagPool: flexTags(augments, bundle, template.tag),
      pivotFallbackTip: `若前两轮未抽到${template.tag === 'crit' ? '暴击联动' : '核心机制'}，沿用英雄常规核心，不硬赌。`,
      summary: `${hero.name}抽到任意一张即可启动，可参考【${augmentNames.slice(0, 2).join(' / ')}】${template.summary}；机制参考，未验证组合胜率。`,
      coreAugmentIds: starters.map((row) => row.augmentId),
      recommendedItems,
      itemPivotTip: `英雄实战装备池参考：【${itemNames.slice(0, 3).join('、')}】；独立样本不代表组合胜率。`,
      meanSingleAugmentDelta: Number(
        (topAugments.reduce((sum, row) => sum + row.deltaWinRate, 0) / topAugments.length).toFixed(
          4
        )
      )
    })
  }
  cards.sort((a, b) => b.meanSingleAugmentDelta - a.meanSingleAugmentDelta)
  if (cards.length < 2) {
    const top = augments.filter((row) => !row.lowSample).slice(0, 4)
    const recommendedItems: string[] = []
    appendLegalItems(
      bundle,
      {
        ...state,
        pickedAugmentIds: top.slice(0, 1).map((row) => row.augmentId)
      },
      recommendedItems,
      defaultCore
    )
    const starters = compatibleStarters(bundle, state, top, recommendedItems)
    const signature = recommendedItems.slice(0, 3).join(',')
    const measuredPath = preferredStylePaths(
      bundle,
      hero.id,
      archetypeBuildStyle(hero, bundle, 'staple')
    ).find(
      (path) =>
        !isDerivedBuildPath(path) &&
        path.games >= 500 &&
        recommendedItems.slice(0, 3).every((id) => path.coreItems.includes(id))
    )
    if (starters.length && recommendedItems.length >= 3 && !signatures.has(signature))
      cards.push({
        buildPathId: measuredPath?.id,
        buildPathGames: measuredPath?.games,
        id: `${hero.id}-staple`,
        title: '常规高胜率稳健流',
        badge: '稳健上分',
        summary: '参考英雄自身常规核心与单卡观测表现，未验证海克斯组合胜率。',
        starterAugmentIds: starters.map((row) => row.augmentId),
        flexTagPool: flexTags(augments, bundle),
        pivotFallbackTip: '抽歪时沿用英雄常规核心，不强凑四轮组合。',
        coreAugmentIds: starters.map((row) => row.augmentId),
        recommendedItems,
        itemPivotTip: '参考英雄常规核心；结合实时阵容与装备合法性调整，不代表组合胜率。',
        meanSingleAugmentDelta: Number(
          (top.reduce((sum, row) => sum + row.deltaWinRate, 0) / top.length).toFixed(4)
        )
      })
  }
  return cards.slice(0, 3)
}
