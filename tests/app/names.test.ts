// The forms check names before sending them. That check must agree exactly
// with the database, which has the last word: same cleaning, same refusals,
// same duplicate key.

import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cleanText, nameKey } from '../../src/core/names.ts'
import { startDb } from '../db/harness.ts'
import type { TestDb } from '../db/harness.ts'

const VECTORS: Array<[string, number]> = [
  ['Kari', 20],
  ['  Ola   Nordmann  ', 20],
  ['Ｋａｒｉ', 20],
  ['Øyvind 🍺', 20],
  ['ØYVIND', 20],
  ['Æsa Åse', 20],
  ['Zoë & Chloé', 20],
  ['Ŀuis Œuvre', 20],
  ['Kari B', 20],
  ['Line\tJensen', 20],
  ['👍🏽', 20],
  ['🍺🍺', 20],
  ['Bo 🏳️‍🌈', 20],
  ['Ola 👨‍👩‍👧', 20],
  ['Juleølsmaking 2026', 60],
  ['«Smak» – runde 1!', 60],
  ['<script>', 20],
  ['Kari<b>', 20],
  ['Ola‮namron', 20],
  ['Ola​', 20],
  ['Олег', 20],
  ['李', 20],
  ['é', 20],
  ['‍Ola', 20],
  ['', 20],
  ['   ', 20],
  ['...', 20],
  ['A'.repeat(20), 20],
  ['A'.repeat(21), 20],
  ['ß', 20],
  ['ﬁne', 20],
  ['①', 20],
  ['Ⅻ', 20],
  ['Café', 20],
  ['Ÿves', 20],
  ['x'.repeat(401), 500],
]

let db: TestDb

beforeAll(async () => {
  db = await startDb()
})

afterAll(async () => {
  await db.close()
})

describe('name rules in the app and in the database', () => {
  it('clean and key every vector identically', async () => {
    for (const [input, max] of VECTORS) {
      const [row] = await db.owner<{ clean: string | null; key: string | null }>(
        'select app.clean_text($1, $2) as clean, app.name_key(app.clean_text($1, $2)) as key',
        [input, max],
      )
      const clean = cleanText(input, max)
      expect(clean, JSON.stringify(input)).toBe(row?.clean)
      expect(clean === null ? null : nameKey(clean), JSON.stringify(input)).toBe(row?.key)
    }
  })

  it('refuses NUL, which never reaches the database', () => {
    expect(cleanText('Ola\u0000', 20)).toBeNull()
  })
})
