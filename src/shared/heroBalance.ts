export type BalanceSkillSlot = 'P' | 'Q' | 'W' | 'E' | 'R'

export interface HeroSkillBalanceAdjustment {
  slot: BalanceSkillSlot
  skillName: string
  metric: string
  /** Formatted override value(s) in ARAM: Mayhem (Kiwi / ARAM). */
  value: string
  /** Formatted Summoner's Rift base value(s) for comparison. */
  baseValue?: string
  /** 'buff' when favorable, 'nerf' when weakened, 'adjust' when mixed/neutral. */
  direction: 'buff' | 'nerf' | 'adjust'
  mode: 'Kiwi' | 'ARAM'
}

interface CDragonSpellDataValue {
  name?: string
  values?: number[]
}

interface CDragonModeOverrideBlock {
  SpellDataValues?: CDragonSpellDataValue[]
}

interface CDragonSpellRecord {
  mSpell?: {
    DataValues?: CDragonSpellDataValue[]
    DataValuesModeOverride?: Record<string, CDragonModeOverrideBlock | undefined>
    Cooldown?: { values?: number[] }
    cooldownTime?: number[]
    '{f9c2333e}'?: Record<string, { value?: number[] } | undefined>
  }
}

interface CDragonRootRecord {
  spellNames?: string[]
  mCharacterPassiveSpell?: string
}

export interface CDragonChampionDetailLike {
  passive?: { name?: string }
  spells?: Array<{
    spellKey?: string
    name?: string
    maxLevel?: number
    cooldownCoefficients?: number[]
  }>
}

const METRIC_LABELS: Record<string, { label: string; isPercent?: boolean; lowerIsBuff?: boolean }> =
  {
    Cooldown: { label: '冷却时间', lowerIsBuff: true },
    BaseDamage: { label: '基础伤害' },
    Damage: { label: '技能伤害' },
    MaxDamage: { label: '最大伤害' },
    MinDamage: { label: '最小伤害' },
    BonusDamage: { label: '额外伤害' },
    APRatio: { label: '法强加成', isPercent: true },
    BaseAPRatio: { label: '基础法强加成', isPercent: true },
    EmpoweredAPRatio: { label: '强化法强加成', isPercent: true },
    APRatioPerMine: { label: '单雷法强加成', isPercent: true },
    APRatioPerTick: { label: '持续法强加成', isPercent: true },
    ADRatio: { label: '攻击力加成', isPercent: true },
    BonusADRatio: { label: '额外攻击力加成', isPercent: true },
    TotalADRatio: { label: '总攻击力加成', isPercent: true },
    BaseShield: { label: '基础护盾' },
    ShieldAmount: { label: '护盾值' },
    ShieldBase: { label: '基础护盾' },
    ShieldRatio: { label: '护盾倍率', isPercent: true },
    BaseHeal: { label: '基础治疗' },
    HealAmount: { label: '治疗量' },
    HealRatio: { label: '治疗倍率', isPercent: true },
    HealingRatio: { label: '治疗倍率', isPercent: true },
    SlowAmount: { label: '减速幅度', isPercent: true },
    SlowPercent: { label: '减速幅度', isPercent: true },
    MoveSpeedPercent: { label: '移速加成', isPercent: true },
    AttackSpeedPercent: { label: '攻速加成', isPercent: true },
    DamageReduction: { label: '伤害减免', isPercent: true },
    Duration: { label: '持续时间' },
    MineDuration: { label: '地雷持续时间' },
    MushroomDuration: { label: '蘑菇持续时间' },
    ShieldDuration: { label: '护盾持续时间' },
    StunDuration: { label: '眩晕时长' },
    RootDuration: { label: '禁锢时长' },
    StructureDamageRatio: { label: '对建筑伤害倍率', isPercent: true },
    TurretDestroyPercent: { label: '防御塔斩杀阈值', isPercent: true },
    AccelerandoCap: { label: '渐快层数上限' },
    AccelerandoUltCDR: { label: '大招冷却缩减' },
    PassiveCooldownReduction: { label: '被动冷却缩减' },
    MaxStacks: { label: '最大层数' },
    MaxAmmo: { label: '最大充能数' },
    AmmoRechargeTime: { label: '充能时间', lowerIsBuff: true },
    CooldownReduction: { label: '冷却缩减' },
    ManaCost: { label: '法力消耗', lowerIsBuff: true },
    Cost: { label: '技能消耗', lowerIsBuff: true },
    PercentMaxHealthDamage: { label: '最大生命值伤害', isPercent: true },
    MaxHealthPercent: { label: '最大生命值比例', isPercent: true },
    ExecuteThreshold: { label: '斩杀阈值', isPercent: true },
    PercentDamage: { label: '百分比伤害', isPercent: true }
  }

function roundClean(num: number): number {
  const rounded = Math.round(num * 100) / 100
  return Math.abs(rounded) < 1e-6 ? 0 : rounded
}

function inferMetricMeta(name: string): {
  label: string
  isPercent: boolean
  lowerIsBuff: boolean
} {
  const exact = METRIC_LABELS[name]
  if (exact) {
    return {
      label: exact.label,
      isPercent: Boolean(exact.isPercent),
      lowerIsBuff: Boolean(exact.lowerIsBuff)
    }
  }
  const lower = name.toLowerCase()
  const isPercent = /ratio|percent|pct|coeff|scale|multiplier|penetration|lifesteal|omnivamp/.test(
    lower
  )
  const lowerIsBuff = /cooldown|recharge|cost|delay|interval|lockout/.test(lower)
  if (/apratio|ap_ratio|apscale/.test(lower))
    return { label: '法强加成', isPercent: true, lowerIsBuff }
  if (/adratio|ad_ratio|adscale/.test(lower))
    return { label: '攻击力加成', isPercent: true, lowerIsBuff }
  if (/shield/.test(lower))
    return { label: isPercent ? '护盾倍率' : '护盾数值', isPercent, lowerIsBuff }
  if (/heal/.test(lower))
    return { label: isPercent ? '治疗倍率' : '治疗数值', isPercent, lowerIsBuff }
  if (/slow/.test(lower)) return { label: '减速效果', isPercent, lowerIsBuff }
  if (/duration/.test(lower)) return { label: '持续时间', isPercent: false, lowerIsBuff }
  if (/cooldown|recharge/.test(lower))
    return { label: '冷却/充能', isPercent: false, lowerIsBuff: true }
  if (/damage|dmg/.test(lower))
    return { label: isPercent ? '伤害倍率' : '伤害数值', isPercent, lowerIsBuff }
  if (/armor|resist|mr/.test(lower)) return { label: '双抗数值', isPercent, lowerIsBuff }
  if (/movespeed|ms/.test(lower)) return { label: '移速加成', isPercent, lowerIsBuff }
  if (/attackspeed|as/.test(lower)) return { label: '攻速加成', isPercent, lowerIsBuff }
  if (/range/.test(lower)) return { label: '技能范围', isPercent: false, lowerIsBuff }
  if (/stack|cap|charge|ammo/.test(lower))
    return { label: '层数/充能', isPercent: false, lowerIsBuff }
  return { label: name, isPercent, lowerIsBuff }
}

function formatNumberSeries(nums: readonly number[], isPercent: boolean, suffix = ''): string {
  const scaled = nums.map((n) => {
    const val = isPercent && Math.abs(n) <= 5 ? n * 100 : n
    return roundClean(val)
  })
  const unit = isPercent ? '%' : suffix
  const first = scaled[0]
  if (scaled.every((v) => Math.abs(v - first) < 0.01)) {
    return `${first}${unit}`
  }
  return `${scaled.join(' / ')}${unit}`
}

function seriesDiffers(a: readonly number[], b: readonly number[]): boolean {
  if (a.length !== b.length || a.length === 0) return false
  return a.some((val, idx) => {
    const other = b[idx]
    if (!Number.isFinite(val) || !Number.isFinite(other)) return false
    const tol = Math.max(0.005, Math.abs(other) * 0.005)
    return Math.abs(val - other) > tol
  })
}

function classifyDirection(
  override: readonly number[],
  base: readonly number[],
  lowerIsBuff: boolean
): 'buff' | 'nerf' | 'adjust' {
  let higher = 0
  let lower = 0
  for (let i = 0; i < Math.min(override.length, base.length); i++) {
    const diff = override[i] - base[i]
    const tol = Math.max(0.005, Math.abs(base[i]) * 0.005)
    if (diff > tol) higher++
    else if (diff < -tol) lower++
  }
  if (higher > 0 && lower > 0) return 'adjust'
  if (higher > 0) return lowerIsBuff ? 'nerf' : 'buff'
  if (lower > 0) return lowerIsBuff ? 'buff' : 'nerf'
  return 'adjust'
}

function findSpellEntry(
  bin: Record<string, unknown>,
  spellName: string
): CDragonSpellRecord['mSpell'] | null {
  const target = spellName.toLowerCase()
  for (const [key, value] of Object.entries(bin)) {
    const tail = key.split('/').pop()?.toLowerCase()
    if (tail === target && value && typeof value === 'object') {
      const rec = value as CDragonSpellRecord
      if (rec.mSpell) return rec.mSpell
    }
  }
  return null
}

function findRootRecord(bin: Record<string, unknown>): CDragonRootRecord | null {
  for (const [key, value] of Object.entries(bin)) {
    if (key.endsWith('/CharacterRecords/Root') && value && typeof value === 'object') {
      return value as CDragonRootRecord
    }
  }
  return null
}

/**
 * Extracts official Riot ARAM: Mayhem (`Kiwi`, falling back to `ARAM`) skill-level
 * balance adjustments from a CommunityDragon `<alias>.bin.json` and champion detail JSON.
 */
export function extractChampionModeBalanceOverrides(
  bin: Record<string, unknown>,
  detail?: CDragonChampionDetailLike
): HeroSkillBalanceAdjustment[] {
  const root = findRootRecord(bin)
  const slots: Array<{
    slot: BalanceSkillSlot
    spellObjectName: string
    skillName: string
    ranks: number
    baseCooldowns?: number[]
  }> = []

  const passiveSpell = root?.mCharacterPassiveSpell?.split('/').pop()
  if (passiveSpell) {
    slots.push({
      slot: 'P',
      spellObjectName: passiveSpell,
      skillName: detail?.passive?.name?.trim() || '被动',
      ranks: 1
    })
  } else {
    // Some champions put passive overrides on `<Alias>Passive` or `<Alias>PassiveBuff`
    const passiveKey = Object.keys(bin).find(
      (k) => /\/Spells\/[^/]*Passive[^/]*$/i.test(k) && (bin[k] as CDragonSpellRecord)?.mSpell
    )
    if (passiveKey) {
      slots.push({
        slot: 'P',
        spellObjectName: passiveKey.split('/').pop() || '',
        skillName: detail?.passive?.name?.trim() || '被动',
        ranks: 1
      })
    }
  }

  const slotOrder: BalanceSkillSlot[] = ['Q', 'W', 'E', 'R']
  const spellNames = Array.isArray(root?.spellNames) ? root.spellNames : []
  for (let i = 0; i < 4; i++) {
    const rawName = spellNames[i]?.split('/').pop()
    const spDetail = detail?.spells?.[i]
    if (!rawName) continue
    const ranks =
      typeof spDetail?.maxLevel === 'number' && spDetail.maxLevel >= 1 && spDetail.maxLevel <= 6
        ? spDetail.maxLevel
        : i === 3
          ? 3
          : 5
    slots.push({
      slot: slotOrder[i],
      spellObjectName: rawName,
      skillName: spDetail?.name?.trim() || slotOrder[i],
      ranks,
      baseCooldowns: Array.isArray(spDetail?.cooldownCoefficients)
        ? spDetail.cooldownCoefficients.slice(0, ranks)
        : undefined
    })
  }

  const results: HeroSkillBalanceAdjustment[] = []
  const seen = new Set<string>()

  for (const item of slots) {
    const sp = findSpellEntry(bin, item.spellObjectName)
    if (!sp) continue

    // 1. Cooldown override (`{f9c2333e}` in Riot bin schema: 1-indexed array `[0, r1, r2, ...]`)
    const cdMap = sp['{f9c2333e}']
    const cdMode: 'Kiwi' | 'ARAM' | null = cdMap?.Kiwi?.value
      ? 'Kiwi'
      : cdMap?.ARAM?.value
        ? 'ARAM'
        : null
    if (cdMode && cdMap?.[cdMode]?.value) {
      const ovRaw = cdMap[cdMode]!.value!
      const ov = ovRaw.slice(1, 1 + item.ranks)
      const base =
        item.baseCooldowns && item.baseCooldowns.length === item.ranks
          ? item.baseCooldowns
          : Array.isArray(sp.Cooldown?.values)
            ? sp.Cooldown!.values!.slice(0, item.ranks)
            : Array.isArray(sp.cooldownTime)
              ? sp.cooldownTime.slice(0, item.ranks)
              : undefined
      if (ov.length > 0 && (!base || seriesDiffers(ov, base))) {
        const dedupeKey = `${item.slot}:Cooldown`
        if (!seen.has(dedupeKey)) {
          seen.add(dedupeKey)
          results.push({
            slot: item.slot,
            skillName: item.skillName,
            metric: '冷却时间',
            value: formatNumberSeries(ov, false, '秒'),
            baseValue: base ? formatNumberSeries(base, false, '秒') : undefined,
            direction: base ? classifyDirection(ov, base, true) : 'adjust',
            mode: cdMode
          })
        }
      }
    }

    // 2. DataValues mode overrides (`DataValuesModeOverride.Kiwi ?? .ARAM`)
    const dvMap = sp.DataValuesModeOverride
    const dvMode: 'Kiwi' | 'ARAM' | null = dvMap?.Kiwi?.SpellDataValues?.length
      ? 'Kiwi'
      : dvMap?.ARAM?.SpellDataValues?.length
        ? 'ARAM'
        : null
    if (dvMode && dvMap?.[dvMode]?.SpellDataValues) {
      const baseByName = new Map<string, number[]>()
      for (const dv of sp.DataValues ?? []) {
        if (dv.name && Array.isArray(dv.values)) {
          baseByName.set(dv.name, dv.values)
        }
      }
      for (const dv of dvMap[dvMode]!.SpellDataValues!) {
        const rawName = dv.name?.trim()
        if (!rawName || !Array.isArray(dv.values)) continue
        // Skip purely internal helper flags / hash keys
        if (
          rawName.startsWith('{') ||
          rawName.startsWith('_') ||
          /vfx|sfx|icon|tooltip/i.test(rawName)
        )
          continue
        const ov = dv.values.slice(1, 1 + item.ranks)
        const baseRaw = baseByName.get(rawName)
        const base = baseRaw ? baseRaw.slice(1, 1 + item.ranks) : undefined
        if (!ov.length || (base && !seriesDiffers(ov, base))) continue
        const meta = inferMetricMeta(rawName)
        const dedupeKey = `${item.slot}:${rawName}`
        if (seen.has(dedupeKey)) continue
        seen.add(dedupeKey)
        results.push({
          slot: item.slot,
          skillName: item.skillName,
          metric: meta.label,
          value: formatNumberSeries(ov, meta.isPercent),
          baseValue: base ? formatNumberSeries(base, meta.isPercent) : undefined,
          direction: base ? classifyDirection(ov, base, meta.lowerIsBuff) : 'adjust',
          mode: dvMode
        })
      }
    }
  }

  return results
}
