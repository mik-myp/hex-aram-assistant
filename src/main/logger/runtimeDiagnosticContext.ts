import { isExperimentalWriteMasterActive } from '@shared/experimentalTypes'
import { checkWindowsElevationParity } from '../game/windowTracker'
import { getOcrDiagnosticStatus } from '../ocr/augmentOcr'
import { getWinrtOcrBackend } from '../ocr/winrtOcrAdapter'
import { isExclusiveFullscreenSuspected } from '../ocr/win32ScreenCapture'
import { cnStatsCollector, runtime, syncService } from '../state/runtimeStore'
import type { DiagnosticExtra } from './diagLogger'

function summarizeExperimentalWriteState(): string {
  const exp = runtime.currentPrefs.experimentalClientWrite
  if (!isExperimentalWriteMasterActive(exp) || !exp) {
    return '关闭（100% 纯只读模式）'
  }
  const enabledFlags = [
    exp.enableSpellSync
      ? `L1技能(${exp.flashSlot},auto=${exp.autoSyncSpellsOnHeroChange ? 1 : 0})`
      : '',
    exp.enableItemSets
      ? `L1商店装(auto=${exp.autoSyncItemSetsOnHeroChange ? 1 : 0},order=${exp.focusItemSetByDefault ? 'hexbuddy' : 'wegame'})`
      : '',
    exp.enableAutoAccept ? `L2自动接受(${exp.autoAcceptDelayMs}ms)` : '',
    exp.enableAutoSkipHonor ? 'L2跳赞誉' : '',
    exp.enableAutoPlayAgain ? `L2自动回房(${exp.autoPlayAgainDelayMs}ms)` : '',
    exp.enableBenchInstantSwap && exp.benchInstantSwapAcknowledged ? 'L3手动CD直换' : '',
    exp.enableBenchAutoSnipe && exp.benchAutoSnipeAcknowledged
      ? `L3单目标自动抢(${exp.benchAutoSnipeDelayMs}ms/${exp.benchAutoSnipeTimeoutSec}s)`
      : ''
  ].filter(Boolean)
  return enabledFlags.length > 0
    ? `已开启（用户知情确认）：${enabledFlags.join(' · ')}`
    : '总开关已开（未启用子功能）'
}

function summarizeLcuStage1State(): string {
  const heal =
    typeof syncService.getLcuCatalogHealSummary === 'function'
      ? syncService.getLcuCatalogHealSummary()
      : null
  const healText = heal
    ? `本地自愈 heroes=+${heal.healedHeroes} items=+${heal.healedItems} augments=+${heal.healedAugments} perks=${heal.perksCount}/${heal.perkStylesCount}`
    : '本地自愈=未触发'
  const zoom = runtime.gameState.clientZoomScale
  const subsetCount = runtime.gameState.subsetHeroIds?.length ?? 0
  return `${healText} | zoom=${zoom ?? 'unknown'} | subsetCards=${subsetCount}`
}

export function collectDiagnosticExtra(): DiagnosticExtra {
  const elevation = checkWindowsElevationParity()
  const meta = syncService.getMeta()
  const bounds = runtime.lastTrackedDipBounds
  const boundsText = bounds
    ? `${runtime.gameState.targetWindowKind || 'game'} ${bounds.width}x${bounds.height} @(${bounds.x},${bounds.y})`
    : '未锁定游戏窗口'
  return {
    isSelfElevated: elevation.isSelfElevated,
    leagueElevatedMismatch: elevation.leagueElevatedMismatch,
    ...(elevation.win32NativeError ? { win32NativeError: elevation.win32NativeError } : {}),
    exclusiveFullscreenSuspected: isExclusiveFullscreenSuspected(),
    connectionMode: runtime.gameState.connectionMode,
    trackedWindowSummary: elevation.win32NativeError
      ? `Win32原生模块异常(${elevation.win32NativeError}) | ${bounds ? `降级主屏 ${boundsText}` : boundsText}`
      : boundsText,
    ocrEngineSummary: getOcrDiagnosticStatus('auto'),
    winrtOcrBackend: getWinrtOcrBackend(),
    datasetSummary: `${meta.patch} (${meta.modeLabel} · seq#${meta.seq} · ${meta.fromSource})`,
    cnSkillTimelineSummary: cnStatsCollector.getSkillTimelineDiagnostic(),
    lcuStage1Summary: summarizeLcuStage1State(),
    experimentalWriteSummary: summarizeExperimentalWriteState(),
    prefs: runtime.currentPrefs
  }
}
