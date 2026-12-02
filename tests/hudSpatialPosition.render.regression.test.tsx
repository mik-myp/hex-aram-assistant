import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { computeGameAugmentCardBoxesForCount } from '../src/shared/layoutGeometry'
import { HudSpatialBadgesLayer } from '../src/renderer/src/features/hud/components/HudSpatialBadgesLayer'
import { HudFountainBuyNowRow } from '../src/renderer/src/features/hud/components/HudFountainBuyNowRow'
import type { GameLiveState } from '../src/shared/types'
import type { FountainShoppingPlan, HeroMeta, ItemMeta, TacticalAdvice } from '../src/shared/types'

describe('HUD spatial badge positioning', () => {
  it('renders unrecognized-card rescan buttons with pixel units at the card anchor', () => {
    const cardBoxes = computeGameAugmentCardBoxesForCount(1920, 1080, 3)
    const gameState: GameLiveState = {
      connectionMode: 'live-in-game', myHeroId: '22', allyHeroIds: [], benchHeroIds: [],
      enemyHeroIds: [], enemyPlayers: [], currentLevel: 7, currentGold: 1000, isDead: false,
      isAugmentMilestone: true, currentItemIds: [], pickedAugmentIds: [], candidateAugmentIds: ['1205'],
      cardSlots: [], unrecognizedCardSlots: [1], offerTotalSlots: 3, lastUpdatedAt: 0
    }
    const markup = renderToStaticMarkup(React.createElement(HudSpatialBadgesLayer, {
      isChampSelect: false, enableBenchBadges: false, hasThreePick: true, enableThreePickBadges: true,
      benchList: [], heroes: {}, augments: {}, gameState, advice: null,
      viewportW: 1920, viewportH: 1080, offsetX: 0, offsetY: 0, userHudScale: 1, hudUiScale: 1,
      badgeAtBottom: false, opacityMode: 'glass', densityMode: 'compact',
      clientEffective: { x: 0, y: 0, width: 1920, height: 1080 }, cardBoxes,
      onRescan: () => {}, enterInteractive: () => {}, leaveInteractive: () => {}
    }))
    const button = markup.match(/<button[^>]*aria-label="第 2 张海克斯未识别，点击重扫"[^>]*>/)?.[0]
    const style = button?.match(/style="([^"]+)"/)?.[1]
    const top = style?.match(/top:\s*([^;]+)/)?.[1]
    expect(top).toMatch(/px$/)
    expect(Number.parseFloat(top ?? '')).toBe(cardBoxes[1].badgeTopModeBottomY)
    expect(Number.parseFloat(top ?? '')).toBeGreaterThan(0)
    expect(Number.parseFloat(top ?? '')).toBeLessThan(1080)
  })

  it('renders the champ-select brief as soon as a hero is known, even with no bench cards', () => {
    const hero: HeroMeta = { id: '22', alias: 'Ashe', name: '艾希', title: '寒冰射手', roles: ['marksman'],
      damageType: 'AD', avatarUrl: '', games: 1, wins: 1, winRate: 0.5, smoothedWinRate: 0.5,
      pickRate: 0, rank: 1, tier: 'T4', pinyinFull: '', pinyinInitials: '' }
    const gameState: GameLiveState = { connectionMode: 'lcu-champ-select', myHeroId: '22', allyHeroIds: [],
      benchHeroIds: [], enemyHeroIds: [], enemyPlayers: [], currentLevel: 3, currentGold: 0, isDead: false,
      isAugmentMilestone: false, currentItemIds: [], pickedAugmentIds: [], candidateAugmentIds: [], cardSlots: [], lastUpdatedAt: 0 }
    const markup = renderToStaticMarkup(React.createElement(HudSpatialBadgesLayer, {
      isChampSelect: true, enableBenchBadges: true, hasThreePick: false, enableThreePickBadges: true,
      benchList: [], heroes: { '22': hero }, augments: {}, gameState, advice: null,
      viewportW: 1920, viewportH: 1080, offsetX: 0, offsetY: 0, userHudScale: 1, hudUiScale: 1,
      badgeAtBottom: false, opacityMode: 'glass', densityMode: 'compact',
      clientEffective: { x: 0, y: 0, width: 1920, height: 1080 },
      cardBoxes: computeGameAugmentCardBoxesForCount(1920, 1080, 3),
      onRescan: () => {}, enterInteractive: () => {}, leaveInteractive: () => {}
    }))
    expect(markup).toContain('data-hud-role="champ-select-brief"')
    expect(markup).toContain('艾希')
  })

  it('renders both identical Deathcap components without duplicate React keys', () => {
    const fountainShopping: FountainShoppingPlan = {
      targetItemId: '3089', targetFullGold: 3500, targetEffectiveCost: 3500,
      targetGoldRemaining: 1000, canCompleteNow: false, freeSlots: 6,
      recommendedComponents: [0, 1].map(() => ({ itemId: '1058', name: '无用大棒', cost: 1200,
        combinesOwned: false, reason: '为【灭世者的死亡之帽】先买合成件' }))
    }
    const item = (id: string, name: string): ItemMeta => ({ id, name,
      iconUrl: `https://example.test/${id}.png`, category: 'other', types: [],
      totalGold: id === '3089' ? 3500 : 1200, brief: '', fullDesc: '' })
    const advice = { shopping: { status: 'planning', reason: '存活时预览' }, fountainShopping } as TacticalAdvice
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const markup = renderToStaticMarkup(React.createElement(HudFountainBuyNowRow, {
        advice, items: { '3089': item('3089', '灭世者的死亡之帽'), '1058': item('1058', '无用大棒') },
        onCopyShopItemName: () => {}
      }))
      expect(markup).toContain('回城可买')
      expect((markup.match(/无用大棒/g) ?? []).length).toBeGreaterThanOrEqual(2)
      expect((markup.match(/<button/g) ?? [])).toHaveLength(2)
      expect(error).not.toHaveBeenCalled()
    } finally {
      error.mockRestore()
    }
  })

})
