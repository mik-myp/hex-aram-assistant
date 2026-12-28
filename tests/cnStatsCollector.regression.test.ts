import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CnStatsCollector } from '../src/main/data/cnStatsCollector'
import { DEFAULT_USER_PREFERENCES } from '../src/shared/configSchema'
import { rawCnMatch } from './helpers/cnStatsFixtures'

const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  vi.useRealTimers()
  for (const cleanup of cleanups.splice(0)) await cleanup()
})
async function setup(
  enabled = DEFAULT_USER_PREFERENCES.enableCnStatsContribution,
  networkBlocked?: () => boolean
) {
  const directory = await mkdtemp(join(tmpdir(), 'cn-collector-'))
  const prefs = {
    ...DEFAULT_USER_PREFERENCES,
    enableCnStatsContribution: enabled,
    cnStatsEndpoint: 'https://stats.example.com'
  }
  const read = vi.fn(async (_credentials: unknown, path: string): Promise<unknown> =>
    path.includes('current-summoner')
      ? {
          games: {
            games: [
              { gameId: 123, queueId: 2400 },
              { gameId: 123, queueId: 2400 }
            ]
          }
        }
      : rawCnMatch()
  )
  const fetcher = vi.fn<typeof fetch>(async (url) =>
    String(url).endsWith('/health')
      ? Response.json({ ok: true, ingestFeatures: [] })
      : Response.json({ ok: true, deduplicated: false })
  )
  const log = vi.fn()
  const collector = new CnStatsCollector({
    statePath: join(directory, 'cn-stats-state.json'),
    preferences: () => prefs,
    read,
    fetch: fetcher,
    log,
    networkBlocked
  })
  await collector.init()
  cleanups.push(async () => {
    collector.stop()
    await collector.flush()
    await rm(directory, { recursive: true, force: true })
  })
  return { collector, prefs, read, fetcher, log, directory }
}
const credentials = { port: '12345', token: 'PRIVATE-LCU-TOKEN' }
describe('anonymous collection, game-phase silence and cancellation', () => {
  it('respects explicit opt-out with zero fetch calls and zero match-history reads', async () => {
    const { collector, fetcher, read } = await setup(false)
    collector.onPhase('Lobby', credentials)
    await collector.flush()
    expect(DEFAULT_USER_PREFERENCES.enableCnStatsContribution).toBe(true)
    expect(fetcher).not.toHaveBeenCalled()
    expect(read).not.toHaveBeenCalled()
    expect(collector.state.value.installId).toBe('')
  })
  it('backfills ten, persists only sanitized preview, and deduplicates across restarts', async () => {
    const s = await setup()
    s.collector.onPhase('Lobby', credentials)
    await s.collector.flush()
    expect(s.read.mock.calls[0][1]).toContain('endIndex=10')
    expect(s.fetcher).toHaveBeenCalledTimes(2)
    const uploadCall = s.fetcher.mock.calls.find(([url]) =>
      String(url).endsWith('/matches/ingest')
    )!
    expect(uploadCall[1]?.method).toBe('POST')
    const upload = String(uploadCall[1]?.body)
    expect(upload).not.toMatch(
      /PRIVATE|summonerName|riotId|accountId|puuid|gameId|"gameCreation"|220013/i
    )
    expect(JSON.parse(upload).gameCreationBucket).toBe(
      Math.floor(rawCnMatch().gameCreation / 300_000)
    )
    expect(upload).not.toContain(String(rawCnMatch().gameCreation))
    expect(upload).not.toContain(String(rawCnMatch().gameId))
    const stored = await readFile(join(s.directory, 'cn-stats-state.json'), 'utf8')
    expect(stored).not.toMatch(/PRIVATE|puuid|gameId|220013/)
    expect(s.collector.state.value.lastPreviewMatch?.participants).toHaveLength(10)
    s.collector.stop()
    const another = new CnStatsCollector({
      statePath: join(s.directory, 'cn-stats-state.json'),
      preferences: () => s.prefs,
      read: s.read,
      fetch: s.fetcher,
      log: s.log
    })
    await another.init()
    another.onPhase('Lobby', credentials)
    await another.flush()
    another.stop()
    expect(s.fetcher).toHaveBeenCalledTimes(2)
  })
  it('delays end-of-match collection six seconds, and does no collection during InProgress', async () => {
    const s = await setup()
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    s.collector.onPhase('InProgress', credentials)
    const previous = { ...s.prefs }
    s.prefs.enableCnStatsContribution = true
    s.collector.preferencesChanged(previous)
    await s.collector.flush()
    expect(s.read).not.toHaveBeenCalled()
    s.collector.onPhase('EndOfGame', credentials)
    await vi.advanceTimersByTimeAsync(5999)
    expect(s.read).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    await s.collector.flush()
    expect(s.read.mock.calls[0][1]).toContain('endIndex=10')
  })
  it.each(['ChampSelect', 'InProgress', 'Reconnect'])(
    'pauses default-enabled reads and uploads during %s',
    async (phase) => {
      const s = await setup()
      s.collector.onPhase(phase, credentials)
      await s.collector.flush()
      expect(s.read).not.toHaveBeenCalled()
      expect(s.fetcher).not.toHaveBeenCalled()
    }
  )
  it.each(['', 'http://stats.example.com', 'https://stats.example.invalid', 'file:///private'])(
    'never reads history or uploads with an invalid endpoint (%s) even when enabled by default',
    async (endpoint) => {
      const s = await setup()
      s.prefs.cnStatsEndpoint = endpoint
      s.collector.onPhase('Lobby', credentials)
      await s.collector.flush()
      expect(s.read).not.toHaveBeenCalled()
      expect(s.fetcher).not.toHaveBeenCalled()
      expect(s.collector.state.value.installId).toBe('')
    }
  )
  it.each(['opt-out', 'InProgress'])(
    'cancels an awaited history read before an upload on %s',
    async (action) => {
      const s = await setup(true)
      let resolveHistory!: (value: unknown) => void
      s.read.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveHistory = resolve
          })
      )
      s.collector.onPhase('Lobby', credentials)
      await vi.waitFor(() => expect(resolveHistory).toBeDefined())
      if (action === 'opt-out') {
        const before = { ...s.prefs }
        s.prefs.enableCnStatsContribution = false
        s.collector.preferencesChanged(before)
      } else s.collector.onPhase('InProgress', credentials)
      resolveHistory({ games: { games: [{ gameId: 123, queueId: 2400 }] } })
      await s.collector.flush()
      expect(s.fetcher).not.toHaveBeenCalled()
    }
  )
  it('aborts an in-flight POST on opt-out and resets the anonymous installation when cleared', async () => {
    const s = await setup(true)
    s.fetcher.mockImplementation(async (url, init) =>
      String(url).endsWith('/health')
        ? Response.json({ ok: true, ingestFeatures: [] })
        : new Promise((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), {
              once: true
            })
          })
    )
    s.collector.onPhase('Lobby', credentials)
    await vi.waitFor(() => expect(s.fetcher).toHaveBeenCalledTimes(2))
    const uploadCall = s.fetcher.mock.calls.find(([url]) =>
      String(url).endsWith('/matches/ingest')
    )!
    const signal = uploadCall[1]?.signal
    const previous = { ...s.prefs }
    s.prefs.enableCnStatsContribution = false
    s.collector.preferencesChanged(previous)
    await s.collector.flush()
    expect(signal?.aborted).toBe(true)
    const temporary = join(s.directory, 'cn-stats-state.json.tmp')
    await writeFile(temporary, JSON.stringify(s.collector.state.value))
    await s.collector.clear()
    expect(s.collector.state.value).toMatchObject({
      installId: '',
      lastPreviewMatch: null,
      uploadedHashes: [],
      totalContributedMatches: 0
    })
    await expect(readFile(temporary)).rejects.toMatchObject({ code: 'ENOENT' })
  })
  it('logs once and stays silent on server failure', async () => {
    const s = await setup(true)
    s.fetcher.mockResolvedValue(new Response('', { status: 429 }))
    s.collector.onPhase('Lobby', credentials)
    await s.collector.flush()
    expect(s.log).toHaveBeenCalledTimes(1)
    expect(s.collector.state.value.uploadedHashes).toEqual([])
    expect(s.collector.state.value.lastPreviewMatch).not.toBeNull()
  })
  it('does not cache capabilities when an in-flight health probe is cancelled', async () => {
    const s = await setup(true)
    let firstProbe = true
    s.fetcher.mockImplementation(async (url, init) => {
      if (String(url).endsWith('/health')) {
        if (firstProbe) {
          firstProbe = false
          await new Promise<void>((resolve) =>
            init?.signal?.addEventListener('abort', () => resolve(), { once: true })
          )
        }
        return Response.json({ ok: true, ingestFeatures: [] })
      }
      return Response.json({ ok: true, deduplicated: false })
    })
    s.collector.onPhase('Lobby', credentials)
    await vi.waitFor(() =>
      expect(s.fetcher.mock.calls.some(([url]) => String(url).endsWith('/health'))).toBe(true)
    )
    const firstHealthCall = s.fetcher.mock.calls.find(([url]) => String(url).endsWith('/health'))!
    s.collector.onPhase('InProgress', credentials)
    await s.collector.flush()
    expect(firstHealthCall[1]?.signal?.aborted).toBe(true)
    s.collector.onPhase('Lobby', credentials)
    await s.collector.flush()
    expect(s.fetcher.mock.calls.filter(([url]) => String(url).endsWith('/health'))).toHaveLength(2)
  })
  it('cancels an unsuccessful health response body before falling back to legacy features', async () => {
    const s = await setup(true)
    const healthResponse = new Response('unavailable', { status: 503 })
    const cancelBody = vi.spyOn(healthResponse.body!, 'cancel')
    s.fetcher.mockImplementation(async (url) =>
      String(url).endsWith('/health')
        ? healthResponse
        : Response.json({ ok: true, deduplicated: false })
    )
    s.collector.onPhase('Lobby', credentials)
    await s.collector.flush()
    expect(cancelBody).toHaveBeenCalledOnce()
    expect(s.collector.state.value.totalContributedMatches).toBe(1)
  })
  it('logs a bounded timeout category without including network or identity details', async () => {
    const s = await setup(true)
    s.fetcher.mockRejectedValue(new DOMException('request exceeded deadline', 'TimeoutError'))
    s.collector.onPhase('Lobby', credentials)
    await s.collector.flush()
    expect(s.log).toHaveBeenCalledWith('timeout')
    expect(JSON.stringify(s.log.mock.calls)).not.toMatch(/PRIVATE|12345|deadline/)
  })
})

describe('history delays, bounded retries and manual scan', () => {
  it.each(['EndOfGame', 'Lobby', 'None'])(
    'retains a blocked settlement until %s, then scans at six and fifteen seconds',
    async (phase) => {
      let blocked = true
      const s = await setup(true, () => blocked)
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
      s.read.mockResolvedValueOnce({ games: { games: [] } })
      s.collector.onPhase('InProgress', credentials)
      s.collector.onPhase('EndOfGame', credentials)
      expect(vi.getTimerCount()).toBe(0)
      await vi.advanceTimersByTimeAsync(60_000)
      expect(s.read).not.toHaveBeenCalled()
      expect(s.fetcher).not.toHaveBeenCalled()
      blocked = false
      s.collector.onPhase(phase, credentials)
      expect(vi.getTimerCount()).toBe(1)
      await vi.advanceTimersByTimeAsync(5999)
      expect(s.read).not.toHaveBeenCalled()
      await vi.advanceTimersByTimeAsync(1)
      await s.collector.flush()
      expect(s.read).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(14_999)
      expect(s.read).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(1)
      await s.collector.flush()
      expect(s.collector.state.value.totalContributedMatches).toBe(1)
      expect(s.fetcher).toHaveBeenCalledTimes(2)
    }
  )
  it('automatically rescans the new endpoint after the old upload finishes aborting', async () => {
    const s = await setup(true)
    let finishAbort!: () => void
    s.fetcher.mockImplementation(async (url, init) => {
      if (String(url).endsWith('/health')) return Response.json({ ok: true, ingestFeatures: [] })
      if (String(url).startsWith('https://stats.example.com'))
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => {
              finishAbort = () => reject(new DOMException('Upload aborted', 'AbortError'))
            },
            { once: true }
          )
        })
      return Response.json({ ok: true, deduplicated: false })
    })
    s.collector.onPhase('Lobby', credentials)
    await vi.waitFor(() => expect(s.fetcher).toHaveBeenCalledTimes(2))
    const previousRun = s.collector.flush(),
      previous = { ...s.prefs }
    s.prefs.cnStatsEndpoint = 'https://new-stats.example.com'
    s.collector.preferencesChanged(previous)
    const previousUpload = s.fetcher.mock.calls.find(
      ([url]) =>
        String(url).startsWith('https://stats.example.com') &&
        String(url).endsWith('/matches/ingest')
    )!
    expect(previousUpload[1]?.signal?.aborted).toBe(true)
    expect(s.fetcher).toHaveBeenCalledTimes(2)
    finishAbort()
    await previousRun
    await vi.waitFor(() => expect(s.collector.state.value.totalContributedMatches).toBe(1))
    expect(s.fetcher.mock.calls.map(([url]) => url)).toEqual([
      'https://stats.example.com/api/v1/health',
      'https://stats.example.com/api/v1/matches/ingest',
      'https://new-stats.example.com/api/v1/health',
      'https://new-stats.example.com/api/v1/matches/ingest'
    ])
    expect(
      s.read.mock.calls.filter(([, path]) => path.includes('/current-summoner/matches'))
    ).toHaveLength(2)
    expect(s.log).not.toHaveBeenCalledWith('aborted')
  })
  it('retains pending work after history-null and retries after twenty seconds', async () => {
    const s = await setup(true)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    s.read.mockResolvedValueOnce(null)
    s.collector.onPhase('Lobby', credentials)
    await s.collector.flush()
    expect(s.log).toHaveBeenCalledWith('history-null')
    expect(s.fetcher).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(20000)
    await s.collector.flush()
    expect(s.collector.state.value.totalContributedMatches).toBe(1)
  })
  it('stops scheduling after two retries even when LCU repeats the same safe phase', async () => {
    const s = await setup(true)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    s.read.mockResolvedValue(null)
    s.collector.onPhase('Lobby', credentials)
    await s.collector.flush()
    for (let i = 0; i < 2; i++) {
      await vi.advanceTimersByTimeAsync(20000)
      await s.collector.flush()
    }
    expect(s.read).toHaveBeenCalledTimes(3)
    s.collector.onPhase('Lobby', credentials)
    await vi.advanceTimersByTimeAsync(60000)
    await s.collector.flush()
    expect(s.read).toHaveBeenCalledTimes(3)
    expect(s.log.mock.calls.flat().join(' ')).not.toMatch(/PRIVATE|12345|token/)
  })
  it('rescans fifteen seconds after the first empty six-second settlement scan', async () => {
    const s = await setup(true)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    s.read.mockResolvedValueOnce({ games: { games: [] } })
    s.collector.onPhase('InProgress', credentials)
    s.collector.onPhase('EndOfGame', credentials)
    await vi.advanceTimersByTimeAsync(6000)
    await s.collector.flush()
    expect(s.read).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(14999)
    expect(s.read).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    await s.collector.flush()
    expect(s.collector.state.value.totalContributedMatches).toBe(1)
  })
  it('cancels delayed settlement work when a new game begins', async () => {
    const s = await setup(true)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    s.read.mockResolvedValueOnce({ games: { games: [] } })
    s.collector.onPhase('InProgress', credentials)
    s.collector.onPhase('EndOfGame', credentials)
    await vi.advanceTimersByTimeAsync(6000)
    await s.collector.flush()
    s.collector.onPhase('InProgress', credentials)
    await vi.advanceTimersByTimeAsync(60000)
    expect(s.read).toHaveBeenCalledTimes(1)
    expect(s.fetcher).not.toHaveBeenCalled()
  })
  it('provides explicit manual results and refuses opt-out or in-game scans', async () => {
    const s = await setup(true)
    s.collector.onPhase('InProgress', credentials)
    expect((await s.collector.triggerManualFlush()).message).toContain('非局内')
    s.collector.onPhase(null, null)
    expect((await s.collector.triggerManualFlush()).message).toContain('未检测到')
    s.collector.onPhase('Lobby', credentials)
    await s.collector.flush()
    expect((await s.collector.triggerManualFlush()).message).toContain('全部同步')
    const previous = { ...s.prefs }
    s.prefs.enableCnStatsContribution = false
    s.collector.preferencesChanged(previous)
    const count = s.read.mock.calls.length
    await s.collector.triggerManualFlush()
    expect(s.read).toHaveBeenCalledTimes(count)
  })
  it('records sanitized skill-timeline diagnostics when CN game-timelines return empty or non-NORMAL events', async () => {
    const s = await setup(true)
    s.fetcher.mockImplementation(async (url) =>
      String(url).endsWith('/health')
        ? Response.json({ ok: true, ingestFeatures: ['skillOrder'] })
        : Response.json({ ok: true, deduplicated: false })
    )
    s.read.mockImplementation(async (_credentials, path) => {
      if (path.includes('current-summoner')) {
        return { games: { games: [{ gameId: rawCnMatch().gameId, queueId: 2400 }] } }
      }
      if (path.includes('game-timelines')) {
        return {
          frames: [
            {
              events: [
                {
                  type: 'SKILL_LEVEL_UP',
                  levelUpType: 'AUTO',
                  participantId: 1,
                  skillSlot: 1,
                  timestamp: 1000
                }
              ]
            }
          ]
        }
      }
      return rawCnMatch()
    })
    s.collector.onPhase('Lobby', credentials)
    await s.collector.flush()
    expect(s.collector.getSkillTimelineDiagnostic()).toBe(
      'status=no-skill-events frames=1 events=1 skillEvents=1 matched=0/10 lut=AUTO types=SKILL_LEVEL_UP'
    )
    expect(s.log).toHaveBeenCalledWith(
      'skill-timeline status=no-skill-events frames=1 events=1 skillEvents=1 matched=0/10 lut=AUTO types=SKILL_LEVEL_UP'
    )
    expect(JSON.stringify(s.log.mock.calls)).not.toMatch(/987654321|PRIVATE|12345/)
  })
})
