import { describe, expect, it, vi } from 'vitest'
import {
  isChampSelectDiagnosticLine,
  selectDiagnosticLogLines
} from '../src/main/logger/diagnosticLogSelection'

vi.mock('electron', () => ({
  app: { getVersion: () => '1.1.0-beta.1' },
  screen: { getAllDisplays: () => [] }
}))
vi.mock('node:fs', () => ({ existsSync: () => false }))
import { buildSanitizedDiagnosticBundle, logDiag } from '../src/main/logger/diagLogger'

const line = (index: number, tag: string) =>
  `${new Date(100_000 + index * 1000).toISOString()} ${tag}`

describe('selected champion-select diagnostic retention', () => {
  it('preserves selected champion-select evidence after in-game logs exceed the normal tail', () => {
    const selection = [
      line(0, '[LCU] ChampSelect roster benchCount=2'),
      line(1, '[HUD-CHAMP] render elements=0')
    ]
    const recent = Array.from({ length: 100 }, (_, index) => line(index + 2, '[PERF] live'))
    const selected = selectDiagnosticLogLines(recent, selection, 80)
    expect(selected).toHaveLength(80)
    expect(selected.slice(0, 2)).toEqual(selection)
    expect(selected.at(-1)).toBe(recent.at(-1))
    expect(isChampSelectDiagnosticLine(selection[0])).toBe(true)
    expect(isChampSelectDiagnosticLine(selection[1])).toBe(true)
    expect(isChampSelectDiagnosticLine(recent[0])).toBe(false)
  })

  it('caps reserved records, removes duplicates and keeps chronological order within the export budget', () => {
    const selection = Array.from({ length: 60 }, (_, index) => line(index, '[HUD-CHAMP] sample'))
    const recent = Array.from({ length: 100 }, (_, index) => line(index + 30, '[HUD-CHAMP] sample'))
    for (const limit of [30, 80]) {
      const selected = selectDiagnosticLogLines(recent, selection, limit)
      expect(selected).toHaveLength(limit)
      expect(new Set(selected).size).toBe(limit)
      expect(selected.filter((item) => selection.includes(item))).toHaveLength(
        Math.floor(limit * 0.4)
      )
      expect(selected).toEqual([...selected].sort())
    }
  })

  it('exports retained selection evidence through the real logger after 130 unrelated live records', async () => {
    logDiag('LCU', 'ChampSelect roster benchEnabled=true benchField=array benchCount=2')
    logDiag('HUD-CHAMP', 'render elements=0 summonerName=PRIVATE accountId=PRIVATE')
    for (let index = 0; index < 130; index++) logDiag('PERF', `in-game sample=${index}`)
    const bundle = await buildSanitizedDiagnosticBundle({
      isSelfElevated: false,
      leagueElevatedMismatch: false,
      connectionMode: 'disconnected',
      trackedWindowSummary: 'none',
      ocrEngineSummary: 'idle',
      datasetSummary: 'local'
    })
    const logs = bundle.recentLogs as string[]
    expect(logs).toHaveLength(120)
    expect(logs.some((item) => item.includes('benchCount=2'))).toBe(true)
    expect(logs.some((item) => item.includes('render elements=0'))).toBe(true)
    expect(logs.some((item) => item.includes('sample=129'))).toBe(true)
    expect(JSON.stringify(bundle)).not.toContain('PRIVATE')
    expect(bundle.logsTruncated).toBe(true)
  })

  it('retains [EXP-ITEMS] and [EXP-LCU] write evidence even after 100+ later [LCU] ChampSelect discovery lines', () => {
    const expLogs = [
      line(0, '[EXP-LCU] write feature=item-sets method=PUT ok=false status=413 code=HTTP_413'),
      line(1, '[EXP-ITEMS] sync hero=221 trigger=champ-select-hero sets=3 preserved=28 ok=false')
    ]
    const idleDiscovery = Array.from({ length: 120 }, (_, index) =>
      line(index + 10, '[LCU] ChampSelect discovery state=None')
    )
    const selection = [...expLogs, ...idleDiscovery]
    const recent = [...idleDiscovery.slice(-60)]
    const selected = selectDiagnosticLogLines(recent, selection, 120)
    expect(selected).toContain(expLogs[0])
    expect(selected).toContain(expLogs[1])
    expect(selected.length).toBeLessThanOrEqual(120)
  })

  it('retains [WIN32] and [OCR] winrt-helper-error startup failures after 120 later idle lines (Issue #22)', () => {
    const nativeErrors = [
      line(0, '[WIN32] koffi load failed, falling back safely: koffi-load:ERR_DLOPEN_FAILED'),
      line(1, '[OCR] winrt-helper-error reason=spawn:EACCES')
    ]
    const idleDiscovery = Array.from({ length: 120 }, (_, index) =>
      line(index + 10, '[LCU] ChampSelect discovery window=missing result=none')
    )
    const selection = [...nativeErrors, ...idleDiscovery]
    const recent = [...idleDiscovery.slice(-60)]
    const selected = selectDiagnosticLogLines(recent, selection, 120)
    expect(isChampSelectDiagnosticLine(nativeErrors[0])).toBe(true)
    expect(isChampSelectDiagnosticLine(nativeErrors[1])).toBe(true)
    expect(selected).toContain(nativeErrors[0])
    expect(selected).toContain(nativeErrors[1])
  })

  it('retains [CHILD-PROCESS], [RENDERER], and [GPU-FALLBACK] crash context across hours of idle LCU logs (Issue #24)', () => {
    const crashLines = [
      line(0, '[CHILD-PROCESS] type=GPU reason=crashed exitCode=0xC0000005'),
      line(1, '[RENDERER] render-process-gone target=hud reason=crashed exitCode=0xC0000005'),
      line(2, '[GPU-FALLBACK] Persisted software-rendering fallback after GPU-cascade hud crash')
    ]
    const idleDiscovery = Array.from({ length: 120 }, (_, index) =>
      line(index + 10, '[LCU] ChampSelect discovery window=missing result=none')
    )
    const selection = [...crashLines, ...idleDiscovery]
    const recent = [...idleDiscovery.slice(-60)]
    const selected = selectDiagnosticLogLines(recent, selection, 120)
    for (const entry of crashLines) {
      expect(isChampSelectDiagnosticLine(entry)).toBe(true)
      expect(selected).toContain(entry)
    }
  })
})
