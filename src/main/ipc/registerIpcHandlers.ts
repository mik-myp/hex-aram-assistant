import { registerDataAndGameplayIpc } from './registerDataAndGameIpc'
import { registerSystemAndPrefsIpc } from './registerSystemAndPrefsIpc'
import { registerCnStatsIpc } from './registerCnStatsIpc'

export function registerIpcHandlers(): void {
  registerDataAndGameplayIpc()
  registerSystemAndPrefsIpc()
  registerCnStatsIpc()
}
