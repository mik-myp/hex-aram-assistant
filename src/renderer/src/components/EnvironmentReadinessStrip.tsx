import React, { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import type {
  DiagnosticSummary,
  GameLiveState,
  SettingsSectionId,
  UserPreferences
} from '@shared/types'

interface EnvironmentReadinessStripProps {
  gameState: GameLiveState
  prefs: UserPreferences
  onOpenSettings: (section: SettingsSectionId, focus?: 'ocr' | 'diagnostics') => void
}

type DiagnosticState =
  | { key: string; phase: 'loading' | 'failed'; summary: null }
  | { key: string; phase: 'ready'; summary: DiagnosticSummary }

type ReadinessTone = 'ready' | 'warning' | 'error' | 'pending'

const TONE_CLASSES: Record<ReadinessTone, string> = {
  ready: 'border-emerald-400/20 bg-emerald-500/[0.08] text-emerald-300',
  warning: 'border-amber-400/30 bg-amber-400/[0.1] text-amber-200',
  error: 'border-red-400/35 bg-red-500/[0.12] text-red-300',
  pending: 'border-white/[0.08] bg-white/[0.025] text-muted-foreground'
}

function pendingOcrReadiness(summary: DiagnosticSummary): { label: string; tone: ReadinessTone } {
  const engine = summary.ocrEngineSummary.split('|')[0].trim()
  if (/Tesseract兜底/i.test(engine) || (summary.isWindows && summary.winrtOcrBackend === 'none')) {
    return { label: '内置识屏就绪', tone: 'pending' }
  }
  if (/WinRT/i.test(engine) && summary.isWindows) {
    return summary.winrtOcrBackend === 'native-helper'
      ? { label: 'WinRT 就绪', tone: 'ready' }
      : { label: 'WinRT 待检测', tone: 'pending' }
  }
  if (/Tesseract/i.test(engine) || !summary.isWindows)
    return { label: 'Tesseract 就绪', tone: 'pending' }
  return { label: '识屏待检测', tone: 'pending' }
}

function hasObservedCaptureAttempt(summary: DiagnosticSummary): boolean {
  return (
    summary.connectionMode === 'live-in-game' &&
    summary.perfTelemetry?.active === true &&
    summary.perfTelemetry.gdiCaptureCount + summary.perfTelemetry.desktopFallbackCount > 0
  )
}

function hasHealthyGdiCapture(summary: DiagnosticSummary): boolean {
  return (
    summary.connectionMode === 'live-in-game' &&
    summary.perfTelemetry?.active === true &&
    !summary.exclusiveFullscreenSuspected &&
    summary.perfTelemetry.gdiCaptureCount > 0 &&
    summary.perfTelemetry.gdiBlackFrameCount === 0
  )
}

function ocrReadiness(summary: DiagnosticSummary): { label: string; tone: ReadinessTone } {
  const stats = summary.ocrTelemetry
  if (!stats) return pendingOcrReadiness(summary)

  const winrtVerified = stats.winrtHits + stats.winrtEmpty > 0
  const tesseractVerified = stats.tesseractHits + stats.tesseractEmpty > 0
  const recognitionFailed =
    stats.winrtErrors + stats.tesseractFailures + stats.tesseractTimeouts > 0

  if (winrtVerified) return { label: 'WinRT 识屏可用', tone: 'ready' }
  if (tesseractVerified) return { label: '内置识屏可用', tone: 'ready' }
  if (stats.iconFastHit + stats.iconFusionHit > 0) {
    return { label: '图标识屏已命中', tone: 'ready' }
  }
  if (recognitionFailed) return { label: '识屏待检查', tone: 'warning' }
  return pendingOcrReadiness(summary)
}

export const EnvironmentReadinessStrip: React.FC<EnvironmentReadinessStripProps> = ({
  gameState,
  onOpenSettings
}) => {
  const diagnosticKey = `${gameState.connectionMode}:${Boolean(gameState.lcuClientConnected)}:${gameState.candidateAugmentIds.length > 0 ? 1 : 0}`
  const [diagnostics, setDiagnostics] = useState<DiagnosticState>({
    key: diagnosticKey,
    phase: 'loading',
    summary: null
  })

  useEffect(() => {
    let active = true
    let requestSeq = 0
    const refresh = (showLoading: boolean): void => {
      const seq = ++requestSeq
      if (showLoading) setDiagnostics({ key: diagnosticKey, phase: 'loading', summary: null })
      window.hexbuddy
        .getDiagnostics()
        .then((summary) => {
          if (active && seq === requestSeq)
            setDiagnostics({ key: diagnosticKey, phase: 'ready', summary })
        })
        .catch(() => {
          if (active && seq === requestSeq)
            setDiagnostics({ key: diagnosticKey, phase: 'failed', summary: null })
        })
    }
    refresh(true)
    const onFocus = (): void => {
      refresh(false)
    }
    window.addEventListener?.('focus', onFocus)
    const offReadiness = window.hexbuddy.onDiagnosticsReadinessChanged?.(() => {
      refresh(false)
    })
    return () => {
      active = false
      window.removeEventListener?.('focus', onFocus)
      offReadiness?.()
    }
  }, [diagnosticKey])

  const diagnosticsCurrent = diagnostics.key === diagnosticKey
  const summary = diagnosticsCurrent ? diagnostics.summary : null
  const pendingLabel = diagnosticsCurrent && diagnostics.phase === 'failed' ? '待检查' : '检查中'
  const lobbyConnected =
    gameState.connectionMode === 'disconnected' && gameState.lcuClientConnected === true
  const connectionLabel =
    gameState.connectionMode === 'lcu-champ-select'
      ? '已连接选人'
      : gameState.connectionMode === 'live-in-game'
        ? '已连接对局'
        : lobbyConnected
          ? '客户端已连接 · 待选人'
          : '等待英雄联盟'
  const connectionTone: ReadinessTone =
    gameState.connectionMode === 'lcu-champ-select' ||
    gameState.connectionMode === 'live-in-game' ||
    lobbyConnected
      ? 'ready'
      : 'pending'
  const hasWin32NativeError = Boolean(summary?.isWindows && summary?.win32NativeError)
  const permissionLabel = !summary
    ? `权限${pendingLabel}`
    : hasWin32NativeError
      ? '原生组件异常'
      : summary.leagueElevatedMismatch
        ? '需管理员权限一致'
        : '权限正常'
  const inLiveMatch =
    gameState.connectionMode === 'live-in-game' && summary?.connectionMode === 'live-in-game'
  const liveModeStatus =
    gameState.connectionMode === 'live-in-game' ? gameState.modeSupport?.status : undefined
  const captureAttempted = summary ? hasObservedCaptureAttempt(summary) : false
  const gdiHealthy = summary ? hasHealthyGdiCapture(summary) : false
  const displayLabel = !summary
    ? `显示模式${pendingLabel}`
    : liveModeStatus === 'unsupported'
      ? '非海克斯模式·已静默'
      : liveModeStatus === 'unknown'
        ? '待确认模式'
        : inLiveMatch && summary.exclusiveFullscreenSuspected
          ? '疑似独占全屏'
          : inLiveMatch && gdiHealthy
            ? '局内抓屏正常'
            : inLiveMatch && captureAttempted
              ? '抓屏已尝试'
              : gameState.connectionMode === 'live-in-game'
                ? '选卡时自动抓屏'
                : '进局后检测显示'
  const displayTone: ReadinessTone = !summary
    ? 'pending'
    : liveModeStatus === 'unsupported'
      ? 'pending'
      : liveModeStatus === 'unknown'
        ? 'warning'
        : inLiveMatch && summary.exclusiveFullscreenSuspected
          ? 'warning'
          : inLiveMatch && gdiHealthy
            ? 'ready'
            : 'pending'
  const ocr = summary
    ? ocrReadiness(summary)
    : { label: `识屏${pendingLabel}`, tone: 'pending' as const }
  const diagnosticHint =
    diagnosticsCurrent && diagnostics.phase === 'failed'
      ? '环境自检读取失败，请在设置中查看诊断。'
      : '正在读取环境自检。'
  const ocrTitle = !summary
    ? diagnosticHint
    : ocr.label === '内置识屏可用' || ocr.label === '内置识屏就绪'
      ? `未检测到系统 WinRT 简体中文识屏组件，已自动启用内置 Tesseract 识屏（不影响使用）。${summary.ocrEngineSummary}`
      : summary.ocrEngineSummary
  const capsuleClass =
    'inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11px] leading-none transition-colors hover:border-primary/40'

  return (
    <footer
      aria-label="环境就绪状态"
      className="flex h-8 shrink-0 items-center justify-between gap-2 overflow-x-auto border-t border-primary/18 bg-[#070c16] px-3.5"
    >
      <div className="flex items-center gap-1.5">
        <span
          className={`${capsuleClass} ${TONE_CLASSES[connectionTone]}`}
          aria-label={`客户端连接，${connectionLabel}`}
        >
          <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
          {connectionLabel}
        </span>
        <span aria-hidden="true" className="h-3 w-px bg-white/10" />
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => onOpenSettings('about', 'diagnostics')}
          aria-label={`权限状态，${permissionLabel}，打开诊断与更新`}
          title={
            hasWin32NativeError
              ? `Win32 原生组件加载失败（${summary?.win32NativeError}），可能被杀毒软件拦截或安装目录不完整；请将 HexBuddy 目录加入白名单后重新安装。点击查看诊断详情。`
              : summary
                ? '打开「诊断与更新 → 运行环境健康度自检」，查看应用与客户端权限是否一致。'
                : diagnosticHint
          }
          className={`h-auto ${capsuleClass} ${TONE_CLASSES[!summary ? 'pending' : hasWin32NativeError || summary.leagueElevatedMismatch ? 'error' : 'ready']}`}
        >
          <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
          {permissionLabel}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => onOpenSettings('about', 'diagnostics')}
          aria-label={`显示模式，${displayLabel}，打开诊断与更新`}
          title={
            liveModeStatus === 'unsupported'
              ? '当前对局不是海克斯大乱斗，已自动静默隐藏 HUD 与识屏；点击查看运行环境自检。'
              : liveModeStatus === 'unknown'
                ? '未能自动确认当前是否为海克斯大乱斗，暂不触发 HUD 与抓屏；请在主界面顶部提示条手动确认，或点击查看运行环境自检。'
                : inLiveMatch && summary?.exclusiveFullscreenSuspected
                  ? '请将游戏视频设置切换为无边框或窗口化模式，以正常叠加原位 HUD；点击查看运行环境自检。'
                  : inLiveMatch && gdiHealthy
                    ? '已获取局内正常非黑屏抓帧（无黑屏告警）；点击查看运行环境自检。'
                    : captureAttempted
                      ? '已有局内抓屏调用记录，点击查看运行环境自检。'
                      : gameState.connectionMode === 'live-in-game' && summary
                        ? '仅在出现海克斯三选一弹窗或手动按快捷键识屏时才会抓屏，平时不抓屏并非异常；请确认游戏使用无边框或窗口化模式。'
                        : summary
                          ? '进入游戏对局后将自动检测显示模式与抓屏状态，请确认游戏使用无边框或窗口化模式；点击查看运行环境自检。'
                          : diagnosticHint
          }
          className={`h-auto ${capsuleClass} ${TONE_CLASSES[displayTone]}`}
        >
          <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
          {displayLabel}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="xs"
          onClick={() => onOpenSettings('hotkeys', 'ocr')}
          aria-label={`识屏引擎，${ocr.label}，打开快捷键与识屏设置`}
          title={ocrTitle}
          className={`h-auto ${capsuleClass} ${TONE_CLASSES[ocr.tone]}`}
        >
          <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
          {ocr.label}
        </Button>
      </div>
      <span className="hidden sm:inline text-[10px] tracking-wide text-muted-foreground/70 shrink-0">
        100% 纯只读 · 无内存侵入
      </span>
    </footer>
  )
}
