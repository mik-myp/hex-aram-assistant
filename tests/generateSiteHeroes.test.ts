import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
// oxfmt-ignore
// @ts-expect-error Offline JavaScript tool has no declaration file.
import { escapeHtml, generateSiteHeroes, renderRobotsTxt, renderSitemapXml, resolveSafeChildPath, toHeroSlug } from '../scripts/generate-site-heroes.mjs'

const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  for (const fn of cleanups.splice(0)) await fn()
})

describe('generate-site-heroes path.win32 & static SEO output', () => {
  it('enforces Windows path boundaries via path.win32 and blocks traversal/drive escapes', () => {
    const ok = resolveSafeChildPath('C:\\repo\\site', ['hero', 'yasuo', 'index.html'], path.win32)
    expect(ok).toBe('C:\\repo\\site\\hero\\yasuo\\index.html')

    expect(() => resolveSafeChildPath('C:\\repo\\site', ['..', 'secret.txt'], path.win32)).toThrow(
      /outside output root/i
    )

    expect(() =>
      resolveSafeChildPath('C:\\repo\\site', ['D:\\evil\\index.html'], path.win32)
    ).toThrow(/outside output root/i)
  })

  it('normalizes slugs and escapes HTML safely', () => {
    expect(toHeroSlug('AurelionSol', '136')).toBe('aurelionsol')
    expect(toHeroSlug("Kai'Sa", '145')).toBe('kai-sa')
    expect(toHeroSlug('!!!', '99')).toBe('hero-99')
    expect(escapeHtml('<script>"&\'</script>')).toBe(
      '&lt;script&gt;&quot;&amp;&#39;&lt;/script&gt;'
    )
  })

  it('generates static hero pages, directory index, sitemap.xml, and robots.txt', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'hexbuddy-seo-'))
    cleanups.push(() => rm(dir, { recursive: true, force: true }))
    const seedPath = path.join(dir, 'seed-bundle.json')
    const siteDir = path.join(dir, 'site')
    await writeFile(
      seedPath,
      JSON.stringify({
        meta: { patch: '16.24', snapshotAt: '2027-01-02T00:00:00Z' },
        heroes: {
          '157': {
            id: '157',
            alias: 'Yasuo',
            name: '亚索',
            title: '疾风剑豪',
            roles: ['fighter', 'assassin'],
            games: 50000,
            wins: 27000,
            winRate: 0.54,
            smoothedWinRate: 0.539,
            tier: 'T0',
            skillOrder: '主Q · 副E',
            topShoes: [{ itemId: '3006', pickRate: 0.6, winRate: 0.54 }]
          }
        },
        augments: {
          '1001': { id: '1001', name: '神秘拳套', rarity: 'prismatic' },
          '2001': { id: '2001', name: '暴击充能', rarity: 'gold' }
        },
        items: {
          '3006': { id: '3006', name: '狂战士胫甲' },
          '3031': { id: '3031', name: '无尽之刃' }
        },
        heroAugments: {
          '157': [
            ['1001', 1200, 720, 0],
            ['2001', 800, 460, 0]
          ]
        },
        coreBuilds: {
          '157': [{ items: ['3031'], ordered: true, games: 500, winRate: 0.55, pickRate: 0.2 }]
        }
      }),
      'utf8'
    )

    const result = await generateSiteHeroes({ seedBundlePath: seedPath, siteDir })
    expect(result.heroCount).toBe(1)

    const heroHtml = await readFile(path.join(siteDir, 'hero', 'yasuo', 'index.html'), 'utf8')
    expect(heroHtml).toContain('亚索')
    expect(heroHtml).toContain('神秘拳套')
    expect(heroHtml).toContain('无尽之刃')
    expect(heroHtml).toContain('https://hex.vectio.cc/hero/yasuo/')

    const indexHtml = await readFile(path.join(siteDir, 'hero', 'index.html'), 'utf8')
    expect(indexHtml).toContain('/hero/yasuo/')

    const sitemap = await readFile(path.join(siteDir, 'sitemap.xml'), 'utf8')
    expect(sitemap).toContain('https://hex.vectio.cc/hero/yasuo/')
    expect(renderSitemapXml(['yasuo'], '2027-01-02')).toContain('<lastmod>2027-01-02</lastmod>')

    const robots = await readFile(path.join(siteDir, 'robots.txt'), 'utf8')
    expect(robots).toBe(renderRobotsTxt())
    expect(robots).toContain('Sitemap: https://hex.vectio.cc/sitemap.xml')
  })
})
