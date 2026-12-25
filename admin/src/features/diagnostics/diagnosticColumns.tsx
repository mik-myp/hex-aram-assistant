import type { ColumnDef } from '@tanstack/react-table'
import {
  ArrowUpDownIcon,
  CheckCircle2Icon,
  ExternalLinkIcon,
  EyeOffIcon,
  MoreHorizontalIcon,
  RotateCcwIcon
} from 'lucide-react'
import type { DiagnosticGroupRow, DiagnosticGroupStatus } from '@/api/types'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { CATEGORY_LABELS, formatDateTime, STATUS_LABELS } from '@/lib/format'

interface BuildDiagnosticColumnsOptions {
  onOpenDetail: (groupKey: string) => void
  onUpdateStatus: (groupKey: string, status: DiagnosticGroupStatus) => void
}

export function buildDiagnosticColumns({
  onOpenDetail,
  onUpdateStatus
}: BuildDiagnosticColumnsOptions): ColumnDef<DiagnosticGroupRow>[] {
  return [
    {
      accessorKey: 'version',
      header: '版本',
      cell: ({ row }) => <span className="font-mono text-xs">v{row.original.version}</span>
    },
    {
      accessorKey: 'category',
      header: '类别',
      cell: ({ row }) => {
        const cat = row.original.category
        return (
          <Badge
            variant={cat === 'unclean-exit' || cat === 'user-report' ? 'secondary' : 'destructive'}
          >
            {CATEGORY_LABELS[cat] ?? cat}
          </Badge>
        )
      }
    },
    {
      accessorKey: 'sampleTitle',
      header: '故障摘要 / 堆栈首行',
      cell: ({ row }) => (
        <div className="flex max-w-md flex-col gap-0.5">
          <span className="truncate font-mono text-xs">{row.original.sampleTitle}</span>
          <span className="font-mono text-[11px] text-muted-foreground">
            指纹 {row.original.fingerprint.slice(0, 14)}
          </span>
        </div>
      )
    },
    {
      accessorKey: 'uniqueClients',
      header: ({ column }) => (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
        >
          设备数
          <ArrowUpDownIcon data-icon="inline-end" />
        </Button>
      ),
      cell: ({ row }) => (
        <span className="font-mono text-xs font-medium tabular-nums">
          {row.original.uniqueClients}
        </span>
      )
    },
    {
      accessorKey: 'totalCount',
      header: ({ column }) => (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
        >
          上报次数
          <ArrowUpDownIcon data-icon="inline-end" />
        </Button>
      ),
      cell: ({ row }) => (
        <span className="font-mono text-xs tabular-nums">{row.original.totalCount}</span>
      )
    },
    {
      accessorKey: 'status',
      header: '状态',
      cell: ({ row }) => (
        <Badge variant={row.original.status === 'open' ? 'outline' : 'secondary'}>
          {STATUS_LABELS[row.original.status] ?? row.original.status}
        </Badge>
      )
    },
    {
      accessorKey: 'issueUrl',
      header: 'Issue',
      cell: ({ row }) =>
        row.original.issueUrl ? (
          <a
            href={row.original.issueUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
            onClick={(e) => e.stopPropagation()}
          >
            GitHub
            <ExternalLinkIcon className="size-3" />
          </a>
        ) : (
          <span className="text-xs text-muted-foreground">仅归档</span>
        )
    },
    {
      accessorKey: 'lastSeenAt',
      header: ({ column }) => (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => column.toggleSorting(column.getIsSorted() === 'asc')}
        >
          最近出现
          <ArrowUpDownIcon data-icon="inline-end" />
        </Button>
      ),
      cell: ({ row }) => (
        <span className="text-xs text-muted-foreground tabular-nums">
          {formatDateTime(row.original.lastSeenAt)}
        </span>
      )
    },
    {
      id: 'actions',
      header: '',
      cell: ({ row }) => {
        const item = row.original
        return (
          <div onClick={(e) => e.stopPropagation()}>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={<Button variant="ghost" size="icon-xs" aria-label="更多操作" />}
              >
                <MoreHorizontalIcon />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuGroup>
                  <DropdownMenuItem onClick={() => onOpenDetail(item.groupKey)}>
                    查看完整日志
                  </DropdownMenuItem>
                  {item.status !== 'resolved' ? (
                    <DropdownMenuItem onClick={() => onUpdateStatus(item.groupKey, 'resolved')}>
                      <CheckCircle2Icon />
                      标记已解决
                    </DropdownMenuItem>
                  ) : (
                    <DropdownMenuItem onClick={() => onUpdateStatus(item.groupKey, 'open')}>
                      <RotateCcwIcon />
                      重新打开
                    </DropdownMenuItem>
                  )}
                  {item.status !== 'ignored' ? (
                    <DropdownMenuItem onClick={() => onUpdateStatus(item.groupKey, 'ignored')}>
                      <EyeOffIcon />
                      忽略此分组
                    </DropdownMenuItem>
                  ) : null}
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        )
      }
    }
  ]
}
