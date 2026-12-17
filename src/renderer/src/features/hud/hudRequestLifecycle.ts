const RETRY_DELAYS_MS = [1000, 2500] as const

export function loadHudRequest<Result>(
  request: () => Promise<Result>,
  onSuccess: (result: Result) => void,
  onFailure: (error: unknown, willRetry: boolean) => void
): () => void {
  let cancelled = false
  let retries = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  const attempt = async (): Promise<void> => {
    try {
      const result = await request()
      if (!cancelled) onSuccess(result)
    } catch (error: unknown) {
      if (cancelled) return
      const delay = RETRY_DELAYS_MS[retries++]
      onFailure(error, delay !== undefined)
      if (delay !== undefined) {
        timer = setTimeout(() => {
          timer = undefined
          void attempt()
        }, delay)
      }
    }
  }

  void attempt()
  return () => {
    cancelled = true
    if (timer !== undefined) clearTimeout(timer)
  }
}
