import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { computeGameAugmentCardBoxesForCount } from '../src/shared/layoutGeometry'
import { HudSpatialBadgesLayer } from '../src/renderer/src/features/hud/components/HudSpatialBadgesLayer'
import type { GameLiveState } from '../src/shared/types'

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
})
