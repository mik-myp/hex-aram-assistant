import { getWin32 } from './win32Native'
import { isBoardTabHeld } from './boardObserver'
import { runtime } from '../state/runtimeStore'
import { recordUsageAugment } from '../telemetry/usageTelemetry'
import { getActiveLeagueWindow } from './windowTracker'
import { buildAugmentClickRegions, containsPoint } from './augmentClickGeometry'
import {
  invalidatePendingClick,
  recordCardClick,
  REROLL_STALE_SLOT_WINDOW_MS
} from './augmentPickTracker'
import { CLICK_OFFER_GRACE_MS } from './midGameRecovery'

let timer: NodeJS.Timeout | null = null
let observedBoundsKey = ''
let wasDown = false
let primed = false
let clickRescanTimer: NodeJS.Timeout | null = null
let rescanOffer: (() => Promise<void>) | undefined
function clearClickRescan(): void {
  if (clickRescanTimer) clearTimeout(clickRescanTimer)
  clickRescanTimer = null
}
function scheduleClickRescan(shouldRescan: () => boolean): void {
  clickRescanTimer = setTimeout(() => {
    clickRescanTimer = null
    if (shouldRescan()) void rescanOffer?.().catch(() => {})
  }, CLICK_OFFER_GRACE_MS + 10)
  clickRescanTimer.unref()
}
function isLeagueForeground(): boolean {
  return process.platform !== 'win32' || Boolean(getActiveLeagueWindow()?.isForeground)
}
function boundsKey(): string {
  const b = runtime.lastTrackedPhysicalBounds
  return b ? `${b.x}|${b.y}|${b.width}|${b.height}` : ''
}
/** Polling only: no hooks, input injection, or game process memory access. */
export function syncAugmentClickObserver(onClickRescan?: () => Promise<void>): void {
  if (onClickRescan) rescanOffer = onClickRescan
  if (
    process.platform !== 'win32' ||
    !runtime.gameState.cardSlots.length ||
    !isLeagueForeground()
  ) {
    clearClickRescan()
    if (timer) clearInterval(timer)
    timer = null
    observedBoundsKey = ''
    wasDown = false
    primed = false
    return
  }
  const currentBoundsKey = boundsKey()
  if (timer && observedBoundsKey && currentBoundsKey && observedBoundsKey !== currentBoundsKey) {
    // Window moved or resized under an active offer: discard stale click geometry.
    runtime.pickTracker = invalidatePendingClick(runtime.pickTracker)
    clearClickRescan()
    observedBoundsKey = currentBoundsKey
    wasDown = false
    primed = false
    return
  }
  if (timer) return
  observedBoundsKey = currentBoundsKey
  timer = setInterval(() => {
    const api = getWin32(),
      bounds = runtime.lastTrackedPhysicalBounds
    if (!runtime.gameState.cardSlots.length || !isLeagueForeground()) {
      runtime.pickTracker = invalidatePendingClick(runtime.pickTracker)
      clearClickRescan()
      if (timer) clearInterval(timer)
      timer = null
      observedBoundsKey = ''
      wasDown = false
      primed = false
      return
    }
    if (!api || !bounds) return
    const nextBoundsKey = boundsKey()
    if (observedBoundsKey && nextBoundsKey !== observedBoundsKey) {
      runtime.pickTracker = invalidatePendingClick(runtime.pickTracker)
      clearClickRescan()
      observedBoundsKey = nextBoundsKey
      wasDown = false
      primed = false
      return
    }
    // Never record a card click while Tab scoreboard is held over the augment cards.
    if (isBoardTabHeld()) {
      wasDown = false
      primed = false
      return
    }
    const state = api.GetAsyncKeyState(1)
    const down = (state & 0x8000) !== 0
    if (!primed) {
      primed = true
      wasDown = down
      return
    }
    const clicked = !wasDown && (down || (state & 0x0001) !== 0)
    wasDown = down
    if (!clicked) return
    const point = { x: 0, y: 0 }
    if (!api.GetCursorPos(point)) return
    const x = point.x - bounds.x,
      y = point.y - bounds.y
    const count =
      runtime.gameState.offerTotalSlots ?? runtime.gameState.cardSlots[0]?.totalSlots ?? 3
    const regions = buildAugmentClickRegions(
      bounds.width,
      bounds.height,
      runtime.gameState.cardSlots,
      count
    )
    const reroll = regions.find((region) => containsPoint(region.reroll, x, y))
    const now = Date.now()
    if (reroll) {
      // 0-reroll hazard guard: once a slot's personal reroll has already been consumed and replaced
      // in this offer, clicking the empty/disabled dice area must not poison the slot.
      if (runtime.pickTracker.consumedRerollSlots?.includes(reroll.slotIndex)) {
        return
      }
      clearClickRescan()
      if (!runtime.simulatorActive) recordUsageAugment('rerollCount')
      const slotCard = runtime.gameState.cardSlots.find(
        (slot) => slot.slotIndex === reroll.slotIndex
      )
      const offerId = runtime.pickTracker.offerId
      runtime.pickTracker = {
        ...runtime.pickTracker,
        click: undefined,
        clickDisrupted: false,
        lastRerollClickAt: now,
        lastRerollOfferId: offerId,
        rerolledSlots: {
          ...runtime.pickTracker.rerolledSlots,
          ...(slotCard ? { [reroll.slotIndex]: { oldAugmentId: slotCard.augmentId, at: now } } : {})
        }
      }
      if (slotCard) {
        const rerollSlotIndex = reroll.slotIndex
        const rerollEvidence = { oldAugmentId: slotCard.augmentId, at: now }
        scheduleClickRescan(() => {
          const stale = runtime.pickTracker.rerolledSlots?.[rerollSlotIndex]
          return (
            runtime.pickTracker.offerId === offerId &&
            stale?.oldAugmentId === rerollEvidence.oldAugmentId &&
            stale.at === rerollEvidence.at &&
            runtime.gameState.cardSlots.length > 0 &&
            isLeagueForeground()
          )
        })
      }
      return
    }
    const region = regions.find((entry) => containsPoint(entry.card, x, y))
    const card = runtime.gameState.cardSlots.find((slot) => slot.slotIndex === region?.slotIndex)
    if (card) {
      const stale = runtime.pickTracker.rerolledSlots?.[card.slotIndex]
      const blocked =
        stale &&
        stale.oldAugmentId === card.augmentId &&
        now >= stale.at &&
        now - stale.at <= REROLL_STALE_SLOT_WINDOW_MS
      runtime.pickTracker = blocked
        ? { ...runtime.pickTracker, click: undefined }
        : recordCardClick(runtime.pickTracker, card.augmentId, now, card.slotIndex)
      clearClickRescan()
      if (!blocked) {
        const click = runtime.pickTracker.click
        scheduleClickRescan(
          () =>
            runtime.pickTracker.click === click &&
            runtime.gameState.cardSlots.length > 0 &&
            isLeagueForeground()
        )
      }
    }
  }, 25)
  timer.unref()
}
