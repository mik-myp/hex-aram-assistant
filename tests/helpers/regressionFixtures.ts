import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import type { GameLiveState, GameModeSupport, SeedBundle } from '../../src/shared/types'

export function verifiedMayhemMode(): GameModeSupport {
  return {
    status: 'supported',
    queueId: 2400,
    gameId: '123',
    ruleset: 'unverified',
    reason: 'Test fixture: verified Mayhem queue, unverified rotating rules'
  }
}

export function readSeedBundle(): SeedBundle {
  return JSON.parse(
    readFileSync(resolve(__dirname, '../../resources/seed-data/seed-bundle.json'), 'utf8')
  ) as SeedBundle
}

export function makeGameState(overrides: Partial<GameLiveState> = {}): GameLiveState {
  return {
    connectionMode: 'disconnected',
    myHeroId: null,
    allyHeroIds: [],
    benchHeroIds: [],
    enemyHeroIds: [],
    enemyPlayers: [],
    currentLevel: 3,
    currentGold: 1400,
    isDead: false,
    isAugmentMilestone: false,
    currentItemIds: [],
    pickedAugmentIds: [],
    candidateAugmentIds: [],
    cardSlots: [],
    lastUpdatedAt: 0,
    ...(overrides.connectionMode === 'live-in-game' ||
    overrides.connectionMode === 'lcu-champ-select'
      ? {
          modeSupport: verifiedMayhemMode()
        }
      : {}),
    ...overrides
  }
}
