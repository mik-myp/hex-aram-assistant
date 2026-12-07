import type { CnStatsStatus } from './cnStatsTypes'

export function cnStatsPoolText(status: CnStatsStatus | null | undefined, detailed = true): string {
  const s = status?.remoteSummary
  if (s) return `Patch ${s.patch} · ${s.matchesCount} 局 · 覆盖 ${s.coveredHeroes} 英雄` +
    (detailed ? ` · ${s.qualifiedAugmentItems} 条海克斯出装联动 · ${s.qualifiedAugmentCombos} 组双卡组合` : '')
  return status?.overlayPatch ? `Patch ${status.overlayPatch} · ${status.overlayMatchesCount} 局` : '尚无可用统计'
}
