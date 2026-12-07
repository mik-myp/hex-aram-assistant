import { registerDataAndGameplayIpc } from './registerDataAndGameIpc'
import { registerSystemAndPrefsIpc } from './registerSystemAndPrefsIpc'
import { registerCnStatsIpc } from './registerCnStatsIpc'
import { registerShareIpc } from './registerShareIpc'

export function registerIpcHandlers(): void {
  registerDataAndGameplayIpc()
  registerSystemAndPrefsIpc()
  registerCnStatsIpc()
  registerShareIpc()
}
