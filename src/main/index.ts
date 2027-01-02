import { app, Menu, powerMonitor, session } from 'electron'
import { ReadOnlyLcuWatcher } from './game/lcuWatcher'
import { ReadOnlyLiveWatcher } from './game/liveWatcher'
import { readGameflowMode } from './game/modeProbe'
import {
  recomputeRealGameState,
  onInternalLiveTick,
  tickSpatialVisionAndCursor,
  triggerManualHudOcr
} from './game/visionLoop'
import { startLeagueWindowTracker, stopLeagueWindowTracker } from './game/windowTracker'
import { registerIpcHandlers } from './ipc/registerIpcHandlers'
import {
  buildSanitizedDiagnosticBundle,
  logDiag,
  startPerfDisplayTracking
} from './logger/diagLogger'
import { collectDiagnosticExtra } from './logger/runtimeDiagnosticContext'
import { perfTelemetry, setPerfReadinessListener } from './logger/perfTelemetry'
import {
  initUsageTelemetry,
  onUsageTelemetryLiveMatchEnded,
  onUsageTelemetryPhase,
  stopUsageTelemetry,
  suspendUsageTelemetry
} from './telemetry/usageTelemetry'
import { setOcrReadinessListener } from './ocr/ocrTelemetry'
import { releaseLcuAgent } from './game/lcuReadOnly'
import { releaseExperimentalWriteAgent } from './game/lcuExperimentalWrite'
import { releaseCaptureBuffers } from './ocr/win32ScreenCapture'
let stopPerfDisplayTracking = (): void => {}
import { terminateOcrWorker } from './ocr/augmentOcr'
import { healMissingIconFingerprints, initIconFingerprintStore } from './ocr/iconFingerprintStore'
import { registerGlobalShortcuts, stopGlobalShortcuts } from './shortcuts/shortcutManager'
import {
  broadcastCatalogUpdated,
  broadcastGameState,
  cnStatsCollector,
  diagnosticReports,
  experimentalController,
  initCnStats,
  isInActiveMatchOrChampSelect,
  loadSettingsAndPrefs,
  notifyDiagnosticsReadinessChanged,
  postMatchAugmentAuditor,
  registerDiagnosticsBundleBuilder,
  registerHudBoundsSyncTrigger,
  runtime,
  syncService,
  updateService
} from './state/runtimeStore'
import {
  clearHudIdleDestroyTimer,
  createMainWindow,
  createSystemTray,
  recoverCrashedWindow,
  showMainWindow,
  syncHudBoundsToLeagueWindow,
  toggleSpatialHud
} from './window/windowManager'
import {
  CrashRateWindow,
  formatProcessExitCode,
  GPU_CRASH_LOOP_THRESHOLD,
  GPU_CRASH_LOOP_WINDOW_MS,
  isRecentGpuCrash,
  persistGpuSoftwareFallback,
  RENDERER_SOFTWARE_FALLBACK_THRESHOLD,
  RENDERER_SOFTWARE_FALLBACK_WINDOW_MS,
  shouldEnableGpuSoftwareFallback,
  shouldReportRendererGone
} from './window/gpuFallbackGuard'

// Trim Chromium Spare Renderer (~60 MB) while keeping enough V8 headroom for seed bundle + OCR fallback.
// On Windows elevated (requireAdministrator) and portable sessions, Chromium's AppContainer Utility/Network
// sandbox and RendererCodeIntegrity can fail with ERROR_ACCESS_DENIED (5) or STATUS_BREAKPOINT (0x80000003)
// when third-party IME/AV/WeGame/overlay hooks touch unsigned child processes.
const disabledChromiumFeatures = [
  'SpareRendererForSitePerProcess',
  'BackForwardCache',
  'CalculateNativeWinOcclusion',
  ...(process.platform === 'win32' ? ['NetworkServiceSandbox', 'RendererCodeIntegrity'] : [])
]
app.commandLine.appendSwitch('disable-features', disabledChromiumFeatures.join(','))
app.commandLine.appendSwitch('renderer-process-limit', '2')
app.commandLine.appendSwitch('js-flags', '--max-old-space-size=384')
// HexBuddy runs elevated (requireAdministrator) to avoid UIPI HUD occlusion over LOL/WeGame.
// On Windows, Chromium's GPU AppContainer sandbox fails with SBOX_ERROR_CREATE_PROCESS (18)
// when an elevated binary lives under user-private folders (e.g. Desktop) or built-in Admin accounts,
// causing an immediate fatal "GPU process isn't usable. Goodbye." crash on launch.
let gpuSoftwareFallbackActive = false
if (process.platform === 'win32') {
  app.commandLine.appendSwitch('disable-gpu-sandbox')
  try {
    if (shouldEnableGpuSoftwareFallback(app.getPath('userData'), app.getVersion())) {
      app.disableHardwareAcceleration()
      app.commandLine.appendSwitch('disable-gpu-compositing')
      gpuSoftwareFallbackActive = true
    }
  } catch {
    // ignore pre-ready userData probe failure
  }
}
const gpuCrashWindow = new CrashRateWindow(GPU_CRASH_LOOP_THRESHOLD, GPU_CRASH_LOOP_WINDOW_MS)
const rendererCrashWindow = new CrashRateWindow(
  RENDERER_SOFTWARE_FALLBACK_THRESHOLD,
  RENDERER_SOFTWARE_FALLBACK_WINDOW_MS
)
let gpuFallbackPersistedThisRun = false
let lastGpuCrashAt: number | null = null

// Prevent fatal crash dialogs on edge-case OS/driver/LCU transient errors
process.on('uncaughtException', (err) => {
  const msg = err instanceof Error ? err.stack || err.message : String(err)
  logDiag('FATAL-GUARD', `uncaughtException: ${msg.slice(0, 500)}`)
  diagnosticReports.capture('uncaught-exception', err)
  console.error('[HexBuddy] Uncaught exception guarded:', err)
})

process.on('unhandledRejection', (reason) => {
  const msg = reason instanceof Error ? reason.stack || reason.message : String(reason)
  logDiag('FATAL-GUARD', `unhandledRejection: ${msg.slice(0, 500)}`)
  diagnosticReports.capture('unhandled-rejection', reason)
  console.error('[HexBuddy] Unhandled rejection guarded:', reason)
})

function markCleanProcessExit(triggerQuit = false): void {
  runtime.isQuitting = true
  diagnosticReports.stop()
  if (triggerQuit) app.quit()
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP'] as const) {
  process.on(signal, () => markCleanProcessExit(true))
}
process.on('exit', () => {
  diagnosticReports.stop()
})

const gotSingleInstanceLock = app.requestSingleInstanceLock()
if (!gotSingleInstanceLock) {
  runtime.isQuitting = true
  app.quit()
} else {
  app.on('second-instance', () => {
    showMainWindow()
  })

  app.whenReady().then(async () => {
    stopPerfDisplayTracking = startPerfDisplayTracking()
    if (process.platform !== 'darwin') {
      Menu.setApplicationMenu(null)
    }

    if (!process.env.ELECTRON_RENDERER_URL) {
      session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
        if (details.url.startsWith('file://')) {
          callback({
            responseHeaders: {
              ...details.responseHeaders,
              'Content-Security-Policy': [
                "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; font-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'"
              ]
            }
          })
          return
        }
        callback({ responseHeaders: details.responseHeaders })
      })
    }

    registerDiagnosticsBundleBuilder(() => buildSanitizedDiagnosticBundle(collectDiagnosticExtra()))
    registerHudBoundsSyncTrigger(() => syncHudBoundsToLeagueWindow())
    await loadSettingsAndPrefs()
    await initCnStats()
    void initUsageTelemetry()
    await syncService.init()
    await initIconFingerprintStore()
    await diagnosticReports
      .init()
      .catch(() =>
        logDiag(
          'DIAGNOSTICS',
          'Local diagnostic queue unavailable; automatic reports remain paused'
        )
      )
    registerIpcHandlers()
    setPerfReadinessListener(notifyDiagnosticsReadinessChanged)
    setOcrReadinessListener(notifyDiagnosticsReadinessChanged)
    createSystemTray(() => {
      triggerManualHudOcr().catch(() =>
        logDiag('OCR', 'Manual recognition unavailable; see current mode status')
      )
    })

    const startedHidden = process.argv.includes('--hidden')
    logDiag(
      'BOOT',
      `HexBuddy v${app.getVersion()} ready (hidden=${startedHidden}${gpuSoftwareFallbackActive ? ' gpu=software-fallback' : ''})`
    )
    if (!startedHidden) {
      createMainWindow()
    }

    registerGlobalShortcuts({
      onToggleHud: () => toggleSpatialHud(undefined, true),
      onManualOcr: () => triggerManualHudOcr()
    })
    void diagnosticReports.refreshNow?.()

    runtime.lcuWatcher = new ReadOnlyLcuWatcher(
      (snap) => {
        runtime.latestLcu = snap
        experimentalController.onChampSelectUpdate(snap)
        recomputeRealGameState()
      },
      (phase, credentials) => {
        runtime.latestLcuCredentials = credentials
        const nextConnected = Boolean(credentials)
        if (runtime.lcuClientConnected !== nextConnected) {
          runtime.lcuClientConnected = nextConnected
          if (!nextConnected) syncService.resetLcuCatalogHealState()
          if (runtime.gameState.lcuClientConnected !== nextConnected) {
            runtime.gameState = {
              ...runtime.gameState,
              lcuClientConnected: nextConnected,
              lastUpdatedAt: Date.now()
            }
            broadcastGameState()
          }
        }
        experimentalController.onPhase(phase, credentials)
        if (
          credentials &&
          phase !== 'InProgress' &&
          phase !== 'GameStart' &&
          phase !== 'Reconnect'
        ) {
          void syncService
            .healCatalogFromLcu(credentials)
            .then((summary) => {
              if (!summary) return
              if (summary.changed) {
                logDiag(
                  'LCU-CATALOG',
                  `healed heroes=${summary.healedHeroes} items=${summary.healedItems} augments=${summary.healedAugments} perks=${summary.perksCount}/${summary.perkStylesCount}`
                )
                broadcastCatalogUpdated()
              }
            })
            .catch(() => {})
        }
        cnStatsCollector.onPhase(phase, credentials)
        postMatchAugmentAuditor.onPhase(phase, credentials)
        onUsageTelemetryPhase(phase)
        diagnosticReports.suspendIfBlocked()
        if (cnStatsCollector.canSync()) void syncService.refreshCnStats()
        else syncService.suspendCnStats()
      },
      (readyCheck, credentials) => {
        experimentalController.onReadyCheckUpdate(readyCheck, credentials)
      },
      (itemSetsPayload, credentials) => {
        experimentalController.onItemSetsChanged(itemSetsPayload, credentials)
      }
    )
    runtime.liveWatcher = new ReadOnlyLiveWatcher(
      () => syncService.getBundle().heroes,
      (snap) => {
        if (snap?.inGame) {
          cnStatsCollector.suspend()
          postMatchAugmentAuditor.suspend()
          suspendUsageTelemetry()
          syncService.suspendCnStats()
        }
        if (snap?.gameEnded) {
          postMatchAugmentAuditor.onLiveMatchEnded()
          onUsageTelemetryLiveMatchEnded()
        }
        runtime.latestLive = snap
        recomputeRealGameState()
        diagnosticReports.suspendIfBlocked()
      },
      readGameflowMode,
      onInternalLiveTick,
      () => runtime.hudShoppingDrawerOpen,
      () => syncService.getBundle().items
    )

    startLeagueWindowTracker()
    runtime.lcuWatcher.start()
    runtime.liveWatcher.start()

    runtime.hudLoopTimer = setInterval(() => {
      diagnosticReports.suspendIfBlocked()
      tickSpatialVisionAndCursor().catch(() => {})
    }, 300)

    if (runtime.currentPrefs.autoSyncDataOnBoot !== false) {
      setTimeout(() => {
        if (!isInActiveMatchOrChampSelect()) {
          syncService
            .checkAndSync(false)
            .then(() =>
              healMissingIconFingerprints(
                syncService.getBundle().augments,
                syncService.getBackgroundSyncSignal()
              )
            )
            .catch(() => {})
        }
      }, 1500)
    }

    updateService.onStateChanged((st) => {
      for (const win of [runtime.mainWindow, runtime.hudWindow]) {
        if (win && !win.isDestroyed()) {
          win.webContents.send('updater:state-updated', st)
        }
      }
    })

    setTimeout(() => {
      if (!isInActiveMatchOrChampSelect()) {
        updateService.checkForUpdates().catch(() => {})
      }
    }, 2500)

    app.on('activate', () => {
      showMainWindow()
    })

    powerMonitor.on('shutdown', () => {
      markCleanProcessExit()
    })
    powerMonitor.on('suspend', () => {
      diagnosticReports.suspendMarker()
    })
    powerMonitor.on('resume', () => {
      diagnosticReports.resumeMarker()
    })
  })
}

app.on('before-quit', () => {
  markCleanProcessExit()
})

const WM_QUERYENDSESSION = 0x0011
const WM_ENDSESSION = 0x0016

app.on('browser-window-created', (_, win) => {
  win.on('session-end', () => {
    markCleanProcessExit()
  })
  if (process.platform === 'win32' && typeof win.hookWindowMessage === 'function') {
    win.hookWindowMessage(WM_QUERYENDSESSION, () => markCleanProcessExit())
    win.hookWindowMessage(WM_ENDSESSION, () => markCleanProcessExit())
  }
})

app.on('child-process-gone', (_, details) => {
  if (runtime.isQuitting || details.reason === 'clean-exit') return
  const exitLabel = formatProcessExitCode(details.exitCode)
  logDiag('CHILD-PROCESS', `type=${details.type} reason=${details.reason} exitCode=${exitLabel}`)
  const isGpuOrBreakpointUtility =
    details.type === 'GPU' || (details.type === 'Utility' && exitLabel === '0x80000003')
  if (details.type === 'GPU') {
    lastGpuCrashAt = Date.now()
  }
  if (
    process.platform === 'win32' &&
    isGpuOrBreakpointUtility &&
    !gpuSoftwareFallbackActive &&
    !gpuFallbackPersistedThisRun &&
    gpuCrashWindow.record().reachedThreshold
  ) {
    gpuFallbackPersistedThisRun = true
    try {
      if (
        persistGpuSoftwareFallback(
          app.getPath('userData'),
          app.getVersion(),
          `${details.type}:${details.reason}:${exitLabel}`
        )
      ) {
        logDiag(
          'GPU-FALLBACK',
          `Persisted software-rendering fallback after repeated ${details.type} crashes`
        )
      }
    } catch {
      // ignore best-effort persistence error
    }
  }
})

app.on('web-contents-created', (_, contents) => {
  contents.on('render-process-gone', (_, details) => {
    if (
      runtime.isQuitting ||
      details.reason === 'clean-exit' ||
      ![runtime.mainWindow?.webContents, runtime.hudWindow?.webContents].includes(contents)
    )
      return
    const target = contents === runtime.hudWindow?.webContents ? 'hud' : 'main'
    const exitLabel = formatProcessExitCode(details.exitCode)
    const recentGpuCrash = isRecentGpuCrash(lastGpuCrashAt)
    logDiag(
      'RENDERER',
      `render-process-gone target=${target} reason=${details.reason} exitCode=${exitLabel} gpuCrashRecent=${recentGpuCrash}`
    )
    if (!shouldReportRendererGone(details.reason)) {
      return
    }
    const isBreakpointCrash = exitLabel === '0x80000003'
    if (
      process.platform === 'win32' &&
      !gpuSoftwareFallbackActive &&
      !gpuFallbackPersistedThisRun &&
      (recentGpuCrash || isBreakpointCrash || rendererCrashWindow.record().reachedThreshold)
    ) {
      gpuFallbackPersistedThisRun = true
      try {
        const fallbackReason = recentGpuCrash
          ? `gpu-cascade-${target}:${details.reason}:${exitLabel}`
          : `renderer-${target}:${details.reason}:${exitLabel}`
        if (persistGpuSoftwareFallback(app.getPath('userData'), app.getVersion(), fallbackReason)) {
          logDiag(
            'GPU-FALLBACK',
            `Persisted software-rendering fallback after ${recentGpuCrash ? 'GPU-cascade ' : isBreakpointCrash ? 'breakpoint ' : 'repeated '}${target} renderer crash`
          )
        }
      } catch {
        // ignore best-effort persistence error
      }
    }
    diagnosticReports.capture('renderer-crash', `${target}:${details.reason} (exit=${exitLabel})`)
    recoverCrashedWindow(target)
  })
})

app.on('window-all-closed', () => {
  if (runtime.isQuitting && process.platform !== 'darwin') {
    app.quit()
  }
})

let finalizedQuit = false
app.on('will-quit', (event) => {
  if (finalizedQuit) return
  event.preventDefault()
  finalizedQuit = true
  markCleanProcessExit()
  stopGlobalShortcuts()
  clearHudIdleDestroyTimer()
  if (runtime.hudLoopTimer) clearInterval(runtime.hudLoopTimer)
  stopLeagueWindowTracker()
  experimentalController.stop()
  runtime.lcuWatcher?.stop()
  cnStatsCollector.stop()
  postMatchAugmentAuditor.stop()
  stopUsageTelemetry()
  syncService.suspendCnStats()
  runtime.liveWatcher?.stop()
  releaseLcuAgent()
  releaseExperimentalWriteAgent()
  releaseCaptureBuffers()
  stopPerfDisplayTracking()
  perfTelemetry.setActive(false)
  runtime.tray?.destroy()
  void Promise.race([
    terminateOcrWorker().catch(() => {}),
    new Promise<void>((resolve) => setTimeout(resolve, 1500))
  ]).finally(() => {
    app.quit()
  })
})
