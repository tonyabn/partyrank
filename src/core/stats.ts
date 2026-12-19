/**
 * Fun facts for the results page, worked out from what the reveal already
 * shows everyone: the beers, every player's ranking and every guess. Nothing
 * here is secret once the game is revealed. Each fact is null when there is
 * too little to say.
 */

export interface StatsInput {
  /** Serving number -> beer name. */
  beers: ReadonlyMap<number, string>
  /** Complete rankings only (drink numbers, best first), by seat. */
  orders: ReadonlyMap<number, readonly number[]>
  /** Every guess, by seat. */
  guesses: ReadonlyMap<number, readonly { number: number; name: string; correct: boolean }[]>
  /** The group's place per drink (an average when shared). */
  groupPlace: ReadonlyMap<number, number>
}

// The likeness rule (same as the database's): places sit on a curve stretched
// to the number of drinks, and a miss costs more near the ends.
const CURVE = [0, 3, 5, 6, 7, 8, 9, 10, 11, 12, 14, 17]
function coord(k: number, n: number): number {
  if (n <= 1) return 0
  const at = ((k - 1) * 11) / (n - 1)
  const low = Math.min(Math.floor(at), 10)
  return CURVE[low]! + (at - low) * (CURVE[low + 1]! - CURVE[low]!)
}
function cost(place: number, low: number, high: number, n: number): number {
  if (place >= low && place <= high) return 0
  const d = Math.min(Math.abs(coord(place, n) - coord(low, n)), Math.abs(coord(place, n) - coord(high, n)))
  return 1 - Math.pow(1 - Math.pow(d / 17, 1.5), 3)
}

/** How alike two complete rankings are, 0-100, by the likeness rule. */
export function likenessBetween(a: readonly number[], b: readonly number[]): number {
  const n = a.length
  const placeInB = new Map(b.map((x, i) => [x, i + 1]))
  let total = 0
  a.forEach((x, i) => {
    const p = placeInB.get(x) ?? i + 1
    total += cost(i + 1, p, p, n)
  })
  return 100 * (1 - total / n)
}

const placeOf = (order: readonly number[], n: number) => order.indexOf(n) + 1

export interface Recognized {
  /** The most recognised beer(s), at most two. */
  best: { name: string; correct: number; guessed: number }[]
  /** Beers that at least two players guessed and nobody got right. */
  nobody: string[]
}

export function recognized(input: StatsInput): Recognized | null {
  const right = new Map<number, number>()
  const tried = new Map<number, number>()
  for (const list of input.guesses.values()) {
    for (const g of list) {
      tried.set(g.number, (tried.get(g.number) ?? 0) + 1)
      if (g.correct) right.set(g.number, (right.get(g.number) ?? 0) + 1)
    }
  }
  if (tried.size === 0) return null
  const top = Math.max(0, ...right.values())
  const best =
    top === 0
      ? []
      : [...right.entries()]
          .filter(([, c]) => c === top)
          .sort((a, b) => a[0] - b[0])
          .slice(0, 2)
          .map(([n, c]) => ({ name: input.beers.get(n) ?? '', correct: c, guessed: tried.get(n) ?? 0 }))
  const nobody = [...tried.entries()]
    .filter(([n, t]) => t >= 2 && !right.has(n))
    .sort((a, b) => a[0] - b[0])
    .map(([n]) => input.beers.get(n) ?? '')
  if (best.length === 0 && nobody.length === 0) return null
  return { best, nobody }
}

export interface Confusion {
  beer: string
  guessedAs: string
  times: number
}

/** The wrong guess made most often, if anyone made the same one twice. */
export function mostConfused(input: StatsInput): Confusion | null {
  const counts = new Map<string, Confusion>()
  for (const list of input.guesses.values()) {
    for (const g of list) {
      if (g.correct) continue
      const beer = input.beers.get(g.number) ?? ''
      const key = `${beer}\u0000${g.name}`
      const c = counts.get(key) ?? { beer, guessedAs: g.name, times: 0 }
      c.times++
      counts.set(key, c)
    }
  }
  const top = [...counts.values()].sort((a, b) => b.times - a.times || a.beer.localeCompare(b.beer, 'nb'))[0]
  return top !== undefined && top.times >= 2 ? top : null
}

export interface Spread {
  number: number
  beer: string
  /** Every complete ranking's place for this beer, best first. */
  places: { seat: number; place: number }[]
  high: { seat: number; place: number }
  low: { seat: number; place: number }
}

function spreads(input: StatsInput) {
  const seats = [...input.orders.keys()].sort((a, b) => a - b)
  if (seats.length < 2) return []
  return [...input.beers.keys()].map((n) => {
    const places = seats.map((seat) => ({ seat, place: placeOf(input.orders.get(seat)!, n) }))
    const high = places.reduce((a, b) => (b.place < a.place ? b : a))
    const low = places.reduce((a, b) => (b.place > a.place ? b : a))
    const mean = places.reduce((s, p) => s + p.place, 0) / places.length
    const variance = places.reduce((s, p) => s + (p.place - mean) ** 2, 0) / places.length
    const sorted = [...places].sort((a, b) => a.place - b.place || a.seat - b.seat)
    return { n, beer: input.beers.get(n) ?? '', high, low, range: low.place - high.place, variance, places: sorted }
  })
}

/** The beer the players disagreed about most. */
export function mostControversial(input: StatsInput): Spread | null {
  const all = spreads(input).sort((a, b) => b.range - a.range || b.variance - a.variance || a.n - b.n)
  const top = all[0]
  return top !== undefined && top.range >= 2 ? { number: top.n, beer: top.beer, places: top.places, high: top.high, low: top.low } : null
}

/** The beer the players agreed about most. */
export function mostAgreed(input: StatsInput): Spread | null {
  const all = spreads(input).sort((a, b) => a.range - b.range || a.variance - b.variance || a.n - b.n)
  const top = all[0]
  return top !== undefined && input.orders.size >= 3 ? { number: top.n, beer: top.beer, places: top.places, high: top.high, low: top.low } : null
}

export interface HotTake {
  seat: number
  beer: string
  mine: number
  group: number
}

/** For each player, the beer they placed furthest from the group (two places or more). */
export function hotTakes(input: StatsInput): HotTake[] {
  const n = input.beers.size
  const shared = (place: number) => [...input.groupPlace.values()].filter((p) => p === place).length
  const out: HotTake[] = []
  for (const [seat, order] of [...input.orders.entries()].sort((a, b) => a[0] - b[0])) {
    let best: HotTake | null = null
    let bestDistance = 0
    order.forEach((item, i) => {
      const average = input.groupPlace.get(item)
      if (average === undefined) return
      const half = (shared(average) - 1) / 2
      const group = Math.min(average + half, Math.max(average - half, i + 1))
      const distance = Math.abs(group - (i + 1))
      if (distance > bestDistance) {
        bestDistance = distance
        best = { seat, beer: input.beers.get(item) ?? '', mine: i + 1, group }
      }
    })
    if (best !== null && bestDistance >= Math.max(2, Math.round(n / 4))) out.push(best)
  }
  return out
}

export interface Pair {
  a: number
  b: number
  likeness: number
}

/** The two players most alike and the two least alike; needs three complete rankings. */
export function tastePairs(input: StatsInput): { closest: Pair; furthest: Pair } | null {
  const seats = [...input.orders.keys()].sort((a, b) => a - b)
  if (seats.length < 3) return null
  const pairs: Pair[] = []
  for (let i = 0; i < seats.length; i++) {
    for (let j = i + 1; j < seats.length; j++) {
      const a = seats[i]!
      const b = seats[j]!
      pairs.push({ a, b, likeness: likenessBetween(input.orders.get(a)!, input.orders.get(b)!) })
    }
  }
  const byLikeness = [...pairs].sort((x, y) => y.likeness - x.likeness)
  return { closest: byLikeness[0]!, furthest: byLikeness[byLikeness.length - 1]! }
}

/** How alike the players were on average, 0-100; needs two complete rankings. */
export function groupAgreement(input: StatsInput): number | null {
  const lists = [...input.orders.values()]
  if (lists.length < 2) return null
  let sum = 0
  let count = 0
  for (let i = 0; i < lists.length; i++) {
    for (let j = i + 1; j < lists.length; j++) {
      sum += likenessBetween(lists[i]!, lists[j]!)
      count++
    }
  }
  return sum / count
}

/**
 * Did the serving order matter? 'early' when the first drinks did clearly
 * better, 'late' when the last did, 'none' otherwise. Needs four drinks.
 */
export function servingOrder(input: StatsInput): 'early' | 'late' | 'none' | null {
  const items = [...input.groupPlace.entries()]
  if (items.length < 4) return null
  // Spearman's rank correlation between serving number and group place.
  const rank = (values: number[]) => {
    const sorted = [...values].sort((a, b) => a - b)
    return values.map((v) => {
      const first = sorted.indexOf(v)
      const last = sorted.lastIndexOf(v)
      return (first + last) / 2 + 1
    })
  }
  const x = rank(items.map(([n]) => n))
  const y = rank(items.map(([, p]) => p))
  const mx = x.reduce((s, v) => s + v, 0) / x.length
  const my = y.reduce((s, v) => s + v, 0) / y.length
  let num = 0
  let dx = 0
  let dy = 0
  x.forEach((xi, i) => {
    num += (xi - mx) * (y[i]! - my)
    dx += (xi - mx) ** 2
    dy += (y[i]! - my) ** 2
  })
  if (dx === 0 || dy === 0) return 'none'
  const rho = num / Math.sqrt(dx * dy)
  // A higher group place is worse: positive means the later drinks did worse.
  if (rho >= 0.4) return 'early'
  if (rho <= -0.4) return 'late'
  return 'none'
}

/** Every guessed beer with how many recognised it, most recognised first. */
export function recognitionList(input: StatsInput): { number: number; name: string; correct: number; guessed: number }[] {
  const rows = new Map<number, { number: number; name: string; correct: number; guessed: number }>()
  for (const list of input.guesses.values()) {
    for (const g of list) {
      const r = rows.get(g.number) ?? { number: g.number, name: input.beers.get(g.number) ?? '', correct: 0, guessed: 0 }
      r.guessed++
      if (g.correct) r.correct++
      rows.set(g.number, r)
    }
  }
  return [...rows.values()].sort((a, b) => b.correct - a.correct || a.number - b.number)
}

/** Wrong guesses made at least twice, most common first. */
export function confusions(input: StatsInput): Confusion[] {
  const counts = new Map<string, Confusion>()
  for (const list of input.guesses.values()) {
    for (const g of list) {
      if (g.correct) continue
      const beer = input.beers.get(g.number) ?? ''
      const key = `${beer}\u0000${g.name}`
      const c = counts.get(key) ?? { beer, guessedAs: g.name, times: 0 }
      c.times++
      counts.set(key, c)
    }
  }
  return [...counts.values()].filter((c) => c.times >= 2).sort((a, b) => b.times - a.times || a.beer.localeCompare(b.beer, 'nb'))
}

/** The group's place for each drink in serving order, and the average of the first and last third. */
export function servingSeries(input: StatsInput): { series: { number: number; place: number }[]; first: number; last: number } | null {
  const series = [...input.groupPlace.entries()].map(([number, place]) => ({ number, place })).sort((a, b) => a.number - b.number)
  if (series.length < 4) return null
  const third = Math.max(1, Math.floor(series.length / 3))
  const avg = (xs: { place: number }[]) => xs.reduce((s, x) => s + x.place, 0) / xs.length
  return { series, first: avg(series.slice(0, third)), last: avg(series.slice(-third)) }
}

/** Where one list differs most from the group's: two places or more, largest first. */
export function differences(
  order: readonly number[],
  groupPlace: ReadonlyMap<number, number>,
  limit = 4,
): { item: number; mine: number; group: number }[] {
  const shared = (place: number) => [...groupPlace.values()].filter((p) => p === place).length
  return order
    .map((item, i) => {
      const average = groupPlace.get(item) ?? i + 1
      const half = (shared(average) - 1) / 2
      const group = Math.min(average + half, Math.max(average - half, i + 1))
      return { item, mine: i + 1, group, distance: Math.abs(group - (i + 1)) }
    })
    .filter((d) => d.distance >= 2)
    .sort((a, b) => b.distance - a.distance || a.mine - b.mine)
    .slice(0, limit)
    .map(({ item, mine, group }) => ({ item, mine, group }))
}
