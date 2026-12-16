// A player's own list: rated numbers, highest score first. Equal scores keep
// the order the player chose; the reveal uses it to break ties.

import type { Score } from './reply.ts'

export function myList(scores: Score[], order: number[]): Score[] {
  const rank = (n: number) => {
    const i = order.indexOf(n)
    return i === -1 ? 1000 + n : i
  }
  return [...scores].sort((a, b) => b.score - a.score || rank(a.number) - rank(b.number))
}

/** Moves one entry up (-1) or down (+1) past a neighbour with the same score. Null if it cannot move. */
export function moveInList(list: Score[], index: number, step: -1 | 1): number[] | null {
  const other = index + step
  const a = list[index]
  const b = list[other]
  if (a === undefined || b === undefined || a.score !== b.score) return null
  const numbers = list.map((s) => s.number)
  numbers[index] = b.number
  numbers[other] = a.number
  return numbers
}
