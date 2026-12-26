import React, { useMemo, useState } from 'react'
import {
  AlertTriangle,
  ArrowUpCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  FolderOpen,
  Loader2,
  Rocket
} from 'lucide-react'
import { parseReleaseNotesMarkdown } from '@shared/changelogParser'
import type { AppUpdateState } from '@shared/types'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Progress } from '@/components/ui/progress'

interface UpdatePromptDialogProps {
  open: boolean
  updateState: AppUpdateState
  onDismissForSession: () => void
  onSkipVersion: (version: string) => void
  onNotify: (message: string) => void
}

export const UpdatePromptDialog: React.FC<UpdatePromptDialogProps> = ({
  open,
  updateState,
  onDismissForSession,
  onSkipVersion,
  onNotify
}) => {
  const [installing, setInstalling] = useState(false)
  const parsedChangelog = useMemo(
    () => parseReleaseNotesMarkdown(updateState.releaseNotes || ''),
    [updateState.releaseNotes]
  )
  const latestVersion = updateState.latestVersion ?? ''
  const isDownloading = updateState.phase === 'downloading'
  const isDownloaded = updateState.phase === 'downloaded'
  const manualOnly = updateState.hasVerifiedDigest === false

  const handleDownload = async (): Promise<void> => {
    try {
      await window.hexbuddy.downloadUpdate()
    } catch {
      onNotify('下载更新失败，请稍后重试')
    }
  }

  const handleInstall = async (): Promise<void> => {
    if (installing) return
    setInstalling(true)
    try {
      const res = await window.hexbuddy.installUpdate()
      if (res.message) onNotify(res.message)
      if (!res.ok || updateState.isPortable) {
        setInstalling(false)
      }
    } catch {
      setInstalling(false)
      onNotify('启动更新安装失败，请尝试前往发布页手动下载')
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(nextOpen) => {
        if (!nextOpen) onDismissForSession()
      }}
    >
      <DialogContent className="max-w-lg p-0">
        <div className="h-0.5 w-full bg-gradient-to-r from-primary via-accent to-primary/40" />

        <div className="px-5 pt-4 pb-3 border-b border-white/[0.08] flex flex-col gap-2">
          <div className="flex items-center gap-2 pr-6">
            <ArrowUpCircle className="size-4.5 text-accent shrink-0" />
            <Badge variant="cyan">最新正式版</Badge>
            <span className="text-xs font-mono tabular-nums text-muted-foreground">
              v{updateState.currentVersion} → v{latestVersion}
            </span>
            {updateState.assetSize > 0 && (
              <span className="text-2xs text-muted-foreground tabular-nums">
                ({(updateState.assetSize / 1024 / 1024).toFixed(1)} MB)
              </span>
            )}
          </div>
          <DialogTitle className="text-base">
            发现新正式版 v{latestVersion}，是否立即更新？
          </DialogTitle>
          <DialogDescription>
            {updateState.isPortable
              ? '下载完成后将自动完成 SHA-256 完整性校验，随后可一键打开新版本目录替换旧文件。'
              : '下载完成后将自动完成 SHA-256 完整性校验，并可一键静默覆盖升级后自动重启。'}
          </DialogDescription>
        </div>

        <div className="px-5 py-3.5 flex flex-col gap-3 overflow-y-auto max-h-[54vh]">
          {isDownloading && (
            <div className="rounded-lg border border-accent/30 bg-[#081220] p-3 flex flex-col gap-2">
              <Progress value={updateState.downloadPercent} className="w-full">
                <span className="text-xs font-medium text-accent">正在下载更新包…</span>
                <span className="ml-auto text-xs font-mono tabular-nums text-foreground">
                  {updateState.downloadPercent}%
                </span>
              </Progress>
              <div className="flex justify-between gap-2 text-2xs text-muted-foreground tabular-nums">
                <span className="truncate">
                  {updateState.downloadSource || '正在选择高速下载节点'}
                  {updateState.downloadBytesPerSecond
                    ? updateState.downloadBytesPerSecond >= 1024 * 1024
                      ? ` · ${(updateState.downloadBytesPerSecond / 1024 / 1024).toFixed(1)} MB/s`
                      : ` · ${(updateState.downloadBytesPerSecond / 1024).toFixed(0)} KB/s`
                    : ''}
                </span>
                <span className="shrink-0">
                  {(updateState.transferredBytes / 1024 / 1024).toFixed(1)} /{' '}
                  {(updateState.assetSize / 1024 / 1024).toFixed(1)} MB
                </span>
              </div>
            </div>
          )}

          {isDownloaded && (
            <div className="rounded-lg border border-emerald-400/35 bg-emerald-950/25 p-3 flex items-center gap-2 text-xs text-emerald-200">
              <CheckCircle2 className="size-4 text-emerald-400 shrink-0" />
              <span>
                {updateState.isPortable
                  ? 'SHA-256 校验已通过，请点击下方按钮打开目录并替换当前便携版。'
                  : 'SHA-256 校验已通过，点击「立即重启并升级」即可静默安装并重启新版。'}
              </span>
            </div>
          )}

          {manualOnly && (
            <Alert variant="destructive">
              <AlertTriangle className="text-amber-400" />
              <AlertTitle>
                本次未获取到官方 SHA-256 摘要，为保障安全已停用自动安装，请前往发布页手动下载。
              </AlertTitle>
            </Alert>
          )}

          {updateState.phase === 'error' && updateState.errorMessage && (
            <Alert variant="destructive">
              <AlertTriangle className="text-rose-400" />
              <AlertTitle>{updateState.errorMessage}</AlertTitle>
            </Alert>
          )}

          {updateState.releaseNotes ? (
            <div className="rounded-lg border border-white/[0.08] bg-[#08101d] p-3 flex flex-col gap-2">
              <div className="text-xs font-semibold text-secondary-foreground">
                {parsedChangelog.summaryLine || `v${latestVersion} 更新内容`}
              </div>
              {parsedChangelog.sections.length > 0 ? (
                <div className="flex flex-col gap-2 max-h-44 overflow-y-auto pr-1">
                  {parsedChangelog.sections.map((sec, idx) => (
                    <div key={idx} className="flex flex-col gap-1">
                      <Badge
                        variant={
                          sec.tone === 'added'
                            ? 'cyan'
                            : sec.tone === 'improved'
                              ? 'default'
                              : sec.tone === 'fixed'
                                ? 'emerald'
                                : 'secondary'
                        }
                        className="w-fit"
                      >
                        {sec.heading}
                      </Badge>
                      <ul className="space-y-1 pl-3.5 list-disc text-xs text-[#d6e0ec] leading-relaxed">
                        {sec.items.map((item, itemIdx) => (
                          <li key={itemIdx}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-xs text-[#d6e0ec] whitespace-pre-line leading-relaxed max-h-44 overflow-y-auto">
                  {updateState.releaseNotes}
                </p>
              )}
            </div>
          ) : null}
        </div>

        <div className="px-5 py-3 border-t border-white/[0.08] bg-[#080e1a] flex items-center justify-between gap-2">
          <div>
            {!isDownloading && !isDownloaded && latestVersion ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="text-muted-foreground hover:text-foreground"
                onClick={() => onSkipVersion(latestVersion)}
              >
                跳过此版本
              </Button>
            ) : null}
          </div>

          <div className="flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" onClick={onDismissForSession}>
              {isDownloading ? '后台下载' : '稍后再说'}
            </Button>

            {isDownloaded ? (
              <Button
                type="button"
                variant="cyanSolid"
                size="sm"
                disabled={installing}
                onClick={() => void handleInstall()}
              >
                {installing ? (
                  <Loader2 data-icon="inline-start" className="animate-spin" />
                ) : updateState.isPortable ? (
                  <FolderOpen data-icon="inline-start" />
                ) : (
                  <Rocket data-icon="inline-start" />
                )}
                {installing
                  ? '正在升级并重启…'
                  : updateState.isPortable
                    ? '打开新版本目录'
                    : '立即重启并升级'}
              </Button>
            ) : manualOnly ? (
              <Button
                type="button"
                size="sm"
                onClick={() => window.hexbuddy.openExternal(updateState.releasePageUrl)}
              >
                <ExternalLink data-icon="inline-start" />
                前往发布页下载
              </Button>
            ) : (
              <Button
                type="button"
                size="sm"
                disabled={isDownloading}
                onClick={() => void handleDownload()}
              >
                {isDownloading ? (
                  <Loader2 data-icon="inline-start" className="animate-spin" />
                ) : (
                  <Download data-icon="inline-start" />
                )}
                {isDownloading
                  ? `下载中 ${updateState.downloadPercent}%`
                  : updateState.phase === 'error'
                    ? '重试下载'
                    : '立即更新'}
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  )
}
