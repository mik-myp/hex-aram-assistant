import type { AugmentMeta, SeedBundle } from '../../src/shared/types'
import { toPinyinIndex } from '../../src/shared/pinyin'

function makePy(name: string): { pinyinFull: string; pinyinInitials: string } {
  const p = toPinyinIndex(name)
  return { pinyinFull: p.full, pinyinInitials: p.initials }
}

export function createMockBundle(): SeedBundle {
  const augments: Record<string, AugmentMeta> = {
    '1001': {
      id: '1001',
      name: '珠光护手',
      rarity: 'prismatic',
      desc: '你的技能可以造成暴击，获得25%暴击几率。',
      iconUrl: '',
      tags: ['crit'],
      ...makePy('珠光护手')
    },
    '1002': {
      id: '1002',
      name: '歌利亚巨人',
      rarity: 'prismatic',
      desc: '体积变大，获得35%最大生命值与适应之力。',
      iconUrl: '',
      tags: ['tank'],
      ...makePy('歌利亚巨人')
    },
    '1003': {
      id: '1003',
      name: '炼狱导管',
      rarity: 'prismatic',
      desc: '技能命中敌人施加无限叠加的灼烧伤害并缩减基本技能冷却。',
      iconUrl: '',
      tags: ['burn', 'haste'],
      ...makePy('炼狱导管')
    },
    '1005': {
      id: '1005',
      name: '回归基本功',
      rarity: 'prismatic',
      desc: '你的终极技能被封印，获得普通技能伤害与急速。',
      iconUrl: '',
      tags: ['haste'],
      ...makePy('回归基本功')
    },
    '1006': {
      id: '1006',
      name: '玻璃大炮',
      rarity: 'prismatic',
      desc: '造成的伤害提升，但最大生命值降低。',
      iconUrl: '',
      tags: ['crit'],
      ...makePy('玻璃大炮')
    },
    '1007': {
      id: '1007',
      name: '终极唤醒',
      rarity: 'gold',
      desc: '施放终极技能后刷新基础技能冷却。',
      iconUrl: '',
      tags: ['haste'],
      ...makePy('终极唤醒')
    }
  }

  return {
    meta: {
      patch: '16.23',
      mode: 'normal',
      modeLabel: '常规',
      activeBand: 'all',
      bandsAvailable: false,
      seq: 22,
      matchesValid: 8401866,
      snapshotAt: '2026-11-26T09:00:00+08:00',
      sourceRepo: 'https://github.com/czgreat/aramhex-data',
      license: 'CC BY-NC 4.0',
      syncedAt: '2026-11-26T09:00:00+08:00',
      fromSource: 'bundled'
    },
    heroes: {
      '54': {
        id: '54',
        alias: 'Malphite',
        name: '墨菲特',
        title: '熔岩巨兽',
        roles: ['tank', 'mage'],
        damageType: 'TANK',
        avatarUrl: '',
        games: 40000,
        wins: 20000,
        winRate: 0.5,
        smoothedWinRate: 0.5,
        pickRate: 0.01,
        rank: 65,
        tier: 'T2',
        skillOrder: '主Q · 副E',
        pinyinFull: 'mofeite,石头人',
        pinyinInitials: 'mft'
      },
      '10': {
        id: '10',
        alias: 'Kayle',
        name: '凯尔',
        title: '正义天使',
        roles: ['marksman', 'mage'],
        damageType: 'AD',
        avatarUrl: '',
        games: 50000,
        wins: 28000,
        winRate: 0.56,
        smoothedWinRate: 0.558,
        pickRate: 0.012,
        rank: 2,
        tier: 'T0',
        skillOrder: '主E · 副Q',
        pinyinFull: 'kaier',
        pinyinInitials: 'ke'
      },
      '36': {
        id: '36',
        alias: 'DrMundo',
        name: '蒙多医生',
        title: '祖安狂人',
        roles: ['tank', 'fighter'],
        damageType: 'TANK',
        avatarUrl: '',
        games: 30000,
        wins: 16000,
        winRate: 0.533,
        smoothedWinRate: 0.532,
        pickRate: 0.008,
        rank: 15,
        tier: 'T1',
        pinyinFull: 'mengduoyisheng',
        pinyinInitials: 'mdys'
      },
      '238': {
        id: '238',
        alias: 'Zed',
        name: '劫',
        title: '影流之主',
        roles: ['assassin'],
        damageType: 'AD',
        avatarUrl: '',
        games: 25000,
        wins: 12000,
        winRate: 0.48,
        smoothedWinRate: 0.481,
        pickRate: 0.009,
        rank: 95,
        tier: 'T3',
        pinyinFull: 'jie',
        pinyinInitials: 'j'
      }
    },
    augments,
    items: {
      '3084': {
        id: '3084',
        name: '心之钢',
        iconUrl: '',
        category: 'tank',
        types: [],
        totalGold: 3000,
        brief: '叠加最大生命',
        fullDesc: ''
      },
      '2502': {
        id: '2502',
        name: '无终恨意',
        iconUrl: '',
        category: 'tank',
        types: [],
        totalGold: 2800,
        brief: '周围吸甲回血',
        fullDesc: ''
      },
      '3075': {
        id: '3075',
        name: '荆棘之甲',
        iconUrl: '',
        category: 'tank',
        types: [],
        totalGold: 2450,
        brief: '反弹重伤',
        fullDesc: ''
      },
      '3143': {
        id: '3143',
        name: '兰顿之兆',
        iconUrl: '',
        category: 'tank',
        types: [],
        totalGold: 2700,
        brief: '减暴击伤害',
        fullDesc: ''
      },
      '3118': {
        id: '3118',
        name: '残疫',
        iconUrl: '',
        category: 'mage',
        types: [],
        totalGold: 2700,
        brief: '大招减魔抗灼烧',
        fullDesc: ''
      },
      '4645': {
        id: '4645',
        name: '影焰',
        iconUrl: '',
        category: 'mage',
        types: [],
        totalGold: 3200,
        brief: '低血量技能暴击',
        fullDesc: ''
      },
      '3089': {
        id: '3089',
        name: '灭世者的死亡之帽',
        iconUrl: '',
        category: 'mage',
        types: [],
        totalGold: 3500,
        brief: '大幅提升法强',
        fullDesc: ''
      }
    },
    heroAugments: {
      '54': [
        ['1002', 3000, 1620, 0], // 54% tank
        ['1006', 1500, 720, 0], // 48% fragile nuke
        ['1003', 2000, 1040, 0], // 52% burn
        ['1005', 1200, 480, 0] // 40% trap
      ],
      '10': [
        ['1001', 2500, 1450, 0],
        ['1005', 1800, 1120, 0]
      ]
    },
    coreBuilds: {
      '54': [
        {
          items: ['3084', '2502', '3075'],
          ordered: true,
          games: 5000,
          winRate: 0.53,
          pickRate: 0.08
        }
      ]
    },
    heroItems: {},
    heroAugmentItems: {},
    heroSpells: {
      '54': [['4+32', 8000, 4120]]
    }
  }
}
