import React from 'react'
import type { UserPreferences } from '@shared/types'
import { ExternalLink, RefreshCw, Send, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Switch } from '@/components/ui/switch'
import { useDiagnosticReports } from '../hooks/useDiagnosticReports'

interface DiagnosticReportsSectionProps {
  prefs: UserPreferences
  onPatchPref: (patch: Partial<UserPreferences>) => Promise<boolean>
  onNotify: (message: string) => void
}

export const DiagnosticReportsSection: React.FC<DiagnosticReportsSectionProps> = ({
  prefs, onPatchPref, onNotify
}) => {
  const reports = useDiagnosticReports({ onPatchPref, onNotify })

  return (
    <Card id="diagnostic-reports">
      <CardHeader>
        <CardTitle>公开故障报告与问题反馈</CardTitle>
        <CardDescription>自动上报默认关闭；手动反馈需先预览，并为每份报告单独同意公开。</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 text-xs">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <label htmlFor="automatic-diagnostics" className="font-semibold text-foreground">自动公开报告严重故障</label>
            <div id="automatic-diagnostics-disclosure" className="mt-2 space-y-1.5 text-muted-foreground leading-relaxed">
              <p>开启即同意将严重故障的脱敏诊断发送到项目服务器，并自动创建公开 GitHub Issue，无需 GitHub 账号。任何人都可查看和复制报告内容，脱敏不能保证消除所有隐私风险。</p>
              <p>闪退后将在下次启动补报；日志或描述可能截断。不包含截图、原始 OCR 或游戏凭据。</p>
              <p>关闭会删除待发自动报告，但已公开的内容不可撤回；不会删除你单独授权的手动待发报告。</p>
            </div>
          </div>
          <Switch id="automatic-diagnostics" aria-label="自动公开报告严重故障"
            aria-describedby="automatic-diagnostics-disclosure" checked={prefs.enableAutomaticDiagnostics === true}
            disabled={reports.operation !== null} onCheckedChange={enabled => void reports.patchAutomatic(enabled)} />
        </div>

        <p role="status" className={reports.inMatch ? 'text-amber-300' : 'text-muted-foreground'}>
          {reports.inMatch
            ? '检测到正在选人或对局，发送暂缓；已授权报告留在待发队列，离开对局后可重试。'
            : '选人或对局期间暂缓发送，待结束后重试，不打扰游戏。'}
        </p>

        <div className="flex flex-wrap items-center gap-2">
          <span aria-live="polite" className="mr-auto text-muted-foreground">
            {reports.status
              ? <span>待发报告：{reports.status.pendingCount} 份（自动报告 {reports.status.automaticPendingCount} 份）</span>
              : '正在读取待发报告状态…'}
            {reports.status?.isSending && ' · 正在发送'}
          </span>
          <Button size="xs" variant="outline" disabled={reports.busy || reports.inMatch}
            onClick={() => void reports.retry()}>
            <RefreshCw data-icon="inline-start" />重试待发报告
          </Button>
          <Button size="xs" variant="outline" disabled={reports.operation !== null || !reports.status?.pendingCount}
            onClick={() => void reports.clear()}>
            <Trash2 data-icon="inline-start" />清空待发队列
          </Button>
        </div>
        <p className="text-muted-foreground">清空仅删除本地待发报告（含手动报告），不关闭自动开关，也不能撤回已公开的内容。</p>
        <p className="text-muted-foreground">本地最多保留 10 份待发报告，有效期 7 天；超额优先删除较早的自动报告，过期自动清除。</p>
        {reports.status?.logsTruncated && <p className="text-amber-300">最近报告日志已截断，摘要与较新的相关日志优先保留。</p>}
        {reports.status?.lastError && <p role="status" className="text-amber-300">最近发送提示：{reports.status.lastError}</p>}
        {reports.status?.lastSubmittedAt !== undefined && <p className="text-muted-foreground">
          最近提交时间：{new Date(reports.status.lastSubmittedAt).toLocaleString()}
        </p>}
        {reports.lastIssueUrl && <Button size="xs" variant="outline" className="w-fit" disabled={reports.busy}
          onClick={() => void reports.openReceipt(reports.lastIssueUrl!)}>
          <ExternalLink data-icon="inline-start" />查看最近 GitHub Issue 回执
        </Button>}

        <div className="rounded-md border border-border p-3 flex flex-col gap-3">
          <div>
            <label htmlFor="diagnostic-report-description" className="font-semibold text-foreground">补充问题描述（选填）</label>
            <p id="diagnostic-description-privacy" className="mt-1 text-muted-foreground leading-relaxed">
              本次描述与脱敏诊断经项目服务器公开到 GitHub。不要填写个人信息、账号或游戏凭据；预览不发送，提交后公开不可撤回。
            </p>
          </div>
          <textarea id="diagnostic-report-description" aria-label="问题描述" aria-describedby="diagnostic-description-privacy"
            maxLength={2000} rows={4} value={reports.description}
            onChange={event => reports.changeDescription(event.currentTarget.value)}
            placeholder="例如：切换分辨率后，HUD 无法恢复。" disabled={reports.busy}
            className="w-full resize-y rounded border border-border bg-background px-3 py-2 text-xs leading-relaxed text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50" />
          <div className="flex items-center justify-between gap-3">
            <span className="text-muted-foreground">{reports.description.length}/2000 · 修改描述需重新预览和同意</span>
            <Button size="sm" variant="secondary" disabled={reports.busy} onClick={() => void reports.previewReport()}>
              {reports.operation === 'preview' ? '正在生成预览…' : '预览脱敏报告'}
            </Button>
          </div>

          {reports.preview && <div className="flex flex-col gap-2">
            <p className="text-muted-foreground break-all">冻结快照编号：{reports.preview.snapshot.reportId}</p>
            <pre aria-label="脱敏报告预览" className="max-h-80 overflow-auto whitespace-pre-wrap break-all rounded border border-border bg-[#090f1a] p-3 text-[11px] leading-relaxed">
              {reports.preview.json}
            </pre>
            <p className="text-muted-foreground">发送仅使用此预览编号，不会临时换入新日志；有效至 {new Date(reports.preview.snapshot.expiresAt).toLocaleTimeString()}。</p>
          </div>}

          <label htmlFor="diagnostic-report-consent" className="flex items-start gap-2 leading-relaxed text-foreground">
            <input id="diagnostic-report-consent" type="checkbox" aria-label="我同意将本次描述与脱敏诊断公开到 GitHub"
              className="mt-0.5 accent-accent" checked={reports.consent} disabled={reports.busy || !reports.preview}
              onChange={event => reports.changeConsent(event.currentTarget.checked)} />
            <span>我同意将本次描述与脱敏诊断公开到 GitHub</span>
          </label>
          <Button size="sm" className="w-fit" disabled={!reports.canSubmit} onClick={() => void reports.submitReport()}>
            <Send data-icon="inline-start" />{reports.operation === 'submit' ? '正在发送…' : '发送并创建 Issue'}
          </Button>
          {reports.result && <p role="status" className="text-muted-foreground">
            {reports.result.queued
              ? '报告已加入待发队列，尚未确认创建 GitHub Issue。' + reports.result.message
              : reports.result.message}
          </p>}
          {reports.issueUrl && <Button size="xs" variant="outline" className="w-fit" disabled={reports.busy}
            onClick={() => void reports.openReceipt(reports.issueUrl!)}>
            <ExternalLink data-icon="inline-start" />查看本次 GitHub Issue 回执
          </Button>}
        </div>

        {reports.error && <p role="alert" className="text-rose-300">{reports.error}</p>}
      </CardContent>
    </Card>
  )
}
