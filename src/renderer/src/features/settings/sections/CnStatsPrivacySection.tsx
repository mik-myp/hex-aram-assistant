import React, { useEffect, useState } from 'react'
import type { UserPreferences } from '@shared/types'
import type { CnStatsStatus } from '@shared/cnStatsTypes'
import { parseCnStatsEndpoint } from '@shared/cnStatsEndpoint'
import { cnStatsPoolText } from '@shared/cnStatsPresentation'
import { formatDataTimestamp } from '@shared/dataPresentation'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Switch } from '@/components/ui/switch'

interface Props {
  prefs: UserPreferences
  onPatchPref: (patch: Partial<UserPreferences>) => Promise<boolean>
  onNotify: (message: string) => void
}
export const CnStatsPrivacySection: React.FC<Props> = ({ prefs, onPatchPref, onNotify }) => {
  const [status, setStatus] = useState<CnStatsStatus | null>(null)
  const [preview, setPreview] = useState(false)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let mounted = true
    const refresh = () =>
      window.hexbuddy
        .getCnStatsStatus()
        .then((s) => {
          if (mounted) setStatus(s)
        })
        .catch(() => {})
    void refresh()
    const timer = setInterval(() => void refresh(), 5000)
    return () => {
      mounted = false
      clearInterval(timer)
    }
  }, [])
  const perform = async (action: () => Promise<unknown>): Promise<void> => {
    if (busy) return
    setBusy(true)
    try {
      if ((await action()) === false) {
        onNotify('国服统计设置保存失败，请重试')
        return
      }
      setStatus(await window.hexbuddy.getCnStatsStatus())
    } catch {
      onNotify('国服统计设置保存失败，请重试')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card id="cn-stats-privacy" data-tour-card="data-cn-stats" tabIndex={-1}>
      <CardHeader>
        <CardTitle>国服众包统计与隐私</CardTitle>
        <CardDescription>
          本机游戏交互始终纯只读；
          {prefs.enableCnStatsContribution === false
            ? '已关闭匿名对局贡献。'
            : '默认开启纯匿名对局统计（不含个人身份），可随时关闭。'}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 text-xs">
        <label className="flex items-center justify-between gap-3">
          <span>
            使用国服海斗众包统计增强（推荐开启）
            <span className="block text-muted-foreground mt-1">
              只读拉取静态 JSON，不上传任何数据；离线自动使用本地种子。
            </span>
          </span>
          <Switch
            aria-label="使用国服海斗众包统计增强"
            disabled={busy}
            checked={prefs.enableCnStatsOverlay !== false}
            onCheckedChange={(value) =>
              void perform(() => onPatchPref({ enableCnStatsOverlay: value }))
            }
          />
        </label>
        <label className="flex items-center justify-between gap-3">
          <span>
            匿名贡献我的海斗对局统计（
            {prefs.enableCnStatsContribution === false
              ? '当前关闭 · 可随时开启'
              : '默认开启 · 可随时关闭'}
            ）
          </span>
          <Switch
            aria-label="匿名贡献我的海斗对局统计"
            disabled={busy}
            checked={prefs.enableCnStatsContribution === true}
            onCheckedChange={(value) =>
              void perform(() => onPatchPref({ enableCnStatsContribution: value }))
            }
          />
        </label>
        <ul className="list-disc pl-5 text-muted-foreground space-y-1">
          <li>仅在海斗结束后读取本机战绩；启用后补扫最近 10 局，局内自动暂停。</li>
          <li>彻底剥离昵称、QQ、Riot ID、PUUID、Account ID 与原始对局 ID。</li>
          <li>
            仅上传 10 人英雄、海克斯、装备、技能与胜负，以及版本、时长、五分钟时间桶和匿名去重哈希。
          </li>
        </ul>
        <p className="text-muted-foreground">
          匿名随机安装标识仅作配额限制；关闭贡献不会重置该标识。不关联账号或硬件。服务器只在内存中暂存请求
          IP 以限流一小时，不写入数据库。
        </p>
        <p>
          已累计贡献 {status?.totalContributedMatches ?? 0} 局 · 当前国服聚合池：
          {cnStatsPoolText(status)}
        </p>
        {status?.remoteSummary && (
          <div className="rounded border border-border p-3 flex flex-col gap-2 text-muted-foreground">
            <p>
              已发布国服快照：Patch {status.remoteSummary.patch} ·{' '}
              {formatDataTimestamp(status.remoteSummary.generatedAt)}
            </p>
            <p>
              {status.remoteSummary.matchesCount.toLocaleString()} 局对局 ·{' '}
              {status.remoteSummary.playerSamples.toLocaleString()} 份玩家样本（每局 10
              份，不代表独立用户数）。
            </p>
            <p>
              已达门槛：分阶段海克斯 {status.remoteSummary.qualifiedAugmentStages} 条（≥30 样本） ·
              双卡组合 {status.remoteSummary.qualifiedAugmentCombos} 组（≥20 样本） · 海克斯出装联动{' '}
              {status.remoteSummary.qualifiedAugmentItems} 条（≥5 样本）。
            </p>
            <p>
              统计约每 30 分钟聚合，摘要最多缓存 5 分钟；不等于健康接口的实时接收数。0
              条表示尚无达标条目，不代表没有收到对局。
            </p>
          </div>
        )}
        {(!parseCnStatsEndpoint(prefs.cnStatsEndpoint) ||
          new URL(prefs.cnStatsEndpoint!).hostname.endsWith('.invalid')) && (
          <p className="text-muted-foreground">
            统计服务尚未配置，当前使用本地数据，贡献开关开启后也不会发出上报。
          </p>
        )}
        <div className="flex gap-2 flex-wrap">
          <Button
            size="sm"
            disabled={busy || prefs.enableCnStatsContribution !== true || status?.canFlush !== true}
            onClick={() =>
              void perform(async () => onNotify((await window.hexbuddy.flushCnStats()).message))
            }
          >
            立即扫描最近战绩
          </Button>
          <Button
            size="sm"
            disabled={busy}
            onClick={() =>
              void perform(async () => {
                await window.hexbuddy.getCnStatsStatus().then(setStatus)
                setPreview((v) => !v)
              })
            }
          >
            预览最近一条脱敏 JSON
          </Button>
        </div>
        {preview && (
          <pre
            aria-label="脱敏上传 JSON"
            className="max-h-80 overflow-auto rounded border border-border bg-background p-3 text-[11px] whitespace-pre-wrap break-all"
          >
            {status?.lastPreviewMatch
              ? JSON.stringify(status.lastPreviewMatch, null, 2)
              : '暂无已脱敏的对局记录。'}
          </pre>
        )}
      </CardContent>
    </Card>
  )
}
