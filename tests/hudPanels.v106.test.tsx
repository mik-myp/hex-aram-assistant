import React, { type DependencyList, type EffectCallback, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ReactHookHarness } from './helpers/reactHookHarness'
import { deferred, findTreeElement, treeElements, treeText } from './helpers/reactTreeUtils'
import { readSeedBundle } from './helpers/regressionFixtures'
import { shopItemSearchLabel } from '../src/shared/shopSearch'
import type {
  AugmentMeta,
  BenchSuggestion,
  ChampSelectBrief,
  GameLiveState,
  HeroMeta,
  ItemMeta,
  TacticalAdvice
} from '../src/shared/types'

const mocks = vi.hoisted(() => ({ hooks: null as unknown as ReactHookHarness }))
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: (initial: unknown) => mocks.hooks.useState(initial),
  useRef: (initial: unknown) => mocks.hooks.useRef(initial),
  useEffect: (effect: EffectCallback, deps?: DependencyList) => mocks.hooks.useEffect(effect, deps)
}))
import { HudFountainItemStrip } from '../src/renderer/src/features/hud/components/HudFountainItemStrip'
import { HudFountainRoadmap } from '../src/renderer/src/features/hud/components/HudFountainRoadmap'
import { HudChampSelectBriefCard } from '../src/renderer/src/features/hud/components/HudChampSelectBriefCard'

const seed = readSeedBundle()
const harnesses: ReactHookHarness[] = []
const item = (id: string): ItemMeta => seed.items[id]
function baseAdvice(): TacticalAdvice {
  return {
    route: {
      id: 'crit',
      style: 'AD_CRIT',
      tempo: 'attacks',
      title: '暴击路线',
      source: 'hero-default',
      evidence: [],
      warning: null,
      itemIds: ['3031'],
      bootId: '',
      playstyleTip: '持续输出'
    },
    shopping: { status: 'planning', reason: '泉水预览' },
    headline: '继续发育',
    threatRadar: {
      enemyApRatio: 0.4,
      enemyAdRatio: 0.6,
      enemyTankCount: 2,
      enemyHealThreat: 2,
      enemyDiveThreat: 0,
      fedBossHeroId: null,
      fedBossKills: 0,
      allyDamageWarning: null,
      enemyShieldThreat: 2
    },
    recommendedShoe: { itemId: '3006', owned: true, reason: '鞋子已购' },
    immediateNextItem: null,
    dynamicBuildPlan: [],
    situationalCandidates: [],
    counterItemIds: [],
    nextAugmentFocus: '',
    playstyleTips: []
  }
}
function gameState(): GameLiveState {
  return {
    connectionMode: 'live-in-game',
    myHeroId: '22',
    allyHeroIds: [],
    benchHeroIds: [],
    enemyHeroIds: [],
    enemyPlayers: [],
    currentLevel: 7,
    currentGold: 1800,
    isDead: true,
    isAugmentMilestone: false,
    currentItemIds: [],
    pickedAugmentIds: ['1048'],
    candidateAugmentIds: [],
    cardSlots: [],
    lastUpdatedAt: 1
  }
}
function mountRoadmap(advice: TacticalAdvice) {
  const hooks = new ReactHookHarness()
  harnesses.push(hooks)
  const props = {
    advice,
    gameState: gameState(),
    augments: seed.augments as Record<string, AugmentMeta>,
    items: seed.items,
    opacityMode: 'glass' as const,
    maxHeight: 250,
    enterInteractive: vi.fn(),
    leaveInteractive: vi.fn()
  }
  const render = () => {
    mocks.hooks = hooks
    return hooks.render(() => HudFountainRoadmap(props) as ReactNode)
  }
  const flush = async () => {
    mocks.hooks = hooks
    return hooks.flush(() => HudFountainRoadmap(props) as ReactNode)
  }
  return { hooks, props, render, flush }
}
const clickLabel = (tree: ReactNode, label: string) =>
  findTreeElement(
    tree,
    (node) => node.type === 'button' && treeText(node.props.children) === label
  ).props.onClick?.({} as React.MouseEvent<HTMLElement>)

beforeEach(() => vi.clearAllMocks())
afterEach(() => {
  harnesses.splice(0).forEach((hooks) => hooks.unmount())
  vi.unstubAllGlobals()
})

describe('v1.0.6 HUD fountain panels', () => {
  it('renders shoe plus five items, owned and next markers without gold or component hints', () => {
    const advice = baseAdvice()
    advice.dynamicBuildPlan = ['3031', '3089', '3157', '4645', '6653'].map((itemId, index) => ({
      itemId,
      owned: index === 0,
      affordableNow: false,
      goldRemaining: 400,
      sourceTag: '常规核心',
      reason: `第${index + 1}件`
    }))
    advice.fountainShopping = {
      targetItemId: '3089',
      targetFullGold: 3500,
      targetEffectiveCost: 3000,
      targetGoldRemaining: 400,
      canCompleteNow: false,
      freeSlots: 2,
      recommendedComponents: [
        {
          itemId: '1038',
          name: item('1038').name,
          cost: 1300,
          combinesOwned: false,
          reason: '先购合成件'
        },
        {
          itemId: '1058',
          name: item('1058').name,
          cost: 1200,
          combinesOwned: false,
          reason: '再购合成件'
        },
        {
          itemId: '1052',
          name: item('1052').name,
          cost: 400,
          combinesOwned: false,
          reason: '超出显示上限'
        }
      ]
    }
    const tree = HudFountainItemStrip({ advice, items: seed.items }) as ReactNode
    expect(
      treeElements(tree).filter(
        (node) =>
          node.type === 'img' &&
          ['3006', '3031', '3089', '3157', '4645', '6653'].some(
            (id) => node.props.src === item(id).iconUrl
          )
      )
    ).toHaveLength(6)
    expect(treeText(tree)).toContain('✓')
    expect(treeText(tree)).not.toMatch(/差\d+金|金币够|装备已齐/)
    expect(
      treeElements(tree).filter((node) => node.type === 'img' && node.props.title)
    ).toHaveLength(0)
    const owned = findTreeElement(
      tree,
      (node) => node.type === 'span' && String(node.props.title).includes('第1件')
    )
    expect(owned.props.title).toContain(shopItemSearchLabel(item('3031').name))
    expect(owned.props.className).toContain('opacity-45')
    const next = findTreeElement(
      tree,
      (node) => node.props['data-hud-role'] === 'fountain-next-item'
    )
    expect(treeText(next)).toContain(`下件：${item('3089').name}`)
    expect(next.props.className).toContain('border-[#5CF2E5]')
    expect(treeElements(tree).filter((node) => node.type === 'button')).toHaveLength(0)
    advice.fountainShopping = {
      ...advice.fountainShopping,
      canCompleteNow: true,
      targetGoldRemaining: 0
    }
    expect(treeText(HudFountainItemStrip({ advice, items: seed.items }) as ReactNode)).not.toMatch(
      /金币够|差\d+金/
    )
    advice.fountainShopping = undefined
    expect(
      treeText(HudFountainItemStrip({ advice, items: seed.items }) as ReactNode)
    ).not.toContain('当前路线装备已齐')
  })

  it.each([
    [
      { kind: 'counter' as const, text: '敌方多前排，优先补百分比穿透', detail: '威胁与计划依据' },
      'text-amber-200'
    ],
    [{ kind: 'augment' as const, text: '配合珠光护手，优先补暗影焰爆发' }, 'text-[#5CF2E5]'],
    [null, '']
  ])(
    'keeps rationale in the fixed key-tag row with anvil focus and picked augments',
    (rationale, expectedClass) => {
      const advice = baseAdvice()
      advice.fountainRationale = rationale
      advice.anvilFocus = {
        primary: '技能急速',
        secondary: '暴击',
        reason: '路线核心',
        highlightInFountain: true
      }
      advice.dynamicBuildPlan = [
        {
          itemId: '3031',
          owned: false,
          affordableNow: false,
          goldRemaining: 400,
          sourceTag: '重伤克制',
          reason: 'counter'
        }
      ]
      const tree = mountRoadmap(advice).render()
      const row = findTreeElement(
        tree,
        (node) => node.props['data-hud-role'] === 'fountain-key-tags'
      )
      expect(row.props.className).toContain('h-6')
      expect(
        findTreeElement(tree, (node) => node.props['data-hud-role'] === 'stat-anvil-focus')
      ).toBeTruthy()
      if (rationale) {
        const rationaleNode = findTreeElement(
          tree,
          (node) => node.props['data-hud-role'] === 'fountain-rationale'
        )
        expect(rationaleNode.props.className).toContain(expectedClass)
        expect(rationaleNode.props.title).toBe(
          'detail' in rationale ? rationale.detail : rationale.text
        )
        expect(treeText(rationaleNode)).toBe(rationale.text)
      } else {
        expect(
          treeElements(tree).some((node) => node.props['data-hud-role'] === 'fountain-rationale')
        ).toBe(false)
        expect(treeText(row)).toContain('重伤克制')
      }
      const shoppingPanel = findTreeElement(
        tree,
        (node) => node.props['data-hud-role'] === 'shopping-panel'
      )
      expect(shoppingPanel.props.style?.maxHeight).toBe(180)
      expect(
        treeElements(tree).some(
          (node) => typeof node.type === 'string' && node.type.toLowerCase().includes('portal')
        )
      ).toBe(false)
    }
  )

  it('locks concurrent route changes, shows pivot actions and reports failures accessibly', async () => {
    const routeChange = deferred<void>()
    const setArchetype = vi.fn(() => routeChange.promise)
    vi.stubGlobal('window', { hexbuddy: { setArchetype } })
    const advice = baseAdvice()
    advice.availableArchetypes = [
      { id: 'crit', title: '暴击路线', badge: '核心', itemPivotTip: '核心路线', isRealPath: true },
      { id: 'on-hit', title: '特效路线', badge: '攻速', itemPivotTip: '攻速联动', isRealPath: true }
    ]
    advice.route.pivotSuggestion = {
      targetStyle: 'AP',
      routeId: 'spellcrit',
      title: '法术暴击变阵',
      reason: '珠光护手联动'
    }
    const view = mountRoadmap(advice)
    const initial = view.render()
    clickLabel(initial, '法术暴击变阵')
    expect(setArchetype).toHaveBeenCalledExactlyOnceWith('spellcrit')
    expect(clickLabel(view.render(), '自动')).toBeUndefined()
    expect(clickLabel(view.render(), '自动')).toBeUndefined()
    expect(setArchetype).toHaveBeenCalledOnce()
    expect(
      findTreeElement(
        view.render(),
        (node) => node.type === 'button' && treeText(node.props.children) === '自动'
      ).props.disabled
    ).toBe(true)
    routeChange.resolve()
    await view.flush()
    expect(
      findTreeElement(
        view.render(),
        (node) => node.type === 'button' && treeText(node.props.children) === '自动'
      ).props.disabled
    ).toBe(false)
    const fail = mountRoadmap(advice)
    vi.mocked(setArchetype).mockRejectedValueOnce(new Error('offline'))
    clickLabel(fail.render(), '暴击路线')
    await fail.flush()
    expect(findTreeElement(fail.render(), (node) => node.props.role === 'alert')).toBeTruthy()
    expect(treeText(fail.render())).toContain('切换路线失败，请重试')
  })

  it('keeps the automatic reset action available for a manually locked single route', () => {
    const setArchetype = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('window', { hexbuddy: { setArchetype } })
    const advice = baseAdvice()
    advice.availableArchetypes = [
      {
        id: 'measured-path',
        title: '实测路线',
        badge: '实测',
        itemPivotTip: '路线参考',
        isRealPath: true
      }
    ]
    advice.activeArchetypeId = 'measured-path'

    const view = mountRoadmap(advice)
    clickLabel(view.render(), '自动')

    expect(setArchetype).toHaveBeenCalledOnce()
    expect(setArchetype).toHaveBeenCalledWith(null)
  })

  it('keeps the automatic reset action available when no measured route is listed', () => {
    const setArchetype = vi.fn().mockResolvedValue(undefined)
    vi.stubGlobal('window', { hexbuddy: { setArchetype } })
    const advice = baseAdvice()
    advice.activeArchetypeId = 'mechanism-route'

    clickLabel(mountRoadmap(advice).render(), '自动')

    expect(setArchetype).toHaveBeenCalledExactlyOnceWith(null)
  })
})

describe('v1.0.6 HUD champion-select brief card', () => {
  const hero: HeroMeta = seed.heroes['22']
  const brief: ChampSelectBrief = {
    heroId: hero.id,
    heroName: hero.name,
    heroTier: hero.tier,
    primaryStyleLabel: '暴击',
    recommendedSpells: '闪现 + 雪球',
    chaseAugments: { prismatic: [], gold: [], silver: [] },
    compSummary: { adCount: 2, apCount: 1, tankCount: 1 }
  }
  const bench: BenchSuggestion[] = [
    {
      heroId: '99',
      benchIndex: 0,
      tier: 'T1',
      winRate: 0.62,
      deltaVsCurrent: 0.1,
      isFavorite: false,
      isMayhemBonusHero: false,
      score: 0.62,
      shortTag: '补位',
      reason: '阵容缺口',
      primaryStyleLabel: '法师'
    }
  ]
  it.each(['frontline', 'damage-balance', 'power-upgrade', 'balanced', 'waveclear-range'] as const)(
    'shows %s callout wrapped without ellipsis and with pointer transparency',
    (kind) => {
      const callout = {
        kind,
        headline: '缺手长清线：替补席【远程英雄】优先换',
        candidateHeroIds: ['99'],
        gapKind: kind === 'waveclear-range' ? ('waveclear-range' as const) : undefined
      }
      const tree = HudChampSelectBriefCard({
        brief: { ...brief, teamCallout: callout },
        hero,
        benchList: bench,
        heroes: { '22': hero, '99': seed.heroes['99'] },
        clientEffective: { x: 0, y: 0, width: 1920, height: 1080 },
        hudUiScale: 1
      }) as ReactNode
      const card = findTreeElement(
        tree,
        (node) => node.props['data-hud-role'] === 'champ-select-brief'
      )
      const calloutNode = findTreeElement(
        card,
        (node) => node.props['data-hud-role'] === 'team-swap-callout'
      )
      expect(calloutNode.props.className).toContain('break-words')
      expect(calloutNode.props.className).not.toContain('truncate')
      expect(treeText(calloutNode)).toContain('缺手长清线')
      expect(card.props.className).toContain('pointer-events-none')
      const controls = treeElements(card).filter(
        (node) => node.type === 'button' || node.type === 'input'
      )
      expect(controls).toHaveLength(1)
      expect(controls[0].props['aria-label']).toBe('收起选人速览')
      expect(controls[0].props['data-hud-interactive']).toBe('1')
      expect(treeElements(card).filter((node) => node.type === 'section')).toHaveLength(4)
    }
  )
})
