import { describe, expect, it } from 'vitest'
import { describeLikeness } from '../../src/core/likeness.ts'
import vectors from '../db/listomania-vectors.json' with { type: 'json' }

const at = new Map(vectors.canon.map((name, i) => [name, i + 1]))
const single = (n: number) => new Map(Array.from({ length: n }, (_, i) => [i + 1, i + 1]))

describe('likeness labels', () => {
  it('match the owner\'s listomania labels for twelve drinks', () => {
    // The listomania Go labels for test.json, worked out by a line-for-line port (Go was not installed).
    const expected: Record<string, unknown> = {
      Canon: { kind: 'exact', moves: [], more: 0 },
      'Reverse 1 and 12': {
        kind: 'hotTake',
        moves: [
          { item: 12, group: 12, mine: 1 },
          { item: 1, group: 1, mine: 12 },
        ],
        more: 0,
      },
      'Reverse 11 and 12': { kind: 'withinTiers', moves: [], more: 0 },
      '0 correct winner': { kind: 'withinTiers', moves: [], more: 0 },
      'Some right, mistakes off by one sector': {
        kind: 'bigMoves',
        moves: [
          { item: 8, group: 8, mine: 2 },
          { item: 9, group: 9, mine: 3 },
        ],
        more: 6,
      },
      'Gravity Reversed at Closing Time': {
        kind: 'reversed',
        moves: [
          { item: 12, group: 12, mine: 1 },
          { item: 1, group: 1, mine: 12 },
        ],
        more: 4,
      },
    }
    for (const list of vectors.lists) {
      const order = list.order.map((name) => at.get(name)!)
      expect(describeLikeness(order, single(12)), list.id).toEqual(expected[list.id])
    }
  })

  it('treats shared group places as a hit anywhere in the shared places', () => {
    const shared = new Map([
      [1, 1.5],
      [2, 1.5],
      [3, 3.5],
      [4, 3.5],
    ])
    expect(describeLikeness([2, 1, 4, 3], shared).kind).toBe('exact')
    expect(describeLikeness([3, 4, 1, 2], shared).kind).toBe('reversed')
  })

  it('works for small lists', () => {
    expect(describeLikeness([1, 3, 2], single(3)).kind).toBe('crossTiers')
    expect(describeLikeness([3, 2, 1], single(3)).kind).toBe('reversed')
  })
})
