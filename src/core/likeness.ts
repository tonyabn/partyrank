/**
 * The words on the results page about how a ranking differs from the group's
 * (the owner's "listomania" labels). The percentage itself comes from the
 * database; this only describes a list that is already revealed.
 *
 * Tiers: the top three, the bottom three and the middle (fewer when there are
 * few drinks). A notable move jumps from top to bottom or back, or moves at
 * least half the list. Drinks that share a group place count as being at
 * whichever of those places is nearest to the player's place.
 */

export type LikenessKind = 'exact' | 'withinTiers' | 'crossTiers' | 'bigMoves' | 'reversed' | 'hotTake'

export interface Move {
  /** Drink number. */
  item: number
  group: number
  mine: number
}

export interface Likeness {
  kind: LikenessKind
  /** The largest moves, at most two, for the kinds that name moves. */
  moves: Move[]
  /** How many more notable moves there are. */
  more: number
}

const tier = (rank: number, n: number) => {
  const size = Math.min(3, Math.floor(n / 3))
  if (rank <= size) return 0
  if (rank > n - size) return 2
  return 1
}

/**
 * @param order the player's ranking, drink numbers best first
 * @param groupPlace the group's place per drink (an average when shared)
 */
export function describeLikeness(order: readonly number[], groupPlace: ReadonlyMap<number, number>): Likeness {
  const n = order.length
  const shared = (place: number) => [...groupPlace.values()].filter((p) => p === place).length
  let exact = true
  let reversed = true
  let withinTiers = true
  const notable: (Move & { distance: number; outer: boolean })[] = []

  order.forEach((item, index) => {
    const mine = index + 1
    const average = groupPlace.get(item) ?? mine
    const half = (shared(average) - 1) / 2
    const low = average - half
    const high = average + half
    const group = Math.min(high, Math.max(low, mine))
    exact &&= group === mine
    reversed &&= n + 1 - mine >= low && n + 1 - mine <= high
    const from = tier(group, n)
    const to = tier(mine, n)
    withinTiers &&= from === to
    const distance = Math.abs(group - mine)
    const outer = Math.abs(from - to) === 2
    if (outer || distance >= n / 2) notable.push({ item, group, mine, distance, outer })
  })

  if (exact) return { kind: 'exact', moves: [], more: 0 }
  if (withinTiers) return { kind: 'withinTiers', moves: [], more: 0 }
  if (notable.length === 0) return { kind: 'crossTiers', moves: [], more: 0 }

  notable.sort((a, b) => Number(b.outer) - Number(a.outer) || b.distance - a.distance || a.mine - b.mine)
  const kind: LikenessKind = reversed ? 'reversed' : notable[0]!.outer ? 'hotTake' : 'bigMoves'
  return {
    kind,
    moves: notable.slice(0, 2).map(({ item, group, mine }) => ({ item, group, mine })),
    more: Math.max(0, notable.length - 2),
  }
}
