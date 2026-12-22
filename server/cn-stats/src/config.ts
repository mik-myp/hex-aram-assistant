import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
export interface Config {
  host: string
  port: number
  dbPath: string
  outDir: string
  aggregateIntervalMs: number
  trustProxy: boolean
  minLatestMatches?: number
  diagnosticGithubToken?: string
}
function integer(raw: string | undefined, fallback: number, min: number, max: number): number {
  const value = raw === undefined ? fallback : Number(raw)
  if (!Number.isSafeInteger(value) || value < min || value > max)
    throw new Error('Invalid numeric service configuration')
  return value
}
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const tokenFile = env.DIAGNOSTICS_GITHUB_TOKEN_FILE?.trim()
  let fileToken: string | undefined
  if (tokenFile) {
    try {
      fileToken = readFileSync(tokenFile, 'utf8').trim() || undefined
    } catch {}
  }
  return {
    host: env.HOST ?? '127.0.0.1',
    port: integer(env.PORT, 8787, 0, 65535),
    dbPath: resolve(env.DB_PATH ?? 'data/matches.db'),
    outDir: resolve(env.OUT_DIR ?? 'public/stats'),
    aggregateIntervalMs: integer(env.AGGREGATE_INTERVAL_MS, 1_800_000, 1000, 86_400_000),
    trustProxy: env.TRUST_PROXY === '1',
    minLatestMatches: integer(env.MIN_LATEST_MATCHES, 30, 1, 100_000_000),
    diagnosticGithubToken:
      (tokenFile ? fileToken : env.DIAGNOSTICS_GITHUB_TOKEN?.trim()) || undefined
  }
}
