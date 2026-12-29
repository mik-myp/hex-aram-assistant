import React, { type DependencyList, type EffectCallback, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ReactHookHarness } from './helpers/reactHookHarness'
import { findTreeElement, treeElements, treeText } from './helpers/reactTreeUtils'
import { readSeedBundle, makeGameState } from './helpers/regressionFixtures'
import { computeClientBenchSlotLayout } from '../src/shared/layoutGeometry'
import type { BenchSuggestion, HeroMeta, TacticalAdvice } from '../src/shared/types'

const mocks = vi.hoisted(() => ({ hooks: null as unknown as ReactHookHarness }))
vi.mock('react', async (original) => ({
  ...(await original<typeof import('react')>()),
  useState: (initial: unknown) => mocks.hooks.useState(initial),
  useRef: (initial: unknown) => mocks.hooks.useRef(initial),
  useEffect: (effect: EffectCallback, deps?: DependencyList) => mocks.hooks.useEffect(effect, deps)
}))
import { HudSpatialBadgesLayer } from '../src/renderer/src/features/hud/components/HudSpatialBadgesLayer'
import {
  computeChampSelectBriefCoords,
  HudChampSelectBriefCard
} from '../src/renderer/src/features/hud/components/HudChampSelectBriefCard'
import { HudTopControlBar } from '../src/renderer/src/features/hud/components/HudTopControlBar'

const seed = readSeedBundle()
let hooks = new ReactHookHarness()
let props: React.ComponentProps<typeof HudSpatialBadgesLayer>

function makeSuggestions(): BenchSuggestion[] {
  return ['99', '14'].map((heroId, benchIndex) => ({
    heroId,
    benchIndex,
    tier: seed.heroes[heroId].tier,
    winRate: 0.62 - benchIndex * 0.03,
    deltaVsCurrent: 0.035 - benchIndex * 0.01,
    isFavorite: false,
    isMayhemBonusHero: false,
    score: 0.62 - benchIndex * 0.03,
    shortTag: '补前排',
    reason: '阵容缺少前排',
    matchedGap: 'frontline',
    primaryStyleLabel: '坦克'
  }))
}

function makeProps(): React.ComponentProps<typeof HudSpatialBadgesLayer> {
  const gameState = makeGameState({
    connectionMode: 'lcu-champ-select',
    myHeroId: '22',
    benchHeroIds: ['99', '14'],
    modeSupport: {
      status: 'supported',
      queueId: 2400,
      gameId: 'first-round',
      ruleset: 'unverified',
      reason: 'test fixture'
    }
  })
  return {
    isChampSelect: true,
    enableBenchBadges: true,
    hasThreePick: false,
    enableThreePickBadges: true,
    benchList: makeSuggestions(),
    heroes: seed.heroes,
    augments: {},
    gameState,
    advice: null,
    viewportW: 1024,
    viewportH: 576,
    offsetX: 0,
    offsetY: 0,
    userHudScale: 1,
    hudUiScale: 1,
    badgeAtBottom: false,
    opacityMode: 'glass',
    densityMode: 'detailed',
    clientEffective: { x: 0, y: 0, width: 1024, height: 576 },
    cardBoxes: [],
    onRescan: vi.fn(),
    enterInteractive: vi.fn(),
    leaveInteractive: vi.fn()
  }
}

function renderLayer(): ReactNode {
  mocks.hooks = hooks
  return hooks.render(() => HudSpatialBadgesLayer(props) as React.ReactElement)
}

afterEach(() => {
  hooks.unmount()
  hooks = new ReactHookHarness()
  vi.clearAllMocks()
})

describe('Tier 3 champion-select HUD', () => {
  it('keeps the card transparent and limits its interactive hit target to the collapse button', () => {
    const hero: HeroMeta = seed.heroes['22']
    const tree = HudChampSelectBriefCard({
      hero,
      benchList: [],
      heroes: seed.heroes,
      clientEffective: { x: 0, y: 0, width: 1280, height: 720 },
      hudUiScale: 1,
      enterInteractive: vi.fn(),
      leaveInteractive: vi.fn()
    }) as ReactNode
    const card = findTreeElement(
      tree,
      (node) => node.props['data-hud-role'] === 'champ-select-brief'
    )
    const button = findTreeElement(card, (node) => node.type === 'button')
    expect(card.props.className).toContain('pointer-events-none')
    expect(button.props['data-hud-interactive']).toBe('1')
    expect(button.props.className).toContain('pointer-events-auto')
    expect(button.props['aria-expanded']).toBe(true)
    expect(button.props['aria-label']).toBe('收起选人速览')
    expect(treeElements(card).filter((node) => node.props['data-hud-interactive'] === '1')).toEqual(
      [button]
    )
    expect(button.props.onMouseEnter).toBeTypeOf('function')
    expect(button.props.onMouseLeave).toBeTypeOf('function')
  })

  it('collapses to the compact hero header and resets on a new champ-select game id', () => {
    props = makeProps()
    const initial = renderLayer()
    const cardElement = findTreeElement(initial, (node) => node.type === HudChampSelectBriefCard)
    const card = HudChampSelectBriefCard(
      cardElement.props as unknown as React.ComponentProps<typeof HudChampSelectBriefCard>
    ) as React.ReactElement
    const toggle = findTreeElement(
      card,
      (node) => node.type === 'button' && node.props['aria-label'] === '收起选人速览'
    )
    toggle.props.onClick?.({} as React.MouseEvent<HTMLElement>)
    const compact = renderLayer()
    const compactElement = findTreeElement(compact, (node) => node.type === HudChampSelectBriefCard)
    const compactCard = HudChampSelectBriefCard(
      compactElement.props as unknown as React.ComponentProps<typeof HudChampSelectBriefCard>
    ) as React.ReactElement
    expect(treeText(compactCard)).toContain('艾希')
    expect(treeText(compactCard)).not.toContain('技能：')
    expect(treeText(compactCard)).not.toContain('暂无达标样本')
    expect(findTreeElement(compactCard, (node) => node.type === 'button').props['aria-label']).toBe(
      '展开选人速览'
    )

    props = {
      ...props,
      gameState: {
        ...props.gameState,
        modeSupport: { ...props.gameState.modeSupport!, gameId: 'second-round' }
      }
    }
    const nextRound = renderLayer()
    const nextRoundElement = findTreeElement(
      nextRound,
      (node) => node.type === HudChampSelectBriefCard
    )
    const nextRoundCard = HudChampSelectBriefCard(
      nextRoundElement.props as unknown as React.ComponentProps<typeof HudChampSelectBriefCard>
    ) as React.ReactElement
    expect(
      findTreeElement(nextRoundCard, (node) => node.type === 'button').props['aria-label']
    ).toBe('收起选人速览')
    findTreeElement(nextRoundCard, (node) => node.type === 'button').props.onClick?.(
      {} as React.MouseEvent<HTMLElement>
    )
    const collapsedNextRound = renderLayer()
    const collapsedElement = findTreeElement(
      collapsedNextRound,
      (node) => node.type === HudChampSelectBriefCard
    )
    const collapsedCard = HudChampSelectBriefCard(
      collapsedElement.props as unknown as React.ComponentProps<typeof HudChampSelectBriefCard>
    ) as React.ReactElement
    expect(
      findTreeElement(collapsedCard, (node) => node.type === 'button').props['aria-label']
    ).toBe('展开选人速览')

    props = {
      ...props,
      isChampSelect: false,
      gameState: { ...props.gameState, connectionMode: 'live-in-game' }
    }
    expect(
      treeElements(renderLayer()).some(
        (node) => node.props['data-hud-role'] === 'champ-select-brief'
      )
    ).toBe(false)
    props = {
      ...props,
      isChampSelect: true,
      gameState: {
        ...props.gameState,
        connectionMode: 'lcu-champ-select',
        modeSupport: { ...props.gameState.modeSupport!, gameId: 'second-round' }
      }
    }
    const rematch = findTreeElement(renderLayer(), (node) => node.type === HudChampSelectBriefCard)
    const rematchCard = HudChampSelectBriefCard(
      rematch.props as unknown as React.ComponentProps<typeof HudChampSelectBriefCard>
    ) as React.ReactElement
    expect(findTreeElement(rematchCard, (node) => node.type === 'button').props['aria-label']).toBe(
      '收起选人速览'
    )
  })

  it('shows a clamped static bench preview from the badge without covering a portrait hit region', () => {
    props = makeProps()
    let tree = renderLayer()
    const badges = treeElements(tree).filter((node) => node.props['data-hud-bench-badge'] === '1')
    expect(badges).toHaveLength(2)
    for (const [index, badge] of badges.entries()) {
      expect(badge.props['data-hud-interactive']).toBe('1')
      expect(badge.props.className).toContain('pointer-events-auto')
      expect(badge.props.onMouseEnter).toBeTypeOf('function')
      expect(badge.props.onMouseLeave).toBeTypeOf('function')
      expect(badge.props['data-hud-bench-preview']).toBeUndefined()
      const slot = computeClientBenchSlotLayout(1024, 576, index)
      const top = Number.parseFloat(String(badge.props.style?.top))
      expect(top - 4).toBeGreaterThanOrEqual(slot.portrait.y + slot.portrait.height)
    }
    badges[1].props.onMouseEnter?.()
    tree = renderLayer()
    const benchLayerHovered = findTreeElement(
      tree,
      (node) => node.props['data-hud-bench-layer'] === '1'
    )
    expect(benchLayerHovered.props.className).toContain('z-50')
    expect(benchLayerHovered.props.className).not.toContain('z-30')
    let preview = findTreeElement(tree, (node) => node.props['data-hud-bench-preview'] === '1')
    expect(treeText(preview)).toContain(seed.heroes['14'].name)
    expect(treeText(preview)).toContain('T2')
    expect(treeText(preview)).toContain('坦克')
    expect(treeText(preview)).toContain('胜率 59.0% · 当前英雄差 +2.5pp')
    expect(treeText(preview)).toContain('阵容缺少前排')
    expect(treeText(preview)).toContain('阵容补位：前排')
    expect(preview.props.className).toContain('pointer-events-none')
    const badge = findTreeElement(
      tree,
      (node) => node.props['data-hud-bench-badge'] === '1' && Boolean(node.props.onMouseLeave)
    )
    expect(badge.props.onMouseLeave).toBeTypeOf('function')
    badges[1].props.onMouseLeave?.()
    tree = renderLayer()
    expect(
      findTreeElement(tree, (node) => node.props['data-hud-bench-layer'] === '1').props.className
    ).toContain('z-30')
    expect(treeElements(tree).some((node) => node.props['data-hud-bench-preview'] === '1')).toBe(
      false
    )

    props = makeProps()
    tree = renderLayer()
    const firstBadge = findTreeElement(tree, (node) => node.props['data-hud-bench-badge'] === '1')
    firstBadge.props.onMouseEnter?.()
    tree = renderLayer()
    expect(treeElements(tree).some((node) => node.props['data-hud-bench-preview'] === '1')).toBe(
      true
    )
    props = { ...props, benchList: props.benchList.filter((row) => row.heroId !== '99') }
    tree = renderLayer()
    expect(treeElements(tree).some((node) => node.props['data-hud-bench-preview'] === '1')).toBe(
      false
    )
    expect(props.leaveInteractive).toHaveBeenCalled()

    badges[0].props.onMouseEnter?.()
    renderLayer()
    props = {
      ...props,
      isChampSelect: false,
      gameState: { ...props.gameState, connectionMode: 'live-in-game' }
    }
    tree = renderLayer()
    expect(treeElements(tree).some((node) => node.props['data-hud-bench-preview'] === '1')).toBe(
      false
    )
    expect(props.leaveInteractive).toHaveBeenCalled()
  })

  it('clamps previews to a narrow window and keeps extra space below ten badges', () => {
    props = makeProps()
    const benchList = Array.from({ length: 10 }, (_, benchIndex) => ({
      ...makeSuggestions()[0],
      heroId: String(benchIndex),
      benchIndex
    }))
    const heroes = Object.fromEntries(
      benchList.map((row) => [row.heroId, { ...seed.heroes['99'], id: row.heroId }])
    )
    props = {
      ...props,
      viewportW: 200,
      viewportH: 300,
      clientEffective: { x: 0, y: 0, width: 200, height: 300 },
      benchList,
      heroes,
      gameState: { ...props.gameState, benchHeroIds: benchList.map((row) => row.heroId) }
    }
    let tree = renderLayer()
    const badge = treeElements(tree).find(
      (node) =>
        node.props['data-hud-bench-badge'] === '1' &&
        Number.parseFloat(String(node.props.style?.left)) > 200
    )!
    expect(badge).toBeTruthy()
    badge.props.onMouseEnter?.()
    tree = renderLayer()
    const preview = findTreeElement(tree, (node) => node.props['data-hud-bench-preview'] === '1')
    const previewStyle = preview.props.style
    expect(previewStyle?.width).toBe('184px')
    const parent = treeElements(tree).find(
      (node) =>
        node.props['data-hud-bench-badge'] === '1' &&
        Number.parseFloat(String(node.props.style?.left)) > 200
    )!
    const parentLeft =
      Number.parseFloat(String(parent.props.style?.left)) -
      Number.parseFloat(String(parent.props.style?.width)) / 2
    expect(parentLeft + Number.parseFloat(String(previewStyle?.left))).toBe(8)
    const tenBadges = treeElements(tree).filter(
      (node) => node.props['data-hud-bench-badge'] === '1'
    )
    expect(tenBadges).toHaveLength(10)
    for (const [index, badge] of tenBadges.entries()) {
      const slot = computeClientBenchSlotLayout(200, 300, index)
      const badgeTop = Number.parseFloat(String(badge.props.style?.top))
      expect(badgeTop - 4).toBeGreaterThanOrEqual(slot.portrait.y + slot.portrait.height)
    }
  })

  it('shows only measured mode modifiers in the brief card when the current patch verified them', () => {
    const brief = {
      heroId: '22',
      heroName: '艾希',
      heroTier: 'T2' as const,
      primaryStyleLabel: '暴击',
      modeModifierNotice: '输出 -5% · 承伤 +5% · 急速 -10',
      chaseAugments: { prismatic: [], gold: [], silver: [] },
      compSummary: { adCount: 0, apCount: 0, tankCount: 0 }
    }
    const markup = renderLayerMarkup(brief)
    expect(markup).toContain('输出 -5% · 承伤 +5% · 急速 -10')
  })

  it('positions floating brief card from persisted ratios, clamps drag offsets, and exposes drag handles safely', () => {
    const client = { x: 0, y: 0, width: 1600, height: 900 }
    const saved = computeChampSelectBriefCoords(client, 1, { x: 0.6, y: 0.3 }, { dx: 40, dy: -20 })
    expect(saved.left).toBe(1000)
    expect(saved.top).toBe(250)
    const clamped = computeChampSelectBriefCoords(
      client,
      1,
      { x: 0.95, y: 0.95 },
      { dx: 500, dy: 500 }
    )
    expect(clamped.left).toBeLessThanOrEqual(client.width - clamped.briefWidth - 8)
    expect(clamped.top).toBe(client.height - 64)

    const noopHandle = {
      onPointerDown: vi.fn(),
      onPointerMove: vi.fn(),
      onPointerUp: vi.fn(),
      onPointerCancel: vi.fn(),
      onDoubleClick: vi.fn()
    }
    const briefTree = HudChampSelectBriefCard({
      hero: seed.heroes['22'],
      benchList: [],
      heroes: seed.heroes,
      clientEffective: client,
      hudUiScale: 1,
      dragHandleProps: noopHandle,
      enterInteractive: vi.fn(),
      leaveInteractive: vi.fn()
    }) as ReactNode
    const grip = findTreeElement(
      briefTree,
      (node) => node.props['data-hud-drag-handle'] === 'champ-select-brief'
    )
    expect(grip.props['data-hud-interactive']).toBe('1')

    const topMarkup = renderToStaticMarkup(
      <HudTopControlBar
        currentHero={seed.heroes['22']}
        gameState={makeGameState({ connectionMode: 'live-in-game' })}
        items={seed.items}
        advice={null}
        isChampSelect={false}
        isSimulator={false}
        canShowShoppingDrawer={false}
        showShoppingDrawer={false}
        onToggleShoppingDrawer={vi.fn()}
        hoveredBar={false}
        topBarCenterX={800}
        topBarTopPx={8}
        hudUiScale={1}
        maxPanelHeight={500}
        opacityMode="solid"
        ocrBusy={false}
        onManualOcr={vi.fn()}
        actionError={null}
        dragHandleProps={noopHandle}
        enterInteractive={vi.fn()}
        leaveInteractive={vi.fn()}
      />
    )
    expect(topMarkup).toContain('data-hud-drag-handle="top-capsule"')

    const blockedMarkup = renderToStaticMarkup(
      <HudTopControlBar
        currentHero={seed.heroes['22']}
        gameState={makeGameState({ connectionMode: 'live-in-game', candidateAugmentIds: ['1048'] })}
        items={seed.items}
        advice={null}
        isChampSelect={false}
        isSimulator={false}
        canShowShoppingDrawer={false}
        showShoppingDrawer={false}
        onToggleShoppingDrawer={vi.fn()}
        hoveredBar={false}
        topBarCenterX={800}
        topBarTopPx={8}
        hudUiScale={1}
        maxPanelHeight={500}
        opacityMode="solid"
        ocrBusy={false}
        onManualOcr={vi.fn()}
        actionError={null}
        dragHandleProps={noopHandle}
        enterInteractive={vi.fn()}
        leaveInteractive={vi.fn()}
      />
    )
    expect(blockedMarkup).not.toContain('data-hud-drag-handle="top-capsule"')
  })

  it('renders bench hover swap impact (换入增益 / 换出损失)', () => {
    props = {
      ...makeProps(),
      benchList: [
        {
          ...makeSuggestions()[0],
          heroId: '12',
          benchIndex: 0,
          swapImpact: { gains: ['补足团队前排', '胜率 +3.2pp'], losses: [] }
        },
        {
          ...makeSuggestions()[1],
          heroId: '99',
          benchIndex: 1,
          swapImpact: { gains: [], losses: ['失去队内唯一前排', '胜率 -2.5pp'] }
        }
      ]
    }
    let tree = renderLayer()
    const badges = treeElements(tree).filter((node) => node.props['data-hud-bench-badge'] === '1')
    badges[0].props.onMouseEnter?.()
    tree = renderLayer()
    const impact0 = findTreeElement(
      tree,
      (node) => node.props['data-hud-bench-swap-impact'] === '1'
    )
    expect(treeText(impact0)).toContain('换入增益：补足团队前排 · 胜率 +3.2pp')
    expect(treeText(impact0)).toContain('换出损失：无明显阵容损失')

    badges[0].props.onMouseLeave?.()
    badges[1].props.onMouseEnter?.()
    tree = renderLayer()
    const impact1 = findTreeElement(
      tree,
      (node) => node.props['data-hud-bench-swap-impact'] === '1'
    )
    expect(treeText(impact1)).toContain('换出损失：失去队内唯一前排 · 胜率 -2.5pp')
  })
})

function renderLayerMarkup(brief: NonNullable<TacticalAdvice['champSelectBrief']>): string {
  return renderToStaticMarkup(
    <HudChampSelectBriefCard
      brief={brief}
      hero={seed.heroes['22']}
      benchList={[]}
      heroes={seed.heroes}
      clientEffective={{ x: 0, y: 0, width: 1280, height: 720 }}
      hudUiScale={1}
    />
  )
}
