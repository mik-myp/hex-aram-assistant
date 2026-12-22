import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { buildGithubBugReportUrl, sanitizeDiagnosticText } from '../src/shared/diagSanitizer'
import { resetOcrTelemetryStats, getOcrTelemetryStats } from '../src/main/ocr/ocrTelemetry'
import { ensureTesseractLangData } from '../src/main/ocr/tesseractLangData'

const directories: string[] = []
afterEach(async () => {
  resetOcrTelemetryStats()
  await Promise.all(
    directories.splice(0).map((directory) => rm(directory, { recursive: true, force: true }))
  )
})

async function makeCachePath(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'hexbuddy-ocr-data-'))
  directories.push(directory)
  return directory
}

const gzipBytes = Uint8Array.from([0x1f, 0x8b, 0x08, 0x00, 0x01, 0x02])

describe('v1.0.6 diagnostics privacy and OCR mirror fallback', () => {
  it('redacts local users, credentials, identity fields, endpoints and embedded images', () => {
    const input = [
      'C:\\Users\\alice\\AppData\\Local',
      '/Users/alice/Library/Logs',
      '/home/alice/.config',
      '--remoting-auth-token=abc123',
      'Basic YWxpY2U6c2VjcmV0',
      'riot:private-token',
      'token=abc password: hunter2 authorization: BearerSecret secret=hidden',
      'puuid=player accountId=acct summonerName=alice riotId=Alice#123 installId=local gameId=match',
      'https://192.168.1.10:1234/private?secret=hidden',
      'data:image/png;base64,aGVsbG8='
    ].join('\n')
    const clean = sanitizeDiagnosticText(input)
    expect(clean).not.toMatch(
      /alice|abc123|YWxpY2U6c2VjcmV0|private-token|hunter2|BearerSecret|hidden|player|acct|match|aGVsbG8=/i
    )
    expect(clean).toContain('C:\\Users\\<redacted>')
    expect(clean).toContain('/Users/<redacted>')
    expect(clean).toContain('/home/<redacted>')
    expect(clean).toContain('<redacted-endpoint>')
    expect(clean).toContain('<redacted-image>')
  })

  it('builds a sanitized GitHub issue URL no longer than 1800 characters', () => {
    const url = buildGithubBugReportUrl({
      version: '1.0.5',
      title: 'Crash for C:\\Users\\alice',
      diagnostics: 'puuid=private ' + '日志'.repeat(1800)
    })
    expect(url).toMatch(
      /^https:\/\/github\.com\/mik-myp\/hex-aram-assistant\/issues\/new\?template=bug_report\.yml&/
    )
    expect(url.length).toBeLessThanOrEqual(1800)
    const decoded = decodeURIComponent(url)
    expect(decoded).not.toContain('alice')
    expect(decoded).not.toContain('private')
    expect(decoded).toContain('<redacted>')
  })

  it('uses a valid local gzip cache without network access', async () => {
    const cachePath = await makeCachePath()
    await writeFile(join(cachePath, 'chi_sim.traineddata.gz'), gzipBytes)
    const fetchImpl = async () => {
      throw new Error('network should not be used')
    }
    await expect(ensureTesseractLangData({ cachePath, fetchImpl })).resolves.toEqual({ gzip: true })
    expect(getOcrTelemetryStats().tesseractLangSource).toBe('local-cache')
  })

  it('uses an existing uncompressed local language file without network access', async () => {
    const cachePath = await makeCachePath()
    await writeFile(join(cachePath, 'chi_sim.traineddata'), Uint8Array.from([1, 2, 3]))
    const fetchImpl = async () => {
      throw new Error('network should not be used')
    }
    await expect(ensureTesseractLangData({ cachePath, fetchImpl })).resolves.toEqual({
      gzip: false
    })
    expect(getOcrTelemetryStats().tesseractLangSource).toBe('local-cache')
  })

  it('rejects a corrupt compressed cache and prefers the HTTPS mirror before jsDelivr', async () => {
    const cachePath = await makeCachePath()
    await writeFile(join(cachePath, 'chi_sim.traineddata.gz'), Uint8Array.from([1, 2, 3]))
    const requested: string[] = []
    const fetchImpl = async (input: string | URL | Request) => {
      requested.push(String(input))
      return requested.length === 1
        ? new Response('', { status: 503 })
        : new Response(gzipBytes, { status: 200 })
    }
    await expect(ensureTesseractLangData({ cachePath, fetchImpl })).resolves.toEqual({ gzip: true })
    expect(requested).toEqual([
      'https://hex.000328.xyz/ocr-data/chi_sim.traineddata.gz',
      'https://cdn.jsdelivr.net/npm/@tesseract.js-data/chi_sim/4.0.0_best_int/chi_sim.traineddata.gz'
    ])
    expect(await readFile(join(cachePath, 'chi_sim.traineddata.gz'))).toEqual(
      Buffer.from(gzipBytes)
    )
    expect(await readdir(cachePath)).toEqual(['chi_sim.traineddata.gz'])
    expect(getOcrTelemetryStats().tesseractLangSource).toBe('jsdelivr')
  })

  it('falls back to fastly and cools down after all sources fail', async () => {
    const cachePath = await makeCachePath()
    let now = 1000
    let attempts = 0
    const requested: string[] = []
    const fetchImpl = async (input: string | URL | Request) => {
      attempts++
      requested.push(String(input))
      return new Response('', { status: 503 })
    }
    const options = { cachePath, fetchImpl, now: () => now }
    await expect(ensureTesseractLangData(options)).rejects.toThrow('OCR language data unavailable')
    expect(attempts).toBe(3)
    expect(requested[2]).toContain('fastly.jsdelivr.net')
    expect(getOcrTelemetryStats().tesseractLangSource).toBe('failed')
    await expect(ensureTesseractLangData(options)).rejects.toThrow('OCR language data cooldown')
    expect(attempts).toBe(3)
    now += 60_001
    await expect(ensureTesseractLangData(options)).rejects.toThrow('OCR language data unavailable')
    expect(attempts).toBe(6)
  })
})
