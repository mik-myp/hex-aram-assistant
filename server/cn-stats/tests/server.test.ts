import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, it, mock } from 'node:test'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gunzipSync } from 'node:zlib'
import { aggregate } from '../src/aggregator.ts'
import { ingest, latestPatches, openDatabase } from '../src/db.ts'
import { RateLimiter } from '../src/rateLimiter.ts'
import { createCnStatsServer } from '../src/server.ts'
import { matchHash, validateMatch } from '../src/validator.ts'
import { clientId, fixture } from './fixtures.ts'

let directory: string, base: string, service: ReturnType<typeof createCnStatsServer>
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'cn-server-'))
  service = createCnStatsServer({ host: '127.0.0.1', port: 0, dbPath: join(directory, 'matches.db'),
    outDir: join(directory, 'stats'), trustProxy: true, aggregateIntervalMs: 1_800_000 })
  await new Promise<void>(resolve => service.server.listen(0, '127.0.0.1', resolve))
  const address = service.server.address()
  assert(address && typeof address !== 'string')
  base = `http://127.0.0.1:${address.port}`
})
afterEach(async () => { await service.close(); await rm(directory, { recursive: true, force: true }) })
function post(payload: unknown, ip = '192.0.2.1', client = clientId) {
  return fetch(`${base}/api/v1/matches/ingest`, { method: 'POST', headers: { 'Content-Type': 'application/json',
    'X-HexBuddy-Client': client, 'X-Real-IP': ip }, body: JSON.stringify(payload) })
}
describe('isolated CN stats HTTP, SQLite, quotas and aggregation', () => {
  it('inserts once, returns idempotent duplicates across player perspectives, and persists WAL counts', async () => {
    const match = fixture()
    const first = await post(match)
    assert.equal(first.status, 200)
    assert.deepEqual(await first.json(), { ok: true, deduplicated: false })
    match.participants.reverse()
    const second = await post(match)
    assert.deepEqual(await second.json(), { ok: true, deduplicated: true })
    assert.equal(service.db.prepare('SELECT count(*) n FROM matches').get()?.n, 1)
    assert.equal(service.db.prepare('SELECT count FROM client_quota').get()?.count, 1)
    assert.equal(service.db.prepare('PRAGMA journal_mode').get()?.journal_mode, 'wal')
    const disk = openDatabase(join(directory, 'matches.db'))
    assert.equal(disk.prepare('SELECT count(*) n FROM matches').get()?.n, 1)
    disk.close()
  })
  for (const mode of ['allWin', 'splitTeam', 'duplicateHero', 'wrongQueue', 'noAugments', 'badId', 'slots', 'duration',
    'fraction', 'patch', 'hash', 'extraPII', 'extraParticipantPII', 'creation', 'count', 'duplicateAugment']) {
    it(`rejects poisoning: ${mode}`, async () => {
      const match = fixture()
      if (mode === 'allWin') for (const p of match.participants) p.win = true
      if (mode === 'splitTeam') { match.participants[0].win = false; match.participants[5].win = true }
      if (mode === 'duplicateHero') match.participants[0].championId = match.participants[1].championId
      if (mode === 'wrongQueue') Object.assign(match, { queueId: 450 })
      if (mode === 'noAugments') for (const p of match.participants) p.augments = []
      if (mode === 'badId') match.participants[0].items[0] = '99999999'
      if (mode === 'slots') match.participants[0].items = Array(7).fill('3031')
      if (mode === 'duration') match.gameDurationSec = 299
      if (mode === 'fraction') match.gameDurationSec = 300.5
      if (mode === 'patch') match.patch = '16.23.1'
      if (mode === 'extraPII') Object.assign(match, { gameId: 'PRIVATE' })
      if (mode === 'extraParticipantPII') Object.assign(match.participants[0], { puuid: 'PRIVATE' })
      if (mode === 'creation') match.gameCreationBucket = 0
      if (mode === 'count') match.participants.pop()
      if (mode === 'duplicateAugment') match.participants[0].augments = ['1048', '1048']
      match.matchHash = mode === 'hash' ? '0'.repeat(64) : matchHash(match)
      assert.equal((await post(match)).status, 400)
      assert.equal(service.db.prepare('SELECT count(*) n FROM matches').get()?.n, 0)
    })
  }
  it('rejects content-length and streamed bodies above 16KB with 413', async () => {
    assert.equal((await post({ padding: 'x'.repeat(16 * 1024) })).status, 413)
    const status = await new Promise<number>(resolve => {
      const req = request(`${base}/api/v1/matches/ingest`, { method: 'POST', headers: {
        'Content-Type': 'application/json', 'X-HexBuddy-Client': clientId } }, res => { res.resume(); resolve(res.statusCode ?? 0) })
      req.write('x'.repeat(10_000)); req.end('x'.repeat(10_000))
    })
    assert.equal(status, 413)
  })
  it('enforces the sliding IP window and only accepts proxy headers when explicitly trusted', async () => {
    for (let i = 0; i < 30; i++) assert.equal((await post(fixture(), '192.0.2.4', randomUUID())).status, 200)
    assert.equal((await post(fixture(31), '192.0.2.4', randomUUID())).status, 429)
    assert.equal((await post(fixture(32), '192.0.2.5')).status, 200)
    const limiter = new RateLimiter()
    for (let i = 0; i < 30; i++) assert.equal(limiter.allow('same', 100), true)
    assert.equal(limiter.allow('same', 3_600_099), false)
    assert.equal(limiter.allow('same', 3_600_100), true)
    const local = createCnStatsServer({ host: '127.0.0.1', port: 0, dbPath: join(directory, 'untrusted.db'),
      outDir: join(directory, 'unused'), trustProxy: false, aggregateIntervalMs: 1_800_000 })
    try {
      await new Promise<void>(resolve => local.server.listen(0, '127.0.0.1', resolve))
      const addr = local.server.address(); assert(addr && typeof addr !== 'string')
      for (let i = 0; i < 31; i++) {
        const response: Awaited<ReturnType<typeof fetch>> = await fetch(`http://127.0.0.1:${addr.port}/api/v1/matches/ingest`, { method: 'POST', headers: {
          'Content-Type': 'application/json', 'X-HexBuddy-Client': clientId, 'X-Real-IP': `192.0.2.${i + 1}` }, body: JSON.stringify(fixture()) })
        assert.equal(response.status, i < 30 ? 200 : 429)
      }
    } finally { await local.close() }
  })
  it('persists a 40-match daily client quota across IPs; duplicates cost no quota and the next day resets it', async () => {
    for (let i = 0; i < 40; i++) assert.equal((await post(fixture(i), `192.0.2.${i + 1}`)).status, 200)
    assert.equal((await post(fixture(40), '192.0.2.100')).status, 429)
    assert.deepEqual(await (await post(fixture(), '192.0.2.101')).json(), { ok: true, deduplicated: true })
    assert.equal(service.db.prepare('SELECT count FROM client_quota').get()?.count, 40)
    assert.equal(ingest(service.db, fixture(41), clientId, Date.now() + 86_400_000), 'inserted')
  })
  it('CN-P1-1 keeps equipment statistics across a catalog patch mismatch and warns only once', async () => {
    for (let i = 0; i < 6; i++) ingest(service.db, fixture(i, '16.24'), clientId)
    const warn = mock.method(console, 'warn', () => {})
    try {
      for (let run = 0; run < 2; run++) {
        await service.runAggregation()
        const overlay = JSON.parse(await readFile(join(directory, 'stats/16.24/cn-overlay.json'), 'utf8'))
        assert.equal(overlay.patch, '16.24')
        assert.deepEqual(overlay.heroBoots['22'], [['3006', 6, 6]])
        assert(overlay.heroItems['22'].some((row: string[]) => row[0] === '3031'))
        assert(overlay.coreBuilds['22'].some((row: { items: string[]; games: number }) =>
          row.games === 6 && row.items.length === 3 && row.items.includes('3031')))
      }
      assert.equal(warn.mock.callCount(), 1)
      assert.match(String(warn.mock.calls[0].arguments[0]), /item-catalog\.json/)
      assert(!/client|participants|payload|12345678/.test(JSON.stringify(warn.mock.calls)))
    } finally { warn.mock.restore() }
  })
  it('aggregates all dimensions, excludes components/boots from cores, prunes to the latest three numeric patches', async () => {
    for (let i = 0; i < 30; i++) assert.equal(ingest(service.db, fixture(i), clientId), 'inserted')
    for (const patch of ['16.9', '16.10', '16.22']) ingest(service.db, fixture(100, patch), clientId)
    await mkdir(join(directory, 'stats/16.9'), { recursive: true })
    await service.runAggregation()
    const overlay = JSON.parse(await readFile(join(directory, 'stats/16.23/cn-overlay.json'), 'utf8'))
    assert.equal(overlay.matchesCount, 30)
    assert.equal(overlay.playerSamples, 300)
    assert.deepEqual(overlay.heroAugmentStages['22']['1'], [['1048', 30, 30]])
    assert(overlay.heroAugmentCombos['22'].some((row: { games: number }) => row.games === 30))
    assert.deepEqual(overlay.heroBoots['22'], [['3006', 30, 30]])
    assert(!overlay.heroItems['22'].some((row: string[]) => row[0] === '1036' || row[0] === '3006'))
    assert(overlay.coreBuilds['22'].every((row: { items: string[] }) => row.items.length === 3 && !row.items.includes('3006')))
    assert.deepEqual(latestPatches(service.db), ['16.23', '16.22', '16.10'])
    assert.deepEqual(service.db.prepare('SELECT DISTINCT patch FROM matches ORDER BY patch').all().map(row => row.patch),
      ['16.10', '16.22', '16.23'])
    const low = await aggregate(service.db, join(directory, 'stats'))
    assert.equal(low?.patch, '16.23')
    assert.equal((await readdir(join(directory, 'stats'))).includes('16.9'), false)
    assert.equal((await readdir(join(directory, 'stats'))).some(name => name.endsWith('.tmp')), false)
    const current = JSON.parse(await readFile(join(directory, 'stats/latest.json'), 'utf8'))
    assert.equal(current.generatedAt, low?.generatedAt)
    assert.deepEqual(JSON.parse(gunzipSync(await readFile(join(directory, 'stats/latest.json.gz'))).toString()), current)
  })
  it('filters pairs below five samples and provides JSON with ETag, 304, gzip, and no private fields in health', async () => {
    ingest(service.db, fixture(), clientId)
    await aggregate(service.db, join(directory, 'stats'))
    const overlay = JSON.parse(await readFile(join(directory, 'stats/latest.json'), 'utf8'))
    assert.deepEqual(overlay.heroAugmentCombos, {})
    assert.deepEqual(overlay.coreBuilds, {})
    const first = await fetch(`${base}/api/v1/stats/latest.json`, { headers: { 'Accept-Encoding': 'identity' } })
    assert.equal(first.status, 200)
    assert.match(first.headers.get('cache-control') ?? '', /max-age=1800/)
    const etag = first.headers.get('etag'); assert(etag)
    assert.equal((await fetch(`${base}/api/v1/stats/latest.json`, { headers: { 'If-None-Match': etag, 'Accept-Encoding': 'identity' } })).status, 304)
    const compressed = await fetch(`${base}/api/v1/stats/latest.json`, { headers: { 'Accept-Encoding': 'gzip' } })
    assert.equal(compressed.headers.get('content-encoding'), 'gzip')
    assert.equal((await compressed.json()).matchesCount, 1)
    const health = await (await fetch(`${base}/api/v1/health`)).text()
    assert(!/client|192\.|participants|payload/.test(health))
    assert.equal((await fetch(`${base}/api/v1/stats/%2e%2e/matches.db`)).status, 404)
    assert(validateMatch(fixture()))
  })
  it('publishes a consistent snapshot in cooperative batches without blocking health responses', async () => {
    for (let i = 0; i < 250; i++) ingest(service.db, fixture(i), randomUUID())
    const work = service.runAggregation()
    assert.equal(service.runAggregation(), work)
    // A new ingest after the aggregation starts must wait for the next snapshot.
    ingest(service.db, fixture(500), randomUUID())
    assert.equal((await fetch(`${base}/api/v1/health`)).status, 200)
    await work
    const snapshot = await (await fetch(`${base}/api/v1/stats/latest.json`)).json()
    assert.equal(snapshot.matchesCount, 250)
    assert.equal(service.db.prepare('SELECT count(*) n FROM matches').get()?.n, 251)
  })
  it('CN-P1-1 prunes with the writer after the readonly snapshot, preserving a newer patch ingested mid-run', async () => {
    for (const patch of ['16.9', '16.10', '16.22', '16.23']) {
      for (let i = 0; i < 100; i++) ingest(service.db, fixture(i, patch), randomUUID())
    }
    const work = service.runAggregation()
    ingest(service.db, fixture(500, '16.24'), randomUUID())
    await work
    assert.deepEqual(latestPatches(service.db), ['16.24', '16.23', '16.22'])
    assert.deepEqual(service.db.prepare('SELECT DISTINCT patch FROM matches ORDER BY patch').all().map(row => row.patch),
      ['16.22', '16.23', '16.24'])
    await service.runAggregation()
    const entries = await readdir(join(directory, 'stats'))
    assert(!entries.includes('16.9'))
    assert(!entries.includes('16.10'))
    assert(entries.includes('16.24'))
  })
  it('retains the previous JSON and gzip snapshot and removes temporary fragments when aggregation is cancelled', async () => {
    ingest(service.db, fixture(), clientId)
    await aggregate(service.db, join(directory, 'stats'))
    const previous = await readFile(join(directory, 'stats/latest.json'))
    const compressed = await readFile(join(directory, 'stats/latest.json.gz'))
    ingest(service.db, fixture(1), clientId)
    await assert.rejects(aggregate(service.db, join(directory, 'stats'), () => true), /cancelled/)
    assert.deepEqual(await readFile(join(directory, 'stats/latest.json')), previous)
    assert.deepEqual(await readFile(join(directory, 'stats/latest.json.gz')), compressed)
    assert.deepEqual((await readdir(join(directory, 'stats/16.23'))).sort(), ['cn-overlay.json', 'cn-overlay.json.gz'])
  })
})
