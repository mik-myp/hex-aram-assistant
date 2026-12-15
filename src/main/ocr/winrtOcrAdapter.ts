import { existsSync } from 'node:fs'
import { app } from 'electron'
import type { AugmentMeta } from '@shared/types'
import { matchWordsAdaptiveColumns, type ParsedOcrPass, type StripGeometryHint } from './ocrColumnMatcher'
import {
  getNativeOcrSupportState, isNativeOcrWorkerAlive, recognizeNativeOcr, terminateNativeOcrWorker
} from './winrtNativeHelper'
import { resolveNativeOcrHelperPath } from './winrtNativeProtocol'

export { matchWordsAdaptiveColumns, type ParsedOcrPass, type StripGeometryHint } from './ocrColumnMatcher'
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
    isPackaged, resourcesPath: process.resourcesPath ?? '',
    appPath: app.getAppPath?.() ?? process.cwd(), cwd: process.cwd(), exists: existsSync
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

export function isWinrtWorkerAlive(): boolean {
  return isNativeOcrWorkerAlive()
}

export async function terminateWinrtOcrWorker(): Promise<void> {
  await terminateNativeOcrWorker()
}

export async function tryWindowsNativeOcrOnBuffer(
  pngBuf: Buffer, stripWidthHint: number, augments: Record<string, AugmentMeta>,
  onActivity?: () => void, geomHint?: StripGeometryHint
): Promise<WinNativeOcrOutcome> {
  if (process.platform !== 'win32') return { status: 'unsupported' }
  const { path } = selectBackend()
  if (!path) return { status: 'error', errorCode: 'helper-missing' }
  onActivity?.()
  const line = await recognizeNativeOcr(pngBuf, path)
  if (line.kind === 'unsupported') return { status: 'unsupported' }
  if (line.kind === 'error') return { status: 'error', errorCode: line.errorCode }
  if (line.kind !== 'result') return { status: 'error', errorCode: 'protocol' }
  return { status: 'ok', pass: matchWordsAdaptiveColumns(
    line.words, stripWidthHint, line.text.split(/[\r\n]+/).map(s => s.trim()).filter(Boolean), augments, geomHint
  ) }
}
