import type { SeedBundleV2Extensions } from './seedExtensions'
import { isRecord, validSeedExtensions } from './seedExtensionSchema'

/** Always reconstruct statistical extensions for the target cohort instead of inheriting cached counts. */
export function datasetExtensions(
  meta: unknown,
  version: string,
  scope: string,
  extra?: unknown
): SeedBundleV2Extensions {
  const raw = isRecord(meta) ? meta : {}
  const excluded = raw.excluded_augments
  const provisional = raw.provisional_augments
  const ext: SeedBundleV2Extensions = {
    excludedAugmentIds: Array.isArray(excluded)
      ? excluded.map(String)
      : isRecord(excluded)
        ? Object.keys(excluded)
        : [],
    componentSources: isRecord(raw.components)
      ? Object.fromEntries(
          Object.entries(raw.components).map(([key, value]) => [
            key,
            typeof value === 'string' ? value : JSON.stringify(value)
          ])
        )
      : {},
    extensionSources: [
      { source: 'https://github.com/czgreat/aramhex-data', version, scope, license: 'CC BY-NC 4.0' }
    ]
  }
  if (isRecord(provisional)) {
    const rows = Object.fromEntries(
      Object.entries(provisional).filter(
        ([, row]) => isRecord(row) && typeof row.games === 'number' && typeof row.wins === 'number'
      )
    )
    if (validSeedExtensions({ provisionalAugments: rows }))
      ext.provisionalAugments = rows as SeedBundleV2Extensions['provisionalAugments']
  }
  if (extra !== undefined) {
    if (
      !isRecord(extra) ||
      !validSeedExtensions(extra) ||
      !Array.isArray(extra.extensionSources) ||
      !extra.extensionSources.length
    ) {
      throw new Error('高维统计扩展缺少有效契约或来源、版本、口径和许可')
    }
    return { ...ext, ...extra }
  }
  return ext
}
