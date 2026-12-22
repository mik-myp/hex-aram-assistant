import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { stripTypeScriptTypes } from 'node:module'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export function resolveBuildDirectories(root, pathApi = path) {
  return { source: pathApi.resolve(root, 'src'), output: pathApi.resolve(root, 'dist') }
}

export async function buildService(root = fileURLToPath(new URL('..', import.meta.url))) {
  const { source, output } = resolveBuildDirectories(root)
  const modules = (await readdir(source)).filter((name) => name.endsWith('.ts'))
  if (!modules.length) throw new Error('No standalone service modules found')
  await rm(output, { recursive: true, force: true })
  await mkdir(output, { recursive: true })
  for (const name of modules) {
    const raw = await readFile(path.join(source, name), 'utf8')
    const js = stripTypeScriptTypes(raw).replace(/\.ts(['"])/g, '.js$1')
    await writeFile(path.join(output, name.replace(/\.ts$/, '.js')), js)
  }
  console.log(
    `Standalone Node service built: ${modules.length} modules, no runtime or build dependencies`
  )
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href)
  await buildService()
