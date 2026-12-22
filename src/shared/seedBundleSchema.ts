import type { SeedBundle } from './types'
import { validSeedExtensions } from './seedExtensionSchema'

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((v) => typeof v === 'string')
}
function fields(row: Record<string, unknown>, text: string[], numbers: string[] = []): boolean {
  return (
    text.every((key) => typeof row[key] === 'string') &&
    numbers.every((key) => typeof row[key] === 'number' && Number.isFinite(row[key]))
  )
}
function catalog(value: unknown, validate: (row: Record<string, unknown>) => boolean): boolean {
  return (
    record(value) &&
    Object.keys(value).length > 0 &&
    Object.values(value).every((row) => record(row) && validate(row))
  )
}
function rowTable(value: unknown, validate: (row: unknown) => boolean): boolean {
  return (
    record(value) &&
    Object.values(value).every((rows) => Array.isArray(rows) && rows.every(validate))
  )
}
function countRow(value: unknown, length: number): boolean {
  return (
    Array.isArray(value) &&
    value.length >= length &&
    typeof value[0] === 'string' &&
    value.slice(1, length).every((v) => typeof v === 'number' && Number.isFinite(v))
  )
}

function validBoundEvidence(ev: unknown): boolean {
  if (ev === undefined) return true
  if (!record(ev)) return false
  if (ev.style !== undefined && typeof ev.style !== 'string') return false
  if (
    ev.styleHolders !== undefined &&
    (typeof ev.styleHolders !== 'number' || !Number.isFinite(ev.styleHolders))
  )
    return false
  if (ev.lowSample !== undefined && typeof ev.lowSample !== 'boolean') return false
  return true
}

function validTopShoes(val: unknown): boolean {
  if (val === undefined) return true
  return (
    Array.isArray(val) &&
    val.every((s) => record(s) && fields(s, ['itemId'], ['pickRate', 'winRate']))
  )
}

function validAvailableDatasets(val: unknown): boolean {
  if (val === undefined) return true
  return (
    Array.isArray(val) &&
    val.every(
      (d) =>
        record(d) &&
        fields(d, ['id', 'patch', 'mode', 'modeLabel', 'path'], ['matchesValid']) &&
        typeof d.bandsAvailable === 'boolean' &&
        (d.activeBand === 'all' || d.activeBand === 'high') &&
        (d.snapshotAt === undefined || typeof d.snapshotAt === 'string')
    )
  )
}

/** Reject unusable cached snapshots before they reach scoring or renderer bootstrap. */
export function parseSeedBundle(value: unknown): SeedBundle | null {
  if (
    !record(value) ||
    !record(value.meta) ||
    !fields(value.meta, ['patch', 'mode', 'modeLabel', 'snapshotAt'], ['seq', 'matchesValid'])
  )
    return null
  if (
    value.meta.activeBand !== undefined &&
    value.meta.activeBand !== 'all' &&
    value.meta.activeBand !== 'high'
  )
    return null
  if (!validAvailableDatasets(value.meta.availableDatasets)) return null
  if (
    !catalog(
      value.heroes,
      (h) =>
        fields(
          h,
          ['id', 'alias', 'name', 'title', 'avatarUrl', 'pinyinFull', 'pinyinInitials'],
          ['games', 'wins', 'winRate', 'smoothedWinRate', 'pickRate', 'rank']
        ) &&
        strings(h.roles) &&
        validTopShoes(h.topShoes) &&
        ['AD', 'AP', 'MIXED', 'TANK'].includes(String(h.damageType)) &&
        ['T0', 'T1', 'T2', 'T3', 'T4'].includes(String(h.tier))
    )
  )
    return null
  if (
    !catalog(
      value.augments,
      (a) =>
        fields(a, ['id', 'name', 'desc', 'iconUrl', 'pinyinFull', 'pinyinInitials']) &&
        strings(a.tags) &&
        ['silver', 'gold', 'prismatic'].includes(String(a.rarity))
    )
  )
    return null
  if (
    !catalog(
      value.items,
      (i) =>
        fields(i, ['id', 'name', 'iconUrl', 'category', 'brief', 'fullDesc'], ['totalGold']) &&
        strings(i.types)
    )
  )
    return null
  if (
    !rowTable(value.heroAugments, (r) => countRow(r, 4)) ||
    !rowTable(value.heroItems, (r) => countRow(r, 3)) ||
    !rowTable(value.heroSpells, (r) => countRow(r, 3))
  )
    return null
  if (
    !rowTable(
      value.coreBuilds,
      (r) =>
        record(r) &&
        strings(r.items) &&
        fields(r, [], ['games', 'winRate', 'pickRate']) &&
        typeof r.ordered === 'boolean'
    )
  )
    return null
  if (
    !record(value.heroAugmentItems) ||
    !Object.values(value.heroAugmentItems).every((table) =>
      rowTable(
        table,
        (r) =>
          Array.isArray(r) &&
          typeof r[0] === 'string' &&
          typeof r[1] === 'string' &&
          typeof r[2] === 'number' &&
          Number.isFinite(r[2]) &&
          typeof r[3] === 'number' &&
          Number.isFinite(r[3]) &&
          validBoundEvidence(r[4])
      )
    )
  )
    return null
  if (!validSeedExtensions(value)) return null
  return value as unknown as SeedBundle
}
