import type { AugmentMeta, LocalMatchHistoryRecord, MatchRecapInsight, MatchRecapTag, SeedBundle } from '@shared/types'
import { findGoldenAugmentCombo } from './augmentCombos'
import { buildAugmentMechanicsIndex, type AugmentMechanic } from './augmentMechanicsIndex'
import { buildItemFeatureIndex, type ItemFeature } from './itemFeatureIndex'

export function matchGoldenComboNames(ids: readonly string[], bundle: SeedBundle | null | undefined): string[] {
  if (!bundle) return []
  const metas = [...new Set(ids)].map(id => bundle.augments[id]).filter((v): v is AugmentMeta => Boolean(v))
  const names = new Set<string>()
  for (let i = 0; i < metas.length; i++) for (let j = i + 1; j < metas.length; j++) {
    const hit = findGoldenAugmentCombo([metas[i]], metas[j])
    if (hit) names.add(hit.comboName)
  }
  return [...names]
}

const synergyRules: Array<{ mechanic: AugmentMechanic; feature: ItemFeature; label: string }> = [
  { mechanic: 'burnDot', feature: 'burn', label: '灼烧机制与灼烧装契合' },
  { mechanic: 'itemHaste', feature: 'activeOrProcCd', label: '装备急速与冷却装契合' },
  { mechanic: 'spellCrit', feature: 'crit', label: '法术暴击与暴击装契合' },
  { mechanic: 'sheenWeave', feature: 'sheen', label: '技能穿插与咒刃装契合' },
  { mechanic: 'onHitAttackSpeed', feature: 'onHit', label: '攻击特效与特效装契合' }
]

/** Deterministic qualitative recap of observed picks and static mechanisms; no invented match telemetry. */
export function buildMatchRecap(
  record: LocalMatchHistoryRecord,
  bundle?: SeedBundle | null,
  favoriteAugmentIds: readonly string[] = []
): MatchRecapInsight {
  const tags: MatchRecapTag[] = []
  const add = (tone: MatchRecapTag['tone'], label: string, detail: string): void => { tags.push({ tone, label, detail }) }
  const golden = record.goldenComboNames?.length ? [...new Set(record.goldenComboNames)]
    : matchGoldenComboNames(record.pickedAugmentIds, bundle)
  const picked = [...new Set(record.pickedAugmentIds)]
  const favorites = new Set(favoriteAugmentIds)
  const matchedWishlistIds = picked.filter(id => favorites.has(id))
  if (golden.length) add('highlight', '黄金连招达成', golden.join('、'))
  if (matchedWishlistIds.length) add('highlight', '心愿卡实战命中', matchedWishlistIds
    .map(id => bundle?.augments[id]?.name ?? `海克斯 #${id}`).join('、'))
  if (bundle) {
    const features = buildItemFeatureIndex(bundle)
    const items = record.finalItemIds.map(id => bundle.items[id]).filter(Boolean)
    const has = (feature: ItemFeature): boolean => record.finalItemIds.some(id => (features[id]?.[feature] ?? 0) >= 0.55)
    const knownItems = record.finalItemIds.every(id => Boolean(bundle.items[id]))
    const metas = Object.fromEntries(picked.flatMap(id => bundle.augments[id] ? [[id, bundle.augments[id]]] : []))
    const mechanics = buildAugmentMechanicsIndex(metas)
    const synergy = synergyRules.find(rule => picked.some(id => (mechanics[id]?.[rule.mechanic] ?? 0) >= 0.8) && has(rule.feature))
    if (synergy) {
      const augment = picked.find(id => (mechanics[id]?.[synergy.mechanic] ?? 0) >= 0.8)!
      const item = items.find(item => features[item.id]?.[synergy.feature] >= 0.55)!
      add('highlight', synergy.label, `已选【${bundle.augments[augment].name}】与成装【${item.name}】有静态机制联动，不代表实测伤害提升。`)
    }
    if ((record.enemyHealThreat ?? 0) >= 2) {
      if (has('antiHeal')) add('highlight', '对策重伤到位', '敌方有多名强回复英雄，本局装备已包含重伤。')
      else if (record.allyHasAntiHeal === false && knownItems) add('warn', '敌方多回复但全队缺重伤', '归档快照中己方与队友均未观察到重伤装备，下局可优先补位。')
      else if (record.allyHasAntiHeal === true) add('tip', '队友已补重伤', '归档快照中队友已携带重伤装备，可结合实际覆盖范围分工。')
    }
    if ((record.enemyTankCount ?? 0) >= 2) {
      if (has('armorPenPct') || has('magicPenPct') || has('maxHpDamage')) add('tip', '打坦对策到位', '最终装备包含百分比穿透或生命值伤害机制。')
      else if (knownItems) add('warn', '多前排可补打坦装', '敌方多前排，最终装备未观察到百分比穿透或生命值伤害机制。')
    }
    const hero = bundle.heroes[record.heroId]
    const frontline = record.buildStyle === 'TANK' || (record.buildStyle !== undefined && hero?.roles.includes('fighter'))
    if (frontline && record.enemyApRatio !== undefined) {
      const focus = record.enemyApRatio >= 0.65 ? 'mr' : record.enemyApRatio <= 0.35 ? 'armor' : null
      if (focus && (has(focus) || knownItems)) add(has(focus) ? 'tip' : 'warn',
        has(focus) ? `${focus === 'mr' ? '魔抗' : '护甲'}对策到位` : `前排可补${focus === 'mr' ? '魔抗' : '护甲'}`,
        '基于归档的敌方物法倾向估算与最终装备特征，非实际承伤统计。')
    }
  }
  if (tags.length < 4 && record.kills !== undefined && record.deaths !== undefined && record.assists !== undefined) {
    add('tip', '本局 KDA 存档', `${record.kills}/${record.deaths}/${record.assists}；仅记录击杀、阵亡与助攻，不推断伤害或贡献率。`)
  }
  if (tags.length < 4) add('tip', '成装快照', `记录 ${record.finalItemIds.length} 件装备、${picked.length} 张海克斯${record.patch ? `，补丁 ${record.patch}` : '；旧记录无阵容快照时省略局势判断'}。`)
  const headline = record.result === 'win' ? (golden.length ? '天胡连招取胜' : '海斗对局取胜')
    : record.result === 'loss' ? '海斗败局复盘' : '海斗战绩存档'
  return { headline, tags: tags.slice(0, 4), matchedWishlistIds }
}
