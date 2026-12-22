import { Buffer } from 'node:buffer'
import { join, win32 } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import {
  HBO1_MAGIC,
  QUIT_MAGIC,
  MAX_FRAME_DIM,
  MAX_FRAME_BYTES,
  MAX_NATIVE_LINE_BYTES,
  encodeNativeOcrFrame,
  encodeNativeQuitFrame,
  parseNativeOcrLine,
  resolveNativeOcrHelperPath
} from '../src/main/ocr/winrtNativeProtocol'

const protocolError = { kind: 'error', errorCode: 'protocol' }
const word = { t: '海克斯', x0: 12, x1: 58, y0: 4, y1: 20 }
const response = (overrides: Record<string, unknown> = {}) =>
  JSON.stringify({ ok: true, text: '海克斯强化', words: [word], ...overrides })

describe('Phase 4 native OCR binary request contract', () => {
  it('exports the fixed wire magic and safety limits', () => {
    expect(HBO1_MAGIC).toBe(0x314f4248)
    expect(QUIT_MAGIC).toBe(0x54495551)
    expect(MAX_FRAME_DIM).toBe(4096)
    expect(MAX_FRAME_BYTES).toBe(33_554_432)
    expect(MAX_NATIVE_LINE_BYTES).toBe(4_194_304)
  })

  it('writes an exact 12-byte LE HBO1 header followed by unchanged binary BGRA bytes', () => {
    const bgra = Buffer.from([0, 255, 10, 26, 13, 128, 34, 92, 1, 2, 3, 4, 250, 251, 252, 253])
    const before = Buffer.from(bgra)
    const frame = encodeNativeOcrFrame(bgra, 2, 2)
    const header = Buffer.from([0x48, 0x42, 0x4f, 0x31, 2, 0, 0, 0, 2, 0, 0, 0])
    expect(Buffer.isBuffer(frame)).toBe(true)
    expect(frame).toEqual(Buffer.concat([header, before]))
    expect(frame.length).toBe(28)
    expect(bgra).toEqual(before)
    bgra.fill(0)
    expect(frame.subarray(12)).toEqual(before)
  })

  it('encodes both dimension bytes in little-endian order without interchanging axes', () => {
    const frame = encodeNativeOcrFrame(Buffer.alloc(258 * 515 * 4, 0x1a), 258, 515)
    expect(frame.subarray(0, 12)).toEqual(
      Buffer.from([0x48, 0x42, 0x4f, 0x31, 0x02, 0x01, 0, 0, 0x03, 0x02, 0, 0])
    )
    expect(frame.readUInt32LE(0)).toBe(0x314f4248)
    expect(frame.readUInt32LE(4)).toBe(258)
    expect(frame.readUInt32LE(8)).toBe(515)
  })

  it('copies only the supplied Buffer view, without leaking the backing allocation', () => {
    const backing = Buffer.from([99, 99, 1, 2, 3, 4, 99, 99])
    const frame = encodeNativeOcrFrame(backing.subarray(2, 6), 1, 1)
    expect(frame.length).toBe(16)
    expect(frame.subarray(12)).toEqual(Buffer.from([1, 2, 3, 4]))
    frame[12] = 255
    expect(backing[2]).toBe(1)
  })

  it.each([
    [1, 1],
    [4096, 1],
    [1, 4096],
    [4096, 2048],
    [2048, 4096]
  ])('accepts inclusive dimension and 32 MiB limits for %i x %i', (width, height) => {
    const bytes = width * height * 4
    const bgra = Buffer.alloc(bytes, 0xa5)
    const frame = encodeNativeOcrFrame(bgra, width, height)
    expect(frame.length).toBe(12 + bytes)
    expect(frame.readUInt32LE(4)).toBe(width)
    expect(frame.readUInt32LE(8)).toBe(height)
    expect(frame.subarray(12).equals(bgra)).toBe(true)
  })

  it.each([
    [4096, 2049],
    [2049, 4096]
  ])(
    'rejects %i x %i even with the correct BGRA length when it exceeds 32 MiB',
    (width, height) => {
      const bgra = Buffer.alloc(width * height * 4)
      expect(() => encodeNativeOcrFrame(bgra, width, height)).toThrow(RangeError)
    }
  )

  describe.each(['width', 'height'] as const)('invalid %s', (axis) => {
    it.each([
      ['zero', 0, 0],
      ['negative zero', -0, 0],
      ['negative', -1, 0],
      ['subpixel', 0.25, 1],
      ['fraction', 1.25, 5],
      ['fraction below cap', 4095.5, 16_382],
      ['fraction above cap', 4096.25, 16_385],
      ['above cap', 4097, 16_388],
      ['uint32 wrap', 2 ** 32 + 1, 0],
      ['uint32 boundary', 2 ** 32, 0],
      ['unsafe integer', Number.MAX_SAFE_INTEGER + 1, 0],
      ['maximum number', Number.MAX_VALUE, 0],
      ['NaN', NaN, 0],
      ['positive infinity', Infinity, 0],
      ['negative infinity', -Infinity, 0]
    ] as const)('rejects %s without truncation or overflow', (_label, value, bytes) => {
      const [width, height] = axis === 'width' ? [value, 1] : [1, value]
      expect(() => encodeNativeOcrFrame(Buffer.alloc(bytes), width, height)).toThrow(RangeError)
    })
  })

  it.each([0, 1, 2, 3, 5, 8, 12, 16])('rejects a 1 x 1 frame with %i BGRA bytes', (bytes) => {
    expect(() => encodeNativeOcrFrame(Buffer.alloc(bytes), 1, 1)).toThrow(RangeError)
  })

  it.each([4, 7, 9])('rejects a truncated or overlong two-pixel body with %i bytes', (bytes) => {
    expect(() => encodeNativeOcrFrame(Buffer.alloc(bytes), 2, 1)).toThrow(RangeError)
  })

  it('returns an independent, header-only QUIT Buffer with zero width and height', () => {
    const frame = encodeNativeQuitFrame()
    const expected = Buffer.from([0x51, 0x55, 0x49, 0x54, 0, 0, 0, 0, 0, 0, 0, 0])
    expect(Buffer.isBuffer(frame)).toBe(true)
    expect(frame).toEqual(expected)
    expect(frame.readUInt32LE(0)).toBe(0x54495551)
    expect(frame.readUInt32LE(4)).toBe(0)
    expect(frame.readUInt32LE(8)).toBe(0)
    frame.fill(255)
    expect(encodeNativeQuitFrame()).toEqual(expected)
  })
})

describe('Phase 4 native OCR handshake and sanitized errors', () => {
  it.each(['zh', 'zh-CN', 'zh-Hans', 'zh-Hans-CN', 'zh-Hant-TW', 'zh-Hant-HK', 'ZH-hans-cn'])(
    'accepts a Chinese READY tag and preserves its spelling: %s',
    (language) => {
      expect(parseNativeOcrLine(`READY:${language}`)).toStrictEqual({ kind: 'ready', language })
    }
  )

  it('accepts UTF-8 CRLF lines after the stdout reader consumes each LF delimiter', () => {
    const stdout = Buffer.from(
      `READY:zh-Hans-CN\r\nUNSUPPORTED\r\nERROR:bounds\r\n${response()}\r\n`
    )
    const lines = stdout.toString('utf8').split('\n').slice(0, -1)
    expect(lines.map(parseNativeOcrLine)).toStrictEqual([
      { kind: 'ready', language: 'zh-Hans-CN' },
      { kind: 'unsupported' },
      { kind: 'error', errorCode: 'bounds' },
      { kind: 'result', text: '海克斯强化', words: [word] }
    ])
  })

  it.each([
    '',
    'READY:',
    'READY:en-US',
    'READY:中文',
    'READY:zh_CN',
    'READY:zh-',
    'READY:zh--CN',
    'READY:zh-123456789',
    'READY:zh-CN secret',
    ' READY:zh-CN',
    'READY:zh-CN\0',
    'READY:zh-CN\nREADY:zh-TW',
    'unsupported',
    'UNSUPPORTED:reason',
    'UNSUPPORTED ',
    'debug log'
  ])('rejects an unknown or malformed control line: %j', (line) => {
    expect(parseNativeOcrLine(line)).toStrictEqual(protocolError)
  })

  it('recognizes an exact UNSUPPORTED response', () => {
    expect(parseNativeOcrLine('UNSUPPORTED')).toStrictEqual({ kind: 'unsupported' })
  })

  it.each(['init', 'bounds', 'header', 'body', 'magic', 'bitmap', 'recognize', 'cleanup'])(
    'retains only an approved error stage and optional decimal HRESULT: %s',
    (stage) => {
      for (const suffix of ['', ':0', ':-2147024809', ':2147942487']) {
        expect(parseNativeOcrLine(`ERROR:${stage}${suffix}`)).toStrictEqual({
          kind: 'error',
          errorCode: `${stage}${suffix}`
        })
      }
    }
  )

  it.each([
    'header:io',
    'header:truncated',
    'header:magic',
    'body:io',
    'body:truncated',
    'bounds:quit',
    'bounds:dimensions',
    'bounds:bytes',
    'body:memory',
    'bitmap:memory',
    'recognize:exception',
    'json:-2147024809',
    'json:memory',
    'cleanup:exception',
    'stdin:binary',
    'args'
  ])('retains a fixed reason emitted by the C++ helper: %s', (errorCode) => {
    expect(parseNativeOcrLine(`ERROR:${errorCode}`)).toEqual({ kind: 'error', errorCode })
  })

  it.each([
    'ERROR:',
    'ERROR:unknown',
    'ERROR:recognize:',
    'ERROR:recognize:+1',
    'ERROR:recognize:0x80070057',
    'ERROR:recognize:1.5',
    'ERROR:recognize:NaN',
    'ERROR:recognize:Infinity',
    'ERROR:recognize:-2147024809:私密识别文本',
    'ERROR:recognize:账号 password=secret',
    `ERROR:${win32.join('C:\\', 'Users', 'private-player', 'frame.png')}`,
    'ERROR:init\nREADY:zh-CN',
    'ERROR:bounds\0',
    'ERROR:bitmap:42 secret'
  ])('reduces unknown errors to a content-free code: %j', (line) => {
    expect(parseNativeOcrLine(line)).toStrictEqual({ kind: 'error', errorCode: 'worker-error' })
  })
})

describe('Phase 4 native OCR untrusted NDJSON results', () => {
  it('decodes literal JSON escapes in text and words without changing Chinese or coordinates', () => {
    const line = String.raw`{"ok":true,"text":"海克斯\"双引号\"\\路径\u0000\u0001\b\f\n\r\t\u001f\uD83D\uDE00","words":[{"t":"\"词\"\\\n\u0000","x0":12.5,"x1":58.75,"y0":4.25,"y1":20.5}]}`
    expect(parseNativeOcrLine(line)).toStrictEqual({
      kind: 'result',
      text: '海克斯"双引号"\\路径\0\x01\b\f\n\r\t\x1f😀',
      words: [{ t: '"词"\\\n\0', x0: 12.5, x1: 58.75, y0: 4.25, y1: 20.5 }]
    })
  })

  it('accepts empty text and an empty word list', () => {
    expect(parseNativeOcrLine(response({ text: '', words: [] }))).toStrictEqual({
      kind: 'result',
      text: '',
      words: []
    })
  })

  it('preserves word order, fractional coordinates, and the inclusive 0..4096 bounds', () => {
    const words = [
      { t: '右', x0: 4096, x1: 4096, y0: 4096, y1: 4096 },
      { t: '左', x0: 0, x1: 4096, y0: 0, y1: 4096 },
      { t: '', x0: 0, x1: 0, y0: 0, y1: 0 },
      { t: '中', x0: 0.125, x1: 4095.875, y0: 0.25, y1: 4095.75 }
    ]
    expect(parseNativeOcrLine(response({ words }))).toStrictEqual({
      kind: 'result',
      text: '海克斯强化',
      words
    })
  })

  it('removes unknown root and word fields, including JSON prototype-shaped keys', () => {
    const line = String.raw`{"ok":true,"text":"海克斯强化","words":[{"t":"海克斯","x0":12,"x1":58,"y0":4,"y1":20,"confidence":99,"raw":"private","__proto__":{"polluted":true},"constructor":{"prototype":{"polluted":true}}}],"debug":"private","__proto__":{"polluted":true}}`
    const result = parseNativeOcrLine(line)
    expect(result).toStrictEqual({ kind: 'result', text: '海克斯强化', words: [word] })
    expect(Object.getPrototypeOf(result)).toBe(Object.prototype)
    if (result.kind !== 'result') throw new Error('Expected a sanitized OCR result')
    expect(Object.getPrototypeOf(result.words[0])).toBe(Object.prototype)
  })

  it.each([
    'null',
    'true',
    '1',
    '"ocr text"',
    '[]',
    '[{"ok":true,"text":"","words":[]}]',
    '{}',
    '{',
    '{"ok":true',
    '{"ok":true,"text":"unterminated,"words":[]}',
    '{"ok":true,"text":"raw\nnewline","words":[]}',
    String.raw`{"ok":true,"text":"\x00","words":[]}`,
    '{"ok":true,"text":"","words":[],}',
    `${response()}${response()}`
  ])('rejects malformed JSON and non-object payloads: %j', (line) => {
    expect(parseNativeOcrLine(line)).toStrictEqual(protocolError)
  })

  it.each([
    { ok: undefined },
    { ok: false },
    { ok: 'true' },
    { ok: 1 },
    { text: undefined },
    { text: null },
    { text: 123 },
    { text: [] },
    { text: {} },
    { words: undefined },
    { words: null },
    { words: {} },
    { words: '海克斯' }
  ])('requires exact result field types: %j', (fields) => {
    expect(parseNativeOcrLine(response(fields))).toStrictEqual(protocolError)
  })

  it.each(
    [
      null,
      true,
      1,
      '海克斯',
      [],
      {},
      { ...word, t: undefined },
      { ...word, t: 1 },
      { ...word, t: null },
      { ...word, t: {} },
      { ...word, t: [] }
    ].map((invalidWord) => ({ invalidWord }))
  )('rejects the entire response when a word is invalid: %j', ({ invalidWord }) => {
    expect(parseNativeOcrLine(response({ words: [word, invalidWord, word] }))).toStrictEqual(
      protocolError
    )
  })

  describe.each(['x0', 'x1', 'y0', 'y1'] as const)('word coordinate %s', (coordinate) => {
    it.each([
      ['missing', undefined],
      ['null', null],
      ['string', '12'],
      ['boolean', true],
      ['array', []],
      ['object', {}],
      ['negative', -Number.MIN_VALUE],
      ['above bound', 4096.0001],
      ['huge finite number', Number.MAX_VALUE]
    ])('rejects %s without coercion or clamping', (_label, value) => {
      expect(
        parseNativeOcrLine(response({ words: [{ ...word, [coordinate]: value }] }))
      ).toStrictEqual(protocolError)
    })

    it.each(['1e309', '-1e309', 'NaN', 'Infinity', '-Infinity'])(
      'rejects non-finite numeric wire tokens: %s',
      (token) => {
        // JSON.stringify(Infinity) becomes null; exponent overflow exercises the finite-number guard.
        const line = response({ words: [{ ...word, [coordinate]: '__numeric_token__' }] }).replace(
          '"__numeric_token__"',
          token
        )
        expect(parseNativeOcrLine(line)).toStrictEqual(protocolError)
      }
    )
  })

  it.each([
    { ...word, x0: 59 },
    { ...word, y0: 21 }
  ])('rejects reversed word bounds: %j', (invalidWord) => {
    expect(parseNativeOcrLine(response({ words: [invalidWord] }))).toStrictEqual(protocolError)
  })
})

describe('Phase 4 native OCR 4 MiB UTF-8 line budget', () => {
  function sizedResponse(bytes: number, glyph: string): { line: string; text: string } {
    const prefix = '{"ok":true,"text":"',
      suffix = '","words":[]}'
    const available = bytes - Buffer.byteLength(prefix + suffix, 'utf8')
    const glyphBytes = Buffer.byteLength(glyph, 'utf8')
    const text =
      glyph.repeat(Math.floor(available / glyphBytes)) + 'a'.repeat(available % glyphBytes)
    return { line: prefix + text + suffix, text }
  }

  it.each(['a', '汉', '😀'])('accepts exactly 4 MiB measured as UTF-8 bytes: %s', (glyph) => {
    const { line, text } = sizedResponse(4_194_304, glyph)
    expect(Buffer.byteLength(line, 'utf8')).toBe(4_194_304)
    expect(parseNativeOcrLine(line)).toStrictEqual({ kind: 'result', text, words: [] })
  })

  it.each(['a', '汉', '😀'])(
    'rejects a valid result one UTF-8 byte over the limit: %s',
    (glyph) => {
      const { line } = sizedResponse(4_194_305, glyph)
      expect(Buffer.byteLength(line, 'utf8')).toBe(4_194_305)
      if (glyph !== 'a') expect(line.length).toBeLessThan(4_194_304)
      expect(parseNativeOcrLine(line)).toStrictEqual(protocolError)
    }
  )

  it('applies the byte budget to control lines before error classification', () => {
    const line = 'ERROR:' + 'x'.repeat(4_194_304 - Buffer.byteLength('ERROR:') + 1)
    expect(parseNativeOcrLine(line)).toStrictEqual(protocolError)
  })
})

describe('Phase 4 native OCR Windows helper discovery', () => {
  const roots = {
    resourcesPath: win32.join('C:\\', 'Program Files', '海斗军师', 'resources'),
    appPath: win32.join('D:\\', 'work area', 'HexBuddy'),
    cwd: win32.join('E:\\', 'checkout', 'HexBuddy'),
    pathApi: win32
  }
  const packaged = win32.join(roots.resourcesPath, 'native', 'hexbuddy-ocr.exe')
  const fromApp = win32.join(roots.appPath, 'resources', 'native', 'hexbuddy-ocr.exe')
  const fromCwd = win32.join(roots.cwd, 'resources', 'native', 'hexbuddy-ocr.exe')

  it('uses only resources/native/hexbuddy-ocr.exe in a packaged Windows app', () => {
    const exists = vi.fn(() => true)
    expect(resolveNativeOcrHelperPath({ ...roots, isPackaged: true, exists })).toBe(packaged)
    expect(exists.mock.calls).toStrictEqual([[packaged]])
  })

  it('returns null when the packaged helper is missing even if development copies exist', () => {
    const exists = vi.fn((candidate: string) => candidate === fromApp || candidate === fromCwd)
    expect(resolveNativeOcrHelperPath({ ...roots, isPackaged: true, exists })).toBeNull()
    expect(exists.mock.calls).toStrictEqual([[packaged]])
  })

  it('prefers appPath over cwd when both development helpers exist', () => {
    const exists = vi.fn(() => true)
    expect(resolveNativeOcrHelperPath({ ...roots, isPackaged: false, exists })).toBe(fromApp)
    expect(exists.mock.calls).toStrictEqual([[fromApp]])
  })

  it('falls back from appPath to cwd in development in the required order', () => {
    const exists = vi.fn((candidate: string) => candidate === fromCwd)
    expect(resolveNativeOcrHelperPath({ ...roots, isPackaged: false, exists })).toBe(fromCwd)
    expect(exists.mock.calls).toStrictEqual([[fromApp], [fromCwd]])
  })

  it('returns null when both development helpers are absent, ignoring resourcesPath', () => {
    const exists = vi.fn((candidate: string) => candidate === packaged)
    expect(resolveNativeOcrHelperPath({ ...roots, isPackaged: false, exists })).toBeNull()
    expect(exists.mock.calls).toStrictEqual([[fromApp], [fromCwd]])
  })

  it.each([true, false])('handles Windows UNC roots with isPackaged=%s', (isPackaged) => {
    const uncRoot = win32.join(String.raw`\\fileserver\共享目录`, 'HexBuddy')
    const expected = win32.join(uncRoot, 'resources', 'native', 'hexbuddy-ocr.exe')
    const exists = vi.fn((candidate: string) => candidate === expected)
    expect(
      resolveNativeOcrHelperPath({
        ...roots,
        isPackaged,
        resourcesPath: win32.join(uncRoot, 'resources'),
        appPath: uncRoot,
        exists
      })
    ).toBe(expected)
    expect(exists.mock.calls).toStrictEqual([[expected]])
  })

  it.each([true, false])('uses node:path by default with isPackaged=%s', (isPackaged) => {
    const appPath = join('workspace', 'HexBuddy'),
      resourcesPath = join(appPath, 'resources')
    const expected = join(resourcesPath, 'native', 'hexbuddy-ocr.exe')
    const exists = vi.fn((candidate: string) => candidate === expected)
    expect(
      resolveNativeOcrHelperPath({ isPackaged, resourcesPath, appPath, cwd: 'other', exists })
    ).toBe(expected)
    expect(exists.mock.calls).toStrictEqual([[expected]])
  })
})
