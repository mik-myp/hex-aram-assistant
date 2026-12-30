import type { EnemyPlayerLiveInfo, EnemyPurchaseEvent, ItemMeta } from '@shared/types'

const MAX_RETAINED_PURCHASES = 6

/**
 * Tracks newly completed enemy legendary items (>= 2000g, non-boots) during a live match.
 * The first observed snapshot seeds baseline holdings so mid-game reconnects never emit
 * false simultaneous "just purchased" alerts for pre-existing items.
 */
export class EnemyInventoryTracker {
  private matchKey = ''
  private initialized = false
  private seenByHero = new Map<string, Set<string>>()
  private purchases: EnemyPurchaseEvent[] = []

  reset(): void {
    this.matchKey = ''
    this.initialized = false
    this.seenByHero.clear()
    this.purchases = []
  }

  observe(params: {
    matchKey: string
    enemyPlayers: readonly EnemyPlayerLiveInfo[]
    items: Record<string, ItemMeta>
    gameTimeSec: number
  }): EnemyPurchaseEvent[] {
    const { matchKey, enemyPlayers, items, gameTimeSec } = params
    if (!matchKey || enemyPlayers.length === 0) {
      return [...this.purchases]
    }
    if (this.matchKey && this.matchKey !== matchKey) {
      this.reset()
    }
    this.matchKey = matchKey
    const isMajorCompleted = (itemId: string): boolean => {
      const meta = items[itemId]
      return Boolean(meta && meta.totalGold >= 2000 && !meta.types.includes('Boots'))
    }

    if (!this.initialized) {
      this.initialized = true
      for (const enemy of enemyPlayers) {
        const major = new Set(enemy.itemIds.filter(isMajorCompleted))
        this.seenByHero.set(enemy.heroId, major)
      }
      return []
    }

    const atSec = Math.max(0, Math.round(Number.isFinite(gameTimeSec) ? gameTimeSec : 0))
    for (const enemy of enemyPlayers) {
      const prev = this.seenByHero.get(enemy.heroId) ?? new Set<string>()
      const currentMajor = enemy.itemIds.filter(isMajorCompleted)
      for (const itemId of currentMajor) {
        if (!prev.has(itemId)) {
          prev.add(itemId)
          this.purchases.unshift({ heroId: enemy.heroId, itemId, atSec })
        }
      }
      this.seenByHero.set(enemy.heroId, prev)
    }

    // Prune undone/sold purchases no longer held by the enemy and cap history length.
    this.purchases = this.purchases
      .filter((entry) =>
        enemyPlayers.some((p) => p.heroId === entry.heroId && p.itemIds.includes(entry.itemId))
      )
      .slice(0, MAX_RETAINED_PURCHASES)

    return [...this.purchases]
  }
}
