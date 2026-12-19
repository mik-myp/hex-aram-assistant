import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { HudAugmentConfirmationBar, HudPickedAugmentsStrip } from '../src/renderer/src/features/hud/components/HudPickedAugmentsStrip'
import type { AugmentMeta, GameLiveState } from '../src/shared/types'
import { makeGameState } from './helpers/regressionFixtures'

describe('picked augment confirmation strip', () => {
  it.each([1, 3, 6])('keeps %s compact picked augments in one fixed-height horizontal row', count => {
    const pickedAugmentIds = Array.from({ length: count }, (_, index) => `picked-${index}`)
    const augments: Record<string, AugmentMeta> = Object.fromEntries(pickedAugmentIds.map(id => [id,
      { id, name: id, rarity: 'gold', desc: '', iconUrl: '', tags: [], pinyinFull: '', pinyinInitials: '' }]))
    const strip = HudPickedAugmentsStrip({ gameState: makeGameState({ pickedAugmentIds }), augments }) as React.ReactElement<{ className: string }>
    expect(strip.props.className.split(' ')).toEqual(expect.arrayContaining(['flex-nowrap', 'shrink-0', 'h-[18px]']))
    expect(strip.props.className.split(' ')).not.toContain('flex-wrap')
    const markup = renderToStaticMarkup(strip)
    expect((markup.match(/aria-label="移除误识海克斯：/g) ?? [])).toHaveLength(count)
  })

  it('renders every candidate in a four-choice confirmation offer', () => {
    const candidateIds = ['four-1', 'four-2', 'four-3', 'four-4']
    const state: GameLiveState = { connectionMode: 'live-in-game', myHeroId: '22', allyHeroIds: [], benchHeroIds: [],
      enemyHeroIds: [], enemyPlayers: [], currentLevel: 7, currentGold: 1000, isDead: false,
      isAugmentMilestone: false, currentItemIds: [], pickedAugmentIds: [], candidateAugmentIds: [], cardSlots: [],
      pendingAugmentConfirmation: { offerId: 'four-card-offer', milestone: 3, candidateIds, createdAt: 1, expiresAt: 2 },
      lastUpdatedAt: 0 }
    const augments: Record<string, AugmentMeta> = Object.fromEntries(candidateIds.map((id, index) => [id,
      { id, name: `四选一海克斯${index + 1}`, rarity: 'gold', desc: '', iconUrl: '', tags: [], pinyinFull: '', pinyinInitials: '' }]))
    const markup = renderToStaticMarkup(<HudAugmentConfirmationBar gameState={state} augments={augments}
      enterInteractive={() => {}} leaveInteractive={() => {}} />)
    expect((markup.match(/<img /g) ?? [])).toHaveLength(0)
    expect((markup.match(/aria-hidden="true"/g) ?? [])).toHaveLength(4)
    for (const [index] of candidateIds.entries()) expect(markup).toContain(`四选一海克斯${index + 1}`)
  })

  it('keeps expanded icons fixed-size and uses an initial for missing URLs', () => {
    const state: GameLiveState = { connectionMode: 'live-in-game', myHeroId: '22', allyHeroIds: [], benchHeroIds: [],
      enemyHeroIds: [], enemyPlayers: [], currentLevel: 7, currentGold: 1000, isDead: false,
      isAugmentMilestone: false, currentItemIds: [], pickedAugmentIds: ['picked', 'missing'], candidateAugmentIds: [], cardSlots: [], lastUpdatedAt: 0 }
    const augments: Record<string, AugmentMeta> = {
      picked: { id: 'picked', name: '奏响乐', rarity: 'gold', desc: '', iconUrl: 'https://example.invalid/icon.png', tags: [], pinyinFull: '', pinyinInitials: '' },
      missing: { id: 'missing', name: '无图海克斯', rarity: 'silver', desc: '', iconUrl: '', tags: [], pinyinFull: '', pinyinInitials: '' }
    }
    const markup = renderToStaticMarkup(<HudPickedAugmentsStrip gameState={state} augments={augments} showNames />)
    expect(markup).toContain('h-4 w-4 shrink-0 rounded-full object-cover')
    expect(markup).toContain('奏响乐')
    expect(markup).toContain('<img')
    expect(markup).not.toContain('src=""')
  })
})
