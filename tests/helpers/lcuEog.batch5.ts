import { localIdentity, historyCreation } from './lcuHistoryFixtures'

export function eogFixture() {
  return { gameId: 123, gameCreation: historyCreation, queueId: 2400, gameMode: 'KIWI', mapId: 12, gameLength: 1200,
    localPlayer: { championId: 22, teamId: 200, ...localIdentity, summonerName: 'PRIVATE-NAME', riotId: 'PRIVATE-RIOT',
      stats: { WIN: 1, LOSE: 0, CHAMPIONS_KILLED: 12, NUM_DEATHS: 4, ASSISTS: 18, LEVEL: 18,
        ITEM0: 3031, ITEM1: 3006, ITEM2: 0, ITEM3: 3072, ITEM4: 3031, ITEM5: 0, ITEM6: 220013,
        PLAYER_AUGMENT_1: 1329, PLAYER_AUGMENT_2: 1048, PLAYER_AUGMENT_3: 1329 } },
    teams: [100, 200].map(teamId => ({ teamId, isWinningTeam: teamId === 200,
      players: Array.from({ length: 5 }, (_, i) => ({ championId: teamId === 200 && i === 0 ? 22 : teamId + i,
        teamId, ...localIdentity, summonerName: 'PRIVATE-NAME' })) })) }
}
