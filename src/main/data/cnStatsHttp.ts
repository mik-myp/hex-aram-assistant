/** Bounded JSON transport shared by the two optional public statistics clients. */
export async function fetchCnJson(
  url: string,
  maxBytes: number,
  signal: AbortSignal,
  allowed: () => boolean,
  etag = ''
): Promise<{ status: number; raw: unknown; etag: string }> {
  const extensions = /\/(?:latest|cn-overlay)\.json$/.test(new URL(url).pathname)
  const response = await fetch(url, {
    headers: {
      ...(extensions
        ? {
            'X-HexBuddy-Stats-Features': 'styleAugmentItems',
            'X-HexBuddy-Stats-Features-V2': 'heroSkillOrders',
            'X-HexBuddy-Stats-Features-V3': 'heroStyleBuilds',
            'X-HexBuddy-Stats-Features-V4': 'heroDecisions'
          }
        : {}),
      ...(etag ? { 'If-None-Match': etag } : {})
    },
    signal,
    redirect: 'error',
    credentials: 'omit'
  })
  const tag = response.headers.get('ETag') ?? ''
  const result = {
    status: response.status,
    raw: null as unknown,
    etag: tag.length <= 256 ? tag : ''
  }
  if (!allowed() || signal.aborted) {
    await response.body?.cancel()
    throw new Error('Stats request cancelled')
  }
  if (response.status === 304 || response.status === 404) {
    await response.body?.cancel()
    return result
  }
  if (!response.ok || Number(response.headers.get('Content-Length') ?? 0) > maxBytes) {
    await response.body?.cancel()
    throw Object.assign(new Error('Stats unavailable or oversized'), { status: response.status })
  }
  const reader = response.body?.getReader()
  if (!reader) throw new Error('Missing stats body')
  const chunks: Uint8Array[] = []
  let bytes = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > maxBytes || !allowed() || signal.aborted) throw new Error('Stats body rejected')
      chunks.push(value)
    }
    if (!allowed() || signal.aborted) throw new Error('Stats request cancelled')
    result.raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks)))
    return result
  } finally {
    await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}
