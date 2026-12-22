import { readFile, mkdtemp, rm, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { tmpdir } from 'node:os'
import { describe, expect, it, vi } from 'vitest'
// oxfmt-ignore
// @ts-expect-error Offline JavaScript tool has no declaration file.
import { buildCnStatsItemCatalog, syncCnStatsItemCatalog } from '../scripts/sync-cn-stats-item-catalog.mjs'
import { readSeedBundle } from './helpers/regressionFixtures'

describe('standalone CN item catalog synchronization', () => {
  it('preserves schema, basic boots, lexical ordering and shop-only completed items', () => {
    const seed = readSeedBundle(),
      result = buildCnStatsItemCatalog(seed)
    expect(Object.keys(result)).toEqual([
      'patch',
      'source',
      'license',
      'boots',
      'completedItems',
      'itemStyles'
    ])
    expect(result.boots).toContain('1001')
    expect(result.completedItems).toContain('3031')
    for (const id of ['1036', '3006', '3040', '994403', '223069'])
      expect(result.completedItems).not.toContain(id)
    expect(result.completedItems).toEqual([...result.completedItems].sort())
    expect(result.boots).toEqual([...result.boots].sort())
    expect(Object.keys(result.itemStyles).sort()).toEqual(result.completedItems)
    expect(result.itemStyles).toMatchObject({
      '3031': 'AD_CRIT',
      '3074': 'AD_CASTER',
      '2517': 'AD_CASTER',
      '2510': 'AP',
      '3153': 'AD_ONHIT',
      '6617': 'SUPPORT',
      '2526': 'SUPPORT',
      '3084': 'TANK'
    })
    seed.items = Object.fromEntries(Object.entries(seed.items).reverse())
    expect(buildCnStatsItemCatalog(seed)).toEqual(result)
  })
  it('detects missing, stale and synchronized files without writing in check mode', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'cn-catalog-'))
    const seedPath = path.join(dir, 'seed.json'),
      catalogPath = path.join(dir, 'catalog.json')
    try {
      await writeFile(seedPath, JSON.stringify(readSeedBundle()))
      await expect(
        syncCnStatsItemCatalog({ seedPath, catalogPath, checkOnly: true })
      ).rejects.toThrow('out of sync')
      await expect(readFile(catalogPath)).rejects.toMatchObject({ code: 'ENOENT' })
      expect((await syncCnStatsItemCatalog({ seedPath, catalogPath })).changed).toBe(true)
      expect(
        (await syncCnStatsItemCatalog({ seedPath, catalogPath, checkOnly: true })).changed
      ).toBe(false)
      const canonical = await readFile(catalogPath, 'utf8')
      await writeFile(catalogPath, canonical.replace(/\n/g, '\r\n'))
      expect(
        (await syncCnStatsItemCatalog({ seedPath, catalogPath, checkOnly: true })).changed
      ).toBe(false)
      await writeFile(catalogPath, '{}')
      await expect(
        syncCnStatsItemCatalog({ seedPath, catalogPath, checkOnly: true })
      ).rejects.toThrow('out of sync')
      expect(await readFile(catalogPath, 'utf8')).toBe('{}')
      await expect(syncCnStatsItemCatalog({ seedPath, catalogPath: seedPath })).rejects.toThrow(
        'must differ'
      )
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })
  it('resolves Windows drive paths and parent directories with the injected path.win32 API', async () => {
    const seed = readSeedBundle(),
      files = new Map<string, string>([['C:\\repo\\seed.json', JSON.stringify(seed)]])
    const fsApi = {
      readFile: vi.fn(async (name: string) => {
        const data = files.get(name)
        if (data === undefined) throw Object.assign(new Error('missing'), { code: 'ENOENT' })
        return data
      }),
      mkdir: vi.fn(),
      writeFile: vi.fn(async (name: string, text: string) => {
        files.set(name, text)
      })
    }
    const options = {
      seedPath: 'C:\\repo\\data\\..\\seed.json',
      catalogPath: 'C:\\repo\\server\\data\\catalog.json',
      pathApi: path.win32,
      fsApi
    }
    const result = await syncCnStatsItemCatalog(options)
    expect(result.seedPath).toBe('C:\\repo\\seed.json')
    expect(fsApi.mkdir).toHaveBeenCalledWith('C:\\repo\\server\\data', { recursive: true })
    expect((await syncCnStatsItemCatalog({ ...options, checkOnly: true })).changed).toBe(false)
    expect(fsApi.writeFile).toHaveBeenCalledTimes(1)
  })
  it('rejects broken input and never replaces a valid catalog with an empty one', () => {
    for (const raw of [null, {}, { meta: { patch: 'bad' } }, { ...readSeedBundle(), items: {} }]) {
      expect(() => buildCnStatsItemCatalog(raw)).toThrow()
    }
  })
})
