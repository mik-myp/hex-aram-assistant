/** Optional v2 fields are validated independently so legacy offline bundles stay readable. */
export const isRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v)
const strings = (v: unknown): boolean => Array.isArray(v) && v.every((x) => typeof x === 'string')
const count = (v: unknown): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
const counts = (v: Record<string, unknown>): boolean =>
  count(v.games) && count(v.wins) && v.wins <= v.games
const styles = ['AP', 'AD_CRIT', 'AD_ONHIT', 'AD_CASTER', 'TANK', 'SUPPORT']
const map = (v: unknown, test: (row: unknown) => boolean): boolean =>
  isRecord(v) && Object.values(v).every(test)
const list = (v: unknown, test: (row: unknown) => boolean): boolean =>
  Array.isArray(v) && v.every(test)
const optional = (
  v: Record<string, unknown>,
  key: string,
  test: (row: unknown) => boolean
): boolean => v[key] === undefined || test(v[key])
const countRow = (v: unknown): boolean =>
  Array.isArray(v) &&
  v.length >= 3 &&
  typeof v[0] === 'string' &&
  count(v[1]) &&
  count(v[2]) &&
  v[2] <= v[1]
const nonnegative = (v: unknown): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0
const string = (v: unknown): boolean => typeof v === 'string'
const boolean = (v: unknown): boolean => typeof v === 'boolean'
const enumOf =
  (values: string[]) =>
  (v: unknown): boolean =>
    typeof v === 'string' && values.includes(v)
const itemRecipe = (v: unknown): boolean => {
  if (!isRecord(v)) return false
  const from = v.from
  return (
    Array.isArray(from) &&
    from.length > 0 &&
    from.every((item) => typeof item === 'string') &&
    count(v.totalGold) &&
    count(v.baseGold)
  )
}
const modeModifier = (v: unknown): boolean =>
  isRecord(v) &&
  Object.entries(v).every(
    ([key, value]) =>
      ['damageDealt', 'damageTaken', 'healing', 'shielding', 'tenacity', 'abilityHaste'].includes(
        key
      ) &&
      typeof value === 'number' &&
      Number.isFinite(value)
  )
const skillBalanceRow = (v: unknown): boolean =>
  isRecord(v) &&
  enumOf(['P', 'Q', 'W', 'E', 'R'])(v.slot) &&
  string(v.skillName) &&
  string(v.metric) &&
  string(v.value) &&
  optional(v, 'baseValue', string) &&
  enumOf(['buff', 'nerf', 'adjust'])(v.direction) &&
  enumOf(['Kiwi', 'ARAM'])(v.mode)

export function validSeedExtensions(v: Record<string, unknown>): boolean {
  return (
    optional(v, 'cnCalibratedWinRates', (x) => map(x, (r) => nonnegative(r) && r <= 1)) &&
    optional(v, 'cnDecisionEvidence', (x) =>
      map(x, (r) => isRecord(r) && counts(r) && nonnegative(r.weight) && r.weight <= 1)
    ) &&
    optional(
      v,
      'styleAugmentItems',
      (x) =>
        isRecord(x) &&
        Object.entries(x).every(
          ([style, rows]) => styles.includes(style) && map(rows, (r) => list(r, countRow))
        )
    ) &&
    optional(v, 'excludedAugmentIds', strings) &&
    optional(v, 'provisionalAugments', (x) =>
      map(x, (r) => isRecord(r) && counts(r) && optional(r, 'note', string))
    ) &&
    optional(v, 'heroAugmentStages', (x) =>
      map(
        x,
        (r) =>
          isRecord(r) &&
          Object.entries(r).every(
            ([stage, rows]) => ['1', '2', '3', '4'].includes(stage) && list(rows, countRow)
          )
      )
    ) &&
    optional(v, 'heroBaseRatesAll', (x) => map(x, (r) => nonnegative(r) && r <= 1)) &&
    optional(v, 'heroAugmentsAll', (x) =>
      map(x, (rows) => list(rows, (r) => countRow(r) && Array.isArray(r) && [0, 1].includes(r[3])))
    ) &&
    optional(v, 'heroBaseRatesHigh', (x) => map(x, (r) => nonnegative(r) && r <= 1)) &&
    optional(v, 'heroAugmentsHigh', (x) => map(x, (rows) => list(rows, countRow))) &&
    optional(v, 'heroAugmentCombos', (x) =>
      map(x, (rows) =>
        list(
          rows,
          (r) =>
            isRecord(r) &&
            counts(r) &&
            strings(r.augmentIds) &&
            Array.isArray(r.augmentIds) &&
            new Set(r.augmentIds).size === r.augmentIds.length &&
            r.augmentIds.length >= 2
        )
      )
    ) &&
    optional(v, 'heroSkillOrders', (x) => map(x, (rows) => list(rows, countRow))) &&
    optional(v, 'heroBuildPaths', (x) =>
      map(x, (rows) =>
        list(
          rows,
          (r) =>
            isRecord(r) &&
            counts(r) &&
            typeof r.id === 'string' &&
            typeof r.label === 'string' &&
            styles.includes(String(r.style)) &&
            strings(r.coreItems) &&
            strings(r.boots) &&
            list(
              r.laterItems,
              (it) =>
                isRecord(it) &&
                string(it.itemId) &&
                count(it.games) &&
                Number(it.games) <= Number(r.games)
            ) &&
            optional(r, 'source', enumOf(['derived-from-aramhex', 'cn-crowdsourced']))
        )
      )
    ) &&
    optional(v, 'itemConstraints', (x) =>
      map(
        x,
        (r) =>
          isRecord(r) &&
          boolean(r.purchasable) &&
          optional(r, 'acquisition', enumOf(['shop', 'grant', 'quest'])) &&
          optional(r, 'rangeReq', enumOf(['melee', 'ranged'])) &&
          ['evolvesInto', 'exclusiveGroups'].every((k) => optional(r, k, strings)) &&
          ['armor', 'mr', 'hp', 'ap', 'ad'].every((k) => optional(r, k, nonnegative)) &&
          ['hasHeal', 'hasAntiHeal', 'hasCrit', 'hasOnHit'].every((k) => optional(r, k, boolean))
      )
    ) &&
    optional(v, 'itemRecipes', (x) => map(x, itemRecipe)) &&
    optional(v, 'heroModeModifiers', (x) => map(x, modeModifier)) &&
    optional(v, 'heroSkillBalance', (x) => map(x, (rows) => list(rows, skillBalanceRow))) &&
    optional(v, 'heroCombatProfiles', (x) =>
      map(
        x,
        (r) =>
          isRecord(r) &&
          nonnegative(r.attackRange) &&
          nonnegative(r.magicDamageShare) &&
          r.magicDamageShare <= 1 &&
          optional(r, 'damageShareSource', enumOf(['observed', 'role-prior'])) &&
          ['hasHardCc', 'isHeavyHealer', 'isHeavyShielder', 'isHeavyPoke', 'isDiveThreat'].every(
            (k) => boolean(r[k])
          )
      )
    ) &&
    optional(v, 'augmentEffects', (x) =>
      map(
        x,
        (r) =>
          isRecord(r) &&
          [
            'requiredItems',
            'anyOfItems',
            'givesItems',
            'laterFreeItems',
            'synergyTags',
            'allowsExclusiveGroups'
          ].every((k) => optional(r, k, strings)) &&
          ['rangeBonus', 'rangeBonusMelee', 'grantsGold'].every((k) =>
            optional(r, k, nonnegative)
          ) &&
          ['combinesInto', 'grantsSummonerSpell'].every((k) => optional(r, k, string)) &&
          optional(r, 'grantsSummonerSpells', strings) &&
          optional(r, 'rangeChange', enumOf(['melee', 'ranged'])) &&
          optional(r, 'shiftsStyleTo', enumOf(styles))
      )
    ) &&
    optional(v, 'extensionSources', (x) =>
      list(
        x,
        (r) =>
          isRecord(r) &&
          ['source', 'version', 'scope', 'license'].every(
            (k) => typeof r[k] === 'string' && String(r[k]).length > 0
          )
      )
    ) &&
    optional(v, 'componentSources', (x) => map(x, (r) => typeof r === 'string'))
  )
}
