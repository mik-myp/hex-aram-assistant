export function sanitizeDiagnosticText(input: string): string {
  return input
    .replace(/data:image\/[\w.+-]+;base64,[a-z\d+/=\s]+/gi, '<redacted-image>')
    .replace(/([a-z]:[\\/]+Users[\\/]+)[^\\/\s"<>]+/gi, '$1<redacted>')
    .replace(/(\/(?:Users|home)\/)[^/\s"<>]+/g, '$1<redacted>')
    .replace(
      /--remoting-auth-token(?:=|\s+)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi,
      '--remoting-auth-token=<redacted>'
    )
    .replace(/\bBasic\s+[a-z\d+/=]+/gi, 'Basic <redacted>')
    .replace(/\briot:[^\s"',;]+/gi, 'riot:<redacted>')
    .replace(
      /(["']?\b(?:token|password|authorization|secret|puuid|accountId|summonerName|riotId|installId|gameId)\b["']?\s*[:=]\s*)(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|[^\s,;}]+)/gi,
      '$1"<redacted>"'
    )
    .replace(/https?:\/\/[^\s"'<>]+/gi, (value) => {
      try {
        const url = new URL(value)
        if (
          url.username ||
          url.password ||
          /^(?:localhost|127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|\[?::1\]?)/.test(
            url.hostname
          ) ||
          !url.hostname.includes('.') ||
          url.hostname.endsWith('.local')
        )
          return '<redacted-endpoint>'
        for (const key of [...url.searchParams.keys()]) {
          if (
            /token|password|authorization|secret|puuid|accountId|summonerName|riotId|installId|gameId/i.test(
              key
            )
          )
            url.searchParams.set(key, '<redacted>')
        }
        return url.toString()
      } catch {
        return '<redacted-endpoint>'
      }
    })
}

export function buildGithubBugReportUrl(params: {
  version?: string
  diagnostics?: string
  title?: string
}): string {
  const base = 'https://github.com/mik-myp/hex-aram-assistant/issues/new?template=bug_report.yml'
  const title = Array.from(sanitizeDiagnosticText(params.title ?? 'HexBuddy 问题反馈'))
    .slice(0, 100)
    .join('')
  const version = Array.from(sanitizeDiagnosticText(params.version ?? 'unknown'))
    .slice(0, 40)
    .join('')
  const characters = Array.from(sanitizeDiagnosticText(params.diagnostics ?? '')).slice(0, 1200)
  let diagnostics = characters.join('')
  const makeUrl = () =>
    base +
    '&title=' +
    encodeURIComponent(title) +
    '&version=' +
    encodeURIComponent(version) +
    '&diagnostics=' +
    encodeURIComponent(diagnostics)
  while (makeUrl().length > 1800 && characters.length) {
    characters.pop()
    diagnostics = characters.join('')
  }
  return makeUrl()
}
