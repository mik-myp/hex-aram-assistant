import { existsSync } from 'node:fs'
import { app } from 'electron'
import type { AugmentMeta } from '@shared/types'
import { matchWordsAdaptiveColumns, type StripGeometryHint } from './ocrColumnMatcher'
import {
  getNativeOcrSupportState, isNativeOcrWorkerAlive, recognizeNativeOcr, terminateNativeOcrWorker
} from './winrtNativeHelper'
import { resolveNativeOcrHelperPath } from './winrtNativeProtocol'
import * as powershell from './winrtPowerShellHelper'

export { matchWordsAdaptiveColumns, type ParsedOcrPass, type StripGeometryHint } from './ocrColumnMatcher'
export type { WinNativeOcrOutcome } from './winrtPowerShellHelper'
type Backend = 'native-helper' | 'powershell' | 'none'

function selectBackend(): { backend: Backend; path: string | null } {
  if (process.platform !== 'win32') return { backend: 'none', path: null }
  const isPackaged = app.isPackaged === true
  const forced = process.env.HEXBUDDY_WINRT_BACKEND
  const path = resolveNativeOcrHelperPath({
    isPackaged, resourcesPath: process.resourcesPath ?? '',
    appPath: app.getAppPath?.() ?? process.cwd(), cwd: process.cwd(), exists: existsSync
  })
  if (forced === 'powershell' && !isPackaged) return { backend: 'powershell', path: null }
  if (path) return { backend: 'native-helper', path }
  return { backend: isPackaged || forced === 'native' ? 'none' : 'powershell', path: null }
}

export function getWinrtOcrBackend(): Backend {
  return selectBackend().backend
}

export function getWinNativeOcrSupportState(): boolean | null {
  const backend = getWinrtOcrBackend()
  return backend === 'native-helper' ? getNativeOcrSupportState()
    : backend === 'powershell' ? powershell.getWinNativeOcrSupportState() : null
}

export function isWinrtWorkerAlive(): boolean {
  return isNativeOcrWorkerAlive() || powershell.isWinrtWorkerAlive()
}

export async function terminateWinrtOcrWorker(): Promise<void> {
  await Promise.all([terminateNativeOcrWorker(), powershell.terminateWinrtOcrWorker()])
}

export async function tryWindowsNativeOcrOnBuffer(
  pngBuf: Buffer, stripWidthHint: number, augments: Record<string, AugmentMeta>,
  onActivity?: () => void, geomHint?: StripGeometryHint
): Promise<powershell.WinNativeOcrOutcome> {
  if (process.platform !== 'win32') return { status: 'unsupported' }
  const { backend, path } = selectBackend()
  if (backend === 'powershell') {
    return powershell.tryWindowsNativeOcrOnBuffer(pngBuf, stripWidthHint, augments, onActivity, geomHint)
  }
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
