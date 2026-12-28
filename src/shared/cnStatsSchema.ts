import type {
  CnStatsIndex,
  CnStatsOverlay,
  CnStatsSummary,
  SanitizedMayhemMatch,
  SanitizedParticipant,
  SkillOrder
} from './cnStatsTypes'

export const isSkillOrder = (value: unknown): value is SkillOrder =>
  typeof value === 'string' && ['QWE', 'QEW', 'WQE', 'WEQ', 'EQW', 'EWQ'].includes(value)

export const cnRecord = (v: unknown): v is Record<string, unknown> =>
  Boolean(v) && typeof v === 'object' && !Array.isArray(v)
export const cnId = (v: unknown): v is string => typeof v === 'string' && /^[1-9]\d{0,6}$/.test(v)
const uint = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
const patch = (v: unknown): v is string =>
  typeof v === 'string' && /^[1-9]\d\.(?:0|[1-9]\d?)$/.test(v)
const exact = (v: Record<string, unknown>, keys: string[]) =>
  Object.keys(v).length === keys.length && keys.every((k) => Object.hasOwn(v, k))
const ids = (v: unknown, max: number): v is string[] =>
  Array.isArray(v) && v.length <= max && v.every(cnId)
const counts = (games: unknown, wins: unknown, max = Number.MAX_SAFE_INTEGER) =>
  uint(games) && uint(wins) && wins <= games && games <= max
const timestamp = (v: unknown): v is string =>
  typeof v === 'string' &&
  /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v) &&
  Number.isFinite(Date.parse(v)) &&
  new Date(v).toISOString() === v

/** Exact aggregate-only contract: unknown fields (including PII) fail closed. */
export function parseCnStatsSummary(v: unknown): CnStatsSummary | null {
  if (
    !cnRecord(v) ||
    !exact(v, [
      'schemaVersion',
      'patch',
      'generatedAt',
      'matchesCount',
      'playerSamples',
      'coveredHeroes',
      'qualifiedAugmentStages',
      'qualifiedAugmentCombos',
      'qualifiedAugmentItems'
    ]) ||
    v.schemaVersion !== 1 ||
    !patch(v.patch) ||
    !timestamp(v.generatedAt) ||
    !uint(v.matchesCount) ||
    v.matchesCount > 100_000_000 ||
    !uint(v.playerSamples) ||
    v.playerSamples !== v.matchesCount * 10 ||
    !uint(v.coveredHeroes) ||
    v.coveredHeroes > Math.min(1000, v.playerSamples) ||
    !uint(v.qualifiedAugmentStages) ||
    v.qualifiedAugmentStages > Math.floor((v.playerSamples * 4) / 30) ||
    !uint(v.qualifiedAugmentCombos) ||
    v.qualifiedAugmentCombos > Math.floor((v.playerSamples * 15) / 20) ||
    !uint(v.qualifiedAugmentItems) ||
    v.qualifiedAugmentItems > Math.floor((v.playerSamples * 36) / 5)
  )
    return null
  return {
    schemaVersion: 1,
    patch: v.patch,
    generatedAt: v.generatedAt,
    matchesCount: v.matchesCount,
    playerSamples: v.playerSamples,
    coveredHeroes: v.coveredHeroes,
    qualifiedAugmentStages: v.qualifiedAugmentStages,
    qualifiedAugmentCombos: v.qualifiedAugmentCombos,
    qualifiedAugmentItems: v.qualifiedAugmentItems
  }
}

/** No raw match fields, duplicate patches, unbounded counts or unknown fields cross this boundary. */
export function parseCnStatsIndex(v: unknown): CnStatsIndex | null {
  if (
    !cnRecord(v) ||
    !exact(v, [
      'schemaVersion',
      'generatedAt',
      'activePatch',
      'latestPatch',
      'totalMatchesCount',
      'patches'
    ]) ||
    v.schemaVersion !== 1 ||
    !timestamp(v.generatedAt) ||
    !patch(v.activePatch) ||
    !patch(v.latestPatch) ||
    !uint(v.totalMatchesCount) ||
    !Array.isArray(v.patches) ||
    !v.patches.length ||
    v.patches.length > 3
  )
    return null
  const patches: CnStatsIndex['patches'] = []
  let previous = Infinity
  for (const row of v.patches) {
    if (
      !cnRecord(row) ||
      !exact(row, [
        'patch',
        'generatedAt',
        'matchesCount',
        'playerSamples',
        'coveredHeroes',
        'qualifiedAugmentStages',
        'qualifiedAugmentCombos',
        'qualifiedAugmentItems'
      ])
    )
      return null
    const parsed = parseCnStatsSummary({ ...row, schemaVersion: 1 })
    if (!parsed) return null
    const [major, minor] = parsed.patch.split('.').map(Number),
      order = major * 100 + minor
    if (order >= previous) return null
    previous = order
    const { schemaVersion: _version, ...summary } = parsed
    patches.push(summary)
  }
  if (
    patches[0].patch !== v.latestPatch ||
    !patches.some((row) => row.patch === v.activePatch) ||
    patches.reduce((total, row) => total + row.matchesCount, 0) !== v.totalMatchesCount
  )
    return null
  return {
    schemaVersion: 1,
    generatedAt: v.generatedAt,
    activePatch: v.activePatch,
    latestPatch: v.latestPatch,
    totalMatchesCount: v.totalMatchesCount,
    patches
  }
}

function validDecisionPath(value: unknown, items: string[], augments: string[]): boolean {
  if (
    !cnRecord(value) ||
    !exact(value, ['items', 'picks']) ||
    !ids(value.items, 6) ||
    !value.items.length ||
    new Set(value.items).size !== value.items.length ||
    !value.items.every((id) => items.includes(id)) ||
    !Array.isArray(value.picks) ||
    value.picks.length > 6
  )
    return false
  const seen = new Set<string>()
  const size = value.items.length
  let position = 0
  for (const row of value.picks) {
    if (
      !Array.isArray(row) ||
      row.length !== 2 ||
      !cnId(row[0]) ||
      !augments.includes(row[0]) ||
      seen.has(row[0]) ||
      !uint(row[1]) ||
      row[1] < position ||
      row[1] > size
    )
      return false
    seen.add(row[0])
    position = row[1]
  }
  return true
}

export function validCnParticipant(v: unknown): v is SanitizedParticipant {
  return (
    cnRecord(v) &&
    exact(v, [
      'teamId',
      'championId',
      'win',
      'spells',
      'items',
      'augments',
      ...(Object.hasOwn(v, 'skillOrder') ? ['skillOrder'] : []),
      ...(Object.hasOwn(v, 'decisionPath') ? ['decisionPath'] : [])
    ]) &&
    (!Object.hasOwn(v, 'skillOrder') || isSkillOrder(v.skillOrder)) &&
    (v.teamId === 100 || v.teamId === 200) &&
    cnId(v.championId) &&
    typeof v.win === 'boolean' &&
    ids(v.spells, 2) &&
    v.spells.length === 2 &&
    ids(v.items, 6) &&
    ids(v.augments, 6) &&
    new Set(v.augments).size === v.augments.length &&
    (!Object.hasOwn(v, 'decisionPath') || validDecisionPath(v.decisionPath, v.items, v.augments))
  )
}

/** Reject unknown fields at the boundary, including accidentally persisted PII. */
export function parseSanitizedMatch(v: unknown): SanitizedMayhemMatch | null {
  if (
    !cnRecord(v) ||
    !exact(v, [
      'schemaVersion',
      'matchHash',
      'patch',
      'queueId',
      'gameMode',
      'mapId',
      'gameDurationSec',
      'gameCreationBucket',
      'participants'
    ]) ||
    v.schemaVersion !== 1 ||
    !patch(v.patch) ||
    v.queueId !== 2400 ||
    v.gameMode !== 'KIWI' ||
    v.mapId !== 12 ||
    typeof v.matchHash !== 'string' ||
    !/^[a-f0-9]{64}$/.test(v.matchHash) ||
    !uint(v.gameCreationBucket) ||
    v.gameCreationBucket === 0 ||
    v.gameCreationBucket > 100_000_000 ||
    !uint(v.gameDurationSec) ||
    v.gameDurationSec < 300 ||
    v.gameDurationSec > 7200 ||
    !Array.isArray(v.participants) ||
    v.participants.length !== 10 ||
    !v.participants.every(validCnParticipant)
  )
    return null
  const players = v.participants
  const a = players.filter((p) => p.teamId === 100),
    b = players.filter((p) => p.teamId === 200)
  if (
    a.length !== 5 ||
    b.length !== 5 ||
    a[0].win === b[0].win ||
    [a, b].some(
      (team) =>
        team.some((p) => p.win !== team[0].win) || new Set(team.map((p) => p.championId)).size !== 5
    ) ||
    players.filter((p) => p.augments.length > 0).length < 8
  )
    return null
  return v as unknown as SanitizedMayhemMatch
}

/** Identical canonical wire encoding is independently implemented by the isolated server. */
export function cnMatchFingerprintInput(match: Omit<SanitizedMayhemMatch, 'matchHash'>): string {
  const rows = match.participants
    .map((p) =>
      [
        p.teamId,
        p.championId,
        Number(p.win),
        [...p.spells].sort().join('+'),
        [...p.items].sort().join(','),
        p.augments.join(',')
      ].join('|')
    )
    .sort()
  return [`v1|${match.patch}|${match.gameDurationSec}|${match.gameCreationBucket}`, ...rows].join(
    '\n'
  )
}

export function parseCnStatsOverlay(v: unknown): CnStatsOverlay | null {
  if (
    !cnRecord(v) ||
    !exact(v, [
      'schemaVersion',
      'patch',
      'generatedAt',
      'matchesCount',
      'playerSamples',
      'heroes',
      'heroAugments',
      'heroAugmentStages',
      'heroAugmentCombos',
      'heroBoots',
      'heroItems',
      'heroSpells',
      'coreBuilds',
      ...[
        'heroAugmentItems',
        'styleAugmentItems',
        'heroSkillOrders',
        'heroStyleBuilds',
        'heroDecisions'
      ].filter((key) => Object.hasOwn(v, key))
    ]) ||
    v.schemaVersion !== 1 ||
    !patch(v.patch) ||
    typeof v.generatedAt !== 'string' ||
    !/^\d{4}-\d\d-\d\dT/.test(v.generatedAt) ||
    !Number.isFinite(Date.parse(v.generatedAt)) ||
    !uint(v.matchesCount) ||
    v.matchesCount > 100_000_000 ||
    v.playerSamples !== v.matchesCount * 10
  )
    return null
  const max = v.matchesCount * 2 // The same champion may appear on both teams.
  const map = (value: unknown, check: (row: unknown) => boolean) =>
    cnRecord(value) &&
    Object.keys(value).length <= 1000 &&
    Object.entries(value).every(([id, row]) => cnId(id) && check(row))
  const list = (value: unknown, check: (row: unknown) => boolean) =>
    Array.isArray(value) && value.length <= 20_000 && value.every(check)
  const triples = (value: unknown, spell = false, limit = max) =>
    list(
      value,
      (row) =>
        Array.isArray(row) &&
        row.length === 3 &&
        (spell
          ? typeof row[0] === 'string' && /^[1-9]\d{0,6}_[1-9]\d{0,6}$/.test(row[0])
          : cnId(row[0])) &&
        counts(row[1], row[2], limit)
    ) && new Set((value as unknown[][]).map((row) => row[0])).size === (value as unknown[]).length
  if (
    !map(
      v.heroes,
      (row) => Array.isArray(row) && row.length === 2 && counts(row[0], row[1], max)
    ) ||
    !map(v.heroAugments, (row) => triples(row)) ||
    !map(v.heroBoots, (row) => triples(row)) ||
    (v.heroSkillOrders !== undefined &&
      !map(
        v.heroSkillOrders,
        (rows) =>
          Array.isArray(rows) &&
          rows.length <= 6 &&
          rows.every(
            (row) =>
              Array.isArray(row) &&
              row.length === 3 &&
              isSkillOrder(row[0]) &&
              counts(row[1], row[2], max)
          ) &&
          new Set(rows.map((row) => row[0])).size === rows.length &&
          rows.reduce((total, row: unknown[]) => total + Number(row[1]), 0) <= max
      )) ||
    (v.heroAugmentItems !== undefined && !map(v.heroAugmentItems, (row) => map(row, triples))) ||
    (v.styleAugmentItems !== undefined &&
      (!cnRecord(v.styleAugmentItems) ||
        !Object.entries(v.styleAugmentItems).every(
          ([style, rows]) =>
            ['AP', 'AD_CRIT', 'AD_ONHIT', 'AD_CASTER', 'TANK', 'SUPPORT'].includes(style) &&
            map(rows, (r) => triples(r, false, Number(v.playerSamples)))
        ))) ||
    (v.heroDecisions !== undefined &&
      !map(v.heroDecisions, (rows) => {
        if (!Array.isArray(rows) || rows.length > 512) return false
        const seen = new Set<string>()
        return rows.every((row) => {
          if (
            !Array.isArray(row) ||
            row.length !== 4 ||
            typeof row[0] !== 'string' ||
            !/^(?:n[0-5]|i[1-9]\d{0,6}|r[1-9]\d{0,6}|a[0-5]:[1-9]\d{0,6}|p[0-5]:[1-9]\d{0,6}:[1-9]\d{0,6}|s[0-5]:(?:AP|AD_CRIT|AD_ONHIT|AD_CASTER|TANK|SUPPORT)(?::[1-9]\d{0,6})?)$/.test(
              row[0]
            ) ||
            !cnId(row[1]) ||
            !counts(row[2], row[3], max) ||
            Number(row[2]) < 5
          )
            return false
          const key = row[0] + '|' + row[1]
          if (seen.has(key)) return false
          seen.add(key)
          return true
        })
      })) ||
    (v.heroStyleBuilds !== undefined &&
      !map(
        v.heroStyleBuilds,
        (byStyle) =>
          cnRecord(byStyle) &&
          Object.entries(byStyle).every(
            ([style, bucket]) =>
              ['AP', 'AD_CRIT', 'AD_ONHIT', 'AD_CASTER', 'TANK', 'SUPPORT'].includes(style) &&
              cnRecord(bucket) &&
              exact(bucket, ['games', 'wins', 'boots', 'items', 'coreBuilds']) &&
              counts(bucket.games, bucket.wins, max) &&
              triples(bucket.boots, false, Number(bucket.games)) &&
              triples(bucket.items, false, Number(bucket.games)) &&
              list(
                bucket.coreBuilds,
                (r) =>
                  cnRecord(r) &&
                  exact(r, ['items', 'games', 'wins']) &&
                  ids(r.items, 3) &&
                  r.items.length === 3 &&
                  new Set(r.items).size === 3 &&
                  counts(r.games, r.wins, Number(bucket.games))
              )
          )
      )) ||
    !map(v.heroItems, (row) => triples(row)) ||
    !map(v.heroSpells, (row) => triples(row, true)) ||
    !map(
      v.heroAugmentStages,
      (row) =>
        cnRecord(row) &&
        Object.entries(row).every(([stage, rows]) => /^[1-4]$/.test(stage) && triples(rows))
    ) ||
    !map(v.heroAugmentCombos, (row) =>
      list(
        row,
        (r) =>
          cnRecord(r) &&
          exact(r, ['augmentIds', 'games', 'wins']) &&
          ids(r.augmentIds, 2) &&
          r.augmentIds.length === 2 &&
          new Set(r.augmentIds).size === 2 &&
          counts(r.games, r.wins, max)
      )
    ) ||
    !map(v.coreBuilds, (row) =>
      list(
        row,
        (r) =>
          cnRecord(r) &&
          exact(r, ['items', 'games', 'wins']) &&
          ids(r.items, 3) &&
          r.items.length === 3 &&
          new Set(r.items).size === 3 &&
          counts(r.games, r.wins, max)
      )
    )
  )
    return null
  return v as unknown as CnStatsOverlay
}
