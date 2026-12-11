import type { EffectiveBuildStyle } from './buildTypes'
import type { LocalMatchHistoryRecord } from './tacticalTypes'

export const MAX_HISTORY_RECORDS = 200
const styles: readonly string[] = ['AP', 'AD_CRIT', 'AD_ONHIT', 'AD_CASTER', 'TANK', 'SUPPORT']
const object = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === 'object' && !Array.isArray(v)
const text = (v: unknown, max: number): string | undefined =>
  typeof v === 'string' && v.trim() && v.length <= max && !/[\u0000-\u001f\u007f]/.test(v) ? v.trim() : undefined
const id = (v: unknown): v is string => typeof v === 'string' && /^[1-9]\d{0,6}$/.test(v)
const number = (v: unknown, max: number, integer = true): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(max, integer ? Math.floor(v) : v)) : undefined
const ids = (v: unknown, max: number, unique = true): string[] | undefined => {
  if (!Array.isArray(v)) return undefined
  const clean = v.filter(id)
  return (unique ? [...new Set(clean)] : clean).slice(0, max)
}

/** Copy only bounded local gameplay fields; never trust persisted object prototypes or extra fields. */
export function parseLocalMatchHistoryRecord(v: unknown): LocalMatchHistoryRecord | null {
  if (!object(v) || !text(v.id, 100) || !/^[\w-]+$/.test(String(v.id)) || !id(v.heroId) ||
      typeof v.endedAt !== 'string' || v.endedAt.length > 40 || !Number.isFinite(Date.parse(v.endedAt))) return null
  const durationSec = number(v.durationSec, 21_600), finalLevel = number(v.finalLevel, 30)
  const pickedAugmentIds = ids(v.pickedAugmentIds, 6), finalItemIds = ids(v.finalItemIds, 6, false)
  if (durationSec === undefined || finalLevel === undefined || !pickedAugmentIds || !finalItemIds) return null
  const record: LocalMatchHistoryRecord = {
    id: String(v.id), endedAt: new Date(v.endedAt).toISOString(), heroId: v.heroId,
    durationSec, finalLevel: Math.max(1, finalLevel), pickedAugmentIds, finalItemIds,
    result: v.result === 'win' || v.result === 'loss' ? v.result : 'unknown'
  }
  if (typeof v.gameId === 'string' && /^[1-9]\d{0,19}$/.test(v.gameId)) record.gameId = v.gameId
  if (typeof v.verifiedByLcu === 'boolean') record.verifiedByLcu = v.verifiedByLcu
  if (text(v.playstyleMode, 64)) record.playstyleMode = text(v.playstyleMode, 64)
  if (typeof v.patch === 'string' && /^\d{1,3}\.\d{1,3}(?:\.\d{1,8})?$/.test(v.patch)) record.patch = v.patch
  if (typeof v.buildStyle === 'string' && styles.includes(v.buildStyle)) record.buildStyle = v.buildStyle as EffectiveBuildStyle
  if (text(v.routeTitle, 120)) record.routeTitle = text(v.routeTitle, 120)
  for (const key of ['kills', 'deaths', 'assists'] as const) {
    const value = number(v[key], 1000)
    if (value !== undefined) record[key] = value
  }
  for (const key of ['enemyTankCount', 'enemyHealThreat', 'enemyShieldThreat'] as const) {
    const value = number(v[key], 5)
    if (value !== undefined) record[key] = value
  }
  const ratio = number(v.enemyApRatio, 1, false)
  if (ratio !== undefined) record.enemyApRatio = ratio
  for (const key of ['enemyHeroIds', 'allyHeroIds'] as const) {
    const value = ids(v[key], 5, false)
    if (value) record[key] = value
  }
  if (typeof v.allyHasAntiHeal === 'boolean') record.allyHasAntiHeal = v.allyHasAntiHeal
  if (Array.isArray(v.goldenComboNames)) record.goldenComboNames = [...new Set(v.goldenComboNames
    .flatMap(name => text(name, 80) ? [text(name, 80)!] : []))].slice(0, 15)
  return record
}

export function parseLocalMatchHistory(v: unknown): LocalMatchHistoryRecord[] {
  if (!Array.isArray(v)) return []
  const seen = new Set<string>()
  return v.flatMap(row => {
    const record = parseLocalMatchHistoryRecord(row)
    if (!record || seen.has(record.id)) return []
    seen.add(record.id)
    return [record]
  }).sort((a, b) => Date.parse(b.endedAt) - Date.parse(a.endedAt)).slice(0, MAX_HISTORY_RECORDS)
}
