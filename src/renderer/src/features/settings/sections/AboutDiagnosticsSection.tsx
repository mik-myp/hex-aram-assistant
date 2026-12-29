import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowUpCircle,
  CheckCircle2,
  ClipboardCopy,
  Download,
  ExternalLink,
  FolderOpen,
  Loader2,
  RefreshCw,
  Rocket,
  Shield
} from 'lucide-react'
import { parseReleaseNotesMarkdown } from '@shared/changelogParser'
import { buildGithubBugReportUrl } from '@shared/diagSanitizer'
import { PerformanceDiagnosticsSection } from './PerformanceDiagnosticsSection'
import type { AppUpdateState, DatasetMetadata, DiagnosticSummary } from '@shared/types'
import { Alert, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle
} from '@/components/ui/card'

interface AboutDiagnosticsSectionProps {
  updateState: AppUpdateState | null
  diag: DiagnosticSummary | null
  meta: DatasetMetadata
  updateChannelSlot?: React.ReactNode
  feedbackSlot?: React.ReactNode
  onNotify?: (msg: string) => void
}

export const AboutDiagnosticsSection: React.FC<AboutDiagnosticsSectionProps> = ({
  updateState,
  diag,
  meta,
  updateChannelSlot,
  feedbackSlot,
  onNotify
}) => {
  const [copiedDiag, setCopiedDiag] = useState(false)
  const copiedDiagTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const exportLock = useRef(false)
  const [exporting, setExporting] = useState(false)
  const [installingUpdate, setInstallingUpdate] = useState(false)

  useEffect(
    () => () => {
      if (copiedDiagTimer.current) clearTimeout(copiedDiagTimer.current)
    },
    []
  )

  const parsedChangelog = useMemo(
    () => parseReleaseNotesMarkdown(updateState?.releaseNotes || ''),
    [updateState?.releaseNotes]
  )

  return (
    <>
      <div>
        <h1 className="text-base font-bold text-foreground">运行环境自检与版本在线升级</h1>
        <p className="text-xs text-muted-foreground mt-0.5">
          检查客户端连接、管理员权限对等、显示模式与识屏通道，并支持安装版与便携版更新包的 SHA-256
          完整性校验。
        </p>
      </div>

      {diag && (
        <Card id="settings-env-diagnostics" data-tour-card="about-health" tabIndex={-1}>
          <CardHeader>
            <div>
              <CardTitle>运行环境健康度自检</CardTitle>
              <CardDescription>
                实时检查游戏窗口追踪、Windows UIPI 权限对等性、显示模式、识屏通道与内存水位。
              </CardDescription>
            </div>
            <CardAction>
              <Button
                variant="secondary"
                size="xs"
                onClick={() => {
                  void window.hexbuddy.copyText(diag.formattedReport)
                  setCopiedDiag(true)
                  if (copiedDiagTimer.current) clearTimeout(copiedDiagTimer.current)
                  copiedDiagTimer.current = setTimeout(() => {
                    copiedDiagTimer.current = null
                    setCopiedDiag(false)
                  }, 2000)
                }}
              >
                <ClipboardCopy data-icon="inline-start" className="text-accent" />
                {copiedDiag ? '✓ 已复制摘要' : '复制脱敏诊断摘要'}
              </Button>
              <Button variant="outline" size="xs" onClick={() => window.hexbuddy.openLogDir()}>
                <FolderOpen data-icon="inline-start" />
                打开日志目录
              </Button>
              <Button
                variant="secondary"
                size="xs"
                disabled={exporting}
                onClick={async () => {
                  if (exportLock.current) return
                  exportLock.current = true
                  setExporting(true)
                  try {
                    const result = await window.hexbuddy.exportDiagnostics()
                    onNotify?.(result.message)
                  } catch {
                    onNotify?.('导出诊断包失败，请稍后重试')
                  } finally {
                    exportLock.current = false
                    setExporting(false)
                  }
                }}
              >
                <Download data-icon="inline-start" />
                {exporting ? '正在导出…' : '导出脱敏诊断包'}
              </Button>
              <Button
                variant="outline"
                size="xs"
                onClick={() =>
                  window.hexbuddy.openExternal(
                    buildGithubBugReportUrl({
                      version: updateState?.currentVersion,
                      diagnostics: diag.formattedReport
                    })
                  )
                }
              >
                <ExternalLink data-icon="inline-start" />
                反馈问题 (GitHub Issue)
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {diag.isWindows && diag.win32NativeError && (
              <Alert variant="destructive" className="md:col-span-2">
                <AlertTriangle className="text-red-400 mt-0.5" />
                <AlertTitle>
                  检测到 Win32 原生窗口组件加载失败（{diag.win32NativeError}
                  ）：常见原因为杀毒软件（如火绒 / 360 / Windows
                  Defender）拦截或隔离了安装目录中的原生模块，或安装包未完整解压。请将 HexBuddy
                  安装目录加入白名单后重新安装（局内已自动启用主屏降级显示以尽量保持可用）。
                </AlertTitle>
              </Alert>
            )}

            {diag.exclusiveFullscreenSuspected && (
              <Alert variant="destructive" className="md:col-span-2">
                <AlertTriangle className="text-amber-400 mt-0.5" />
                <AlertTitle>
                  检测到游戏可能运行在「独占全屏」模式（局部抓屏返回黑屏）：请在 LoL
                  视频设置中改为「无边框」模式，以恢复原位 HUD 自动置顶与毫秒级识卡。
                </AlertTitle>
              </Alert>
            )}

            <div className="p-3 rounded-lg bg-[#0d1627] border border-white/[0.08] flex items-start gap-2.5">
              <CheckCircle2 className="size-4 text-emerald-400 shrink-0 mt-0.5" />
              <div>
                <div className="text-xs font-semibold text-foreground">
                  客户端连接：{diag.connectionMode}
                </div>
                <p className="text-2xs text-muted-foreground mt-0.5">
                  客户区追踪：{diag.trackedWindowSummary}
                </p>
              </div>
            </div>

            <div className="p-3 rounded-lg bg-[#0d1627] border border-white/[0.08] flex items-start gap-2.5">
              {diag.win32NativeError || diag.leagueElevatedMismatch ? (
                <AlertTriangle className="size-4 text-amber-400 shrink-0 mt-0.5" />
              ) : (
                <CheckCircle2 className="size-4 text-emerald-400 shrink-0 mt-0.5" />
              )}
              <div>
                <div className="text-xs font-semibold text-foreground">
                  系统权限：
                  {diag.win32NativeError
                    ? '原生组件异常（无法检测权限）'
                    : diag.leagueElevatedMismatch
                      ? '检测到提权不匹配'
                      : '对等正常'}
                </div>
                <p className="text-2xs text-muted-foreground mt-0.5">
                  {diag.win32NativeError
                    ? `Win32 模块加载失败：${diag.win32NativeError}`
                    : diag.isWindows
                      ? diag.isSelfElevated
                        ? '当前已运行在管理员权限'
                        : '标准用户权限运行中'
                      : '非 Windows 开发预览环境'}
                </p>
              </div>
            </div>

            <div className="p-3 rounded-lg bg-[#0d1627] border border-white/[0.08] flex items-start gap-2.5">
              <CheckCircle2 className="size-4 text-emerald-400 shrink-0 mt-0.5" />
              <div>
                <div className="text-xs font-semibold text-foreground">OCR 识屏引擎就绪</div>
                <p className="text-2xs text-muted-foreground mt-0.5">{diag.ocrEngineSummary}</p>
                {diag.ocrTelemetry && (
                  <p className="text-2xs text-muted-foreground mt-0.5">
                    本会话：图标直出 {diag.ocrTelemetry.iconFastHit} · 图标融合补全{' '}
                    {diag.ocrTelemetry.iconFusionHit} · WinRT 命中 {diag.ocrTelemetry.winrtHits} ·
                    Tesseract 命中 / 触发 {diag.ocrTelemetry.tesseractHits} /{' '}
                    {diag.ocrTelemetry.tesseractTriggers}
                  </p>
                )}
              </div>
            </div>

            <div className="p-3 rounded-lg bg-[#0d1627] border border-white/[0.08] flex items-start gap-2.5">
              <CheckCircle2 className="size-4 text-emerald-400 shrink-0 mt-0.5" />
              <div>
                <div className="text-xs font-semibold text-foreground">
                  主进程 RSS：{diag.memoryRssMb} MB
                </div>
                <p className="text-2xs text-muted-foreground mt-0.5">数据：{diag.datasetSummary}</p>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      <PerformanceDiagnosticsSection snapshot={diag?.perfTelemetry} />

      {updateChannelSlot}

      {updateState && (
        <Card className={updateState.hasUpdate ? 'border-accent/50' : ''}>
          <CardHeader>
            <div className="flex items-center gap-2.5 flex-wrap">
              <ArrowUpCircle className="size-4 text-accent" />
              <CardTitle>当前版本 v{updateState.currentVersion}</CardTitle>
              <Badge variant="secondary">
                {updateState.isPortable ? '免安装便携版' : '标准安装版'}
              </Badge>
              {updateState.phase === 'up-to-date' && (
                <Badge variant="emerald">✓ 已是最新版本</Badge>
              )}
            </div>
            <CardAction>
              <Button
                variant="secondary"
                size="sm"
                disabled={updateState.phase === 'checking' || updateState.phase === 'downloading'}
                onClick={async () => {
                  try {
                    await window.hexbuddy.checkForUpdates()
                  } catch {
                    onNotify?.('检查更新失败，请稍后重试')
                  }
                }}
              >
                {updateState.phase === 'checking' ? (
                  <Loader2 data-icon="inline-start" className="animate-spin text-accent" />
                ) : (
                  <RefreshCw data-icon="inline-start" className="text-primary" />
                )}
                {updateState.phase === 'checking' ? '正在检查...' : '检查新版本'}
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => window.hexbuddy.openExternal(updateState.releasePageUrl)}
              >
                GitHub 发布页
                <ExternalLink data-icon="inline-end" />
              </Button>
            </CardAction>
          </CardHeader>

          {(updateState.hasUpdate || updateState.errorMessage) && (
            <CardContent className="flex flex-col gap-3">
              {updateState.hasUpdate && (
                <div className="rounded-lg bg-[#081220] border border-accent/35 p-3.5 flex flex-col gap-3">
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <div>
                      <span className="text-sm font-bold text-[#5cf2e5]">
                        发现新版本 v{updateState.latestVersion}
                      </span>
                      {updateState.assetSize > 0 && (
                        <span className="ml-2 text-xs text-muted-foreground tabular-nums">
                          ({(updateState.assetSize / 1024 / 1024).toFixed(1)} MB · SHA-256
                          完整性校验)
                        </span>
                      )}
                    </div>

                    {updateState.phase === 'downloaded' ? (
                      <Button
                        variant="cyanSolid"
                        disabled={installingUpdate}
                        onClick={async () => {
                          if (installingUpdate) return
                          setInstallingUpdate(true)
                          try {
                            const res = await window.hexbuddy.installUpdate()
                            if (res.message) onNotify?.(res.message)
                            if (!res.ok || updateState.isPortable) {
                              setInstallingUpdate(false)
                            }
                          } catch {
                            setInstallingUpdate(false)
                            onNotify?.('启动更新安装失败，请尝试前往发布页手动下载')
                          }
                        }}
                      >
                        {installingUpdate ? (
                          <Loader2 data-icon="inline-start" className="animate-spin" />
                        ) : updateState.isPortable ? (
                          <FolderOpen data-icon="inline-start" />
                        ) : (
                          <Rocket data-icon="inline-start" />
                        )}
                        {installingUpdate
                          ? '正在静默升级并重启...'
                          : updateState.isPortable
                            ? '打开新版本目录（手动替换）'
                            : '立即重启并升级'}
                      </Button>
                    ) : updateState.hasVerifiedDigest === false ? (
                      <Button
                        variant="outline"
                        onClick={() => window.hexbuddy.openExternal(updateState.releasePageUrl)}
                      >
                        <ExternalLink data-icon="inline-start" />
                        前往发布页手动下载
                      </Button>
                    ) : (
                      <Button
                        disabled={
                          updateState.phase === 'checking' || updateState.phase === 'downloading'
                        }
                        onClick={async () => {
                          try {
                            await window.hexbuddy.downloadUpdate()
                          } catch {
                            onNotify?.('下载更新失败，请稍后重试')
                          }
                        }}
                      >
                        {updateState.phase === 'downloading' ? (
                          <Loader2 data-icon="inline-start" className="animate-spin" />
                        ) : (
                          <Download data-icon="inline-start" />
                        )}
                        {updateState.phase === 'downloading'
                          ? `下载中 ${updateState.downloadPercent}%`
                          : '一键下载更新'}
                      </Button>
                    )}
                  </div>

                  {updateState.phase === 'downloaded' && updateState.isPortable && (
                    <p className="text-2xs text-muted-foreground">
                      SHA-256 校验已通过。请打开新版本目录，关闭当前 HexBuddy 后手动替换旧版文件。
                    </p>
                  )}

                  {updateState.phase === 'downloaded' && !updateState.isPortable && (
                    <p className="text-2xs text-muted-foreground">
                      SHA-256
                      校验已通过。点击后将自动退出、静默覆盖安装并重新启动新版，无需手动点安装向导。
                    </p>
                  )}

                  {updateState.hasVerifiedDigest === false && (
                    <p className="text-2xs text-amber-200/90">
                      本次检查未获取到官方 SHA-256 摘要（可能受 GitHub API
                      限流影响），为保障安全已停用自动安装，请前往发布页手动下载。
                    </p>
                  )}

                  {updateState.phase === 'downloading' && (
                    <div className="flex flex-col gap-1">
                      <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
                        <div
                          style={{ width: `${updateState.downloadPercent}%` }}
                          className="h-full bg-accent transition-all"
                        />
                      </div>
                      <div className="flex justify-between text-2xs text-muted-foreground tabular-nums">
                        <span>
                          {updateState.downloadSource || '正在选择下载节点'}
                          {updateState.downloadAttempt
                            ? ` · 第 ${updateState.downloadAttempt} 次尝试`
                            : ''}
                          {updateState.downloadBytesPerSecond
                            ? updateState.downloadBytesPerSecond >= 1024 * 1024
                              ? ` · ${(updateState.downloadBytesPerSecond / 1024 / 1024).toFixed(1)} MB/s`
                              : ` · ${(updateState.downloadBytesPerSecond / 1024).toFixed(0)} KB/s`
                            : ''}
                          {' · 多线程加速 · 低速自动切换 · SHA-256 校验'}
                        </span>
                        <span>
                          {(updateState.transferredBytes / 1024 / 1024).toFixed(1)} /{' '}
                          {(updateState.assetSize / 1024 / 1024).toFixed(1)} MB
                        </span>
                      </div>
                    </div>
                  )}

                  {updateState.releaseNotes && (
                    <div className="pt-2 border-t border-white/10 flex flex-col gap-2">
                      {parsedChangelog.summaryLine && (
                        <div className="text-xs font-semibold text-secondary-foreground">
                          {parsedChangelog.summaryLine}
                        </div>
                      )}

                      {parsedChangelog.sections.length > 0 ? (
                        <div className="flex flex-col gap-2 max-h-48 overflow-y-auto pr-1">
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
                              <ul className="list-disc list-inside text-xs text-[#c8c1b2] flex flex-col gap-0.5 pl-1">
                                {sec.items.map((it, i) => (
                                  <li key={i} className="leading-relaxed">
                                    {it}
                                  </li>
                                ))}
                              </ul>
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div className="max-h-32 overflow-y-auto text-xs text-[#c8c1b2] whitespace-pre-wrap leading-relaxed">
                          {updateState.releaseNotes}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {updateState.errorMessage && (
                <Alert variant="destructive">
                  <AlertTriangle className="text-rose-400 mt-0.5" />
                  <AlertTitle>{updateState.errorMessage}</AlertTitle>
                </Alert>
              )}
            </CardContent>
          )}
        </Card>
      )}

      {feedbackSlot}

      <Card>
        <CardHeader>
          <div className="flex items-center gap-2">
            <Shield className="size-4 text-accent shrink-0" />
            <CardTitle>合规安全声明与开源数据致谢</CardTitle>
          </div>
          <CardAction>
            <Button
              variant="outline"
              size="xs"
              onClick={() => window.hexbuddy.openExternal(meta.sourceRepo)}
            >
              访问数据源仓库
              <ExternalLink data-icon="inline-end" />
            </Button>
          </CardAction>
        </CardHeader>
        <CardContent className="text-xs text-muted-foreground leading-relaxed">
          本软件严格遵守 Riot /
          腾讯游戏安全红线（仅通过本地只读接口读取对局状态，零内存读取、零模拟按键）。胜率统计数据源自{' '}
          <strong className="text-foreground">czgreat/aramhex-data</strong>（CC BY-NC 4.0
          非商业开源授权）。
        </CardContent>
      </Card>
    </>
  )
}
