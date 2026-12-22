import { describe, expect, it } from 'vitest'
import { extractLcuSkillOrders, sanitizeLcuMatchDetail } from '../src/main/data/cnStatsSanitizer'
import { cnMatchFingerprintInput, parseSanitizedMatch } from '../src/shared/cnStatsSchema'
import { rawCnMatch } from './helpers/cnStatsFixtures'
import { createHash } from 'node:crypto'

describe('CN whitelist sanitization and fingerprint', () => {
  it.each([
    ['18-level 5/5/5', [3, 2, 1, 1, 1, 1, 1, 3, 3, 3, 3, 2, 2, 2, 2, 4, 4, 4]],
    ['13-level 5/5/1', [3, 2, 1, 1, 1, 1, 1, 4, 3, 3, 3, 3]]
  ] as const)('uses the last max-rank upgrade to break %s ties', (_label, skillSlots) => {
    const detail = {
      participants: Array.from({ length: 10 }, (_, index) => ({
        participantId: index + 1,
        championId: index + 22,
        teamId: index < 5 ? 100 : 200
      }))
    }
    const timeline = {
      frames: [
        {
          events: skillSlots.map((skillSlot, timestamp) => ({
            type: 'SKILL_LEVEL_UP',
            levelUpType: 'NORMAL',
            participantId: 1,
            skillSlot,
            timestamp
          }))
        }
      ]
    }
    expect(extractLcuSkillOrders(timeline, detail)['100:22']).toBe('QEW')
  })

  it('removes all identity fields and values, preserves item0..5 and ordered augments, never reads item6', () => {
    const raw = rawCnMatch()
    Object.defineProperty(raw.participants[0].stats, 'item6', {
      get: () => {
        throw new Error('item6 must not be read')
      }
    })
    const match = sanitizeLcuMatchDetail(raw)!
    expect(match).not.toBeNull()
    expect(match.participants[0].items).toEqual(['3031', '3006', '3085', '3072'])
    expect(match.participants[0].augments).toEqual(['1048', '1205', '3134', '2157'])
    const json = JSON.stringify(match)
    for (const pii of [
      'summonerName',
      'riotId',
      'puuid',
      'accountId',
      'gameId',
      'PRIVATE-',
      '987654321123',
      '220013'
    ])
      expect(json).not.toContain(pii)
    expect(match.matchHash).toMatch(/^[0-9a-f]{64}$/)
    expect(match.gameCreationBucket).toBe(Math.floor(raw.gameCreation / 300_000))
    expect(createHash('sha256').update(cnMatchFingerprintInput(match)).digest('hex')).toBe(
      match.matchHash
    )
  })
  it('deduplicates different player perspectives, identity/game IDs, inventory order and spell order', () => {
    const first = rawCnMatch(),
      other = rawCnMatch()
    other.gameId++
    other.participants.reverse()
    for (const p of other.participants) {
      p.puuid = 'ANOTHER-PRIVATE-PUUID'
      ;[p.spell1Id, p.spell2Id] = [p.spell2Id, p.spell1Id]
      ;[p.stats.item0, p.stats.item2] = [p.stats.item2, p.stats.item0]
    }
    expect(sanitizeLcuMatchDetail(first)?.matchHash).toBe(sanitizeLcuMatchDetail(other)?.matchHash)
    other.participants[0].stats.playerAugment1 = 2102
    expect(sanitizeLcuMatchDetail(first)?.matchHash).not.toBe(
      sanitizeLcuMatchDetail(other)?.matchHash
    )
  })
  it.each([
    'queue',
    'mode',
    'map',
    'duration',
    'long',
    'count',
    'win',
    'teams',
    'duplicate',
    'noAugments',
    'patch',
    'creation',
    'badId'
  ])('rejects %s corruption', (field) => {
    const raw = rawCnMatch()
    if (field === 'queue') raw.queueId = 450
    if (field === 'mode') raw.gameMode = 'ARAM'
    if (field === 'map') raw.mapId = 11
    if (field === 'duration') raw.gameDuration = 299
    if (field === 'long') raw.gameDuration = 7201
    if (field === 'count') raw.participants.pop()
    if (field === 'win') raw.participants[0].stats.win = false
    if (field === 'teams') raw.participants[0].teamId = 200
    if (field === 'duplicate') raw.participants[0].championId = raw.participants[1].championId
    if (field === 'noAugments')
      for (const p of raw.participants.slice(0, 3))
        Object.assign(p.stats, {
          playerAugment1: 0,
          playerAugment2: 0,
          playerAugment3: 0,
          playerAugment4: 0
        })
    if (field === 'patch') raw.gameVersion = 'bad'
    if (field === 'creation') raw.gameCreation = Number.NaN
    if (field === 'badId') raw.participants[0].championId = 1.5
    expect(sanitizeLcuMatchDetail(raw)).toBeNull()
  })
  it('rejects unknown wire fields instead of persisting accidental PII', () => {
    expect(
      parseSanitizedMatch({ ...sanitizeLcuMatchDetail(rawCnMatch()), puuid: 'PRIVATE' })
    ).toBeNull()
  })
})
