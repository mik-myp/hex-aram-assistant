import type { ColumnDef } from '@tanstack/react-table'
import { ArrowUpDownIcon } from 'lucide-react'
import type { CnStatsHeroRow } from '@/api/types'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { heroLabel, styleLabel } from '@/lib/format'

export const CN_HERO_COLUMNS: ColumnDef<CnStatsHeroRow>[] = [
  {
    accessorKey: 'heroId',
    header: '英雄',
    cell: ({ row }) => (
      <div className="flex flex-col">
        <span className="text-sm font-medium">{heroLabel(row.original.heroId)}</span>
        <span className="font-mono text-[11px] text-muted-foreground">
          ID {row.original.heroId}
        </span>
      </div>
    )
  },
  {
    accessorKey: 'games',
    header: ({ column }) => (
      <Button
        variant="ghost"
        size="sm"
        onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
      >
        实测场次
        <ArrowUpDownIcon data-icon="inline-end" />
      </Button>
    ),
    cell: ({ row }) => (
      <span className="font-mono text-xs font-medium tabular-nums">{row.original.games}</span>
    )
  },
  {
    accessorKey: 'winRate',
    header: ({ column }) => (
      <Button
        variant="ghost"
        size="sm"
        onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
      >
        胜率
        <ArrowUpDownIcon data-icon="inline-end" />
      </Button>
    ),
    cell: ({ row }) => (
      <Badge
        variant={row.original.winRate >= 52 ? 'default' : 'secondary'}
        className="tabular-nums"
      >
        {row.original.winRate.toFixed(1)}%
      </Badge>
    )
  },
  {
    accessorKey: 'augmentCount',
    header: '海克斯覆盖',
    cell: ({ row }) => (
      <span className="font-mono text-xs tabular-nums">{row.original.augmentCount}</span>
    )
  },
  {
    accessorKey: 'styles',
    header: '分流派建模 (.v3)',
    cell: ({ row }) => (
      <div className="flex flex-wrap gap-1">
        {row.original.styles.length === 0 ? (
          <span className="text-xs text-muted-foreground">未分流派</span>
        ) : (
          row.original.styles.map((s) => (
            <Badge key={s} variant="outline" className="text-[11px]">
              {styleLabel(s)}
            </Badge>
          ))
        )}
      </div>
    )
  }
]
