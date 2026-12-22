import { useEffect, useRef } from 'react'
import type {
  BenchSuggestion,
  ChampSelectHudDiagnostics,
  GameLiveState,
  HeroMeta
} from '@shared/types'

export function useChampSelectHudDiagnostics(
  gameState: GameLiveState | null,
  heroes: Record<string, HeroMeta>,
  benchList: BenchSuggestion[],
  benchBadgesEnabled: boolean,
  benchRequestState: ChampSelectHudDiagnostics['benchRequestState'],
  viewport: { w: number; h: number }
): void {
  const inChampSelect = gameState?.connectionMode === 'lcu-champ-select'
  const modeStatus = gameState?.modeSupport?.status ?? 'unknown'
  const benchEnabled = gameState?.champSelectBenchEnabled ?? null
  const benchFieldState: ChampSelectHudDiagnostics['benchFieldState'] =
    gameState?.champSelectBenchPayloadState ?? 'unknown'
  const benchIdsCount = gameState?.benchHeroIds.length ?? 0
  const suggestionsCount = benchList.length
  const mappedSuggestionsCount = benchList.filter((suggestion) =>
    Boolean(heroes[suggestion.heroId])
  ).length
  const targetWindowKind = gameState?.targetWindowKind ?? null
  const windowMode = gameState?.hudWindowContext?.mode ?? null
  const clientHeight = gameState?.hudWindowContext?.clientDipHeight ?? null
  const latest = useRef({
    modeStatus,
    benchEnabled,
    benchFieldState,
    benchIdsCount,
    suggestionsCount,
    mappedSuggestionsCount,
    benchBadgesEnabled,
    benchRequestState,
    targetWindowKind,
    windowMode,
    clientHeight,
    viewport
  })
  latest.current = {
    modeStatus,
    benchEnabled,
    benchFieldState,
    benchIdsCount,
    suggestionsCount,
    mappedSuggestionsCount,
    benchBadgesEnabled,
    benchRequestState,
    targetWindowKind,
    windowMode,
    clientHeight,
    viewport
  }

  useEffect(() => {
    if (!inChampSelect) return
    const report = (): void => {
      const state = latest.current
      const rects = [...document.querySelectorAll<HTMLElement>('[data-hud-bench-badge="1"]')].map(
        (badge) => badge.getBoundingClientRect()
      )
      const rect = rects[0]
      window.hexbuddy.reportChampSelectHudDiagnostics({
        modeStatus: state.modeStatus,
        modeBlocked: state.modeStatus !== 'supported',
        benchEnabled: state.benchEnabled,
        benchFieldState: state.benchFieldState,
        benchBadgesEnabled: state.benchBadgesEnabled,
        benchRequestState: state.benchRequestState,
        benchIdsCount: state.benchIdsCount,
        suggestionsCount: state.suggestionsCount,
        mappedSuggestionsCount: state.mappedSuggestionsCount,
        badgeElements: rects.length,
        badgesInViewport: rects.filter(
          (badge) =>
            badge.width > 0 &&
            badge.height > 0 &&
            badge.x < state.viewport.w &&
            badge.y < state.viewport.h &&
            badge.right > 0 &&
            badge.bottom > 0
        ).length,
        firstBadgeRect: rect
          ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
          : null,
        viewport: { width: state.viewport.w, height: state.viewport.h },
        targetWindowKind: state.targetWindowKind,
        windowMode: state.windowMode,
        clientHeight: state.clientHeight
      })
    }
    const initial = setTimeout(report, 800)
    const heartbeat = setInterval(report, 15_000)
    return () => {
      clearTimeout(initial)
      clearInterval(heartbeat)
    }
  }, [inChampSelect])
}
