interface PlayerIdentity {
  riotId?: unknown
  summonerName?: unknown
  riotIdGameName?: unknown
}

function identity(value: unknown): string | null {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 128
    ? value.trim().toLowerCase()
    : null
}

/** Strong identity never falls back to a shared display name; every fallback must be unique. */
export function findLocalPlayer<T extends PlayerIdentity>(
  active: PlayerIdentity | undefined,
  players: T[]
): T | undefined {
  if (!active) return undefined
  const fullId = identity(active.riotId)
  const legacy = identity(active.summonerName)
  const legacyFullId = legacy?.includes('#') ? legacy : null
  if (fullId && legacyFullId && fullId !== legacyFullId) return undefined
  const strong = fullId || legacyFullId
  const candidates = strong
    ? players.filter(
        (player) => (identity(player.riotId) || identity(player.summonerName)) === strong
      )
    : players.filter((player) => {
        const keys = ['summonerName', 'riotIdGameName'] as const
        let matched = false
        for (const key of keys) {
          const expected = identity(active[key]),
            actual = identity(player[key])
          if (!expected || !actual) continue
          if (expected !== actual) return false
          matched = true
        }
        return matched
      })
  return candidates.length === 1 ? candidates[0] : undefined
}

export function hasEventIdentity(player: PlayerIdentity): boolean {
  return Boolean(
    identity(player.summonerName) || identity(player.riotIdGameName) || identity(player.riotId)
  )
}

/** An event supplies just one name, which may be either a legacy name or a
 * display name. Test its uniqueness across the whole roster before attribution. */
export function findEventPlayer<T extends PlayerIdentity>(
  value: unknown,
  players: T[]
): T | undefined {
  const name = identity(value)
  if (!name) return
  if (name.includes('#')) return findLocalPlayer({ summonerName: name }, players)
  const candidates = players.filter((p) =>
    [p.summonerName, p.riotIdGameName, p.riotId].some(
      (key) => identity(key)?.split('#', 1)[0] === name
    )
  )
  return candidates.length === 1 ? candidates[0] : undefined
}
