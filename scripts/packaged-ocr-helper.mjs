import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { lstat } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const OCR_HELPER_SELF_TEST_TIMEOUT_MS = 10_000

export function resolvePackagedOcrHelperPath(resourcesPath, pathApi = { join }) {
  return pathApi.join(resourcesPath, 'native', 'hexbuddy-ocr.exe')
}

// spawnSync reports launch/timeout errors separately from status and signal:
// https://nodejs.org/docs/latest-v24.x/api/child_process.html#child_processspawnsynccommand-args-options
export function verifyOcrHelperSelfTestResult(result) {
  if (result.error) throw result.error
  assert.equal(result.signal, null, `OCR helper self-test was terminated: ${result.signal}`)
  assert.equal(result.status, 0, `OCR helper self-test failed: ${result.stderr}`)
  assert.equal(typeof result.stdout, 'string', 'OCR helper self-test did not return text')
  const firstLine = result.stdout.split(/\r?\n/, 1)[0]
  // LanguageTag uses normalized BCP-47 tags; reject empty, whitespace and control characters.
  // https://learn.microsoft.com/en-us/uwp/api/windows.globalization.language.languagetag
  assert.match(
    firstLine,
    /^(?:READY:[A-Za-z]{2,8}(?:-[A-Za-z0-9]{1,8})*|UNSUPPORTED)$/,
    `Invalid OCR helper self-test first line: ${JSON.stringify(firstLine)}`
  )
  return firstLine
}

export async function verifyPackagedOcrHelper(
  resourcesPath,
  { pathApi = { join }, statFile = lstat, run = spawnSync } = {}
) {
  const helperPath = resolvePackagedOcrHelperPath(resourcesPath, pathApi)
  const file = await statFile(helperPath)
  assert.ok(file.isFile(), `OCR helper must be a regular file: ${helperPath}`)
  assert.ok(file.size > 0, `OCR helper is empty: ${helperPath}`)
  const result = run(helperPath, ['--self-test'], {
    encoding: 'utf8',
    timeout: OCR_HELPER_SELF_TEST_TIMEOUT_MS,
    windowsHide: true
  })
  return { helperPath, handshake: verifyOcrHelperSelfTestResult(result) }
}

// CI checks the compiled helper through the same gate used for the packaged copy.
const isCliEntry = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isCliEntry) {
  try {
    assert.equal(
      process.argv.length,
      3,
      'Usage: node scripts/packaged-ocr-helper.mjs <resources-directory>'
    )
    console.log(JSON.stringify(await verifyPackagedOcrHelper(resolve(process.argv[2]))))
  } catch (error) {
    console.error(error)
    process.exitCode = 1
  }
}
