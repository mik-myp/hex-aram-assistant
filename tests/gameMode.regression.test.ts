import { describe, expect, it, vi } from 'vitest'
import {
  assessChampSelectMode,
  assessChampSelectModeWithFallback,
  assessLiveMode,
  parseGameflowMode,
  parseLobbyMode
} from '../src/main/game/gameflowMode'
import { modeRestriction } from '../src/shared/gameMode'
import { computeLocalTacticalAdvice } from '../src/main/ai/tacticalEngine'
import { makeGameState, readSeedBundle } from './helpers/regressionFixtures'

const mocks = vi.hoisted(() => ({ log: vi.fn() }))
vi.mock('../src/main/logger/diagLogger', () => ({ logDiag: mocks.log }))

import { logUnknownChampSelectMode } from '../src/main/game/lcuModeDiagnostics'

const now = 10_000
const heroes = ['1', '12', '22', '32', '40', '53', '54', '63', '99', '222']
function evidence(queueId = 2400, gameId = 123) {
  return parseGameflowMode(
    {
      phase: 'InProgress',
      gameClient: { running: true },
      gameData: {
        gameId,
        queue: { id: queueId },
        isCustomGame: false,
        playerChampionSelections: heroes.map((championId) => ({ championId: Number(championId) }))
      }
    },
    now
  )!
}
const live = { heroIds: heroes, activePlayerMatched: true, gameMode: 'ARAM', mapNumber: 12 }

describe('current-match mode admission', () => {
  it('admits Mayhem only after bracketing the live response with matching session and roster evidence', () => {
    const result = assessLiveMode(evidence(), evidence(), live, now)
    expect(result).toMatchObject({
      status: 'supported',
      queueId: 2400,
      gameId: '123',
      ruleset: 'unverified'
    })
    expect(result.reason).toContain('活动规则未核验')
  })
  it('admits real ARAM: Mayhem gameMode KIWI with LCU queue 2400 and when LCU is closed during game', () => {
    const kiwiLive = { ...live, gameMode: 'KIWI', playerCount: 10 }
    expect(assessLiveMode(evidence(), evidence(), kiwiLive, now).status).toBe('supported')
    expect(assessLiveMode(null, null, kiwiLive, now)).toMatchObject({
      status: 'supported',
      queueId: 2400,
      gameId: null,
      ruleset: 'unverified'
    })
    // LCU explicit rejection still takes precedence over KIWI
    expect(assessLiveMode(evidence(450), evidence(450), kiwiLive, now).status).toBe('unsupported')
    expect(
      assessLiveMode({ ...evidence(), customGame: true }, evidence(), kiwiLive, now).status
    ).toBe('supported')
    // Without LCU, replay / wrong map / partial player count still fail closed
    expect(
      assessLiveMode(null, null, { ...kiwiLive, activePlayerMatched: false }, now).status
    ).toBe('unknown')
    expect(assessLiveMode(null, null, { ...kiwiLive, mapNumber: 11 }, now).status).toBe('unknown')
    expect(assessLiveMode(null, null, { ...kiwiLive, playerCount: 9 }, now).status).toBe('unknown')
    expect(
      assessLiveMode(null, null, { ...kiwiLive, heroIds: heroes.slice(0, 5) }, now).status
    ).toBe('unknown')
    // Without LCU, plain ARAM still fails closed (cannot distinguish queue 450 from 2400)
    expect(assessLiveMode(null, null, live, now).status).toBe('unknown')
  })
  it('tolerates an unmapped new champion in a 10-player match while rejecting mismatched rosters', () => {
    expect(
      assessLiveMode(
        evidence(),
        evidence(),
        {
          ...live,
          gameMode: 'KIWI',
          heroIds: heroes.slice(1),
          playerCount: 10
        },
        now
      ).status
    ).toBe('supported')
    expect(
      assessLiveMode(
        evidence(),
        evidence(),
        {
          ...live,
          heroIds: [...heroes.slice(1), '999'],
          playerCount: 10
        },
        now
      ).status
    ).toBe('unknown')
  })
  it('keeps 9 known KIWI heroes supported during an LCU reconnect while 10 players are present', () => {
    const reconnect = {
      ...evidence(),
      phase: 'Reconnect',
      clientRunning: false,
      queueId: 0,
      championIds: []
    }
    expect(
      assessLiveMode(
        reconnect,
        reconnect,
        {
          gameMode: 'KIWI',
          mapNumber: 12,
          activePlayerMatched: true,
          playerCount: 10,
          heroIds: heroes.slice(0, 9)
        },
        now
      ).status
    ).toBe('supported')
    const stoppedClientOtherQueue = { ...evidence(450), clientRunning: false }
    expect(
      assessLiveMode(
        stoppedClientOtherQueue,
        null,
        {
          gameMode: 'KIWI',
          mapNumber: 12,
          activePlayerMatched: true,
          playerCount: 10,
          heroIds: heroes.slice(0, 9)
        },
        now
      ).status
    ).toBe('supported')
    const explicitUnsupported = { ...evidence(450), phase: 'InProgress' }
    expect(
      assessLiveMode(
        explicitUnsupported,
        null,
        {
          gameMode: 'KIWI',
          mapNumber: 12,
          activePlayerMatched: true,
          playerCount: 10,
          heroIds: heroes
        },
        now
      ).status
    ).toBe('unsupported')
  })
  it.each([450, 720, 1700, 1710, 420])('rejects non-Mayhem queue %s', (queue) => {
    expect(assessLiveMode(evidence(queue), evidence(queue), live, now).status).toBe('unsupported')
  })
  it.each([
    [
      'old evidence',
      { ...evidence(), observedAt: now - 6001 },
      { ...evidence(), observedAt: now - 6001 },
      live
    ],
    [
      'future timestamp',
      { ...evidence(), observedAt: now + 1 },
      { ...evidence(), observedAt: now + 1 },
      live
    ],
    ['new match', evidence(), evidence(2400, 124), live],
    ['reconnect', null, { ...evidence(), phase: 'Reconnect' }, live],
    ['stopped client', null, { ...evidence(), clientRunning: false }, live],
    ['custom game', { ...evidence(), customGame: true }, { ...evidence(), customGame: true }, live],
    [
      'missing custom flag',
      { ...evidence(), customGame: null },
      { ...evidence(), customGame: null },
      live
    ],
    ['different roster', evidence(), evidence(), { ...live, heroIds: [...heroes.slice(1), '2'] }],
    [
      'roster outside the LCU set',
      evidence(),
      evidence(),
      { ...live, heroIds: [...heroes.slice(1), '999'] }
    ],
    [
      'no local player (e.g. replay)',
      evidence(),
      evidence(),
      { ...live, activePlayerMatched: false }
    ],
    ['different map', evidence(), evidence(), { ...live, mapNumber: 11 }],
    ['missing map', evidence(), evidence(), { ...live, mapNumber: undefined }],
    ['different mode', evidence(), evidence(), { ...live, gameMode: 'CLASSIC' }]
  ] as const)('fails closed on %s', (_name, before, after, snapshot) => {
    expect(assessLiveMode(before, after, snapshot, now).status).toBe('unknown')
  })
  it('admits a single fresh ARAM bracket during initial connection', () => {
    expect(assessLiveMode(null, evidence(), live, now).status).toBe('supported')
    expect(assessLiveMode(evidence(), null, live, now).status).toBe('supported')
  })
  it('requires champion-select evidence from the same game and phase', () => {
    const current = { ...evidence(), phase: 'ChampSelect' }
    expect(assessChampSelectMode(current, 123, now).status).toBe('supported')
    expect(assessChampSelectMode(current, 124, now).status).toBe('unknown')
    expect(assessChampSelectMode(evidence(), 123, now).status).toBe('unknown')
  })
  it('uses only fresh lobby queue evidence when gameflow is delayed or incomplete', () => {
    const lobby = parseLobbyMode(
      { gameConfig: { queueId: 2400, isCustom: false }, members: [{ summonerName: 'private' }] },
      now
    )
    expect(lobby).toMatchObject({ queueId: 2400, customGame: false, observedAt: now })
    expect(JSON.stringify(lobby)).not.toMatch(/private|summoner|members/)
    expect(assessChampSelectModeWithFallback(null, lobby, 123, now).status).toBe('supported')
    expect(
      assessChampSelectModeWithFallback({ ...evidence(), phase: 'ReadyCheck' }, lobby, 123, now)
        .status
    ).toBe('supported')
    expect(
      assessChampSelectModeWithFallback(
        { ...evidence(), phase: 'ChampSelect', queueId: 0, customGame: null },
        lobby,
        123,
        now
      ).status
    ).toBe('supported')
    expect(
      assessChampSelectModeWithFallback(null, { ...lobby!, observedAt: now - 15_001 }, 123, now)
        .status
    ).toBe('unknown')
  })
  it('allows a caller-specified 60-second cached lobby evidence window', () => {
    const lobby = parseLobbyMode({ gameConfig: { queueId: 2400, isCustom: false } }, now - 59_000)
    const incomplete = { ...evidence(), phase: 'ChampSelect', queueId: 0, customGame: null }
    expect(assessChampSelectModeWithFallback(incomplete, lobby, 123, now, 60_000).status).toBe(
      'supported'
    )
    expect(
      assessChampSelectModeWithFallback(
        incomplete,
        { ...lobby!, observedAt: now - 60_000 },
        123,
        now,
        60_000
      ).status
    ).toBe('supported')
    expect(
      assessChampSelectModeWithFallback(
        incomplete,
        { ...lobby!, observedAt: now - 60_001 },
        123,
        now,
        60_000
      ).status
    ).toBe('unknown')
    expect(
      assessChampSelectModeWithFallback(
        { ...evidence(450), phase: 'ChampSelect' },
        lobby,
        123,
        now,
        60_000
      ).status
    ).toBe('unsupported')
  })
  it('accepts queue 2400 when champ-select omits only the custom flag unless lobby conflicts', () => {
    const flow = { ...evidence(), phase: 'ChampSelect', customGame: null }
    const lobby = parseLobbyMode({ gameConfig: { queueId: 2400, isCustom: false } }, now)
    expect(assessChampSelectModeWithFallback(flow, lobby, 123, now)).toMatchObject({
      status: 'supported',
      queueId: 2400
    })
    expect(assessChampSelectModeWithFallback(flow, null, 123, now).status).toBe('supported')
    expect(
      assessChampSelectModeWithFallback(
        flow,
        parseLobbyMode({ gameConfig: { queueId: 2400, isCustom: true } }, now),
        123,
        now
      ).status
    ).toBe('unsupported')
    expect(
      assessChampSelectModeWithFallback(
        flow,
        parseLobbyMode({ gameConfig: { queueId: 450, isCustom: false } }, now),
        123,
        now
      ).status
    ).toBe('unknown')
  })
  it('never lets a verified non-Mayhem queue or custom game be overridden by the lobby', () => {
    const lobby = parseLobbyMode({ gameConfig: { queueId: 2400, isCustom: false } }, now)
    expect(
      assessChampSelectModeWithFallback({ ...evidence(450), phase: 'ChampSelect' }, lobby, 123, now)
        .status
    ).toBe('unsupported')
    expect(
      assessChampSelectModeWithFallback(
        { ...evidence(), phase: 'ChampSelect', customGame: true },
        lobby,
        123,
        now
      ).status
    ).toBe('unsupported')
  })
  it.each([
    { queueId: 450, customGame: false },
    { queueId: 2400, customGame: true }
  ])(
    'ignores a previous-match queue/custom verdict before classifying the current selection: %j',
    (previous) => {
      const flow = { ...evidence(), ...previous, gameId: '100', phase: 'ChampSelect' }
      const lobby = parseLobbyMode({ gameConfig: { queueId: 2400, isCustom: false } }, now)
      expect(assessChampSelectModeWithFallback(flow, lobby, '200', now).status).toBe('unknown')
      expect(assessChampSelectModeWithFallback(flow, null, '200', now).status).toBe('unknown')
      expect(assessChampSelectModeWithFallback(flow, lobby, '100', now).status).toBe('unsupported')
    }
  )
  it('uses independent positive lobby queue evidence to admit a fresh Mayhem selection across mismatched session IDs', () => {
    const flow = { ...evidence(), phase: 'ChampSelect', gameId: '100' }
    const lobby = parseLobbyMode({ gameConfig: { queueId: 2400, isCustom: false } }, now)
    expect(assessChampSelectModeWithFallback(flow, lobby, '200', now)).toMatchObject({
      status: 'supported',
      queueId: 2400,
      gameId: '200'
    })
  })
  it('does not let mismatched session flow queue/custom conflicts override the active selection', () => {
    const lobby = parseLobbyMode({ gameConfig: { queueId: 2400, isCustom: false } }, now)
    for (const flow of [
      { ...evidence(450), phase: 'ChampSelect', gameId: '100' },
      { ...evidence(), phase: 'ChampSelect', customGame: true, gameId: '100' }
    ]) {
      expect(assessChampSelectModeWithFallback(flow, lobby, '200', now).status).toBe('unknown')
    }
    const conflictingLobby = parseLobbyMode({ gameConfig: { queueId: 450, isCustom: false } }, now)
    expect(
      assessChampSelectModeWithFallback(
        { ...evidence(), phase: 'ChampSelect', gameId: '100' },
        conflictingLobby,
        '200',
        now
      ).status
    ).toBe('unknown')
  })
  it('logs only whether ChampSelect session IDs match, never the IDs themselves', () => {
    vi.spyOn(Date, 'now').mockReturnValue(now)
    const flow = { ...evidence(), phase: 'ChampSelect', gameId: '100' }
    const lobby = parseLobbyMode({ gameConfig: { queueId: 2400, isCustom: false } }, now)
    logUnknownChampSelectMode(flow, lobby, '200', now - 15_000)
    const message = String(mocks.log.mock.calls.at(-1)?.[1])
    expect(message).toContain('flowSession=mismatch')
    expect(message).not.toMatch(/(?:^|\D)100(?:\D|$)|(?:^|\D)200(?:\D|$)/)
  })
  it('rejects an explicit non-Mayhem queue even when the custom-game flag is missing', () => {
    const lobby = parseLobbyMode({ gameConfig: { queueId: 2400, isCustom: false } }, now)
    const conflictingFlow = { ...evidence(450), phase: 'ChampSelect', customGame: null }
    expect(assessChampSelectModeWithFallback(conflictingFlow, lobby, 123, now, 60_000).status).toBe(
      'unsupported'
    )
  })
  it.each([undefined, 0, null, '0'])(
    'WIN-P0-3 admits CN champion select with session gameId=%s',
    (gameId) => {
      const current = { ...evidence(), phase: 'ChampSelect' }
      expect(assessChampSelectMode(current, gameId, now)).toMatchObject({
        status: 'supported',
        queueId: 2400,
        gameId: '123'
      })
      expect(assessChampSelectMode({ ...current, gameId: null }, gameId, now).status).toBe(
        'supported'
      )
    }
  )
  it('keeps fresh phase, custom-game and queue checks when champ-select IDs are missing', () => {
    const current = { ...evidence(), phase: 'ChampSelect' }
    for (const invalid of [
      null,
      evidence(),
      { ...current, observedAt: now - 6001 },
      { ...current, observedAt: now + 1 },
      { ...current, customGame: true },
      { ...current, customGame: null }
    ]) {
      expect(assessChampSelectMode(invalid, undefined, now).status).toBe('unknown')
    }
    expect(assessChampSelectMode({ ...current, queueId: 450 }, 0, now).status).toBe('unsupported')
    expect(assessChampSelectMode(current, 124, now).status).toBe('unknown')
    expect(assessChampSelectMode({ ...current, gameId: null }, 123, now).status).toBe('supported')
  })

  it('recognizes Hextech ARAM (KIWI) custom rooms in ChampSelect, Lobby, and Live (1v1 to 5v5) while still blocking non-KIWI custom rooms', () => {
    const customKiwiFlow = parseGameflowMode(
      {
        phase: 'ChampSelect',
        map: { id: 12, gameMode: 'KIWI' },
        gameData: {
          gameId: 555,
          queue: { id: -1, gameMode: 'KIWI' },
          isCustomGame: true,
          playerChampionSelections: [{ championId: 22 }, { championId: 54 }]
        }
      },
      now
    )
    expect(customKiwiFlow).toMatchObject({
      queueId: 0,
      customGame: true,
      gameMode: 'KIWI',
      mapId: 12
    })
    expect(assessChampSelectMode(customKiwiFlow, 555, now)).toMatchObject({
      status: 'supported',
      queueId: 0,
      gameId: '555'
    })
    expect(assessChampSelectModeWithFallback(customKiwiFlow, null, 555, now).status).toBe(
      'supported'
    )

    // Lobby fallback verifies a custom KIWI room when gameflow omits gameMode
    const customKiwiLobby = parseLobbyMode(
      { gameConfig: { queueId: -1, isCustom: true, gameMode: 'KIWI', mapId: 12 } },
      now
    )
    expect(customKiwiLobby).toMatchObject({
      queueId: 0,
      customGame: true,
      gameMode: 'KIWI',
      mapId: 12
    })
    const flowWithoutMode = parseGameflowMode(
      {
        phase: 'ChampSelect',
        gameData: { gameId: 555, queue: { id: 0 }, isCustomGame: true }
      },
      now
    )
    expect(
      assessChampSelectModeWithFallback(flowWithoutMode, customKiwiLobby, 555, now).status
    ).toBe('supported')
    expect(assessChampSelectModeWithFallback(null, customKiwiLobby, 555, now).status).toBe(
      'supported'
    )

    // Non-KIWI custom rooms (Classic ARAM / Summoner's Rift) MUST remain unsupported
    const customAramFlow = parseGameflowMode(
      {
        phase: 'ChampSelect',
        map: { id: 12, gameMode: 'ARAM' },
        gameData: { gameId: 556, queue: { id: -1, gameMode: 'ARAM' }, isCustomGame: true }
      },
      now
    )
    expect(assessChampSelectModeWithFallback(customAramFlow, null, 556, now).status).toBe(
      'unsupported'
    )
    const customClassicFlow = parseGameflowMode(
      {
        phase: 'ChampSelect',
        map: { id: 11, gameMode: 'CLASSIC' },
        gameData: { gameId: 557, queue: { id: -1, gameMode: 'CLASSIC' }, isCustomGame: true }
      },
      now
    )
    expect(assessChampSelectModeWithFallback(customClassicFlow, null, 557, now).status).toBe(
      'unsupported'
    )

    // Live 1v1 / 2v2 custom KIWI room (<10 players) with LCU custom KIWI evidence is supported!
    const customKiwiLiveFlow = parseGameflowMode(
      {
        phase: 'InProgress',
        gameClient: { running: true },
        map: { id: 12, gameMode: 'KIWI' },
        gameData: {
          gameId: 555,
          queue: { id: -1, gameMode: 'KIWI' },
          isCustomGame: true,
          playerChampionSelections: [{ championId: 22 }, { championId: 54 }]
        }
      },
      now
    )
    expect(
      assessLiveMode(
        customKiwiLiveFlow,
        customKiwiLiveFlow,
        {
          heroIds: ['22', '54'],
          playerCount: 2,
          activePlayerMatched: true,
          gameMode: 'KIWI',
          mapNumber: 12
        },
        now
      )
    ).toMatchObject({
      status: 'supported',
      queueId: 0,
      gameId: '555'
    })
  })
  it.each([
    null,
    [],
    {},
    { phase: 'InProgress', gameData: { queue: { id: '2400' } } },
    { phase: 'InProgress', gameData: { queue: { id: NaN } } }
  ])('rejects malformed external mode data', (input) => {
    expect(parseGameflowMode(input, now)).toBeNull()
  })
  it('retains no account or credential fields from a response', () => {
    const parsed = parseGameflowMode(
      {
        phase: 'InProgress',
        password: 'secret',
        gameData: {
          gameId: 123,
          password: 'secret',
          queue: { id: 2400 },
          playerChampionSelections: [{ championId: 22, summonerId: 999, summonerName: 'private' }]
        }
      },
      now
    )
    expect(JSON.stringify(parsed)).not.toMatch(/secret|private|summoner|password/)
  })
  it('stops live recommendations without disabling offline research or simulation', () => {
    const state = makeGameState({
      connectionMode: 'live-in-game',
      myHeroId: '22',
      isDead: true,
      modeSupport: undefined
    })
    const advice = computeLocalTacticalAdvice(readSeedBundle(), state, '22')
    expect(advice.dynamicBuildPlan).toEqual([])
    expect(advice.situationalCandidates).toEqual([])
    expect(advice.immediateNextItem).toBeNull()
    expect(advice.shopping.status).toBe('blocked')
    expect(modeRestriction({ ...state, connectionMode: 'simulator' })).toBeNull()
    expect(modeRestriction({ ...state, connectionMode: 'disconnected' })).toBeNull()
  })
})
