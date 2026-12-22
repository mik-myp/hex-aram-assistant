import { vi } from 'vitest'

/** The pre-index service fixture explicitly reports the new capability as unavailable. */
export function stubLegacyCnFetch(fetcher: typeof fetch): void {
  vi.stubGlobal('fetch', (input: Parameters<typeof fetch>[0], init?: RequestInit) =>
    String(input).endsWith('/api/v1/stats/index.json')
      ? Promise.resolve(new Response(null, { status: 404 }))
      : fetcher(input, init)
  )
}
