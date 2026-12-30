import type { SeedBundle } from './types'
import type {
  AugmentEffect,
  HeroCombatProfile,
  ItemConstraint,
  ItemRecipe,
  SeedBundleV2Extensions
} from './seedExtensions'
import type { EffectiveBuildStyle } from './buildTypes'
const isRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const num = (v: unknown): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(0, v) : 0
const ids = (v: unknown): string[] => (Array.isArray(v) ? v.map(String) : [])
/** Patch 16.24 deterministic rules, shared by seed generation and cached-bundle fallbacks. */
export const ITEM_EVOLUTIONS: Readonly<Record<string, readonly string[]>> = {
  '1001': ['3047', '3008', '3006', '3009', '3020', '3111', '3158'],
  '3004': ['3042'],
  '3003': ['3040'],
  '3119': ['3121'],
  '2526': ['2530']
}

/**
 * Ornn Masterwork (70xx) upgrade IDs mapped back to their base completed item IDs so
 * ownership, unique-group exclusivity, and build-plan slots stay accurate when Ornn upgrades gear.
 */
export const ORNN_MASTERWORK_BASE_MAP: Readonly<Record<string, string>> = {
  '7000': '6693',
  '7001': '2065',
  '7002': '6691',
  '7003': '3068',
  '7004': '3001',
  '7005': '6662',
  '7006': '6671',
  '7007': '6672',
  '7008': '6673',
  '7009': '6653',
  '7010': '6655',
  '7011': '6656',
  '7012': '3152',
  '7013': '4633',
  '7014': '4636',
  '7015': '6630',
  '7016': '6631',
  '7017': '6632',
  '7018': '3078',
  '7019': '3190',
  '7020': '2065',
  '7021': '6617',
  '7022': '4644',
  '7023': '3001',
  '7024': '6692',
  '7025': '3084',
  '7026': '6665',
  '7027': '6657',
  '7028': '3031',
  '7029': '3089',
  '7030': '3124',
  '7031': '3142',
  '7032': '6675',
  '7033': '6620',
  '7034': '3118',
  '7035': '3074',
  '7036': '3748',
  '7037': '3153',
  '7038': '6610',
  '7039': '3157',
  '7040': '2502',
  '7041': '2503',
  '7042': '3083',
  '7043': '3065',
  '7044': '6676',
  '7045': '3107',
  '7046': '3032',
  '7047': '4645',
  '7048': '6333',
  '7049': '3071',
  '7050': '3085'
}

export function resolveBaseItemId(id: string): string {
  return ORNN_MASTERWORK_BASE_MAP[id] ?? id
}
export const ITEM_EXCLUSIVE_GROUPS: Readonly<Record<string, readonly string[]>> = {
  sheen: ['3057', '2510', '3078', '3100', '3508', '6662'],
  hydra: ['3077', '3074', '3748', '6631', '6698', '226668'],
  lifeline: ['3155', '3156', '3053', '6673', '3003', '3040', '2525'],
  tear: ['3070', '3003', '3040', '3004', '3042', '3119', '3121', '2526', '2530'],
  immolate: ['6660', '3068', '6664', '223069'],
  lastwhisper: ['3035', '3036', '3033', '6694', '3302', '3071', '447118'],
  voidpen: ['4630', '3135', '3137', '8010', '3302'],
  quicksilver: ['3140', '3139'],
  annul: ['4632', '3102', '3814'],
  guardian: ['2051', '3112', '3177', '3184'],
  stasis: ['2420', '3157', '228002']
}
export const SHEEN_COMPLETE_ITEM_IDS: readonly string[] = ITEM_EXCLUSIVE_GROUPS.sheen.filter(
  (id) => id !== '3057'
)
const STYLE_COMPATIBLE_BOOTS: Record<EffectiveBuildStyle, readonly string[]> = {
  AP: ['3008', '3020', '3158', '3111', '3047', '3009'],
  AD_CRIT: ['3008', '3006', '3047', '3111', '3009', '3158'],
  AD_ONHIT: ['3008', '3006', '3047', '3111', '3009', '3158'],
  AD_CASTER: ['3008', '3158', '3111', '3047', '3009', '3006'],
  TANK: ['3111', '3047', '3009', '3008', '3158'],
  SUPPORT: ['3158', '3009', '3111', '3047', '3020']
}

export function isObservedFinishedBoot(
  itemId: string,
  item: { types: readonly string[]; totalGold: number } | undefined
): boolean {
  return (
    itemId !== '1001' && Boolean(item?.types.includes('Boots')) && (item?.totalGold ?? 0) >= 900
  )
}

export function extractObservedTopShoes(
  pool: Record<string, { games: number; wins: number }>,
  items: Record<string, { types: readonly string[]; totalGold: number }>,
  heroGames: number,
  minGames = 80
): Array<{ itemId: string; games: number; wins: number; pickRate: number; winRate: number }> {
  return Object.entries(pool)
    .filter(
      ([itemId, row]) =>
        isObservedFinishedBoot(itemId, items[itemId]) &&
        Number.isFinite(row.games) &&
        row.games >= minGames &&
        Number.isFinite(row.wins) &&
        row.wins >= 0
    )
    .sort(
      (left, right) =>
        right[1].games - left[1].games ||
        right[1].wins / right[1].games - left[1].wins / left[1].games
    )
    .slice(0, 2)
    .map(([itemId, row]) => ({
      itemId,
      games: row.games,
      wins: Math.min(row.games, row.wins),
      pickRate: row.games / Math.max(1, heroGames),
      winRate: row.wins / row.games
    }))
}

/** Parse descriptive mechanics only. Ordinary recipe `into` edges are NOT evolution edges. */
const HARD_CC_FALLBACK = new Set([
  '1',
  '2',
  '3',
  '5',
  '9',
  '12',
  '13',
  '14',
  '16',
  '18',
  '19',
  '20',
  '24',
  '25',
  '26',
  '28',
  '31',
  '32',
  '33',
  '35',
  '37',
  '40',
  '44',
  '45',
  '48',
  '50',
  '53',
  '54',
  '56',
  '57',
  '58',
  '59',
  '60',
  '61',
  '62',
  '63',
  '64',
  '69',
  '72',
  '75',
  '77',
  '78',
  '79',
  '80',
  '85',
  '89',
  '90',
  '92',
  '98',
  '99',
  '103',
  '105',
  '106',
  '110',
  '111',
  '112',
  '113',
  '117',
  '120',
  '126',
  '127',
  '131',
  '134',
  '143',
  '154',
  '157',
  '161',
  '163',
  '164',
  '201',
  '202',
  '222',
  '223',
  '235',
  '245',
  '246',
  '254',
  '266',
  '267',
  '412',
  '516',
  '517',
  '526',
  '555',
  '777',
  '875',
  '901',
  '902',
  '910',
  '950'
])
const HARD_CC =
  /晕眩|眩晕|击飞|击退|禁锢|束缚|定身|压制|魅惑|恐惧|沉默|嘲讽|变形|睡眠|击晕|击退|挑飞|昏迷|stun|knock.?up|knockback|airborne|root|snare|suppress|charm|fear|silence|taunt|polymorph|sleep|immobiliz|disarm/i
function mechanicText(value: unknown): string {
  if (Array.isArray(value)) return value.map(mechanicText).join(' ')
  if (!isRecord(value)) return ''
  return Object.entries(value)
    .filter(([key]) => /name|description|tooltip/i.test(key))
    .map(([, child]) => (typeof child === 'string' ? child : mechanicText(child)))
    .join(' ')
}

export function buildSeedMechanics(
  bundle: Pick<
    SeedBundle,
    'items' | 'heroes' | 'augments' | 'coreBuilds' | 'heroItems' | 'heroAugmentItems'
  >,
  rawItems: unknown,
  rawChampions: unknown,
  rawChampionDetails: unknown = {},
  rawArena: unknown = {}
): SeedBundleV2Extensions {
  const itemData = isRecord(rawItems) && isRecord(rawItems.data) ? rawItems.data : {}
  const itemRecipes = buildItemRecipes(bundle, itemData)
  const championData =
    isRecord(rawChampions) && isRecord(rawChampions.data) ? Object.values(rawChampions.data) : []
  const championDetails = isRecord(rawChampionDetails) ? rawChampionDetails : {}
  const arenaData = isRecord(rawArena) && Array.isArray(rawArena.augments) ? rawArena.augments : []
  const itemConstraints: Record<string, ItemConstraint> = {}
  for (const [id, item] of Object.entries(bundle.items)) {
    const row = itemData[id]
    const d = isRecord(row) ? row : {}
    const stats = isRecord(d.stats) ? d.stats : {}
    const gold = isRecord(d.gold) ? d.gold : {}
    const text = `${str(d.description)} ${item.fullDesc}`.replace(/<[^>]+>/g, ' ')
    const effects = isRecord(d.effect) ? d.effect : {}
    const maps = isRecord(d.maps) ? d.maps : null
    const allowedMap = !maps || maps['12'] !== false
    const questOnly = id === '226668' || /需要强化符文|专属海克斯任务/.test(item.fullDesc)
    const purchasable =
      gold.purchasable === true &&
      d.inStore !== false &&
      allowedMap &&
      !d.requiredAlly &&
      !d.requiredChampion &&
      !questOnly
    itemConstraints[id] = {
      purchasable,
      acquisition: purchasable ? 'shop' : 'quest',
      evolvesInto: ITEM_EVOLUTIONS[id] ? [...ITEM_EVOLUTIONS[id]] : undefined,
      exclusiveGroups: [
        ...Object.entries(ITEM_EXCLUSIVE_GROUPS)
          .filter(([, group]) => group.includes(id))
          .map(([group]) => group),
        ...ids(d.groups)
      ],
      ...(/仅限远程|仅远程|Must be Ranged|Ranged Only/i.test(text) || id === '3085'
        ? { rangeReq: 'ranged' as const }
        : /仅限近战|仅近战|Must be Melee|Melee Only/i.test(text)
          ? { rangeReq: 'melee' as const }
          : {}),
      armor: num(stats.FlatArmorMod),
      mr: num(stats.FlatSpellBlockMod),
      hp: num(stats.FlatHPPoolMod),
      ap: num(stats.FlatMagicDamageMod),
      ad: num(stats.FlatPhysicalDamageMod),
      hasHeal: /生命偷取|全能吸血|治疗|lifesteal|omnivamp/i.test(text),
      hasAntiHeal: /重伤|grievous wounds/i.test(text),
      hasCrit: num(stats.FlatCritChanceMod) > 0,
      hasOnHit: /攻击特效|附带.*伤害|on.hit/i.test(text) || Boolean(effects.onHit)
    }
  }
  const heroCombatProfiles: Record<string, HeroCombatProfile> = {}
  for (const entry of championData) {
    if (!isRecord(entry) || !isRecord(entry.stats)) continue
    const id = str(entry.key)
    const hero = bundle.heroes[id]
    if (!hero || !num(entry.stats.attackrange)) continue
    const detail = championDetails[id]
    const text = mechanicText(isRecord(detail) ? [detail.passive, detail.spells] : [])
    heroCombatProfiles[id] = {
      attackRange: num(entry.stats.attackrange),
      magicDamageShare: hero.damageType === 'AP' ? 0.8 : hero.damageType === 'AD' ? 0.2 : 0.5,
      damageShareSource: 'role-prior',
      hasHardCc: HARD_CC.test(text) || HARD_CC_FALLBACK.has(id),
      isHeavyHealer: [
        '8',
        '16',
        '19',
        '36',
        '37',
        '50',
        '154',
        '266',
        '267',
        '350',
        '517'
      ].includes(id),
      isHeavyShielder: ['40', '43', '117', '147', '497', '98', '223', '89', '111', '61'].includes(
        id
      ),
      isHeavyPoke: [
        '101',
        '115',
        '99',
        '126',
        '76',
        '110',
        '96',
        '81',
        '161',
        '142',
        '45',
        '143',
        '63'
      ].includes(id),
      isDiveThreat: hero.roles.includes('assassin') || hero.roles.includes('fighter')
    }
  }
  const augmentEffects: Record<string, AugmentEffect> = {}
  const arenaByName = new Map(arenaData.filter(isRecord).map((row) => [str(row.name), row]))
  for (const [id, augment] of Object.entries(bundle.augments)) {
    const text = `${augment.name} ${augment.desc}`
    const effect: AugmentEffect = { synergyTags: augment.tags }
    if (augment.name === '亮出你的剑') effect.rangeChange = 'melee'
    const range = /(?:获得|增加|提高)\s*(\d+)\s*(?:额外)?攻击距离/.exec(text)
    const arenaAugment = arenaByName.get(augment.name)
    const dataValues = isRecord(arenaAugment?.dataValues) ? arenaAugment.dataValues : {}
    const rangedValues = Array.isArray(dataValues.RangedRangeIncrease)
      ? dataValues.RangedRangeIncrease
      : null
    const meleeValues = Array.isArray(dataValues.MeleeRangeIncrease)
      ? dataValues.MeleeRangeIncrease
      : null
    if (range) effect.rangeBonus = Number(range[1])
    else if (rangedValues && typeof rangedValues[0] === 'number')
      effect.rangeBonus = rangedValues[0]
    if (meleeValues && typeof meleeValues[0] === 'number') effect.rangeBonusMelee = meleeValues[0]
    if (id === '1170' && !effect.rangeBonus) effect.rangeBonus = 100
    if (id === '1071' && !effect.rangeBonus) effect.rangeBonus = 150
    const gold = /(?:获得|提供|赠送)\s*(\d+)\s*(?:枚)?金币/.exec(text)
    if (gold) effect.grantsGold = Number(gold[1])
    for (const [itemId, item] of Object.entries(bundle.items)) {
      if (!item.name || !text.includes(item.name)) continue
      const escaped = item.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      if (new RegExp(`(?:获得|赠送|给予)(?:一个|一件|一把|一根|一顶)?\\s*${escaped}`).test(text))
        (effect.givesItems ??= []).push(itemId)
    }
    const named: Record<string, AugmentEffect> = {
      沃格勒特的巫师帽: {
        requiredItems: ['3089', '3157'],
        givesItems: ['1058'],
        combinesInto: '228002',
        shiftsStyleTo: 'AP'
      },
      终极九头蛇: {
        requiredItems: ['3074', '3748', '6698'],
        givesItems: ['3077'],
        combinesInto: '226668',
        allowsExclusiveGroups: ['hydra']
      },
      超级九头蛇: { requiredItems: ['3074', '3748', '6698'], allowsExclusiveGroups: ['hydra'] },
      艾卡西亚的陷落: {
        requiredItems: ['3068', '6664'],
        givesItems: ['6660'],
        combinesInto: '223069',
        allowsExclusiveGroups: ['immolate']
      },
      钢化你心: { requiredItems: ['3084'] },
      '升级：中娅': { requiredItems: ['3157'] },
      '升级：献祭': { anyOfItems: ['3068', '6664'] },
      '升级：耀光': { anyOfItems: [...SHEEN_COMPLETE_ITEM_IDS] },
      死之舞: { grantsSummonerSpells: ['与死亡共舞一曲', 'DanceWithDeath'] },
      '升级：收集者': { requiredItems: ['6676'] },
      '升级：无尽之刃': { requiredItems: ['3031'] },
      物理转魔法: { shiftsStyleTo: 'AP' },
      魔法转物理: { shiftsStyleTo: 'AD_CRIT' },
      小丑学院: { grantsSummonerSpells: ['欺诈魔术', 'Deceive', 'ClownCollege'] }
    }
    const upgrade = /^升级[：:](.+)$/.exec(augment.name)?.[1]?.trim()
    const exactItem = upgrade
      ? Object.values(bundle.items).find((item) => item.name === upgrade)
      : undefined
    if (upgrade && exactItem && augment.name !== '升级：耀光') effect.requiredItems = [exactItem.id]
    Object.assign(effect, named[augment.name])
    augmentEffects[id] = effect
  }
  const heroBuildPaths = buildHeroPaths(bundle, itemConstraints)
  return { itemConstraints, itemRecipes, heroCombatProfiles, augmentEffects, heroBuildPaths }
}

function buildItemRecipes(
  bundle: Pick<SeedBundle, 'items'>,
  itemData: Record<string, unknown>
): Record<string, ItemRecipe> {
  const recipes: Record<string, ItemRecipe> = {}
  const visited = new Set<string>()
  const visit = (id: string): void => {
    if (visited.has(id)) return
    visited.add(id)
    const raw = itemData[id]
    if (!isRecord(raw)) return
    const gold = isRecord(raw.gold) ? raw.gold : {}
    const totalGold = Math.max(0, Math.trunc(num(gold.total)))
    const from = ids(raw.from)
    if (!from.length || !totalGold) return
    for (const childId of from) {
      if (!bundle.items[childId]) {
        const child = itemData[childId]
        if (isRecord(child)) {
          const childGold = isRecord(child.gold) ? child.gold : {}
          bundle.items[childId] = {
            id: childId,
            name: str(child.name) || childId,
            iconUrl: `https://game.gtimg.cn/images/lol/act/img/item/${childId}.png`,
            category: 'other',
            types: ids(child.tags),
            totalGold: Math.max(0, Math.trunc(num(childGold.total))),
            brief: str(child.plaintext),
            fullDesc: ''
          }
        }
      }
      visit(childId)
    }
    const componentGold = from.reduce(
      (sum, childId) => sum + (bundle.items[childId]?.totalGold ?? 0),
      0
    )
    recipes[id] = { from, totalGold, baseGold: Math.max(0, totalGold - componentGold) }
  }
  for (const id of Object.keys(bundle.items)) visit(id)
  return recipes
}

function buildHeroPaths(
  bundle: Pick<SeedBundle, 'coreBuilds' | 'heroItems' | 'heroes' | 'items' | 'heroAugmentItems'>,
  itemConstraints: Record<string, ItemConstraint>
): NonNullable<SeedBundleV2Extensions['heroBuildPaths']> {
  const paths: NonNullable<SeedBundleV2Extensions['heroBuildPaths']> = {}
  for (const [heroId, builds] of Object.entries(bundle.coreBuilds)) {
    const itemSamples = collectHeroItemSamples(bundle, heroId)
    const topItemGames = (bundle.heroItems[heroId] ?? []).reduce(
      (max, row) => Math.max(max, row[1]),
      0
    )
    const minLaterItemGames = Math.max(80, Math.round(topItemGames * 0.015))
    const rows = builds.flatMap((build, index) => {
      const coreItems = build.items.filter((id) => Boolean(id))
      if (coreItems.length < 3 || build.games < 50) return []
      const style = inferBuildStyle(
        coreItems,
        bundle.items,
        itemConstraints,
        bundle.heroes[heroId]?.damageType
      )
      const heroPrior = bundle.heroes[heroId]?.smoothedWinRate ?? 0.5
      const laterItems = [...itemSamples.entries()]
        .filter(
          ([itemId, sample]) =>
            !coreItems.includes(itemId) &&
            sample.games >= minLaterItemGames &&
            styleForItem(
              bundle.items[itemId],
              itemConstraints[itemId],
              bundle.heroes[heroId]?.damageType
            ) === style
        )
        .sort((a, b) => {
          const scoreOf = (s: { games: number; wins: number }) =>
            (s.wins + heroPrior * 200) / (s.games + 200) +
            Math.min(0.018, Math.log10(Math.max(10, s.games)) * 0.005)
          return scoreOf(b[1]) - scoreOf(a[1]) || b[1].games - a[1].games
        })
        .slice(0, 10)
        .map(([itemId, sample]) => ({ itemId, games: Math.min(sample.games, build.games) }))
      return [
        {
          id: `${heroId}-${style.toLowerCase()}-${index + 1}`,
          style,
          label: `AramHex 核心组合；后续装备为英雄级独立样本参考（非联合路径样本）`,
          games: build.games,
          wins: Math.min(build.games, Math.round(build.games * build.winRate)),
          coreItems,
          boots: heroPathBoots(bundle, heroId, style),
          laterItems,
          source: 'derived-from-aramhex' as const
        }
      ]
    })
    const existingStyles = new Set(rows.map((row) => row.style))
    const hero = bundle.heroes[heroId]
    const minDerivedItemGames = Math.max(80, Math.round(topItemGames * 0.015))
    const byStyle = new Map<
      EffectiveBuildStyle,
      Array<{ itemId: string; games: number; wins: number }>
    >()
    for (const [itemId, games, wins] of bundle.heroItems[heroId] ?? []) {
      const item = bundle.items[itemId]
      const style = item ? styleForItem(item, itemConstraints[itemId], hero?.damageType) : undefined
      if (!style || existingStyles.has(style) || games < minDerivedItemGames) continue
      // Pure enchanter supports should not synthesize low-pick AP derived routes from stray AP items.
      if (
        style === 'AP' &&
        existingStyles.has('SUPPORT') &&
        hero?.roles[0] === 'support' &&
        games < Math.round(topItemGames * 0.04)
      ) {
        continue
      }
      const samples = byStyle.get(style) ?? []
      samples.push({ itemId, games, wins })
      byStyle.set(style, samples)
    }
    const derivedStyles = [...byStyle.entries()]
      .map(([style, samples]) => ({ style, samples: samples.sort((a, b) => b.games - a.games) }))
      .filter(({ samples }) => samples.length >= 3)
      .sort(
        (a, b) =>
          b.samples.slice(0, 3).reduce((sum, row) => sum + row.games, 0) -
          a.samples.slice(0, 3).reduce((sum, row) => sum + row.games, 0)
      )
      .slice(0, 2)
    for (const { style, samples } of derivedStyles) {
      const topItems = samples.slice(0, 3)
      const games = Math.min(...topItems.map((row) => row.games))
      const observedRate =
        topItems.reduce((sum, row) => sum + row.wins / Math.max(1, row.games), 0) / topItems.length
      rows.push({
        id: `${heroId}-${style.toLowerCase()}-derived`,
        style,
        label: `AramHex 单品样本衍生路线；装备选择与胜率均非联合路径实测`,
        games,
        wins: Math.min(games, Math.round(games * observedRate)),
        coreItems: topItems.map((row) => row.itemId),
        boots: heroPathBoots(bundle, heroId, style),
        laterItems: samples
          .filter((row) => !topItems.some((core) => core.itemId === row.itemId))
          .slice(0, 8)
          .map((row) => ({ itemId: row.itemId, games: row.games })),
        source: 'derived-from-aramhex'
      })
    }
    if (rows.length) paths[heroId] = rows
  }
  return paths
}

const FALLBACK_BOOTS: Record<EffectiveBuildStyle, string[]> = {
  AP: ['3020', '3158'],
  AD_CRIT: ['3006'],
  AD_ONHIT: ['3006'],
  AD_CASTER: ['3158'],
  TANK: ['3111', '3047'],
  SUPPORT: ['3158']
}

function heroPathBoots(
  bundle: Pick<SeedBundle, 'heroes' | 'items'>,
  heroId: string,
  style: EffectiveBuildStyle
): string[] {
  const compatible = STYLE_COMPATIBLE_BOOTS[style]
  const preferredOrder = FALLBACK_BOOTS[style]
  const observed = (bundle.heroes[heroId]?.topShoes ?? [])
    .map((row) => row.itemId)
    .filter((itemId) => Boolean(bundle.items[itemId]) && compatible.includes(itemId))
    .sort(
      (a, b) =>
        Number(preferredOrder.includes(b)) - Number(preferredOrder.includes(a)) ||
        compatible.indexOf(a) - compatible.indexOf(b)
    )
    .slice(0, 2)
  if (observed.length) return observed
  return preferredOrder.filter((itemId) => Boolean(bundle.items[itemId])).slice(0, 2)
}

function collectHeroItemSamples(
  bundle: Pick<SeedBundle, 'heroItems' | 'heroAugmentItems'>,
  heroId: string
): Map<string, { games: number; wins: number }> {
  const samples = new Map(
    (bundle.heroItems[heroId] ?? []).map(([itemId, games, wins]) => [
      itemId,
      { games, wins: Math.min(games, wins) }
    ])
  )
  for (const rows of Object.values(bundle.heroAugmentItems[heroId] ?? {})) {
    for (const [itemId, , games, wins] of rows) {
      const prev = samples.get(itemId)
      if (!prev || games > prev.games) {
        samples.set(itemId, { games, wins: Math.min(games, wins) })
      }
    }
  }
  return samples
}

function styleForItem(
  item: SeedBundle['items'][string],
  constraint: ItemConstraint | undefined,
  damageType?: string
): 'AP' | 'AD_CRIT' | 'AD_ONHIT' | 'AD_CASTER' | 'TANK' | 'SUPPORT' | undefined {
  if (!item || !constraint) return undefined
  if (isSupportSeedItem(item)) return 'SUPPORT'
  if (
    item.category === 'tank' ||
    (constraint.hp ?? 0) >= 600 ||
    (constraint.armor ?? 0) >= 40 ||
    (constraint.mr ?? 0) >= 40
  )
    return 'TANK'
  const isHybridOnHitCarry =
    (constraint.hasOnHit || item.types.includes('OnHit')) &&
    item.types.includes('AttackSpeed') &&
    (item.types.includes('Damage') || !item.types.includes('SpellDamage'))
  if (isHybridOnHitCarry) return 'AD_ONHIT'
  if (constraint.ap && constraint.ap > (constraint.ad ?? 0) * 1.2) return 'AP'
  if (item.types.includes('SpellDamage')) return 'AP'
  if (item.types.includes('CriticalStrike') || constraint.hasCrit) return 'AD_CRIT'
  if (item.types.includes('AbilityHaste') || item.types.includes('ArmorPenetration'))
    return 'AD_CASTER'
  return damageType === 'AP' ? 'AP' : damageType === 'TANK' ? 'TANK' : 'AD_CRIT'
}

function inferBuildStyle(
  itemIds: string[],
  items: SeedBundle['items'],
  constraints: Record<string, ItemConstraint>,
  damageType?: string
): 'AP' | 'AD_CRIT' | 'AD_ONHIT' | 'AD_CASTER' | 'TANK' | 'SUPPORT' {
  if (itemIds.filter((id) => isSupportSeedItem(items[id])).length >= 2) return 'SUPPORT'
  let ap = 0
  let ad = 0
  let onhit = 0
  let tank = 0
  for (const id of itemIds) {
    const item = constraints[id]
    if (!item) continue
    ap += item.ap ?? 0
    ad += item.ad ?? 0
    if (item.hasOnHit) onhit++
    if ((item.armor ?? 0) >= 40 || (item.mr ?? 0) >= 40 || (item.hp ?? 0) >= 600) tank++
  }
  if (tank >= 2) return 'TANK'
  if (ap > ad * 1.2) return 'AP'
  if (onhit >= 2) return 'AD_ONHIT'
  if (ad > ap * 1.2) return itemIds.some((id) => constraints[id]?.hasCrit) ? 'AD_CRIT' : 'AD_CASTER'
  return damageType === 'AP'
    ? 'AP'
    : damageType === 'TANK'
      ? 'TANK'
      : damageType === 'AD'
        ? 'AD_CRIT'
        : 'AD_CASTER'
}

function isSupportSeedItem(item: SeedBundle['items'][string] | undefined): boolean {
  return Boolean(
    item &&
    (item.category === 'support' ||
      [
        '6617',
        '3107',
        '3504',
        '6620',
        '6621',
        '4005',
        '6616',
        '3222',
        '3190',
        '2065',
        '2526',
        '2530',
        '124011'
      ].includes(item.id) ||
      /耳语头环|歌之权冠|圣洁珠光|治疗和护盾强度/.test(
        `${item.name} ${item.brief} ${item.fullDesc}`
      ))
  )
}
