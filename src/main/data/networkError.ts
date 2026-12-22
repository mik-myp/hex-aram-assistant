interface ErrorDetails {
  name?: unknown
  message?: unknown
  code?: unknown
  status?: unknown
}

function details(error: unknown): ErrorDetails {
  return error !== null && typeof error === 'object' ? (error as ErrorDetails) : {}
}

/** Stable, identifier-free network categories for bounded diagnostic logs. */
export function classifyNetworkError(error: unknown): string {
  const row = details(error)
  const name = typeof row.name === 'string' ? row.name : ''
  const message = typeof row.message === 'string' ? row.message : ''
  const code = typeof row.code === 'string' ? row.code.toUpperCase() : ''
  const text = `${name} ${message} ${code}`.toLowerCase()
  if (/timeout|timed out|aborterror|etimedout/.test(text)) return 'timeout'
  if (/tls|ssl|certificate|err_cert|err_tls|eproto/.test(text)) return 'tls'
  if (/enotfound|eai_again|dns|name resolution/.test(text)) return 'dns'
  const status =
    typeof row.status === 'number' ? row.status : Number(message.match(/http-(\d{3})/)?.[1])
  if (Number.isInteger(status) && status >= 100 && status <= 599) return `http-${status}`
  return 'network-error'
}
