import { existsSync } from 'node:fs'
import { appendFile, mkdir, readFile, rename, stat } from 'node:fs/promises'
import { release as osRelease } from 'node:os'
import { dirname, join } from 'node:path'
import { app, screen } from 'electron'
import type { DiagnosticSummary, GameLiveState, UserPreferences } from '@shared/types'
import { sanitizeDiagnosticText } from '@shared/diagSanitizer'
import { getPickPerceptionStats } from '../game/pickPerceptionStats'
import { getOcrTelemetryStats } from '../ocr/ocrTelemetry'
import packageJson from '../../../package.json'
import { perfTelemetry, setPerfTelemetryWriter } from './perfTelemetry'
import { isChampSelectDiagnosticLine, selectDiagnosticLogLines } from './diagnosticLogSelection'

const MAX_LOG_BYTES = 1024 * 1024 // 1 MB hard cap with automatic rotation
const recentMemLines: string[] = []
const MAX_MEM_LINES = 120
const champSelectLines: string[] = []
const MAX_CHAMP_SELECT_LINES = 48

let logWriteChain: Promise<void> = Promise.resolve()
setPerfTelemetryWriter((snapshot) =>
  logDiag('PERF', sanitizeDiagnosticText(JSON.stringify(snapshot)))
)

function refreshPerfDisplays(): void {
  const displays = typeof screen?.getAllDisplays === 'function' ? screen.getAllDisplays() : []
  perfTelemetry.updateEnvironment({
    displays: displays.map((display) => ({
      width: display.bounds.width,
      height: display.bounds.height,
      scalePercent: Math.round(display.scaleFactor * 100),
      displayFrequency: display.displayFrequency ?? 0
    }))
  })
}

export function startPerfDisplayTracking(): () => void {
  refreshPerfDisplays()
  screen.on('display-added', refreshPerfDisplays)
  screen.on('display-removed', refreshPerfDisplays)
  screen.on('display-metrics-changed', refreshPerfDisplays)
  return () => {
    screen.removeListener('display-added', refreshPerfDisplays)
    screen.removeListener('display-removed', refreshPerfDisplays)
    screen.removeListener('display-metrics-changed', refreshPerfDisplays)
  }
}

export function getLogDirPath(): string {
  if (typeof app?.getPath !== 'function') return process.cwd()
  return join(app.getPath('userData'), 'logs')
}

export function getLogFilePath(): string {
  return join(getLogDirPath(), 'hexbuddy.log')
}

export function logDiag(tag: string, message: string): void {
  const ts = new Date().toISOString()
  const line = `${ts} [${tag}] ${message}`
  recentMemLines.push(line)
  if (recentMemLines.length > MAX_MEM_LINES) {
    recentMemLines.shift()
  }
  if (isChampSelectDiagnosticLine(line)) {
    champSelectLines.push(line)
    if (champSelectLines.length > MAX_CHAMP_SELECT_LINES) champSelectLines.shift()
  }

  if (typeof app?.getPath !== 'function') return

  logWriteChain = logWriteChain
    .then(async () => {
      const logPath = getLogFilePath()
      await mkdir(dirname(logPath), { recursive: true })
      if (existsSync(logPath)) {
        const st = await stat(logPath).catch(() => null)
        if (st && st.size >= MAX_LOG_BYTES) {
          const prevPath = join(getLogDirPath(), 'hexbuddy.prev.log')
          await rename(logPath, prevPath).catch(() => {})
        }
      }
      await appendFile(logPath, `${line}\n`, 'utf-8')
    })
    .catch(() => {})
}

export interface DiagnosticExtra {
  isSelfElevated: boolean
  leagueElevatedMismatch: boolean
  win32NativeError?: string
  exclusiveFullscreenSuspected?: boolean
  connectionMode: GameLiveState['connectionMode']
  trackedWindowSummary: string
  ocrEngineSummary: string
  winrtOcrBackend?: DiagnosticSummary['winrtOcrBackend']
  datasetSummary: string
  cnSkillTimelineSummary?: string
  lcuStage1Summary?: string
  experimentalWriteSummary?: string
  prefs?: Partial<UserPreferences>
}

async function diagnosticLogLines(limit: number): Promise<string[]> {
  let recent = [...recentMemLines]
  const selection = [...champSelectLines]
  if (recent.length < MAX_MEM_LINES || selection.length === 0) {
    const logPath = getLogFilePath()
    if (existsSync(logPath)) {
      const content = await readFile(logPath, 'utf-8').catch(() => '')
      const fileLines = content.split(/\r?\n/).filter(Boolean)
      recent = [...new Set([...fileLines.slice(-MAX_MEM_LINES), ...recent])].slice(-MAX_MEM_LINES)
      selection.unshift(
        ...fileLines.filter(isChampSelectDiagnosticLine).slice(-MAX_CHAMP_SELECT_LINES)
      )
    }
  }
  return selectDiagnosticLogLines(recent, selection, limit)
}

export async function buildDiagnosticSummary(extra: DiagnosticExtra): Promise<DiagnosticSummary> {
  refreshPerfDisplays()
  perfTelemetry.updateEnvironment({
    exclusiveFullscreenSuspected: Boolean(extra.exclusiveFullscreenSuspected)
  })
  const perf = perfTelemetry.snapshot()
  const displays =
    typeof screen?.getAllDisplays === 'function'
      ? screen
          .getAllDisplays()
          .map(
            (d, idx) =>
              `#${idx + 1}(${d.bounds.width}x${d.bounds.height}@${Math.round(d.scaleFactor * 100)}%, ${d.displayFrequency ?? 0}Hz)`
          )
      : []

  const tailLines = await diagnosticLogLines(30)

  const memMb = Math.round(process.memoryUsage().rss / 1024 / 1024)
  const pickPerceptionStats = getPickPerceptionStats()
  const reportLines = [
    `=== HexBuddy 运行环境诊断摘要 ===`,
    `版本: v${typeof app?.getVersion === 'function' ? app.getVersion() : packageJson.version} (${
      process.env.PORTABLE_EXECUTABLE_FILE ? 'Portable便携版' : 'Setup安装版/开发版'
    })`,
    `系统: ${process.platform} ${process.arch} (${osRelease()}) | 主进程 RSS: ${memMb} MB`,
    `权限状态: 当前管理员=${extra.isSelfElevated ? '是' : '否'} | 游戏提权不匹配(UIPI)=${
      extra.leagueElevatedMismatch ? '⚠️是(请以管理员身份运行)' : '正常'
    }${extra.win32NativeError ? ` | Win32原生组件=⚠️异常(${sanitizeDiagnosticText(extra.win32NativeError)})` : ''}`,
    `显示器: ${displays.join(', ') || '未知'}`,
    `连接状态: ${extra.connectionMode} | 追踪客户区: ${extra.trackedWindowSummary}`,
    `显示模式提示: ${
      extra.exclusiveFullscreenSuspected
        ? '⚠️疑似独占全屏(局部抓屏黑屏，建议游戏改为无边框模式)'
        : '正常(无边框/窗口化)'
    }`,
    `OCR状态: ${extra.ocrEngineSummary}`,
    `WinRT后端: ${extra.winrtOcrBackend ?? 'none'}`,
    `数据集: ${extra.datasetSummary}`,
    ...(extra.cnSkillTimelineSummary
      ? [`国服加点时间线诊断: ${sanitizeDiagnosticText(extra.cnSkillTimelineSummary)}`]
      : []),
    ...(extra.lcuStage1Summary
      ? [`客户端增强(只读)诊断: ${sanitizeDiagnosticText(extra.lcuStage1Summary)}`]
      : []),
    ...(extra.experimentalWriteSummary
      ? [`实验性客户端交互状态: ${sanitizeDiagnosticText(extra.experimentalWriteSummary)}`]
      : []),
    `性能诊断摘要: HUD=${perf.hudWindowMode} ${perf.hudBounds.width}x${perf.hudBounds.height} autoHide=${perf.autoHideDuringCombat === false ? 'off' : 'on'} | 抓屏=${perf.gdiCaptureCount}(均值/P95=${perf.gdiAvgMs}/${perf.gdiP95Ms}ms) | OCR=${perf.winrtOcrCount}+${perf.tesseractOcrCount} | 广播发送/抑制=${perf.hudBroadcastSentCount}/${perf.hudBroadcastSuppressedCount} | 置顶=${perf.topmostRaiseCount} | 主进程延迟P95=${perf.eventLoopLagP95Ms}ms`,
    `本会话已选感知: 面板核验=${pickPerceptionStats.apiVerified} | 点击推断=${pickPerceptionStats.clickInferred} | 玩家确认=${pickPerceptionStats.userConfirmed} | 待确认兜底生成=${pickPerceptionStats.pendingFallbackShown} | 手动移除=${pickPerceptionStats.manualRemoved}`,
    `--- 运行日志 (${tailLines.length} 条，保留选人关键记录与最新日志；非完整会话) ---`,
    ...tailLines.map((line) => sanitizeDiagnosticText(line))
  ]

  return {
    perfTelemetry: perf,
    pickPerceptionStats,
    isWindows: process.platform === 'win32',
    isSelfElevated: extra.isSelfElevated,
    leagueElevatedMismatch: extra.leagueElevatedMismatch,
    ...(extra.win32NativeError
      ? { win32NativeError: sanitizeDiagnosticText(extra.win32NativeError) }
      : {}),
    exclusiveFullscreenSuspected: Boolean(extra.exclusiveFullscreenSuspected),
    connectionMode: extra.connectionMode,
    trackedWindowSummary: sanitizeDiagnosticText(extra.trackedWindowSummary),
    ocrEngineSummary: sanitizeDiagnosticText(extra.ocrEngineSummary),
    winrtOcrBackend: extra.winrtOcrBackend,
    datasetSummary: sanitizeDiagnosticText(extra.datasetSummary),
    ...(extra.cnSkillTimelineSummary
      ? { cnSkillTimelineSummary: sanitizeDiagnosticText(extra.cnSkillTimelineSummary) }
      : {}),
    memoryRssMb: memMb,
    logDirPath: sanitizeDiagnosticText(getLogDirPath()),
    ocrTelemetry: getOcrTelemetryStats(),
    formattedReport: sanitizeDiagnosticText(reportLines.join('\n'))
  }
}

export async function buildSanitizedDiagnosticBundle(
  extra: DiagnosticExtra
): Promise<Record<string, unknown>> {
  await logWriteChain
  const summary = await buildDiagnosticSummary(extra)
  const lines = await diagnosticLogLines(MAX_MEM_LINES)
  const prefs = extra.prefs ?? {}
  const safePrefs = {
    ...Object.fromEntries(
      [
        'uiFontScale',
        'overlayOpacity',
        'hudScale',
        'hudDensity',
        'enableBenchBadges',
        'enableThreePickBadges',
        'enableFountainStrip',
        'ocrEngineMode',
        'autoOcrOnMilestone',
        'minimizeToTray',
        'badgePosition',
        'autoHideWhenUnfocused',
        'autoHideDuringCombat'
      ].flatMap((key) => {
        const value = prefs[key as keyof UserPreferences]
        return key in prefs
          ? [[key, typeof value === 'string' ? sanitizeDiagnosticText(value) : value]]
          : []
      })
    ),
    experimentalClientWriteEnabled: Boolean(
      prefs.experimentalClientWrite?.enabled && prefs.experimentalClientWrite?.riskAcknowledged
    )
  }
  return {
    schemaVersion: 1,
    version: sanitizeDiagnosticText(
      typeof app?.getVersion === 'function' ? app.getVersion() : packageJson.version
    ),
    distribution: process.env.PORTABLE_EXECUTABLE_FILE ? 'portable' : 'setup-or-development',
    environment: {
      isWindows: summary.isWindows,
      platform: process.platform,
      arch: process.arch,
      displays:
        typeof screen?.getAllDisplays === 'function'
          ? screen.getAllDisplays().map((display) => ({
              width: display.bounds.width,
              height: display.bounds.height,
              scalePercent: Math.round(display.scaleFactor * 100),
              displayFrequency: display.displayFrequency ?? 0
            }))
          : [],
      memoryRssMb: summary.memoryRssMb
    },
    runtime: {
      isSelfElevated: summary.isSelfElevated,
      leagueElevatedMismatch: summary.leagueElevatedMismatch,
      exclusiveFullscreenSuspected: summary.exclusiveFullscreenSuspected,
      connectionMode: summary.connectionMode,
      trackedWindowSummary: sanitizeDiagnosticText(summary.trackedWindowSummary),
      ocrEngineSummary: sanitizeDiagnosticText(summary.ocrEngineSummary),
      datasetSummary: sanitizeDiagnosticText(summary.datasetSummary),
      ...(summary.cnSkillTimelineSummary
        ? { cnSkillTimelineSummary: sanitizeDiagnosticText(summary.cnSkillTimelineSummary) }
        : {}),
      ...(extra.lcuStage1Summary
        ? { lcuStage1Summary: sanitizeDiagnosticText(extra.lcuStage1Summary) }
        : {}),
      ...(extra.experimentalWriteSummary
        ? { experimentalWriteSummary: sanitizeDiagnosticText(extra.experimentalWriteSummary) }
        : {})
    },
    ocrTelemetry: summary.ocrTelemetry,
    perfTelemetry: summary.perfTelemetry,
    preferences: safePrefs,
    logDirectory: summary.logDirPath,
    logsTruncated: true,
    recentLogs: lines.slice(-MAX_MEM_LINES).map((line) => sanitizeDiagnosticText(line))
  }
}
