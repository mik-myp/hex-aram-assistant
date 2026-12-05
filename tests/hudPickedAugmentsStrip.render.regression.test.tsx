import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { HudAugmentConfirmationBar } from '../src/renderer/src/features/hud/components/HudPickedAugmentsStrip'
import type { AugmentMeta, GameLiveState } from '../src/shared/types'

describe('picked augment confirmation strip', () => {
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
    expect((markup.match(/<img /g) ?? [])).toHaveLength(4)
    for (const [index] of candidateIds.entries()) expect(markup).toContain(`四选一海克斯${index + 1}`)
  })
})
