import React, { useEffect, useState } from 'react'
import type { UserPreferences } from '@shared/types'
import type { CnStatsStatus } from '@shared/cnStatsTypes'
import { parseCnStatsEndpoint } from '@shared/cnStatsEndpoint'
import { cnStatsPoolText } from '@shared/cnStatsPresentation'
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
    const refresh = () => window.hexbuddy.getCnStatsStatus().then(s => { if (mounted) setStatus(s) }).catch(() => {})
    void refresh()
    const timer = setInterval(() => void refresh(), 5000)
    return () => { mounted = false; clearInterval(timer) }
  }, [])
  const perform = async (action: () => Promise<unknown>): Promise<void> => {
    if (busy) return
    setBusy(true)
    try {
      if (await action() === false) {
        onNotify('国服统计设置保存失败，请重试')
        return
      }
      setStatus(await window.hexbuddy.getCnStatsStatus())
    }
    catch { onNotify('国服统计设置保存失败，请重试') }
    finally { setBusy(false) }
  }
  return <Card id="cn-stats-privacy" tabIndex={-1}>
    <CardHeader>
      <CardTitle>国服众包统计与隐私</CardTitle>
      <CardDescription>本机游戏交互始终纯只读；{prefs.enableCnStatsContribution === false
        ? '已关闭匿名对局贡献。' : '默认开启纯匿名对局统计（不含个人身份），可随时一键关闭并清理。'}</CardDescription>
    </CardHeader>
    <CardContent className="flex flex-col gap-4 text-xs">
      <Button size="sm" variant="outline" disabled={busy} onClick={() => void perform(async () => {
        if (!await onPatchPref({ enableCnStatsContribution: false })) return false
        setStatus(await window.hexbuddy.clearCnStatsContribution())
      })}>关闭贡献并清理本地记录</Button>
      <label className="flex items-center justify-between gap-3">
        <span>使用国服海斗众包统计增强（推荐开启）<span className="block text-muted-foreground mt-1">只读拉取静态 JSON，不上传任何数据；离线自动使用本地种子。</span></span>
        <Switch aria-label="使用国服海斗众包统计增强" disabled={busy} checked={prefs.enableCnStatsOverlay !== false}
          onCheckedChange={value => void perform(() => onPatchPref({ enableCnStatsOverlay: value }))} />
      </label>
      <label className="flex items-center justify-between gap-3">
        <span>匿名贡献我的海斗对局统计（{prefs.enableCnStatsContribution === false ? '当前关闭 · 可随时开启' : '默认开启 · 可随时关闭'}）</span>
        <Switch aria-label="匿名贡献我的海斗对局统计" disabled={busy} checked={prefs.enableCnStatsContribution === true}
          onCheckedChange={value => void perform(() => onPatchPref({ enableCnStatsContribution: value }))} />
      </label>
      <ul className="list-disc pl-5 text-muted-foreground space-y-1">
        <li>仅在海斗结束后读取本机战绩；启用后补扫最近 10 局，局内自动暂停。</li>
        <li>彻底剥离昵称、QQ、Riot ID、PUUID、Account ID 与原始对局 ID。</li>
        <li>仅上传 10 人英雄、海克斯、装备、技能与胜负，以及版本、时长、五分钟时间桶和匿名去重哈希。</li>
      </ul>
      <p className="text-muted-foreground">匿名随机安装标识仅作配额限制，可关闭并清理重置；不关联账号或硬件。服务器处理请求所需 IP 仅在内存中限流一小时，不写入数据库。</p>
      <p>已累计贡献 {status?.totalContributedMatches ?? 0} 局 · 当前国服聚合池：{cnStatsPoolText(status)}</p>
      {status?.remoteSummary && <p className="text-muted-foreground">
        {status.remoteSummary.playerSamples} 份玩家样本 · {status.remoteSummary.qualifiedAugmentStages} 条分阶段海克斯统计。仅展示达到样本门槛的聚合指标。
      </p>}
      {(!parseCnStatsEndpoint(prefs.cnStatsEndpoint) || new URL(prefs.cnStatsEndpoint!).hostname.endsWith('.invalid')) &&
        <p className="text-muted-foreground">统计服务尚未配置，当前使用本地数据，贡献开关开启后也不会发出上报。</p>}
      <div className="flex gap-2 flex-wrap">
        <Button size="sm" disabled={busy || prefs.enableCnStatsContribution !== true || status?.canFlush !== true}
          onClick={() => void perform(async () => onNotify((await window.hexbuddy.flushCnStats()).message))}>
          立即扫描最近战绩
        </Button>
        <Button size="sm" disabled={busy} onClick={() => void perform(async () => {
          await window.hexbuddy.getCnStatsStatus().then(setStatus)
          setPreview(v => !v)
        })}>预览最近一条脱敏 JSON</Button>
      </div>
      {preview && <pre aria-label="脱敏上传 JSON" className="max-h-80 overflow-auto rounded border border-border bg-background p-3 text-[11px] whitespace-pre-wrap break-all">
        {status?.lastPreviewMatch ? JSON.stringify(status.lastPreviewMatch, null, 2) : '暂无已脱敏的对局记录。'}
      </pre>}
    </CardContent>
  </Card>
}
