import type { LiveChampionStats, SeedBundle } from '@shared/types'

type StatKey = keyof LiveChampionStats
interface StatRule { key: StatKey; label: RegExp; threshold: number; percent?: boolean }
const RULES: StatRule[] = [
  { key: 'critChance', label: /暴击(?:几率|概率|率)/, threshold: 0.2, percent: true },
  { key: 'abilityHaste', label: /技能急速/, threshold: 25 },
  { key: 'maxHealth', label: /最大生命(?:值)?/, threshold: 250 },
  { key: 'abilityPower', label: /法术强度|法强/, threshold: 40 },
  { key: 'attackDamage', label: /攻击力/, threshold: 25 },
  { key: 'attackSpeed', label: /攻击速度|攻速/, threshold: 0.25, percent: true },
  { key: 'armor', label: /护甲/, threshold: 25 },
  { key: 'magicResist', label: /魔法抗性|魔抗/, threshold: 25 },
  { key: 'moveSpeed', label: /移动速度|移速/, threshold: 25 },
  { key: 'maxMana', label: /最大法力(?:值)?|法力值/, threshold: 250 }
]

function expectedMagnitude(text: string, rule: StatRule): number {
  const match = text.match(/(?:\+|＋)?(\d+(?:\.\d+)?)\s*(%?)/)
  if (!match) return rule.threshold
  const amount = Number(match[1])
  return rule.percent && (match[2] === '%' || amount > 1) ? amount / 100 : amount
}

function deltaMatches(before: LiveChampionStats, after: LiveChampionStats, text: string): boolean {
  return RULES.some(rule => {
    if (!rule.label.test(text)) return false
    const oldValue = before[rule.key], newValue = after[rule.key]
    if (oldValue === undefined || newValue === undefined) return false
    const delta = newValue - oldValue
    return delta >= rule.threshold && delta >= Math.min(rule.threshold, expectedMagnitude(text, rule) * 0.6)
  })
}

/** Accept only a unique, large stat fingerprint from unchanged inventory snapshots. */
export function matchUniqueAugmentStatDelta(
  bundle: SeedBundle,
  candidateIds: readonly string[],
  before: LiveChampionStats | undefined,
  after: LiveChampionStats | undefined
): string | null {
  if (!before || !after || candidateIds.length < 3 || candidateIds.length > 4) return null
  const matches = candidateIds.filter(id => {
    const augment = bundle.augments[id]
    return Boolean(augment && deltaMatches(before, after, `${augment.name} ${augment.desc}`))
  })
  return matches.length === 1 ? matches[0] : null
}
