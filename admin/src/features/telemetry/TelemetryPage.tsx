import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { ScanEyeIcon, SlidersHorizontalIcon, SparklesIcon, UsersIcon } from 'lucide-react'
import { Bar, BarChart, CartesianGrid, Line, LineChart, XAxis, YAxis } from 'recharts'
import { adminApi } from '@/api/client'
import { MetricCard } from '@/components/shared/MetricCard'
import { PageBanner } from '@/components/shared/PageBanner'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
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
import { Progress } from '@/components/ui/progress'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@/components/ui/table'
import { formatShortDay } from '@/lib/format'

interface TelemetryPageProps {
  days: number
}

const DAILY_CONFIG = {
  activeClients: { label: '活跃设备', color: 'var(--chart-2)' },
  matches: { label: '完成对局', color: 'var(--chart-1)' }
} satisfies ChartConfig

const ADOPTION_CONFIG = {
  pct: { label: '占比 (%)', color: 'var(--chart-1)' }
} satisfies ChartConfig

const OCR_CONFIG = {
  pct: { label: '通道占比 (%)', color: 'var(--chart-2)' }
} satisfies ChartConfig

const HUD_METRIC_LABELS: Record<string, string> = {
  'hud.drawerOpenCount': '展开出装/详情抽屉',
  'hud.manualRouteSwitchCount': '手动切换流派路线',
  'hud.shopCopyCount': '商店装一键复制',
  'hud.augmentConfirmCount': '确认已选海克斯',
  'hud.augmentRemoveCount': '撤销已选海克斯',
  'hud.augmentSkipCount': '跳过海克斯推荐',
  'hud.manualOcrTriggerCount': '手动触发 OCR 识别',
  'hud.benchQuickSwapCount': '实验性·备战席直换',
  'hud.benchSnipeStartCount': '实验性·单目标自动抢',
  'app.launchCount': '客户端启动次数',
  'app.matchCompletedCount': '完整对局完成数',
  'app.tabHeroDetailCount': '查看英雄详情页',
  'app.tabAugmentDexCount': '查看海克斯图鉴',
  'app.tabSettingsCount': '打开设置页',
  'app.commandPaletteOpenCount': '打开快捷命令面板',
  'app.onboardingCompletedCount': '完成新手引导',
  'app.onboardingSkippedCount': '跳过新手引导',
  'augments.auditMatchCount': '盘后审计完成局数',
  'augments.auditExactMatchCount': '盘后审计整局完全一致',
  'augments.auditTruthTotalCount': '盘后审计真实海克斯总数',
  'augments.auditCorrectCount': '盘后审计命中海克斯数',
  'augments.auditMissingCount': '盘后审计漏记海克斯数',
  'augments.auditFalsePositiveCount': '盘后审计误记海克斯数',
  'augments.auditAutoInferredCorrectCount': '自动推断命中数',
  'augments.auditAutoInferredWrongCount': '自动推断误记数'
}

const BOOL_PREF_LABELS: Record<string, string> = {
  autoHideDuringCombat: '团战自动隐藏 HUD',
  autoHideWhenUnfocused: '切窗自动隐藏 HUD',
  enableBenchBadges: '备战席评分角标',
  enableThreePickBadges: '三选一海克斯角标',
  enableFountainStrip: '泉水极简出装条',
  expEnabled: '开启实验性写入总开关',
  expSpellSync: '召唤师技能同步',
  expAutoSpellSync: '进选人自动同步技能',
  expItemSets: '商店推荐装自动写入',
  expAutoAccept: '自动接受对局',
  expAutoSkipHonor: '自动跳过结算赞誉',
  expAutoPlayAgain: '自动再来一局',
  expBenchSwap: '备战席无确认直换',
  expBenchSnipe: '备战席单目标自动抢'
}

const ENUM_LABELS: Record<string, string> = {
  resolutionBucket: '显示器分辨率',
  refreshBucket: '屏幕刷新率',
  hudDensity: 'HUD 信息密度',
  overlayOpacity: '浮层透明度',
  hudScaleBucket: 'HUD 缩放档位',
  expItemOrder: '商店装排序偏好'
}

export function TelemetryPage({ days }: TelemetryPageProps) {
  const { data, isLoading, isFetching, isError, error } = useQuery({
    queryKey: ['admin', 'telemetry', days],
    queryFn: () => adminApi.getTelemetry(days),
    placeholderData: keepPreviousData
  })

  if (isLoading) {
    return (
      <div className="flex flex-col gap-5">
        <Skeleton className="h-24 w-full rounded-xl" />
        <div className="grid grid-cols-1 gap-4 md:grid-cols-4">
          {Array.from({ length: 4 }).map((_, i) => (
            <Skeleton key={i} className="h-28 w-full rounded-xl" />
          ))}
        </div>
        <Skeleton className="h-72 w-full rounded-xl" />
      </div>
    )
  }

  if (isError || !data) {
    return (
      <Alert variant="destructive">
        <AlertTitle>无法加载使用埋点数据</AlertTitle>
        <AlertDescription>{error instanceof Error ? error.message : '请求失败'}</AlertDescription>
      </Alert>
    )
  }

  const dailySeries = [...data.daily].reverse().map((d) => ({
    day: formatShortDay(d.dayKey),
    activeClients: d.activeClients,
    matches: d.counters['app.matchCompletedCount'] ?? 0
  }))

  const adoptionData = [
    { name: '首推 #1', pct: data.totals.augmentAdoption.rank1Pct },
    { name: '次推 #2', pct: data.totals.augmentAdoption.rank2Pct },
    { name: '第三 #3', pct: data.totals.augmentAdoption.rank3Pct },
    { name: '非推荐/自选', pct: data.totals.augmentAdoption.unrankedPct }
  ]

  const ocrData = [
    { name: '图标秒识', pct: data.totals.ocrPathShare.iconFastPct },
    { name: '图标+OCR融合', pct: data.totals.ocrPathShare.iconFusionPct },
    { name: '纯 WinRT', pct: data.totals.ocrPathShare.winrtPct },
    { name: 'Tesseract 兜底', pct: data.totals.ocrPathShare.tesseractPct }
  ]

  const counterRows = Object.entries(HUD_METRIC_LABELS).map(([key, label]) => ({
    key,
    label,
    total: data.totals.counters[key] ?? 0
  }))

  const boolRows = Object.entries(BOOL_PREF_LABELS)
    .map(([key, label]) => ({
      key,
      label,
      stat: data.profileDistribution.booleans[key] ?? { enabled: 0, total: 0, rate: 0 }
    }))
    .sort((a, b) => b.stat.rate - a.stat.rate)

  const iconCombinedRate = Number(
    (data.totals.ocrPathShare.iconFastPct + data.totals.ocrPathShare.iconFusionPct).toFixed(1)
  )

  return (
    <div className="flex flex-col gap-6">
      <PageBanner
        eyebrow="ANONYMOUS PRODUCT TELEMETRY"
        title="匿名使用习惯埋点看板"
        badge={`近 ${days} 天 · 零 PII${isFetching ? ' · 同步中' : ''}`}
        description="全匿名每日轮换加盐计数（零局内开销，仅对局结束或退出时上报），用于校准海克斯打分、OCR 路径与默认设置。"
      />

      <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-4">
        <MetricCard
          title={`近 ${days} 天活跃设备日`}
          value={data.totals.uniqueClientDays}
          icon={UsersIcon}
          tone="cyan"
          subtitle={`覆盖 ${Object.keys(data.totals.versions).length} 个客户端版本`}
        />
        <MetricCard
          title="海克斯首推 (#1) 采纳率"
          value={`${data.totals.augmentAdoption.rank1Pct}%`}
          icon={SparklesIcon}
          tone="primary"
          subtitle={`有效排名选择 ${data.totals.augmentAdoption.totalRankedPicks} 次`}
        />
        <MetricCard
          title="OCR 图标直通 / 融合占比"
          value={`${iconCombinedRate}%`}
          icon={ScanEyeIcon}
          tone="cyan"
          subtitle={`总命中 ${data.totals.ocrPathShare.totalHits} 次 · Tesseract ${data.totals.ocrPathShare.tesseractPct}%`}
        />
        <MetricCard
          title="实验性写入开启率"
          value={`${data.profileDistribution.booleans.expEnabled?.rate ?? 0}%`}
          icon={SlidersHorizontalIcon}
          subtitle={`配置画像样本 ${data.totals.profileSamples} 份`}
        />
      </div>

      <Card className="hex-panel">
        <CardHeader>
          <CardTitle className="text-base">近 {days} 天日活设备与完成对局趋势</CardTitle>
          <CardDescription>观察版本发布后的活跃波动与完整对局留存</CardDescription>
        </CardHeader>
        <CardContent>
          {dailySeries.length === 0 ? (
            <Empty className="h-60 border-none">
              <EmptyHeader>
                <EmptyTitle>窗口期内尚无埋点数据</EmptyTitle>
                <EmptyDescription>客户端更新并完成对局后将自动汇聚到此处</EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <ChartContainer config={DAILY_CONFIG} className="h-64 w-full">
              <LineChart data={dailySeries} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                <CartesianGrid vertical={false} strokeDasharray="3 3" />
                <XAxis dataKey="day" tickLine={false} axisLine={false} />
                <YAxis allowDecimals={false} tickLine={false} axisLine={false} />
                <ChartTooltip content={<ChartTooltipContent />} />
                <ChartLegend content={<ChartLegendContent />} />
                <Line
                  type="monotone"
                  dataKey="activeClients"
                  stroke="var(--color-activeClients)"
                  strokeWidth={2}
                  dot={false}
                />
                <Line
                  type="monotone"
                  dataKey="matches"
                  stroke="var(--color-matches)"
                  strokeWidth={2}
                  dot={false}
                />
              </LineChart>
            </ChartContainer>
          )}
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card className="hex-panel">
          <CardHeader>
            <CardTitle className="text-base">海克斯推荐采纳排名分布</CardTitle>
            <CardDescription>验证海克斯打分与冲突护栏是否与玩家真实选择一致</CardDescription>
          </CardHeader>
          <CardContent>
            <ChartContainer config={ADOPTION_CONFIG} className="h-56 w-full">
              <BarChart data={adoptionData} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                <CartesianGrid vertical={false} strokeDasharray="3 3" />
                <XAxis dataKey="name" tickLine={false} axisLine={false} />
                <YAxis domain={[0, 100]} unit="%" tickLine={false} axisLine={false} />
                <ChartTooltip content={<ChartTooltipContent />} />
                <Bar dataKey="pct" fill="var(--color-pct)" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ChartContainer>
          </CardContent>
        </Card>

        <Card className="hex-panel">
          <CardHeader>
            <CardTitle className="text-base">OCR 识别引擎路径占比</CardTitle>
            <CardDescription>监控图标指纹秒识命中率与低速 Tesseract 兜底比例</CardDescription>
          </CardHeader>
          <CardContent>
            <ChartContainer config={OCR_CONFIG} className="h-56 w-full">
              <BarChart data={ocrData} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                <CartesianGrid vertical={false} strokeDasharray="3 3" />
                <XAxis dataKey="name" tickLine={false} axisLine={false} />
                <YAxis domain={[0, 100]} unit="%" tickLine={false} axisLine={false} />
                <ChartTooltip content={<ChartTooltipContent />} />
                <Bar dataKey="pct" fill="var(--color-pct)" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ChartContainer>
          </CardContent>
        </Card>
      </div>

      <Card className="hex-panel">
        <CardHeader>
          <CardTitle className="text-base">海克斯记录盘后静默审计（LCU 真实对局核对）</CardTitle>
          <CardDescription>
            对局结束后自动核对本地记录与 LCU 真实 playerAugment1..6（零局内开销、零 PII）
          </CardDescription>
        </CardHeader>
        <CardContent>
          {!data.totals.augmentAudit || data.totals.augmentAudit.auditedMatches === 0 ? (
            <Empty className="h-36 border-none">
              <EmptyHeader>
                <EmptyTitle>暂无盘后审计样本</EmptyTitle>
                <EmptyDescription>新版客户端完成大乱斗对局后将自动汇总准确率指标</EmptyDescription>
              </EmptyHeader>
            </Empty>
          ) : (
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div className="flex flex-col gap-1.5 rounded-lg border border-border/70 p-3">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>整局完全一致率</span>
                  <span className="font-mono tabular-nums">
                    {data.totals.augmentAudit.auditedMatches} 局
                  </span>
                </div>
                <div className="font-mono text-lg font-semibold tabular-nums">
                  {data.totals.augmentAudit.exactMatchPct}%
                </div>
                <Progress value={data.totals.augmentAudit.exactMatchPct} />
              </div>
              <div className="flex flex-col gap-1.5 rounded-lg border border-border/70 p-3">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>召回率（未漏记）</span>
                  <span className="font-mono tabular-nums">
                    漏 {data.totals.augmentAudit.missPct}%
                  </span>
                </div>
                <div className="font-mono text-lg font-semibold tabular-nums">
                  {data.totals.augmentAudit.recallPct}%
                </div>
                <Progress value={data.totals.augmentAudit.recallPct} />
              </div>
              <div className="flex flex-col gap-1.5 rounded-lg border border-border/70 p-3">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>精确率（未误记）</span>
                  <span className="font-mono tabular-nums">
                    误 {data.totals.augmentAudit.falsePositivePct}%
                  </span>
                </div>
                <div className="font-mono text-lg font-semibold tabular-nums">
                  {data.totals.augmentAudit.precisionPct}%
                </div>
                <Progress value={data.totals.augmentAudit.precisionPct} />
              </div>
              <div className="flex flex-col gap-1.5 rounded-lg border border-border/70 p-3">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>自动推断准确率</span>
                  <span className="font-mono tabular-nums">
                    共 {data.totals.augmentAudit.truthTotal} 枚真值
                  </span>
                </div>
                <div className="font-mono text-lg font-semibold tabular-nums">
                  {data.totals.augmentAudit.autoInferredPrecisionPct}%
                </div>
                <Progress value={data.totals.augmentAudit.autoInferredPrecisionPct} />
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        <Card className="hex-panel">
          <CardHeader>
            <CardTitle className="text-base">功能交互与页面使用频次</CardTitle>
            <CardDescription>近 {days} 天累计触发次数（表头固定可滚动查看）</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="hex-scroll max-h-96 overflow-y-auto overscroll-contain rounded-lg border border-border/80">
              <Table>
                <TableHeader className="sticky top-0 z-10 bg-secondary/95 backdrop-blur-sm">
                  <TableRow>
                    <TableHead>行为指标</TableHead>
                    <TableHead className="text-right">累计次数</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {counterRows.map((row) => (
                    <TableRow key={row.key}>
                      <TableCell className="text-xs">{row.label}</TableCell>
                      <TableCell className="text-right font-mono text-xs font-medium tabular-nums">
                        {row.total}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>

        <Card className="hex-panel">
          <CardHeader>
            <CardTitle className="text-base">玩家开关偏好开启率</CardTitle>
            <CardDescription>了解哪些设置项最受玩家青睐、哪些默认值可继续优化</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="hex-scroll flex max-h-96 flex-col gap-3 overflow-y-auto overscroll-contain pr-2">
              {boolRows.map((row) => (
                <div key={row.key} className="flex flex-col gap-1">
                  <div className="flex items-center justify-between text-xs">
                    <span>{row.label}</span>
                    <span className="font-mono text-muted-foreground tabular-nums">
                      {row.stat.rate}% ({row.stat.enabled}/{row.stat.total})
                    </span>
                  </div>
                  <Progress value={row.stat.rate} />
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-5 md:grid-cols-2 xl:grid-cols-3">
        {Object.entries(ENUM_LABELS).map(([key, label]) => {
          const buckets = Object.entries(data.profileDistribution.enums[key] ?? {}).sort(
            (a, b) => b[1] - a[1]
          )
          const total = buckets.reduce((sum, [, count]) => sum + count, 0)
          return (
            <Card key={key} className="hex-panel">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">{label}</CardTitle>
              </CardHeader>
              <CardContent className="flex flex-col gap-2">
                {buckets.length === 0 ? (
                  <span className="text-xs text-muted-foreground">暂无样本</span>
                ) : (
                  buckets.map(([val, count]) => {
                    const rate = total > 0 ? Math.round((count / total) * 100) : 0
                    return (
                      <div key={val} className="flex flex-col gap-1">
                        <div className="flex items-center justify-between text-xs">
                          <Badge variant="outline" className="font-mono">
                            {val}
                          </Badge>
                          <span className="font-mono text-muted-foreground tabular-nums">
                            {rate}% ({count})
                          </span>
                        </div>
                        <Progress value={rate} />
                      </div>
                    )
                  })
                )}
              </CardContent>
            </Card>
          )
        })}
      </div>
    </div>
  )
}
