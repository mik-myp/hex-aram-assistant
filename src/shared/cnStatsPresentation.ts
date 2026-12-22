import type { CnStatsStatus } from './cnStatsTypes'

export function cnStatsPoolText(status: CnStatsStatus | null | undefined, detailed = true): string {
  const s = status?.remoteSummary
  const index = status?.remoteIndex
  const latest = index?.patches.find((row) => row.patch === index.latestPatch)
  const accumulation =
    index && latest && index.activePatch !== index.latestPatch
      ? `（${latest.patch} 积累中 ${latest.matchesCount} 局 · 近3版本共 ${index.totalMatchesCount} 局）`
      : ''
  if (s)
    return (
      `Patch ${s.patch} · ${s.matchesCount} 局${accumulation} · 覆盖 ${s.coveredHeroes} 英雄` +
      (detailed
        ? ` · ${s.qualifiedAugmentItems} 条海克斯出装联动 · ${s.qualifiedAugmentCombos} 组双卡组合`
        : '')
    )
  return status?.overlayPatch
    ? `Patch ${status.overlayPatch} · ${status.overlayMatchesCount} 局`
    : '尚无可用统计'
}
