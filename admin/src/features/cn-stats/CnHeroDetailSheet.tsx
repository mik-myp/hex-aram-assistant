import { useQuery } from '@tanstack/react-query'
import { adminApi } from '@/api/client'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle
} from '@/components/ui/sheet'
import { Spinner } from '@/components/ui/spinner'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow
} from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { augmentLabel, heroLabel, itemLabel, styleLabel } from '@/lib/format'

interface CnHeroDetailSheetProps {
  heroId: string | null
  patch?: string
  onClose: () => void
}

export function CnHeroDetailSheet({ heroId, patch, onClose }: CnHeroDetailSheetProps) {
  const heroDetailQuery = useQuery({
    queryKey: ['admin', 'cn-stats', 'hero', patch, heroId],
    queryFn: () => adminApi.getCnHeroDetail(heroId ?? '', patch),
    enabled: Boolean(heroId)
  })

  return (
    <Sheet
      open={Boolean(heroId)}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <SheetContent
        side="right"
        className="flex h-full w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl"
      >
        <SheetHeader className="hex-dossier-banner shrink-0 rounded-none border-x-0 border-t-0 px-6 py-4">
          <SheetTitle className="font-runeterra text-base">
            {heroId ? heroLabel(heroId) : '英雄统计详情'}
          </SheetTitle>
          <SheetDescription className="tabular-nums">
            {heroDetailQuery.data
              ? `补丁 ${heroDetailQuery.data.patch} · 实测 ${heroDetailQuery.data.games} 场 · 胜率 ${heroDetailQuery.data.winRate}%`
              : '正在加载国服众包快照明细...'}
          </SheetDescription>
        </SheetHeader>

        {heroDetailQuery.isLoading ? (
          <div className="flex flex-1 items-center justify-center p-8">
            <Spinner />
          </div>
        ) : heroDetailQuery.isError || !heroDetailQuery.data ? (
          <div className="p-6">
            <Alert variant="destructive">
              <AlertTitle>未能读取该英雄详情</AlertTitle>
              <AlertDescription>该补丁快照可能尚未聚合完成</AlertDescription>
            </Alert>
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden p-5">
            <Tabs defaultValue="augments" className="flex min-h-0 flex-1 flex-col overflow-hidden">
              <TabsList className="shrink-0">
                <TabsTrigger value="augments">
                  海克斯 ({heroDetailQuery.data.augments.length})
                </TabsTrigger>
                <TabsTrigger value="styles">
                  分流派装备 ({heroDetailQuery.data.styleBuilds.length})
                </TabsTrigger>
                <TabsTrigger value="items">
                  全局核心装 ({heroDetailQuery.data.items.length})
                </TabsTrigger>
              </TabsList>

              <TabsContent value="augments" className="mt-3 min-h-0 flex-1 overflow-hidden">
                <div className="hex-scroll h-full overflow-y-auto overscroll-contain rounded-lg border border-border">
                  <Table>
                    <TableHeader className="sticky top-0 z-10 bg-secondary/95 backdrop-blur-sm">
                      <TableRow>
                        <TableHead>海克斯名称</TableHead>
                        <TableHead className="text-right">样本</TableHead>
                        <TableHead className="text-right">胜率</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {heroDetailQuery.data.augments.map((a) => (
                        <TableRow key={a.augmentId}>
                          <TableCell>
                            <div className="flex flex-col">
                              <span className="text-xs font-medium">
                                {augmentLabel(a.augmentId)}
                              </span>
                              <span className="font-mono text-[11px] text-muted-foreground">
                                #{a.augmentId}
                              </span>
                            </div>
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs tabular-nums">
                            {a.games}
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs tabular-nums">
                            {a.winRate}%
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </TabsContent>

              <TabsContent value="styles" className="mt-3 min-h-0 flex-1 overflow-hidden">
                <div className="hex-scroll h-full overflow-y-auto overscroll-contain pr-1">
                  <div className="flex flex-col gap-3">
                    {heroDetailQuery.data.styleBuilds.length === 0 ? (
                      <Empty className="border-none py-8">
                        <EmptyHeader>
                          <EmptyTitle>暂未达到分流派建模门槛</EmptyTitle>
                          <EmptyDescription>
                            单流派样本积累达标后会自动出现在 .v3 快照中
                          </EmptyDescription>
                        </EmptyHeader>
                      </Empty>
                    ) : (
                      heroDetailQuery.data.styleBuilds.map((sb) => (
                        <Card key={sb.style} className="hex-panel">
                          <CardHeader className="pb-2">
                            <CardTitle className="flex items-center justify-between text-sm">
                              <span>{styleLabel(sb.style)}</span>
                              <Badge variant="outline" className="tabular-nums">
                                {sb.games} 场 · {sb.winRate}%
                              </Badge>
                            </CardTitle>
                          </CardHeader>
                          <CardContent className="flex flex-wrap gap-1.5">
                            {sb.items.map((it) => (
                              <Badge key={it.itemId} variant="secondary" className="text-xs">
                                {itemLabel(it.itemId)} ({it.games}场 · {it.winRate}%)
                              </Badge>
                            ))}
                          </CardContent>
                        </Card>
                      ))
                    )}
                  </div>
                </div>
              </TabsContent>

              <TabsContent value="items" className="mt-3 min-h-0 flex-1 overflow-hidden">
                <div className="hex-scroll h-full overflow-y-auto overscroll-contain rounded-lg border border-border">
                  <Table>
                    <TableHeader className="sticky top-0 z-10 bg-secondary/95 backdrop-blur-sm">
                      <TableRow>
                        <TableHead>成装名称</TableHead>
                        <TableHead className="text-right">样本</TableHead>
                        <TableHead className="text-right">胜率</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {heroDetailQuery.data.items.map((it) => (
                        <TableRow key={it.itemId}>
                          <TableCell>
                            <div className="flex flex-col">
                              <span className="text-xs font-medium">{itemLabel(it.itemId)}</span>
                              <span className="font-mono text-[11px] text-muted-foreground">
                                #{it.itemId}
                              </span>
                            </div>
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs tabular-nums">
                            {it.games}
                          </TableCell>
                          <TableCell className="text-right font-mono text-xs tabular-nums">
                            {it.winRate}%
                          </TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              </TabsContent>
            </Tabs>
          </div>
        )}
      </SheetContent>
    </Sheet>
  )
}
