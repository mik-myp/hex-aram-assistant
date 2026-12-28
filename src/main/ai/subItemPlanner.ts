import type { FountainShoppingPlan, RecipeNode, EffectiveItemCost } from '@shared/types'
import type { SeedBundle } from '@shared/types'
import { ANTI_HEAL_COMPONENT_IDS, canRecommendItem } from './itemConstraints'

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

export function inventoryAfter(ids: readonly string[], consumed: readonly string[]): string[] {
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

/** Recipe pieces leave the inventory before the new item takes a slot. */
export function hasRoomForPurchase(inventory: readonly string[], cost: EffectiveItemCost): boolean {
  return inventory.length - cost.matchedOwnedIds.length < 6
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
  priorityComponentId?: string,
  alternativeTargets: readonly string[] = []
): FountainShoppingPlan {
  const initial = computeEffectiveItemCost(bundle, targetItemId, currentItemIds)
  const freeSlots = Math.max(0, 6 - currentItemIds.length)
  const shortfall = Math.max(0, initial.effectiveCost - currentGold)
  const divergentAlternatives = [
    ...new Set(alternativeTargets.filter((id) => Boolean(id) && id !== targetItemId))
  ]
  const plan: FountainShoppingPlan = {
    targetItemId,
    targetFullGold: initial.fullGold,
    targetEffectiveCost: initial.effectiveCost,
    targetGoldRemaining: shortfall,
    // Do not advise completing the current target when a pending augment verification would pivot.
    canCompleteNow:
      divergentAlternatives.length === 0 &&
      currentGold >= initial.effectiveCost &&
      hasRoomForPurchase(currentItemIds, initial),
    freeSlots,
    recommendedComponents: []
  }
  if (plan.canCompleteNow || currentGold <= 0) return plan

  let inventory = [...currentItemIds]
  let gold = currentGold
  const priority = priorityComponentId ? bundle.items[priorityComponentId] : undefined
  if (
    priority &&
    ANTI_HEAL_COMPONENT_IDS.has(priority.id) &&
    currentGold <= 1500 &&
    !currentItemIds.some((id) =>
      ['3033', '3165', '3075', '6609', '3123', '3916', '3076'].includes(id)
    ) &&
    canRecommendItem(bundle, { myHeroId: null, currentItemIds, pickedAugmentIds: [] }, priority.id)
  ) {
    const cost = computeEffectiveItemCost(bundle, priority.id, inventory)
    // Even a slot-neutral upgrade may consume the only part the main recipe
    // could have used. Check the actual post-purchase inventory.
    const after = [...inventoryAfter(inventory, cost.matchedOwnedIds), priority.id]
    const reachable = (id: string) =>
      after.length < 6 || hasRoomForPurchase(after, computeEffectiveItemCost(bundle, id, after))
    const targetReachable = reachable(targetItemId) && divergentAlternatives.every(reachable)
    if (
      cost.effectiveCost > 0 &&
      cost.effectiveCost <= gold &&
      after.length <= 6 &&
      targetReachable
    ) {
      plan.recommendedComponents.push({
        itemId: priority.id,
        name: priority.name,
        cost: cost.effectiveCost,
        combinesOwned: cost.matchedOwnedIds.length > 0,
        reason: '敌方回复能力强，优先补重伤小件'
      })
      gold -= cost.effectiveCost
      inventory = after
    }
  }
  while (plan.recommendedComponents.length < 2) {
    const targetCost = computeEffectiveItemCost(bundle, targetItemId, inventory)
    if (divergentAlternatives.length === 0 && gold >= targetCost.effectiveCost) break
    const altCosts = divergentAlternatives.map((id) => ({
      id,
      cost: computeEffectiveItemCost(bundle, id, inventory).effectiveCost
    }))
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
          nextTargetCost.effectiveCost < targetCost.effectiveCost &&
          altCosts.every(
            ({ id, cost: beforeAltCost }) =>
              computeEffectiveItemCost(bundle, id, nextInventory).effectiveCost < beforeAltCost
          )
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
      reason: divergentAlternatives.length
        ? '核验前后目标均可抵扣的通用散件'
        : combinesOwned
          ? '升级背包已有小件，省装备格'
          : `为【${bundle.items[targetItemId]?.name ?? targetItemId}】先买合成件`
    })
    inventory = candidate.nextInventory
    gold -= candidate.cost.effectiveCost
  }
  return plan
}
