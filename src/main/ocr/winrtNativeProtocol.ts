import { join } from 'node:path'
import type { OcrWord } from './ocrColumnMatcher'

export const HBO1_MAGIC = 0x314f4248
export const QUIT_MAGIC = 0x54495551
export const MAX_FRAME_DIM = 4096
export const MAX_FRAME_BYTES = 32 * 1024 * 1024
export const MAX_NATIVE_LINE_BYTES = 4 * 1024 * 1024

export type NativeOcrLine =
  | { kind: 'ready'; language: string }
  | { kind: 'unsupported' }
  | { kind: 'error'; errorCode: string }
  | { kind: 'result'; text: string; words: OcrWord[] }

export function encodeNativeOcrFrame(bgra: Buffer, width: number, height: number): Buffer {
  if (![width, height].every((n) => Number.isInteger(n) && n >= 1 && n <= MAX_FRAME_DIM)) {
    throw new RangeError('Invalid native OCR frame dimensions')
  }
  const bytes = width * height * 4
  if (bytes > MAX_FRAME_BYTES || bgra.length !== bytes) {
    throw new RangeError('Invalid native OCR frame byte length')
  }
  const frame = Buffer.allocUnsafe(12 + bytes)
  frame.writeUInt32LE(HBO1_MAGIC, 0)
  frame.writeUInt32LE(width, 4)
  frame.writeUInt32LE(height, 8)
  bgra.copy(frame, 12)
  return frame
}

export function encodeNativeQuitFrame(): Buffer {
  const frame = Buffer.alloc(12)
  frame.writeUInt32LE(QUIT_MAGIC, 0)
  return frame
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isWord(value: unknown): value is OcrWord {
  if (!isRecord(value) || typeof value.t !== 'string') return false
  const { x0, x1, y0, y1 } = value
  return (
    [x0, x1, y0, y1].every(
      (n) => typeof n === 'number' && Number.isFinite(n) && n >= 0 && n <= MAX_FRAME_DIM
    ) &&
    (x1 as number) >= (x0 as number) &&
    (y1 as number) >= (y0 as number)
  )
}

/** Every untrusted response is either validated or reduced to a content-free error code. */
export function parseNativeOcrLine(line: string): NativeOcrLine {
  const invalid: NativeOcrLine = { kind: 'error', errorCode: 'protocol' }
  if (Buffer.byteLength(line, 'utf8') > MAX_NATIVE_LINE_BYTES) return invalid
  const value = line.endsWith('\r') ? line.slice(0, -1) : line
  const ready = /^READY:(zh(?:-[A-Za-z0-9]{1,8})*)$/i.exec(value)
  if (ready) return { kind: 'ready', language: ready[1] }
  if (value === 'UNSUPPORTED') return { kind: 'unsupported' }
  if (value.startsWith('ERROR:')) {
    const safe =
      /^ERROR:(?:init|bounds|header|body|magic|bitmap|recognize|cleanup|json)(?::-?\d+)?$/.test(
        value
      ) ||
      /^ERROR:(?:(?:header|body):(?:io|truncated)|header:magic|bounds:(?:quit|dimensions|bytes)|(?:body|bitmap|recognize|json|cleanup):(?:memory|exception)|stdin:binary|args)$/.test(
        value
      )
    return { kind: 'error', errorCode: safe ? value.slice(6) : 'worker-error' }
  }
  try {
    const parsed: unknown = JSON.parse(value)
    if (
      !isRecord(parsed) ||
      parsed.ok !== true ||
      typeof parsed.text !== 'string' ||
      !Array.isArray(parsed.words) ||
      !parsed.words.every(isWord)
    )
      return invalid
    return {
      kind: 'result',
      text: parsed.text,
      words: parsed.words.map((w) => ({
        t: w.t,
        x0: w.x0,
        x1: w.x1,
        y0: w.y0,
        y1: w.y1
      }))
    }
  } catch {
    return invalid
  }
}

export function resolveNativeOcrHelperPath({
  isPackaged,
  resourcesPath,
  appPath,
  cwd,
  exists,
  pathApi = { join }
}: {
  isPackaged: boolean
  resourcesPath: string
  appPath: string
  cwd: string
  exists: (path: string) => boolean
  pathApi?: Pick<typeof import('node:path'), 'join'>
}): string | null {
  const candidates = isPackaged
    ? [pathApi.join(resourcesPath, 'native', 'hexbuddy-ocr.exe')]
    : [appPath, cwd].map((root) => pathApi.join(root, 'resources', 'native', 'hexbuddy-ocr.exe'))
  return candidates.find((candidate) => exists(candidate)) ?? null
}
