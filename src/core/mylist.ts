// A player's own ranking: poured drink numbers, best first, no shared places.

/** Puts drink n at position index (0 = top), taking it out first if it is already in the ranking. */
export function placeAt(order: number[], n: number, index: number): number[] {
  const rest = order.filter((x) => x !== n)
  const at = Math.max(0, Math.min(index, rest.length))
  return [...rest.slice(0, at), n, ...rest.slice(at)]
}

/** Moves the entry at index up (-1) or down (+1). Null if it cannot move. */
export function moveInList(order: number[], index: number, step: -1 | 1): number[] | null {
  const other = index + step
  if (index < 0 || index >= order.length || other < 0 || other >= order.length) return null
  const next = [...order]
  next[index] = order[other]!
  next[other] = order[index]!
  return next
}

/** Poured drinks (1..opened) that are not in the ranking yet, in pouring order. */
export function waiting(order: number[], opened: number): number[] {
  return Array.from({ length: opened }, (_, i) => i + 1).filter((n) => !order.includes(n))
}
