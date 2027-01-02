const CN_STAT_ANVIL_PATTERN =
  /(?:属性锻|锻造器|属性碎片|属性铁砧|棱彩锻造|(?:暴击|护甲|魔抗|法强|法术|攻击|攻速|技能急速|生命|移速|穿甲|穿透|吸血|回血|回蓝|韧性|随机|双)碎片|攻击力|法术强度|攻击速度|技能急速|暴击几率|暴击伤害|护甲|魔法抗性|魔抗|生命值|移动速度|法力回复|法力值|穿甲|法术穿透|全能吸血|治疗和护盾强度|韧性|生命回复)/

const EN_STAT_ANVIL_PATTERN =
  /\b(?:stat\s*anvil|prismatic\s*anvil|ability\s*haste|attack\s*speed|attack\s*damage|ability\s*power|critical\s*strike|magic\s*resist|move\s*speed|omnivamp|lethality|magic\s*penetration|heal\s*and\s*shield)\b/i

const SIGNED_STAT_VALUE_PATTERN =
  /(?:^|[\s:：])[+＋]\s*(?:\d{2,4}|\d+%)(?:$|[\s%\u4e00-\u9fa5a-zA-Z])/

/**
 * Detect explicit Stat Anvil (属性锻造器 / 属性碎片) title text so non-augment anvil offers can be
 * rejected immediately without mistaking shimmering Prismatic Hextech Augment frames for anvils.
 */
export function isExplicitStatAnvilText(rawLines: readonly string[]): boolean {
  for (const line of rawLines) {
    const trimmed = line.trim()
    if (!trimmed) continue
    const compact = trimmed.replace(/\s+/g, '')
    if (
      CN_STAT_ANVIL_PATTERN.test(compact) ||
      EN_STAT_ANVIL_PATTERN.test(trimmed) ||
      SIGNED_STAT_VALUE_PATTERN.test(trimmed)
    ) {
      return true
    }
  }
  return false
}
