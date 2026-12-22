import type { BuildStyle, Overlay, Participant } from './types.ts'

const styles: BuildStyle[] = ['AP', 'AD_CRIT', 'AD_ONHIT', 'AD_CASTER', 'TANK', 'SUPPORT']
export function inferInventoryStyle(
  items: readonly string[],
  catalog: Record<string, BuildStyle>
): BuildStyle | null {
  const counts = new Map<BuildStyle, number>()
  for (const id of new Set(items)) {
    const style = catalog[id]
    if (styles.includes(style)) counts.set(style, (counts.get(style) ?? 0) + 1)
  }
  if ((counts.get('SUPPORT') ?? 0) >= 2) return 'SUPPORT'
  // Two crit/on-hit cores establish the route even when its defensive fifth item is shared.
  for (const style of ['AD_CRIT', 'AD_ONHIT'] as const)
    if ((counts.get(style) ?? 0) >= 2) return style
  return (
    styles
      .filter((style) => counts.has(style))
      .sort((a, b) => counts.get(b)! - counts.get(a)!)[0] ?? null
  )
}

/** Bounded by six styles × finite catalog × observed augment IDs, independent of match count. */
export class StyleAugmentItemCounts {
  private readonly counts = new Map<string, [number, number]>()
  add(player: Participant, complete: string[], catalog: Record<string, BuildStyle>): void {
    const style = inferInventoryStyle(complete, catalog)
    if (!style) return
    for (const augment of new Set(player.augments))
      for (const item of complete) {
        const key = `${style}:${augment}:${item}`,
          value = this.counts.get(key) ?? [0, 0]
        value[0]++
        value[1] += Number(player.win)
        this.counts.set(key, value)
      }
  }
  rows(): NonNullable<Overlay['styleAugmentItems']> {
    const output: NonNullable<Overlay['styleAugmentItems']> = {}
    for (const [key, [games, wins]] of [...this.counts].sort(([a], [b]) => a.localeCompare(b))) {
      if (games < 10) continue
      const [style, augment, item] = key.split(':')
      ;((output[style as BuildStyle] ??= {})[augment] ??= []).push([item, games, wins])
    }
    return output
  }
}
