import type {
  AdminOverviewResponse,
  AdminSession,
  CnHeroDetailResponse,
  CnStatsExplorerResponse,
  DiagnosticGroupDetail,
  DiagnosticGroupStatus,
  DiagnosticsListResponse,
  UsageTelemetrySummary
} from './types'

export class AdminApiError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers)
  if (init?.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json')
  }
  const response = await fetch(`/api/v1/admin${path}`, {
    ...init,
    credentials: 'include',
    headers
  })
  const payload = (await response.json().catch(() => null)) as {
    error?: string
  } | null
  if (!response.ok) {
    throw new AdminApiError(response.status, payload?.error ?? `请求失败 (${response.status})`)
  }
  return payload as T
}

export const adminApi = {
  getSession: () => requestJson<{ ok: true; session: AdminSession }>('/me'),
  login: (username: string, password: string) =>
    requestJson<{ ok: true; session: AdminSession }>('/login', {
      method: 'POST',
      body: JSON.stringify({ username, password })
    }),
  logout: () =>
    requestJson<{ ok: true }>('/logout', {
      method: 'POST'
    }),
  changePassword: (currentPassword: string, newPassword: string) =>
    requestJson<{ ok: true }>('/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword })
    }),
  getOverview: (days: number) =>
    requestJson<AdminOverviewResponse>(`/overview?days=${encodeURIComponent(String(days))}`),
  getDiagnostics: (filters: {
    status?: string
    category?: string
    version?: string
    search?: string
    limit?: number
  }) => {
    const params = new URLSearchParams()
    if (filters.status && filters.status !== 'all') params.set('status', filters.status)
    if (filters.category && filters.category !== 'all') params.set('category', filters.category)
    if (filters.version && filters.version !== 'all') params.set('version', filters.version)
    if (filters.search?.trim()) params.set('search', filters.search.trim())
    if (filters.limit) params.set('limit', String(filters.limit))
    const qs = params.toString()
    return requestJson<DiagnosticsListResponse>(`/diagnostics${qs ? `?${qs}` : ''}`)
  },
  getDiagnosticDetail: (groupKey: string) =>
    requestJson<DiagnosticGroupDetail>(
      `/diagnostics/detail?groupKey=${encodeURIComponent(groupKey)}`
    ),
  updateDiagnosticStatus: (groupKey: string, status: DiagnosticGroupStatus) =>
    requestJson<{ ok: true; githubSynced?: boolean; issueNumber?: number }>('/diagnostics/status', {
      method: 'POST',
      body: JSON.stringify({ groupKey, status })
    }),
  syncDiagnosticIssues: () =>
    requestJson<{ ok: boolean; checked: number; updated: number; skipped?: string }>(
      '/diagnostics/sync-issues',
      {
        method: 'POST'
      }
    ),
  getTelemetry: (days: number) =>
    requestJson<UsageTelemetrySummary>(`/telemetry?days=${encodeURIComponent(String(days))}`),
  getCnStats: (patch?: string, hero?: string) => {
    const params = new URLSearchParams()
    if (patch && patch !== 'auto') params.set('patch', patch)
    if (hero?.trim()) params.set('hero', hero.trim())
    const qs = params.toString()
    return requestJson<CnStatsExplorerResponse>(`/cn-stats${qs ? `?${qs}` : ''}`)
  },
  getCnHeroDetail: (heroId: string, patch?: string) => {
    const params = new URLSearchParams({ heroId })
    if (patch) params.set('patch', patch)
    return requestJson<CnHeroDetailResponse>(`/cn-stats/hero?${params.toString()}`)
  }
}
