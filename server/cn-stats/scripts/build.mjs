import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { stripTypeScriptTypes } from 'node:module'
await rm('dist', { recursive: true, force: true })
await mkdir('dist', { recursive: true })
for (const name of await readdir('src')) {
  if (!name.endsWith('.ts')) continue
  const raw = await readFile(`src/${name}`, 'utf8')
  const js = stripTypeScriptTypes(raw).replace(/\.ts(['"])/g, '.js$1')
  await writeFile(`dist/${name.replace(/\.ts$/, '.js')}`, js)
}
console.log('Standalone Node service built without runtime or build dependencies')
