import { getWin32 } from './win32Native'
import { runtime } from '../state/runtimeStore'
import { getActiveLeagueWindow } from './windowTracker'
import { buildAugmentClickRegions, containsPoint } from './augmentClickGeometry'

let timer: NodeJS.Timeout | null = null
let wasDown = false
let primed = false
function isLeagueForeground(): boolean {
  return process.platform !== 'win32' || Boolean(getActiveLeagueWindow()?.isForeground)
}
/** Polling only: no hooks, input injection, or game process memory access. */
export function syncAugmentClickObserver(): void {
  if (process.platform !== 'win32' || !runtime.gameState.cardSlots.length || !isLeagueForeground()) {
    if (timer) clearInterval(timer)
    timer = null
    wasDown = false
    primed = false
    return
  }
  if (timer) return
  timer = setInterval(() => {
    const api = getWin32(), bounds = runtime.lastTrackedPhysicalBounds
    if (!runtime.gameState.cardSlots.length || !isLeagueForeground()) {
      if (timer) clearInterval(timer)
      timer = null
      wasDown = false
      primed = false
      return
    }
    if (!api || !bounds) return
    const state = api.GetAsyncKeyState(1)
    const down = (state & 0x8000) !== 0
    if (!primed) { primed = true; wasDown = down; return }
    const clicked = !wasDown && (down || (state & 0x0001) !== 0)
    wasDown = down
    if (!clicked) return
    const point = { x: 0, y: 0 }
    if (!api.GetCursorPos(point)) return
    const x = point.x - bounds.x, y = point.y - bounds.y
    const count = runtime.gameState.offerTotalSlots ?? runtime.gameState.cardSlots[0]?.totalSlots ?? 3
    const regions = buildAugmentClickRegions(bounds.width, bounds.height, runtime.gameState.cardSlots, count)
    const reroll = regions.find(region => containsPoint(region.reroll, x, y))
    if (reroll) {
      runtime.pickTracker = { ...runtime.pickTracker, click: undefined, lastRerollClickAt: Date.now() }
      return
    }
    const region = regions.find(entry => containsPoint(entry.card, x, y))
    const card = runtime.gameState.cardSlots.find(slot => slot.slotIndex === region?.slotIndex)
    if (card) runtime.pickTracker = { ...runtime.pickTracker, click: { augmentId: card.augmentId, at: Date.now() } }
  }, 25)
  timer.unref()
}
