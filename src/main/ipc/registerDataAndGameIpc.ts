import { confirmLiveAugmentPick, addManualPickedAugment, replaceLiveAugmentPick, removeLiveAugmentPick, skipLiveAugmentConfirmation } from '../game/liveAugmentActions'
import { ipcMain, screen } from 'electron'
import type { AugmentOfferSlotIndex } from '@shared/types'
import { computeLocalTacticalAdvice } from '../ai/tacticalEngine'
import {
  clearLocalMatchHistory,
  getLocalMatchHistorySummary
} from '../data/matchHistoryStore'
import {
  buildAugmentReverseDetail,
  buildHeroDetailGuide,
  computeBenchSuggestions
} from '../data/synergyEngine'
import { createSimulatorScene, makeDefaultCardSlots } from '../game/mockSimulator'
import { observeAugmentOffer, selectionToken } from '../game/augmentSelection'
import { pickSimulatorAugment, selectBuildArchetype, updateSimulatorState } from '../game/gameplayActions'
import { recomputeRealGameState, triggerManualHudOcr } from '../game/visionLoop'
import { modeRestriction } from '@shared/gameMode'
import {
  recognizeAugmentsFromDataUrl
} from '../ocr/augmentOcr'
import { healMissingIconFingerprints } from '../ocr/iconFingerprintStore'
import {
  broadcastCatalogUpdated,
  broadcastGameState,
  buildSlimHudCatalogs,
  runtime,
  syncService,
  updateService
} from '../state/runtimeStore'
import { normalizeIntegerBounds } from '../window/hudBoundsSync'
import { toggleSpatialHud } from '../window/windowManager'

import { confirmCurrentMayhemMode } from '../game/manualModeConfirmation'

const VALID_SIM_SCENES = new Set(['off', 'champ-select', 'level-7-pick', 'fountain-buy'])

export function registerDataAndGameplayIpc(): void {
  ipcMain.handle('game:confirm-live-augment', (_, id: string, offerId: string) => confirmLiveAugmentPick(id, offerId))
  ipcMain.handle('game:add-live-augment', (_, id: string) => addManualPickedAugment(id))
  ipcMain.handle('game:replace-live-augment', (_, oldId: string, newId: string) => replaceLiveAugmentPick(oldId, newId))
  ipcMain.handle('game:remove-live-augment', (_, id: string) => removeLiveAugmentPick(id))
  ipcMain.handle('game:skip-live-confirmation', (_, offerId: string) => skipLiveAugmentConfirmation(offerId))
  ipcMain.handle('game:confirm-mayhem-mode', () => confirmCurrentMayhemMode())
  ipcMain.handle('data:get-bootstrap', () => {
    const bundle = syncService.getBundle()
    return {
      meta: bundle.meta,
      heroes: bundle.heroes,
      augments: bundle.augments,
      items: bundle.items,
      gameState: runtime.gameState,
      settings: runtime.currentSettings,
      prefs: runtime.currentPrefs,
      shortcutStatus: runtime.shortcutStatus,
      updateState: updateService.getState()
    }
  })

  ipcMain.handle('data:get-hud-bootstrap', () => {
    const bundle = syncService.getBundle()
    return {
      ...buildSlimHudCatalogs(bundle),
      gameState: runtime.gameState,
      prefs: runtime.currentPrefs
    }
  })

  ipcMain.handle('data:get-hero-guide', (_, heroId: string) =>
    buildHeroDetailGuide(syncService.getBundle(), heroId)
  )
  ipcMain.handle('data:get-augment-reverse', (_, augmentId: string) =>
    buildAugmentReverseDetail(syncService.getBundle(), augmentId)
  )

  ipcMain.handle(
    'data:get-bench-suggestions',
    (_, myHeroId: string | null, allyIds: string[], benchIds: string[]) => {
      const safeMyHeroId = typeof myHeroId === 'string' && myHeroId ? myHeroId : null
      const safeAllies = Array.isArray(allyIds)
        ? allyIds.filter((id): id is string => typeof id === 'string')
        : []
      const safeBench = Array.isArray(benchIds)
        ? benchIds.filter((id): id is string => typeof id === 'string')
        : []
      return modeRestriction(runtime.gameState)
        ? []
        : computeBenchSuggestions(
            syncService.getBundle(),
            safeMyHeroId,
            safeAllies,
            safeBench,
            runtime.currentPrefs
          )
    }
  )

  ipcMain.handle('data:sync-now', async (_, force?: boolean) => {
    const res = await syncService.checkAndSync(Boolean(force))
    const b = syncService.getBundle()
    healMissingIconFingerprints(b.augments).catch(() => {})
    broadcastCatalogUpdated()
    return { ...res, heroes: b.heroes, augments: b.augments, items: b.items }
  })

  ipcMain.handle('data:switch-dataset', async (_, datasetPath: string, band: 'all' | 'high') => {
    const res = await syncService.switchDataset(datasetPath, band)
    const b = syncService.getBundle()
    if (res.ok) {
      healMissingIconFingerprints(b.augments).catch(() => {})
      broadcastCatalogUpdated()
    }
    return { ...res, heroes: b.heroes, augments: b.augments, items: b.items }
  })

  ipcMain.handle(
    'game:set-simulator',
    (_, scene: 'off' | 'champ-select' | 'level-7-pick' | 'fountain-buy') => {
      if (typeof scene !== 'string' || !VALID_SIM_SCENES.has(scene)) {
        return runtime.gameState
      }
      if (scene === 'off') {
        runtime.simulatorActive = false
        recomputeRealGameState()
        return runtime.gameState
      }
      if (runtime.latestLcu?.inChampSelect) {
        throw new Error('当前已进入选人界面，无需开启演练，请点击「开关原位 HUD」查看真实选人贴标')
      }
      if (runtime.latestLive?.inGame) {
        throw new Error('当前已在实时对局中，演练仅在对局外可用')
      }
      runtime.simulatorActive = true
      runtime.manuallyHiddenHud = false
      toggleSpatialHud(true, true)
      if (runtime.hudWindow && !runtime.hudWindow.isDestroyed()) {
        const b = screen.getPrimaryDisplay().bounds
        const safeBounds = normalizeIntegerBounds({
          x: b.x,
          y: b.y,
          width: b.width,
          height: Math.max(360, b.height - 1)
        })
        if (safeBounds) runtime.hudWindow.setBounds(safeBounds, false)
      }
      runtime.gameState = createSimulatorScene(scene, syncService.getBundle())
      broadcastGameState()
      return runtime.gameState
    }
  )

  ipcMain.handle('game:set-archetype', (_, id: string | null) => selectBuildArchetype(id))

  ipcMain.handle('game:reroll-sim-slot', (_, slotIndex: AugmentOfferSlotIndex) => {
    if (!runtime.simulatorActive || !Number.isInteger(slotIndex) || slotIndex < 0 ||
        slotIndex >= runtime.gameState.candidateAugmentIds.length) return runtime.gameState
    const bundle = syncService.getBundle()
    const currentId = runtime.gameState.candidateAugmentIds[slotIndex]
    const targetRarity = bundle.augments[currentId]?.rarity ?? 'prismatic'
    const excluded = new Set([
      ...runtime.gameState.candidateAugmentIds,
      ...runtime.gameState.pickedAugmentIds
    ])
    const pool = Object.values(bundle.augments).filter(
      (a) => a.rarity === targetRarity && !excluded.has(a.id)
    )
    const randomPick = pool[Math.floor(Math.random() * pool.length)]
    if (!randomPick) return runtime.gameState
    const nextCands = [...runtime.gameState.candidateAugmentIds]
    nextCands[slotIndex] = randomPick.id
    runtime.gameState = observeAugmentOffer(runtime.gameState, nextCands, makeDefaultCardSlots(nextCands))
    broadcastGameState()
    return runtime.gameState
  })

  ipcMain.handle('game:pick-simulator-augment', (_, augmentId: string, offerId: string) =>
    pickSimulatorAugment(augmentId, offerId))

  ipcMain.handle('game:update-simulator', (_, payload: Parameters<typeof updateSimulatorState>[0]) =>
    updateSimulatorState(payload))

  ipcMain.handle('ocr:capture-screen', () => triggerManualHudOcr())

  ipcMain.handle('ocr:recognize-image', async (_, imageDataUrl: string) => {
    const bundle = syncService.getBundle()
    const token = selectionToken(runtime.gameState)
    const res = await recognizeAugmentsFromDataUrl(
      imageDataUrl,
      bundle.augments,
      runtime.currentPrefs.ocrEngineMode
    )
    if (runtime.simulatorActive && res.matchedAugmentIds.length > 0 && token === selectionToken(runtime.gameState)) {
      runtime.gameState = observeAugmentOffer(runtime.gameState, res.matchedAugmentIds, res.cardSlots)
      broadcastGameState()
    }
    return res
  })

  ipcMain.handle('game:get-tactical-advice', (_, selectedHeroId: string | null) =>
    computeLocalTacticalAdvice(
      syncService.getBundle(),
      runtime.gameState,
      selectedHeroId,
      runtime.currentPrefs
    )
  )

  ipcMain.handle('history:get-summary', () => getLocalMatchHistorySummary(
    syncService.getSeedBundle(), runtime.currentPrefs.favoriteAugmentIds))
  ipcMain.handle('history:clear', () => clearLocalMatchHistory())
}
