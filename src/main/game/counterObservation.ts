import type { LiveMatchSnapshot } from './liveWatcher'
import type { LiveDeathEvent } from './liveApiData'

type Death = LiveDeathEvent & { hero: string | null }

function sameDeath(a: LiveDeathEvent, b?: LiveDeathEvent) {
  if (!b) return false
  return a.id !== undefined && b.id !== undefined ? a.id === b.id : a.at === b.at
}

// A second live sample confirms roster changes. Never delay personal inventory, picks or death.
// The game-time reset also fences reconnects where the match id is unavailable.
export class CounterObservation {
  private key = ''
  private last?: LiveMatchSnapshot
  private pending = new Map<string, string>()
  private previousDeath?: Death
  private currentDeath?: Death
  private ambiguousDeath?: LiveDeathEvent
  private ambiguousKiller?: LiveDeathEvent
  private pendingKiller?: Death
  private lastAliveAt = 0

  reset() {
    this.key = ''
    this.last = undefined
    this.pending.clear()
    this.pendingKiller = undefined
    this.previousDeath = this.currentDeath = undefined
    this.ambiguousDeath = this.ambiguousKiller = undefined
    this.lastAliveAt = 0
  }

  private observeDeath(s: LiveMatchSnapshot) {
    if (!s.isDead) {
      // A death without a known cause also breaks the chain.
      if (this.last?.isDead) this.previousDeath = this.currentDeath
      this.currentDeath = this.pendingKiller = undefined
      this.ambiguousDeath = this.ambiguousKiller = undefined
      this.lastAliveAt = s.gameTimeSec
      return
    }
    const pending = this.pendingKiller
    this.pendingKiller = undefined
    const ambiguous = s.ambiguousDeathEvent
    if (ambiguous) {
      this.ambiguousDeath = ambiguous
      if (this.currentDeath?.bareVictim && sameDeath(ambiguous, this.currentDeath)) {
        this.currentDeath = undefined
      }
    }
    const event = s.lastDeathEvent
    const prior = this.previousDeath
    // The game clock is rounded to seconds. The kill feed can precede or trail isDead.
    if (!event || event.at < this.lastAliveAt - 1 || event.at > s.gameTimeSec + 1) return
    if (prior && (event.at <= prior.at || (event.id !== undefined && event.id === prior.id))) return
    if (this.currentDeath && event.at < this.currentDeath.at) return

    // Only treat a prior tick as confirmation if we were already dead on that tick with a
    // resolved death event (prevents an event arriving before isDead or with a missing killer
    // from immediately confirming a bare namesake on the first dead frame).
    const prevDeadEvent = this.last?.isDead ? this.last.lastDeathEvent : undefined
    const prevDeadHero = this.last?.isDead ? this.last.lastKillerHeroId : null

    if (
      event.bareVictim &&
      sameDeath(event, this.ambiguousDeath) &&
      !sameDeath(event, prevDeadEvent)
    )
      return
    if (event.ambiguousKiller) this.ambiguousKiller = event
    const bareNeedsSecondFrame =
      event.bareKiller &&
      Boolean(s.lastKillerHeroId) &&
      (sameDeath(event, this.ambiguousKiller) ||
        (prior !== undefined &&
          prior.hero === s.lastKillerHeroId &&
          event.at - prior.at <= 180 &&
          !(
            sameDeath(event, this.currentDeath) && this.currentDeath?.hero === s.lastKillerHeroId
          ) &&
          !(sameDeath(event, prevDeadEvent) && prevDeadHero === s.lastKillerHeroId) &&
          (prior.bareKiller === false || event.shortenedKiller)))
    if (
      bareNeedsSecondFrame &&
      (!sameDeath(event, pending) || pending?.hero !== s.lastKillerHeroId)
    ) {
      this.pendingKiller = { ...event, hero: s.lastKillerHeroId ?? null }
      this.currentDeath = { ...event, hero: null }
      return
    }
    if (s.lastKillerHeroId) this.ambiguousKiller = undefined
    this.currentDeath = { ...event, hero: s.lastKillerHeroId ?? null }
  }

  sample(s: LiveMatchSnapshot): LiveMatchSnapshot {
    const key = [s.modeSupport?.gameId, s.myHeroId, s.modeSupport?.status].join(':')
    if (
      this.key !== key ||
      !s.inGame ||
      s.gameEnded ||
      s.gameTimeSec < (this.last?.gameTimeSec ?? 0)
    )
      this.reset()
    if (!s.inGame || s.modeSupport?.status !== 'supported' || !s.myHeroId || s.gameEnded) return s
    const prev = this.last
    this.key = key
    this.observeDeath(s)
    const stable = <T extends { heroId: string; itemIds: string[]; kills: number; deaths: number }>(
      side: string,
      players: T[],
      last: T[]
    ) => {
      const prior = new Map(last.map((p) => [p.heroId, p]))
      const fed = (p: T) => p.kills >= 6 && p.kills - p.deaths >= 4
      const signature = (p: T) => [fed(p), ...p.itemIds.slice().sort()].join(',')
      const result: T[] = []
      for (const player of players) {
        const id = side + player.heroId
        const old = prior.get(player.heroId)
        prior.delete(player.heroId)
        const sig = signature(player)
        if (
          old &&
          (side === 'enemy' || old.heroId !== s.myHeroId) &&
          signature(old) !== sig &&
          this.pending.get(id) !== sig
        ) {
          this.pending.set(id, sig)
          result.push(fed(old) === fed(player) ? { ...player, itemIds: old.itemIds } : old)
        } else {
          this.pending.delete(id)
          result.push(player)
        }
      }
      for (const old of prior.values()) {
        const id = side + old.heroId
        if (this.pending.get(id) !== 'missing') {
          this.pending.set(id, 'missing')
          result.push(old)
        } else this.pending.delete(id)
      }
      return result
    }
    const next = {
      ...s,
      lastKillerHeroId: this.currentDeath?.hero ?? null,
      repeatedKiller: Boolean(
        this.currentDeath?.hero &&
        this.previousDeath?.hero === this.currentDeath.hero &&
        this.currentDeath.at - this.previousDeath.at <= 180
      ),
      enemyPlayers: stable('enemy', s.enemyPlayers, prev?.enemyPlayers ?? []),
      allyPlayers: stable('ally', s.allyPlayers ?? [], prev?.allyPlayers ?? [])
    }
    if (prev) {
      for (const p of next.enemyPlayers)
        if (!s.enemyHeroIds.includes(p.heroId)) next.enemyHeroIds = [...next.enemyHeroIds, p.heroId]
      for (const p of next.allyPlayers)
        if (!s.allyHeroIds.includes(p.heroId)) next.allyHeroIds = [...next.allyHeroIds, p.heroId]
    }
    this.last = next
    return next
  }
}
