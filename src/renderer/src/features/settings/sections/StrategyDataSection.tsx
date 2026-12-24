import type { ItemRecipe } from '@shared/seedExtensions'
import React, { useState } from 'react'
import { formatDataTimestamp } from '@shared/dataPresentation'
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
import { Separator } from '@/components/ui/separator'
import { Switch } from '@/components/ui/switch'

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
  onSyncNow: () => void
  onRefreshCacheStats: (
    stats: CacheStatsInfo,
    payload: {
      meta: DatasetMetadata
      heroes: Record<string, HeroMeta>
      augments: Record<string, AugmentMeta>
      items: Record<string, ItemMeta>
      itemRecipes?: Record<string, ItemRecipe>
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
  onSyncNow,
  onRefreshCacheStats,
  onNotify
}) => {
  const [clearingCache, setClearingCache] = useState(false)

  return (
    <>
      <div>
        <h1 className="text-base font-bold text-foreground">攻略数据与本地缓存</h1>
        <p className="text-xs text-muted-foreground mt-0.5">
          查看最新版本全量统计、管理热更与本地缓存空间。
        </p>
      </div>

      <Card data-tour-card="data-sync">
        <CardHeader>
          <div>
            <CardTitle>当前生效的全量统计数据</CardTitle>
            <CardDescription>
              当前基础数据：{meta.patch} · {meta.modeLabel} · 序列 #{meta.seq}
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
          <dl className="grid grid-cols-2 gap-3 text-xs">
            <div>
              <dt className="text-muted-foreground">版本</dt>
              <dd className="mt-1 font-semibold">
                {meta.patch} · {meta.modeLabel}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">上游有效对局（当前数据集）</dt>
              <dd className="mt-1 tabular-nums">{meta.matchesValid.toLocaleString()} 场</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">统计序列</dt>
              <dd className="mt-1 tabular-nums">#{meta.seq}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">来源</dt>
              <dd className="mt-1">
                {meta.fromSource === 'bundled'
                  ? '内置种子'
                  : meta.fromSource === 'cache'
                    ? '本地缓存'
                    : meta.fromSource === 'mirror'
                      ? '镜像热更'
                      : 'GitHub 热更'}
              </dd>
            </div>
            <div>
              <dt className="text-muted-foreground">数据快照时间</dt>
              <dd className="mt-1 tabular-nums">{formatDataTimestamp(meta.snapshotAt)}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">本机同步时间</dt>
              <dd className="mt-1 tabular-nums">{formatDataTimestamp(meta.syncedAt)}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">样本分段</dt>
              <dd className="mt-1">{meta.activeBand === 'high' ? '高分段' : '全分段'}</dd>
            </div>
          </dl>
          <p className="text-2xs text-muted-foreground leading-relaxed">
            以上为上游基础数据快照，不是国服众包实时计数，也不与国服样本直接相加。国服增强的版本、生成时间与达标条目见下方。
          </p>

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
                  items: res.items,
                  itemRecipes: res.itemRecipes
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
