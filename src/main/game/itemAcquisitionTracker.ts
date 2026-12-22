/** Slot reordering is not a purchase. The initial snapshot carries no chronology evidence. */
export function updateItemAcquisitionOrder(
  order: string[] | undefined,
  previous: string[],
  current: string[]
): string[] {
  if (!order) return []
  const remaining = [...previous]
  const added = current.filter((id) => {
    const index = remaining.indexOf(id)
    if (index < 0) return true
    remaining.splice(index, 1)
    return false
  })
  const retainedSlots = [...current]
  for (const id of added) retainedSlots.splice(retainedSlots.indexOf(id), 1)
  const retained = [...order]
    .reverse()
    .filter((id) => {
      const index = retainedSlots.indexOf(id)
      if (index < 0) return false
      retainedSlots.splice(index, 1)
      return true
    })
    .reverse()
  return [...retained, ...added].slice(-6)
}
