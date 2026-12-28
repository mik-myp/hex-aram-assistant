import type { LiveChampionStats, SeedBundle } from '@shared/types'
import { normalizeCritChance } from '@shared/liveStats'

export { normalizeCritChance } from '@shared/liveStats'

type StatKey = keyof LiveChampionStats
interface StatRule {
  key: StatKey
  label: RegExp
  threshold: number
  relativeBase?: number
}
const RULES: StatRule[] = [
  { key: 'critChance', label: /暴击(?:几率|概率|率)/, threshold: 0.2 },
  { key: 'abilityHaste', label: /技能急速/, threshold: 25 },
  {
    key: 'maxHealth',
    label: /(?:最大生命(?:值)?|生命值)(?!值|回复|恢复)/,
    threshold: 250,
    relativeBase: 300
  },
  { key: 'abilityPower', label: /法术强度|法强/, threshold: 40, relativeBase: 40 },
  { key: 'attackDamage', label: /攻击力/, threshold: 25, relativeBase: 50 },
  { key: 'attackSpeed', label: /攻击速度|攻速/, threshold: 0.25, relativeBase: 0.4 },
  { key: 'armor', label: /护甲(?!穿透)/, threshold: 25, relativeBase: 30 },
  { key: 'magicResist', label: /魔法抗性|魔抗/, threshold: 25, relativeBase: 30 },
  { key: 'moveSpeed', label: /移动速度|移速/, threshold: 25, relativeBase: 250 },
  { key: 'maxMana', label: /最大法力(?:值)?|法力值/, threshold: 250, relativeBase: 300 }
]

interface Magnitude {
  amount: number
  percent: boolean
}
const NUMBER_BEFORE = /(?:[+＋]\s*)?(\d+(?:\.\d+)?)\s*([%％]?)\s*(?:点|的)?\s*$/
const NUMBER_AFTER =
  /^\s*(?:(?:提高|提升|增加|加成|额外|获得|为|[+＋：:])\s*)*(\d+(?:\.\d+)?)\s*([%％]?)/
const CONDITIONAL =
  /每|当|如果|若|击杀|助攻|命中|攻击时|攻击后|施放|释放|受到|造成伤害|持续\s*\d|暂时|叠加|层数/
const ENEMY_OR_LOSS = /敌人|敌方|敌军|目标|对手|降低|减少|削减|损失|偷取|[-−－]\s*\d/
const POSITIVE = /获得|提供|增加|提升|提高|额外|[+＋]/
/** Local ability-scoped or malformed-subject sentences (e.g. "你的[Q]获得100技能急速" -> "你的一定获得100技能急速") never grant global champion-panel stats. */
const LOCAL_ABILITY_SCOPE =
  /你的\s*(?:一定|若干)|(?<![A-Za-z])[QWER](?![A-Za-z])(?:技能)?|终极技能|大招|基础技能|召唤师技能|装备(?:主动)?|被动(?:技能)?|普攻|普通攻击/
/** Riot Mayhem Bread series (Bread and Butter/Jam/Cheese) grant Q/W/E-only ability haste, never global abilityHaste. */
const LOCAL_HASTE_ONLY_AUGMENT_IDS = new Set(['1103', '1150', '1151'])

export function isLocalAbilityScopedSentence(sentence: string): boolean {
  return LOCAL_ABILITY_SCOPE.test(sentence)
}

export function isGlobalHasteAugment(bundle: SeedBundle, augmentId: string): boolean {
  if (LOCAL_HASTE_ONLY_AUGMENT_IDS.has(augmentId)) return false
  const desc = bundle.augments[augmentId]?.desc
  if (!desc) return false
  const sentences = desc.replace(/<[^>]*>/g, '').split(/[。；;！!\n]/)
  return sentences.some(
    (sentence) =>
      /技能急速/.test(sentence) &&
      POSITIVE.test(sentence) &&
      !CONDITIONAL.test(sentence) &&
      !ENEMY_OR_LOSS.test(sentence) &&
      !isLocalAbilityScopedSentence(sentence)
  )
}

/** Only inspect numbers touching the stat label; durations/counters elsewhere are not magnitudes. */
function adjacentMagnitude(sentence: string, rule: StatRule): Magnitude | undefined {
  const label = rule.label.exec(sentence)
  if (!label) return undefined
  const prefix = sentence.slice(0, label.index)
  const suffix = sentence.slice(label.index + label[0].length)
  const match = prefix.match(NUMBER_BEFORE) ?? suffix.match(NUMBER_AFTER)
  return match ? { amount: Number(match[1]), percent: Boolean(match[2]) } : undefined
}

function withinMagnitude(delta: number, expected: number, floor: number): boolean {
  return (
    expected > 0 &&
    delta >= Math.max(floor, expected * 0.8) - 1e-8 &&
    delta <= expected * 1.2 + 1e-8
  )
}

function deltaMatches(
  before: LiveChampionStats,
  after: LiveChampionStats,
  text: string,
  leveledUp: boolean,
  augmentId?: string
): boolean {
  // Keep comma-linked conditions together ("击杀时，获得…" is never an immediate grant).
  const sentences = text.replace(/<[^>]*>/g, '').split(/[。；;！!\n]/)
  return RULES.some((rule) => {
    if (rule.key === 'abilityHaste' && augmentId && LOCAL_HASTE_ONLY_AUGMENT_IDS.has(augmentId))
      return false
    if (
      leveledUp &&
      !['critChance', 'abilityHaste', 'abilityPower', 'moveSpeed'].includes(rule.key)
    )
      return false
    const oldValue = before[rule.key],
      newValue = after[rule.key]
    if (
      oldValue === undefined ||
      newValue === undefined ||
      !Number.isFinite(oldValue) ||
      !Number.isFinite(newValue)
    )
      return false
    const oldStat = rule.key === 'critChance' ? normalizeCritChance(oldValue) : oldValue
    const newStat = rule.key === 'critChance' ? normalizeCritChance(newValue) : newValue
    const delta = newStat - oldStat
    if (delta <= 0) return false
    return sentences.some((sentence) => {
      if (
        !rule.label.test(sentence) ||
        !POSITIVE.test(sentence) ||
        CONDITIONAL.test(sentence) ||
        ENEMY_OR_LOSS.test(sentence) ||
        isLocalAbilityScopedSentence(sentence)
      )
        return false
      const magnitude = adjacentMagnitude(sentence, rule)
      if (!magnitude) {
        // Some seed descriptions deliberately omit a number (e.g. 珠光护手's "一定%暴击几率").
        return (
          rule.key === 'critChance' &&
          /(?:一定|若干)\s*[%％]\s*暴击/.test(sentence) &&
          delta >= rule.threshold
        )
      }
      if (rule.key === 'critChance') {
        const expected =
          magnitude.percent || magnitude.amount > 1 ? magnitude.amount / 100 : magnitude.amount
        return withinMagnitude(delta, expected, rule.threshold)
      }
      if (magnitude.percent) {
        if (rule.relativeBase === undefined || oldStat < rule.relativeBase) return false
        const expected = (oldStat * magnitude.amount) / 100
        return withinMagnitude(
          delta,
          expected,
          leveledUp ? rule.threshold : Math.min(rule.threshold, expected * 0.8)
        )
      }
      return withinMagnitude(delta, magnitude.amount, rule.threshold)
    })
  })
}

/** Accept only a unique, large stat fingerprint from unchanged inventory snapshots. */
export function matchUniqueAugmentStatDelta(
  bundle: SeedBundle,
  candidateIds: readonly string[],
  before: LiveChampionStats | undefined,
  after: LiveChampionStats | undefined,
  leveledUp = false
): string | null {
  if (
    !before ||
    !after ||
    candidateIds.length < 3 ||
    candidateIds.length > 4 ||
    new Set(candidateIds).size !== candidateIds.length ||
    candidateIds.some((id) => !bundle.augments[id])
  )
    return null
  const matches = candidateIds.filter((id) => {
    const augment = bundle.augments[id]
    return Boolean(augment && deltaMatches(before, after, augment.desc, leveledUp, id))
  })
  return matches.length === 1 ? matches[0] : null
}
