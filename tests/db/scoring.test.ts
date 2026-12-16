import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startDb, type TestDb } from './harness.ts'

const here = dirname(fileURLToPath(import.meta.url))

const PLAYER = '22222222-2222-4222-8222-222222222222'

/** A game in the shape app.score takes. */
interface Game {
  items: number[]
  withdrawn: number[]
  players: { name: string; scores: (number | null)[]; tieKeys: (number | null)[] }[]
}

interface Standing {
  player: string
  place: number
  bompoeng: number
}

/** What app.score returns. */
interface Result {
  n: number
  itemsInPlay: number[]
  inCompetition: string[]
  outside: string[]
  ownPlaces: Record<string, number[]>
  votes: number[]
  placeSum: (number | null)[]
  scoreSum: (number | null)[]
  groupPlace: number[] | null
  readingOrder: number[] | null
  bompoeng: Record<string, number>
  maxBompoeng: number
  standings: Standing[] | null
  winners: string[]
  decidedBy: 'bom' | 'toppen' | 'karakterer' | 'delt' | 'ingen vinner'
}

/** The eight worked games that came with the rule, each with its expected result. */
const WORKED = JSON.parse(readFileSync(join(here, 'scoring-vectors.json'), 'utf8')) as {
  name: string
  note: string
  input: Game
  expected: Result
}[]

/**
 * Five games found by an independent check of this function: each one gives a
 * different result if one sentence of the rule is implemented wrongly. "pins"
 * says which sentence.
 */
const PINNING = JSON.parse(readFileSync(join(here, 'scoring-extra-games.json'), 'utf8')) as {
  name: string
  pins: string
  input: Game
  expected: Result
}[]

let t: TestDb

beforeAll(async () => {
  t = await startDb()
})

afterAll(async () => {
  await t.close()
})

/** Scores a game as the database owner. `game` may have any shape. */
async function score(game: unknown): Promise<Result> {
  return scoreJson(JSON.stringify(game))
}

/** Scores a game given as JSON text, which can hold numbers that a double cannot. */
async function scoreJson(json: string): Promise<Result> {
  const rows = await t.owner<{ result: Result }>(`select app.score($1::text::jsonb) as result`, [json])
  const row = rows[0]
  if (row === undefined) throw new Error('app.score returned no row')
  return row.result
}

/** A small seeded random generator (mulberry32), so every run tests the same games. */
function generator(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let x = state
    x = Math.imul(x ^ (x >>> 15), x | 1)
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61)
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296
  }
}

function range(from: number, to: number): number[] {
  return Array.from({ length: Math.max(0, to - from + 1) }, (_, i) => from + i)
}

function shuffled<T>(list: readonly T[], random: () => number): T[] {
  const out = [...list]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    const swap = out[i] as T
    out[i] = out[j] as T
    out[j] = swap
  }
  return out
}

function sum(values: readonly number[]): number {
  return values.reduce((total, value) => total + value, 0)
}

/** list[i], which must exist. */
function at<T>(list: readonly T[], i: number): T {
  const value = list[i]
  if (value === undefined) throw new Error(`no entry at ${i}`)
  return value
}

function gcd(a: bigint, b: bigint): bigint {
  return b === 0n ? a : gcd(b, a % b)
}

function lcm(a: bigint, b: bigint): bigint {
  return (a / gcd(a, b)) * b
}

/** Player names are opaque keys. Some of these look like SQL, markup or JSON on purpose. */
const NAMES = [
  'Kari', 'Ola', 'Per', 'Nina', 'Lars', 'Åse', 'Zoë', 'Øyvind', "O'Brien", '"Ola"', 'kari', 'Kari ',
  "'); drop table app.config; --", '<b>Bjørn</b>', '{"name": 1}', '%s %d', 'a\\b', '🍺', ' ', '',
]

/**
 * A random game in which every player's tie keys are one random order of all
 * items, as the game stores them, so no two keys of a player are equal.
 */
function randomGame(random: () => number, items: number, players: number, top: number): Game {
  const numbers = shuffled(range(1, 2 * items), random).slice(0, items)
  return {
    items: numbers,
    withdrawn: numbers.filter(() => random() < 0.1),
    players: shuffled(NAMES, random)
      .slice(0, players)
      .map((name) => {
        const skip = random() < 0.6 ? 0 : random() * 0.5
        return {
          name,
          scores: numbers.map(() => (random() < skip ? null : 1 + Math.floor(random() * top))),
          tieKeys: shuffled(range(0, items - 1), random),
        }
      }),
  }
}

describe('the worked games', () => {
  it('are all eight', () => {
    expect(WORKED).toHaveLength(8)
  })

  for (const game of WORKED) {
    it(game.name, async () => {
      expect(await score(game.input)).toStrictEqual(game.expected)
    })
  }
})

describe('games that pin single sentences of the rule', () => {
  for (const game of PINNING) {
    it(game.pins, async () => {
      expect(await score(game.input)).toStrictEqual(game.expected)
    })
  }
})

describe('edge cases the worked games do not show', () => {
  const noList = (n: number, itemsInPlay: number[], outside: string[]): Result => ({
    n,
    itemsInPlay,
    inCompetition: [],
    outside,
    ownPlaces: {},
    votes: itemsInPlay.map(() => 0),
    placeSum: itemsInPlay.map(() => null),
    scoreSum: itemsInPlay.map(() => null),
    groupPlace: null,
    readingOrder: null,
    bompoeng: {},
    maxBompoeng: Math.floor((n * n) / 2),
    standings: null,
    winners: [],
    decidedBy: 'ingen vinner',
  })
  const player = (name: string, scores: (number | null)[], tieKeys = scores.map(() => 0)) => ({
    name,
    scores,
    tieKeys,
  })

  it('has no list without players', async () => {
    expect(await score({ items: [1, 2, 3], withdrawn: [2], players: [] })).toStrictEqual(noList(0, [], []))
  })

  it('has no list when no item is in play, and puts every player outside', async () => {
    const game = {
      items: [1, 2],
      withdrawn: [2],
      players: [player('Kari', [null, 4]), player('Ola', [null, null])],
    }
    expect(await score(game)).toStrictEqual(noList(0, [], ['Kari', 'Ola']))
  })

  it('has no list when every player skipped too many items', async () => {
    // Five items allow one skip; Kari skipped two and Ola three.
    const game = {
      items: [1, 2, 3, 4, 5],
      withdrawn: [],
      players: [player('Kari', [6, 5, 4, null, null]), player('Ola', [null, null, null, 3, 2])],
    }
    expect(await score(game)).toStrictEqual(noList(5, [1, 2, 3, 4, 5], ['Kari', 'Ola']))
  })

  it('keeps items only outside players scored, last and level, and puts skipped items mid-list', async () => {
    // Ten items allow two skips. Kari, Ola and Per skipped items 9 and 10,
    // which only Nina scored, and Nina is outside. Their skipped items share
    // own places 5 and 6 (5.5 each); on the group's list they share 9 and 10.
    // Kari and Per are level on bompoeng; at the seventh stop Kari misses 2
    // and Per 3.
    const game = {
      items: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
      withdrawn: [],
      players: [
        player('Kari', [10, 9, 8, 7, 6, 5, 4, 3, null, null]),
        player('Ola', [9, 10, 8, 7, 6, 5, 4, 3, null, null]),
        player('Per', [10, 9, 8, 7, 6, 5, 3, 4, null, null]),
        player('Nina', [null, null, null, null, null, null, null, null, 5, 6]),
      ],
    }
    expect(await score(game)).toStrictEqual({
      n: 10,
      itemsInPlay: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
      inCompetition: ['Kari', 'Ola', 'Per'],
      outside: ['Nina'],
      ownPlaces: {
        Kari: [1, 2, 3, 4, 7, 8, 9, 10, 5.5, 5.5],
        Ola: [2, 1, 3, 4, 7, 8, 9, 10, 5.5, 5.5],
        Per: [1, 2, 3, 4, 7, 8, 10, 9, 5.5, 5.5],
      },
      votes: [3, 3, 3, 3, 3, 3, 3, 3, 0, 0],
      placeSum: [4, 5, 9, 12, 21, 24, 28, 29, null, null],
      scoreSum: [29, 28, 24, 21, 18, 15, 11, 10, null, null],
      groupPlace: [1, 2, 3, 4, 5, 6, 7, 8, 9.5, 9.5],
      readingOrder: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
      bompoeng: { Kari: 16, Ola: 18, Per: 16 },
      maxBompoeng: 50,
      standings: [
        { player: 'Kari', place: 1, bompoeng: 16 },
        { player: 'Per', place: 2, bompoeng: 16 },
        { player: 'Ola', place: 3, bompoeng: 18 },
      ],
      winners: ['Kari'],
      decidedBy: 'toppen',
    })
  })

  it('lets three items that beat each other in a circle share a place, and a full tie share the win', async () => {
    // Every item has place sum 6 and score sum 6; item 1 beats 2, 2 beats 3
    // and 3 beats 1, so all three have 0 duel points. Every player then has 2
    // bompoeng, the same miss at the one stop, and r = -1.
    const game = {
      items: [1, 2, 3],
      withdrawn: [],
      players: [player('Kari', [3, 2, 1]), player('Ola', [1, 3, 2]), player('Per', [2, 1, 3])],
    }
    expect(await score(game)).toStrictEqual({
      n: 3,
      itemsInPlay: [1, 2, 3],
      inCompetition: ['Kari', 'Ola', 'Per'],
      outside: [],
      ownPlaces: { Kari: [1, 2, 3], Ola: [3, 1, 2], Per: [2, 3, 1] },
      votes: [3, 3, 3],
      placeSum: [6, 6, 6],
      scoreSum: [6, 6, 6],
      groupPlace: [2, 2, 2],
      readingOrder: [1, 2, 3],
      bompoeng: { Kari: 2, Ola: 2, Per: 2 },
      maxBompoeng: 4,
      standings: [
        { player: 'Kari', place: 1, bompoeng: 2 },
        { player: 'Ola', place: 1, bompoeng: 2 },
        { player: 'Per', place: 1, bompoeng: 2 },
      ],
      winners: ['Kari', 'Ola', 'Per'],
      decidedBy: 'delt',
    })
  })

  it('measures karakterer against the mean score of the other players only', async () => {
    // Kari and Ola have the same list, so bompoeng and toppen cannot separate
    // them. Against the others' mean, Kari has N = 42 and V = 154 * 96 = 14784
    // (r = 0.35) and Ola N = 0 (r = 0), so Kari wins. Against the mean of all
    // three, themselves included, Ola would be ahead (r = 0.90 against 0.86).
    const game = {
      items: [1, 2, 3, 4, 5],
      withdrawn: [],
      players: [
        player('Kari', [3, 10, 8, 6, 9]),
        player('Ola', [1, 10, 5, 2, 7]),
        player('Per', [10, 5, 7, 9, 2]),
      ],
    }
    expect(await score(game)).toStrictEqual({
      n: 5,
      itemsInPlay: [1, 2, 3, 4, 5],
      inCompetition: ['Kari', 'Ola', 'Per'],
      outside: [],
      ownPlaces: { Kari: [5, 1, 3, 4, 2], Ola: [5, 1, 3, 4, 2], Per: [1, 4, 3, 2, 5] },
      votes: [3, 3, 3, 3, 3],
      placeSum: [11, 6, 9, 10, 9],
      scoreSum: [14, 25, 20, 17, 18],
      groupPlace: [5, 1, 2, 4, 3],
      readingOrder: [2, 3, 5, 4, 1],
      bompoeng: { Kari: 2, Ola: 2, Per: 12 },
      maxBompoeng: 12,
      standings: [
        { player: 'Kari', place: 1, bompoeng: 2 },
        { player: 'Ola', place: 2, bompoeng: 2 },
        { player: 'Per', place: 3, bompoeng: 12 },
      ],
      winners: ['Kari'],
      decidedBy: 'karakterer',
    })
  })

  it('counts in karakterer an item that only two players in the competition scored', async () => {
    // Kari and Ola have the same list, so karakterer decides. Per skipped
    // item 2, so only Kari and Ola scored it (c = 2), and it still counts.
    // With D = 2, Kari has Y = 6, 6, 7, 4, 11, N = 83 and V = 66 * 134 = 8844
    // (r = 0.88); Ola has Y = 6, 4, 7, 4, 11, N = 77 and V = 64 * 166 = 10624
    // (r = 0.75). Without item 2 the two would be level on r as well, and
    // would share the win.
    const game = {
      items: [1, 2, 3, 4, 5],
      withdrawn: [],
      players: [
        player('Kari', [1, 2, 4, 1, 5], [4, 2, 1, 3, 0]),
        player('Ola', [1, 3, 4, 1, 5], [4, 2, 1, 3, 0]),
        player('Per', [5, null, 3, 3, 6], [4, 1, 2, 0, 3]),
      ],
    }
    expect(await score(game)).toStrictEqual({
      n: 5,
      itemsInPlay: [1, 2, 3, 4, 5],
      inCompetition: ['Kari', 'Ola', 'Per'],
      outside: [],
      ownPlaces: { Kari: [5, 3, 2, 4, 1], Ola: [5, 3, 2, 4, 1], Per: [2, 3, 5, 4, 1] },
      votes: [3, 2, 3, 3, 3],
      placeSum: [12, 6, 9, 12, 3],
      scoreSum: [7, 5, 11, 5, 16],
      groupPlace: [4, 3, 2, 5, 1],
      readingOrder: [5, 3, 2, 1, 4],
      bompoeng: { Kari: 2, Ola: 2, Per: 6 },
      maxBompoeng: 12,
      standings: [
        { player: 'Kari', place: 1, bompoeng: 2 },
        { player: 'Ola', place: 2, bompoeng: 2 },
        { player: 'Per', place: 3, bompoeng: 6 },
      ],
      winners: ['Kari'],
      decidedBy: 'karakterer',
    })
  })

  it('takes D in karakterer as the lcm of the (c - 1) when items have different vote counts', async () => {
    // Kari and Ola have the same list, so karakterer decides. Per skipped
    // item 4, so c - 1 is 2 there and 3 on the other items: D = 6. Kari has
    // Y = 18, 12, 20, 18, 20, N = 94 and V = 106 * 216 = 22896 (r = 0.62); Ola
    // has Y = 18, 12, 24, 21, 22, N = 104 and V = 56 * 436 = 24416 (r = 0.67),
    // so Ola wins. D = 3 would not do: Ola's Y for item 4 would be
    // 7 * 3 / 2 = 10.5, and cut to 10 it would make Kari the winner.
    const game = {
      items: [1, 2, 3, 4, 5],
      withdrawn: [],
      players: [
        player('Kari', [1, 1, 5, 6, 4], [4, 3, 1, 0, 2]),
        player('Ola', [1, 1, 3, 5, 3], [4, 3, 1, 0, 2]),
        player('Per', [5, 4, 1, null, 6], [3, 1, 0, 4, 2]),
        player('Nina', [3, 1, 6, 1, 1], [2, 0, 1, 4, 3]),
      ],
    }
    expect(await score(game)).toStrictEqual({
      n: 5,
      itemsInPlay: [1, 2, 3, 4, 5],
      inCompetition: ['Kari', 'Ola', 'Per', 'Nina'],
      outside: [],
      ownPlaces: {
        Kari: [5, 4, 2, 1, 3],
        Ola: [5, 4, 2, 1, 3],
        Per: [2, 4, 5, 3, 1],
        Nina: [2, 3, 1, 5, 4],
      },
      votes: [4, 4, 4, 3, 4],
      placeSum: [14, 15, 10, 7, 11],
      scoreSum: [10, 7, 15, 12, 14],
      groupPlace: [4, 5, 2, 1, 3],
      readingOrder: [4, 3, 5, 1, 2],
      bompoeng: { Kari: 2, Ola: 2, Per: 10, Nina: 10 },
      maxBompoeng: 12,
      standings: [
        { player: 'Ola', place: 1, bompoeng: 2 },
        { player: 'Kari', place: 2, bompoeng: 2 },
        { player: 'Per', place: 3, bompoeng: 10 },
        { player: 'Nina', place: 4, bompoeng: 10 },
      ],
      winners: ['Ola'],
      decidedBy: 'karakterer',
    })
  })

  it('adds up the misses at a shared toppen stop', async () => {
    // Items 2 and 4 share group place 2.5: both have place sum 11 and score
    // sum 8, and their duel ends 2-2. P2 and P3 both have 5 bompoeng and miss
    // 1 at the first stop (item 3). At the shared stop P2 misses 0.5 + 1.5 = 2
    // and P3 1.5 + 1.5 = 3, so P2 wins on toppen. Taking the largest single
    // miss there instead (1.5 each) would leave them level, and P3 would win
    // at the last stop.
    const game = {
      items: [1, 2, 3, 4, 5],
      withdrawn: [],
      players: [
        player('P0', [2, 2, 1, 2, 1], [3, 4, 2, 0, 1]),
        player('P1', [3, 2, 3, 1, 3], [2, 4, 1, 3, 0]),
        player('P2', [1, 2, 3, 3, 1], [2, 1, 3, 0, 4]),
        player('P3', [1, 2, 2, 2, 2], [1, 0, 2, 4, 3]),
      ],
    }
    expect(await score(game)).toStrictEqual({
      n: 5,
      itemsInPlay: [1, 2, 3, 4, 5],
      inCompetition: ['P0', 'P1', 'P2', 'P3'],
      outside: [],
      ownPlaces: {
        P0: [2, 3, 5, 1, 4],
        P1: [3, 4, 2, 5, 1],
        P2: [4, 3, 2, 1, 5],
        P3: [5, 1, 2, 4, 3],
      },
      votes: [4, 4, 4, 4, 4],
      placeSum: [14, 11, 11, 11, 13],
      scoreSum: [7, 8, 9, 8, 7],
      groupPlace: [5, 2.5, 1, 2.5, 4],
      readingOrder: [3, 2, 4, 5, 1],
      bompoeng: { P0: 9, P1: 10, P2: 5, P3: 5 },
      maxBompoeng: 12,
      standings: [
        { player: 'P2', place: 1, bompoeng: 5 },
        { player: 'P3', place: 2, bompoeng: 5 },
        { player: 'P0', place: 3, bompoeng: 9 },
        { player: 'P1', place: 4, bompoeng: 10 },
      ],
      winners: ['P2'],
      decidedBy: 'toppen',
    })
  })

  it('orders equal scores by tie keys of any sign and size, as their ranks would', async () => {
    // Only the order of a player's keys matters. Kari's keys order her 5s as
    // items 2, 3, 1 and her 2s as 4, 5; Ola's order her 3s as 1, 3, 4, 5, 2;
    // Per's order his 6s as 5, 3, 1 and his 1s as 2, 4. The ranks of the same
    // keys, 0 to 4, give the same result.
    const game = (kari: number[], ola: number[], per: number[]) => ({
      items: [1, 2, 3, 4, 5],
      withdrawn: [],
      players: [
        player('Kari', [5, 5, 5, 2, 2], kari),
        player('Ola', [3, 3, 3, 3, 3], ola),
        player('Per', [6, 1, 6, 1, 6], per),
      ],
    })
    const result = await score(
      game([0.5, -2, 1e-9, -0.25, 1e300], [-1e300, 7, -7, 0, 2.5], [3, -3, 0.25, 0.125, -1]),
    )
    expect(result.ownPlaces).toStrictEqual({
      Kari: [3, 1, 2, 4, 5],
      Ola: [1, 5, 2, 3, 4],
      Per: [3, 4, 2, 5, 1],
    })
    expect(result).toStrictEqual(await score(game([3, 0, 2, 1, 4], [0, 4, 1, 2, 3], [4, 0, 3, 2, 1])))
  })

  it('compares tie keys exactly, also where a double would round them', async () => {
    // As doubles, 2^53 + 1 and 2^53 are the same number. Compared exactly,
    // item 2 comes before item 1; rounded, the keys would be equal and item 1
    // would come first. -2^63 is the lowest signed 64-bit key.
    const result = await scoreJson(
      '{"items": [1, 2, 3], "withdrawn": [], "players": [{"name": "Kari", "scores": [4, 4, 4], ' +
        '"tieKeys": [9007199254740993, 9007199254740992, -9223372036854775808]}]}',
    )
    expect(result.ownPlaces).toStrictEqual({ Kari: [3, 2, 1] })
  })

  it('orders equal scores with equal tie keys by item number, the last resort', async () => {
    // Keys must differ inside a tie; when they do not, the lower item number
    // goes first. This is the only use of item numbers in an own list.
    const plain = await score({
      items: [1, 2, 3],
      withdrawn: [],
      players: [player('Kari', [5, 5, 5], [1, 1, 0])],
    })
    expect(plain).toStrictEqual({
      n: 3,
      itemsInPlay: [1, 2, 3],
      inCompetition: ['Kari'],
      outside: [],
      ownPlaces: { Kari: [2, 3, 1] },
      votes: [1, 1, 1],
      placeSum: [2, 3, 1],
      scoreSum: [5, 5, 5],
      groupPlace: [2, 3, 1],
      readingOrder: [3, 1, 2],
      bompoeng: { Kari: 0 },
      maxBompoeng: 4,
      standings: null,
      winners: [],
      decidedBy: 'ingen vinner',
    })
    const renumbered = await score({
      items: [3, 2, 1],
      withdrawn: [],
      players: [player('Kari', [5, 5, 5], [1, 1, 0])],
    })
    expect(renumbered.ownPlaces).toStrictEqual({ Kari: [3, 2, 1] })
  })

  it('returns player names exactly as given', async () => {
    const game = {
      items: [1, 2, 3],
      withdrawn: [],
      players: NAMES.map((name, p) => player(name, [1 + (p % 3), 1 + ((p + 1) % 3), 1 + ((p + 2) % 3)])),
    }
    const result = await score(game)
    expect(result.inCompetition).toStrictEqual(NAMES)
    expect(Object.keys(result.bompoeng).sort()).toStrictEqual([...NAMES].sort())
    expect(result.standings?.map((s) => s.player).sort()).toStrictEqual([...NAMES].sort())
  })
})

describe('input of the wrong shape', () => {
  const base = (): Game => ({
    items: [1, 2, 3],
    withdrawn: [],
    players: [
      { name: 'Kari', scores: [3, 2, 1], tieKeys: [0, 0, 0] },
      { name: 'Ola', scores: [1, 2, 3], tieKeys: [0, 0, 0] },
    ],
  })
  /** The base game with one player's fields replaced. */
  const withPlayer = (game: Game, index: number, fields: Record<string, unknown>) => ({
    ...game,
    players: game.players.map((p, i) => (i === index ? { ...p, ...fields } : p)),
  })

  it('accepts the base game the cases below change', async () => {
    expect((await score(base())).inCompetition).toStrictEqual(['Kari', 'Ola'])
  })

  const cases: [kind: string, change: (game: Game) => unknown, error: RegExp][] = [
    ['a game that is an array', (g) => [g], /^game must be a JSON object$/],
    ['a game that is JSON null', () => null, /^game must be a JSON object$/],
    ['a game without withdrawn', (g) => ({ items: g.items, players: g.players }), /^game must have exactly the keys items, withdrawn and players$/],
    ['a game with an unknown key', (g) => ({ ...g, removed: [] }), /^game must have exactly the keys items, withdrawn and players$/],
    ['items that are not an array', (g) => ({ ...g, items: { 0: 1 } }), /^items must be an array$/],
    ['withdrawn that is not an array', (g) => ({ ...g, withdrawn: 2 }), /^withdrawn must be an array$/],
    ['players that are not an array', (g) => ({ ...g, players: {} }), /^players must be an array$/],
    ['a player that is not an object', (g) => ({ ...g, players: ['Kari'] }), /^players\[0\] must be a JSON object$/],
    ['a player without tieKeys', (g) => ({ ...g, players: [{ name: 'Kari', scores: [3, 2, 1] }] }), /^players\[0\] must have exactly the keys name, scores and tieKeys$/],
    ['a player with an unknown key', (g) => withPlayer(g, 1, { locked: true }), /^players\[1\] must have exactly the keys name, scores and tieKeys$/],
    ['a name that is not a string', (g) => withPlayer(g, 1, { name: 7 }), /^players\[1\]\.name must be a string$/],
    ['scores that are not an array', (g) => withPlayer(g, 0, { scores: '3,2,1' }), /^players\[0\]\.scores must be an array$/],
    ['tie keys that are not an array', (g) => withPlayer(g, 0, { tieKeys: null }), /^players\[0\]\.tieKeys must be an array$/],
    ['an item number given as text', (g) => ({ ...g, items: ['1', 2, 3] }), /^items\[0\] must be a whole number from 1 to 2147483647$/],
    ['an item number that is not whole', (g) => ({ ...g, items: [1, 2.5, 3] }), /^items\[1\] must be a whole number from 1 to 2147483647$/],
    ['an item number below 1', (g) => ({ ...g, items: [1, 2, 0] }), /^items\[2\] must be a whole number from 1 to 2147483647$/],
    ['an item number above 2147483647', (g) => ({ ...g, items: [1, 2, 2147483648] }), /^items\[2\] must be a whole number from 1 to 2147483647$/],
    ['fewer scores than items', (g) => withPlayer(g, 0, { scores: [3, 2] }), /^players\[0\]\.scores must have one entry per item$/],
    ['more tie keys than items', (g) => withPlayer(g, 1, { tieKeys: [0, 0, 0, 0] }), /^players\[1\]\.tieKeys must have one entry per item$/],
    ['a score of 0', (g) => withPlayer(g, 0, { scores: [3, 0, 1] }), /^players\[0\]\.scores\[1\] must be null or a whole number from 1 to 10$/],
    ['a score of 11', (g) => withPlayer(g, 0, { scores: [3, 11, 1] }), /^players\[0\]\.scores\[1\] must be null or a whole number from 1 to 10$/],
    ['a score that is not whole', (g) => withPlayer(g, 0, { scores: [3, 2.5, 1] }), /^players\[0\]\.scores\[1\] must be null or a whole number from 1 to 10$/],
    ['a score given as text', (g) => withPlayer(g, 1, { scores: [1, '2', 3] }), /^players\[1\]\.scores\[1\] must be null or a whole number from 1 to 10$/],
    ['a score given as true', (g) => withPlayer(g, 1, { scores: [1, true, 3] }), /^players\[1\]\.scores\[1\] must be null or a whole number from 1 to 10$/],
    ['a tie key given as text', (g) => withPlayer(g, 0, { tieKeys: ['0', 0, 0] }), /^players\[0\]\.tieKeys\[0\] must be a number, or null where the score is null$/],
    ['no tie key for a scored item', (g) => withPlayer(g, 1, { tieKeys: [0, null, 0] }), /^players\[1\]\.tieKeys\[1\] must be a number, or null where the score is null$/],
    ['two players with the same name', (g) => withPlayer(g, 1, { name: 'Kari' }), /^players must not repeat a name$/],
    ['two items with the same number', (g) => ({ ...g, items: [1, 2, 1] }), /^items must not repeat an item number$/],
    ['a withdrawn number that is not an item', (g) => ({ ...g, withdrawn: [4] }), /^withdrawn\[0\] must be the number of an item$/],
    ['a withdrawn entry that is not a number', (g) => ({ ...g, withdrawn: ['1'] }), /^withdrawn\[0\] must be the number of an item$/],
    ['an item withdrawn twice', (g) => ({ ...g, withdrawn: [2, 2] }), /^withdrawn must not repeat an item number$/],
  ]

  for (const [kind, change, error] of cases) {
    it(`refuses ${kind}`, async () => {
      await expect(score(change(base()))).rejects.toThrow(error)
    })
  }

  it('refuses SQL null', async () => {
    await expect(t.owner(`select app.score(null)`)).rejects.toThrow(/^game must be a JSON object$/)
  })

  it('accepts a null tie key for an item the player did not score', async () => {
    // Three items allow no skip, so Kari is outside; the point is that the game is accepted.
    const game = withPlayer(base(), 0, { scores: [3, null, 1], tieKeys: [0, null, 0] })
    expect((await score(game)).outside).toStrictEqual(['Kari'])
  })
})

describe('item numbers and input order', () => {
  // The rule uses order in these places only:
  // - itemsInPlay keeps the input order of the items, and votes, placeSum,
  //   scoreSum, groupPlace and every list in ownPlaces follow itemsInPlay;
  // - inCompetition, outside and winners list players in input order, and
  //   standings lists players who share a place in input order;
  // - readingOrder lists items that share a group place by item number;
  // - equal tie keys inside a tie fall back to the item number (see above).
  // The games here have unique tie keys, so nothing else may change.

  /** The result with every item named by `id` and the orders listed above taken out. */
  function canonical(result: Result, id: (no: number) => number) {
    const ids = result.itemsInPlay.map(id)
    const byItem = <T>(values: readonly T[] | null) =>
      values === null ? null : ids.map((no, i) => [no, values[i]]).sort((a, b) => Number(a[0]) - Number(b[0]))
    const byName = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
    return {
      n: result.n,
      votes: byItem(result.votes),
      placeSum: byItem(result.placeSum),
      scoreSum: byItem(result.scoreSum),
      groupPlace: byItem(result.groupPlace),
      readingOrder: result.readingOrder === null ? null : result.readingOrder.map(id).sort((a, b) => a - b),
      inCompetition: [...result.inCompetition].sort(byName),
      outside: [...result.outside].sort(byName),
      ownPlaces: Object.fromEntries(Object.entries(result.ownPlaces).map(([name, places]) => [name, byItem(places)])),
      bompoeng: result.bompoeng,
      maxBompoeng: result.maxBompoeng,
      standings: result.standings === null ? null : [...result.standings].sort((a, b) => byName(a.player, b.player)),
      winners: [...result.winners].sort(byName),
      decidedBy: result.decidedBy,
    }
  }

  /** Checks the orders the rule does fix, and the sums it says hold in every game. */
  function checkOrders(result: Result, game: Game): void {
    const position = new Map(game.players.map((p, i) => [p.name, i]))
    const inputIndex = (name: string) => position.get(name) ?? -1
    const inInputOrder = (names: string[]) => [...names].sort((a, b) => inputIndex(a) - inputIndex(b))
    expect(result.inCompetition).toStrictEqual(inInputOrder(result.inCompetition))
    expect(result.outside).toStrictEqual(inInputOrder(result.outside))
    expect(result.winners).toStrictEqual(inInputOrder(result.winners))
    const column = new Map(game.items.map((no, c) => [no, c]))
    expect(result.itemsInPlay).toStrictEqual(
      [...result.itemsInPlay].sort((a, b) => (column.get(a) ?? -1) - (column.get(b) ?? -1)),
    )
    const total = (result.n * (result.n + 1)) / 2
    for (const places of Object.values(result.ownPlaces)) expect(sum(places)).toBe(total)
    for (const bompoeng of Object.values(result.bompoeng)) {
      expect(Number.isInteger(bompoeng)).toBe(true)
      expect(bompoeng).toBeLessThanOrEqual(result.maxBompoeng)
    }
    const groupPlace = result.groupPlace
    if (groupPlace !== null) {
      expect(sum(groupPlace)).toBe(total)
      const place = new Map(result.itemsInPlay.map((no, i) => [no, groupPlace[i] ?? 0]))
      expect(result.readingOrder).toStrictEqual(
        [...result.itemsInPlay].sort((a, b) => (place.get(a) ?? 0) - (place.get(b) ?? 0) || a - b),
      )
    }
    if (result.standings !== null) {
      expect(result.standings).toStrictEqual(
        [...result.standings].sort((a, b) => a.place - b.place || inputIndex(a.player) - inputIndex(b.player)),
      )
    }
  }

  /**
   * Gives every item a new number, shuffles the items and shuffles the
   * players. `original` maps the new item numbers back to the old ones.
   */
  function disguise(game: Game, random: () => number): { game: Game; original: (no: number) => number } {
    const fresh = shuffled(range(1, 3 * game.items.length + 5), random).slice(0, game.items.length)
    const back = new Map(fresh.map((no, c) => [no, game.items[c] ?? 0]))
    const renumber = new Map(game.items.map((no, c) => [no, fresh[c] ?? 0]))
    const order = shuffled(range(0, game.items.length - 1), random)
    return {
      game: {
        items: order.map((c) => fresh[c] ?? 0),
        withdrawn: shuffled(game.withdrawn, random).map((no) => renumber.get(no) ?? 0),
        players: shuffled(game.players, random).map((p) => ({
          name: p.name,
          scores: order.map((c) => p.scores[c] ?? null),
          tieKeys: order.map((c) => p.tieKeys[c] ?? null),
        })),
      },
      original: (no) => back.get(no) ?? 0,
    }
  }

  async function checkUnchanged(game: Game, random: () => number, label: string): Promise<void> {
    const disguised = disguise(game, random)
    const plain = await score(game)
    const other = await score(disguised.game)
    checkOrders(plain, game)
    checkOrders(other, disguised.game)
    expect(canonical(other, disguised.original), label).toStrictEqual(canonical(plain, (no) => no))
  }

  it('change nothing else in the worked games', async () => {
    const random = generator(8)
    for (const game of WORKED) {
      for (let round = 0; round < 5; round++) await checkUnchanged(game.input, random, game.name)
    }
  })

  it('change nothing else in random games', async () => {
    const random = generator(20261215)
    for (let g = 0; g < 150; g++) {
      const items = 1 + Math.floor(random() * 12)
      const players = Math.floor(random() * 10)
      const top = random() < 0.5 ? 6 : 10
      await checkUnchanged(randomGame(random, items, players, top), random, `random game ${g}`)
    }
  })
})

describe('the steps of the rule, recomputed from the scores', () => {
  /**
   * Recomputes every step from the scores and tie keys, as the rule text
   * states it, and checks the result against it: own places (2), who competes
   * (3), votes, sums and group places with the duels (4), bompoeng (5), every
   * place in the standings with karakterer compared exactly (6), and the
   * winners and what decided it (7).
   */
  function checkSteps(result: Result, game: Game): void {
    const n = result.n
    const gp = result.groupPlace
    if (gp === null) {
      expect(result.inCompetition).toStrictEqual([])
      return
    }
    const items = range(0, n - 1)
    const columns = result.itemsInPlay.map((no) => game.items.indexOf(no))
    const inPlay = (values: readonly (number | null)[]) => columns.map((c) => values[c] ?? null)
    const scoresOf = new Map(game.players.map((p) => [p.name, inPlay(p.scores)]))
    const scoreOf = (name: string, i: number) => (scoresOf.get(name) ?? [])[i] ?? null
    const own = (name: string, i: number) => at(result.ownPlaces[name] ?? [], i)

    // Step 3: in the competition exactly when at most floor(n / 5) items are
    // skipped. Step 2: scored items by higher score, then lower tie key; the
    // skipped items share the places after the first floor(m / 2).
    for (const p of game.players) {
      const scores = inPlay(p.scores)
      const keys = inPlay(p.tieKeys)
      const skipped = scores.filter((x) => x === null).length
      expect(result.inCompetition.includes(p.name), p.name).toBe(skipped <= Math.floor(n / 5))
      if (!result.inCompetition.includes(p.name)) continue
      const order = items
        .filter((i) => scores[i] !== null)
        .sort((a, b) => (scores[b] ?? 0) - (scores[a] ?? 0) || (keys[a] ?? 0) - (keys[b] ?? 0))
      const t = Math.floor(order.length / 2)
      order.forEach((i, j) => expect(own(p.name, i)).toBe(j < t ? j + 1 : j + 1 + skipped))
      for (const i of items) {
        if (scores[i] === null) expect(own(p.name, i)).toBe(t + (skipped + 1) / 2)
      }
    }

    // Step 4: votes c, place sums R and score sums S over the players in the
    // competition only.
    const voters = items.map((i) => result.inCompetition.filter((name) => scoreOf(name, i) !== null))
    const c = voters.map((names) => names.length)
    const r = voters.map((names, i) => sum(names.map((name) => own(name, i))))
    const s = voters.map((names, i) => sum(names.map((name) => scoreOf(name, i) ?? 0)))
    expect(result.votes).toStrictEqual(c)
    expect(result.placeSum).toStrictEqual(r.map((v, i) => (at(c, i) > 0 ? v : null)))
    expect(result.scoreSum).toStrictEqual(s.map((v, i) => (at(c, i) > 0 ? v : null)))
    // 4.1 and 4.2: negative when a is ahead of b, 0 when they are level.
    const byMeans = (a: number, b: number): number => {
      const [ca, cb] = [at(c, a), at(c, b)]
      if (ca === 0 || cb === 0) return Number(ca === 0) - Number(cb === 0)
      return Math.sign(at(r, a) * cb - at(r, b) * ca) || Math.sign(at(s, b) * ca - at(s, a) * cb)
    }
    // 4.3: duel points inside each group still level.
    const duel = (a: number, b: number) =>
      Math.sign(
        sum(
          result.inCompetition.map((name) =>
            scoreOf(name, a) === null || scoreOf(name, b) === null ? 0 : own(name, a) < own(name, b) ? 1 : -1,
          ),
        ),
      )
    const points = items.map((a) => sum(items.filter((b) => b !== a && byMeans(a, b) === 0).map((b) => duel(a, b))))
    const itemAhead = (a: number, b: number) =>
      byMeans(a, b) < 0 || (byMeans(a, b) === 0 && at(points, a) > at(points, b))
    // 4.4: p items ahead and g items level, itself included, give p + (g + 1) / 2.
    for (const a of items) {
      const p = items.filter((b) => itemAhead(b, a)).length
      const g = items.filter((b) => !itemAhead(b, a) && !itemAhead(a, b)).length
      expect(at(gp, a), `group place of item ${at(result.itemsInPlay, a)}`).toBe(p + (g + 1) / 2)
    }

    // Step 5.
    const miss = (name: string, i: number) => Math.abs(own(name, i) - at(gp, i))
    for (const name of result.inCompetition) {
      expect(result.bompoeng[name]).toBe(sum(items.map((i) => miss(name, i))))
    }

    if (result.inCompetition.length < 3) {
      expect(result.standings).toBeNull()
      expect(result.winners).toStrictEqual([])
      expect(result.decidedBy).toBe('ingen vinner')
      return
    }

    // 6.2: the misses stop by stop; a stop is a distinct group place.
    const stops = [...new Set(gp)].sort((x, y) => x - y)
    const toppen = (name: string) =>
      stops.map((stop) => sum(items.filter((i) => at(gp, i) === stop).map((i) => miss(name, i))))
    // 6.3: [sign(N) * N^2, V], with Y = (S - x) * D / (c - 1) and D the lcm of the (c - 1).
    const karakterer = (name: string): [bigint, bigint] => {
      const chosen = items.filter((i) => scoreOf(name, i) !== null && at(c, i) >= 2)
      const d = chosen.reduce((acc, i) => lcm(acc, BigInt(at(c, i) - 1)), 1n)
      const q = BigInt(chosen.length)
      let [sx, sy, sxx, syy, sxy] = [0n, 0n, 0n, 0n, 0n]
      for (const i of chosen) {
        const x = BigInt(scoreOf(name, i) ?? 0)
        const y = ((BigInt(at(s, i)) - x) * d) / BigInt(at(c, i) - 1)
        sx += x
        sy += y
        sxx += x * x
        syy += y * y
        sxy += x * y
      }
      const v = (q * sxx - sx * sx) * (q * syy - sy * sy)
      const num = q * sxy - sx * sy
      return v === 0n ? [0n, 1n] : [num < 0n ? -num * num : num * num, v]
    }
    /** The first test that separates players a and b, and whether a is ahead by it; null if none does. */
    const separate = (a: string, b: string): ['bom' | 'toppen' | 'karakterer', boolean] | null => {
      const [ba, bb] = [result.bompoeng[a] ?? 0, result.bompoeng[b] ?? 0]
      if (ba !== bb) return ['bom', ba < bb]
      const [ta, tb] = [toppen(a), toppen(b)]
      const stop = ta.findIndex((m, k) => m !== tb[k])
      if (stop >= 0) return ['toppen', at(ta, stop) < at(tb, stop)]
      const [[na, va], [nb, vb]] = [karakterer(a), karakterer(b)]
      return na * vb === nb * va ? null : ['karakterer', na * vb > nb * va]
    }

    // Step 6: a player's place is 1 + the number of players ahead of them.
    const standings = result.standings ?? []
    expect(standings.map((x) => x.player).sort()).toStrictEqual([...result.inCompetition].sort())
    for (const a of standings) {
      expect(a.bompoeng).toBe(result.bompoeng[a.player])
      const ahead = result.inCompetition.filter((b) => separate(b, a.player)?.[1] === true).length
      expect(a.place, a.player).toBe(1 + ahead)
    }

    // Step 7: everyone on place 1 wins; a single winner names the first test
    // that puts them ahead of a player on the next place.
    const winners = standings.filter((x) => x.place === 1).map((x) => x.player)
    expect(result.winners).toStrictEqual(winners)
    const next = standings.find((x) => x.place > 1)
    const decided = winners.length > 1 || next === undefined ? 'delt' : separate(at(winners, 0), next.player)?.[0]
    expect(result.decidedBy).toBe(decided)
  }

  it('hold in the worked games', async () => {
    for (const game of WORKED) checkSteps(await score(game.input), game.input)
  })

  it('hold in random games', async () => {
    const random = generator(1512)
    for (let g = 0; g < 200; g++) {
      const items = 1 + Math.floor(random() * 15)
      const players = Math.floor(random() * 12)
      const top = random() < 0.5 ? 6 : 10
      const game = randomGame(random, items, players, top)
      checkSteps(await score(game), game)
    }
  })
})

describe('speed', () => {
  it('scores a game of 30 items and 25 players in under one second', async () => {
    const random = generator(3025)
    const items = range(1, 30)
    // Dice scores and nobody skipping make many ties for every tie-break to work on.
    const players = range(1, 25).map((p) => ({
      name: `Player ${p}`,
      scores: items.map(() => 1 + Math.floor(random() * 6)),
      tieKeys: shuffled(range(0, 29), random),
    }))
    const started = performance.now()
    const result = await score({ items, withdrawn: [], players })
    const elapsed = performance.now() - started
    expect(result.inCompetition).toHaveLength(25)
    expect(result.standings).toHaveLength(25)
    expect(elapsed).toBeLessThan(1000)
  })

  it('scores a game of 5 items and 1000 players in under eight seconds', async () => {
    // With five dice-scored items many players are level on bompoeng, so
    // toppen compares many pairs. The work grows with the square of the
    // number of players; eight seconds is the default statement timeout of a
    // signed-in request to the Data API.
    const random = generator(51000)
    const items = range(1, 5)
    const players = range(1, 1000).map((p) => ({
      name: `Player ${p}`,
      scores: items.map(() => 1 + Math.floor(random() * 6)),
      tieKeys: shuffled(range(0, 4), random),
    }))
    const started = performance.now()
    const result = await score({ items, withdrawn: [], players })
    const elapsed = performance.now() - started
    expect(result.standings).toHaveLength(1000)
    expect(elapsed).toBeLessThan(8000)
  })
})

describe('who may call app.score', () => {
  it('is closed to every client role and to PUBLIC', async () => {
    const roles = await t.owner(`
      select r.rolname, has_function_privilege(r.rolname, 'app.score(jsonb)', 'EXECUTE') as allowed
      from (values ('anon'), ('authenticated'), ('service_role')) as r (rolname)
      order by 1
    `)
    expect(roles).toEqual([
      { rolname: 'anon', allowed: false },
      { rolname: 'authenticated', allowed: false },
      { rolname: 'service_role', allowed: false },
    ])
    const grants = await t.owner(`
      select a.grantee, a.privilege_type
      from pg_proc as p
      cross join aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) as a
      where p.oid = 'app.score(jsonb)'::regprocedure and a.grantee <> p.proowner
    `)
    expect(grants).toEqual([])
  })

  it('refuses a signed-in or anonymous client that calls it', async () => {
    const game = JSON.stringify(WORKED[0]?.input)
    await expect(
      t.as('authenticated', PLAYER, (run) => run(`select app.score($1::text::jsonb)`, [game])),
    ).rejects.toThrow(/permission denied/)
    await expect(
      t.as('anon', null, (run) => run(`select app.score($1::text::jsonb)`, [game])),
    ).rejects.toThrow(/permission denied/)
  })

  it('is immutable, runs with the rights of its caller and pins an empty search_path', async () => {
    const rows = await t.owner(`
      select p.provolatile as volatility, p.prosecdef as security_definer, p.proconfig as config
      from pg_proc as p
      where p.oid = 'app.score(jsonb)'::regprocedure
    `)
    expect(rows).toEqual([{ volatility: 'i', security_definer: false, config: ['search_path=""'] }])
  })
})
