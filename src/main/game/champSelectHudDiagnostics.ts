import type { ChampSelectHudDiagnostics } from '@shared/types'

function boundedNumber(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max
}

function diagnosticRect(value: unknown): ChampSelectHudDiagnostics['firstBadgeRect'] | undefined {
  if (value === null) return null
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const rect = value as Record<string, unknown>
  if (
    !boundedNumber(rect.x, -1_000_000, 1_000_000) ||
    !boundedNumber(rect.y, -1_000_000, 1_000_000) ||
    !boundedNumber(rect.width, 0, 65_536) ||
    !boundedNumber(rect.height, 0, 65_536)
  )
    return undefined
  return {
    x: Math.round(rect.x),
    y: Math.round(rect.y),
    width: Math.round(rect.width),
    height: Math.round(rect.height)
  }
}

export function formatChampSelectHudDiagnostics(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null
  const value = payload as Partial<ChampSelectHudDiagnostics>
  const counts = [
    value.benchIdsCount,
    value.suggestionsCount,
    value.mappedSuggestionsCount,
    value.badgeElements,
    value.badgesInViewport
  ]
  if (
    !['supported', 'unsupported', 'unknown'].includes(value.modeStatus ?? '') ||
    typeof value.modeBlocked !== 'boolean' ||
    (value.benchEnabled !== null && typeof value.benchEnabled !== 'boolean') ||
    !['array', 'missing', 'invalid', 'unknown'].includes(value.benchFieldState ?? '') ||
    typeof value.benchBadgesEnabled !== 'boolean' ||
    !['idle', 'loading', 'retrying', 'ready', 'failed'].includes(value.benchRequestState ?? '') ||
    !counts.every((count) => boundedNumber(count, 0, 1000) && Number.isInteger(count)) ||
    !value.viewport ||
    !boundedNumber(value.viewport.width, 1, 65_536) ||
    !boundedNumber(value.viewport.height, 1, 65_536) ||
    (value.targetWindowKind !== null &&
      value.targetWindowKind !== 'client' &&
      value.targetWindowKind !== 'game') ||
    (value.windowMode !== null &&
      value.windowMode !== 'compact-bar' &&
      value.windowMode !== 'full-canvas') ||
    (value.clientHeight !== null && !boundedNumber(value.clientHeight, 1, 65_536))
  )
    return null
  const rect = diagnosticRect(value.firstBadgeRect)
  if (
    rect === undefined ||
    value.badgesInViewport! > value.badgeElements! ||
    value.mappedSuggestionsCount! > value.suggestionsCount!
  )
    return null
  return (
    `render mode=${value.modeStatus} blocked=${value.modeBlocked} lcuEnabled=${value.benchEnabled ?? 'unknown'} ` +
    `benchField=${value.benchFieldState} enabled=${value.benchBadgesEnabled} request=${value.benchRequestState} ` +
    `bench=${value.benchIdsCount} suggestions=${value.suggestionsCount} mapped=${value.mappedSuggestionsCount} ` +
    `elements=${value.badgeElements} onscreen=${value.badgesInViewport} ` +
    `first=${rect ? [rect.x, rect.y, rect.width, rect.height].join(',') : 'none'} ` +
    `viewport=${Math.round(value.viewport.width)}x${Math.round(value.viewport.height)} ` +
    `window=${value.targetWindowKind ?? 'unknown'} canvas=${value.windowMode ?? 'unknown'} ` +
    `clientHeight=${value.clientHeight === null ? 'unknown' : Math.round(value.clientHeight!)}`
  )
}
