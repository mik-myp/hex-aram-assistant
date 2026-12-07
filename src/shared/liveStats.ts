/** Live Client versions expose critical chance as either a fraction or percentage points. */
export function normalizeCritChance(value: number): number {
  return value > 1 ? value / 100 : value
}
