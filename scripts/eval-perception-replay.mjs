import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { register } from 'node:module'

const scriptFile = fileURLToPath(import.meta.url)

export function resolveReplayDir(requestedDir, cwd = process.cwd(), pathApi = path) {
  return pathApi.resolve(
    cwd,
    requestedDir || pathApi.join('tests', 'fixtures', 'perception-replay')
  )
}

export function isSafeFixturePath(baseDir, relPath, pathApi = path) {
  if (
    !relPath ||
    pathApi.isAbsolute(relPath) ||
    path.posix.isAbsolute(relPath.replace(/\\/g, '/')) ||
    path.win32.isAbsolute(relPath)
  )
    return false
  const relative = pathApi
    .relative(pathApi.resolve(baseDir), pathApi.resolve(baseDir, relPath.replace(/\\/g, '/')))
    .replace(/\\/g, '/')
  return (
    relative !== '' &&
    relative !== '..' &&
    !relative.startsWith('../') &&
    !pathApi.isAbsolute(relative)
  )
}

export function resolveReplayReportPath(requestedPath, cwd = process.cwd(), pathApi = path) {
  return requestedPath ? pathApi.resolve(cwd, requestedPath) : null
}

export function parseReplayArgs(args) {
  const options = { dir: undefined, caseName: undefined, json: false, output: undefined }
  for (let index = 0; index < args.length; index++) {
    const argument = args[index]
    if (argument === '--json') options.json = true
    else if (argument === '--dir' || argument === '--case' || argument === '--output') {
      const value = args[index + 1]
      if (!value || value.startsWith('--')) throw new Error(argument + ' requires a value')
      if (argument === '--dir') options.dir = value
      else if (argument === '--case') options.caseName = value
      else options.output = value
      index++
    } else throw new Error('Unknown argument: ' + argument)
  }
  return options
}

async function main() {
  const options = parseReplayArgs(process.argv.slice(2))
  const replayDir = resolveReplayDir(options.dir, process.cwd())
  if (
    options.caseName &&
    (path.basename(options.caseName) !== options.caseName || options.caseName.includes('..'))
  ) {
    throw new Error('--case must be a case filename or id, without a directory')
  }
  const fixtureBaseDir = path.resolve(replayDir, '..')
  const fileNames = options.caseName
    ? [options.caseName.endsWith('.json') ? options.caseName : options.caseName + '.json']
    : (await (await import('node:fs/promises')).readdir(replayDir))
        .filter((name) => name.endsWith('.json'))
        .sort()
  if (!fileNames.length) throw new Error('No replay JSON cases found')

  register('./perception-replay-loader.mjs', pathToFileURL(scriptFile).href)
  const [
    { runPerceptionReplayCase, summarizeReplaySuite },
    { readFileSync },
    { default: seedBundle },
    { default: fingerprints }
  ] = await Promise.all([
    import('../src/main/game/perceptionReplay.ts'),
    import('node:fs'),
    import('../resources/seed-data/seed-bundle.json', { with: { type: 'json' } }),
    import('../resources/seed-data/augment-icon-fingerprints.json', { with: { type: 'json' } })
  ])
  const cases = await Promise.all(
    fileNames.map(async (fileName) => {
      const casePath = path.resolve(replayDir, fileName)
      if (!isSafeFixturePath(replayDir, fileName)) throw new Error('Unsafe replay case path')
      const replayCase = JSON.parse(await readFile(casePath, 'utf8'))
      return runPerceptionReplayCase(replayCase, {
        bundle: seedBundle,
        fixtureBaseDir,
        fingerprints,
        readFixture: (relativePath) => readFileSync(path.resolve(fixtureBaseDir, relativePath))
      })
    })
  )
  const summary = summarizeReplaySuite(cases)
  const reportPath = resolveReplayReportPath(options.output)
  if (reportPath) {
    await mkdir(path.dirname(reportPath), { recursive: true })
    await writeFile(
      reportPath,
      JSON.stringify(
        { schemaVersion: 1, basis: 'offline-replay-not-live-game-benchmark', summary, cases },
        null,
        2
      ) + '\n'
    )
  }
  if (process.env.GITHUB_STEP_SUMMARY) {
    await appendFile(
      process.env.GITHUB_STEP_SUMMARY,
      `\n### Perception replay\n\n${summary.passed}/${summary.cases} cases passed; ${summary.totals.falseRecords}/${summary.totals.totalRecords} false records.\n\nOffline fixtures only; not a live-game recognition or FPS benchmark. Full metrics and denominators are in the replay report artifact.\n`
    )
  }
  if (options.json) process.stdout.write(JSON.stringify({ summary, cases }, null, 2) + '\n')
  else {
    for (const result of cases)
      process.stdout.write(
        (result.passed ? 'PASS ' : 'FAIL ') +
          result.id +
          (result.failures.length ? ': ' + result.failures.join('; ') : '') +
          '\n'
      )
    process.stdout.write(
      'Replay: ' +
        summary.passed +
        '/' +
        summary.cases +
        ' passed; tracking ' +
        summary.recognitionTrackingAccuracy +
        ', false records ' +
        summary.falseRecordRate +
        ', six-second delta ' +
        summary.preciseSixSecondDeltaAccuracy +
        ', long-cycle settle ' +
        summary.longCycleBackgroundAutoSettleRate +
        ', confirmation ' +
        summary.confirmationTransitionAccuracy +
        ', image ' +
        summary.imageFixturePassRate +
        '\n'
    )
  }
  if (summary.failed) process.exitCode = 1
}

if (process.argv[1] && path.resolve(process.argv[1]) === scriptFile) {
  main().catch((error) => {
    process.stderr.write((error instanceof Error ? error.message : String(error)) + '\n')
    process.exitCode = 1
  })
}
