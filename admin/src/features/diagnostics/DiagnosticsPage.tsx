import { useCallback, useMemo, useState } from 'react'
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AlertTriangleIcon, ArchiveIcon, CheckCircle2Icon, EyeOffIcon } from 'lucide-react'
import { useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { adminApi, AdminApiError } from '@/api/client'
import type { DiagnosticGroupStatus } from '@/api/types'
import { STATUS_LABELS } from '@/lib/format'
import { DataTable } from '@/components/shared/DataTable'
import { MetricCard } from '@/components/shared/MetricCard'
import { PageBanner } from '@/components/shared/PageBanner'
import { SearchInput } from '@/components/shared/SearchInput'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { buildDiagnosticColumns } from './diagnosticColumns'
import { DiagnosticDetailSheet } from './DiagnosticDetailSheet'

export function DiagnosticsPage() {
  const queryClient = useQueryClient()
  const [searchParams, setSearchParams] = useSearchParams()
  const selectedGroupKey = searchParams.get('group') ?? ''

  const [statusFilter, setStatusFilter] = useState<string>('open')
  const [categoryFilter, setCategoryFilter] = useState<string>('all')
  const [versionFilter, setVersionFilter] = useState<string>('all')
  const [searchInput, setSearchInput] = useState('')

  const listQuery = useQuery({
    queryKey: ['admin', 'diagnostics', statusFilter, categoryFilter, versionFilter, searchInput],
    queryFn: () =>
      adminApi.getDiagnostics({
        status: statusFilter,
        category: categoryFilter,
        version: versionFilter,
        search: searchInput,
        limit: 120
      }),
    placeholderData: keepPreviousData
  })

  const statusMutation = useMutation({
    mutationFn: ({ groupKey, status }: { groupKey: string; status: DiagnosticGroupStatus }) =>
      adminApi.updateDiagnosticStatus(groupKey, status),
    onSuccess: (_res, variables) => {
      const statusLabel = STATUS_LABELS[variables.status] ?? variables.status
      toast.success(`已将异常分组标记为「${statusLabel}」`)
      void queryClient.invalidateQueries({ queryKey: ['admin', 'diagnostics'] })
      void queryClient.invalidateQueries({ queryKey: ['admin', 'overview'] })
    },
    onError: (error) => {
      toast.error(error instanceof AdminApiError ? error.message : '更新状态失败，请重试')
    }
  })

  const openGroup = useCallback(
    (groupKey: string) => {
      const next = new URLSearchParams(searchParams)
      next.set('group', groupKey)
      setSearchParams(next, { replace: true })
    },
    [searchParams, setSearchParams]
  )

  const closeDrawer = useCallback(() => {
    const next = new URLSearchParams(searchParams)
    next.delete('group')
    setSearchParams(next, { replace: true })
  }, [searchParams, setSearchParams])

  const handleUpdateStatus = useCallback(
    (groupKey: string, status: DiagnosticGroupStatus) => {
      statusMutation.mutate({ groupKey, status })
    },
    [statusMutation]
  )

  const columns = useMemo(
    () =>
      buildDiagnosticColumns({
        onOpenDetail: openGroup,
        onUpdateStatus: handleUpdateStatus
      }),
    [openGroup, handleUpdateStatus]
  )

  return (
    <div className="flex flex-col gap-6">
      <PageBanner
        eyebrow="DIAGNOSTIC ARCHIVE"
        title="诊断与完整日志中心"
        badge="仅服务端归档 · 保留 30 天 · 240 行/样本"
        description="所有客户端自动故障报告与手动反馈均全量脱敏归档在服务端 SQLite 中，不创建外部 Issue；支持关键字检索、状态标记与 JSON 导出。"
      />

      <div className="grid grid-cols-2 gap-5 md:grid-cols-4">
        <MetricCard
          title="待处理 (Open)"
          value={listQuery.data?.counts.open ?? '-'}
          icon={AlertTriangleIcon}
          tone="destructive"
        />
        <MetricCard
          title="已解决 (Resolved)"
          value={listQuery.data?.counts.resolved ?? '-'}
          icon={CheckCircle2Icon}
          tone="cyan"
        />
        <MetricCard
          title="已忽略 (Ignored)"
          value={listQuery.data?.counts.ignored ?? '-'}
          icon={EyeOffIcon}
        />
        <MetricCard
          title="近 30 天样本总量"
          value={listQuery.data?.counts.totalSamples30d ?? '-'}
          icon={ArchiveIcon}
          tone="primary"
        />
      </div>

      <Card className="hex-panel">
        <CardHeader className="flex flex-col gap-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <CardTitle className="text-base">诊断异常分组列表</CardTitle>
              <CardDescription>
                支持按状态、类别、版本号与指纹/堆栈关键字组合筛选；点击任意行展开侧栏查看完整脱敏日志并维护处理状态
              </CardDescription>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <ToggleGroup
              value={[statusFilter]}
              onValueChange={(next) => {
                if (next[0]) setStatusFilter(next[0])
              }}
              size="sm"
              variant="outline"
              spacing={1}
            >
              <ToggleGroupItem value="open">待处理</ToggleGroupItem>
              <ToggleGroupItem value="resolved">已解决</ToggleGroupItem>
              <ToggleGroupItem value="ignored">已忽略</ToggleGroupItem>
              <ToggleGroupItem value="all">全部</ToggleGroupItem>
            </ToggleGroup>

            <Select value={categoryFilter} onValueChange={(val) => setCategoryFilter(val ?? 'all')}>
              <SelectTrigger className="w-44" size="sm">
                <SelectValue placeholder="按类别筛选" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="all">全部类别</SelectItem>
                  <SelectItem value="unclean-exit">异常退出</SelectItem>
                  <SelectItem value="renderer-crash">渲染进程崩溃</SelectItem>
                  <SelectItem value="uncaught-exception">主进程未捕获异常</SelectItem>
                  <SelectItem value="unhandled-rejection">未处理 Promise 异常</SelectItem>
                  <SelectItem value="user-report">用户主动反馈</SelectItem>
                </SelectGroup>
              </SelectContent>
            </Select>

            <Select value={versionFilter} onValueChange={(val) => setVersionFilter(val ?? 'all')}>
              <SelectTrigger className="w-36" size="sm">
                <SelectValue placeholder="按版本筛选" />
              </SelectTrigger>
              <SelectContent>
                <SelectGroup>
                  <SelectItem value="all">全部版本</SelectItem>
                  {(listQuery.data?.availableVersions ?? []).map((ver) => (
                    <SelectItem key={ver} value={ver}>
                      v{ver}
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>

            <SearchInput
              value={searchInput}
              onChange={setSearchInput}
              placeholder="搜索摘要、指纹、版本号..."
              className="flex-1"
            />
          </div>
        </CardHeader>

        <CardContent>
          {listQuery.isError ? (
            <Alert variant="destructive">
              <AlertTitle>加载诊断列表失败</AlertTitle>
              <AlertDescription>
                {listQuery.error instanceof Error ? listQuery.error.message : '请求异常'}
              </AlertDescription>
            </Alert>
          ) : (
            <DataTable
              data={listQuery.data?.groups ?? []}
              columns={columns}
              initialSorting={[{ id: 'lastSeenAt', desc: true }]}
              isLoading={listQuery.isLoading}
              isFetching={listQuery.isFetching && !listQuery.isLoading}
              maxHeightClass="max-h-[54vh]"
              emptyTitle="当前筛选条件下无诊断分组"
              emptyDescription="可以切换状态或清空搜索关键字重试"
              selectedRowPredicate={(row) => row.groupKey === selectedGroupKey}
              onRowClick={(row) => openGroup(row.groupKey)}
            />
          )}
        </CardContent>
      </Card>

      <DiagnosticDetailSheet
        key={selectedGroupKey || 'closed'}
        groupKey={selectedGroupKey}
        onClose={closeDrawer}
        onUpdateStatus={handleUpdateStatus}
        isUpdatingStatus={statusMutation.isPending}
      />
    </div>
  )
}
