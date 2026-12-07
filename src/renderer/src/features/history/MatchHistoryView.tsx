import React, { useState } from 'react'
import { History, RefreshCw, Sparkles, Trash2 } from 'lucide-react'
import { cnStatsPoolText } from '@shared/cnStatsPresentation'
import type { LocalMatchHistoryRecord } from '@shared/types'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { HistoryOverview } from './HistoryOverview'
import { MatchRecordCard } from './MatchRecordCard'
import { MatchShareCardDialog } from './MatchShareCardDialog'
import type { HistoryCatalog, ShareCardInput } from './historyPresentation'
import { useMatchHistory } from './useMatchHistory'

interface Props extends HistoryCatalog {
  onJumpToHero: (heroId: string) => void
  onJumpToAugment: (augmentId: string) => void
  onOpenCnStats: () => void
  onNotify: (message: string) => void
}
export const MatchHistoryView: React.FC<Props> = ({ heroes, augments, items, onJumpToHero, onJumpToAugment, onOpenCnStats, onNotify }) => {
  const { summary, status, phase, reload, clear } = useMatchHistory(onNotify)
  const [patch, setPatch] = useState('all'), [outcome, setOutcome] = useState('all')
  const [share, setShare] = useState<ShareCardInput | null>(null)
  const catalog = { heroes, augments, items }, navigation = { onJumpToHero, onJumpToAugment }
  const records = summary?.records.filter(record => (patch === 'all' || record.patch === patch) && (outcome === 'all' || record.result === outcome)) ?? []
  const showShare = (record: LocalMatchHistoryRecord) => setShare({ ...catalog, record, recap: summary?.recapsById[record.id] })
  return <div className="flex-1 overflow-y-auto p-5">
    <div className="max-w-6xl mx-auto flex flex-col gap-4">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div><h1 className="text-base font-bold flex items-center gap-2"><History className="size-4 text-primary" />赛后海斗复盘台</h1>
          <p className="text-xs text-muted-foreground mt-1">战绩与复盘保留在本机，最近 200 局随时回看、生成战绩卡。</p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" onClick={() => void reload()} disabled={phase === 'loading' || phase === 'clearing'}>
            <RefreshCw className={phase === 'loading' ? 'animate-spin motion-reduce:animate-none' : ''} />刷新
          </Button>
          {!!summary?.totalMatches && <Button variant="outline" size="sm" onClick={() => void clear()} disabled={phase === 'loading' || phase === 'clearing'}>
            <Trash2 className="text-rose-300" />{phase === 'clearing' ? '清空中…' : '清空记录'}
          </Button>}
        </div>
      </div>
      <div className="flex justify-between items-center gap-2 flex-wrap rounded border border-border bg-[#0b1320] px-3 py-2 text-[11px] text-muted-foreground">
        <span>国服聚合池：{cnStatsPoolText(status, false)} · 我已贡献 {status?.totalContributedMatches ?? 0} 局</span>
        <button type="button" onClick={onOpenCnStats} className="text-primary hover:underline rounded cursor-pointer">查看 / 管理国服众包设置</button>
      </div>
      {summary && <HistoryOverview summary={summary} {...catalog} {...navigation} />}
      {!!summary?.totalMatches && <div className="flex items-center gap-4 flex-wrap text-xs">
        <div className="flex items-center gap-2 text-muted-foreground"><span id="history-patch-label">补丁版本</span>
          <Select value={patch} onValueChange={value => setPatch(value ?? 'all')} items={[{ value: 'all', label: '全部补丁' }, ...summary.availablePatches.map(value => ({ value, label: value }))]}>
            <SelectTrigger aria-labelledby="history-patch-label" className="w-36"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="all">全部补丁</SelectItem>
              {summary.availablePatches.map(value => <SelectItem key={value} value={value}>{value}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="flex items-center gap-2 text-muted-foreground"><span id="history-outcome-label">对局结果</span>
          <Select value={outcome} onValueChange={value => setOutcome(value ?? 'all')} items={[{ value: 'all', label: '全部结果' }, { value: 'win', label: '胜利' }, { value: 'loss', label: '失败' }]}>
            <SelectTrigger aria-labelledby="history-outcome-label" className="w-36"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="all">全部结果</SelectItem><SelectItem value="win">胜利</SelectItem><SelectItem value="loss">失败</SelectItem></SelectContent>
          </Select>
        </div>
        <span className="text-muted-foreground">{records.length} 条战绩</span>
      </div>}
      <div className="flex flex-col gap-3">
        {records.map(record => <MatchRecordCard key={record.id} record={record} recap={summary?.recapsById[record.id]} {...catalog} {...navigation} onShare={() => showShare(record)} />)}
        {!records.length && <Card><CardContent className="py-12 text-center flex flex-col items-center gap-2">
          <Sparkles className="size-7 text-primary/70" />
          <h2 className="text-sm font-semibold">{phase === 'loading' ? '正在读取本地战绩…' : phase === 'error' ? '暂时无法读取战绩' : summary?.totalMatches ? '没有符合筛选的战绩' : '还没有本地对局记录'}</h2>
          <p className="text-xs text-muted-foreground">{phase === 'error' ? '请点击刷新重新读取。' : summary?.totalMatches ? '试试其他补丁或对局结果。' : '开启 HexBuddy 打完一局海克斯大乱斗后，这里会自动归档英雄、海克斯组合与最终装备。'}</p>
        </CardContent></Card>}
      </div>
      {share && <MatchShareCardDialog input={share} onClose={() => setShare(null)} onNotify={onNotify} />}
    </div>
  </div>
}
