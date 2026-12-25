import { useMemo } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import type { ColumnDef } from '@tanstack/react-table'
import {
  ActivityIcon,
  AlertTriangleIcon,
  ArrowRightIcon,
  CpuIcon,
  DatabaseIcon,
  HardDriveIcon,
  UsersIcon
} from 'lucide-react'
import { useNavigate } from 'react-router'
import { Area, AreaChart, Bar, BarChart, CartesianGrid, XAxis, YAxis } from 'recharts'
import { adminApi } from '@/api/client'
import type { DiagnosticGroupRow } from '@/api/types'
import { DataTable } from '@/components/shared/DataTable'
import { MetricCard } from '@/components/shared/MetricCard'
import { PageBanner } from '@/components/shared/PageBanner'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import {
  ChartContainer,
  ChartLegend,
  ChartLegendContent,
  ChartTooltip,
  ChartTooltipContent,
  type ChartConfig
} from '@/components/ui/chart'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { Skeleton } from '@/components/ui/skeleton'
import {
  CATEGORY_LABELS,
  formatDateTime,
  formatShortDay,
  formatUptime,
  STATUS_LABELS
} from '@/lib/format'

interface OverviewPageProps {
  days: number
}

const TREND_CHART_CONFIG = {
  samples: { label: '全部诊断样本', color: 'var(--chart-1)' },
  crashSamples: { label: '显式崩溃样本', color: 'var(--chart-5)' },
  activeClients: { label: '日活设备', color: 'var(--chart-2)' }
} satisfies ChartConfig

const VERSION_CHART_CONFIG = {
  samples: { label: '诊断样本数', color: 'var(--chart-3)' },
  openGroups: { label: '待处理分组', color: 'var(--chart-5)' }
} satisfies ChartConfig

export function OverviewPage({ days }: OverviewPageProps) {
  const navigate = useNavigate()
  const { data, isLoading, isFetching, isError, error } = useQuery({
    queryKey: ['admin', 'overview', days],
    queryFn: () => adminApi.getOverview(days),
    placeholderData: keepPreviousData
  })

  const recentColumns = useMemo<ColumnDef<DiagnosticGroupRow>[]>(
    () => [
      {
        accessorKey: 'version',
        header: '版本',
        cell: ({ row }) => <span className="font-mono text-xs">v{row.original.version}</span>
      },
      {
        accessorKey: 'category',
        header: '类别',
        cell: ({ row }) => (
          <Badge variant={row.original.category === 'unclean-exit' ? 'secondary' : 'destructive'}>
            {CATEGORY_LABELS[row.original.category] ?? row.original.category}
          </Badge>
        )
      },
      {
        accessorKey: 'sampleTitle',
        header: '故障摘要',
        cell: ({ row }) => (
          <span className="block max-w-md truncate font-mono text-xs">
            {row.original.sampleTitle}
          </span>
        )
      },
      {
        accessorKey: 'uniqueClients',
        header: () => <span className="block text-right">设备 / 次数</span>,
        cell: ({ row }) => (
          <span className="block text-right font-mono text-xs tabular-nums">
            {row.original.uniqueClients} / {row.original.totalCount}
          </span>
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
        accessorKey: 'lastSeenAt',
        header: () => <span className="block text-right">最近出现</span>,
        cell: ({ row }) => (
          <span className="block text-right text-xs text-muted-foreground tabular-nums">
            {formatDateTime(row.original.lastSeenAt)}
          </span>
        )
      }
    ],
    []
  )

  if (isLoading) {
    return (
      <div className="flex flex-col gap-5">
        <Skeleton className="h-24 w-full rounded-xl" />
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-28 w-full rounded-xl" />
          ))}
        </div>
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
          <Skeleton className="h-72 w-full rounded-xl" />
          <Skeleton className="h-72 w-full rounded-xl" />
        </div>
      </div>
    )
  }

  if (isError || !data) {
    return (
      <Alert variant="destructive">
        <AlertTitle>无法加载系统总览</AlertTitle>
        <AlertDescription>
          {error instanceof Error ? error.message : '请检查后端服务状态'}
        </AlertDescription>
      </Alert>
    )
  }

  const telemetryByDay = new Map(data.telemetry.daily.map((d) => [d.dayKey, d.activeClients]))
  const trendData = data.diagnosticsAnalytics.daily.map((row) => ({
    day: formatShortDay(row.dayKey),
    samples: row.samples,
    crashSamples: row.crashSamples,
    activeClients: telemetryByDay.get(row.dayKey) ?? 0
  }))

  const minMatches = Math.max(1, data.service.minLatestMatches)
  const patchProgress = Math.min(
    100,
    Math.round((data.service.activePatchMatches / minMatches) * 100)
  )

  return (
    <div className="flex flex-col gap-6">
      <PageBanner
        eyebrow="HEXTECH TELEMETRY & HEALTH"
        title="系统运行总览"
        badge={`目录 ${data.service.catalogPatch}`}
        description={`数据生成于 ${formatDateTime(data.generatedAt)} · 统计窗口近 ${days} 天${isFetching ? ' · 正在更新...' : ''}`}
        actions={
          <Button variant="outline" size="sm" onClick={() => void navigate('/diagnostics')}>
            进入诊断中心
            <ArrowRightIcon data-icon="inline-end" />
          </Button>
        }
      />

      <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          title="待处理异常分组"
          value={data.diagnosticsCounts.open}
          icon={AlertTriangleIcon}
          tone={data.diagnosticsCounts.open > 0 ? 'destructive' : 'default'}
          subtitle={`近 30 天归档 ${data.diagnosticsCounts.totalSamples30d} 条 · 已解决 ${data.diagnosticsCounts.resolved}`}
        />

        <MetricCard
          title={`近 ${days} 天活跃设备日`}
          value={data.telemetry.totals.uniqueClientDays}
          icon={UsersIcon}
          tone="cyan"
          subtitle={`配置画像 ${data.telemetry.totals.profileSamples} 份 · 首推采纳 ${data.telemetry.totals.augmentAdoption.rank1Pct}%`}
        />

        <MetricCard
          title="国服众包场次"
          value={data.service.totalMatches}
          icon={DatabaseIcon}
          tone="primary"
          badge={
            <Badge variant="outline" className="font-mono text-xs">
              {data.service.activePatch ?? '待达门槛'}
            </Badge>
          }
          progress={patchProgress}
          subtitle={`当前补丁门槛 ${data.service.activePatchMatches} / ${minMatches}`}
        />

        <MetricCard
          title="服务资源与备份"
          value={
            <span className="inline-flex items-baseline gap-1.5">
              <span>{data.service.memoryRssMb} MB</span>
              <span className="text-xs font-normal text-muted-foreground">RSS</span>
            </span>
          }
          icon={CpuIcon}
          badge={
            data.service.backup ? (
              <Badge
                variant={data.service.backup.ok ? 'outline' : 'destructive'}
                className="font-mono text-[11px]"
              >
                {data.service.backup.ok
                  ? `备份 ${data.service.backup.retainedCount} 份`
                  : '备份异常'}
              </Badge>
            ) : null
          }
          subtitle={
            <div className="flex flex-col gap-0.5">
              <span className="inline-flex items-center gap-1.5">
                <HardDriveIcon className="size-3.5" />
                SQLite {data.service.dbSizeMb ?? 0} MB · 运行 {formatUptime(data.service.uptimeSec)}
              </span>
              {data.service.backup ? (
                <span className="font-mono text-[11px] text-muted-foreground">
                  最近备份 {formatDateTime(data.service.backup.lastBackupAt)} (
                  {(data.service.backup.sizeBytes / (1024 * 1024)).toFixed(2)} MB)
                </span>
              ) : null}
            </div>
          }
        />
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card className="hex-panel">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <ActivityIcon className="size-4 text-[var(--hextech-cyan)]" />近 {days}{' '}
              天活跃与异常趋势
            </CardTitle>
            <CardDescription>
              对比每日匿名活跃设备与归档诊断样本（显式崩溃 vs 全部上报）
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ChartContainer config={TREND_CHART_CONFIG} className="h-64 w-full">
              <AreaChart data={trendData} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                <CartesianGrid vertical={false} strokeDasharray="3 3" />
                <XAxis dataKey="day" tickLine={false} axisLine={false} />
                <YAxis allowDecimals={false} tickLine={false} axisLine={false} />
                <ChartTooltip content={<ChartTooltipContent />} />
                <ChartLegend content={<ChartLegendContent />} />
                <Area
                  type="monotone"
                  dataKey="activeClients"
                  stroke="var(--color-activeClients)"
                  fill="var(--color-activeClients)"
                  fillOpacity={0.18}
                  strokeWidth={2}
                />
                <Area
                  type="monotone"
                  dataKey="samples"
                  stroke="var(--color-samples)"
                  fill="var(--color-samples)"
                  fillOpacity={0.18}
                  strokeWidth={2}
                />
                <Area
                  type="monotone"
                  dataKey="crashSamples"
                  stroke="var(--color-crashSamples)"
                  fill="var(--color-crashSamples)"
                  fillOpacity={0.22}
                  strokeWidth={2}
                />
              </AreaChart>
            </ChartContainer>
          </CardContent>
        </Card>

        <Card className="hex-panel">
          <CardHeader>
            <CardTitle className="text-base">按客户端版本稳定性对比</CardTitle>
            <CardDescription>
              各版本在近 {days} 天的归档诊断样本数与当前仍处于待处理状态的异常分组数
            </CardDescription>
          </CardHeader>
          <CardContent>
            {data.diagnosticsAnalytics.byVersion.length === 0 ? (
              <Empty className="h-64 border-none">
                <EmptyHeader>
                  <EmptyTitle>暂无版本诊断数据</EmptyTitle>
                  <EmptyDescription>客户端上报诊断后将自动按版本汇总对比</EmptyDescription>
                </EmptyHeader>
              </Empty>
            ) : (
              <ChartContainer config={VERSION_CHART_CONFIG} className="h-64 w-full">
                <BarChart
                  data={data.diagnosticsAnalytics.byVersion}
                  margin={{ top: 8, right: 8, left: -12, bottom: 0 }}
                >
                  <CartesianGrid vertical={false} strokeDasharray="3 3" />
                  <XAxis dataKey="version" tickLine={false} axisLine={false} />
                  <YAxis allowDecimals={false} tickLine={false} axisLine={false} />
                  <ChartTooltip content={<ChartTooltipContent />} />
                  <ChartLegend content={<ChartLegendContent />} />
                  <Bar dataKey="samples" fill="var(--color-samples)" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="openGroups" fill="var(--color-openGroups)" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ChartContainer>
            )}
          </CardContent>
        </Card>
      </div>

      <Card className="hex-panel">
        <CardHeader className="flex flex-row items-center justify-between gap-2">
          <div>
            <CardTitle className="text-base">最新异常归档</CardTitle>
            <CardDescription>
              点选任意行即可直达诊断日志中心查看 240 行脱敏日志与环境指纹
            </CardDescription>
          </div>
          <Button variant="outline" size="sm" onClick={() => void navigate('/diagnostics')}>
            查看全部
            <ArrowRightIcon data-icon="inline-end" />
          </Button>
        </CardHeader>
        <CardContent>
          <DataTable
            data={data.recentDiagnostics}
            columns={recentColumns}
            maxHeightClass="max-h-80"
            emptyTitle="近期无异常归档"
            emptyDescription="服务端处于安静健康状态"
            onRowClick={(item) =>
              void navigate(`/diagnostics?group=${encodeURIComponent(item.groupKey)}`)
            }
          />
        </CardContent>
      </Card>
    </div>
  )
}
