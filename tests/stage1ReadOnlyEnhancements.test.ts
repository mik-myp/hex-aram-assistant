import { EventEmitter } from 'node:events'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  LCU_STATIC_CATALOG_PATHS,
  mergeLcuChampionSummary,
  mergeLcuCherryAugments,
  mergeLcuItems,
  parseLcuPerksCatalog,
  readAndMergeLcuStaticCatalog
} from '../src/main/data/lcuCatalogSelfHeal'
import { buildSubsetCardComparison } from '../src/main/ai/subsetCardCompare'
import {
  orderSubsetHeroIdsForClientDisplay,
  parseClientZoomScale,
  parseSession,
  parseSubsetChampionList
} from '../src/main/game/lcuReadOnly'
import {
  computeClientBenchSlotLayout,
  expectedClientLogicalSize,
  resolveClientEffectiveRect,
  sanitizeClientZoomScale
} from '../src/shared/layoutGeometry'
import { readSeedBundle } from './helpers/regressionFixtures'

const seed = readSeedBundle()

describe('Stage 1: LCU subset card list & zoom-scale parsing', () => {
  it('parses allowSubsetChampionPicks and timer.phase from champ-select session', () => {
    const snap = parseSession({
      gameId: 987654321,
      localPlayerCellId: 2,
      allowSubsetChampionPicks: true,
      timer: { phase: 'BAN_PICK' },
      myTeam: [{ cellId: 2, championId: 0 }],
      benchChampions: []
    })
    expect(snap.inChampSelect).toBe(true)
    expect(snap.myHeroId).toBeNull()
    expect(snap.allowSubsetChampionPicks).toBe(true)
    expect(snap.timerPhase).toBe('BAN_PICK')
  })

  it('sanitizes subset-champion-list preserving order, deduplicating, and filtering invalid ids', () => {
    expect(parseSubsetChampionList([103, 222, 103, 0, -5, '99', 54, 1.5])).toEqual([
      '103',
      '222',
      '54'
    ])
    expect(parseSubsetChampionList(null)).toEqual([])
  })

  it('reorders 3-card subset-champion-list to match Riot client lucky-card center visual order', () => {
    expect(orderSubsetHeroIdsForClientDisplay(['103', '222'])).toEqual(['103', '222'])
    expect(orderSubsetHeroIdsForClientDisplay(['103', '222', '54'])).toEqual(['103', '54', '222'])
    expect(orderSubsetHeroIdsForClientDisplay(['103'])).toEqual(['103'])
    expect(orderSubsetHeroIdsForClientDisplay([])).toEqual([])
  })

  it('sanitizes client zoom-scale within [0.5, 4.0]', () => {
    expect(parseClientZoomScale(1.25)).toBe(1.25)
    expect(parseClientZoomScale('0.8')).toBe(0.8)
    expect(parseClientZoomScale(0.2)).toBeNull()
    expect(parseClientZoomScale(9)).toBeNull()
    expect(parseClientZoomScale(NaN)).toBeNull()
    expect(sanitizeClientZoomScale(1.5)).toBe(1.5)
    expect(sanitizeClientZoomScale('1.5')).toBeNull()
  })
})

describe('Stage 1: Opening subset card comparison (2-pick & 3-pick)', () => {
  it('compares 2-pick and 3-pick opening cards in original order and marks a single recommended hero', () => {
    const ids3 = ['10', '54', '222'].filter((id) => seed.heroes[id])
    expect(ids3.length).toBe(3)
    const cards3 = buildSubsetCardComparison(seed, ids3, ['101', '99'])
    expect(cards3.map((c) => c.heroId)).toEqual(ids3)
    expect(cards3.filter((c) => c.recommended)).toHaveLength(1)
    expect(cards3.every((c) => c.primaryStyleLabel.length > 0)).toBe(true)

    const ids2 = ids3.slice(0, 2)
    const cards2 = buildSubsetCardComparison(seed, ids2, ['101'])
    expect(cards2.map((c) => c.heroId)).toEqual(ids2)
    expect(cards2.filter((c) => c.recommended)).toHaveLength(1)
  })
})

describe('Stage 1: LCU local static catalog offline self-heal', () => {
  it('merges missing heroes and fills placeholder aliases without mutating existing stats', () => {
    const existingHero = { ...seed.heroes['54'], games: 12345, wins: 6543 }
    const placeholderHero = {
      ...seed.heroes['10'],
      alias: 'Hero10',
      avatarUrl: ''
    }
    const { heroes, healedCount } = mergeLcuChampionSummary(
      { '54': existingHero, '10': placeholderHero },
      [
        { id: -1, name: 'None', alias: 'None', roles: [] },
        { id: 54, name: '墨菲特', alias: 'Malphite', roles: ['tank'] },
        { id: 10, name: '凯尔', alias: 'Kayle', roles: ['fighter', 'support'] },
        { id: 9999, name: '新测试英雄', alias: 'NewChamp', roles: ['mage'] }
      ]
    )
    expect(healedCount).toBe(2)
    expect(heroes['54'].games).toBe(12345)
    expect(heroes['10'].alias).toBe('Kayle')
    expect(heroes['10'].avatarUrl).toContain('Kayle.png')
    expect(heroes['9999']).toMatchObject({
      id: '9999',
      name: '新测试英雄',
      alias: 'NewChamp',
      games: 0,
      wins: 0,
      winRate: 0.5
    })
  })

  it('merges missing items, 7000-series cherry augments, and perks catalog offline', async () => {
    const itemRes = mergeLcuItems({}, [
      {
        id: 99101,
        name: '海斗新装备',
        description: '<stats>+60 攻击力</stats><br>唯一被动：测试效果',
        priceTotal: 3100,
        categories: ['Damage']
      }
    ])
    expect(itemRes.healedCount).toBe(1)
    expect(itemRes.items['99101']).toMatchObject({
      id: '99101',
      name: '海斗新装备',
      totalGold: 3100
    })
    expect(itemRes.items['99101'].fullDesc).not.toContain('<stats>')

    const augRes = mergeLcuCherryAugments({}, [
      {
        id: 7999,
        nameTRA: '离线新海克斯',
        rarity: 'kPrismatic',
        augmentLargeIconPath: '/lol-game-data/assets/ASSETS/UX/Kiwi/Augments/Icons/Test.png',
        summaryDescription: '离线补齐测试强化'
      }
    ])
    expect(augRes.healedCount).toBe(1)
    expect(augRes.augments['7999']?.name).toBe('离线新海克斯')
    expect(augRes.augments['7999']?.rarity).toBe('prismatic')

    const perks = parseLcuPerksCatalog(
      [{ id: 8005, name: '强攻', shortDesc: '<p>连续普攻触发</p>' }],
      { styles: [{ id: 8000, name: '精密' }] }
    )
    expect(perks.perks['8005']?.name).toBe('强攻')
    expect(perks.styles['8000']?.name).toBe('精密')

    const seenPaths: string[] = []
    const merged = await readAndMergeLcuStaticCatalog(seed, async (path) => {
      seenPaths.push(path)
      if (path === LCU_STATIC_CATALOG_PATHS.champions) {
        return [
          {
            id: 9998,
            name: '离线兜底英雄',
            alias: 'OfflineHero',
            roles: ['tank']
          }
        ]
      }
      if (path === LCU_STATIC_CATALOG_PATHS.items) return null
      return []
    })
    expect(seenPaths).toHaveLength(5)
    expect(merged.summary.changed).toBe(true)
    expect(merged.summary.healedHeroes).toBe(1)
    expect(merged.bundle.heroes['9998']?.name).toBe('离线兜底英雄')
  })
})

describe('Stage 1: Client zoom-scale layout geometry calibration', () => {
  it('computes expected logical sizes for common client zoom scales', () => {
    expect(expectedClientLogicalSize(0.8)).toEqual({
      width: 1024,
      height: 576
    })
    expect(expectedClientLogicalSize(1.0)).toEqual({
      width: 1280,
      height: 720
    })
    expect(expectedClientLogicalSize(1.25)).toEqual({
      width: 1600,
      height: 900
    })
    expect(expectedClientLogicalSize(1.5)).toEqual({
      width: 1920,
      height: 1080
    })
  })

  it('preserves direct 16:9 client tracking and uses zoom-scale on oversized non-16:9 fallback viewports', () => {
    expect(resolveClientEffectiveRect(1600, 900, 1.25)).toEqual({
      x: 0,
      y: 0,
      width: 1600,
      height: 900
    })

    expect(resolveClientEffectiveRect(2560, 1080, 1.0)).toEqual({
      x: 640,
      y: 180,
      width: 1280,
      height: 720
    })

    const compactSlot = computeClientBenchSlotLayout(1024, 576, 0, 0, 0, 0.8)
    expect(compactSlot.uiScale).toBeCloseTo(0.54, 2)
  })
})

describe('Stage 1: ReadOnlyLcuWatcher subset-champion-list & zoom-scale integration', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('fetches subset-champion-list and zoom-scale strictly via GET during BAN_PICK and clears subset after pick', async () => {
    vi.useFakeTimers()
    const requestMock = vi.fn()
    const sockets: EventEmitter[] = []

    vi.resetModules()
    vi.doMock('node:https', () => ({
      default: {
        Agent: class {
          destroy = vi.fn()
        },
        request: requestMock
      }
    }))
    vi.doMock('../src/main/game/lcuCredentials', () => ({
      detectLcuCredentials: vi.fn().mockResolvedValue({ port: '54321', token: 'tok' }),
      invalidateLcuCredentials: vi.fn()
    }))
    vi.doMock('../src/main/logger/diagLogger', () => ({ logDiag: vi.fn() }))
    vi.doMock('ws', () => ({
      default: class extends EventEmitter {
        static OPEN = 1
        static CONNECTING = 0
        readyState = 1
        send = vi.fn()
        close = vi.fn()
        terminate = vi.fn()
        constructor() {
          super()
          sockets.push(this)
        }
      }
    }))

    let sessionPayload: Record<string, unknown> = {
      gameId: 555,
      localPlayerCellId: 0,
      allowSubsetChampionPicks: true,
      timer: { phase: 'BAN_PICK' },
      myTeam: [{ cellId: 0, championId: 0 }],
      benchEnabled: true,
      benchChampions: []
    }

    requestMock.mockImplementation(
      (options: { path: string; method: string }, cb: (res: EventEmitter) => void) => {
        const req = Object.assign(new EventEmitter(), {
          destroy: vi.fn(),
          end: () => {
            const res = Object.assign(new EventEmitter(), {
              statusCode: 200,
              resume: vi.fn()
            })
            cb(res)
            const body = options.path.endsWith('gameflow-phase')
              ? 'ChampSelect'
              : options.path.endsWith('subset-champion-list')
                ? [10, 54, 222]
                : options.path.endsWith('zoom-scale')
                  ? 1.25
                  : options.path.includes('/lol-champ-select/v1/session')
                    ? sessionPayload
                    : {
                        phase: 'ChampSelect',
                        gameData: {
                          gameId: 555,
                          queue: { id: 2400 },
                          isCustomGame: false
                        }
                      }
            res.emit('data', Buffer.from(JSON.stringify(body)))
            res.emit('end')
          }
        })
        return req
      }
    )

    const { ReadOnlyLcuWatcher } = await import('../src/main/game/lcuWatcher')
    const updates: Array<Record<string, unknown> | null> = []
    const watcher = new ReadOnlyLcuWatcher((snap) =>
      updates.push(snap as unknown as Record<string, unknown> | null)
    )
    watcher.start()
    await vi.advanceTimersByTimeAsync(0)

    expect(updates.at(-1)).toMatchObject({
      inChampSelect: true,
      myHeroId: null,
      timerPhase: 'BAN_PICK',
      // LCU returned [10, 54, 222] -> Riot client renders 3rd lucky card in center: [10, 222, 54]
      subsetHeroIds: ['10', '222', '54'],
      clientZoomScale: 1.25
    })
    expect(requestMock.mock.calls.every((call) => call[0].method === 'GET')).toBe(true)

    sessionPayload = {
      ...sessionPayload,
      timer: { phase: 'FINALIZATION' },
      myTeam: [{ cellId: 0, championId: 54 }],
      benchChampions: [{ championId: 10 }, { championId: 222 }]
    }
    await watcher.refresh()
    expect(updates.at(-1)).toMatchObject({
      myHeroId: '54',
      timerPhase: 'FINALIZATION',
      subsetHeroIds: [],
      benchHeroIds: ['10', '222'],
      clientZoomScale: 1.25
    })
    watcher.stop()
  })
})
