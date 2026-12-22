import { checkWindowsElevationParity } from '../game/windowTracker'
import { getOcrDiagnosticStatus } from '../ocr/augmentOcr'
import { getWinrtOcrBackend } from '../ocr/winrtOcrAdapter'
import { isExclusiveFullscreenSuspected } from '../ocr/win32ScreenCapture'
import { cnStatsCollector, runtime, syncService } from '../state/runtimeStore'
import type { DiagnosticExtra } from './diagLogger'

export function collectDiagnosticExtra(): DiagnosticExtra {
  const elevation = checkWindowsElevationParity()
  const meta = syncService.getMeta()
  const bounds = runtime.lastTrackedDipBounds
  return {
    isSelfElevated: elevation.isSelfElevated,
    leagueElevatedMismatch: elevation.leagueElevatedMismatch,
    exclusiveFullscreenSuspected: isExclusiveFullscreenSuspected(),
    connectionMode: runtime.gameState.connectionMode,
    trackedWindowSummary: bounds
      ? `${runtime.gameState.targetWindowKind || 'game'} ${bounds.width}x${bounds.height} @(${bounds.x},${bounds.y})`
      : '未锁定游戏窗口',
    ocrEngineSummary: getOcrDiagnosticStatus(runtime.currentPrefs.ocrEngineMode),
    winrtOcrBackend: getWinrtOcrBackend(),
    datasetSummary: `${meta.patch} (${meta.modeLabel} · seq#${meta.seq} · ${meta.fromSource})`,
    cnSkillTimelineSummary: cnStatsCollector.getSkillTimelineDiagnostic(),
    prefs: runtime.currentPrefs
  }
}
