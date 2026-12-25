import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { toast } from 'sonner'
import { AdminApiError } from '@/api/client'
import { App } from '@/App'
import { Toaster } from '@/components/ui/sonner'
import '@/styles/admin.css'

let lastUnauthorizedToastAt = 0

function handleGlobalUnauthorized(error: unknown, isSessionCheck = false): void {
  if (isSessionCheck) return
  if (!(error instanceof AdminApiError) || error.status !== 401) return
  if (queryClient.getQueryData(['admin', 'session']) == null) return
  queryClient.setQueryData(['admin', 'session'], null)
  const now = Date.now()
  if (now - lastUnauthorizedToastAt > 3000) {
    lastUnauthorizedToastAt = now
    toast.warning('登录会话已过期，请重新登录')
  }
}

const queryClient = new QueryClient({
  queryCache: new QueryCache({
    onError: (error, query) => {
      const isSessionCheck = query.queryKey[0] === 'admin' && query.queryKey[1] === 'session'
      handleGlobalUnauthorized(error, isSessionCheck)
    }
  }),
  mutationCache: new MutationCache({
    onError: (error) => {
      handleGlobalUnauthorized(error, false)
    }
  }),
  defaultOptions: {
    queries: {
      retry: (failureCount, error) => {
        if (error instanceof AdminApiError && error.status === 401) return false
        return failureCount < 1
      },
      refetchOnWindowFocus: false
    }
  }
})

createRoot(document.getElementById('root') as HTMLElement).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
      <Toaster />
    </QueryClientProvider>
  </StrictMode>
)
