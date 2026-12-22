import { execFileSync } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { syncCnStatsItemCatalog } from './sync-cn-stats-item-catalog.mjs'

export const LEGACY_COMPAT_ITEM_IDS = ['447118']
export const LEGACY_COMPAT_AUGMENT_ALIASES = ['超级九头蛇', '升级：中娅沙漏', '升级：狂妄']
/** Nostalgic/granted item upgrades that do not require purchasing a base shop item. */
export const STANDALONE_UPGRADE_AUGMENTS = new Set([
  '升级：冥火之拥',
  '升级：激发之匣',
  '升级：兹若特传送门'
])

const SOURCE_FILES = [
  'src/shared/seedMechanics.ts',
  'src/main/ai/augmentUpgradeCatalog.ts',
  'src/main/ai/augmentMechanicsIndex.ts'
]
const ITEM_FIELDS = new Set(['requiredItems', 'givesItems', 'anyOfItems', 'combinesInto'])
const textOf = (node) => (ts.isIdentifier(node) || ts.isStringLiteral(node) ? node.text : '')
const record = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value)

function variableInitializer(source, name) {
  if (!source) return undefined
  for (const statement of source.statements) {
    if (!ts.isVariableStatement(statement)) continue
    for (const declaration of statement.declarationList.declarations) {
      if (ts.isIdentifier(declaration.name) && declaration.name.text === name)
        return declaration.initializer
    }
  }
  return undefined
}

function collectStrings(node, output, { numericOnly = false } = {}) {
  const visit = (current) => {
    if (ts.isStringLiteral(current) && (!numericOnly || /^[1-9]\d{0,6}$/.test(current.text)))
      output.add(current.text)
    ts.forEachChild(current, visit)
  }
  if (node) visit(node)
}

export function extractHandwrittenRules(sourceFiles) {
  const sources = new Map(
    Object.entries(sourceFiles).map(([name, raw]) => [
      name,
      ts.createSourceFile(
        name,
        raw,
        ts.ScriptTarget.Latest,
        true,
        name.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
      )
    ])
  )
  const itemIds = new Set(),
    heroIds = new Set(),
    augmentNames = new Set(),
    upgradeNames = new Set()
  const seed = sources.get('src/shared/seedMechanics.ts')
  const upgrades = sources.get('src/main/ai/augmentUpgradeCatalog.ts')
  const mechanics = sources.get('src/main/ai/augmentMechanicsIndex.ts')
  for (const name of ['ITEM_EVOLUTIONS', 'ITEM_EXCLUSIVE_GROUPS', 'FALLBACK_BOOTS']) {
    collectStrings(variableInitializer(seed, name), itemIds, { numericOnly: true })
  }
  collectStrings(variableInitializer(seed, 'HARD_CC_FALLBACK'), heroIds, { numericOnly: true })
  for (const source of [seed, upgrades]) {
    if (!source) continue
    const visit = (node) => {
      if (ts.isPropertyAssignment(node) && ITEM_FIELDS.has(textOf(node.name))) {
        collectStrings(node.initializer, itemIds, { numericOnly: true })
      }
      if (
        ts.isPropertyAssignment(node) &&
        /^isHeavy(?:Healer|Shielder|Poke)$/.test(textOf(node.name))
      ) {
        collectStrings(node.initializer, heroIds, { numericOnly: true })
      }
      if (
        ts.isPropertyAssignment(node) &&
        ts.isStringLiteral(node.name) &&
        /[\u3400-\u9fff]/.test(node.name.text)
      ) {
        augmentNames.add(node.name.text)
        if (/^升级[：:]/.test(node.name.text)) upgradeNames.add(node.name.text)
      }
      if (
        ts.isBinaryExpression(node) &&
        (node.operatorToken.kind === ts.SyntaxKind.EqualsEqualsEqualsToken ||
          node.operatorToken.kind === ts.SyntaxKind.EqualsEqualsToken) &&
        (node.left.getText().includes('augment.name') ||
          node.right.getText().includes('augment.name'))
      ) {
        const literal = ts.isStringLiteral(node.left)
          ? node.left
          : ts.isStringLiteral(node.right)
            ? node.right
            : undefined
        if (literal && /[\u3400-\u9fff]/.test(literal.text)) augmentNames.add(literal.text)
      }
      ts.forEachChild(node, visit)
    }
    visit(source)
  }
  for (const name of ['AUGMENT_UPGRADE_BASES']) {
    const initializer = variableInitializer(upgrades, name)
    collectStrings(initializer, itemIds, { numericOnly: true })
    if (initializer && ts.isObjectLiteralExpression(initializer)) {
      for (const property of initializer.properties) {
        const key = textOf(property.name)
        if (/^升级[：:]/.test(key)) {
          augmentNames.add(key)
          upgradeNames.add(key)
        }
      }
    }
  }
  for (const name of ['AUGMENT_MECHANIC_ANCHORS', 'NEUTRAL_MECHANIC_AUGMENT_REASONS']) {
    const initializer = variableInitializer(mechanics, name)
    if (initializer && ts.isObjectLiteralExpression(initializer)) {
      for (const property of initializer.properties) {
        const key = textOf(property.name)
        if (name === 'NEUTRAL_MECHANIC_AUGMENT_REASONS' && key && /[\u3400-\u9fff]/.test(key)) {
          augmentNames.add(key)
        }
        if (name === 'AUGMENT_MECHANIC_ANCHORS' && ts.isPropertyAssignment(property)) {
          collectStrings(property.initializer, augmentNames)
        }
      }
    }
  }
  return { itemIds, heroIds, augmentNames, upgradeNames }
}

function upgradeBaseMatches(name, items) {
  const bareName = name.replace(/^升级[：:]/, '').trim()
  return Object.values(items).some((item) => record(item) && item.name === bareName)
}

export async function checkPatchRules({
  rootDir = process.cwd(),
  pathApi = path,
  fsApi = { readFile },
  syncCatalog = syncCnStatsItemCatalog,
  seedBundle,
  catalog,
  sourceFiles
} = {}) {
  const read = async (relativePath) =>
    fsApi.readFile(pathApi.resolve(rootDir, relativePath), 'utf8')
  const seed = seedBundle ?? JSON.parse(await read('resources/seed-data/seed-bundle.json'))
  const catalogData = catalog ?? JSON.parse(await read('server/cn-stats/data/item-catalog.json'))
  const sources =
    sourceFiles ??
    Object.fromEntries(
      await Promise.all(SOURCE_FILES.map(async (name) => [name, await read(name)]))
    )
  const rules = extractHandwrittenRules(sources)
  const errors = []
  for (const id of rules.itemIds)
    if (!seed.items?.[id] && !LEGACY_COMPAT_ITEM_IDS.includes(id))
      errors.push(`Unknown handwritten item ID: ${id}`)
  for (const id of rules.heroIds)
    if (!seed.heroes?.[id]) errors.push(`Unknown handwritten hero ID: ${id}`)
  for (const name of rules.augmentNames)
    if (
      !Object.values(seed.augments ?? {}).some((row) => row?.name === name) &&
      !LEGACY_COMPAT_AUGMENT_ALIASES.includes(name)
    )
      errors.push(`Unknown handwritten augment name: ${name}`)
  for (const name of Object.values(seed.augments ?? {})
    .map((row) => row?.name)
    .filter((name) => /^升级[：:]/.test(name ?? ''))) {
    if (
      !rules.upgradeNames.has(name) &&
      !STANDALONE_UPGRADE_AUGMENTS.has(name) &&
      !upgradeBaseMatches(name, seed.items ?? {})
    ) {
      errors.push(`Unregistered upgrade augment: ${name}`)
    }
  }
  try {
    await syncCatalog({
      seedPath: pathApi.resolve(rootDir, 'resources/seed-data/seed-bundle.json'),
      catalogPath: pathApi.resolve(rootDir, 'server/cn-stats/data/item-catalog.json'),
      checkOnly: true,
      pathApi,
      fsApi
    })
  } catch (error) {
    errors.push(`CN item catalog: ${error.message}`)
  }
  if (catalogData.patch !== seed.meta?.patch)
    errors.push('CN item catalog patch differs from the seed patch')
  return { errors, rules }
}

function summarizeCatalogChange(previous, current, exactChanged) {
  if (!previous || !current) return '- CN item catalog: unavailable.'
  const delta = (before = [], after = []) => {
    const oldIds = new Set(before),
      newIds = new Set(after)
    return {
      added: [...newIds].filter((id) => !oldIds.has(id)),
      removed: [...oldIds].filter((id) => !newIds.has(id))
    }
  }
  const boots = delta(previous.boots, current.boots)
  const completed = delta(previous.completedItems, current.completedItems)
  const styleIds = new Set([
    ...Object.keys(previous.itemStyles ?? {}),
    ...Object.keys(current.itemStyles ?? {})
  ])
  const changedStyles = [...styleIds].filter(
    (id) => previous.itemStyles?.[id] !== current.itemStyles?.[id]
  )
  const patch =
    previous.patch === current.patch
      ? current.patch
      : String(previous.patch ?? 'unknown') + ' -> ' + String(current.patch ?? 'unknown')
  return (
    '- CN item catalog: ' +
    (exactChanged ? 'changed' : 'unchanged') +
    '; patch ' +
    patch +
    '; boots +' +
    boots.added.length +
    '/-' +
    boots.removed.length +
    '; completed items +' +
    completed.added.length +
    '/-' +
    completed.removed.length +
    '; item styles changed ' +
    changedStyles.length +
    '.'
  )
}

export function buildPatchDiff(
  previous,
  current,
  { previousCatalog, currentCatalog, catalogChanged } = {}
) {
  const previousItems = previous.items ?? {},
    currentItems = current.items ?? {}
  const isFinished = (item) => item?.category === 'complete_equipment'
  const list = (before, after, predicate) => ({
    added: Object.keys(after)
      .filter((id) => !before[id] && predicate(after[id]))
      .map((id) => `${id} ${after[id].name ?? ''}`),
    removed: Object.keys(before)
      .filter((id) => !after[id] && predicate(before[id]))
      .map((id) => `${id} ${before[id].name ?? ''}`)
  })
  const items = list(previousItems, currentItems, isFinished)
  const augments = list(previous.augments ?? {}, current.augments ?? {}, () => true)
  const itemCatalogChanged =
    JSON.stringify(previousItems) !== JSON.stringify(currentItems) || catalogChanged === true
  const catalogSummary = summarizeCatalogChange(
    previousCatalog,
    currentCatalog,
    catalogChanged === true
  )
  return [
    '## Cross-patch seed diff',
    '',
    `- Item catalog: ${itemCatalogChanged ? 'changed' : 'unchanged'}.`,
    `- Completed items added: ${items.added.join(', ') || 'none'}`,
    `- Completed items removed: ${items.removed.join(', ') || 'none'}`,
    '- Equipment changes may require ITEM_EXCLUSIVE_GROUPS / ITEM_EVOLUTIONS updates.',
    `- Augments added: ${augments.added.join(', ') || 'none'}`,
    `- Augments removed: ${augments.removed.join(', ') || 'none'}`,
    '- Augment changes may require AUGMENT_MECHANIC_ANCHORS / AUGMENT_UPGRADE_BASES updates.',
    catalogSummary,
    ''
  ].join('\n')
}

export async function runPatchRulesCli(
  argv = process.argv.slice(2),
  {
    rootDir = process.cwd(),
    pathApi = path,
    fsApi = { readFile, writeFile },
    git = execFileSync
  } = {}
) {
  const diffIndex = argv.indexOf('--diff-base'),
    markdownIndex = argv.indexOf('--markdown-out')
  if (diffIndex >= 0) {
    const ref = argv[diffIndex + 1]
    if (!ref) throw new Error('--diff-base requires a git ref')
    const oldJson = git('git', ['show', `${ref}:resources/seed-data/seed-bundle.json`], {
      cwd: rootDir,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024
    })
    const oldCatalogText = git('git', ['show', ref + ':server/cn-stats/data/item-catalog.json'], {
      cwd: rootDir,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024
    })
    const current = JSON.parse(
      await fsApi.readFile(pathApi.resolve(rootDir, 'resources/seed-data/seed-bundle.json'), 'utf8')
    )
    const currentCatalogText = await fsApi.readFile(
      pathApi.resolve(rootDir, 'server/cn-stats/data/item-catalog.json'),
      'utf8'
    )
    const previousCatalog = JSON.parse(oldCatalogText),
      currentCatalog = JSON.parse(currentCatalogText)
    const markdown = buildPatchDiff(JSON.parse(oldJson), current, {
      previousCatalog,
      currentCatalog,
      catalogChanged:
        oldCatalogText.replace(/\r\n/g, '\n') !== currentCatalogText.replace(/\r\n/g, '\n')
    })
    if (markdownIndex >= 0) {
      const output = argv[markdownIndex + 1]
      if (!output) throw new Error('--markdown-out requires a path')
      await fsApi.writeFile(pathApi.resolve(rootDir, output), markdown)
    } else process.stdout.write(markdown)
    return { errors: [], markdown }
  }
  const result = await checkPatchRules({ rootDir, pathApi, fsApi })
  if (result.errors.length) throw new Error(result.errors.join('\n'))
  console.log(
    `Patch rules passed (${result.rules.itemIds.size} item IDs, ${result.rules.heroIds.size} hero IDs, ${result.rules.augmentNames.size} augment names).`
  )
  return result
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    await runPatchRulesCli()
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
