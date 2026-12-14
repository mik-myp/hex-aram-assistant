import { runtime, syncService } from '../state/runtimeStore'
import { lcuReadOnlyGet } from '../game/lcuReadOnly'
import { hasActiveGameWindow } from '../game/windowTracker'
import { logDiag } from '../logger/diagLogger'
import { readLocalMatchHistory, reconcileLocalMatchHistory } from './matchHistoryStore'
import { MatchHistoryReconciler } from './matchHistoryReconciler'

export const matchHistoryReconciler = new MatchHistoryReconciler({
  read: (credentials, path) => lcuReadOnlyGet(credentials, path,
    path === '/lol-end-of-game/v1/eog-stats-block' ? 4000 : 12_000),
  getBundle: () => syncService.getBundle(),
  reconcile: reconcileLocalMatchHistory,
  hasUnverifiedRecords: async () => (await readLocalMatchHistory()).some(record =>
    record.verifiedByLcu !== true || record.result === 'unknown'),
  isBlocked: () => runtime.isQuitting || runtime.latestLive?.inGame === true ||
    runtime.gameState.connectionMode === 'live-in-game' || process.platform === 'win32' && hasActiveGameWindow(),
  onReconciled: () => {
    for (const win of [runtime.mainWindow, runtime.hudWindow]) {
      if (win && !win.isDestroyed() && !win.webContents.isDestroyed()) {
        try { win.webContents.send('history:updated') }
        catch { logDiag('HISTORY', 'History notification skipped during window teardown') }
      }
    }
  },
  log: message => logDiag('HISTORY', message)
})
