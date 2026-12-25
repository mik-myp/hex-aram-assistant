import { useMemo, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import {
  CheckCircle2Icon,
  CopyIcon,
  DownloadIcon,
  ExternalLinkIcon,
  EyeOffIcon,
  RotateCcwIcon
} from 'lucide-react'
import { toast } from 'sonner'
import { adminApi } from '@/api/client'
import type { DiagnosticGroupStatus, DiagnosticSampleRow } from '@/api/types'
import { SearchInput } from '@/components/shared/SearchInput'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle
} from '@/components/ui/sheet'
import { Spinner } from '@/components/ui/spinner'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { CATEGORY_LABELS, formatDateTime } from '@/lib/format'
import { cn } from '@/lib/utils'

const LOG_TAGS = ['ALL', 'ERROR', 'OCR', 'HUD', 'LCU', 'EXP', 'PERF'] as const
type LogTagFilter = (typeof LOG_TAGS)[number]

function matchesLogTag(line: string, tag: LogTagFilter): boolean {
  if (tag === 'ALL') return true
  if (tag === 'ERROR') {
    return /(?:error|exception|crash|reject|fatal|fail|timeout|unclean)/i.test(line)
  }
  if (tag === 'HUD') return /\[HUD/i.test(line)
  if (tag === 'EXP') return /\[EXP/i.test(line)
  return line.includes(`[${tag}]`)
}

function downloadJson(filename: string, payload: unknown): void {
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.click()
  URL.revokeObjectURL(url)
}

interface DiagnosticDetailSheetProps {
  groupKey: string
  onClose: () => void
  onUpdateStatus: (groupKey: string, status: DiagnosticGroupStatus) => void
  isUpdatingStatus: boolean
}

export function DiagnosticDetailSheet({
  groupKey,
  onClose,
  onUpdateStatus,
  isUpdatingStatus
}: DiagnosticDetailSheetProps) {
  const [selectedSampleIdx, setSelectedSampleIdx] = useState(0)
  const [logKeyword, setLogKeyword] = useState('')
  const [logTag, setLogTag] = useState<LogTagFilter>('ALL')
  const [copiedId, setCopiedId] = useState<string | null>(null)

  const detailQuery = useQuery({
    queryKey: ['admin', 'diagnostics', 'detail', groupKey],
    queryFn: () => adminApi.getDiagnosticDetail(groupKey),
    enabled: Boolean(groupKey)
  })

  const samples = detailQuery.data?.samples ?? []
  const clampedIdx = Math.min(selectedSampleIdx, Math.max(0, samples.length - 1))
  const activeSample: DiagnosticSampleRow | null = samples[clampedIdx] ?? null

  const filteredLogs = useMemo(() => {
    if (!activeSample) return []
    const kw = logKeyword.trim().toLowerCase()
    return activeSample.logs
      .map((line, index) => ({ line, lineNo: index + 1 }))
      .filter(({ line }) => {
        if (!matchesLogTag(line, logTag)) return false
        if (kw && !line.toLowerCase().includes(kw)) return false
        return true
      })
  }, [activeSample, logKeyword, logTag])

  const handleCopySample = async () => {
    if (!activeSample || !detailQuery.data) return
    try {
      await navigator.clipboard.writeText(
        JSON.stringify({ group: detailQuery.data.group, sample: activeSample }, null, 2)
      )
      setCopiedId(activeSample.reportId)
      toast.success('已复制完整诊断 JSON 到剪贴板')
      setTimeout(() => setCopiedId(null), 1800)
    } catch {
      toast.error('剪贴板写入失败，请尝试导出 JSON 文件')
    }
  }

  return (
    <Sheet
      open={Boolean(groupKey)}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <SheetContent
        side="right"
        className="flex h-full w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-4xl"
      >
        <SheetHeader className="hex-dossier-banner shrink-0 rounded-none border-x-0 border-t-0 px-6 py-4">
          <SheetTitle className="flex flex-wrap items-center gap-2 pr-8 text-base">
            {detailQuery.data ? (
              <>
                <Badge variant="outline" className="font-mono">
                  v{detailQuery.data.group.version}
                </Badge>
                <Badge
                  variant={
                    detailQuery.data.group.category === 'unclean-exit' ? 'secondary' : 'destructive'
                  }
                >
                  {CATEGORY_LABELS[detailQuery.data.group.category] ??
                    detailQuery.data.group.category}
                </Badge>
                <span className="truncate font-mono text-sm">
                  {detailQuery.data.group.sampleTitle}
                </span>
              </>
            ) : (
              '诊断详情'
            )}
          </SheetTitle>
          <SheetDescription className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <span className="font-mono text-xs tabular-nums">
              {detailQuery.data
                ? `影响 ${detailQuery.data.group.uniqueClients} 台设备 · 共 ${detailQuery.data.group.totalCount} 次 · 最近 ${formatDateTime(detailQuery.data.group.lastSeenAt)}`
                : '正在拉取归档样本与完整日志...'}
            </span>
            {detailQuery.data ? (
              <div className="flex flex-wrap items-center gap-1.5">
                {detailQuery.data.group.issueUrl ? (
                  <a
                    href={detailQuery.data.group.issueUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex h-7 items-center gap-1 rounded-md border border-border px-2.5 text-xs text-primary hover:bg-accent"
                  >
                    打开 Issue
                    <ExternalLinkIcon className="size-3" />
                  </a>
                ) : null}
                {detailQuery.data.group.status !== 'resolved' ? (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={isUpdatingStatus}
                    onClick={() => onUpdateStatus(detailQuery.data.group.groupKey, 'resolved')}
                  >
                    {isUpdatingStatus ? (
                      <Spinner data-icon="inline-start" />
                    ) : (
                      <CheckCircle2Icon data-icon="inline-start" />
                    )}
                    标记已解决
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={isUpdatingStatus}
                    onClick={() => onUpdateStatus(detailQuery.data.group.groupKey, 'open')}
                  >
                    {isUpdatingStatus ? (
                      <Spinner data-icon="inline-start" />
                    ) : (
                      <RotateCcwIcon data-icon="inline-start" />
                    )}
                    重新打开
                  </Button>
                )}
                {detailQuery.data.group.status !== 'ignored' ? (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={isUpdatingStatus}
                    onClick={() => onUpdateStatus(detailQuery.data.group.groupKey, 'ignored')}
                  >
                    <EyeOffIcon data-icon="inline-start" />
                    忽略
                  </Button>
                ) : null}
              </div>
            ) : null}
          </SheetDescription>
        </SheetHeader>

        {detailQuery.isLoading ? (
          <div className="flex flex-1 items-center justify-center p-8">
            <Spinner />
          </div>
        ) : detailQuery.isError || !detailQuery.data ? (
          <div className="p-6">
            <Alert variant="destructive">
              <AlertTitle>无法加载诊断详情</AlertTitle>
              <AlertDescription>该分组可能已超过 30 天保留期或不存在</AlertDescription>
            </Alert>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col gap-4 overflow-hidden p-6">
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground">
                  归档样本（最新 {samples.length} 条）
                </span>
                <Select
                  value={String(clampedIdx)}
                  onValueChange={(val) => setSelectedSampleIdx(Number(val ?? 0))}
                >
                  <SelectTrigger className="w-64" size="sm">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {samples.map((s, idx) => (
                        <SelectItem key={s.reportId} value={String(idx)}>
                          #{idx + 1} · {formatDateTime(s.createdAt)} · {s.logs.length} 行日志
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>

              {activeSample ? (
                <div className="flex items-center gap-2">
                  <Button size="sm" variant="outline" onClick={() => void handleCopySample()}>
                    <CopyIcon data-icon="inline-start" />
                    {copiedId === activeSample.reportId ? '已复制 JSON' : '复制 JSON'}
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      downloadJson(
                        `hexbuddy-diag-${activeSample.version}-${activeSample.reportId.slice(0, 8)}.json`,
                        { group: detailQuery.data.group, sample: activeSample }
                      )
                      toast.success('已导出诊断 JSON 报告')
                    }}
                  >
                    <DownloadIcon data-icon="inline-start" />
                    导出 JSON
                  </Button>
                </div>
              ) : null}
            </div>

            {activeSample?.description ? (
              <Alert className="shrink-0">
                <AlertTitle>用户补充说明</AlertTitle>
                <AlertDescription>{activeSample.description}</AlertDescription>
              </Alert>
            ) : null}

            <Tabs defaultValue="logs" className="flex min-h-0 flex-1 flex-col overflow-hidden">
              <TabsList className="shrink-0">
                <TabsTrigger value="logs">
                  脱敏日志 ({filteredLogs.length}/{activeSample?.logs.length ?? 0})
                </TabsTrigger>
                <TabsTrigger value="summary">运行态 & 性能摘要</TabsTrigger>
              </TabsList>

              <TabsContent
                value="logs"
                className="mt-3 flex min-h-0 flex-1 flex-col gap-3 overflow-hidden"
              >
                <div className="flex shrink-0 flex-wrap items-center gap-2.5">
                  <ToggleGroup
                    value={[logTag]}
                    onValueChange={(next) => {
                      if (next[0]) setLogTag(next[0] as LogTagFilter)
                    }}
                    size="sm"
                    variant="outline"
                    spacing={1}
                  >
                    {LOG_TAGS.map((tag) => (
                      <ToggleGroupItem key={tag} value={tag}>
                        {tag}
                      </ToggleGroupItem>
                    ))}
                  </ToggleGroup>
                  <SearchInput
                    value={logKeyword}
                    onChange={setLogKeyword}
                    placeholder="过滤日志关键字（如 Tesseract / unhandled / LCU）"
                    className="flex-1"
                  />
                </div>

                <div className="hex-scroll min-h-0 flex-1 overflow-y-auto overscroll-contain rounded-lg border border-border bg-muted/45 p-3 font-mono text-xs leading-relaxed">
                  {filteredLogs.length === 0 ? (
                    <span className="text-muted-foreground">当前过滤条件下无匹配日志行</span>
                  ) : (
                    <div className="flex flex-col gap-0.5">
                      {filteredLogs.map(({ line, lineNo }) => {
                        const isError = /(?:error|exception|crash|reject|fatal|unclean)/i.test(line)
                        return (
                          <div
                            key={lineNo}
                            className={cn(
                              'rounded px-1.5 py-0.5 break-all',
                              isError
                                ? 'bg-destructive/15 text-destructive-foreground'
                                : 'text-foreground/90 hover:bg-accent/35'
                            )}
                          >
                            <span className="mr-2.5 select-none text-muted-foreground tabular-nums">
                              {String(lineNo).padStart(3, '0')}
                            </span>
                            {line}
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              </TabsContent>

              <TabsContent value="summary" className="mt-3 min-h-0 flex-1 overflow-hidden">
                <div className="hex-scroll h-full overflow-y-auto overscroll-contain rounded-lg border border-border p-4">
                  <div className="flex flex-col gap-4">
                    {Object.entries(activeSample?.summary ?? {}).map(([section, entries]) => {
                      const pairs = Object.entries(entries ?? {})
                      if (pairs.length === 0) return null
                      return (
                        <div key={section} className="flex flex-col gap-2">
                          <h4 className="text-xs font-semibold tracking-wider text-primary uppercase">
                            {section}
                          </h4>
                          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                            {pairs.map(([k, v]) => (
                              <div
                                key={k}
                                className="hex-panel-subtle flex items-start justify-between gap-2 rounded-md px-2.5 py-1.5 text-xs"
                              >
                                <span className="text-muted-foreground">{k}</span>
                                <span className="text-right font-mono break-all">{String(v)}</span>
                              </div>
                            ))}
                          </div>
                          <Separator />
                        </div>
                      )
                    })}
                  </div>
                </div>
              </TabsContent>
            </Tabs>
          </div>
        )}
      </SheetContent>
    </Sheet>
  )
}
