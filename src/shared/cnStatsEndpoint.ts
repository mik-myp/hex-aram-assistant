// No operator-owned domain has been supplied. .invalid is reserved and cannot receive data.
export const DEFAULT_CN_STATS_ENDPOINT = 'https://cn-stats.hexbuddy.invalid'

export function parseCnStatsEndpoint(value: unknown, development = false): string | null {
  if (typeof value !== 'string' || value.length > 2048) return null
  try {
    const url = new URL(value)
    if (url.username || url.password || url.search || url.hash || url.pathname !== '/') return null
    if (url.protocol !== 'https:' && !(development && url.protocol === 'http:' && url.hostname === '127.0.0.1')) return null
    return url.origin
  } catch { return null }
}
