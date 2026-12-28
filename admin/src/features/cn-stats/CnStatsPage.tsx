import { useMemo, useState } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { DatabaseIcon, LayersIcon, SparklesIcon } from 'lucide-react'
import { toast } from 'sonner'
import { adminApi } from '@/api/client'
import { DataTable } from '@/components/shared/DataTable'
import { MetricCard } from '@/components/shared/MetricCard'
import { PageBanner } from '@/components/shared/PageBanner'
import { SearchInput } from '@/components/shared/SearchInput'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { formatDateTime, resolveHeroQueryToIds } from '@/lib/format'
import { CN_HERO_COLUMNS } from './cnHeroColumns'
import { CnHeroDetailSheet } from './CnHeroDetailSheet'

export function CnStatsPage() {
  const [selectedPatch, setSelectedPatch] = useState<string>('auto')
  const [heroSearch, setHeroSearch] = useState('')
  const [activeHeroId, setActiveHeroId] = useState<string | null>(null)

  const explorerQuery = useQuery({
    queryKey: ['admin', 'cn-stats', selectedPatch],
    queryFn: () => adminApi.getCnStats(selectedPatch === 'auto' ? undefined : selectedPatch),
    placeholderData: keepPreviousData
  })

  const handlePatchChange = (nextPatch: string) => {
    setSelectedPatch(nextPatch)
    toast.info(nextPatch === 'auto' ? '已切换至最新补丁快照' : `已切换至补丁 ${nextPatch}`)
  }

  const filteredHeroes = useMemo(() => {
    const list = explorerQuery.data?.heroes ?? []
    const matchedIds = resolveHeroQueryToIds(heroSearch)
    if (!matchedIds) return list
    return list.filter((row) => matchedIds.has(row.heroId))
  }, [explorerQuery.data?.heroes, heroSearch])

  if (explorerQuery.isLoading) {
    return (
      <div className="flex flex-col gap-5">
        <Skeleton className="h-24 w-full rounded-xl" />
        <Skeleton className="h-28 w-full rounded-xl" />
        <Skeleton className="h-96 w-full rounded-xl" />
      </div>
    )
  }

  if (explorerQuery.isError || !explorerQuery.data) {
    return (
      <Alert variant="destructive">
        <AlertTitle>无法加载国服众包数据</AlertTitle>
        <AlertDescription>
          {explorerQuery.error instanceof Error ? explorerQuery.error.message : '请求失败'}
        </AlertDescription>
      </Alert>
    )
  }

  const data = explorerQuery.data
  const currentPatchMeta = data.patches.find((p) => p.patch === data.targetPatch)
  const thresholdPct = Math.min(
    100,
    Math.round(((currentPatchMeta?.matchesCount ?? 0) / Math.max(1, data.minLatestMatches)) * 100)
  )

  return (
    <div className="flex flex-col gap-6">
      <PageBanner
        eyebrow="CN CROWDSOURCED OVERLAY · V3"
        title="国服众包数据浏览器"
        badge={data.targetPatch ? `补丁 ${data.targetPatch}` : '待聚合'}
        description="按补丁监控国服海克斯大乱斗实测样本、发布门槛与 .v3 分流派建模覆盖情况；点选任意英雄查看海克斯与出装明细。"
      />

      <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
        <MetricCard
          title="当前查看补丁 / 发布门槛"
          value={data.targetPatch ?? '暂无'}
          icon={DatabaseIcon}
          tone="primary"
          badge={
            <Badge variant="outline" className="font-mono text-xs">
              目录 {data.catalogPatch}
            </Badge>
          }
          progress={thresholdPct}
          subtitle={`样本场次 ${currentPatchMeta?.matchesCount ?? 0} / 最低门槛 ${data.minLatestMatches}`}
        />

        <MetricCard
          title="覆盖英雄 / 分流派建模"
          value={
            <span className="inline-flex items-baseline gap-2">
              <span>{data.heroes.length}</span>
              <span className="text-xs font-normal text-muted-foreground">
                / {data.styleBuildHeroes} 位有流派统计 · {data.decisionHeroes ?? 0} 位有顺序统计
              </span>
            </span>
          }
          icon={SparklesIcon}
          tone="cyan"
          subtitle={`最近入库 ${formatDateTime(currentPatchMeta?.lastIngestedAt)}`}
        />

        <Card className="hex-panel gap-2 py-4">
          <CardHeader className="flex flex-row items-center justify-between gap-2 px-4 pb-0">
            <CardTitle className="text-xs font-medium text-muted-foreground">
              已记录补丁版本（点击切换）
            </CardTitle>
            <LayersIcon className="size-4 text-muted-foreground" />
          </CardHeader>
          <CardContent className="flex flex-wrap gap-1.5 px-4 pt-1">
            {data.patches.length === 0 ? (
              <span className="text-xs text-muted-foreground">暂无入库对局</span>
            ) : (
              data.patches.map((p) => (
                <Badge
                  key={p.patch}
                  variant={p.patch === data.targetPatch ? 'default' : 'outline'}
                  className="cursor-pointer font-mono tabular-nums"
                  onClick={() => handlePatchChange(p.patch)}
                >
                  {p.patch} ({p.matchesCount})
                </Badge>
              ))
            )}
          </CardContent>
        </Card>
      </div>

      <Card className="hex-panel">
        <CardHeader className="flex flex-col gap-4">
          <div>
            <CardTitle className="text-base">英雄实测统计列表</CardTitle>
            <CardDescription>
              支持按英雄中文名、称号或数字 ID 检索；点击任意行打开侧栏查看海克斯与流派装备明细
            </CardDescription>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Select value={selectedPatch} onValueChange={(val) => handlePatchChange(val ?? 'auto')}>
              <SelectTrigger className="w-44" size="sm">
                <SelectValue placeholder="选择补丁版本" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="auto">最新补丁 ({data.targetPatch ?? '-'})</SelectItem>
                  {data.patches.map((p) => (
                    <SelectItem key={p.patch} value={p.patch}>
                      {p.patch} ({p.matchesCount} 场)
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>

            <SearchInput
              value={heroSearch}
              onChange={setHeroSearch}
              placeholder="输入英雄中文名、称号或 ID（如 金克丝 / 222 / 艾希）"
              className="flex-1"
            />
          </div>
        </CardHeader>

        <CardContent>
          <DataTable
            data={filteredHeroes}
            columns={CN_HERO_COLUMNS}
            initialSorting={[{ id: 'games', desc: true }]}
            pageSize={20}
            isFetching={explorerQuery.isFetching && !explorerQuery.isLoading}
            maxHeightClass="max-h-[54vh]"
            emptyTitle="当前补丁无匹配英雄样本"
            emptyDescription="请确认已完成至少一次聚合快照生成，或调整搜索关键字"
            selectedRowPredicate={(row) => row.heroId === activeHeroId}
            onRowClick={(row) => setActiveHeroId(row.heroId)}
          />
        </CardContent>
      </Card>

      <CnHeroDetailSheet
        heroId={activeHeroId}
        patch={data.targetPatch ?? undefined}
        onClose={() => setActiveHeroId(null)}
      />
    </div>
  )
}
