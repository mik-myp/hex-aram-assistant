import type { CnStatsOverlay } from '../../src/shared/cnStatsTypes'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

export const seedPatch = (
  JSON.parse(
    readFileSync(resolve(__dirname, '../../resources/seed-data/seed-bundle.json'), 'utf8')
  ) as { meta: { patch: string } }
).meta.patch

export function rawCnMatch() {
  return {
    gameId: 987654321123,
    queueId: 2400,
    gameMode: 'KIWI',
    mapId: 12,
    gameVersion: `${seedPatch}.840.6595`,
    gameDuration: 1300,
    gameCreation: 1_796_200_000_000,
    participantIdentities: [
      { puuid: 'PRIVATE-PUUID', summonerName: 'PRIVATE-NAME', accountId: 'PRIVATE-ACCOUNT' }
    ],
    participants: Array.from({ length: 10 }, (_, i) => ({
      championId: i === 0 ? 22 : i + 30,
      teamId: i < 5 ? 100 : 200,
      spell1Id: 4,
      spell2Id: 32,
      puuid: 'PRIVATE-PUUID',
      summonerName: 'PRIVATE-NAME',
      riotId: 'PRIVATE-RIOT',
      accountId: 'PRIVATE-ACCOUNT',
      stats: {
        win: i < 5,
        item0: 3031,
        item1: 3006,
        item2: 3085,
        item3: 3072,
        item4: 0,
        item5: 0,
        item6: 220013,
        playerAugment1: 1048,
        playerAugment2: 1205,
        playerAugment3: 3134,
        playerAugment4: 2157,
        playerAugment5: 0,
        playerAugment6: 0
      }
    }))
  }
}

export function cnOverlay(patch = seedPatch): CnStatsOverlay {
  return {
    schemaVersion: 1,
    patch,
    generatedAt: '2026-12-02T00:00:00.000Z',
    matchesCount: 1000,
    playerSamples: 10_000,
    heroes: {},
    heroAugments: {},
    heroAugmentStages: {},
    heroAugmentCombos: {},
    heroBoots: {},
    heroItems: {},
    heroSpells: {},
    coreBuilds: {}
  }
}
