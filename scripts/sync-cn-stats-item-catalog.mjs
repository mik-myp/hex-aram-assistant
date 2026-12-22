import * as fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const record = (value) => Boolean(value) && typeof value === 'object' && !Array.isArray(value)
// These seed rows predate the quest correction in the desktop item constraints.
const QUEST_ITEMS = new Set(['994403', '223069'])
const SUPPORT_ITEMS = new Set([
  '6617',
  '3107',
  '3504',
  '6620',
  '6621',
  '4005',
  '6616',
  '3222',
  '3190',
  '2065',
  '2526',
  '2530',
  '124011'
])

function itemStyle(id, item, constraint) {
  if (SUPPORT_ITEMS.has(id) || /治疗和护盾强度|治疗及护盾强度/.test(item.fullDesc ?? ''))
    return 'SUPPORT'
  if (item.types.includes('CriticalStrike') || constraint.hasCrit) return 'AD_CRIT'
  if (
    item.types.includes('OnHit') &&
    item.types.includes('AttackSpeed') &&
    !constraint.exclusiveGroups?.includes('sheen') &&
    !(constraint.ap > constraint.ad)
  )
    return 'AD_ONHIT'
  if (item.types.includes('SpellDamage') || constraint.ap > constraint.ad) return 'AP'
  if (item.types.includes('Damage') || constraint.ad > 0) return 'AD_CASTER'
  return 'TANK'
}

/** Derive the standalone wire whitelist from data only, without importing application code. */
export function buildCnStatsItemCatalog(seedBundle) {
  if (
    !record(seedBundle) ||
    !record(seedBundle.meta) ||
    !/^\d{2}\.\d{1,2}$/.test(seedBundle.meta.patch) ||
    !record(seedBundle.items) ||
    !record(seedBundle.itemConstraints)
  )
    throw new Error('Invalid seed catalog input')
  const boots = [],
    completedItems = [],
    itemStyles = {}
  for (const id of Object.keys(seedBundle.items).sort()) {
    const item = seedBundle.items[id],
      constraint = seedBundle.itemConstraints[id]
    if (
      !/^[1-9]\d{0,6}$/.test(id) ||
      !record(item) ||
      !Array.isArray(item.types) ||
      !Number.isFinite(item.totalGold) ||
      item.totalGold <= 0 ||
      !record(constraint) ||
      constraint.purchasable !== true ||
      constraint.acquisition !== 'shop' ||
      QUEST_ITEMS.has(id)
    )
      continue
    if (item.types.includes('Boots')) boots.push(id) // Includes the basic 300-gold boots, as before.
    else if (item.category === 'complete_equipment') {
      completedItems.push(id)
      itemStyles[id] = itemStyle(id, item, constraint)
    }
  }
  if (!boots.length || !completedItems.length)
    throw new Error('Refusing to publish an empty item catalog')
  return {
    patch: seedBundle.meta.patch,
    source: 'HexBuddy seed snapshot / aramhex-data + Riot item metadata',
    license: 'CC BY-NC 4.0',
    boots,
    completedItems,
    itemStyles
  }
}

export async function syncCnStatsItemCatalog({
  seedPath = path.join(root, 'resources', 'seed-data', 'seed-bundle.json'),
  catalogPath = path.join(root, 'server', 'cn-stats', 'data', 'item-catalog.json'),
  checkOnly = false,
  pathApi = path,
  fsApi = fs
} = {}) {
  const source = pathApi.resolve(seedPath),
    destination = pathApi.resolve(catalogPath)
  if (source === destination) throw new Error('Seed and catalog paths must differ')
  const catalog = buildCnStatsItemCatalog(JSON.parse(await fsApi.readFile(source, 'utf8')))
  const output = `${JSON.stringify(catalog, null, 2)}\n`
  let previous = ''
  try {
    previous = await fsApi.readFile(destination, 'utf8')
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error
  }
  const changed = previous.replace(/\r\n/g, '\n') !== output
  if (changed && checkOnly)
    throw new Error('CN item catalog is out of sync; run pnpm sync:cn-catalog')
  if (changed) {
    await fsApi.mkdir(pathApi.dirname(destination), { recursive: true })
    await fsApi.writeFile(destination, output)
  }
  return { changed, catalog, seedPath: source, catalogPath: destination }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const result = await syncCnStatsItemCatalog({ checkOnly: process.argv.includes('--check') })
    console.log(
      `CN item catalog ${result.changed ? 'updated' : 'in sync'}: ${result.catalog.patch}, ` +
        `${result.catalog.boots.length} boots, ${result.catalog.completedItems.length} completed items`
    )
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
