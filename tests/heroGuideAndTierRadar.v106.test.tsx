import React, { type DependencyList, type EffectCallback, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ReactHookHarness } from './helpers/reactHookHarness'
import {
  changeQuery,
  clickText,
  findTreeElement,
  treeElements,
  treeText
} from './helpers/reactTreeUtils'
import { readSeedBundle } from './helpers/regressionFixtures'
import type { HeroAugmentStat, HeroDetailGuide } from '../src/shared/types'

const mocks = vi.hoisted(() => ({ hooks: null as unknown as ReactHookHarness }))
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  memo: <T,>(component: T) => component,
  useState: (initial: unknown) => mocks.hooks.useState(initial),
  useRef: (initial: unknown) => mocks.hooks.useRef(initial),
  useCallback: (fn: (...args: never[]) => unknown, deps: DependencyList) =>
    mocks.hooks.useCallback(fn, deps),
  useMemo: (factory: () => unknown) => factory(),
  useEffect: (effect: EffectCallback, deps?: DependencyList) => mocks.hooks.useEffect(effect, deps)
}))
import { HeroGuide } from '../src/renderer/src/components/HeroGuide'
import { HeroGuideIdentity } from '../src/renderer/src/components/HeroGuideIdentity'
import { HeroGuideHover } from '../src/renderer/src/components/HeroGuideHover'
import { HeroArchetypeStrip } from '../src/renderer/src/components/HeroArchetypeStrip'
import { HeroPivotBuilds } from '../src/renderer/src/components/HeroPivotBuilds'
import { TierRadar } from '../src/renderer/src/components/TierRadar'
import { Button } from '../src/renderer/src/components/ui/button'
import { Tabs } from '../src/renderer/src/components/ui/tabs'

const seed = readSeedBundle()
const harnesses: ReactHookHarness[] = []
function mount<T>(component: (props: T) => ReactNode | Promise<ReactNode>, props: T) {
  const hooks = new ReactHookHarness()
  harnesses.push(hooks)
  const render = () => {
    mocks.hooks = hooks
    return hooks.render(() => component(props) as ReactNode)
  }
  return { props, render }
}
function guideFixture(): HeroDetailGuide {
  const augments: HeroAugmentStat[] = ['1048', '1097', '1205'].map((augmentId, index) => ({
    augmentId,
    games: 1000,
    wins: 600,
    rawWinRate: 0.6,
    smoothedWinRate: 0.58,
    deltaWinRate: 0.08,
    pickShare: 0.1,
    lowSample: false,
    verdict: index === 2 ? 'TRAP' : 'S',
    verdictLabel: index === 2 ? '避坑' : '优选'
  }))
  return {
    hero: { ...seed.heroes['99'], topShoes: [] },
    bestSpells: [{ spellIds: ['4', '32'], label: '闪现 + 雪球', winRate: 0.55, games: 1000 }],
    augments,
    trapAugments: [augments[2]],
    coreBuilds: [
      { items: ['4645', '3089'], ordered: true, games: 1000, winRate: 0.55, pickRate: 0.2 }
    ],
    augmentPivotBuilds: [
      {
        augmentId: '1048',
        items: [
          {
            itemId: '4645',
            name: seed.items['4645'].name,
            winRate: 0.6,
            games: 500,
            style: 'AP',
            lowSample: false
          },
          {
            itemId: '3089',
            name: seed.items['3089'].name,
            winRate: 0.58,
            games: 400,
            style: 'AP',
            lowSample: false
          }
        ]
      },
      {
        augmentId: '1097',
        items: [
          {
            itemId: '3089',
            name: seed.items['3089'].name,
            winRate: 0.61,
            games: 45,
            style: 'AP',
            lowSample: true
          }
        ]
      }
    ],
    situationalItems: [],
    referenceBootIds: ['1001', '3020'],
    archetypes: [
      {
        id: 'spellcrit',
        title: '法术暴击',
        badge: '联动',
        summary: '机制联动',
        starterAugmentIds: ['1048'],
        coreAugmentIds: ['1048'],
        recommendedItems: ['4645', '3089'],
        itemPivotTip: '保留常规核心',
        meanSingleAugmentDelta: 0.05,
        flexTagPool: ['法强'],
        pivotFallbackTip: '抽歪沿用核心'
      },
      {
        id: 'tank',
        title: '承伤流',
        badge: '高容错',
        summary: '围绕耐久强化',
        starterAugmentIds: ['1097'],
        coreAugmentIds: ['1097'],
        recommendedItems: ['3089', '4645'],
        itemPivotTip: '耐久参考',
        meanSingleAugmentDelta: 0.04,
        flexTagPool: ['耐久'],
        pivotFallbackTip: '抽歪沿用常规装备'
      }
    ]
  }
}
function heroGuide() {
  const props = {
    guide: guideFixture(),
    augments: seed.augments,
    items: seed.items,
    isFavorite: false,
    onToggleFavorite: vi.fn(),
    onOpenInAugmentDex: vi.fn()
  }
  return mount(HeroGuide, props)
}
function childProps<T>(tree: ReactNode, type: unknown): T {
  return findTreeElement(tree, (node) => node.type === type).props as T
}

beforeEach(() => vi.clearAllMocks())
afterEach(() => harnesses.splice(0).forEach((hooks) => hooks.unmount()))

describe('v1.0.6 HeroGuide interactions', () => {
  it('renders identity, toggles favorite, and switches between augments, archetypes and pivots', () => {
    const view = heroGuide()
    const tree = view.render()
    const identity = () =>
      HeroGuideIdentity(
        childProps<React.ComponentProps<typeof HeroGuideIdentity>>(view.render(), HeroGuideIdentity)
      ) as ReactNode
    expect(treeText(identity())).toContain(seed.heroes['99'].name)
    expect(treeText(identity())).toContain('闪现 + 雪球')
    findTreeElement(identity(), (node) => node.type === Button).props.onClick?.(
      {} as React.MouseEvent<HTMLElement>
    )
    expect(view.props.onToggleFavorite).toHaveBeenCalledOnce()
    view.props.isFavorite = true
    expect(findTreeElement(identity(), (node) => node.type === Button).props.className).toContain(
      'text-amber-300'
    )
    expect(treeText(tree)).toContain(seed.items['4645'].name)
    expect(treeText(tree)).toContain('流派参考')
    expect(treeText(tree)).toContain('特定海克斯变阵首件')
    ;(
      findTreeElement(view.render(), (node) => node.type === Tabs).props.onValueChange as (
        v: string
      ) => void
    )('archetypes')
    const archetypeProps = childProps<React.ComponentProps<typeof HeroArchetypeStrip>>(
      view.render(),
      HeroArchetypeStrip
    )
    const archetypes = HeroArchetypeStrip(archetypeProps) as ReactNode
    expect(treeText(archetypes)).toContain('法术暴击')
    expect(treeText(archetypes)).toContain('抽歪沿用核心')
    expect(treeText(archetypes)).toContain(seed.augments['1048'].name)
    ;(
      findTreeElement(view.render(), (node) => node.type === Tabs).props.onValueChange as (
        v: string
      ) => void
    )('pivots')
    const pivotProps = childProps<React.ComponentProps<typeof HeroPivotBuilds>>(
      view.render(),
      HeroPivotBuilds
    )
    expect(pivotProps.pivots).toHaveLength(2)
  })

  it('uses a finished reference shoe until a measured national shoe is available, never Boots 1001', () => {
    const view = heroGuide()
    expect(treeText(view.render())).toContain('常规流派参考鞋')
    expect(treeText(view.render())).toContain(seed.items['3020'].name)
    view.props.guide.hero.topShoes = [{ itemId: '3006', pickRate: 0.4, winRate: 0.6 }]
    expect(treeText(view.render())).toContain(seed.items['3006'].name)
    expect(treeText(view.render())).not.toContain('常规流派参考鞋')
    view.props.guide.hero.topShoes = [{ itemId: '1001', pickRate: 0.9, winRate: 0.9 }]
    expect(treeText(view.render())).toContain('常规流派参考鞋')
    expect(
      treeElements(view.render())
        .filter((node) => node.type === 'img')
        .map((node) => node.props.alt)
    ).not.toContain(seed.items['1001'].name)
  })

  it('keeps three parallel rarity columns by default and switches cleanly to dedicated reference views', () => {
    const view = heroGuide()
    const tree = view.render()
    const recommendations = findTreeElement(
      tree,
      (node) => node.props['aria-label'] === '英雄海克斯推荐'
    )
    expect(recommendations.props.className).toContain('grid-cols-3')
    expect(recommendations.props.className).not.toContain('overflow-y-auto')
    for (const title of ['棱彩阶强化', '黄金阶强化', '白银阶强化']) {
      const group = findTreeElement(
        recommendations,
        (node) => node.type === 'section' && node.props['aria-label'] === title
      )
      expect(
        treeElements(group).some((node) => node.props.className?.includes('overflow-y-auto'))
      ).toBe(true)
    }
    ;(
      findTreeElement(view.render(), (node) => node.type === Tabs).props.onValueChange as (
        v: string
      ) => void
    )('archetypes')
    expect(
      childProps<React.ComponentProps<typeof HeroArchetypeStrip>>(view.render(), HeroArchetypeStrip)
        .archetypes
    ).toHaveLength(2)
    ;(
      findTreeElement(view.render(), (node) => node.type === Tabs).props.onValueChange as (
        v: string
      ) => void
    )('pivots')
    expect(
      childProps<React.ComponentProps<typeof HeroPivotBuilds>>(view.render(), HeroPivotBuilds)
        .pivots
    ).toHaveLength(2)
  })

  it('switches the compact archetype reference instead of appending long build lists', () => {
    const props = {
      archetypes: guideFixture().archetypes,
      augments: seed.augments,
      items: seed.items
    }
    const view = mount(HeroArchetypeStrip, props)
    const first = findTreeElement(
      view.render(),
      (node) => node.type === 'button' && treeText(node.props.children).includes('法术暴击')
    )
    expect(treeText(first)).toContain('联动')
    expect(first.props['aria-pressed']).toBe(true)
    expect(treeText(view.render())).toContain(seed.items['4645'].name)
    const second = findTreeElement(
      view.render(),
      (node) => node.type === 'button' && treeText(node.props.children).includes('承伤流')
    )
    second.props.onClick?.({} as React.MouseEvent<HTMLButtonElement>)
    expect(treeText(second)).toContain('高容错')
    expect(treeText(view.render())).toContain('耐久')
    expect(
      findTreeElement(
        view.render(),
        (node) => node.type === 'button' && treeText(node.props.children).includes('承伤流')
      ).props['aria-pressed']
    ).toBe(true)
  })

  it('switches the specific-augment pivot and marks low-sample first items', () => {
    const guide = guideFixture()
    const view = mount(HeroPivotBuilds, {
      pivots: guide.augmentPivotBuilds,
      augments: seed.augments,
      items: seed.items
    })
    const initial = view.render()
    expect(treeText(initial)).toContain('每行都是替代选择')
    expect(treeText(initial)).not.toContain('低样本')
    const second = findTreeElement(
      initial,
      (node) =>
        node.type === 'button' && treeText(node.props.children).includes(seed.augments['1097'].name)
    )
    second.props.onClick?.({} as React.MouseEvent<HTMLButtonElement>)
    const selected = view.render()
    expect(treeText(selected)).toContain('低样本')
    expect(
      findTreeElement(
        selected,
        (node) =>
          node.type === 'button' &&
          treeText(node.props.children).includes(seed.augments['1097'].name)
      ).props['aria-pressed']
    ).toBe(true)
    expect(treeText(findTreeElement(selected, (node) => node.type === 'table'))).toContain(
      seed.items['3089'].name
    )
  })

  it('explains upstream unclassified first-item styles without hiding their evidence', () => {
    const guide = guideFixture()
    guide.augmentPivotBuilds[0].items[0].style = '不拆'
    guide.augmentPivotBuilds[0].items[0].styleHolders = 2500
    const view = mount(HeroPivotBuilds, {
      pivots: guide.augmentPivotBuilds,
      augments: seed.augments,
      items: seed.items
    })
    const tree = view.render()
    expect(treeText(tree)).toContain('未区分流派')
    expect(treeText(tree)).toContain('流派样本 2,500')
    expect(treeText(tree)).toContain('并非该装备的购买次数')
    expect(treeText(tree)).not.toContain('不拆')
  })

  it('keeps three rarity groups, filters by pinyin, and exposes TRAP warnings', () => {
    const view = heroGuide()
    const initial = treeText(view.render())
    for (const title of ['棱彩阶强化', '黄金阶强化', '白银阶强化', '避坑'])
      expect(initial).toContain(title)
    changeQuery(view.render(), 'zghs')
    expect(treeText(view.render())).toContain('珠光护手')
    expect(treeText(view.render())).not.toContain(seed.augments['1205'].name)
    expect(
      treeElements(view.render()).filter(
        (node) => node.type === 'button' && node.props['data-augment-row'] === '1'
      )
    ).toHaveLength(1)
  })

  it('shows and removes augment/item hover detail and jumps to the dex on click', () => {
    const view = heroGuide()
    const hover = () =>
      HeroGuideHover(
        childProps<React.ComponentProps<typeof HeroGuideHover>>(view.render(), HeroGuideHover)
      ) as ReactNode
    expect(treeText(hover())).toBe('')
    const card = findTreeElement(
      view.render(),
      (node) => node.type === 'button' && treeText(node.props.children).includes('珠光护手')
    )
    card.props.onMouseEnter?.()
    expect(treeText(hover())).toContain(seed.augments['1048'].desc)
    card.props.onClick?.({} as React.MouseEvent<HTMLElement>)
    expect(view.props.onOpenInAugmentDex).toHaveBeenCalledExactlyOnceWith('1048')
    card.props.onMouseLeave?.()
    expect(treeText(hover())).toBe('')
    const item = findTreeElement(
      view.render(),
      (node) =>
        Boolean(node.props.onMouseEnter) && treeText(node.props.children).includes('常规流派参考鞋')
    )
    item.props.onMouseEnter?.()
    expect(treeText(hover())).toContain('总价')
    item.props.onMouseLeave?.()
    expect(treeText(hover())).toBe('')
  })
})

describe('v1.0.6 TierRadar filters and callbacks', () => {
  function radar() {
    const heroes = {
      '22': { ...seed.heroes['22'], smoothedWinRate: 0.52 },
      '99': { ...seed.heroes['99'], smoothedWinRate: 0.6 },
      '32': { ...seed.heroes['32'], smoothedWinRate: 0.55 }
    }
    return mount(TierRadar, {
      heroes,
      selectedHeroId: '99',
      favoriteHeroIds: ['22'],
      onSelectHero: vi.fn(),
      onToggleFavorite: vi.fn()
    })
  }
  const rows = (tree: ReactNode) =>
    treeElements(tree).filter(
      (node) => node.type === 'div' && node.props.className?.startsWith('h-10 ')
    )
  it('sorts smoothed rates descending, then supports role and favorite-only filters', () => {
    const view = radar()
    expect(rows(view.render()).map((node) => node.key)).toEqual(['.$99', '.$32', '.$22'])
    clickText(view.render(), '法')
    expect(
      rows(view.render()).every((node) => treeText(node).includes(seed.heroes['99'].name))
    ).toBe(true)
    clickText(view.render(), '★')
    expect(rows(view.render())).toHaveLength(1)
    expect(treeText(rows(view.render())[0])).toContain(seed.heroes['22'].name)
  })
  it.each(['拉克丝', 'lakesi', 'lks', 'Lux'])(
    'matches Chinese, full pinyin, initials or alias %s',
    (query) => {
      const view = radar()
      changeQuery(view.render(), query)
      expect(rows(view.render())).toHaveLength(1)
      expect(treeText(rows(view.render())[0])).toContain(seed.heroes['99'].name)
    }
  )
  it('selects a row but stops a favorite click from selecting it', () => {
    const view = radar()
    const row = rows(view.render())[0]
    row.props.onClick?.({} as React.MouseEvent<HTMLElement>)
    expect(view.props.onSelectHero).toHaveBeenCalledExactlyOnceWith('99')
    view.props.onSelectHero.mockClear()
    const stopPropagation = vi.fn()
    findTreeElement(row, (node) => node.type === Button).props.onClick?.({
      stopPropagation
    } as unknown as React.MouseEvent<HTMLElement>)
    expect(stopPropagation).toHaveBeenCalledOnce()
    expect(view.props.onToggleFavorite).toHaveBeenCalledExactlyOnceWith('99')
    expect(view.props.onSelectHero).not.toHaveBeenCalled()
  })
})
