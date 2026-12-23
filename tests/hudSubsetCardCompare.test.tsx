import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import { HudSubsetCardCompare } from '../src/renderer/src/features/hud/components/HudSubsetCardCompare'
import type { SubsetCardCandidate } from '../src/shared/types'
import { readSeedBundle } from './helpers/regressionFixtures'

const seed = readSeedBundle()

function makeCandidate(heroId: string, recommended = false): SubsetCardCandidate {
  const hero = seed.heroes[heroId]
  return {
    heroId,
    heroName: hero.name,
    tier: hero.tier,
    winRate: hero.smoothedWinRate,
    isFavorite: false,
    isMayhemBonusHero: recommended,
    score: hero.smoothedWinRate,
    shortTag: recommended ? '👑 海斗战神' : `${hero.tier} 强势`,
    primaryStyleLabel: 'AP 技能输出',
    recommendedSpells: '闪现 + 雪球',
    modeModifierNotice: '输出 +5% · 承伤 -5%',
    topAugments: [
      {
        augmentId: '1',
        name: '珠光护手',
        rarity: 'prismatic',
        iconUrl: '',
        deltaWinRate: 0.062,
        games: 1000
      }
    ],
    recommended
  }
}

describe('HudSubsetCardCompare renderer', () => {
  it('renders 2-pick and 3-pick cards transparently with interactive collapse button only', () => {
    const candidates3 = [
      makeCandidate('10', true),
      makeCandidate('54', false),
      makeCandidate('222', false)
    ]
    const html3 = renderToStaticMarkup(
      React.createElement(HudSubsetCardCompare, {
        candidates: candidates3,
        heroes: seed.heroes,
        clientEffective: { x: 0, y: 0, width: 1280, height: 720 },
        hudUiScale: 0.8,
        onToggleCollapsed: vi.fn()
      })
    )
    expect(html3).toContain('data-hud-role="subset-card-compare"')
    expect(html3).toContain('开局选卡对比 · 3 选 1')
    expect(html3).toContain('pointer-events-none')
    expect(html3).toContain('data-hud-interactive="1"')
    expect(html3).toContain('推荐')
    expect(html3).toContain('珠光护手')

    const html2 = renderToStaticMarkup(
      React.createElement(HudSubsetCardCompare, {
        candidates: candidates3.slice(0, 2),
        heroes: seed.heroes,
        clientEffective: { x: 0, y: 0, width: 1024, height: 576 },
        hudUiScale: 0.66,
        onToggleCollapsed: vi.fn()
      })
    )
    expect(html2).toContain('开局选卡对比 · 2 选 1')
  })

  it('collapses cleanly while keeping header visible', () => {
    const html = renderToStaticMarkup(
      React.createElement(HudSubsetCardCompare, {
        candidates: [makeCandidate('10', true), makeCandidate('54', false)],
        heroes: seed.heroes,
        clientEffective: { x: 0, y: 0, width: 1280, height: 720 },
        hudUiScale: 1,
        collapsed: true,
        onToggleCollapsed: vi.fn()
      })
    )
    expect(html).toContain('开局选卡对比 · 2 选 1')
    expect(html).not.toContain('核心追梦海克斯')
  })
})
