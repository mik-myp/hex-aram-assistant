import { ipcMain } from 'electron'
import type { BenchSnipeTargetKind } from '@shared/types'
import { experimentalController } from '../state/runtimeStore'
import { recordUsageHud } from '../telemetry/usageTelemetry'

export function registerExperimentalIpc(): void {
  ipcMain.handle('exp:apply-recommended-spells', () =>
    experimentalController.applyRecommendedSpells()
  )
  ipcMain.handle('exp:sync-item-sets', () => experimentalController.syncCurrentHeroItemSets())
  ipcMain.handle('exp:clear-item-sets', () => experimentalController.clearItemSets())
  ipcMain.handle('exp:manual-bench-swap', (_, heroId: unknown) => {
    recordUsageHud('benchQuickSwapCount')
    return experimentalController.manualBenchSwap(typeof heroId === 'string' ? heroId : '')
  })
  ipcMain.handle('exp:start-bench-snipe', (_, heroId: unknown, targetKind: unknown) => {
    recordUsageHud('benchSnipeStartCount')
    const safeKind: BenchSnipeTargetKind = targetKind === 'waiting' ? 'waiting' : 'ally'
    return experimentalController.startSingleTargetSnipe(
      typeof heroId === 'string' ? heroId : '',
      safeKind
    )
  })
  ipcMain.handle('exp:cancel-bench-snipe', () => experimentalController.cancelSnipeTask())
  ipcMain.handle('exp:skip-auto-accept', () => experimentalController.skipPendingAutoAccept())
  ipcMain.handle('exp:cancel-auto-play-again', () =>
    experimentalController.cancelPendingAutoPlayAgain()
  )
}
