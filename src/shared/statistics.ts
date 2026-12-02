/** Shrink an observed rate toward its labeled prior without creating observations. */
export function smoothWinRate(wins: number, games: number, prior = 0.5, k = 300): number {
  if (games <= 0) return prior
  return (wins + prior * k) / (games + k)
}
