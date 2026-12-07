import React from 'react'
import type { LocalMatchHistorySummary } from '@shared/types'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import type { HistoryCatalog } from './historyPresentation'

interface Props extends HistoryCatalog {
  summary: LocalMatchHistorySummary
  onJumpToHero: (id: string) => void
  onJumpToAugment: (id: string) => void
}
const rate = (row: { wins: number; decided: number }) => row.decided ? ` · 胜率 ${Math.round(row.wins / row.decided * 100)}%` : ' · 胜负未记录'
export const HistoryOverview: React.FC<Props> = ({ summary, heroes, augments, onJumpToHero, onJumpToAugment }) => {
  return <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
    <Card>
      <CardHeader><CardTitle>近期常玩英雄</CardTitle><CardDescription>累计 {summary.totalMatches} 局 · {summary.wins} 胜 {summary.losses} 负{rate({ wins: summary.wins, decided: summary.decidedMatches })}</CardDescription></CardHeader>
      <CardContent className="flex flex-wrap gap-2">
        {summary.topHeroes.map(row => <button key={row.heroId} type="button" onClick={() => onJumpToHero(row.heroId)}
          className="rounded border border-border px-2 py-1.5 text-left hover:border-primary/60 cursor-pointer text-xs">
          {heroes[row.heroId]?.name ?? `英雄 #${row.heroId}`}<span className="block text-muted-foreground text-[11px] mt-0.5">{row.count} 局{rate(row)}</span>
        </button>)}
      </CardContent>
    </Card>
    <Card>
      <CardHeader><CardTitle>常拿海克斯</CardTitle><CardDescription>点击查看适配英雄与机制</CardDescription></CardHeader>
      <CardContent className="flex flex-wrap gap-2">
        {summary.topAugments.map(row => <button key={row.augmentId} type="button" onClick={() => onJumpToAugment(row.augmentId)}
          className="rounded border border-border px-2 py-1.5 text-left hover:border-primary/60 cursor-pointer text-xs">
          {augments[row.augmentId]?.name ?? `海克斯 #${row.augmentId}`}<span className="block text-muted-foreground text-[11px] mt-0.5">{row.count} 局{rate(row)}</span>
        </button>)}
        {!summary.topAugments.length && <p className="text-xs text-muted-foreground">尚无已记录海克斯</p>}
      </CardContent>
    </Card>
    <Card className="border-primary/35">
      <CardHeader><CardTitle className="text-primary">心愿卡实战战绩</CardTitle><CardDescription>仅统计本地命中，胜率只计已知胜负</CardDescription></CardHeader>
      <CardContent className="space-y-2 text-xs">
        {summary.wishlistStats.map(row => <button key={row.augmentId} type="button" onClick={() => onJumpToAugment(row.augmentId)} className="flex flex-wrap justify-between gap-1 w-full text-left rounded hover:bg-primary/5 cursor-pointer p-1">
          <span>{augments[row.augmentId]?.name ?? `海克斯 #${row.augmentId}`}</span><span className="text-muted-foreground tabular-nums">命中 {row.count} 局{rate(row)}</span>
        </button>)}
        {!summary.wishlistStats.length && <p className="text-muted-foreground leading-relaxed">还没有心愿卡实战命中。可在海克斯百科收藏心愿卡，打完对局后回看。</p>}
      </CardContent>
    </Card>
  </div>
}
