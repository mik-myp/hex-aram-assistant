import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CnStatsCollector } from '../src/main/data/cnStatsCollector'
import { DEFAULT_USER_PREFERENCES } from '../src/shared/configSchema'
import { rawCnMatch } from './helpers/cnStatsFixtures'

const cleanups: Array<() => Promise<void>> = []
afterEach(async () => { vi.useRealTimers(); for (const cleanup of cleanups.splice(0)) await cleanup() })
async function setup(enabled = false) {
  const directory = await mkdtemp(join(tmpdir(), 'cn-collector-'))
  const prefs = { ...DEFAULT_USER_PREFERENCES, enableCnStatsContribution: enabled, cnStatsEndpoint: 'https://stats.example.com' }
  const read = vi.fn(async (_credentials: unknown, path: string): Promise<unknown> => path.includes('current-summoner') ?
    { games: { games: [{ gameId: 123, queueId: 2400 }, { gameId: 123, queueId: 2400 }] } } : rawCnMatch())
  const fetcher = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ ok: true, deduplicated: false })))
  const log = vi.fn()
  const collector = new CnStatsCollector({ statePath: join(directory, 'cn-stats-state.json'), preferences: () => prefs,
    read, fetch: fetcher, log })
  await collector.init()
  cleanups.push(async () => { collector.stop(); await collector.flush(); await rm(directory, { recursive: true, force: true }) })
  return { collector, prefs, read, fetcher, log, directory }
}
const credentials = { port: '12345', token: 'PRIVATE-LCU-TOKEN' }
describe('opt-in collection, game-phase silence and cancellation', () => {
  it('defaults to zero fetch calls and zero match-history reads', async () => {
    const { collector, fetcher, read } = await setup()
    collector.onPhase('Lobby', credentials)
    await collector.flush()
    expect(DEFAULT_USER_PREFERENCES.enableCnStatsContribution).toBe(false)
    expect(fetcher).not.toHaveBeenCalled()
    expect(read).not.toHaveBeenCalled()
    expect(collector.state.value.installId).toBe('')
  })
  it('backfills ten, persists only sanitized preview, and deduplicates across restarts', async () => {
    const s = await setup(true)
    s.collector.onPhase('Lobby', credentials)
    await s.collector.flush()
    expect(s.read.mock.calls[0][1]).toContain('endIndex=10')
    expect(s.fetcher).toHaveBeenCalledTimes(1)
    expect(s.fetcher.mock.calls[0][1]?.method).toBe('POST')
    const stored = await readFile(join(s.directory, 'cn-stats-state.json'), 'utf8')
    expect(stored).not.toMatch(/PRIVATE|puuid|gameId|220013/)
    expect(s.collector.state.value.lastPreviewMatch?.participants).toHaveLength(10)
    s.collector.stop()
    const another = new CnStatsCollector({ statePath: join(s.directory, 'cn-stats-state.json'), preferences: () => s.prefs,
      read: s.read, fetch: s.fetcher, log: s.log })
    await another.init(); another.onPhase('Lobby', credentials); await another.flush(); another.stop()
    expect(s.fetcher).toHaveBeenCalledTimes(1)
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
  it.each(['opt-out', 'InProgress'])('cancels an awaited history read before an upload on %s', async action => {
    const s = await setup(true)
    let resolveHistory!: (value: unknown) => void
    s.read.mockImplementationOnce(() => new Promise(resolve => { resolveHistory = resolve }))
    s.collector.onPhase('Lobby', credentials)
    await vi.waitFor(() => expect(resolveHistory).toBeDefined())
    if (action === 'opt-out') {
      const before = { ...s.prefs }; s.prefs.enableCnStatsContribution = false; s.collector.preferencesChanged(before)
    } else s.collector.onPhase('InProgress', credentials)
    resolveHistory({ games: { games: [{ gameId: 123, queueId: 2400 }] } })
    await s.collector.flush()
    expect(s.fetcher).not.toHaveBeenCalled()
  })
  it('aborts an in-flight POST on opt-out and resets the anonymous installation when cleared', async () => {
    const s = await setup(true)
    s.fetcher.mockImplementationOnce(async (_url, init) => new Promise((_resolve, reject) => {
      init?.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true })
    }))
    s.collector.onPhase('Lobby', credentials)
    await vi.waitFor(() => expect(s.fetcher).toHaveBeenCalledTimes(1))
    const signal = s.fetcher.mock.calls[0][1]?.signal
    const previous = { ...s.prefs }; s.prefs.enableCnStatsContribution = false; s.collector.preferencesChanged(previous)
    await s.collector.flush()
    expect(signal?.aborted).toBe(true)
    const temporary = join(s.directory, 'cn-stats-state.json.tmp')
    await writeFile(temporary, JSON.stringify(s.collector.state.value))
    await s.collector.clear()
    expect(s.collector.state.value).toMatchObject({ installId: '', lastPreviewMatch: null, uploadedHashes: [], totalContributedMatches: 0 })
    await expect(readFile(temporary)).rejects.toMatchObject({ code: 'ENOENT' })
  })
  it('logs once and stays silent on server failure', async () => {
    const s = await setup(true)
    s.fetcher.mockResolvedValue(new Response('', { status: 429 }))
    s.collector.onPhase('Lobby', credentials); await s.collector.flush()
    expect(s.log).toHaveBeenCalledTimes(1)
    expect(s.collector.state.value.uploadedHashes).toEqual([])
    expect(s.collector.state.value.lastPreviewMatch).not.toBeNull()
  })
})
