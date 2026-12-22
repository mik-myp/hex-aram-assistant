import type { SeedBundle } from '@shared/types'
import { CN_PRIOR_MINIMUM, cnPriorDecay } from './cnOverlayPolicy'

/** Probabilities use a bounded prior; integer observation counters remain untouched. */
export function fuseWithPriorCap(
  baseGames: number,
  baseWins: number,
  cnGames: number,
  cnWins: number,
  priorCap: number,
  cnWeight: number
): { winRate: number; smoothedWinRate: number } {
  const validCounts = (games: number, wins: number): boolean =>
    Number.isSafeInteger(games) &&
    games >= 0 &&
    Number.isSafeInteger(wins) &&
    wins >= 0 &&
    wins <= games

  if (
    !validCounts(baseGames, baseWins) ||
    !validCounts(cnGames, cnWins) ||
    !Number.isFinite(priorCap) ||
    priorCap <= 0 ||
    !Number.isFinite(cnWeight) ||
    cnWeight < 0
  ) {
    throw new Error('Invalid CN prior counts or policy')
  }

  const priorRate = baseGames > 0 ? baseWins / baseGames : 0.5
  const decay = cnPriorDecay(cnGames)
  const priorGames =
    cnGames >= CN_PRIOR_MINIMUM
      ? Math.min(baseGames, priorCap * decay)
      : Math.max(baseGames, priorCap)
  const smallSampleCap = cnGames < CN_PRIOR_MINIMUM ? priorGames * 0.005 : Infinity
  const safeIntegerCap = Number.MAX_SAFE_INTEGER - priorGames
  const effective = Math.min(cnGames * cnWeight, smallSampleCap, safeIntegerCap)
  const total = priorGames + effective
  const won = priorGames * priorRate + (cnGames > 0 ? (cnWins / cnGames) * effective : 0)
  const smoothing = 200 * decay

  return {
    winRate: total > 0 ? won / total : priorRate,
    smoothedWinRate:
      total + smoothing > 0 ? (won + smoothing * priorRate) / (total + smoothing) : priorRate
  }
}

export const cnRate = (bundle: SeedBundle, key: string, fallback: number): number =>
  bundle.cnCalibratedWinRates?.[key] ?? fallback
