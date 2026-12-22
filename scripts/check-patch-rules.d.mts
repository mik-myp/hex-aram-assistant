export const LEGACY_COMPAT_ITEM_IDS: string[]
export const LEGACY_COMPAT_AUGMENT_ALIASES: string[]
export function extractHandwrittenRules(sourceFiles: Record<string, string>): {
  itemIds: Set<string>
  heroIds: Set<string>
  augmentNames: Set<string>
  upgradeNames: Set<string>
}
export function checkPatchRules(options?: {
  rootDir?: string
  pathApi?: typeof import('node:path')
  fsApi?: { readFile(path: string, encoding: string): Promise<string> }
  syncCatalog?: (options: {
    seedPath: string
    catalogPath: string
    checkOnly: boolean
    pathApi: typeof import('node:path')
    fsApi: unknown
  }) => Promise<unknown>
  seedBundle?: unknown
  catalog?: unknown
  sourceFiles?: Record<string, string>
}): Promise<{ errors: string[]; rules: ReturnType<typeof extractHandwrittenRules> }>
export function buildPatchDiff(
  previous: unknown,
  current: unknown,
  options?: {
    previousCatalog?: unknown
    currentCatalog?: unknown
    catalogChanged?: boolean
  }
): string
export function runPatchRulesCli(
  argv?: string[],
  options?: {
    rootDir?: string
    pathApi?: typeof import('node:path')
    fsApi?: unknown
    git?: (
      command: string,
      args: string[],
      options?: { cwd?: string; encoding?: string; maxBuffer?: number }
    ) => string
  }
): Promise<{ errors: string[]; markdown?: string }>
