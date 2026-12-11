import type { LcuAuthoritativeMatchSnapshot } from '../../src/main/data/matchHistoryStore'
import type { LocalMatchHistoryRecord } from '../../src/shared/types'

export const historyCreation = 1_796_200_000_000
export const localIdentity = { puuid: 'PRIVATE-PUUID', summonerId: '123456', accountId: '987654' }
export const lcuCredentials = { port: '12345', token: 'PRIVATE-TOKEN' }

export function lcuHistoryDetail() {
  return {
    gameId: 123, queueId: 2400, gameMode: 'KIWI', mapId: 12, gameCreation: historyCreation,
    gameDuration: 1200, gameVersion: '16.23.840.6595',
    participantIdentities: Array.from({ length: 10 }, (_, i) => ({ participantId: i + 1, player: {
      puuid: i === 2 ? localIdentity.puuid : `PRIVATE-OTHER-${i}`, summonerId: i === 2 ? 123456 : i + 1000,
      accountId: i === 2 ? 987654 : i + 2000, summonerName: 'PRIVATE-NAME', riotId: 'PRIVATE-RIOT'
    } })),
    participants: Array.from({ length: 10 }, (_, i) => ({ participantId: i + 1, championId: i === 2 ? 22 : i + 30,
      teamId: i < 5 ? 100 : 200, stats: { playerAugment1: 1329, playerAugment2: 1048, playerAugment3: 1329,
        playerAugment4: 0, playerAugment5: 2157, playerAugment6: 0,
        item0: 3031, item1: 3006, item2: 0, item3: 3072, item4: 3031, item5: 0, item6: 220013,
        kills: 12, deaths: 4, assists: 18, champLevel: 18, win: i < 5 } }))
  }
}

export function lcuHistorySummary() {
  const detail = lcuHistoryDetail()
  return { gameId: detail.gameId, queueId: 2400, participants: [detail.participants[2]] }
}

export function historyRecord(overrides: Partial<LocalMatchHistoryRecord> = {}): LocalMatchHistoryRecord {
  return { id: 'old-match', endedAt: new Date(historyCreation + 1_200_000).toISOString(), heroId: '22',
    finalLevel: 17, durationSec: 1198, pickedAugmentIds: ['1134'], finalItemIds: ['1055'],
    result: 'unknown', routeTitle: '局内保留路线', buildStyle: 'AD_CRIT', goldenComboNames: ['旧错误连招'], ...overrides }
}

export function authoritativeSnapshot(overrides: Partial<LcuAuthoritativeMatchSnapshot> = {}): LcuAuthoritativeMatchSnapshot {
  return { gameId: '123', heroId: '22', gameCreationMs: historyCreation, durationSec: 1200, pickedAugmentIds: ['1329'],
    finalItemIds: ['3031', '3006'], finalLevel: 18, kills: 12, deaths: 4, assists: 18,
    result: 'win', patch: '16.23', ...overrides }
}
