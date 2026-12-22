import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

export async function resolve(specifier, context, nextResolve) {
  if (specifier.startsWith('@shared/')) {
    const target = path.resolve(
      repositoryRoot,
      'src/shared',
      specifier.slice('@shared/'.length) + '.ts'
    )
    return nextResolve(pathToFileURL(target).href, context)
  }
  if (specifier.startsWith('.') && context.parentURL?.endsWith('.ts') && !path.extname(specifier)) {
    return nextResolve(new URL(specifier + '.ts', context.parentURL).href, context)
  }
  return nextResolve(specifier, context)
}
