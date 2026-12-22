import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { deflateSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import {
  assertSanitizedReplayCase,
  isSafeFixturePath,
  runPerceptionReplayCase,
  summarizeReplaySuite
} from '../src/main/game/perceptionReplay'
import type { PerceptionReplayCase } from '../src/main/game/perceptionReplay'
import type { SerializedIconFingerprintMap } from '../src/shared/iconMatcher'
import {
  decodeReplayPng,
  probeReplayImage,
  synthesizeReplayCardBand
} from '../src/main/game/replayImageProbe'
import { readSeedBundle } from './helpers/regressionFixtures'

const fixtureBaseDir = path.resolve(__dirname, 'fixtures')
const replayDir = path.join(fixtureBaseDir, 'perception-replay')
const bundle = readSeedBundle()
const fingerprints = JSON.parse(
  readFileSync(
    path.resolve(__dirname, '../resources/seed-data/augment-icon-fingerprints.json'),
    'utf8'
  )
) as SerializedIconFingerprintMap
const cases = readdirSync(replayDir)
  .filter((name) => name.endsWith('.json'))
  .sort()
  .map(
    (name) => JSON.parse(readFileSync(path.join(replayDir, name), 'utf8')) as PerceptionReplayCase
  )
const dependencies = {
  bundle,
  fixtureBaseDir,
  fingerprints,
  readFixture: (name: string) => readFileSync(path.resolve(fixtureBaseDir, name))
}

describe('v1.0.6 sanitized production-state-machine replay', () => {
  it.each(cases)('$id passes without false records', (replay) => {
    const result = runPerceptionReplayCase(replay, dependencies)
    expect(result.failures).toEqual([])
    expect(result.passed).toBe(true)
    expect(result.metrics.falseRecords).toBe(0)
    expect(runPerceptionReplayCase(replay, dependencies)).toEqual(result)
  })

  it('measures the expanded suite and every metric dimension', () => {
    const summary = summarizeReplaySuite(
      cases.map((replay) => runPerceptionReplayCase(replay, dependencies))
    )
    expect(cases.length).toBeGreaterThanOrEqual(15)
    expect(summary).toMatchObject({
      cases: cases.length,
      passed: cases.length,
      failed: 0,
      recognitionTrackingAccuracy: 1,
      falseRecordRate: 0,
      preciseSixSecondDeltaAccuracy: 1,
      longCycleBackgroundAutoSettleRate: 1,
      confirmationTransitionAccuracy: 1,
      imageFixturePassRate: 1
    })
    expect(summary.totals.totalRecords).toBeGreaterThanOrEqual(7)
  })

  it.each([
    'puuid',
    'summonerName',
    'riotId',
    'accountId',
    '--remoting-auth-token',
    'data:image/png;base64,test',
    'C:\\Users\\redacted\\capture.png',
    '/Users/redacted/capture.png',
    '/home/redacted/capture.png'
  ])('rejects nested identifying text: %s', (value) => {
    const fixture = { ...cases[0], extra: { nested: [value] } } as unknown as PerceptionReplayCase
    expect(() => assertSanitizedReplayCase(fixture, fixtureBaseDir)).toThrow(/personal|unsanitized/)
  })

  it('scans nested keys and rejects malformed events or out-of-order timing', () => {
    expect(() =>
      assertSanitizedReplayCase(
        { ...cases[0], extra: { puuid: '' } } as unknown as PerceptionReplayCase,
        fixtureBaseDir
      )
    ).toThrow()
    expect(() =>
      runPerceptionReplayCase(
        { ...cases[0], events: [...cases[0].events, { type: 'new_match', atMs: 1 }] },
        dependencies
      )
    ).toThrow(/monotonic/)
    expect(() =>
      assertSanitizedReplayCase(
        { ...cases[0], schemaVersion: 2 } as unknown as PerceptionReplayCase,
        fixtureBaseDir
      )
    ).toThrow()
    expect(() =>
      assertSanitizedReplayCase(
        {
          ...cases[0],
          events: [{ type: 'unexpected', atMs: 0 }]
        } as unknown as PerceptionReplayCase,
        fixtureBaseDir
      )
    ).toThrow()
  })

  it('keeps CLI and TypeScript fixture boundaries equivalent on Windows and POSIX', async () => {
    const cli = (await import(
      pathToFileURL(path.resolve(__dirname, '../scripts/eval-perception-replay.mjs')).href
    )) as {
      resolveReplayDir: (dir: string | undefined, cwd: string, api: typeof path) => string
      isSafeFixturePath: typeof isSafeFixturePath
      resolveReplayReportPath: (
        output: string | undefined,
        cwd: string,
        api: typeof path
      ) => string | null
      parseReplayArgs: (args: string[]) => { output?: string }
    }
    expect(cli.resolveReplayDir(undefined, 'C:\\workspace\\hex', path.win32)).toBe(
      path.win32.resolve('C:\\workspace\\hex', 'tests', 'fixtures', 'perception-replay')
    )
    expect(cli.resolveReplayDir('replays', 'C:\\workspace', path.win32)).toBe(
      'C:\\workspace\\replays'
    )
    expect(cli.resolveReplayReportPath('.qa/replay/report.json', 'C:\\workspace', path.win32)).toBe(
      path.win32.resolve('C:\\workspace', '.qa', 'replay', 'report.json')
    )
    expect(cli.resolveReplayReportPath(undefined, 'C:\\workspace', path.win32)).toBeNull()
    expect(cli.parseReplayArgs(['--output', '.qa/replay/report.json']).output).toBe(
      '.qa/replay/report.json'
    )
    expect(() => cli.parseReplayArgs(['--output'])).toThrow(/requires a value/)
    for (const api of [path.posix, path.win32]) {
      const base = api.resolve('fixtures')
      for (const name of [
        '../escape.png',
        '..\\escape.png',
        '/capture.png',
        'C:\\capture.png',
        '\\\\server\\share\\capture.png',
        ''
      ]) {
        expect(isSafeFixturePath(base, name, api), name).toBe(false)
        expect(cli.isSafeFixturePath(base, name, api), name).toBe(false)
      }
      expect(isSafeFixturePath(base, 'safe/card.png', api)).toBe(true)
      expect(cli.isSafeFixturePath(base, 'safe\\card.png', api)).toBe(true)
    }
  })

  it('rejects fixture escape before invoking the image reader', () => {
    const fixture: PerceptionReplayCase = {
      ...cases[7],
      events: [{ type: 'image', atMs: 0, fixture: '../escape.png', expectedMatchedIds: [] }]
    }
    expect(() => runPerceptionReplayCase(fixture, dependencies)).toThrow(/escapes/)
  })
})

function pngChunk(type: string, payload: Buffer): Buffer {
  const chunk = Buffer.alloc(payload.length + 12)
  chunk.writeUInt32BE(payload.length)
  chunk.write(type, 4, 'ascii')
  payload.copy(chunk, 8)
  return chunk
}
function encodePng(channels: 3 | 4, filter: number) {
  const width = 3
  const height = 2
  const raw = Buffer.from(
    Array.from({ length: width * height * channels }, (_, index) => (index * 37 + 11) % 256)
  )
  const scanlines = Buffer.alloc((width * channels + 1) * height)
  const paeth = (left: number, above: number, diagonal: number) => {
    const prediction = left + above - diagonal
    const distances = [
      Math.abs(prediction - left),
      Math.abs(prediction - above),
      Math.abs(prediction - diagonal)
    ]
    return distances[0] <= distances[1] && distances[0] <= distances[2]
      ? left
      : distances[1] <= distances[2]
        ? above
        : diagonal
  }
  for (let row = 0; row < height; row++) {
    const stride = width * channels
    scanlines[row * (stride + 1)] = filter
    for (let column = 0; column < stride; column++) {
      const index = row * stride + column
      const left = column >= channels ? raw[index - channels] : 0
      const above = row ? raw[index - stride] : 0
      const diagonal = row && column >= channels ? raw[index - stride - channels] : 0
      const prediction =
        filter === 0
          ? 0
          : filter === 1
            ? left
            : filter === 2
              ? above
              : filter === 3
                ? Math.floor((left + above) / 2)
                : paeth(left, above, diagonal)
      scanlines[row * (stride + 1) + column + 1] = (raw[index] - prediction) & 255
    }
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width)
  header.writeUInt32BE(height, 4)
  header[8] = 8
  header[9] = channels === 4 ? 6 : 2
  const bytes = Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', header),
    pngChunk('IDAT', deflateSync(scanlines)),
    pngChunk('IEND', Buffer.alloc(0))
  ])
  return { bytes, raw, width, height }
}

describe('bounded zero-dependency PNG and icon probe', () => {
  it.each([0, 1, 2, 3, 4])('decodes RGB and RGBA scanlines with filter %s', (filter) => {
    for (const channels of [3, 4] as const) {
      const fixture = encodePng(channels, filter)
      const result = decodeReplayPng(fixture.bytes)
      expect([result.width, result.height]).toEqual([3, 2])
      for (let index = 0; index < 6; index++) {
        expect([...result.bgra.subarray(index * 4, index * 4 + 4)]).toEqual([
          fixture.raw[index * channels + 2],
          fixture.raw[index * channels + 1],
          fixture.raw[index * channels],
          channels === 4 ? fixture.raw[index * channels + 3] : 255
        ])
      }
    }
  })
  it('rejects corrupt, truncated, unsupported and oversized PNGs', () => {
    expect(() => decodeReplayPng(Buffer.from('not a png'))).toThrow(/signature/)
    const fixture = encodePng(4, 0)
    expect(() => decodeReplayPng(fixture.bytes.subarray(0, 35))).toThrow()
    const wrongDepth = Buffer.from(fixture.bytes)
    wrongDepth[24] = 16
    expect(() => decodeReplayPng(wrongDepth)).toThrow(/8-bit/)
    const oversized = Buffer.from(fixture.bytes)
    oversized.writeUInt32BE(100000, 16)
    expect(() => decodeReplayPng(oversized)).toThrow(/bounded/)
  })
  it('uses production ZNCC matching and suppresses low-contrast synthetic frames', () => {
    const cards = synthesizeReplayCardBand(fingerprints, ['1048', '1097'])
    expect(probeReplayImage(cards.image, fingerprints, cards.regions, true).matchedIds).toEqual([
      '1048',
      '1097'
    ])
    const flat = synthesizeReplayCardBand(fingerprints, ['1048'], true)
    expect(probeReplayImage(flat.image, fingerprints, flat.regions, true)).toMatchObject({
      lowContrast: true,
      matchedIds: []
    })
    expect(() =>
      probeReplayImage(cards.image, fingerprints, [{ x: -1, y: 0, width: 10, height: 10 }])
    ).toThrow()
  })
})
