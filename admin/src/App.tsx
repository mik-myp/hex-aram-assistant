import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router'
import { adminApi, AdminApiError } from '@/api/client'
import { AdminShell } from '@/components/layout/AdminShell'
import { Spinner } from '@/components/ui/spinner'
import { LoginPage } from '@/features/auth/LoginPage'
import { SecurityPage } from '@/features/auth/SecurityPage'
import { CnStatsPage } from '@/features/cn-stats/CnStatsPage'
import { DiagnosticsPage } from '@/features/diagnostics/DiagnosticsPage'
import { OverviewPage } from '@/features/overview/OverviewPage'
import { TelemetryPage } from '@/features/telemetry/TelemetryPage'

export function App() {
  const [days, setDays] = useState<number>(14)

  const sessionQuery = useQuery({
    queryKey: ['admin', 'session'],
    queryFn: async () => {
      try {
        const res = await adminApi.getSession()
        return res.session
      } catch (error) {
        if (error instanceof AdminApiError && error.status === 401) {
          return null
        }
        throw error
      }
    },
    retry: false,
    staleTime: 60_000
  })

  if (sessionQuery.isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background text-muted-foreground">
        <div className="flex items-center gap-2 text-sm">
          <Spinner />
          正在检查管理员会话...
        </div>
      </div>
    )
  }

  const session = sessionQuery.data ?? null
  if (!session) {
    return <LoginPage />
  }

  return (
    <BrowserRouter basename="/admin">
      <Routes>
        <Route element={<AdminShell session={session} days={days} onDaysChange={setDays} />}>
          <Route index element={<OverviewPage days={days} />} />
          <Route path="diagnostics" element={<DiagnosticsPage />} />
          <Route path="telemetry" element={<TelemetryPage days={days} />} />
          <Route path="cn-stats" element={<CnStatsPage />} />
          <Route path="security" element={<SecurityPage session={session} />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </BrowserRouter>
  )
}
