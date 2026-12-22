import { describe, expect, it } from 'vitest'
import { findLocalPlayer } from '../src/main/game/liveIdentity'

describe('local-player identity precedence', () => {
  const players = [
    { riotId: 'Mirror#other', riotIdGameName: 'Mirror', summonerName: 'Mirror' },
    { riotId: 'Mirror#self', riotIdGameName: 'Mirror', summonerName: 'Mirror' }
  ]
  it('prefers the exact full ID over every earlier matching display name', () => {
    expect(findLocalPlayer({ riotId: 'Mirror#self', riotIdGameName: 'Mirror' }, players)).toBe(
      players[1]
    )
  })
  it('does not fall back when a supplied full ID has no match', () => {
    expect(
      findLocalPlayer({ riotId: 'Mirror#missing', riotIdGameName: 'Mirror' }, players)
    ).toBeUndefined()
  })
  it('rejects duplicate full IDs rather than taking the first', () => {
    expect(
      findLocalPlayer({ riotId: 'Mirror#self' }, [players[1], { ...players[1] }])
    ).toBeUndefined()
  })
  it('rejects ambiguous display names and conflicting weak identifiers', () => {
    expect(findLocalPlayer({ riotIdGameName: 'Mirror' }, players)).toBeUndefined()
    expect(
      findLocalPlayer({ summonerName: 'Mirror', riotIdGameName: 'Different' }, players)
    ).toBeUndefined()
  })
  it('rejects conflicting strong identifiers', () => {
    expect(
      findLocalPlayer({ riotId: 'Mirror#self', summonerName: 'Mirror#other' }, players)
    ).toBeUndefined()
  })
  it('accepts a unique legacy full ID and a unique weak match only when no full ID exists', () => {
    const legacy = [{ summonerName: 'Player#tag' }]
    expect(findLocalPlayer({ summonerName: 'Player#tag' }, legacy)).toBe(legacy[0])
    expect(findLocalPlayer({ riotIdGameName: 'Mirror' }, [players[1]])).toBe(players[1])
  })
  it('does not guess the first player when the active player is missing', () => {
    expect(findLocalPlayer(undefined, players)).toBeUndefined()
    expect(findLocalPlayer({}, players)).toBeUndefined()
  })
})
