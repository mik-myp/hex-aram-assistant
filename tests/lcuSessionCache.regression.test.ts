import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LcuChampSelectSnapshot } from '../src/main/game/lcuWatcher'
const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  credentials: vi.fn(),
  invalidate: vi.fn(),
  sockets: [] as EventEmitter[],
  log: vi.fn()
}))
vi.mock('node:https', () => ({
  default: {
    Agent: class {
      destroy = vi.fn()
    },
    request: mocks.request
  }
}))
vi.mock('../src/main/game/lcuCredentials', () => ({
  detectLcuCredentials: mocks.credentials,
  invalidateLcuCredentials: mocks.invalidate
}))
vi.mock('../src/main/logger/diagLogger', () => ({ logDiag: mocks.log }))
vi.mock('ws', () => ({
  default: class extends EventEmitter {
    static OPEN = 1
    static CONNECTING = 0
    readyState = 1
    send = vi.fn()
    close = vi.fn()
    terminate = vi.fn()
    constructor() {
      super()
      mocks.sockets.push(this)
    }
  }
}))
import { lcuReadOnlyGet, ReadOnlyLcuWatcher } from '../src/main/game/lcuWatcher'
import { parseSession } from '../src/main/game/lcuReadOnly'
const creds = { port: '12345', token: 'private' }
const session = (hero = 22, id = 123) => ({
  gameId: id,
  localPlayerCellId: 1,
  myTeam: [{ cellId: 1, championId: hero }],
  benchChampions: [{ championId: 99 }]
})
let flow: unknown,
  lobby: unknown,
  current: ReturnType<typeof session> | null,
  phase: string | null,
  updates: Array<LcuChampSelectSnapshot | null>
let watcher: ReadOnlyLcuWatcher
let pollTimes: number[]
const send = (data: unknown, eventType = 'Update') =>
  mocks.sockets.at(-1)!.emit(
    'message',
    Buffer.from(
      JSON.stringify([
        8,
        'OnJsonApiEvent_lol-champ-select_v1_session',
        {
          uri: '/lol-champ-select/v1/session',
          eventType,
          data
        }
      ])
    )
  )
beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  vi.setSystemTime(100000)
  mocks.sockets.length = 0
  mocks.credentials.mockResolvedValue(creds)
  phase = 'ChampSelect'
  current = session()
  updates = []
  pollTimes = []
  flow = { phase, gameData: { gameId: 123, queue: { id: 2400 }, isCustomGame: false } }
  lobby = null
  mocks.request.mockImplementation(
    (options: { path: string }, callback: (res: EventEmitter) => void) => {
      if (options.path.endsWith('gameflow-phase')) pollTimes.push(Date.now())
      const request = Object.assign(new EventEmitter(), {
        destroy: vi.fn(),
        end: () => {
          const res = Object.assign(new EventEmitter(), { statusCode: 200, resume: vi.fn() })
          callback(res)
          const value = options.path.endsWith('gameflow-phase')
            ? phase
            : options.path.includes('champ-select')
              ? current
              : options.path.includes('/lol-lobby/')
                ? lobby
                : flow
          res.emit('data', Buffer.from(JSON.stringify(value)))
          res.emit('end')
        }
      })
      return request
    }
  )
  watcher = new ReadOnlyLcuWatcher((snap) => updates.push(snap))
})

describe('manual read-only champ-select refresh', () => {
  it('immediately reads the current selection without waiting for the background interval', async () => {
    watcher.start()
    await vi.advanceTimersByTimeAsync(0)
    current = session(99)
    await watcher.refresh()
    expect(updates.at(-1)).toMatchObject({ myHeroId: '99', modeSupport: { status: 'supported' } })
    expect(pollTimes).toEqual([100000, 100000])
    expect(mocks.request.mock.calls.every((call) => call[0].method === 'GET')).toBe(true)
  })

  it('rejects an unavailable selection GET instead of reporting the retained snapshot as fresh', async () => {
    watcher.start()
    await vi.advanceTimersByTimeAsync(0)
    const retained = updates.at(-1)
    current = null
    await expect(watcher.refresh()).rejects.toThrow('读取选人状态失败')
    expect(updates.at(-1)).toBe(retained)
    current = session()
    await expect(watcher.refresh()).resolves.toMatchObject({ inChampSelect: true })
  })

  it('waits for a fresh queued read when a background read is already running', async () => {
    const request = mocks.request.getMockImplementation()!
    let release: (() => void) | undefined
    mocks.request.mockImplementation(
      (options: { path: string }, callback: (res: EventEmitter) => void) => {
        if (options.path !== '/lol-gameflow/v1/gameflow-phase') return request(options, callback)
        return Object.assign(new EventEmitter(), {
          destroy: vi.fn(),
          end: () => {
            release = () => {
              const response = Object.assign(new EventEmitter(), {
                statusCode: 200,
                resume: vi.fn()
              })
              callback(response)
              response.emit('data', Buffer.from(JSON.stringify(phase)))
              response.emit('end')
            }
          }
        })
      }
    )
    watcher.start()
    await vi.advanceTimersByTimeAsync(0)
    let finished = false
    const refresh = watcher.refresh().then(() => {
      finished = true
    })
    await vi.advanceTimersByTimeAsync(0)
    expect(finished).toBe(false)
    mocks.request.mockImplementation(request)
    release!()
    await refresh
    expect(pollTimes).toHaveLength(1)
    expect(updates.at(-1)?.modeSupport?.status).toBe('supported')
  })

  it('uses the fresh queued HTTP selection instead of a WS snapshot from before that read', async () => {
    watcher.start()
    await vi.advanceTimersByTimeAsync(0)
    const request = mocks.request.getMockImplementation()!
    let release: (() => void) | undefined
    mocks.request.mockImplementation(
      (options: { path: string }, callback: (res: EventEmitter) => void) => {
        if (options.path !== '/lol-gameflow/v1/session') return request(options, callback)
        return Object.assign(new EventEmitter(), {
          destroy: vi.fn(),
          end: () => {
            release = () => {
              const response = Object.assign(new EventEmitter(), {
                statusCode: 200,
                resume: vi.fn()
              })
              callback(response)
              response.emit('data', Buffer.from(JSON.stringify(flow)))
              response.emit('end')
            }
          }
        })
      }
    )
    send(session(99))
    await vi.advanceTimersByTimeAsync(0)
    send(session(12))
    current = session(13)
    const refresh = watcher.refresh()
    mocks.request.mockImplementation(request)
    release!()
    await refresh
    expect(updates.at(-1)).toMatchObject({ myHeroId: '13', modeSupport: { status: 'supported' } })
  })

  it('rejects refreshes after the watcher stops', async () => {
    watcher.start()
    await vi.advanceTimersByTimeAsync(0)
    watcher.stop()
    await expect(watcher.refresh()).rejects.toThrow('监听尚未启动或已停止')
  })
})

describe('bounded unknown champ-select retries', () => {
  it('extends quick retries through 11.8 seconds and keeps the regular poll alive', async () => {
    flow = null
    watcher.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(updates.at(-1)).toMatchObject({ gameId: '123', modeSupport: { status: 'unknown' } })
    await vi.advanceTimersByTimeAsync(599)
    expect(pollTimes).toEqual([100000])
    await vi.advanceTimersByTimeAsync(16901)
    const offsets = pollTimes.map((time) => time - 100000)
    expect(offsets.slice(0, 3)).toEqual([0, 600, 1800])
    expect(offsets).toEqual(expect.arrayContaining([3500, 3800, 7000, 10500, 11800, 14000, 17500]))
  })
  it.each(['supported', 'unsupported'] as const)(
    'cancels pending retries on %s evidence and resets the budget',
    async (status) => {
      flow = null
      watcher.start()
      await vi.advanceTimersByTimeAsync(0)
      flow = {
        phase,
        gameData: {
          gameId: 123,
          queue: { id: status === 'supported' ? 2400 : 450 },
          isCustomGame: false
        }
      }
      await vi.advanceTimersByTimeAsync(800)
      expect(updates.at(-1)?.modeSupport?.status).toBe(status)
      await vi.advanceTimersByTimeAsync(1600)
      expect(pollTimes).toHaveLength(2) // The pending 1600ms retry was cancelled.
      flow = null
      vi.setSystemTime(Date.now() + 120001) // Expire mode evidence for the same selection.
      await vi.advanceTimersByTimeAsync(1100)
      expect(updates.at(-1)?.modeSupport?.status).toBe('unknown')
      const count = pollTimes.length
      await vi.advanceTimersByTimeAsync(599)
      expect(pollTimes).toHaveLength(count)
      await vi.advanceTimersByTimeAsync(1)
      expect(pollTimes).toHaveLength(count + 1)
    }
  )
  it.each(['phase-leave', 'delete', 'stop', 'credentials-lost'] as const)(
    'cleans up the pending timer on %s',
    async (reason) => {
      flow = null
      watcher.start()
      await vi.advanceTimersByTimeAsync(0)
      if (reason === 'phase-leave') {
        phase = 'InProgress'
        mocks.sockets.at(-1)!.emit(
          'message',
          Buffer.from(
            JSON.stringify([
              8,
              '',
              {
                uri: '/lol-gameflow/v1/gameflow-phase',
                data: phase
              }
            ])
          )
        )
      } else if (reason === 'delete') {
        current = null
        send(null, 'Delete')
      } else if (reason === 'stop') watcher.stop()
      else mocks.credentials.mockResolvedValue(null)
      await vi.advanceTimersByTimeAsync(3000)
      expect(pollTimes).toHaveLength(1)
      expect(updates.at(-1)?.modeSupport?.manualConfirmed).not.toBe(true)
    }
  )
  it('resets a spent budget for a new ID even when the roster is identical', async () => {
    flow = null
    watcher.start()
    await vi.advanceTimersByTimeAsync(5000)
    const previousCount = updates.length
    current = session(22, 124)
    send(current)
    await vi.advanceTimersByTimeAsync(0)
    expect(updates).toHaveLength(previousCount + 1)
    expect(updates.at(-1)).toMatchObject({
      gameId: '124',
      myHeroId: '22',
      modeSupport: { status: 'unknown' }
    })
    const count = pollTimes.length
    await vi.advanceTimersByTimeAsync(800)
    expect(pollTimes).toHaveLength(count + 1)
  })
  it('exposes only validated selection IDs and hero fields', () => {
    expect(
      parseSession({ ...session(), summonerName: 'PRIVATE' } as ReturnType<typeof session>)
    ).toEqual({
      inChampSelect: true,
      gameId: '123',
      myHeroId: '22',
      allyHeroIds: ['22'],
      benchHeroIds: ['99'],
      benchEnabled: undefined,
      benchPayloadState: 'array'
    })
    for (const id of [0, -1, 1.2, Number.MAX_SAFE_INTEGER + 1, '0', 'PII', '1'.repeat(21)]) {
      expect(parseSession({ ...session(), gameId: id }).gameId).toBeNull()
    }
    expect(parseSession({ ...session(), gameId: '12345678901234567890' }).gameId).toBe(
      '12345678901234567890'
    )
  })
})
afterEach(() => {
  watcher.stop()
  vi.useRealTimers()
})

describe('LCU bench schema diagnostics', () => {
  it('records unavailable credentials without credentials, paths or per-poll log spam', async () => {
    mocks.credentials.mockResolvedValue(null)
    watcher.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(mocks.log).toHaveBeenCalledExactlyOnceWith(
      'LCU',
      expect.stringContaining('credentials=unavailable')
    )
    await vi.advanceTimersByTimeAsync(59_000)
    expect(mocks.log).toHaveBeenCalledOnce()
    mocks.credentials.mockResolvedValue(creds)
    await vi.advanceTimersByTimeAsync(4000)
    expect(mocks.log).toHaveBeenCalledWith('LCU', 'ChampSelect connection credentials=available')
    expect(mocks.log.mock.calls.map((call) => call[1]).join(' ')).not.toMatch(/private|12345/)
  })

  it.each([true, false, undefined])(
    'preserves actual bench entries when benchEnabled=%s',
    (benchEnabled) => {
      expect(
        parseSession({
          ...session(),
          benchEnabled,
          benchChampions: [{ championId: 99 }, { championId: 14 }]
        })
      ).toMatchObject({
        inChampSelect: true,
        benchEnabled,
        benchPayloadState: 'array',
        benchHeroIds: ['99', '14']
      })
    }
  )

  it.each([undefined, null, {}])(
    'reads numeric benchChampionIds when benchChampions=%j is unavailable',
    (benchChampions) => {
      expect(
        parseSession({
          ...session(),
          benchChampions,
          benchChampionIds: [99, 14],
          benchEnabled: false
        })
      ).toMatchObject({
        inChampSelect: true,
        benchEnabled: false,
        benchPayloadState: 'array',
        benchHeroIds: ['99', '14']
      })
    }
  )

  it('preserves authoritative benchChampions slot order, including an empty bench', () => {
    expect(parseSession({ ...session(), benchChampionIds: [14, 99] }).benchHeroIds).toEqual(['99'])
    expect(
      parseSession({ ...session(), benchChampions: [], benchChampionIds: [14, 99] }).benchHeroIds
    ).toEqual([])
  })

  it('filters malformed numeric bench IDs without accepting string IDs or exposing identity', () => {
    const snapshot = parseSession({
      ...session(),
      benchChampions: undefined,
      summonerName: 'PRIVATE',
      benchChampionIds: [null, {}, '99', 0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, 99, 14]
    })
    expect(snapshot).toMatchObject({ benchHeroIds: ['99', '14'], benchPayloadState: 'array' })
    expect(JSON.stringify(snapshot)).not.toContain('PRIVATE')
  })

  it.each([null, {}, 'invalid'])(
    'diagnoses invalid numeric bench payloads (%j)',
    (benchChampionIds) => {
      expect(
        parseSession({ ...session(), benchChampions: undefined, benchChampionIds })
      ).toMatchObject({ inChampSelect: true, benchHeroIds: [], benchPayloadState: 'invalid' })
    }
  )

  it('propagates numeric bench updates through both GET and WebSocket reads', async () => {
    current = {
      ...session(),
      benchChampions: undefined,
      benchChampionIds: [99, 14]
    } as unknown as ReturnType<typeof session>
    watcher.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(updates.at(-1)).toMatchObject({
      benchHeroIds: ['99', '14'],
      benchPayloadState: 'array',
      modeSupport: { status: 'supported' }
    })
    send({ ...session(), benchChampions: undefined, benchChampionIds: [12, 99] })
    await vi.advanceTimersByTimeAsync(0)
    expect(updates.at(-1)?.benchHeroIds).toEqual(['12', '99'])
  })

  it.each([undefined, null, {}, 'invalid'])(
    'distinguishes a missing or invalid bench field (%j) without dropping the roster',
    (benchChampions) => {
      expect(parseSession({ ...session(), benchChampions })).toMatchObject({
        inChampSelect: true,
        myHeroId: '22',
        benchHeroIds: [],
        benchPayloadState: benchChampions === undefined ? 'missing' : 'invalid'
      })
    }
  )

  it('ignores malformed champion entries and never exposes raw session identity', () => {
    const snapshot = parseSession({
      ...session(),
      benchEnabled: 'true',
      summonerName: 'PRIVATE',
      myTeam: [null, { cellId: 1, championId: 22 }, { cellId: 2, championId: 0 }],
      benchChampions: [
        null,
        {},
        { championId: '99' },
        { championId: -1 },
        { championId: 1.5 },
        { championId: 99 }
      ]
    })
    expect(snapshot).toMatchObject({
      myHeroId: '22',
      benchEnabled: undefined,
      benchHeroIds: ['99']
    })
    expect(JSON.stringify(snapshot)).not.toContain('PRIVATE')
  })

  it('emits bench flag changes even with an unchanged roster and logs counts only', async () => {
    current = { ...session(), benchEnabled: true } as ReturnType<typeof session>
    watcher.start()
    await vi.advanceTimersByTimeAsync(0)
    const count = updates.length
    current = { ...session(), benchEnabled: false } as ReturnType<typeof session>
    send(current)
    await vi.advanceTimersByTimeAsync(0)
    expect(updates.length).toBeGreaterThan(count)
    expect(updates.at(-1)).toMatchObject({ benchEnabled: false, benchHeroIds: ['99'] })
    expect(mocks.log).toHaveBeenCalledWith(
      'LCU',
      expect.stringContaining('benchEnabled=false benchField=array benchCount=1')
    )
    expect(mocks.log.mock.calls.map((call) => call[1]).join(' ')).not.toMatch(
      /private|championId|summonerName|12345/
    )
  })
})

describe('LCU WS admission cache and ordered updates', () => {
  it.each([
    { queueId: 450, customGame: false },
    { queueId: 2400, customGame: true }
  ])(
    'does not cache the previous game rejection under a new selection ID: %j',
    async (previous) => {
      current = session(22, 100)
      flow = {
        phase,
        gameData: {
          gameId: 100,
          queue: { id: previous.queueId },
          isCustomGame: previous.customGame
        }
      }
      watcher.start()
      await vi.advanceTimersByTimeAsync(0)
      expect(updates.at(-1)).toMatchObject({
        gameId: '100',
        modeSupport: { status: 'unsupported' }
      })

      current = session(22, 200)
      send(current)
      await vi.advanceTimersByTimeAsync(0)
      expect(updates.at(-1)).toMatchObject({ gameId: '200', modeSupport: { status: 'unknown' } })
      flow = null
      current = session(99, 200)
      send(current)
      await vi.advanceTimersByTimeAsync(0)
      expect(updates.at(-1)).toMatchObject({
        gameId: '200',
        myHeroId: '99',
        modeSupport: { status: 'unknown' }
      })

      flow = { phase, gameData: { gameId: 200, queue: { id: 2400 }, isCustomGame: false } }
      await vi.advanceTimersByTimeAsync(600)
      expect(updates.at(-1)).toMatchObject({ gameId: '200', modeSupport: { status: 'supported' } })
      flow = null
      send(session(22, 200))
      await vi.advanceTimersByTimeAsync(0)
      expect(updates.at(-1)?.modeSupport?.status).toBe('supported')
    }
  )

  it('expires credentials and disconnects after two null phase GETs, then probes the new port', async () => {
    watcher.start()
    await vi.advanceTimersByTimeAsync(0)
    const oldSocket = mocks.sockets[0] as EventEmitter & { close: ReturnType<typeof vi.fn> }
    phase = null
    await vi.advanceTimersByTimeAsync(3500)
    expect(mocks.invalidate).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(3500)
    expect(mocks.invalidate).toHaveBeenCalledOnce()
    expect(oldSocket.close).toHaveBeenCalledOnce()
    expect(updates.at(-1)).toBeNull()
    mocks.credentials.mockResolvedValue({ ...creds, port: '23456' })
    phase = 'ChampSelect'
    await vi.advanceTimersByTimeAsync(3500)
    expect(mocks.sockets).toHaveLength(2)
    expect(updates.at(-1)?.modeSupport?.status).toBe('supported')
  })
  it('emits new hero/bench from WS synchronously before any GET can complete', async () => {
    watcher.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(updates.at(-1)?.modeSupport?.status).toBe('supported')
    send({ ...session(99), benchChampions: [{ championId: 22 }, { championId: 12 }] })
    expect(updates.at(-1)).toMatchObject({
      myHeroId: '99',
      benchHeroIds: ['22', '12'],
      modeSupport: { status: 'supported' }
    })
  })
  it('retains same-session mode for 120 seconds when both mode probes return null', async () => {
    watcher.start()
    await vi.advanceTimersByTimeAsync(0)
    flow = null
    lobby = null
    await vi.advanceTimersByTimeAsync(118000)
    expect(updates.at(-1)?.modeSupport?.status).toBe('supported')
    await vi.advanceTimersByTimeAsync(7000)
    expect(updates.at(-1)?.modeSupport?.status).toBe('unknown')
  })
  it('retains verified mode when a non-empty but incomplete flow response is returned', async () => {
    watcher.start()
    await vi.advanceTimersByTimeAsync(0)
    flow = { phase: 'ChampSelect', gameData: { gameId: 123, queue: { id: 0 }, isCustomGame: null } }
    lobby = null
    await vi.advanceTimersByTimeAsync(3500)
    expect(updates.at(-1)?.modeSupport?.status).toBe('supported')
  })
  it('uses the read-only lobby endpoint to recover a delayed queue 2400 champ-select session', async () => {
    flow = { phase: 'ReadyCheck', gameData: { gameId: 123, queue: { id: 0 }, isCustomGame: null } }
    lobby = {
      gameConfig: { queueId: 2400, isCustom: false },
      members: [{ summonerName: 'private' }]
    }
    watcher.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(updates.at(-1)?.modeSupport).toMatchObject({
      status: 'supported',
      reason: '已通过房间队列 2400 核验海克斯大乱斗'
    })
    const lobbyOptions = mocks.request.mock.calls
      .map((call) => call[0] as { method: string; path: string })
      .find((options) => options.path === '/lol-lobby/v2/lobby')
    expect(lobbyOptions).toMatchObject({ method: 'GET', path: '/lol-lobby/v2/lobby' })
  })
  it('keeps a valid champ-select session through a delayed Lobby phase instead of clearing the HUD state', async () => {
    phase = 'Lobby'
    flow = { phase: 'Matchmaking', gameData: { gameId: 123, queue: { id: 0 }, isCustomGame: null } }
    lobby = { gameConfig: { queueId: 2400, isCustom: false } }
    watcher.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(updates.at(-1)).toMatchObject({
      inChampSelect: true,
      modeSupport: { status: 'supported' }
    })
    expect(updates).not.toContain(null)
  })
  it('carries recent Lobby evidence into champ select when both live probes are temporarily empty', async () => {
    phase = 'ReadyCheck'
    current = null
    flow = { phase, gameData: { gameId: 123, queue: { id: 0 }, isCustomGame: null } }
    lobby = { gameConfig: { queueId: 2400, isCustom: false } }
    watcher.start()
    await vi.advanceTimersByTimeAsync(0)
    phase = 'ChampSelect'
    current = session()
    flow = { phase, gameData: { gameId: 123, queue: { id: 0 }, isCustomGame: null } }
    lobby = null
    await vi.advanceTimersByTimeAsync(3500)
    expect(updates.at(-1)?.modeSupport?.status).toBe('supported')
  })
  it('does not reuse an old game Lobby queue after flow evidence points to another game', async () => {
    phase = 'ReadyCheck'
    current = session(22, 123)
    flow = { phase, gameData: { gameId: 123, queue: { id: 0 }, isCustomGame: null } }
    lobby = { gameConfig: { queueId: 2400, isCustom: false } }
    watcher.start()
    await vi.advanceTimersByTimeAsync(0)
    expect(updates.at(-1)?.modeSupport?.status).toBe('supported')

    phase = 'ChampSelect'
    current = session(99, 124)
    flow = { phase: 'ReadyCheck', gameData: { gameId: 123, queue: { id: 0 }, isCustomGame: null } }
    lobby = null
    await vi.advanceTimersByTimeAsync(3500)

    expect(updates.at(-1)).toMatchObject({
      gameId: '124',
      myHeroId: '99',
      modeSupport: { status: 'unknown' }
    })
  })
  it.each(['InProgress', 'EndOfGame', 'None'])(
    'clears cached lobby evidence on %s',
    async (terminalPhase) => {
      phase = 'ReadyCheck'
      current = null
      flow = { phase, gameData: { gameId: 123, queue: { id: 0 }, isCustomGame: null } }
      lobby = { gameConfig: { queueId: 2400, isCustom: false } }
      watcher.start()
      await vi.advanceTimersByTimeAsync(0)
      phase = terminalPhase
      await vi.advanceTimersByTimeAsync(3500)
      phase = 'ChampSelect'
      current = session()
      flow = { phase, gameData: { gameId: 123, queue: { id: 0 }, isCustomGame: null } }
      lobby = null
      await vi.advanceTimersByTimeAsync(3500)
      expect(updates.at(-1)?.modeSupport?.status).toBe('unknown')
    }
  )
  it('clears cached lobby evidence when LCU credentials become invalid', async () => {
    phase = 'ReadyCheck'
    current = null
    flow = { phase, gameData: { gameId: 123, queue: { id: 0 }, isCustomGame: null } }
    lobby = { gameConfig: { queueId: 2400, isCustom: false } }
    watcher.start()
    await vi.advanceTimersByTimeAsync(0)
    mocks.credentials.mockResolvedValue(null)
    await vi.advanceTimersByTimeAsync(3500)
    mocks.credentials.mockResolvedValue(creds)
    phase = 'ChampSelect'
    current = session()
    lobby = null
    flow = { phase, gameData: { gameId: 123, queue: { id: 0 }, isCustomGame: null } }
    await vi.advanceTimersByTimeAsync(3500)
    expect(updates.at(-1)?.modeSupport?.status).toBe('unknown')
  })
  it('preserves verified champ-select mode when the same-port WebSocket reconnects', async () => {
    watcher.start()
    await vi.advanceTimersByTimeAsync(0)
    flow = null
    lobby = null
    mocks.sockets.at(-1)!.emit('error', new Error('temporary disconnect'))
    await vi.advanceTimersByTimeAsync(3500)
    expect(updates.at(-1)?.modeSupport?.status).toBe('supported')
  })
  it.each([0, 123])(
    'allows compatible event IDs (%s) but never a conflicting positive ID',
    async (id) => {
      watcher.start()
      await vi.advanceTimersByTimeAsync(0)
      send(session(99, id))
      expect(updates.at(-1)?.myHeroId).toBe('99')
      const count = updates.length
      send(session(12, 124))
      expect(updates).toHaveLength(count)
    }
  )
  it('clears cache on Delete and never resurrects a delayed old poll', async () => {
    watcher.start()
    await vi.advanceTimersByTimeAsync(0)
    send(null, 'Delete')
    expect(updates.at(-1)?.inChampSelect).toBe(false)
    flow = null
    send(session(99))
    expect(updates.at(-1)?.inChampSelect).toBe(false)
    await vi.advanceTimersByTimeAsync(0)
    expect(updates.at(-1)?.modeSupport?.status).not.toBe('supported')
  })
  it.each(['/lol-gameflow/v1/session', '/lol-lobby/v2/lobby'])(
    'does not resurrect a deleted selection while awaiting %s',
    async (delayedPath) => {
      watcher.start()
      await vi.advanceTimersByTimeAsync(0)
      const request = mocks.request.getMockImplementation()!
      let release: (() => void) | undefined
      flow = { phase, gameData: { gameId: 123, queue: { id: 2400 }, isCustomGame: null } }
      lobby = { gameConfig: { queueId: 2400, isCustom: false } }
      mocks.request.mockImplementation(
        (options: { path: string }, callback: (res: EventEmitter) => void) => {
          if (options.path !== delayedPath) return request(options, callback)
          return Object.assign(new EventEmitter(), {
            destroy: vi.fn(),
            end: () => {
              release = () => {
                const response = Object.assign(new EventEmitter(), {
                  statusCode: 200,
                  resume: vi.fn()
                })
                callback(response)
                response.emit(
                  'data',
                  Buffer.from(JSON.stringify(delayedPath.includes('/lol-lobby/') ? lobby : flow))
                )
                response.emit('end')
              }
            }
          })
        }
      )
      await vi.advanceTimersByTimeAsync(3500)
      expect(release).toBeDefined()
      send(null, 'Delete')
      const count = updates.length
      release!()
      await vi.advanceTimersByTimeAsync(0)
      expect(updates).toHaveLength(count)
      expect(updates.at(-1)?.inChampSelect).toBe(false)
    }
  )
  it('does not reuse supported cache over an explicitly conflicting queue', async () => {
    watcher.start()
    await vi.advanceTimersByTimeAsync(0)
    flow = { phase, gameData: { gameId: 123, queue: { id: 450 }, isCustomGame: false } }
    await vi.advanceTimersByTimeAsync(3500)
    expect(updates.at(-1)?.modeSupport?.status).toBe('unsupported')
  })
  it('does not mask an explicit conflicting lobby queue with the supported-mode cache', async () => {
    watcher.start()
    await vi.advanceTimersByTimeAsync(0)
    flow = { phase, gameData: { gameId: 123, queue: { id: 2400 }, isCustomGame: null } }
    lobby = { gameConfig: { queueId: 450, isCustom: false } }
    await vi.advanceTimersByTimeAsync(3500)
    expect(updates.at(-1)?.modeSupport?.status).toBe('unknown')
  })
  it('cannot overwrite an immediate WS hero with an older in-flight poll response', async () => {
    watcher.start()
    await vi.advanceTimersByTimeAsync(0)
    const request = mocks.request.getMockImplementation()!
    let release: (() => void) | undefined
    mocks.request.mockImplementation(
      (options: { path: string }, callback: (res: EventEmitter) => void) => {
        if (options.path !== '/lol-gameflow/v1/session') return request(options, callback)
        return Object.assign(new EventEmitter(), {
          destroy: vi.fn(),
          end: () => {
            release = () => {
              const res = Object.assign(new EventEmitter(), { statusCode: 200, resume: vi.fn() })
              callback(res)
              res.emit('data', Buffer.from(JSON.stringify(flow)))
              res.emit('end')
            }
          }
        })
      }
    )
    await vi.advanceTimersByTimeAsync(3500)
    expect(release).toBeDefined()
    send(session(99))
    expect(updates.at(-1)?.myHeroId).toBe('99')
    mocks.request.mockImplementation(request)
    release!()
    await vi.advanceTimersByTimeAsync(0)
    expect(updates.at(-1)?.myHeroId).toBe('99')
    expect(updates.slice(1).every((snap) => snap?.myHeroId !== '22')).toBe(true)
  })
  it.each([2400, 450])(
    'does not attach an old game queue %s to a new selection received mid-poll',
    async (queueId) => {
      watcher.start()
      await vi.advanceTimersByTimeAsync(0)
      const request = mocks.request.getMockImplementation()!
      const release: Array<() => void> = []
      mocks.request.mockImplementation(
        (options: { path: string }, callback: (res: EventEmitter) => void) => {
          if (options.path !== '/lol-gameflow/v1/session') return request(options, callback)
          return Object.assign(new EventEmitter(), {
            destroy: vi.fn(),
            end: () => {
              release.push(() => {
                const response = Object.assign(new EventEmitter(), {
                  statusCode: 200,
                  resume: vi.fn()
                })
                callback(response)
                response.emit(
                  'data',
                  Buffer.from(
                    JSON.stringify({
                      phase,
                      gameData: { gameId: 123, queue: { id: queueId }, isCustomGame: false }
                    })
                  )
                )
                response.emit('end')
              })
            }
          })
        }
      )
      await vi.advanceTimersByTimeAsync(3500)
      current = session(99, 124)
      send(current)
      release[0]()
      await vi.advanceTimersByTimeAsync(0)
      expect(updates.at(-1)).toMatchObject({
        gameId: '124',
        myHeroId: '99',
        modeSupport: { status: 'unknown' }
      })
    }
  )
  it('clears cached mode immediately on a WS phase leave and on lost credentials', async () => {
    watcher.start()
    await vi.advanceTimersByTimeAsync(0)
    mocks.sockets.at(-1)!.emit(
      'message',
      Buffer.from(
        JSON.stringify([
          8,
          '',
          {
            uri: '/lol-gameflow/v1/gameflow-phase',
            data: 'InProgress'
          }
        ])
      )
    )
    expect(updates.at(-1)).toBeNull()
    flow = null
    send(session(99))
    expect(updates.at(-1)).toBeNull()
    mocks.credentials.mockResolvedValue(null)
    await vi.advanceTimersByTimeAsync(3500)
    expect(updates.at(-1)).toBeNull()
  })
  it('supports the 8000ms collector read without changing the default 2000ms budget', async () => {
    await lcuReadOnlyGet(creds, '/history', 8000)
    expect(mocks.request.mock.calls.at(-1)?.[0]).toMatchObject({ method: 'GET', timeout: 8000 })
    await lcuReadOnlyGet(creds, '/phase')
    expect(mocks.request.mock.calls.at(-1)?.[0]).toMatchObject({ method: 'GET', timeout: 2000 })
  })
})
