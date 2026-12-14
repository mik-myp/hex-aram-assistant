import { afterEach, describe, expect, it, vi } from 'vitest'
import { extractLcuAuthoritativeMatch, extractLcuEogAuthoritativeMatch } from '../src/main/data/lcuAuthoritativeMatch'
import { historyCreation, lcuHistoryDetail, localIdentity } from './helpers/lcuHistoryFixtures'
import { eogFixture } from './helpers/lcuEog.batch5'
afterEach(() => vi.useRealTimers())
describe('Batch 5C authoritative summary identity and result', () => {
  it.each([1, 3])('cross-checks renumbered participantId=%s against champion and team before using it', participantId => {
    const detail = lcuHistoryDetail()
    detail.participantIdentities = []
    detail.participants[7].championId = 22
    const summary = { participants: [{ participantId, championId: 22, teamId: 200 }] }
    expect(extractLcuAuthoritativeMatch(detail, summary, null)).toMatchObject({ heroId: '22', result: 'loss',
      allyHeroIds: ['35', '36', '22', '38', '39'] })
    detail.participants[8].championId = 22
    expect(extractLcuAuthoritativeMatch(detail, summary, null)).toBeNull()
  })
  it('falls back to the matching summary boolean before the exact team Win/Fail result', () => {
    const detail = lcuHistoryDetail()
    Reflect.deleteProperty(detail.participants[2].stats, 'win')
    const summary = { participants: [{ participantId: 1, championId: 22, teamId: 100, stats: { win: false } }] }
    const raw = { ...detail, teams: [{ teamId: 100, win: 'Win' }, { teamId: 200, win: 'Fail' }] }
    expect(extractLcuAuthoritativeMatch(raw, summary, localIdentity)?.result).toBe('loss')
    expect(extractLcuAuthoritativeMatch(raw, null, localIdentity)?.result).toBe('win')
    raw.teams[0].win = 'Fail'
    expect(extractLcuAuthoritativeMatch(raw, null, localIdentity)?.result).toBe('loss')
    raw.teams[0].win = 'true'
    expect(extractLcuAuthoritativeMatch(raw, null, localIdentity)?.result).toBe('unknown')
    raw.teams.push({ teamId: 100, win: 'Win' })
    expect(extractLcuAuthoritativeMatch(raw, null, localIdentity)?.result).toBe('unknown')
    expect(extractLcuAuthoritativeMatch({ ...raw, participants: detail.participants.map(p =>
      p.participantId === 3 ? { ...p, stats: { ...p.stats, win: 'true' } } : p) }, null, localIdentity)?.result).toBe('unknown')
  })
})
describe('Batch 5C EoG gameplay whitelist', () => {
  it.each([true, false])('prefers the local team boolean (%s), projects gameplay only and supports 5v5', win => {
    vi.useFakeTimers(); vi.setSystemTime(historyCreation + 1_200_000)
    const raw = eogFixture()
    raw.teams[1].isWinningTeam = win
    const result = extractLcuEogAuthoritativeMatch(raw)
    expect(result).toMatchObject({ gameId: '123', heroId: '22', gameCreationMs: historyCreation, durationSec: 1200,
      result: win ? 'win' : 'loss', kills: 12, deaths: 4, assists: 18, finalLevel: 18,
      finalItemIds: ['3031', '3006', '3072', '3031'], pickedAugmentIds: ['1329', '1048'],
      allyHeroIds: ['22', '201', '202', '203', '204'], enemyHeroIds: ['100', '101', '102', '103', '104'] })
    expect(JSON.stringify(result)).not.toMatch(/PRIVATE|puuid|summonerId|accountId|summonerName|riotId|220013/)
  })
  it('supports numeric WIN/LOSE and mode-absent map validation without coercing invalid stats', () => {
    const raw = eogFixture()
    Reflect.deleteProperty(raw, 'gameMode')
    raw.teams = []
    expect(extractLcuEogAuthoritativeMatch(raw)?.result).toBe('win')
    raw.localPlayer.stats.WIN = 0; raw.localPlayer.stats.LOSE = 1
    expect(extractLcuEogAuthoritativeMatch(raw)?.result).toBe('loss')
    const invalid = { ...raw, localPlayer: { ...raw.localPlayer, stats: { WIN: '1', LOSE: 'true',
      CHAMPIONS_KILLED: -1, NUM_DEATHS: Infinity, LEVEL: 0, ITEM0: 'PRIVATE', PLAYER_AUGMENT_1: 'PRIVATE' } } }
    expect(extractLcuEogAuthoritativeMatch(invalid)).toMatchObject({ result: 'unknown', finalItemIds: [], pickedAugmentIds: [] })
    expect(extractLcuEogAuthoritativeMatch(invalid)?.kills).toBeUndefined()
    expect(extractLcuEogAuthoritativeMatch(invalid)?.finalLevel).toBeUndefined()
  })
  it('approximates creation time from duration when EoG omits gameId and gameCreation', () => {
    vi.useFakeTimers(); vi.setSystemTime(historyCreation + 1_200_000)
    const raw = eogFixture()
    Reflect.deleteProperty(raw, 'gameId'); Reflect.deleteProperty(raw, 'gameCreation')
    expect(extractLcuEogAuthoritativeMatch(raw)).toMatchObject({
      heroId: '22', gameCreationMs: historyCreation, durationSec: 1200, result: 'win'
    })
  })
  it.each([{ queueId: 450 }, { queueId: '2400' }, { mapId: 11 }, { gameMode: 'ARAM' }, { gameLength: 0 },
    { gameLength: Infinity }, { localPlayer: null }, { localPlayer: { championId: 22, teamId: 300 } }, { gameId: '01' }])
    ('rejects invalid or non-Mayhem EoG fields %j', invalid => {
      expect(extractLcuEogAuthoritativeMatch({ ...eogFixture(), ...invalid })).toBeNull()
    })
})
