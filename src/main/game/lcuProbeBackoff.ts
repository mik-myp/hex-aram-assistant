export interface LcuProbeBackoffState {
  pid: number
  failures: number
  nextProbeAt: number
}

const FAILURE_DELAYS_MS = [2000, 5000, 10000] as const

export function createLcuProbeBackoffState(pid = 0): LcuProbeBackoffState {
  return { pid, failures: 0, nextProbeAt: 0 }
}

export function isLcuCliProbeDue(
  state: LcuProbeBackoffState,
  pid: number,
  now: number
): boolean {
  return state.pid !== pid || now >= state.nextProbeAt
}

export function recordLcuCliProbeFailure(
  state: LcuProbeBackoffState,
  pid: number,
  now: number
): LcuProbeBackoffState {
  const failures = state.pid === pid ? state.failures + 1 : 1
  const delay = FAILURE_DELAYS_MS[Math.min(failures - 1, FAILURE_DELAYS_MS.length - 1)]
  return { pid, failures, nextProbeAt: now + delay }
}

export function recordLcuCliProbeSuccess(pid: number): LcuProbeBackoffState {
  return createLcuProbeBackoffState(pid)
}
