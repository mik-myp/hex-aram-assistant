import type {
  DynamicBuildStep,
  EffectiveBuildStyle,
  GameLiveState,
  SeedBundle,
  TacticalAdvice
} from '@shared/types'
import { normalizeCritChance } from '@shared/liveStats'
import { buildAugmentMechanicsIndex, type AugmentMechanic } from './augmentMechanicsIndex'
import { completedItemIds } from './itemConstraints'
import type { GlobalMatchContext } from './matchContext'

const STATS = [
  '法术强度',
  '攻击力',
  '攻击速度',
  '暴击几率',
  '技能急速',
  '护甲穿透',
  '法术穿透',
  '最大生命值',
  '护甲',
  '魔法抗性',
  '全能吸血',
  '治疗和护盾强度',
  '移动速度',
  '韧性'
] as const
type Stat = (typeof STATS)[number]
type Focus = NonNullable<TacticalAdvice['anvilFocus']>
// Ranking points encode mechanism preferences; they are not measured yields or win rates.
const BASE: Record<EffectiveBuildStyle, readonly number[]> = {
  AP: [100, 0, 8, 2, 88, 0, 72, 35, 12, 12, 44, 8, 56, 40],
  AD_CRIT: [0, 100, 78, 95, 40, 72, 0, 35, 12, 12, 55, 0, 60, 40],
  AD_ONHIT: [20, 88, 105, 30, 35, 70, 30, 40, 15, 15, 65, 0, 60, 40],
  AD_CASTER: [0, 95, 35, 15, 105, 80, 0, 40, 15, 15, 45, 0, 65, 40],
  TANK: [15, 15, 15, 0, 75, 0, 0, 100, 90, 90, 30, 35, 55, 65],
  SUPPORT: [65, 0, 15, 0, 90, 0, 25, 55, 30, 30, 20, 105, 65, 50]
}

export interface StatAnvilInputs {
  bundle?: SeedBundle
  state?: GameLiveState
  pendingItems?: readonly DynamicBuildStep[]
}

function fountainHighlight(ctx: GlobalMatchContext, inputs: StatAnvilInputs): string | undefined {
  const { bundle, state, pendingItems } = inputs
  if (
    ctx.pickedMetas.some(
      (meta) =>
        ['1402', '1403', '1404'].includes(meta.id) || /^属性(?:叠属性)*[！!]$/.test(meta.name)
    ) ||
    state?.pickedAugmentIds.some((id) => ['1402', '1403', '1404'].includes(id))
  )
    return '已拿属性铁砧海克斯，按词条机制挑选'
  // Without a shopping plan, absence of pending equipment cannot be established.
  if (!state || !pendingItems || pendingItems.some((step) => !step.owned)) return undefined
  if (bundle && completedItemIds(bundle, state.currentItemIds).length >= 5)
    return '路线大件已齐，多余金币可参考属性铁砧'
  if (state.currentLevel >= 16) return '高等级且无待购装备，可参考属性铁砧'
  return undefined
}

export function adviseStatAnvil(ctx: GlobalMatchContext, inputs: StatAnvilInputs = {}): Focus {
  const rows = STATS.map((stat, index) => ({
    stat,
    score: BASE[ctx.effectiveStyle][index],
    reasons: [`${ctx.route.title}属性基线`],
    avoid: false
  }))
  const boost = (stat: Stat, points: number, reason: string): void => {
    const row = rows.find((row) => row.stat === stat)!
    row.score += points
    row.reasons.push(reason)
  }
  const { threatRadar: radar } = ctx
  if (radar.enemyApRatio >= 0.65) boost('魔法抗性', 75, '敌方法伤占比较高')
  if (radar.enemyAdRatio >= 0.68 || ctx.enemyCritThreats >= 2)
    boost('护甲', 75, '敌方物理或暴击威胁较高')
  if (ctx.enemyArmorStackers >= 2 && ctx.effectiveStyle.startsWith('AD_'))
    boost('护甲穿透', 65, '敌方多人堆护甲')
  if (ctx.enemyMrStackers >= 2 && ['AP', 'AD_ONHIT'].includes(ctx.effectiveStyle))
    boost('法术穿透', 65, '敌方多人堆魔抗')
  const hardCc = inputs.bundle
    ? ctx.enemies.filter((hero) => inputs.bundle?.heroCombatProfiles?.[hero.id]?.hasHardCc).length
    : (radar.enemyCcThreat ?? 0)
  if (hardCc >= 3) boost('韧性', 95, '敌方至少三名英雄有硬控，韧性仅缓解可减免控制')
  if (ctx.enemyPokeThreat >= 2) {
    boost('移动速度', 40, '敌方强消耗，便于躲技能与拉扯')
    boost('全能吸血', 40, '敌方强消耗，补充伤害续航')
  }

  const index = buildAugmentMechanicsIndex(
    Object.fromEntries(ctx.pickedMetas.map((meta) => [meta.id, meta]))
  )
  const mechanic = (key: AugmentMechanic): number =>
    Math.max(0, ...Object.values(index).map((vector) => vector[key]))
  const synergy = (key: AugmentMechanic, stat: Stat, points: number, reason: string): void => {
    if (mechanic(key) > 0) boost(stat, points * mechanic(key), reason)
  }
  synergy('spellCrit', '暴击几率', 120, '已拿技能/特效暴击机制，法系也可利用暴击')
  synergy('healthScale', '最大生命值', 65, '已拿生命成长机制')
  synergy('resistScale', '护甲', 45, '已拿双抗承伤机制')
  synergy('resistScale', '魔法抗性', 45, '已拿双抗承伤机制')
  synergy('onHitAttackSpeed', '攻击速度', 75, '已拿攻速或攻击特效机制')
  synergy('healShield', '治疗和护盾强度', 65, '已拿治疗/护盾机制')
  if (mechanic('statConversion') > 0) {
    const names = ctx.pickedMetas.map((meta) => meta.name).join(' ')
    if (/物理转魔法/.test(names)) {
      boost('法术强度', 60, '物理转魔法：优先转换后的法强')
      boost('攻击力', 30, '额外攻击力可转为法强，具体收益取决于转换比例')
    } else if (/魔法转物理/.test(names)) {
      boost('攻击力', 60, '魔法转物理：优先转换后的攻击力')
      boost('法术强度', 30, '法强可转为额外攻击力，具体收益取决于转换比例')
    } else if (/物法皆修/.test(names)) {
      boost('法术强度', 40, '物法皆修兼顾双属性')
      boost('攻击力', 40, '物法皆修兼顾双属性')
      boost('攻击速度', 25, '攻击触发物法皆修成长')
    }
  }

  const crit = inputs.state?.liveStats?.stats.critChance
  const rangedCarry =
    (inputs.state?.liveStats?.stats.attackRange ??
      (ctx.myHero && inputs.bundle?.heroCombatProfiles?.[ctx.myHero.id]?.attackRange) ??
      0) >= 300 &&
    !ctx.myHero?.roles.some((role) => role === 'tank' || role === 'fighter') &&
    ['AP', 'AD_CRIT', 'AD_ONHIT', 'AD_CASTER'].includes(ctx.effectiveStyle)
  for (const row of rows) {
    if (
      row.stat === '暴击几率' &&
      crit !== undefined &&
      Number.isFinite(crit) &&
      normalizeCritChance(crit) >= 0.9
    ) {
      row.avoid = true
      row.reasons = ['暴击率已近满，铁砧避选暴击防溢出']
    } else if (rangedCarry && ['护甲', '魔法抗性'].includes(row.stat)) {
      row.avoid = true
      row.reasons = ['脆皮远程输出路线，单抗收益有限，优先走位或完整生存路线']
    } else if (row.score <= 0) {
      row.avoid = true
      row.reasons = ['当前路线缺少对应收益机制']
    }
  }
  rows.sort(
    (a, b) =>
      Number(a.avoid) - Number(b.avoid) ||
      b.score - a.score ||
      STATS.indexOf(a.stat) - STATS.indexOf(b.stat)
  )
  const useful = rows.filter((row) => !row.avoid)
  const highlightReason = fountainHighlight(ctx, inputs)
  return {
    primary: useful
      .slice(0, 2)
      .map((row) => row.stat)
      .join(' / '),
    secondary: useful
      .slice(2, 4)
      .map((row) => row.stat)
      .join(' / '),
    reason: `机制规则参考：${[...new Set(useful.slice(0, 2).flatMap((row) => row.reasons))].join('；')}`,
    avoid:
      rows
        .filter((row) => row.avoid)
        .map((row) => `${row.stat}（${row.reasons[0]}）`)
        .join('；') || undefined,
    rankedStats: rows.map((row, i) => ({
      stat: row.stat,
      tier: row.avoid ? 'avoid' : i < 2 ? 'top' : 'good',
      reason: row.reasons.join('；')
    })),
    highlightInFountain: Boolean(highlightReason),
    ...(highlightReason ? { highlightReason } : {})
  }
}
