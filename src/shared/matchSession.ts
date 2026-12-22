interface MatchRoster {
  myHeroId: string | null
  allyHeroIds: readonly string[]
  modeSupport?: { gameId: string | null }
}

export function isNewChampSelectMatch(
  live: (MatchRoster & { inGame: boolean }) | null,
  champSelect: (MatchRoster & { inChampSelect: boolean; gameId?: string | null }) | null,
  rememberedLiveGameId?: string | null
): boolean {
  if (!live?.inGame || !champSelect?.inChampSelect) return false
  const liveGameId = live.modeSupport?.gameId ?? rememberedLiveGameId
  const champSelectGameId = champSelect.gameId ?? champSelect.modeSupport?.gameId
  if (champSelectGameId && liveGameId) return liveGameId !== champSelectGameId
  if (live.myHeroId && champSelect.myHeroId && live.myHeroId !== champSelect.myHeroId) return true
  return (
    live.allyHeroIds.length >= 5 &&
    champSelect.allyHeroIds.length === live.allyHeroIds.length &&
    [...live.allyHeroIds].sort().join(',') !== [...champSelect.allyHeroIds].sort().join(',')
  )
}
