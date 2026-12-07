import type { AugmentMeta, HeroMeta, ItemMeta, LocalMatchHistoryRecord, MatchRecapInsight } from '@shared/types'

export interface HistoryCatalog {
  heroes: Record<string, HeroMeta>
  augments: Record<string, AugmentMeta>
  items: Record<string, ItemMeta>
}
export interface ShareCardInput extends HistoryCatalog {
  record: LocalMatchHistoryRecord
  recap?: MatchRecapInsight
}
export const resultLabel = (result: LocalMatchHistoryRecord['result']): string =>
  result === 'win' ? '胜利' : result === 'loss' ? '失败' : '胜负未记录'
export function formatDuration(sec: number): string {
  return `${Math.floor(sec / 60)}分${Math.floor(sec % 60).toString().padStart(2, '0')}秒`
}
export function formatDate(iso: string): string {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return '日期未记录'
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`
}
export function recordKda(record: LocalMatchHistoryRecord): string {
  return [record.kills, record.deaths, record.assists].every(v => v !== undefined)
    ? `${record.kills} / ${record.deaths} / ${record.assists}` : 'KDA 未记录'
}
export function shareAssetUrls(input: ShareCardInput): string[] {
  return [...new Set([input.heroes[input.record.heroId]?.avatarUrl,
    ...input.record.pickedAugmentIds.slice(0, 6).map(id => input.augments[id]?.iconUrl),
    ...input.record.finalItemIds.slice(0, 6).map(id => input.items[id]?.iconUrl)]
    .filter((url): url is string => Boolean(url)))].slice(0, 16)
}
