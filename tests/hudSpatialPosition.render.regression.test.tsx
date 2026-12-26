import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { computeGameAugmentCardBoxesForCount } from '../src/shared/layoutGeometry'
import { HudSpatialBadgesLayer } from '../src/renderer/src/features/hud/components/HudSpatialBadgesLayer'
import { HudFountainItemStrip } from '../src/renderer/src/features/hud/components/HudFountainItemStrip'
import { HudTopControlBar } from '../src/renderer/src/features/hud/components/HudTopControlBar'
import { HudFountainRoadmap } from '../src/renderer/src/features/hud/components/HudFountainRoadmap'
import { HudChampSelectBriefCard } from '../src/renderer/src/features/hud/components/HudChampSelectBriefCard'
import { shopItemSearchLabel } from '../src/shared/shopSearch'
import type { AugmentMeta, GameLiveState } from '../src/shared/types'
import type {
  BenchSuggestion,
  ChampSelectBrief,
  FountainShoppingPlan,
  HeroMeta,
  ItemMeta,
  TacticalAdvice
} from '../src/shared/types'
import { readSeedBundle, makeGameState } from './helpers/regressionFixtures'

describe('HUD spatial badge positioning', () => {
  it('renders only enabled and mapped champion-select bench tags at measured viewport geometry', () => {
    const heroes = readSeedBundle().heroes
    const benchIds = ['99', '14']
    const hero = heroes[benchIds[0]]
    const currentHero = heroes['22']
    const benchList: BenchSuggestion[] = benchIds.map((heroId, benchIndex) => {
      const benchHero = heroes[heroId]
      return {
        heroId,
        benchIndex,
        tier: benchHero.tier,
        winRate: benchHero.smoothedWinRate,
        deltaVsCurrent: benchHero.smoothedWinRate - currentHero.smoothedWinRate,
        isFavorite: false,
        isMayhemBonusHero: false,
        score: benchHero.smoothedWinRate,
        shortTag: benchHero.tier,
        reason: '统计参考'
      }
    })
    expect(benchList.map((suggestion) => [suggestion.heroId, suggestion.benchIndex])).toEqual([
      ['99', 0],
      ['14', 1]
    ])
    const props = {
      isChampSelect: true,
      enableBenchBadges: true,
      hasThreePick: false,
      enableThreePickBadges: true,
      benchList,
      heroes,
      augments: {},
      gameState: makeGameState({ connectionMode: 'lcu-champ-select', benchHeroIds: benchIds }),
      advice: null,
      viewportW: 1280,
      viewportH: 720,
      offsetX: 0,
      offsetY: 0,
      userHudScale: 1,
      hudUiScale: 1,
      badgeAtBottom: false,
      opacityMode: 'glass' as const,
      densityMode: 'compact' as const,
      clientEffective: { x: 0, y: 0, width: 1280, height: 720 },
      cardBoxes: computeGameAugmentCardBoxesForCount(1280, 720, 3),
      onRescan: () => {},
      enterInteractive: () => {},
      leaveInteractive: () => {}
    }
    const rendered = renderToStaticMarkup(<HudSpatialBadgesLayer {...props} />)
    expect(rendered.match(/data-hud-bench-badge="1"/g) ?? []).toHaveLength(2)
    expect(rendered).toContain('left:376px;top:64px')
    expect(
      renderToStaticMarkup(<HudSpatialBadgesLayer {...props} enableBenchBadges={false} />)
    ).not.toContain('data-hud-bench-badge')
    expect(renderToStaticMarkup(<HudSpatialBadgesLayer {...props} heroes={{}} />)).not.toContain(
      'data-hud-bench-badge'
    )
  })

  it('renders unrecognized-card rescan buttons with pixel units at the card anchor', () => {
    const cardBoxes = computeGameAugmentCardBoxesForCount(1920, 1080, 3)
    const gameState: GameLiveState = {
      connectionMode: 'live-in-game',
      myHeroId: '22',
      allyHeroIds: [],
      benchHeroIds: [],
      enemyHeroIds: [],
      enemyPlayers: [],
      currentLevel: 7,
      currentGold: 1000,
      isDead: false,
      isAugmentMilestone: true,
      currentItemIds: [],
      pickedAugmentIds: [],
      candidateAugmentIds: ['1205'],
      cardSlots: [],
      unrecognizedCardSlots: [1],
      offerTotalSlots: 3,
      lastUpdatedAt: 0
    }
    const markup = renderToStaticMarkup(
      React.createElement(HudSpatialBadgesLayer, {
        isChampSelect: false,
        enableBenchBadges: false,
        hasThreePick: true,
        enableThreePickBadges: true,
        benchList: [],
        heroes: {},
        augments: {},
        gameState,
        advice: null,
        viewportW: 1920,
        viewportH: 1080,
        offsetX: 0,
        offsetY: 0,
        userHudScale: 1,
        hudUiScale: 1,
        badgeAtBottom: false,
        opacityMode: 'glass',
        densityMode: 'compact',
        clientEffective: { x: 0, y: 0, width: 1920, height: 1080 },
        cardBoxes,
        onRescan: () => {},
        enterInteractive: () => {},
        leaveInteractive: () => {}
      })
    )
    const button = markup.match(/<button[^>]*aria-label="第 2 张海克斯未识别，点击重扫"[^>]*>/)?.[0]
    const style = button?.match(/style="([^"]+)"/)?.[1]
    const top = style?.match(/top:\s*([^;]+)/)?.[1]
    expect(top).toMatch(/px$/)
    expect(Number.parseFloat(top ?? '')).toBe(cardBoxes[1].badgeTopModeBottomY)
    expect(Number.parseFloat(top ?? '')).toBeGreaterThan(0)
    expect(Number.parseFloat(top ?? '')).toBeLessThan(1080)
  })

  it('anchors compact four-card badges to measured centers and keeps scaled badges separated', () => {
    const viewportW = 1920,
      viewportH = 1080,
      offsetX = 2,
      userHudScale = 1.3
    for (const spacing of [0.305, 0.275]) {
      const cardSlots = ([0, 1, 2, 3] as const).map((slotIndex) => ({
        slotIndex,
        totalSlots: 4 as const,
        augmentId: String(slotIndex + 1),
        xRatio: (viewportW / 2 + (slotIndex - 1.5) * spacing * viewportH) / viewportW,
        yRatio: 0.4
      }))
      const gameState: GameLiveState = {
        connectionMode: 'live-in-game',
        myHeroId: '22',
        allyHeroIds: [],
        benchHeroIds: [],
        enemyHeroIds: [],
        enemyPlayers: [],
        currentLevel: 7,
        currentGold: 1000,
        isDead: false,
        isAugmentMilestone: true,
        currentItemIds: [],
        pickedAugmentIds: [],
        candidateAugmentIds: cardSlots.map((s) => s.augmentId),
        cardSlots,
        offerTotalSlots: 4,
        lastUpdatedAt: 0
      }
      const augments: Record<string, AugmentMeta> = Object.fromEntries(
        cardSlots.map(({ augmentId }) => [
          augmentId,
          {
            id: augmentId,
            name: `海克斯${augmentId}`,
            rarity: 'gold',
            desc: '',
            iconUrl: '',
            tags: [],
            pinyinFull: '',
            pinyinInitials: ''
          }
        ])
      )
      const advice: TacticalAdvice = {
        route: {
          id: 'crit',
          style: 'AD_CRIT',
          tempo: 'attacks',
          title: '暴击路线',
          source: 'hero-default',
          evidence: [],
          warning: null,
          itemIds: [],
          bootId: '',
          playstyleTip: ''
        },
        shopping: { status: 'blocked', reason: '选卡中' },
        headline: '',
        threatRadar: {
          enemyApRatio: 0.5,
          enemyAdRatio: 0.5,
          enemyTankCount: 0,
          enemyHealThreat: 0,
          enemyDiveThreat: 0,
          fedBossHeroId: null,
          fedBossKills: 0,
          allyDamageWarning: null
        },
        recommendedShoe: null,
        immediateNextItem: null,
        dynamicBuildPlan: [],
        situationalCandidates: cardSlots.map(({ augmentId }) => ({
          augmentId,
          isRecommendedPick: false,
          verdict: 'A',
          verdictLabel: '可选',
          hasConflict: false,
          statistics: null,
          ruleAdjustment: 0,
          rankingScore: 50,
          primaryTag: '机制参考',
          situationReasons: []
        })),
        counterItemIds: [],
        nextAugmentFocus: '',
        playstyleTips: []
      }
      const cardBoxes = computeGameAugmentCardBoxesForCount(viewportW, viewportH, 4, offsetX)
      const markup = renderToStaticMarkup(
        <HudSpatialBadgesLayer
          isChampSelect={false}
          enableBenchBadges={false}
          hasThreePick={true}
          enableThreePickBadges={true}
          benchList={[]}
          heroes={{}}
          augments={augments}
          gameState={gameState}
          advice={advice}
          viewportW={viewportW}
          viewportH={viewportH}
          offsetX={offsetX}
          offsetY={0}
          userHudScale={userHudScale}
          hudUiScale={1.3}
          badgeAtBottom={false}
          opacityMode="glass"
          densityMode="compact"
          clientEffective={{ x: 0, y: 0, width: viewportW, height: viewportH }}
          cardBoxes={cardBoxes}
          onRescan={() => {}}
          enterInteractive={() => {}}
          leaveInteractive={() => {}}
        />
      )
      const badges = [...markup.matchAll(/<div[^>]*data-hud-card-slot="(\d)"[^>]*style="([^"]+)"/g)]
      expect(badges).toHaveLength(4)
      const edges = badges.map(([, index, style]) => {
        const left = Number(style.match(/left:([\d.]+)px/)?.[1])
        const width = Number(style.match(/width:([\d.]+)px/)?.[1])
        const scale = Number(style.match(/scale\(([\d.]+)\)/)?.[1])
        expect(left).toBe(
          Math.round(cardSlots[Number(index)].xRatio * viewportW + (offsetX / 100) * viewportW)
        )
        expect(width).toBeGreaterThan(0)
        expect(scale).toBe(cardBoxes[Number(index)].uiScale * userHudScale)
        return { left: left - (width * scale) / 2, right: left + (width * scale) / 2 }
      })
      for (let i = 1; i < edges.length; i++)
        expect(edges[i - 1].right + 8).toBeLessThanOrEqual(edges[i].left)
    }
  })

  it('aligns synthetic simulator badges pixel-exact to viewport card boxes on non-16:9 displays', () => {
    const viewportW = 3440,
      viewportH = 1440
    const cardSlots = ([0, 1, 2] as const).map((slotIndex) => ({
      slotIndex,
      totalSlots: 3 as const,
      augmentId: String(slotIndex + 1),
      // Stale 16:9 default xRatio from mockSimulator (0.3078 / 0.5 / 0.6922)
      xRatio: slotIndex === 0 ? 0.3078 : slotIndex === 1 ? 0.5 : 0.6922,
      yRatio: 0.208
    }))
    const gameState: GameLiveState = {
      connectionMode: 'simulator',
      simulatorScene: 'level-7-pick',
      myHeroId: '22',
      allyHeroIds: [],
      benchHeroIds: [],
      enemyHeroIds: [],
      enemyPlayers: [],
      currentLevel: 7,
      currentGold: 1000,
      isDead: false,
      isAugmentMilestone: true,
      currentItemIds: [],
      pickedAugmentIds: [],
      candidateAugmentIds: cardSlots.map((s) => s.augmentId),
      cardSlots,
      lastUpdatedAt: 0
    }
    const augments: Record<string, AugmentMeta> = Object.fromEntries(
      cardSlots.map(({ augmentId }) => [
        augmentId,
        {
          id: augmentId,
          name: `海克斯${augmentId}`,
          rarity: 'gold',
          desc: '',
          iconUrl: '',
          tags: [],
          pinyinFull: '',
          pinyinInitials: ''
        }
      ])
    )
    const advice: TacticalAdvice = {
      route: {
        id: 'crit',
        style: 'AD_CRIT',
        tempo: 'attacks',
        title: '暴击路线',
        source: 'hero-default',
        evidence: [],
        warning: null,
        itemIds: [],
        bootId: '',
        playstyleTip: ''
      },
      shopping: { status: 'blocked', reason: '选卡中' },
      headline: '',
      threatRadar: {
        enemyApRatio: 0.5,
        enemyAdRatio: 0.5,
        enemyTankCount: 0,
        enemyHealThreat: 0,
        enemyDiveThreat: 0,
        fedBossHeroId: null,
        fedBossKills: 0,
        allyDamageWarning: null
      },
      recommendedShoe: null,
      immediateNextItem: null,
      dynamicBuildPlan: [],
      situationalCandidates: cardSlots.map(({ augmentId }) => ({
        augmentId,
        isRecommendedPick: false,
        verdict: 'A',
        verdictLabel: '可选',
        hasConflict: false,
        statistics: null,
        ruleAdjustment: 0,
        rankingScore: 50,
        primaryTag: '机制参考',
        situationReasons: []
      })),
      counterItemIds: [],
      nextAugmentFocus: '',
      playstyleTips: []
    }
    const cardBoxes = computeGameAugmentCardBoxesForCount(viewportW, viewportH, 3)
    const markup = renderToStaticMarkup(
      <HudSpatialBadgesLayer
        isChampSelect={false}
        enableBenchBadges={false}
        hasThreePick={true}
        enableThreePickBadges={true}
        benchList={[]}
        heroes={{}}
        augments={augments}
        gameState={gameState}
        advice={advice}
        viewportW={viewportW}
        viewportH={viewportH}
        offsetX={0}
        offsetY={0}
        userHudScale={1}
        hudUiScale={1}
        badgeAtBottom={false}
        opacityMode="solid"
        densityMode="detailed"
        clientEffective={{ x: 0, y: 0, width: viewportW, height: viewportH }}
        cardBoxes={cardBoxes}
        useMeasuredCardCenters={false}
        onRescan={() => {}}
        enterInteractive={() => {}}
        leaveInteractive={() => {}}
      />
    )
    const badges = [...markup.matchAll(/<div[^>]*data-hud-card-slot="(\d)"[^>]*style="([^"]+)"/g)]
    expect(badges).toHaveLength(3)
    for (const [, index, style] of badges) {
      const left = Number(style.match(/left:([\d.]+)px/)?.[1])
      expect(left).toBeCloseTo(cardBoxes[Number(index)].centerX, 1)
    }
  })

  it('renders the champ-select brief as soon as a hero is known, even with no bench cards', () => {
    const hero: HeroMeta = {
      id: '22',
      alias: 'Ashe',
      name: '艾希',
      title: '寒冰射手',
      roles: ['marksman'],
      damageType: 'AD',
      avatarUrl: '',
      games: 1,
      wins: 1,
      winRate: 0.5,
      smoothedWinRate: 0.5,
      pickRate: 0,
      rank: 1,
      tier: 'T4',
      pinyinFull: '',
      pinyinInitials: ''
    }
    const gameState: GameLiveState = {
      connectionMode: 'lcu-champ-select',
      myHeroId: '22',
      allyHeroIds: [],
      benchHeroIds: [],
      enemyHeroIds: [],
      enemyPlayers: [],
      currentLevel: 3,
      currentGold: 0,
      isDead: false,
      isAugmentMilestone: false,
      currentItemIds: [],
      pickedAugmentIds: [],
      candidateAugmentIds: [],
      cardSlots: [],
      lastUpdatedAt: 0
    }
    const markup = renderToStaticMarkup(
      React.createElement(HudSpatialBadgesLayer, {
        isChampSelect: true,
        enableBenchBadges: true,
        hasThreePick: false,
        enableThreePickBadges: true,
        benchList: [],
        heroes: { '22': hero },
        augments: {},
        gameState,
        advice: null,
        viewportW: 1920,
        viewportH: 1080,
        offsetX: 0,
        offsetY: 0,
        userHudScale: 1,
        hudUiScale: 1,
        badgeAtBottom: false,
        opacityMode: 'glass',
        densityMode: 'compact',
        clientEffective: { x: 0, y: 0, width: 1920, height: 1080 },
        cardBoxes: computeGameAugmentCardBoxesForCount(1920, 1080, 3),
        onRescan: () => {},
        enterInteractive: () => {},
        leaveInteractive: () => {}
      })
    )
    expect(markup).toContain('data-hud-role="champ-select-brief"')
    expect(markup).toContain('艾希')
    for (const [viewportW, viewportH] of [
      [1280, 720],
      [1600, 900],
      [1920, 1080],
      [200, 300]
    ]) {
      const scale = viewportW / 1920
      const bounds = { x: 0, y: 0, width: viewportW, height: viewportH }
      const sizedMarkup = renderToStaticMarkup(
        React.createElement(HudSpatialBadgesLayer, {
          isChampSelect: true,
          enableBenchBadges: true,
          hasThreePick: false,
          enableThreePickBadges: true,
          benchList: [],
          heroes: { '22': hero },
          augments: {},
          gameState,
          advice: null,
          viewportW,
          viewportH,
          offsetX: 0,
          offsetY: 0,
          userHudScale: 1,
          hudUiScale: scale,
          badgeAtBottom: false,
          opacityMode: 'glass',
          densityMode: 'compact',
          clientEffective: bounds,
          cardBoxes: computeGameAugmentCardBoxesForCount(viewportW, viewportH, 3),
          onRescan: () => {},
          enterInteractive: () => {},
          leaveInteractive: () => {}
        })
      )
      const card = sizedMarkup.match(/<div data-hud-role="champ-select-brief"[^>]*>/)?.[0] ?? ''
      const style = card.match(/style="([^"]+)"/)?.[1] ?? ''
      const left = Number(style.match(/left:([\d.]+)px/)?.[1])
      const width = Number(style.match(/width:([\d.]+)px/)?.[1])
      const cardScale = Number(style.match(/scale\(([\d.]+)\)/)?.[1])
      expect(cardScale).toBeGreaterThanOrEqual(0.88)
      expect(cardScale).toBeLessThanOrEqual(1.25)
      expect(left).toBeGreaterThanOrEqual(0)
      expect(left + width * cardScale).toBeLessThanOrEqual(viewportW)
    }
  })

  it('renders both identical component icons without duplicate React keys', () => {
    const fountainShopping: FountainShoppingPlan = {
      targetItemId: '3089',
      targetFullGold: 3500,
      targetEffectiveCost: 3500,
      targetGoldRemaining: 1000,
      canCompleteNow: false,
      freeSlots: 6,
      recommendedComponents: [0, 1].map(() => ({
        itemId: '1058',
        name: '无用大棒',
        cost: 1200,
        combinesOwned: false,
        reason: '为【灭世者的死亡之帽】先买合成件'
      }))
    }
    const item = (id: string, name: string): ItemMeta => ({
      id,
      name,
      iconUrl: `https://example.test/${id}.png`,
      category: 'other',
      types: [],
      totalGold: id === '3089' ? 3500 : 1200,
      brief: '',
      fullDesc: ''
    })
    const advice = {
      shopping: { status: 'planning', reason: '存活时预览' },
      route: {
        id: 'crit',
        style: 'AD_CRIT',
        tempo: 'attacks',
        title: '暴击路线',
        source: 'hero-default',
        evidence: [],
        warning: null,
        itemIds: [],
        bootId: '',
        playstyleTip: '持续输出'
      },
      headline: '暴击路线',
      threatRadar: {
        enemyApRatio: 0.5,
        enemyAdRatio: 0.5,
        enemyTankCount: 0,
        enemyHealThreat: 0,
        enemyDiveThreat: 0,
        fedBossHeroId: null,
        fedBossKills: 0,
        allyDamageWarning: null
      },
      recommendedShoe: null,
      immediateNextItem: {
        itemId: '3089',
        owned: false,
        affordableNow: false,
        goldRemaining: 1000,
        sourceTag: '常规核心',
        reason: '存活时预览'
      },
      dynamicBuildPlan: [
        {
          itemId: '3089',
          owned: false,
          affordableNow: false,
          goldRemaining: 1000,
          sourceTag: '常规核心',
          reason: '存活时预览'
        }
      ],
      situationalCandidates: [],
      counterItemIds: [],
      nextAugmentFocus: '',
      playstyleTips: [],
      fountainShopping
    } as TacticalAdvice
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const markup = renderToStaticMarkup(
        React.createElement(HudFountainItemStrip, {
          advice,
          items: { '3089': item('3089', '灭世者的死亡之帽'), '1058': item('1058', '无用大棒') }
        })
      )
      expect(markup).toContain('下件：灭世者的死亡之帽')
      expect(markup).not.toMatch(/差\d+金|金币够|无用大棒/)
      expect(markup.match(/<button/g) ?? []).toHaveLength(0)
      expect(markup).not.toContain('无用大棒 · wydb')
      expect(error).not.toHaveBeenCalled()
    } finally {
      error.mockRestore()
    }
  })

  const state = (): GameLiveState => ({
    connectionMode: 'live-in-game',
    myHeroId: '22',
    isDead: true,
    allyHeroIds: [],
    enemyHeroIds: [],
    enemyPlayers: [],
    benchHeroIds: [],
    currentItemIds: [],
    currentGold: 1400,
    currentLevel: 7,
    isAugmentMilestone: false,
    lastUpdatedAt: 1,
    candidateAugmentIds: [],
    cardSlots: [],
    pickedAugmentIds: ['1048'],
    augmentSelection: { phase: 'confirmed', milestone: 3, offerId: 'offer', candidateIds: [] }
  })
  function renderTop(overrides: Partial<React.ComponentProps<typeof HudTopControlBar>> = {}) {
    const step = {
      itemId: '3031',
      owned: false,
      affordableNow: false,
      goldRemaining: 2000,
      sourceTag: '常规核心' as const,
      reason: '路线合成件'
    }
    const advice: TacticalAdvice = {
      shopping: { status: 'ready', reason: '阵亡可买' },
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
      threatRadar: {
        enemyApRatio: 0.5,
        enemyAdRatio: 0.5,
        enemyTankCount: 0,
        enemyHealThreat: 0,
        enemyDiveThreat: 0,
        fedBossHeroId: null,
        fedBossKills: 0,
        allyDamageWarning: null
      },
      headline: '',
      recommendedShoe: null,
      immediateNextItem: step,
      dynamicBuildPlan: [step],
      situationalCandidates: [],
      counterItemIds: [],
      nextAugmentFocus: '',
      playstyleTips: [],
      fountainShopping: {
        targetItemId: '3031',
        targetFullGold: 3400,
        targetEffectiveCost: 3400,
        targetGoldRemaining: 2000,
        canCompleteNow: false,
        freeSlots: 6,
        recommendedComponents: [
          {
            itemId: '1038',
            name: '暴风之剑',
            cost: 1300,
            combinesOwned: false,
            reason: '路线合成件'
          }
        ]
      }
    }
    const item = (id: string, name: string): ItemMeta => ({
      id,
      name,
      iconUrl: '',
      category: 'other',
      types: [],
      totalGold: 0,
      brief: '',
      fullDesc: ''
    })
    return renderToStaticMarkup(
      <HudTopControlBar
        gameState={state()}
        items={{ '3031': item('3031', '无尽之刃'), '1038': item('1038', '暴风之剑') }}
        advice={advice}
        isChampSelect={false}
        isSimulator={false}
        canShowShoppingDrawer={true}
        showShoppingDrawer={false}
        onToggleShoppingDrawer={() => {}}
        hoveredBar={false}
        topBarCenterX={640}
        topBarTopPx={8}
        hudUiScale={1.3}
        maxPanelHeight={500}
        opacityMode="glass"
        ocrBusy={false}
        onManualOcr={() => {}}
        actionError={null}
        enterInteractive={() => {}}
        leaveInteractive={() => {}}
        {...overrides}
      />
    )
  }
  it('WIN-P1-1 shows no manual augment entry, typing field or confirmation strip even with pending picks', () => {
    for (const gameState of [
      state(),
      { ...state(), pickedAugmentIds: [] },
      {
        ...state(),
        pendingAugmentConfirmation: {
          offerId: 'offer',
          milestone: 3,
          candidateIds: ['1048'],
          createdAt: 1,
          expiresAt: 10
        }
      }
    ]) {
      const markup = renderTop({ gameState })
      expect(markup).not.toMatch(/录海克斯|录入已选海克斯|<input|确认已选|补录/)
      expect(markup).toContain('data-hud-role="top-capsule" data-hud-capture-mask="1"')
    }
  })
  it('hides camera recognition during both real and simulated champion selection', () => {
    for (const isSimulator of [false, true]) {
      expect(renderTop({ isChampSelect: true, isSimulator })).not.toContain(
        'aria-label="重新识别卡片"'
      )
      expect(renderTop({ isChampSelect: false, isSimulator })).toContain(
        'aria-label="重新识别卡片"'
      )
    }
  })
  it('WIN-P1-2 keeps pinyin search labels on noninteractive equipment cards without clipboard feedback', () => {
    expect(shopItemSearchLabel('暴风之剑')).toBe('暴风之剑 · bfzj')
    const markup = renderTop()
    expect(markup).not.toContain('暴风之剑 · bfzj')
    expect(markup).not.toContain('已复制')
    expect(markup).not.toContain('role="status"')
    const expanded = renderTop({ showShoppingDrawer: true })
    expect(expanded).toContain('data-hud-role="shopping-panel" data-hud-capture-mask="1"')
    expect(expanded).not.toContain('暴风之剑 · bfzj')
    expect(expanded).not.toContain('已复制')
  })
  it('WIN-P0-2 moves the capsule to right:12px and suppresses drawer and toast on any active offer', () => {
    const base = state()
    for (const offer of [
      { ...base, candidateAugmentIds: ['1048'] },
      {
        ...base,
        cardSlots: [{ augmentId: '1048', slotIndex: 0 as const, xRatio: 0.3, yRatio: 0.4 }]
      },
      { ...base, augmentSelection: { ...base.augmentSelection!, phase: 'offered' as const } }
    ]) {
      const markup = renderTop({ gameState: offer, showShoppingDrawer: true })
      expect(markup).toContain('right:12px;top:8px')
      expect(markup).not.toContain('data-hud-role="shopping-panel"')
      expect(markup).not.toContain('role="status"')
    }
  })

  it('shows only high priority anvil tags in the compact fountain panel', () => {
    for (const highlightInFountain of [true, false]) {
      const advice: TacticalAdvice = {
        shopping: { status: 'ready', reason: '阵亡可买' },
        route: {
          id: 'crit',
          style: 'AD_CRIT',
          tempo: 'attacks',
          title: '暴击路线',
          source: 'hero-default',
          evidence: [],
          warning: null,
          itemIds: [],
          bootId: '',
          playstyleTip: '持续输出'
        },
        threatRadar: {
          enemyApRatio: 0.5,
          enemyAdRatio: 0.5,
          enemyTankCount: 0,
          enemyHealThreat: 0,
          enemyDiveThreat: 0,
          fedBossHeroId: null,
          fedBossKills: 0,
          allyDamageWarning: null
        },
        headline: '',
        recommendedShoe: null,
        immediateNextItem: null,
        dynamicBuildPlan: [],
        situationalCandidates: [],
        counterItemIds: [],
        nextAugmentFocus: '',
        playstyleTips: [],
        anvilFocus: {
          primary: '攻击力 / 攻击速度',
          secondary: '护甲穿透 / 移动速度',
          reason: '机制规则参考',
          avoid: '暴击率已近满',
          highlightInFountain,
          highlightReason: '已拿属性铁砧海克斯'
        }
      }
      const markup = renderToStaticMarkup(
        <HudFountainRoadmap
          advice={advice}
          items={{}}
          opacityMode="glass"
          maxHeight={400}
          enterInteractive={() => {}}
          leaveInteractive={() => {}}
        />
      )
      expect(markup).not.toContain('<details')
      expect(markup).toContain('max-height:180px')
      expect(markup.match(/data-hud-role="stat-anvil-focus"/g) ?? []).toHaveLength(
        highlightInFountain ? 1 : 0
      )
      if (highlightInFountain) expect(markup).toContain('铁砧：攻击力 / 攻击速度')
    }
  })

  it('Phase 5 keeps team callouts in one truncated, noninteractive row and deduplicates personal swaps', () => {
    const hero: HeroMeta = {
      id: '22',
      alias: 'Ashe',
      name: '艾希',
      title: '寒冰射手',
      roles: ['marksman'],
      damageType: 'AD',
      avatarUrl: '',
      games: 1000,
      wins: 500,
      winRate: 0.5,
      smoothedWinRate: 0.5,
      pickRate: 0,
      rank: 1,
      tier: 'T4',
      pinyinFull: '',
      pinyinInitials: ''
    }
    const swapHero: HeroMeta = { ...hero, id: '32', name: '阿木木' }
    const bestSwap: BenchSuggestion = {
      heroId: '32',
      benchIndex: 0,
      tier: 'T4',
      winRate: 0.6,
      deltaVsCurrent: 0.1,
      isFavorite: false,
      isMayhemBonusHero: false,
      score: 0.6,
      shortTag: '',
      reason: '补前排'
    }
    const headline = '缺前排开团：替补席【阿木木 / 诺提勒斯】优先换'
    const brief: ChampSelectBrief = {
      heroId: '22',
      heroName: '艾希',
      heroTier: 'T4',
      primaryStyleLabel: '暴击',
      chaseAugments: { prismatic: [], gold: [], silver: [] },
      compSummary: { adCount: 3, apCount: 2, tankCount: 0 },
      teamCallout: { kind: 'frontline', headline, candidateHeroIds: ['32', '111'] }
    }
    for (const duplicate of [true, false]) {
      const markup = renderToStaticMarkup(
        <HudChampSelectBriefCard
          brief={{
            ...brief,
            teamCallout: {
              ...brief.teamCallout!,
              candidateHeroIds: duplicate ? ['32', '111'] : ['111']
            }
          }}
          hero={hero}
          benchList={[bestSwap]}
          heroes={{ '22': hero, '32': swapHero }}
          clientEffective={{ x: 0, y: 0, width: 1280, height: 720 }}
          hudUiScale={0.88}
        />
      )
      expect(markup).toContain('pointer-events-none')
      expect(markup).toContain('overflow-hidden')
      expect(markup).toContain(`data-hud-role="team-swap-callout" class="min-w-0 break-words`)
      expect(markup.match(/data-hud-role="team-swap-callout"/g) ?? []).toHaveLength(1)
      expect(markup.includes('最值得换【阿木木】')).toBe(!duplicate)
      expect(markup.match(/<button/g) ?? []).toHaveLength(1)
      expect(markup).toContain('aria-label="收起选人速览"')
      expect(markup).not.toContain('<input')
    }

    // Long explanations in champ select brief card must wrap instead of truncating with ellipsis
    const verboseBrief: ChampSelectBrief = {
      ...brief,
      primaryStyleLabel: '高爆发特效流（双穿混伤）',
      secondaryStyleLabel: '拉扯poke持续消耗流',
      chaseAugments: {
        prismatic: [
          {
            augmentId: '1',
            name: '最终形态（超长测试海克斯名）',
            rarity: 'prismatic',
            iconUrl: '',
            deltaWinRate: 0.052,
            games: 500
          },
          {
            augmentId: '2',
            name: '回归基本功与技能急速联动',
            rarity: 'prismatic',
            iconUrl: '',
            deltaWinRate: 0.041,
            games: 420
          }
        ],
        gold: [],
        silver: []
      },
      compSummary: {
        adCount: 4,
        apCount: 0,
        tankCount: 0,
        warning: '全队缺少魔法伤害与前排开团手段，建议优先从替补席补充 AP 法师或坦克前排'
      },
      teamCallout: {
        kind: 'frontline',
        headline: '缺前排开团与 AP 输出：建议队友优先将低胜率 AD 换成替补席【阿木木 / 诺提勒斯】',
        candidateHeroIds: ['111']
      }
    }
    const verboseMarkup = renderToStaticMarkup(
      <HudChampSelectBriefCard
        brief={verboseBrief}
        hero={hero}
        benchList={[
          {
            ...bestSwap,
            primaryStyleLabel: '纯肉开团控制坦克',
            reason: '高胜率前排开团且能补足阵容前排缺口与稳定团控'
          }
        ]}
        heroes={{ '22': hero, '32': swapHero }}
        clientEffective={{ x: 0, y: 0, width: 1600, height: 900 }}
        hudUiScale={1}
      />
    )
    expect(verboseMarkup).not.toContain('max-w-[100px] truncate')
    expect(verboseMarkup).not.toContain('truncate text-[#5CF2E5]')
    expect(verboseMarkup).not.toContain('truncate text-amber-200')
    expect(verboseMarkup).not.toContain('truncate font-semibold text-[#5CF2E5]')
    expect(verboseMarkup).not.toContain('min-w-0 truncate text-[11px]')
    expect(verboseMarkup).toContain('flex-wrap')
  })
})
