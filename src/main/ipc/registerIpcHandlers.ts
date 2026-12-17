import { registerDataAndGameplayIpc } from './registerDataAndGameIpc'
import { registerSystemAndPrefsIpc } from './registerSystemAndPrefsIpc'
import { registerCnStatsIpc } from './registerCnStatsIpc'
import { registerDiagnosticReportsIpc } from './registerDiagnosticReportsIpc'

export function registerIpcHandlers(): void {
  registerDataAndGameplayIpc()
  registerSystemAndPrefsIpc()
  registerCnStatsIpc()
  registerDiagnosticReportsIpc()
}
