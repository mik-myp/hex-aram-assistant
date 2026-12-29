import { existsSync } from 'node:fs'
import { app } from 'electron'
import type { AugmentMeta } from '@shared/types'
import {
  matchWordsAdaptiveColumns,
  type ParsedOcrPass,
  type StripGeometryHint
} from './ocrColumnMatcher'
import {
  getLastNativeOcrError,
  getNativeOcrSupportState,
  isNativeOcrWorkerAlive,
  recognizeNativeOcr,
  recognizeNativeOcrBgra,
  recordNativeOcrHelperError,
  terminateNativeOcrWorker
} from './winrtNativeHelper'
import type { NativeOcrLine } from './winrtNativeProtocol'
import { perfTelemetry } from '../logger/perfTelemetry'
import { resolveNativeOcrHelperPath } from './winrtNativeProtocol'

export {
  matchWordsAdaptiveColumns,
  type ParsedOcrPass,
  type StripGeometryHint
} from './ocrColumnMatcher'
export interface WinNativeOcrOutcome {
  status: 'ok' | 'unsupported' | 'error'
  pass?: ParsedOcrPass
  errorCode?: string
}
type Backend = 'native-helper' | 'none'

function selectBackend(): { backend: Backend; path: string | null } {
  if (process.platform !== 'win32') return { backend: 'none', path: null }
  const isPackaged = app.isPackaged === true
  const path = resolveNativeOcrHelperPath({
    isPackaged,
    resourcesPath: process.resourcesPath ?? '',
    appPath: app.getAppPath?.() ?? process.cwd(),
    cwd: process.cwd(),
    exists: existsSync
  })
  if (path) return { backend: 'native-helper', path }
  return { backend: 'none', path: null }
}

export function getWinrtOcrBackend(): Backend {
  return selectBackend().backend
}

export function getWinNativeOcrSupportState(): boolean | null {
  return getNativeOcrSupportState()
}

export function getWinrtNativeOcrLastError(): string | null {
  return getLastNativeOcrError()
}

export function isWinrtWorkerAlive(): boolean {
  return isNativeOcrWorkerAlive()
}

export async function terminateWinrtOcrWorker(): Promise<void> {
  await terminateNativeOcrWorker()
}

export async function tryWindowsNativeOcrOnBuffer(
  pngBuf: Buffer,
  stripWidthHint: number,
  augments: Record<string, AugmentMeta>,
  onActivity?: () => void,
  geomHint?: StripGeometryHint
): Promise<WinNativeOcrOutcome> {
  return runNativeOcr(
    (path) => recognizeNativeOcr(pngBuf, path),
    stripWidthHint,
    augments,
    onActivity,
    geomHint
  )
}

export async function tryWindowsNativeOcrOnBgra(
  bgra: Buffer,
  width: number,
  height: number,
  augments: Record<string, AugmentMeta>,
  onActivity?: () => void,
  geomHint?: StripGeometryHint
): Promise<WinNativeOcrOutcome> {
  return runNativeOcr(
    (path) => recognizeNativeOcrBgra(bgra, width, height, path),
    width,
    augments,
    onActivity,
    geomHint
  )
}

async function runNativeOcr(
  recognize: (path: string) => Promise<NativeOcrLine>,
  stripWidthHint: number,
  augments: Record<string, AugmentMeta>,
  onActivity?: () => void,
  geomHint?: StripGeometryHint
): Promise<WinNativeOcrOutcome> {
  if (process.platform !== 'win32') return { status: 'unsupported' }
  const { path } = selectBackend()
  if (!path) {
    recordNativeOcrHelperError('helper-missing')
    return { status: 'error', errorCode: 'helper-missing' }
  }
  onActivity?.()
  const started = performance.now()
  const line = await recognize(path).finally(() =>
    perfTelemetry.record('winrtOcrCount', performance.now() - started)
  )
  if (line.kind === 'unsupported') return { status: 'unsupported' }
  if (line.kind === 'error') return { status: 'error', errorCode: line.errorCode }
  if (line.kind !== 'result') return { status: 'error', errorCode: 'protocol' }
  return {
    status: 'ok',
    pass: matchWordsAdaptiveColumns(
      line.words,
      stripWidthHint,
      line.text
        .split(/[\r\n]+/)
        .map((s) => s.trim())
        .filter(Boolean),
      augments,
      geomHint
    )
  }
}
