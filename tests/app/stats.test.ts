import { describe, expect, it } from 'vitest'
import {
  confusions,
  groupAgreement,
  hotTakes,
  likenessBetween,
  mostAgreed,
  mostConfused,
  mostControversial,
  recognitionList,
  recognized,
  servingOrder,
  servingSeries,
  tastePairs,
} from '../../src/core/stats.ts'
import type { StatsInput } from '../../src/core/stats.ts'
import vectors from '../db/listomania-vectors.json' with { type: 'json' }

const beers = new Map([
  [1, 'Ringnes'],
  [2, 'Hansa'],
  [3, 'Aass'],
  [4, 'Mack'],
])
const g = (number: number, name: string) => ({ number, name, correct: beers.get(number) === name })

function input(over: Partial<StatsInput> = {}): StatsInput {
  return {
    beers,
    orders: new Map([
      [1, [1, 2, 3, 4]],
      [2, [2, 1, 3, 4]],
      [3, [4, 2, 3, 1]],
    ]),
    guesses: new Map([
      [1, [g(1, 'Ringnes'), g(2, 'Ringnes'), g(3, 'Aass')]],
      [2, [g(1, 'Ringnes'), g(2, 'Ringnes'), g(3, 'Mack')]],
      [3, [g(1, 'Hansa'), g(2, 'Mack'), g(3, 'Aass')]],
    ]),
    groupPlace: new Map([
      [1, 2],
      [2, 1],
      [3, 3],
      [4, 4],
    ]),
    ...over,
  }
}

describe('fun facts', () => {
  it('compute likeness between two lists exactly like the owner\'s listomania for twelve drinks', () => {
    const at = new Map(vectors.canon.map((name, i) => [name, i + 1]))
    const canon = vectors.canon.map((_, i) => i + 1)
    for (const list of vectors.lists) {
      const order = list.order.map((name) => at.get(name)!)
      expect(Math.round(likenessBetween(canon, order) * 100) / 100, list.id).toBe(list.expected)
      expect(likenessBetween(order, canon)).toBeCloseTo(likenessBetween(canon, order), 10)
    }
  })

  it('find the most recognised beer and the ones nobody recognised', () => {
    expect(recognized(input())).toEqual({ best: [{ name: 'Ringnes', correct: 2, guessed: 3 }, { name: 'Aass', correct: 2, guessed: 3 }], nobody: ['Hansa'] })
    expect(recognized(input({ guesses: new Map() }))).toBeNull()
  })

  it('find a wrong guess made at least twice', () => {
    expect(mostConfused(input())).toEqual({ beer: 'Hansa', guessedAs: 'Ringnes', times: 2 })
    expect(mostConfused(input({ guesses: new Map([[1, [g(2, 'Mack')]]]) }))).toBeNull()
  })

  it('find the most controversial and the most agreed beer, with who placed it where', () => {
    expect(mostControversial(input())).toMatchObject({ beer: 'Mack', high: { seat: 3, place: 1 }, low: { seat: 1, place: 4 } })
    expect(mostAgreed(input())).toMatchObject({ beer: 'Aass', high: { seat: 1, place: 3 }, low: { seat: 1, place: 3 } })
    const two = input({ orders: new Map([[1, [1, 2, 3, 4]], [2, [1, 2, 3, 4]]]) })
    expect(mostControversial(two)).toBeNull()
    expect(mostAgreed(two)).toBeNull()
  })

  it('list every place for the spread beers, and the lists behind the graphs', () => {
    expect(mostControversial(input())!.places).toEqual([{ seat: 3, place: 1 }, { seat: 1, place: 4 }, { seat: 2, place: 4 }])
    expect(mostAgreed(input())!.number).toBe(3)
    expect(recognitionList(input())).toEqual([
      { number: 1, name: 'Ringnes', correct: 2, guessed: 3 },
      { number: 3, name: 'Aass', correct: 2, guessed: 3 },
      { number: 2, name: 'Hansa', correct: 0, guessed: 3 },
    ])
    expect(confusions(input())).toEqual([{ beer: 'Hansa', guessedAs: 'Ringnes', times: 2 }])
    const s = servingSeries(input({ groupPlace: new Map([[1, 1], [2, 2], [3, 3], [4, 4], [5, 5], [6, 6]]) }))!
    expect(s.series.map((p) => p.number)).toEqual([1, 2, 3, 4, 5, 6])
    expect([s.first, s.last]).toEqual([1.5, 5.5])
  })

  it('give each player their biggest difference from the group, when it is big enough', () => {
    expect(hotTakes(input())).toEqual([{ seat: 3, beer: 'Mack', mine: 1, group: 4 }])
  })

  it('treat a shared group place as right anywhere in the places it covers', () => {
    const shared = input({
      orders: new Map([[1, [2, 1, 3, 4]], [2, [1, 2, 4, 3]], [3, [2, 1, 4, 3]]]),
      groupPlace: new Map([[1, 1.5], [2, 1.5], [3, 3.5], [4, 3.5]]),
    })
    expect(hotTakes(shared)).toEqual([])
  })

  it('find the closest and furthest pair of players, and how alike the group was', () => {
    const pairs = tastePairs(input())!
    expect([pairs.closest.a, pairs.closest.b]).toEqual([1, 2])
    expect([pairs.furthest.a, pairs.furthest.b]).toEqual([2, 3])
    const agreement = groupAgreement(input())!
    expect(agreement).toBeGreaterThan(pairs.furthest.likeness)
    expect(agreement).toBeLessThan(pairs.closest.likeness)
    expect(tastePairs(input({ orders: new Map([[1, [1, 2, 3, 4]], [2, [2, 1, 3, 4]]]) }))).toBeNull()
  })

  it('tell whether the serving order mattered', () => {
    const places = (p: number[]) => new Map(p.map((x, i) => [i + 1, x]))
    expect(servingOrder(input({ groupPlace: places([1, 2, 3, 4, 5, 6]) }))).toBe('early')
    expect(servingOrder(input({ groupPlace: places([6, 5, 4, 3, 2, 1]) }))).toBe('late')
    expect(servingOrder(input({ groupPlace: places([3, 6, 1, 5, 2, 4]) }))).toBe('none')
    expect(servingOrder(input({ groupPlace: places([1, 2, 3]) }))).toBeNull()
  })
})
