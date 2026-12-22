import { ipcMain } from 'electron'
import { cnStatsCollector, runtime, savePrefsToDisk, syncService } from '../state/runtimeStore'
import type { CnStatsStatus } from '@shared/cnStatsTypes'

function status(): CnStatsStatus {
  return {
    canFlush: cnStatsCollector.canFlush(),
    totalContributedMatches: cnStatsCollector.state.value.totalContributedMatches,
    lastPreviewMatch: cnStatsCollector.state.value.lastPreviewMatch,
    ...syncService.getCnOverlayStatus()
  }
}
export function registerCnStatsIpc(): void {
  ipcMain.handle('cn-stats:flush-now', () => cnStatsCollector.triggerManualFlush())
  ipcMain.handle('cn-stats:get-status', () => status())
  ipcMain.handle('cn-stats:clear', async () => {
    if (runtime.currentPrefs.enableCnStatsContribution)
      await savePrefsToDisk({ enableCnStatsContribution: false })
    await cnStatsCollector.clear()
    return status()
  })
}
