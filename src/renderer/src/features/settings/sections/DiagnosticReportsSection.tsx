import React, { useState } from 'react'
import type { UserPreferences } from '@shared/types'
import { CheckCircle2, ExternalLink, FileSearch, RefreshCw, Send, Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Switch } from '@/components/ui/switch'
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle
} from '@/components/ui/alert-dialog'
import { useDiagnosticReports } from '../hooks/useDiagnosticReports'

interface DiagnosticReportsSectionProps {
  prefs: UserPreferences
  onPatchPref: (patch: Partial<UserPreferences>) => Promise<boolean>
  onNotify: (message: string) => void
}

export const DiagnosticReportsSection: React.FC<DiagnosticReportsSectionProps> = ({
  prefs,
  onPatchPref,
  onNotify
}) => {
  const reports = useDiagnosticReports({ onPatchPref, onNotify })
  const [confirmCancel, setConfirmCancel] = useState(false)

  return (
    <Card id="diagnostic-reports">
      <CardHeader>
        <CardTitle>公开故障报告与问题反馈</CardTitle>
        <CardDescription>
          可以先提交手动反馈，不必开启自动报告。两种方式都会发送脱敏诊断，并创建公开可见的 GitHub
          Issue。
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 text-xs">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <label htmlFor="automatic-diagnostics" className="font-semibold text-foreground">
              自动公开报告严重故障
            </label>
            <div
              id="automatic-diagnostics-disclosure"
              className="mt-2 space-y-1.5 text-muted-foreground leading-relaxed"
            >
              <p>
                开启即同意将严重故障的脱敏诊断发送到项目服务器，并自动创建公开 GitHub Issue，无需
                GitHub 账号。任何人都可查看和复制报告内容，脱敏不能保证消除所有隐私风险。
              </p>
              <p>
                崩溃后会在下次启动补报。日志超长时会优先保留摘要和较新的日志，并标明截断。不附截图、原始
                OCR 或游戏凭据。
              </p>
              <p>
                关闭后不再新增自动报告，并会删除等待发送的自动报告；已公开的内容无法撤回，也不影响手动反馈。
              </p>
            </div>
          </div>
          <Switch
            id="automatic-diagnostics"
            aria-label="自动公开报告严重故障"
            aria-describedby="automatic-diagnostics-disclosure"
            checked={prefs.enableAutomaticDiagnostics === true}
            disabled={reports.operation !== null}
            onCheckedChange={(enabled) => void reports.patchAutomatic(enabled)}
          />
        </div>

        <p role="status" className={reports.inMatch ? 'text-amber-300' : 'text-muted-foreground'}>
          {reports.inMatch
            ? '检测到正在选人或对局，发送暂缓；已授权报告留在待发队列，离开对局后可重试。'
            : '选人或对局期间暂缓发送，待结束后重试，不打扰游戏。'}
        </p>

        <div className="flex flex-wrap items-center gap-2">
          <span aria-live="polite" className="mr-auto text-muted-foreground">
            {reports.status ? (
              <span>
                待发报告：{reports.status.pendingCount} 份（自动报告{' '}
                {reports.status.automaticPendingCount} 份）
              </span>
            ) : (
              '正在读取待发报告状态…'
            )}
            {reports.status?.isSending && ' · 正在发送'}
          </span>
          <Button
            size="xs"
            variant="outline"
            disabled={reports.busy || reports.inMatch}
            onClick={() => void reports.retry()}
          >
            <RefreshCw data-icon="inline-start" />
            重试待发报告
          </Button>
          <Button
            size="xs"
            variant="outline"
            disabled={reports.operation !== null || !reports.status?.pendingCount}
            onClick={() => setConfirmCancel(true)}
          >
            <Trash2 data-icon="inline-start" />
            取消待发报告
          </Button>
        </div>
        <p className="text-muted-foreground">
          取消仅删除本地还没发送的报告（含手动报告）；已公开的 Issue
          不能撤回，也不会更改自动报告设置。
        </p>
        <p className="text-muted-foreground">
          当前最多保留 10 份待发报告，7
          天后过期；名额不足时优先保留手动报告和较新的报告。报告可能因内容重复而合并。
        </p>
        <AlertDialog open={confirmCancel} onOpenChange={setConfirmCancel}>
          <AlertDialogContent>
            <AlertDialogTitle>取消尚未发送的报告？</AlertDialogTitle>
            <AlertDialogDescription>
              将从这台电脑删除所有待发自动报告和手动报告。已创建并公开的 GitHub Issue
              不受影响，也不能撤回。
            </AlertDialogDescription>
            <div className="flex justify-end gap-2">
              <AlertDialogClose
                render={<Button variant="secondary" />}
                disabled={reports.operation !== null}
              >
                保留报告
              </AlertDialogClose>
              <Button
                variant="destructive"
                disabled={reports.operation !== null}
                onClick={() => {
                  setConfirmCancel(false)
                  void reports.clear()
                }}
              >
                取消待发报告
              </Button>
            </div>
          </AlertDialogContent>
        </AlertDialog>
        {reports.status?.logsTruncated && (
          <p className="text-amber-300">最近报告日志已截断，摘要与较新的相关日志优先保留。</p>
        )}
        {reports.status?.lastError && (
          <p role="status" className="text-amber-300">
            最近发送提示：{reports.status.lastError}
          </p>
        )}
        {reports.status?.lastSubmittedAt !== undefined && (
          <p className="text-muted-foreground">
            最近提交时间：{new Date(reports.status.lastSubmittedAt).toLocaleString()}
          </p>
        )}
        {reports.lastIssueUrl && (
          <Button
            size="xs"
            variant="outline"
            className="w-fit"
            disabled={reports.busy}
            onClick={() => void reports.openReceipt(reports.lastIssueUrl!)}
          >
            <ExternalLink data-icon="inline-start" />
            查看最近 GitHub Issue 回执
          </Button>
        )}

        {/* Guided 2-Step Manual Feedback Box */}
        <div className="rounded-xl border border-primary/22 bg-[#080e1a] p-4 flex flex-col gap-3.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div>
              <label
                htmlFor="diagnostic-report-description"
                className="font-semibold text-foreground"
              >
                步骤 1 · 补充问题描述（选填）
              </label>
              <p
                id="diagnostic-description-privacy"
                className="mt-1 text-muted-foreground leading-relaxed"
              >
                发送后，描述与脱敏诊断会经项目服务器发布为公开 GitHub
                Issue；所有人都能查看，提交后不可撤回。请不要填写个人资料、账号或游戏凭据。生成预览不会发送。
              </p>
            </div>
          </div>

          <textarea
            id="diagnostic-report-description"
            aria-label="问题描述"
            aria-describedby="diagnostic-description-privacy"
            maxLength={2000}
            rows={4}
            value={reports.description}
            onChange={(event) => reports.changeDescription(event.currentTarget.value)}
            placeholder="发生了什么？你当时在做什么？例如：切换分辨率后，HUD 无法恢复。"
            disabled={reports.busy}
            className="w-full resize-y rounded-lg border border-primary/20 bg-[#0d1626] px-3 py-2 text-xs leading-relaxed text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring disabled:opacity-50"
          />

          <div className="flex items-center justify-between gap-3 flex-wrap">
            <span className="text-muted-foreground tabular-nums">
              {reports.description.length}/2000 ·
              可留空；点击右侧按钮自动生成脱敏预览，确认后即可提交
            </span>
            <Button
              size="sm"
              variant={reports.preview ? 'secondary' : 'default'}
              disabled={reports.busy}
              onClick={() => void reports.previewReport()}
            >
              <FileSearch data-icon="inline-start" />
              {reports.operation === 'preview'
                ? '正在生成脱敏预览…'
                : reports.preview
                  ? '重新生成预览'
                  : '下一步：预览脱敏内容'}
            </Button>
          </div>

          {reports.preview && (
            <div className="rounded-lg border border-accent/30 bg-[#0b1424] p-3.5 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <p className="font-semibold text-foreground flex items-center gap-1.5">
                  <CheckCircle2 className="size-4 text-accent" />
                  <span>步骤 2 · 检查下方预览并确认公开提交</span>
                </p>
                <span className="text-[11px] text-muted-foreground tabular-nums">
                  预览有效期至 {new Date(reports.preview.snapshot.expiresAt).toLocaleTimeString()} ·
                  编辑描述需重新生成
                </span>
              </div>

              <pre
                aria-label="脱敏报告预览"
                className="max-h-72 overflow-auto whitespace-pre-wrap break-all rounded-lg border border-white/10 bg-[#060a12] p-3 text-[11px] leading-relaxed"
              >
                {reports.preview.json}
              </pre>

              <p className="text-[11px] text-muted-foreground">
                发送时严格使用上方冻结快照，不会临时换入新日志。
              </p>

              <label
                htmlFor="diagnostic-report-consent"
                className="flex items-start gap-2 leading-relaxed text-foreground cursor-pointer"
              >
                <input
                  id="diagnostic-report-consent"
                  type="checkbox"
                  aria-label="我同意将本次描述与脱敏诊断公开到 GitHub"
                  className="mt-0.5 accent-accent cursor-pointer"
                  checked={reports.consent}
                  disabled={reports.busy}
                  onChange={(event) => reports.changeConsent(event.currentTarget.checked)}
                />
                <span>我已检查预览，并同意将本次描述与脱敏诊断公开发布到 GitHub</span>
              </label>

              <div className="flex items-center gap-2.5 flex-wrap">
                <Button
                  size="sm"
                  variant="cyanSolid"
                  disabled={!reports.canSubmit}
                  onClick={() => void reports.submitReport()}
                >
                  <Send data-icon="inline-start" />
                  {reports.operation === 'submit' ? '正在提交…' : '公开提交反馈'}
                </Button>
                {!reports.consent && (
                  <span className="text-[11px] text-amber-200">请先勾选上方公开确认框</span>
                )}
              </div>
            </div>
          )}

          {reports.result && (
            <p role="status" className="text-muted-foreground">
              {reports.result.queued
                ? '报告已加入待发队列，尚未确认创建 GitHub Issue。' + reports.result.message
                : reports.result.message}
            </p>
          )}
          {reports.issueUrl && (
            <Button
              size="xs"
              variant="outline"
              className="w-fit"
              disabled={reports.busy}
              onClick={() => void reports.openReceipt(reports.issueUrl!)}
            >
              <ExternalLink data-icon="inline-start" />
              查看本次 GitHub Issue 回执
            </Button>
          )}
        </div>

        {reports.error && (
          <p role="alert" className="text-rose-300">
            {reports.error}
          </p>
        )}
      </CardContent>
    </Card>
  )
}
