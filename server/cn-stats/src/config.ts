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
  telemetryReadToken?: string
  adminReadToken?: string
  adminUsername?: string
  adminBootstrapFile?: string
  uncleanExitIssueThreshold?: number
  issueSyncIntervalMs?: number
}
function integer(raw: string | undefined, fallback: number, min: number, max: number): number {
  const value = raw === undefined ? fallback : Number(raw)
  if (!Number.isSafeInteger(value) || value < min || value > max)
    throw new Error('Invalid numeric service configuration')
  return value
}
function readOptionalSecret(
  filePath: string | undefined,
  envValue: string | undefined
): string | undefined {
  const trimmedPath = filePath?.trim()
  if (trimmedPath) {
    try {
      return readFileSync(trimmedPath, 'utf8').trim() || undefined
    } catch {
      return undefined
    }
  }
  return envValue?.trim() || undefined
}
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return {
    host: env.HOST ?? '127.0.0.1',
    port: integer(env.PORT, 8787, 0, 65535),
    dbPath: resolve(env.DB_PATH ?? 'data/matches.db'),
    outDir: resolve(env.OUT_DIR ?? 'public/stats'),
    aggregateIntervalMs: integer(env.AGGREGATE_INTERVAL_MS, 1_800_000, 1000, 86_400_000),
    trustProxy: env.TRUST_PROXY === '1',
    minLatestMatches: integer(env.MIN_LATEST_MATCHES, 30, 1, 100_000_000),
    diagnosticGithubToken: readOptionalSecret(
      env.DIAGNOSTICS_GITHUB_TOKEN_FILE,
      env.DIAGNOSTICS_GITHUB_TOKEN
    ),
    telemetryReadToken: readOptionalSecret(env.TELEMETRY_READ_TOKEN_FILE, env.TELEMETRY_READ_TOKEN),
    adminReadToken: readOptionalSecret(env.ADMIN_READ_TOKEN_FILE, env.ADMIN_READ_TOKEN),
    adminUsername: env.ADMIN_USERNAME?.trim() || 'admin',
    adminBootstrapFile: env.ADMIN_BOOTSTRAP_FILE?.trim() || undefined,
    uncleanExitIssueThreshold: integer(env.UNCLEAN_EXIT_ISSUE_THRESHOLD, 3, 1, 1000),
    issueSyncIntervalMs: integer(env.ISSUE_SYNC_INTERVAL_MS, 600_000, 10_000, 86_400_000)
  }
}
