import path from 'node:path'
import { describe, expect, it } from 'vitest'
import { extractObservedTopShoes } from '../src/shared/seedMechanics'
import {
  buildPatchDiff,
  checkPatchRules,
  extractHandwrittenRules,
  LEGACY_COMPAT_AUGMENT_ALIASES,
  LEGACY_COMPAT_ITEM_IDS,
  runPatchRulesCli
} from '../scripts/check-patch-rules.mjs'

const minimalSources = {
  'src/shared/seedMechanics.ts': `export const ITEM_EVOLUTIONS = { '1001': ['1002'] };
    const HARD_CC_FALLBACK = new Set(['7']);
    const FALLBACK_BOOTS = { SUPPORT: ['1003'] };
    const named = { '幽灵强化符文': { requiredItems: ['1004'] } };`,
  'src/main/ai/augmentUpgradeCatalog.ts': `export const AUGMENT_UPGRADE_BASES = { '升级：试验物品': ['1005'] };`,
  'src/main/ai/augmentMechanicsIndex.ts': `export const AUGMENT_MECHANIC_ANCHORS = { x: ['试验强化符文'] };
    export const NEUTRAL_MECHANIC_AUGMENT_REASONS = { '中性强化符文': '说明' };`
}

describe('v1.0.6 patch rules', () => {
  it('extracts observed finished boots only and excludes basic boots', () => {
    const shoes = extractObservedTopShoes(
      {
        '1001': { games: 900, wins: 450 },
        '3006': { games: 120, wins: 70 },
        '3158': { games: 80, wins: 40 },
        '3047': { games: 79, wins: 40 },
        '9999': { games: 200, wins: 100 }
      },
      {
        '1001': { types: ['Boots'], totalGold: 300 },
        '3006': { types: ['Boots'], totalGold: 1100 },
        '3158': { types: ['Boots'], totalGold: 900 },
        '3047': { types: ['Boots'], totalGold: 1100 },
        '9999': { types: ['Damage'], totalGold: 1200 }
      },
      1000
    )
    expect(shoes.map((row) => row.itemId)).toEqual(['3006', '3158'])
  })

  it('extracts handwritten IDs, augment names and registered aliases from AST', () => {
    const rules = extractHandwrittenRules(minimalSources)
    expect([...rules.itemIds]).toEqual(
      expect.arrayContaining(['1001', '1002', '1003', '1004', '1005'])
    )
    expect([...rules.heroIds]).toContain('7')
    expect([...rules.augmentNames]).toEqual(
      expect.arrayContaining(['幽灵强化符文', '试验强化符文', '中性强化符文', '升级：试验物品'])
    )
    expect(LEGACY_COMPAT_ITEM_IDS).toEqual(['447118'])
    expect(LEGACY_COMPAT_AUGMENT_ALIASES).toEqual(['超级九头蛇', '升级：中娅沙漏', '升级：狂妄'])
  })

  it('reports unknown item, hero, augment, and unregistered upgrade rules', async () => {
    const result = await checkPatchRules({
      seedBundle: {
        meta: { patch: '16.24' },
        items: {},
        heroes: {},
        augments: { '1': { name: '升级：未登记装备' } }
      },
      catalog: { patch: '16.24' },
      sourceFiles: minimalSources,
      rootDir: '/repo',
      syncCatalog: async () => ({ changed: false })
    })
    expect(result.errors).toEqual(
      expect.arrayContaining([
        'Unknown handwritten item ID: 1001',
        'Unknown handwritten hero ID: 7',
        'Unknown handwritten augment name: 幽灵强化符文',
        'Unregistered upgrade augment: 升级：未登记装备'
      ])
    )
  })

  it('uses injected Win32 path semantics for seed/catalog validation paths', async () => {
    const resolved: string[] = []
    const result = await checkPatchRules({
      rootDir: 'C:/repo',
      pathApi: path.win32,
      seedBundle: { meta: { patch: '16.24' }, items: {}, heroes: {}, augments: {} },
      catalog: { patch: '16.24' },
      sourceFiles: {},
      syncCatalog: async (options) => {
        resolved.push(options.seedPath, options.catalogPath)
        return { changed: false }
      }
    })
    expect(result.errors).toEqual([])
    expect(resolved).toEqual([
      path.win32.join('C:/repo', 'resources', 'seed-data', 'seed-bundle.json'),
      path.win32.join('C:/repo', 'server', 'cn-stats', 'data', 'item-catalog.json')
    ])
  })

  it('builds a readable cross-patch report for item and augment changes', () => {
    const report = buildPatchDiff(
      {
        items: { '1001': { category: 'complete_equipment', name: '旧装备' } },
        augments: { '1': { name: '旧符文' } },
        meta: { patch: '16.23' }
      },
      {
        items: { '1002': { category: 'complete_equipment', name: '新装备' } },
        augments: { '2': { name: '新符文' } },
        meta: { patch: '16.24' }
      }
    )
    expect(report).toContain('1002 新装备')
    expect(report).toContain('1001 旧装备')
    expect(report).toContain('新符文')
    expect(report).toContain('旧符文')
    expect(report).toContain('ITEM_EXCLUSIVE_GROUPS / ITEM_EVOLUTIONS')
  })

  it('summarizes catalog deltas and writes diff reports through injected Win32 APIs', async () => {
    const previousSeed = {
      items: { '1001': { category: 'complete_equipment', name: '旧装备' } },
      augments: {}
    }
    const currentSeed = {
      items: { '1002': { category: 'complete_equipment', name: '新装备' } },
      augments: {}
    }
    const previousCatalog = {
      patch: '16.23',
      boots: ['1001'],
      completedItems: ['1001'],
      itemStyles: { '1001': 'AP' }
    }
    const currentCatalog = {
      patch: '16.24',
      boots: ['1002'],
      completedItems: ['1002'],
      itemStyles: { '1002': 'TANK' }
    }
    const report = buildPatchDiff(previousSeed, currentSeed, {
      previousCatalog,
      currentCatalog,
      catalogChanged: true
    })
    expect(report).toContain('CN item catalog: changed; patch 16.23 -> 16.24')
    expect(report).toContain('boots +1/-1; completed items +1/-1; item styles changed 2')

    const rootDir = path.win32.resolve('C:/repo')
    const seedPath = path.win32.resolve(rootDir, 'resources/seed-data/seed-bundle.json')
    const catalogPath = path.win32.resolve(rootDir, 'server/cn-stats/data/item-catalog.json')
    const outputPath = path.win32.resolve(rootDir, 'reports/diff.md')
    const files = new Map([
      [seedPath, JSON.stringify(currentSeed)],
      [catalogPath, JSON.stringify(currentCatalog)]
    ])
    const fsApi = {
      readFile: async (file: string) => files.get(file) ?? '',
      writeFile: async (file: string, value: string) => {
        files.set(file, value)
      }
    }
    const git = (_command: string, args: string[]) =>
      args[1].endsWith('seed-bundle.json')
        ? JSON.stringify(previousSeed)
        : JSON.stringify(previousCatalog)
    await runPatchRulesCli(['--diff-base', 'HEAD', '--markdown-out', 'reports/diff.md'], {
      rootDir,
      pathApi: path.win32,
      fsApi,
      git
    })
    expect(files.get(outputPath)).toContain('CN item catalog: changed')
  })
})
