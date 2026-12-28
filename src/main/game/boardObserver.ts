import { getWin32 } from './win32Native'
import { getActiveLeagueWindow } from './windowTracker'
import { captureWin32RegionBgra } from '../ocr/win32ScreenCapture'
import { getCompiledIconTemplates } from '../ocr/iconFingerprintStore'
import { BoardConsensus, readBoard } from './scoreboard'
import { runtime, syncService, broadcastGameState } from '../state/runtimeStore'
import { recordPickPerceptionTransition } from './pickPerceptionStats'

let consensus = new BoardConsensus()
let attempts = 0
let tabHeld = false

export function isBoardTabHeld(): boolean {
  return tabHeld
}

export function resetBoardObservation(): void {
  consensus = new BoardConsensus()
  attempts = 0
  tabHeld = false
}

/**
 * Passive Tab scoreboard observer invoked from the existing HUD clock.
 *
 * - Read-only polling only (`GetAsyncKeyState(VK_TAB)` + GDI region capture).
 * - Passes `{ trackFullscreen: false }` to `captureWin32RegionBgra` so dark Tab frames never
 *   pollute the global `consecutiveBlackFrames` exclusive-fullscreen detector.
 */
export function observeBoard(): boolean {
  const state = runtime.gameState
  if (
    process.platform !== 'win32' ||
    runtime.simulatorActive ||
    state.connectionMode !== 'live-in-game' ||
    !state.myHeroId ||
    state.modeSupport?.status !== 'supported' ||
    !runtime.lastTrackedPhysicalBounds
  )
    return false

  const api = getWin32()
  if (!api || typeof api.GetAsyncKeyState !== 'function' || !(api.GetAsyncKeyState(9) & 0x8000)) {
    tabHeld = false
    if (attempts > 0) {
      consensus = new BoardConsensus()
      attempts = 0
    }
    return false
  }
  tabHeld = true

  const tracked = getActiveLeagueWindow('game')
  if (!tracked || tracked.kind !== 'game' || !tracked.isForeground) {
    resetBoardObservation()
    return false
  }

  const expected = [3, 7, 11, 15].filter((level) => state.currentLevel >= level).length
  const records = state.pickedAugments ?? []
  const alreadyVerified =
    !state.pendingAugmentConfirmation &&
    records.length >= Math.max(expected, state.pickRounds?.length ?? 0) &&
    records.every((record) => record.source === 'scoreboard' || record.source === 'user-confirmed')
  if (attempts >= 3 || alreadyVerified) return true

  attempts++
  const bundle = syncService.getBundle()
  const templates = getCompiledIconTemplates(bundle.augments).filter(
    (template) => !bundle.excludedAugmentIds?.includes(template.augmentId)
  )
  const stillHoldingTabInGame = (): boolean => {
    const win = getActiveLeagueWindow('game')
    return Boolean(
      win && win.kind === 'game' && win.isForeground && (api.GetAsyncKeyState(9) & 0x8000) !== 0
    )
  }

  const reading = readBoard(tracked.physicalBounds, state, templates, (rect) =>
    stillHoldingTabInGame() ? captureWin32RegionBgra(rect, { trackFullscreen: false }) : null
  )
  if (!stillHoldingTabInGame()) {
    resetBoardObservation()
    return false
  }

  const next = consensus.sample(state, reading, Date.now())
  if (next !== state) {
    runtime.gameState = next
    recordPickPerceptionTransition(state, next)
    broadcastGameState()
  }
  return true
}
