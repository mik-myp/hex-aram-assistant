import { describe, expect, it } from 'vitest'
import { parseLocalMatchHistoryRecord } from '../src/shared/matchHistorySchema'
import { extractLcuAuthoritativeMatch } from '../src/main/data/matchHistoryReconciler'
import { lcuHistoryDetail, lcuHistorySummary, localIdentity, historyRecord } from './helpers/lcuHistoryFixtures'

describe('v1.0.3 history schema', () => {
  it('accepts local verification fields and preserves legacy compatibility with an identity whitelist', () => {
    expect(parseLocalMatchHistoryRecord(historyRecord())).not.toHaveProperty('gameId')
    expect(parseLocalMatchHistoryRecord({ ...historyRecord(), gameId: '99999999999999999999', verifiedByLcu: true,
      ...localIdentity, summonerName: 'PRIVATE-NAME', riotId: 'PRIVATE-RIOT' }))
      .toMatchObject({ gameId: '99999999999999999999', verifiedByLcu: true })
    expect(JSON.stringify(parseLocalMatchHistoryRecord({ ...historyRecord(), ...localIdentity }))).not.toMatch(/PRIVATE|puuid|summonerId|accountId/)
    expect(parseLocalMatchHistoryRecord({ ...historyRecord(), verifiedByLcu: false })?.verifiedByLcu).toBe(false)
  })
  it.each(['0', '01', '-1', '1.2', '1e3', ' 123', '123\n', '123456789012345678901', '', null, 123, {}, []])
    ('ignores invalid local game ID %j', gameId => {
      const clean = parseLocalMatchHistoryRecord({ ...historyRecord(), gameId, verifiedByLcu: 'true' })
      expect(clean).not.toHaveProperty('gameId')
      expect(clean).not.toHaveProperty('verifiedByLcu')
    })
})

describe('v1.0.3 LCU local authoritative parser', () => {
  it.each([{ puuid: localIdentity.puuid }, { summonerId: localIdentity.summonerId }, { accountId: localIdentity.accountId }])
    ('locates the current player by %j and returns only gameplay fields', identity => {
      const detail = lcuHistoryDetail()
      const result = extractLcuAuthoritativeMatch(detail, null, identity)
      expect(result).toMatchObject({ gameId: '123', heroId: '22', pickedAugmentIds: ['1329', '1048', '2157'],
        finalItemIds: ['3031', '3006', '3072', '3031'], patch: '16.23', durationSec: 1200,
        kills: 12, deaths: 4, assists: 18, finalLevel: 18, result: 'win',
        allyHeroIds: ['30', '31', '22', '33', '34'], enemyHeroIds: ['35', '36', '37', '38', '39'] })
      expect(JSON.stringify(result)).not.toMatch(/PRIVATE|puuid|summonerId|accountId|summonerName|riotId|220013/)
    })
  it('supports top-level identities and the PUUID match takes priority over a stale account ID', () => {
    const detail = lcuHistoryDetail()
    const top = { ...detail, participantIdentities: detail.participantIdentities.map(p => ({ participantId: p.participantId, ...p.player })) }
    expect(extractLcuAuthoritativeMatch(top, null, { ...localIdentity, accountId: '2000' })?.heroId).toBe('22')
  })
  it('uses exactly one summary player by participant ID or unique champion/team, even after identity misses', () => {
    const detail = lcuHistoryDetail(), summary = lcuHistorySummary()
    expect(extractLcuAuthoritativeMatch(detail, summary, null)?.heroId).toBe('22')
    expect(extractLcuAuthoritativeMatch(detail, summary, { puuid: 'absent' })?.heroId).toBe('22')
    const minimal = { participants: [{ championId: 22, teamId: 100 }] }
    detail.participants[7].championId = 22
    expect(extractLcuAuthoritativeMatch(detail, minimal, null)?.heroId).toBe('22')
  })
  it('never guesses from a mirror champion, multi-player summary or ambiguous identity', () => {
    const detail = lcuHistoryDetail()
    detail.participants[7].championId = 22
    expect(extractLcuAuthoritativeMatch(detail, null, null)).toBeNull()
    expect(extractLcuAuthoritativeMatch(detail, { participants: [{ championId: 22 }] }, null)).toBeNull()
    expect(extractLcuAuthoritativeMatch(detail, detail, null)).toBeNull()
    detail.participants[1].championId = 22
    expect(extractLcuAuthoritativeMatch(detail, { participants: [{ championId: 22, teamId: 100 }] }, null)).toBeNull()
    detail.participantIdentities[0].player.puuid = localIdentity.puuid
    expect(extractLcuAuthoritativeMatch(detail, lcuHistorySummary(), localIdentity)).toBeNull()
  })
  it.each([{ queueId: 450 }, { gameMode: 'ARAM' }, { mapId: 11 }, { gameCreation: 0 }, { gameDuration: 0 },
    { gameDuration: Infinity }, { gameId: '01' }, { gameId: '123456789012345678901' }, { gameId: Number.MAX_SAFE_INTEGER + 1 }])
    ('rejects invalid Mayhem metadata %j', changes => {
      expect(extractLcuAuthoritativeMatch({ ...lcuHistoryDetail(), ...changes }, null, localIdentity)).toBeNull()
    })
  it('uses complete matching summary augment stats only when detail augment fields are absent', () => {
    const detail = lcuHistoryDetail(), summary = lcuHistorySummary()
    const stats = detail.participants[2].stats as Partial<typeof detail.participants[2]['stats']>
    for (const key of Object.keys(stats).filter(k => k.startsWith('playerAugment'))) Reflect.deleteProperty(stats, key)
    expect(extractLcuAuthoritativeMatch(detail, summary, localIdentity)?.pickedAugmentIds).toEqual(['1329', '1048', '2157'])
    expect(extractLcuAuthoritativeMatch(detail, { ...summary, gameId: 999 }, localIdentity)?.pickedAugmentIds).toEqual([])
    summary.participants[0].participantId = 1; summary.participants[0].championId = 30
    expect(extractLcuAuthoritativeMatch(detail, summary, localIdentity)?.pickedAugmentIds).toEqual([])
    stats.playerAugment1 = 0
    expect(extractLcuAuthoritativeMatch(detail, lcuHistorySummary(), localIdentity)?.pickedAugmentIds).toEqual([])
  })
  it('does not borrow summary augments from another participant with the same champion and team', () => {
    const detail = lcuHistoryDetail(), summary = lcuHistorySummary()
    for (const key of Object.keys(detail.participants[2].stats).filter(k => k.startsWith('playerAugment'))) {
      Reflect.deleteProperty(detail.participants[2].stats, key)
    }
    detail.participants[1].championId = 22
    summary.participants[0].participantId = 2
    expect(extractLcuAuthoritativeMatch(detail, summary, localIdentity)?.pickedAugmentIds).toEqual([])
  })
  it('does not fabricate full rosters, invalid stats, patch strings or missing wins', () => {
    const detail = lcuHistoryDetail()
    detail.participants.pop()
    const raw = { ...detail, gameVersion: 'private', participants: detail.participants.map((p, i) => i === 2 ? {
      ...p, stats: { ...p.stats, kills: -1, deaths: '4', assists: Infinity, champLevel: 0, win: 'true', item0: -1, item1: 1.2 }
    } : p) }
    const result = extractLcuAuthoritativeMatch(raw, null, localIdentity)
    expect(result).toMatchObject({ result: 'unknown', pickedAugmentIds: ['1329', '1048', '2157'] })
    expect(result?.allyHeroIds).toBeUndefined()
    expect(result?.patch).toBeUndefined()
    expect(result?.kills).toBeUndefined()
    expect(result?.finalLevel).toBeUndefined()
    expect(result?.finalItemIds).toEqual(['3072', '3031'])
  })
})
