import https from 'node:https'
import {
  isExperimentalWriteMasterActive,
  type ExperimentalClientWritePreferences
} from '@shared/experimentalTypes'
import type { LcuCredentials } from './lcuCredentials'
import { logDiag } from '../logger/diagLogger'

export type ExperimentalWriteMethod = 'POST' | 'PUT' | 'PATCH' | 'DELETE'

export type ExperimentalWriteFeature =
  | 'spell-sync'
  | 'item-sets'
  | 'auto-accept'
  | 'auto-skip-honor'
  | 'auto-play-again'
  | 'bench-instant-swap'
  | 'bench-auto-snipe'

export interface ExperimentalWriteResult<T = unknown> {
  ok: boolean
  statusCode: number
  data?: T
  errorCode?: string
  errorMessage?: string
}

export type ExperimentalWriteTransport = (params: {
  creds: LcuCredentials
  path: string
  method: ExperimentalWriteMethod
  body?: unknown
  timeoutMs: number
}) => Promise<ExperimentalWriteResult>

let writeAgent: https.Agent | null = null

export function releaseExperimentalWriteAgent(): void {
  writeAgent?.destroy()
  writeAgent = null
}

/**
 * Physical hard-gate checked in main process before ANY non-GET LCU request can leave the app.
 */
export function assertExperimentalWriteAllowed(
  prefs: ExperimentalClientWritePreferences | undefined | null,
  feature: ExperimentalWriteFeature
): { allowed: true } | { allowed: false; code: string; reason: string } {
  if (!isExperimentalWriteMasterActive(prefs) || !prefs) {
    return {
      allowed: false,
      code: 'EXPERIMENTAL_DISABLED',
      reason: '实验性客户端交互未开启或尚未确认风险'
    }
  }
  switch (feature) {
    case 'spell-sync':
      return prefs.enableSpellSync
        ? { allowed: true }
        : { allowed: false, code: 'FEATURE_DISABLED', reason: '未开启「一键推荐召唤师技能」' }
    case 'item-sets':
      return prefs.enableItemSets
        ? { allowed: true }
        : { allowed: false, code: 'FEATURE_DISABLED', reason: '未开启「商店多套流派出装方案」' }
    case 'auto-accept':
      return prefs.enableAutoAccept
        ? { allowed: true }
        : { allowed: false, code: 'FEATURE_DISABLED', reason: '未开启「自动接受对局」' }
    case 'auto-skip-honor':
      return prefs.enableAutoSkipHonor
        ? { allowed: true }
        : { allowed: false, code: 'FEATURE_DISABLED', reason: '未开启「自动跳过赞誉」' }
    case 'auto-play-again':
      return prefs.enableAutoPlayAgain
        ? { allowed: true }
        : { allowed: false, code: 'FEATURE_DISABLED', reason: '未开启「结算后自动回到房间」' }
    case 'bench-instant-swap':
      return prefs.enableBenchInstantSwap && prefs.benchInstantSwapAcknowledged
        ? { allowed: true }
        : {
            allowed: false,
            code: 'FEATURE_DISABLED',
            reason: '未开启或未确认高风险「手动 CD 内直换」'
          }
    case 'bench-auto-snipe':
      return prefs.enableBenchAutoSnipe && prefs.benchAutoSnipeAcknowledged
        ? { allowed: true }
        : {
            allowed: false,
            code: 'FEATURE_DISABLED',
            reason: '未开启或未确认极高风险「自动抢替补席」'
          }
  }
}

function isSafeLcuPath(path: string): boolean {
  return path.startsWith('/') && !path.startsWith('//') && !path.includes('..')
}

export function defaultExperimentalWriteTransport(params: {
  creds: LcuCredentials
  path: string
  method: ExperimentalWriteMethod
  body?: unknown
  timeoutMs: number
}): Promise<ExperimentalWriteResult> {
  const { creds, path, method, body, timeoutMs } = params
  writeAgent ??= new https.Agent({
    rejectUnauthorized: false,
    keepAlive: false,
    maxSockets: 2
  })
  const agent = writeAgent
  const payload = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf-8')
  const auth = Buffer.from(`riot:${creds.token}`).toString('base64')

  return new Promise((resolve) => {
    const req = https.request(
      {
        hostname: '127.0.0.1',
        port: Number(creds.port),
        path,
        method,
        headers: {
          Accept: 'application/json',
          Authorization: `Basic ${auth}`,
          ...(payload
            ? { 'Content-Type': 'application/json', 'Content-Length': String(payload.length) }
            : { 'Content-Length': '0' })
        },
        agent,
        signal: AbortSignal.timeout(timeoutMs),
        timeout: timeoutMs
      },
      (res) => {
        const statusCode = res.statusCode ?? 0
        const chunks: Buffer[] = []
        let size = 0
        res.on('error', () =>
          resolve({
            ok: false,
            statusCode,
            errorCode: 'RESPONSE_ERROR',
            errorMessage: '客户端响应中断'
          })
        )
        res.on('aborted', () =>
          resolve({
            ok: false,
            statusCode,
            errorCode: 'RESPONSE_ABORTED',
            errorMessage: '客户端连接中断'
          })
        )
        res.on('data', (chunk) => {
          size += chunk.length
          if (size <= 512_000) chunks.push(Buffer.from(chunk))
        })
        res.on('end', () => {
          const ok = statusCode >= 200 && statusCode < 300
          const rawText = Buffer.concat(chunks).toString('utf-8').trim()
          let parsed: unknown = undefined
          if (rawText.length > 0) {
            try {
              parsed = JSON.parse(rawText) as unknown
            } catch {
              parsed = undefined
            }
          }
          resolve(
            ok
              ? { ok: true, statusCode, data: parsed }
              : {
                  ok: false,
                  statusCode,
                  data: parsed,
                  errorCode: `HTTP_${statusCode}`,
                  errorMessage: `客户端拒绝操作（HTTP ${statusCode}）`
                }
          )
        })
      }
    )
    req.on('error', () =>
      resolve({
        ok: false,
        statusCode: 0,
        errorCode: 'NETWORK_ERROR',
        errorMessage: '本机客户端未响应'
      })
    )
    req.on('timeout', () => {
      req.destroy()
      resolve({
        ok: false,
        statusCode: 0,
        errorCode: 'TIMEOUT',
        errorMessage: '客户端请求超时'
      })
    })
    if (payload) req.write(payload)
    req.end()
  })
}

/**
 * Sole non-GET LCU write gateway in the entire application.
 * Always enforces master switch + risk acknowledgment + per-feature flag before dispatching.
 */
export async function lcuExperimentalWrite<T = unknown>(params: {
  creds: LcuCredentials | null
  prefs: ExperimentalClientWritePreferences | undefined | null
  feature: ExperimentalWriteFeature
  path: string
  method: ExperimentalWriteMethod
  body?: unknown
  timeoutMs?: number
  transport?: ExperimentalWriteTransport
}): Promise<ExperimentalWriteResult<T>> {
  const {
    creds,
    prefs,
    feature,
    path,
    method,
    body,
    timeoutMs = 3000,
    transport = defaultExperimentalWriteTransport
  } = params

  const gate = assertExperimentalWriteAllowed(prefs, feature)
  if (!gate.allowed) {
    logDiag('EXP-LCU', `blocked feature=${feature} code=${gate.code}`)
    return {
      ok: false,
      statusCode: 0,
      errorCode: gate.code,
      errorMessage: gate.reason
    }
  }
  if (!creds) {
    logDiag('EXP-LCU', `offline feature=${feature}`)
    return {
      ok: false,
      statusCode: 0,
      errorCode: 'CLIENT_OFFLINE',
      errorMessage: '未检测到正在运行的英雄联盟客户端'
    }
  }
  if (!isSafeLcuPath(path)) {
    logDiag('EXP-LCU', `invalid-path feature=${feature}`)
    return {
      ok: false,
      statusCode: 0,
      errorCode: 'INVALID_PATH',
      errorMessage: '无效的客户端接口路径'
    }
  }

  const res = await transport({ creds, path, method, body, timeoutMs })
  const lcuErrCode =
    !res.ok &&
    res.data &&
    typeof res.data === 'object' &&
    typeof (res.data as Record<string, unknown>).errorCode === 'string'
      ? String((res.data as Record<string, unknown>).errorCode)
          .replace(/[^A-Za-z0-9_.-]/g, '')
          .slice(0, 40)
      : ''
  // Sanitized log: record feature, HTTP method & status without leaking summonerId, token or body.
  logDiag(
    'EXP-LCU',
    `write feature=${feature} method=${method} ok=${res.ok} status=${res.statusCode}${res.errorCode ? ` code=${res.errorCode}` : ''}${lcuErrCode ? ` lcu=${lcuErrCode}` : ''}`
  )
  return res as ExperimentalWriteResult<T>
}
