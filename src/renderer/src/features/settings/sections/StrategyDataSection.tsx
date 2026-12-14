import React, { useMemo, useState } from 'react'
import { RefreshCw, Trash2 } from 'lucide-react'
import type {
  AugmentMeta,
  CacheStatsInfo,
  DatasetMetadata,
  HeroMeta,
  ItemMeta,
  UserPreferences
} from '@shared/types'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle
} from '@/components/ui/card'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { Separator } from '@/components/ui/separator'
import { Switch } from '@/components/ui/switch'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'

function formatBytesToMb(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(2)} MB`
}

interface StrategyDataSectionProps {
  prefs: UserPreferences
  meta: DatasetMetadata
  cacheStats: CacheStatsInfo | null
  syncing: boolean
  onPatchPref: (patch: Partial<UserPreferences>) => Promise<boolean>
  onSwitchDataset: (path: string, band: 'all' | 'high') => void
  onSyncNow: () => void
  onRefreshCacheStats: (
    stats: CacheStatsInfo,
    payload: {
      meta: DatasetMetadata
      heroes: Record<string, HeroMeta>
      augments: Record<string, AugmentMeta>
      items: Record<string, ItemMeta>
    }
  ) => void
  onNotify: (msg: string) => void
}

export const StrategyDataSection: React.FC<StrategyDataSectionProps> = ({
  prefs,
  meta,
  cacheStats,
  syncing,
  onPatchPref,
  onSwitchDataset,
  onSyncNow,
  onRefreshCacheStats,
  onNotify
}) => {
  const [clearingCache, setClearingCache] = useState(false)

  const datasetItems = useMemo(() => {
    const avail = meta.availableDatasets || []
    if (avail.length === 0) {
      const fallbackPath = `patches/${meta.patch}/${meta.mode}`
      return [{ value: fallbackPath, label: `${meta.patch} 版本 · ${meta.modeLabel}` }]
    }
    return avail.map((ds) => ({
      value: ds.path,
      label: `${ds.patch} 版本 · ${ds.modeLabel}（${ds.matchesValid.toLocaleString()} 场）`
    }))
  }, [meta])

  const currentDatasetPath =
    meta.availableDatasets?.find((d) => d.patch === meta.patch && d.mode === meta.mode)?.path ||
    datasetItems[0]?.value ||
    `patches/${meta.patch}/${meta.mode}`

  return (
    <>
      <div>
        <h1 className="text-base font-bold text-foreground">攻略偏好、分段口径与本地缓存</h1>
        <p className="text-xs text-muted-foreground mt-0.5">
          管理统计数据来源、分段口径与本地缓存空间。
        </p>
      </div>

      <Card>
        <CardHeader>
          <div>
            <CardTitle>大乱斗统计数据源与分段口径</CardTitle>
            <CardDescription>
              当前生效：{meta.patch} · {meta.modeLabel}（{meta.matchesValid.toLocaleString()}{' '}
              场有效对局 · 序列 #{meta.seq}）
            </CardDescription>
          </div>
          <CardAction>
            <Button variant="secondary" size="sm" disabled={syncing} onClick={onSyncNow}>
              <RefreshCw
                data-icon="inline-start"
                className={syncing ? 'animate-spin text-accent' : 'text-primary'}
              />
              {syncing ? '正在同步...' : '检查数据热更'}
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="flex items-center gap-3 flex-wrap">
            <div className="flex-1 min-w-56">
              <Select
                disabled={syncing}
                items={datasetItems}
                value={currentDatasetPath}
                onValueChange={(val) => {
                  if (val && !syncing) onSwitchDataset(val as string, meta.activeBand)
                }}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectGroup>
                    {datasetItems.map((ds) => (
                      <SelectItem key={ds.value} value={ds.value}>
                        {ds.label}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>

            {meta.bandsAvailable && (
              <ToggleGroup
                disabled={syncing}
                value={[meta.activeBand]}
                onValueChange={(vals) => {
                  const nextBand = vals[0] as 'all' | 'high' | undefined
                  if (nextBand && nextBand !== meta.activeBand && !syncing) {
                    onSwitchDataset(currentDatasetPath, nextBand)
                  }
                }}
              >
                <ToggleGroupItem value="all">全体玩家样本</ToggleGroupItem>
                <ToggleGroupItem value="high">前 5% 高玩样本</ToggleGroupItem>
              </ToggleGroup>
            )}
          </div>

          <Separator />

          <div className="flex items-center justify-between gap-4">
            <div>
              <div className="text-xs font-semibold text-foreground">
                软件启动且空闲时自动静默检查最新胜率热更包
              </div>
              <p className="text-2xs text-muted-foreground mt-0.5">
                自动补齐新补丁英雄/海克斯图标与描述；若已在游戏对局中则自动跳过不抢网速
              </p>
            </div>
            <Switch
              checked={prefs.autoSyncDataOnBoot}
              onCheckedChange={(checked) => onPatchPref({ autoSyncDataOnBoot: checked })}
            />
          </div>
        </CardContent>
        <CardFooter>
          <span className="text-2xs text-muted-foreground tabular-nums">
            本地缓存占用：共 {cacheStats ? formatBytesToMb(cacheStats.totalBytes) : '...'}{' '}
            {cacheStats
              ? `（图标缓存 ${formatBytesToMb(cacheStats.chromiumCacheBytes)} · 热更快照 ${formatBytesToMb(cacheStats.bundleBytes)}）`
              : ''}
          </span>
          <Button
            variant="outline"
            size="xs"
            disabled={clearingCache || syncing}
            onClick={async () => {
              setClearingCache(true)
              try {
                const res = await window.hexbuddy.clearLocalCache()
                onRefreshCacheStats(res.stats, {
                  meta: res.meta,
                  heroes: res.heroes,
                  augments: res.augments,
                  items: res.items
                })
                onNotify(res.message)
              } catch {
                onNotify('清理本地缓存失败，请稍后重试')
              } finally {
                setClearingCache(false)
              }
            }}
          >
            <Trash2 data-icon="inline-start" />
            一键清理本地缓存
          </Button>
        </CardFooter>
      </Card>
    </>
  )
}
