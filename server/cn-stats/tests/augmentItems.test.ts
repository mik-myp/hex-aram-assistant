import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { it } from 'node:test'
import { aggregate } from '../src/aggregator.ts'
import { ingest, openDatabase } from '../src/db.ts'
import type { Overlay } from '../src/types.ts'
import { clientId, fixture } from './fixtures.ts'

it('streams hero × augment × completed equipment counts, filters rare rows and separates patches', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'cn-augment-item-'))
  const db = openDatabase(join(directory, 'matches.db'))
  try {
    for (let index = 0; index < 5; index++) ingest(db, fixture(index), clientId)
    ingest(db, fixture(8, '16.22'), clientId)
    await aggregate(db, join(directory, 'stats'))
    const current: Overlay = JSON.parse(
      await readFile(join(directory, 'stats/16.23/cn-overlay.json'), 'utf8')
    )
    const rare: Overlay = JSON.parse(
      await readFile(join(directory, 'stats/16.22/cn-overlay.json'), 'utf8')
    )
    assert.deepEqual(current.heroAugmentItems?.['22']?.['1048'], [
      ['3031', 5, 5],
      ['3072', 5, 5],
      ['3085', 5, 5]
    ])
    assert.deepEqual(current.heroAugmentItems?.['35']?.['1048'], [
      ['3031', 5, 0],
      ['3072', 5, 0],
      ['3085', 5, 0]
    ])
    assert.deepEqual(rare.heroAugmentItems, {})
    assert(!JSON.stringify(current.heroAugmentItems).includes('1036'))
    assert(!JSON.stringify(current.heroAugmentItems).includes('3006'))
  } finally {
    db.close()
    await rm(directory, { recursive: true, force: true })
  }
})
