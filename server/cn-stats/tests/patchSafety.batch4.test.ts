import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { it } from 'node:test'
import { aggregate } from '../src/aggregator.ts'
import { ingest, latestPatches, openDatabase, pruneOldMatches } from '../src/db.ts'
import { isAcceptedPatch, validateMatch } from '../src/validator.ts'
import { fixture } from './fixtures.ts'

it('admits only canonical nearby versions against an injected reference, including season rollover', () => {
  assert(isAcceptedPatch('26.6', '26.6'))
  assert.equal(isAcceptedPatch('99.1', '26.6'), false)
  for (const patch of ['26.4', '26.5', '26.6', '26.7'])
    assert(validateMatch(fixture(0, patch), '26.6'), patch)
  for (const patch of [
    '99.1',
    '99.2',
    '99.3',
    '50.1',
    '26.3',
    '26.8',
    '25.24',
    '27.1',
    '26.06',
    '26.00',
    '00.1',
    '09.1'
  ])
    assert.equal(validateMatch(fixture(0, patch), '26.6'), null, patch)
  for (const patch of ['26.18', '26.20', '26.21', '27.1', '27.2'])
    assert(validateMatch(fixture(0, patch), '26.20'), patch)
  for (const patch of ['26.17', '26.22', '27.0', '27.3', '28.1'])
    assert.equal(validateMatch(fixture(0, patch), '26.20'), null, patch)
  for (const patch of ['26.0', '26.1', '26.2'])
    assert(validateMatch(fixture(0, patch), '26.1'), patch)
  assert.equal(validateMatch(fixture(0, '26.6'), '26.06'), null)
})

function addMatches(
  db: ReturnType<typeof openDatabase>,
  patch: string,
  count: number,
  start = 0
): void {
  for (let i = start; i < start + count; i++)
    assert.equal(ingest(db, fixture(i, patch), randomUUID()), 'inserted')
}

it('deduplicates numeric versions without publishing legacy leading-zero aliases', () => {
  const db = openDatabase(':memory:')
  try {
    for (const patch of ['16.09', '16.9', '16.10', '16.8']) addMatches(db, patch, 40)
    assert.deepEqual(latestPatches(db), ['16.10', '16.9', '16.8'])
    assert.equal(pruneOldMatches(db), 0)
    assert.equal(db.prepare('SELECT count(*) n FROM matches WHERE patch=?').get('16.9')?.n, 40)
  } finally {
    db.close()
  }
})

it('protects three real sample pools from low-sample nearby versions and legacy forged future rows during publication and pruning', async () => {
  const db = openDatabase(':memory:'),
    directory = await mkdtemp(join(tmpdir(), 'cn-patch-safety-'))
  try {
    addMatches(db, '16.21', 40)
    addMatches(db, '16.22', 60)
    addMatches(db, '16.23', 80)
    for (const patch of ['16.24', '17.1', '17.2', '99.1', '99.2']) addMatches(db, patch, 1)
    addMatches(db, '99.3', 35)
    assert.deepEqual(latestPatches(db), ['16.23', '16.22', '16.21'])
    await aggregate(db, directory)
    const index = JSON.parse(await readFile(join(directory, 'index.json'), 'utf8'))
    assert.equal(index.activePatch, '16.23')
    assert.equal(index.latestPatch, '16.23')
    assert.equal(index.totalMatchesCount, 180)
    assert.deepEqual(
      index.patches.map((row: { patch: string }) => row.patch),
      ['16.23', '16.22', '16.21']
    )
    assert.equal(pruneOldMatches(db), 0)
    assert.equal(db.prepare('SELECT count(*) n FROM matches').get()?.n, 220)
    assert.equal(db.prepare('SELECT count(*) n FROM matches WHERE patch=?').get('16.23')?.n, 80)
  } finally {
    db.close()
    await rm(directory, { recursive: true, force: true })
  }
})

it('requires three qualified retained versions before deletion and preserves a newer accumulating patch', () => {
  const db = openDatabase(':memory:')
  try {
    addMatches(db, '16.19', 10)
    addMatches(db, '16.20', 30)
    addMatches(db, '16.21', 30)
    addMatches(db, '16.22', 29)
    addMatches(db, '16.23', 1)
    assert.equal(pruneOldMatches(db), 0)
    assert.equal(db.prepare('SELECT count(*) n FROM matches').get()?.n, 100)
    addMatches(db, '16.22', 1, 29)
    assert.deepEqual(latestPatches(db), ['16.22', '16.21', '16.20'])
    assert.equal(pruneOldMatches(db), 10)
    assert.equal(db.prepare('SELECT count(*) n FROM matches WHERE patch=?').get('16.23')?.n, 1)
    addMatches(db, '16.23', 29, 1)
    assert.deepEqual(latestPatches(db), ['16.23', '16.22', '16.21'])
    assert.equal(pruneOldMatches(db), 30)
    assert.equal(db.prepare('SELECT count(*) n FROM matches').get()?.n, 90)
  } finally {
    db.close()
  }
})

for (const minimum of [10, 100]) {
  it(`retains and prunes patches at the configured ${minimum}-match threshold`, () => {
    const db = openDatabase(':memory:')
    try {
      addMatches(db, '16.21', minimum)
      for (const patch of ['16.22', '16.23', '16.24']) addMatches(db, patch, minimum - 1)
      assert.deepEqual(latestPatches(db, '16.24', minimum), ['16.24', '16.23', '16.21'])
      assert.equal(pruneOldMatches(db, '16.24', minimum), 0)
      for (const patch of ['16.22', '16.23']) addMatches(db, patch, 1, minimum - 1)
      assert.deepEqual(latestPatches(db, '16.24', minimum), ['16.23', '16.22', '16.21'])
      assert.equal(pruneOldMatches(db, '16.24', minimum), 0)
      assert.equal(
        db.prepare('SELECT count(*) n FROM matches WHERE patch=?').get('16.24')?.n,
        minimum - 1
      )
      addMatches(db, '16.24', 1, minimum - 1)
      assert.deepEqual(latestPatches(db, '16.24', minimum), ['16.24', '16.23', '16.22'])
      assert.equal(pruneOldMatches(db, '16.24', minimum), minimum)
      assert.equal(db.prepare('SELECT count(*) n FROM matches WHERE patch=?').get('16.21')?.n, 0)
      assert.equal(db.prepare('SELECT count(*) n FROM matches').get()?.n, minimum * 3)
    } finally {
      db.close()
    }
  })
}

it('uses a configured one-match threshold without changing the default retention threshold', () => {
  const db = openDatabase(':memory:')
  try {
    addMatches(db, '16.21', 30)
    for (const patch of ['16.22', '16.23', '16.24']) addMatches(db, patch, 1)
    assert.deepEqual(latestPatches(db, '16.24'), ['16.24', '16.23', '16.21'])
    assert.equal(pruneOldMatches(db, '16.24'), 0)
    assert.deepEqual(latestPatches(db, '16.24', 1), ['16.24', '16.23', '16.22'])
    assert.equal(pruneOldMatches(db, '16.24', 1), 30)
    assert.equal(db.prepare('SELECT count(*) n FROM matches').get()?.n, 3)
  } finally {
    db.close()
  }
})

it('defaults to the standalone item catalog and permits a canonical environment reference override', () => {
  const previous = process.env.CN_STATS_REFERENCE_PATCH
  try {
    delete process.env.CN_STATS_REFERENCE_PATCH
    assert(validateMatch(fixture()))
    assert.equal(validateMatch(fixture(0, '26.6')), null)
    process.env.CN_STATS_REFERENCE_PATCH = '26.6'
    assert(validateMatch(fixture(0, '26.6')))
    assert.equal(validateMatch(fixture()), null)
    assert(validateMatch(fixture(), '16.23'))
    process.env.CN_STATS_REFERENCE_PATCH = '26.06'
    assert.equal(validateMatch(fixture(0, '26.6')), null)
  } finally {
    if (previous === undefined) delete process.env.CN_STATS_REFERENCE_PATCH
    else process.env.CN_STATS_REFERENCE_PATCH = previous
  }
})
