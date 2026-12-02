import type { ArchetypeCard, HeroAugmentStat, HeroMeta, SeedBundle } from '@shared/types'
import { archetypeBuildStyle } from '../ai/buildProfiles'
import { rankHeroStyleItems } from '../ai/heroItemPool'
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
  { tag: 'crit', title: '暴击核弹爆发流', badge: '质变爽局', summary: '围绕暴击海克斯强化爆发' },
  { tag: 'tank', title: '巨神叠肉战神流', badge: '极高容错', summary: '围绕生命与双抗提升承伤' },
  { tag: 'burn', title: '炼狱灼烧折磨流', badge: '融化前排', summary: '围绕持续伤害与减抗处理前排' },
  { tag: 'haste', title: '无限火力急速流', badge: '丝滑连招', summary: '围绕技能急速缩短技能真空期' },
  { tag: 'onhit', title: '攻速特效机关枪', badge: '打坦神器', summary: '围绕普攻特效维持持续输出' },
  { tag: 'heal', title: '永动机续航护盾流', badge: '残血反杀', summary: '围绕回复与护盾提升续航' },
  { tag: 'mobility', title: '雪球切入爆发流', badge: '进场质变', summary: '围绕机动与进场寻找团战机会' }
]

function appendLegalItems(bundle: SeedBundle, state: ItemRecommendationState, result: string[], ids: string[]): void {
  for (const id of ids) {
    if (result.length >= 4) break
    if (!result.includes(id) && canRecommendItem(bundle, state, id, result)) result.push(id)
  }
}

export function deriveHeroArchetypes(
  hero: HeroMeta, augments: HeroAugmentStat[], bundle: SeedBundle
): ArchetypeCard[] {
  const byTag = new Map<string, HeroAugmentStat[]>()
  for (const stat of augments.filter(row => row.deltaWinRate >= 0.01 && row.games >= 80)) {
    for (const tag of bundle.augments[stat.augmentId]?.tags ?? []) {
      const list = byTag.get(tag) ?? []
      list.push(stat)
      byTag.set(tag, list)
    }
  }
  const defaultCore = bundle.coreBuilds[hero.id]?.[0]?.items ?? []
  const cards: ArchetypeCard[] = []
  const signatures = new Set<string>()
  const state: ItemRecommendationState = { myHeroId: hero.id, currentItemIds: [], pickedAugmentIds: [] }
  for (const template of ARCHETYPE_TEMPLATES) {
    const matched = byTag.get(template.tag) ?? []
    if (matched.length < 2 && !(matched.length === 1 && matched[0].deltaWinRate >= 0.035)) continue
    const style = archetypeBuildStyle(hero, bundle, template.tag)
    const topAugments = matched.slice(0, 4)
    const cardState = { ...state, pickedAugmentIds: topAugments.map(row => row.augmentId) }
    const bound = selectBoundFirstItem(topAugments.flatMap(row => row.boundItems ?? [])
      .filter(row => row.games >= 80 && canRecommendItem(bundle, cardState, row.itemId))
      .sort((a, b) => b.games - a.games), style, bundle)
    const paths = [...(bundle.heroBuildPaths?.[hero.id] ?? [])]
      .filter(path => path.style === style).sort((a, b) => b.games - a.games)
    const recommendedItems: string[] = []
    appendLegalItems(bundle, cardState, recommendedItems, bound ? [bound.itemId] : [])
    appendLegalItems(bundle, cardState, recommendedItems, paths.flatMap(path =>
      [...path.coreItems, ...path.laterItems.map(row => row.itemId)]))
    appendLegalItems(bundle, cardState, recommendedItems, rankHeroStyleItems(bundle, hero.id, style))
    if (recommendedItems.length < 3) appendLegalItems(bundle, cardState, recommendedItems,
      defaultCore.filter(id => itemFitsStyle(bundle, id, style)))
    if (recommendedItems.length < 3) continue
    const signature = recommendedItems.slice(0, 3).join(',')
    if (signatures.has(signature)) continue
    signatures.add(signature)
    const augmentNames = topAugments.map(row => bundle.augments[row.augmentId]?.name ?? row.augmentId)
    const itemNames = recommendedItems.map(id => bundle.items[id].name)
    cards.push({
      id: `${hero.id}-${template.tag}`, title: template.title, badge: template.badge,
      summary: `${hero.name}可参考【${augmentNames.slice(0, 2).join(' / ')}】${template.summary}；机制参考，未验证组合胜率。`,
      coreAugmentIds: topAugments.map(row => row.augmentId), recommendedItems,
      itemPivotTip: `英雄实战装备池参考：【${itemNames.slice(0, 3).join('、')}】；独立样本不代表组合胜率。`,
      meanSingleAugmentDelta: Number((topAugments.reduce((sum, row) => sum + row.deltaWinRate, 0) / topAugments.length).toFixed(4))
    })
  }
  cards.sort((a, b) => b.meanSingleAugmentDelta - a.meanSingleAugmentDelta)
  if (cards.length < 2) {
    const top = augments.slice(0, 4)
    const recommendedItems: string[] = []
    appendLegalItems(bundle, { ...state, pickedAugmentIds: top.map(row => row.augmentId) }, recommendedItems, defaultCore)
    const signature = recommendedItems.slice(0, 3).join(',')
    if (top.length && recommendedItems.length >= 3 && !signatures.has(signature)) cards.push({
      id: `${hero.id}-staple`, title: '常规高胜率稳健流', badge: '稳健上分',
      summary: '参考英雄自身常规核心与单卡观测表现，未验证海克斯组合胜率。',
      coreAugmentIds: top.map(row => row.augmentId), recommendedItems,
      itemPivotTip: '参考英雄常规核心；结合实时阵容与装备合法性调整，不代表组合胜率。',
      meanSingleAugmentDelta: Number((top.reduce((sum, row) => sum + row.deltaWinRate, 0) / top.length).toFixed(4))
    })
  }
  return cards.slice(0, 3)
}
