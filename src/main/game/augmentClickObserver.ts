import { computeGameAugmentCardBoxesForCount } from '@shared/layoutGeometry'
import { getWin32 } from './win32Native'
import { runtime } from '../state/runtimeStore'
import { isLeagueCurrentlyForeground } from '../window/windowManager'

let timer: NodeJS.Timeout | null = null
let wasDown = false
/** Polling only: no hooks, input injection, or game process memory access. */
export function syncAugmentClickObserver(): void {
  if (process.platform !== 'win32' || !runtime.gameState.cardSlots.length) {
    if (timer) clearInterval(timer)
    timer = null
    wasDown = false
    return
  }
  if (timer) return
  timer = setInterval(() => {
    const api = getWin32(), bounds = runtime.lastTrackedPhysicalBounds
    if (!api || !bounds || !runtime.gameState.cardSlots.length || !isLeagueCurrentlyForeground()) return
    const down = (api.GetAsyncKeyState(1) & 0x8000) !== 0
    const clicked = down && !wasDown
    wasDown = down
    if (!clicked) return
    const point = { x: 0, y: 0 }
    if (!api.GetCursorPos(point)) return
    const x = point.x - bounds.x, y = point.y - bounds.y
    const count = runtime.gameState.offerTotalSlots ?? runtime.gameState.cardSlots[0]?.totalSlots ?? 3
    const boxes = computeGameAugmentCardBoxesForCount(bounds.width, bounds.height, count)
    const inside = (rect: { x: number; y: number; width: number; height: number }): boolean =>
      x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height
    const box = boxes.find(box => inside(box.cardFrame) && !inside(box.rerollRect))
    const card = runtime.gameState.cardSlots.find(slot => slot.slotIndex === box?.slotIndex)
    if (card) runtime.pickTracker = { ...runtime.pickTracker, click: { augmentId: card.augmentId, at: Date.now() } }
  }, 60)
  timer.unref()
}
