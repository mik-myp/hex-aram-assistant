import React, { useState } from 'react'
import { ChevronDown, ImageIcon } from 'lucide-react'
import type { LocalMatchHistoryRecord, MatchRecapInsight } from '@shared/types'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import type { HistoryCatalog } from './historyPresentation'
import { formatDate, formatDuration, recordKda, resultLabel } from './historyPresentation'

interface Props extends HistoryCatalog {
  record: LocalMatchHistoryRecord
  recap?: MatchRecapInsight
  onJumpToHero: (id: string) => void
  onJumpToAugment: (id: string) => void
  onShare: () => void
}
function Portrait({ url, name, className = 'size-8' }: { url?: string; name: string; className?: string }) {
  return <span title={name} className={`relative inline-flex shrink-0 items-center justify-center rounded border border-primary/30 bg-[#172131] text-primary text-xs overflow-hidden ${className}`}>
    <span>{name.slice(0, 1)}</span>
    {url && <img src={url} alt="" loading="lazy" className="absolute inset-0 size-full object-cover" onError={e => { e.currentTarget.style.display = 'none' }} />}
  </span>
}
export const MatchRecordCard: React.FC<Props> = ({ record, recap, heroes, augments, items, onJumpToHero, onJumpToAugment, onShare }) => {
  const [expanded, setExpanded] = useState(false)
  const hero = heroes[record.heroId], color = record.result === 'win' ? 'text-emerald-300' : record.result === 'loss' ? 'text-rose-300' : 'text-sky-300'
  return <Card className="overflow-hidden border-l-2 border-l-primary/60">
    <CardContent className="p-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <button type="button" className="flex items-center gap-3 text-left rounded focus-visible:outline-2 focus-visible:outline-primary cursor-pointer" onClick={() => onJumpToHero(record.heroId)}>
          <Portrait url={hero?.avatarUrl} name={hero?.name ?? `英雄 ${record.heroId}`} className="size-12" />
          <span><span className="font-bold text-sm">{hero?.name ?? `英雄 #${record.heroId}`}</span>
            <span className={`ml-2 text-xs ${color}`}>{resultLabel(record.result)}</span>
            <span className="block mt-1 text-xs text-muted-foreground tabular-nums">{recordKda(record)} · Lv.{record.finalLevel} · {formatDuration(record.durationSec)}</span>
          </span>
        </button>
        <div className="flex items-center gap-3">
          <span className="text-right text-[11px] text-muted-foreground tabular-nums">{formatDate(record.endedAt)}<span className="block">Patch {record.patch ?? '未记录'}
            {record.verifiedByLcu === true && <span title="已按客户端结算数据核对"> · 已核对</span>}</span></span>
          <Button variant="outline" size="sm" onClick={onShare}><ImageIcon />战绩卡</Button>
        </div>
      </div>
      <div className="flex items-center justify-between flex-wrap gap-3 mt-4">
        <div className="flex flex-wrap gap-1.5">
          {record.pickedAugmentIds.length ? record.pickedAugmentIds.map(id => <button key={id} type="button" onClick={() => onJumpToAugment(id)}
            className="flex items-center gap-1.5 px-2 py-1 rounded border border-primary/25 bg-[#10192b] hover:border-primary/70 cursor-pointer text-xs">
            <Portrait url={augments[id]?.iconUrl} name={augments[id]?.name ?? '海'} className="size-5" />{augments[id]?.name ?? `海克斯 #${id}`}
          </button>) : <span className="text-xs text-muted-foreground">未记录海克斯</span>}
        </div>
        <div className="flex gap-1" aria-label="最终装备">
          {record.finalItemIds.map((id, i) => <Portrait key={`${id}-${i}`} url={items[id]?.iconUrl} name={items[id]?.name ?? `装备 #${id}`} className="size-7" />)}
          {!record.finalItemIds.length && <span className="text-xs text-muted-foreground">未记录装备</span>}
        </div>
      </div>
      <div className="mt-3 pt-3 border-t border-border flex items-start justify-between gap-3">
        <div className="text-xs min-w-0"><strong className="text-[#f0e6d2]">{recap?.headline ?? '海斗战绩存档'}</strong>
          {recap?.tags[0] && <span className="ml-2 text-primary">{recap.tags[0].label}</span>}
        </div>
        <button type="button" aria-expanded={expanded} aria-controls={`recap-${record.id}`} onClick={() => setExpanded(value => !value)}
          className="shrink-0 flex items-center gap-1 text-xs text-muted-foreground hover:text-primary rounded cursor-pointer">
          {expanded ? '收起复盘' : '展开复盘'}<ChevronDown className={`size-3.5 ${expanded ? 'rotate-180' : ''}`} />
        </button>
      </div>
      {expanded && <div id={`recap-${record.id}`} className="mt-3 space-y-3 text-xs">
        {record.routeTitle && <p className="text-muted-foreground">归档路线：{record.routeTitle}</p>}
        {recap?.tags.map((tag, i) => <div key={i} className="border-l border-primary/30 pl-3">
          <span className={tag.tone === 'warn' ? 'text-rose-300' : tag.tone === 'highlight' ? 'text-primary' : 'text-sky-200'}>{tag.label}</span>
          <p className="text-muted-foreground leading-relaxed mt-1">{tag.detail}</p>
        </div>)}
        {(['allyHeroIds', 'enemyHeroIds'] as const).map(key => record[key]?.length ? <div key={key} className="flex items-center flex-wrap gap-2">
          <span className="text-muted-foreground w-14">{key === 'allyHeroIds' ? '己方阵容' : '敌方阵容'}</span>
          {record[key].map((id, i) => <button key={`${id}-${i}`} type="button" onClick={() => onJumpToHero(id)} className="rounded cursor-pointer" aria-label={`查看${heroes[id]?.name ?? id}`}>
            <Portrait url={heroes[id]?.avatarUrl} name={heroes[id]?.name ?? `英雄 #${id}`} />
          </button>)}
        </div> : null)}
        {!record.enemyHeroIds?.length && <p className="text-muted-foreground">这条记录未保存阵容快照，省略局势对策判断。</p>}
      </div>}
    </CardContent>
  </Card>
}
