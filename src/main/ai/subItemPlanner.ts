import type { FountainShoppingPlan, RecipeNode, EffectiveItemCost } from '@shared/types'
import type { SeedBundle } from '@shared/types'
import { canRecommendItem } from './itemConstraints'

interface CostWalk {
  cost: number
  matched: string[]
  missing: RecipeNode[]
}

function consume(inventory: Map<string, number>, id: string): boolean {
  const count = inventory.get(id) ?? 0
  if (!count) return false
  if (count === 1) inventory.delete(id)
  else inventory.set(id, count - 1)
  return true
}

function walkCost(bundle: SeedBundle, id: string, inventory: Map<string, number>): CostWalk {
  if (consume(inventory, id)) return { cost: 0, matched: [id], missing: [] }
  const recipe = bundle.itemRecipes?.[id]
  if (!recipe?.from.length) {
    return { cost: bundle.items[id]?.totalGold ?? 0, matched: [], missing: [{ itemId: id }] }
  }
  const children = [...recipe.from].sort(
    (a, b) =>
      (bundle.items[b]?.totalGold ?? bundle.itemRecipes?.[b]?.totalGold ?? 0) -
      (bundle.items[a]?.totalGold ?? bundle.itemRecipes?.[a]?.totalGold ?? 0)
  )
  let cost = recipe.baseGold
  const matched: string[] = []
  const missing: RecipeNode[] = []
  for (const childId of children) {
    const child = walkCost(bundle, childId, inventory)
    cost += child.cost
    matched.push(...child.matched)
    missing.push(...child.missing)
  }
  return {
    cost,
    matched,
    missing: [
      { itemId: id, children: missing, combineGold: recipe.baseGold, matchedOwnedIds: matched }
    ]
  }
}

function inventoryAfter(ids: readonly string[], consumed: readonly string[]): string[] {
  const counts = new Map<string, number>()
  for (const id of consumed) counts.set(id, (counts.get(id) ?? 0) + 1)
  return ids.filter((id) => {
    const count = counts.get(id) ?? 0
    if (!count) return true
    counts.set(id, count - 1)
    return false
  })
}

export function computeEffectiveItemCost(
  bundle: SeedBundle,
  targetItemId: string,
  currentItemIds: string[]
): EffectiveItemCost {
  const fullGold =
    bundle.itemRecipes?.[targetItemId]?.totalGold ?? bundle.items[targetItemId]?.totalGold ?? 0
  const inventory = new Map<string, number>()
  for (const id of currentItemIds) inventory.set(id, (inventory.get(id) ?? 0) + 1)
  const walk = walkCost(bundle, targetItemId, inventory)
  const hasRecipe = Boolean(bundle.itemRecipes?.[targetItemId]?.from.length)
  return {
    itemId: targetItemId,
    fullGold,
    effectiveCost:
      hasRecipe || walk.matched.length ? Math.min(fullGold, Math.max(0, walk.cost)) : fullGold,
    matchedOwnedIds: walk.matched,
    missingTree: hasRecipe ? walk.missing : walk.matched.length ? [] : [{ itemId: targetItemId }]
  }
}

function treeCandidateIds(nodes: RecipeNode[], rootId: string): string[] {
  const candidates = new Set<string>()
  const visit = (node: RecipeNode, root: boolean): void => {
    if (!root && node.itemId !== rootId) candidates.add(node.itemId)
    for (const child of node.children ?? []) visit(child, false)
  }
  nodes.forEach((node) => visit(node, node.itemId === rootId))
  return [...candidates]
}

export function planFountainSubItems(
  bundle: SeedBundle,
  targetItemId: string,
  currentItemIds: string[],
  currentGold: number,
  priorityComponentId?: string
): FountainShoppingPlan {
  const initial = computeEffectiveItemCost(bundle, targetItemId, currentItemIds)
  const freeSlots = Math.max(0, 6 - currentItemIds.length)
  const shortfall = Math.max(0, initial.effectiveCost - currentGold)
  const plan: FountainShoppingPlan = {
    targetItemId,
    targetFullGold: initial.fullGold,
    targetEffectiveCost: initial.effectiveCost,
    targetGoldRemaining: shortfall,
    canCompleteNow: currentGold >= initial.effectiveCost,
    freeSlots,
    recommendedComponents: []
  }
  if (plan.canCompleteNow || currentGold <= 0) return plan

  let inventory = [...currentItemIds]
  let gold = currentGold
  const priority = priorityComponentId ? bundle.items[priorityComponentId] : undefined
  if (
    priority &&
    ['3123', '3916', '3076'].includes(priority.id) &&
    priority.totalGold === 800 &&
    currentGold >= 800 &&
    currentGold <= 1500 &&
    freeSlots > 0 &&
    !currentItemIds.includes(priority.id) &&
    !currentItemIds.some((id) =>
      ['3033', '3165', '3075', '6609', '3123', '3916', '3076'].includes(id)
    ) &&
    canRecommendItem(bundle, { myHeroId: null, currentItemIds, pickedAugmentIds: [] }, priority.id)
  ) {
    plan.recommendedComponents.push({
      itemId: priority.id,
      name: priority.name,
      cost: 800,
      combinesOwned: false,
      reason: '敌方强回复压力高且队友暂无重伤，先补 800 金重伤小件'
    })
    gold -= 800
    inventory.push(priority.id)
  }
  while (plan.recommendedComponents.length < 2) {
    const targetCost = computeEffectiveItemCost(bundle, targetItemId, inventory)
    if (gold >= targetCost.effectiveCost) break
    const candidates = treeCandidateIds(targetCost.missingTree, targetItemId)
      .map((itemId) => {
        const acquisitionInventory = inventory.filter((id) => id !== itemId)
        const cost = computeEffectiveItemCost(bundle, itemId, acquisitionInventory)
        const nextInventory = [...inventoryAfter(inventory, cost.matchedOwnedIds), itemId]
        const nextTargetCost = computeEffectiveItemCost(bundle, targetItemId, nextInventory)
        return { itemId, cost, nextInventory, nextTargetCost }
      })
      .filter(
        ({ itemId, cost, nextInventory, nextTargetCost }) =>
          bundle.items[itemId] &&
          cost.effectiveCost > 0 &&
          cost.effectiveCost <= gold &&
          nextInventory.length <= 6 &&
          nextTargetCost.effectiveCost < targetCost.effectiveCost
      )
      .sort(
        (a, b) =>
          b.cost.effectiveCost - a.cost.effectiveCost ||
          b.cost.fullGold - a.cost.fullGold ||
          Number(b.cost.matchedOwnedIds.length > 0) - Number(a.cost.matchedOwnedIds.length > 0)
      )
    const candidate = candidates[0]
    if (!candidate) break
    const item = bundle.items[candidate.itemId]
    if (!item) break
    const combinesOwned = candidate.cost.matchedOwnedIds.length > 0
    plan.recommendedComponents.push({
      itemId: candidate.itemId,
      name: item.name,
      cost: candidate.cost.effectiveCost,
      combinesOwned,
      reason: combinesOwned
        ? '升级背包已有小件，省装备格'
        : `为【${bundle.items[targetItemId]?.name ?? targetItemId}】先买合成件`
    })
    inventory = candidate.nextInventory
    gold -= candidate.cost.effectiveCost
  }
  return plan
}
