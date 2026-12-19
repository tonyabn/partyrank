import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { parseState } from '../../src/core/reply.ts'
import { startDb, type TestDb } from './harness.ts'
import vectors from './listomania-vectors.json' with { type: 'json' }

// Blind mode end to end, called the way phones call it: beers, roles,
// wrapping, shuffling, rating and the reveal. Above all: before the reveal
// nobody can learn which number is which beer, and each half of the mapping
// is shown only to its own role, only while that step is open.

let t: TestDb

beforeAll(async () => {
  t = await startDb()
})

afterAll(async () => {
  await t?.close()
})

beforeEach(async () => {
  await t.owner(`delete from app.quota`)
})

type Reply = { ok: true; result: Record<string, any> } | { ok: false; code: string }

async function cmd(uid: string, name: string, args: Record<string, unknown> = {}): Promise<Reply> {
  const rows = await t.as('authenticated', uid, (run) =>
    run<{ reply: Reply }>(`select api.cmd($1, $2::jsonb) as reply`, [name, JSON.stringify(args)]),
  )
  return rows[0]!.reply
}

function ok(reply: Reply): Record<string, any> {
  if (!reply.ok) throw new Error(`expected ok, got ${reply.code}`)
  // Every state the database sends must be one the app can read.
  if ('state' in reply.result && parseState(reply.result.state) === null) {
    throw new Error(`the app cannot read this state: ${JSON.stringify(reply.result.state)}`)
  }
  return reply.result
}

function refused(reply: Reply, code: string) {
  expect(reply).toStrictEqual({ ok: false, code })
}

const BEERS = ['Aass Juleøl', 'Ringnes Juleøl', 'Mack Juleøl', 'Hansa Juleøl']

/** A game with host Kari (seat 1), Ola (2), Per (3) and Nina (4). */
async function party() {
  const host = randomUUID()
  const created = ok(await cmd(host, 'create_game', { title: 'Smakekveld', nickname: 'Kari' }))
  const id = created.game_id as string
  const code = created.state.game.code as string
  const uids: Record<string, string> = { Kari: host }
  for (const name of ['Ola', 'Per', 'Nina']) {
    uids[name] = randomUUID()
    ok(await cmd(uids[name]!, 'join_game', { code, nickname: name }))
  }
  const state = async (who: string) => ok(await cmd(uids[who]!, 'get_state', { game: id })).state
  const run = (who: string, name: string, args: Record<string, unknown> = {}) => cmd(uids[who]!, name, { game: id, ...args })
  return { id, code, uids, state, run }
}

/** Runs a party through wrapping (Ola) and shuffling (Per); returns letter -> beer and number -> letter. */
async function throughShuffle(p: Awaited<ReturnType<typeof party>>) {
  ok(await p.run('Kari', 'set_beers', { names: BEERS }))
  ok(await p.run('Kari', 'set_roles', { wrapper: 2, shuffler: 3 }))
  ok(await p.run('Kari', 'start_game'))
  const letterOf: Record<string, string> = {}
  for (;;) {
    const s = await p.state('Ola')
    if (s.wrap.current === null) break
    letterOf[s.wrap.current.letter] = s.wrap.current.name
    ok(await p.run('Ola', 'wrap', { step: 'done' }))
  }
  ok(await p.run('Ola', 'wrap_lock'))
  ok(await p.run('Per', 'shuffle', { step: 'start' }))
  const numberOf: Record<number, string> = {}
  for (;;) {
    const s = await p.state('Per')
    if (s.shuffle.current === null) break
    numberOf[s.shuffle.current.number] = s.shuffle.current.letter
    ok(await p.run('Per', 'shuffle', { step: 'done' }))
  }
  ok(await p.run('Per', 'shuffle_lock'))
  return { letterOf, numberOf }
}

describe('setting up', () => {
  it('only the host enters beers and roles, and only in the lobby', async () => {
    const p = await party()
    refused(await p.run('Ola', 'set_beers', { names: BEERS }), 'forbidden')
    refused(await p.run('Ola', 'set_roles', { wrapper: 2, shuffler: 3 }), 'forbidden')
    ok(await p.run('Kari', 'set_beers', { names: BEERS }))
    expect((await p.state('Kari')).beers).toEqual([...BEERS].sort((a, b) => (a.toLowerCase() < b.toLowerCase() ? -1 : 1)))
    expect(await p.state('Ola')).not.toHaveProperty('beers')
    expect((await p.state('Ola')).game.beers).toBe(4)
  })

  it('refuses the same player in both roles, unknown seats and bad names', async () => {
    const p = await party()
    refused(await p.run('Kari', 'set_roles', { wrapper: 2, shuffler: 2 }), 'invalid_input')
    refused(await p.run('Kari', 'set_roles', { wrapper: 2, shuffler: 9 }), 'invalid_input')
    refused(await p.run('Kari', 'set_beers', { names: ['<b>'] }), 'invalid_input')
    refused(await p.run('Kari', 'set_beers', { names: Array.from({ length: 16 }, (_, i) => `Øl ${i}`) }), 'invalid_input')
    ok(await p.run('Kari', 'set_roles', { wrapper: 1, shuffler: 2 }))
    const players = (await p.state('Ola')).players
    expect(players.map((x: any) => x.role)).toEqual(['wrapper', 'shuffler', null, null])
  })

  it('cannot start without both roles and three to fifteen beers', async () => {
    const p = await party()
    ok(await p.run('Kari', 'set_beers', { names: BEERS.slice(0, 2) }))
    ok(await p.run('Kari', 'set_roles', { wrapper: 2, shuffler: 3 }))
    refused(await p.run('Kari', 'start_game'), 'invalid_input')
    ok(await p.run('Kari', 'set_beers', { names: BEERS }))
    ok(await p.run('Kari', 'set_roles', { wrapper: 2 }))
    refused(await p.run('Kari', 'start_game'), 'invalid_input')
  })

  it('removing a player who holds a role clears the role', async () => {
    const p = await party()
    ok(await p.run('Kari', 'set_roles', { wrapper: 2, shuffler: 3 }))
    ok(await p.run('Kari', 'remove_player', { seat: 3 }))
    expect((await p.state('Ola')).players.map((x: any) => x.role)).toEqual([null, 'wrapper', null])
  })
})

describe('wrapping', () => {
  it('hands out letters A, B, C … one bottle at a time, only to the innpakker', async () => {
    const p = await party()
    ok(await p.run('Kari', 'set_beers', { names: BEERS }))
    ok(await p.run('Kari', 'set_roles', { wrapper: 2, shuffler: 3 }))
    ok(await p.run('Kari', 'start_game'))
    const first = (await p.state('Ola')).wrap
    expect(first.current.letter).toBe('A')
    expect(BEERS).toContain(first.current.name)
    expect(first.left).toBe(3)
    for (const who of ['Kari', 'Per', 'Nina']) {
      const s = await p.state(who)
      expect(s).not.toHaveProperty('wrap')
      expect(s.progress).toEqual({ done: 0, total: 4 })
    }
    refused(await p.run('Per', 'wrap', { step: 'done' }), 'forbidden')
    ok(await p.run('Ola', 'wrap', { step: 'done' }))
    expect((await p.state('Ola')).wrap.current.letter).toBe('B')
    expect((await p.state('Nina')).progress).toEqual({ done: 1, total: 4 })
  })

  it('a missing bottle is dropped and its letter goes to the next one; an extra one can be added', async () => {
    const p = await party()
    ok(await p.run('Kari', 'set_beers', { names: BEERS }))
    ok(await p.run('Kari', 'set_roles', { wrapper: 2, shuffler: 3 }))
    ok(await p.run('Kari', 'start_game'))
    const gone = (await p.state('Ola')).wrap.current.name
    ok(await p.run('Ola', 'wrap', { step: 'missing' }))
    const next = (await p.state('Ola')).wrap.current
    expect(next.letter).toBe('A')
    expect(next.name).not.toBe(gone)
    ok(await p.run('Ola', 'wrap', { step: 'add', name: 'Nøgne Ø Underlig Jul' }))
    expect((await p.state('Ola')).wrap.left).toBe(3)
  })

  it('locks only when every bottle is wrapped, and then the innpakker sees nothing more', async () => {
    const p = await party()
    ok(await p.run('Kari', 'set_beers', { names: BEERS }))
    ok(await p.run('Kari', 'set_roles', { wrapper: 2, shuffler: 3 }))
    ok(await p.run('Kari', 'start_game'))
    refused(await p.run('Ola', 'wrap_lock'), 'invalid_input')
    for (let i = 0; i < 4; i++) ok(await p.run('Ola', 'wrap', { step: 'done' }))
    expect((await p.state('Ola')).wrap.wrapped.map((w: any) => w.letter)).toEqual(['A', 'B', 'C', 'D'])
    ok(await p.run('Ola', 'wrap_lock'))
    const after = await p.state('Ola')
    expect(after.game.phase).toBe('shuffling')
    expect(after).not.toHaveProperty('wrap')
    expect(JSON.stringify(after)).not.toMatch(/Juleøl/)
  })
})

describe('shuffling', () => {
  it('shows the stokker letters and numbers only, never names, and nobody else anything', async () => {
    const p = await party()
    ok(await p.run('Kari', 'set_beers', { names: BEERS }))
    ok(await p.run('Kari', 'set_roles', { wrapper: 2, shuffler: 3 }))
    ok(await p.run('Kari', 'start_game'))
    for (let i = 0; i < 4; i++) ok(await p.run('Ola', 'wrap', { step: 'done' }))
    ok(await p.run('Ola', 'wrap_lock'))
    const check = (await p.state('Per')).shuffle
    expect(check).toEqual({ started: false, letters: ['A', 'B', 'C', 'D'], current: null, pairs: [] })
    ok(await p.run('Per', 'shuffle', { step: 'start' }))
    const s = await p.state('Per')
    expect(s.shuffle.current.number).toBe(1)
    expect(JSON.stringify(s)).not.toMatch(/Juleøl/)
    for (const who of ['Kari', 'Ola', 'Nina']) expect(await p.state(who)).not.toHaveProperty('shuffle')
    refused(await p.run('Ola', 'shuffle', { step: 'done' }), 'forbidden')
    refused(await p.run('Per', 'shuffle_lock'), 'invalid_input')
  })

  it('gives every bottle exactly one number, 1 to n, and then tasting starts', async () => {
    const p = await party()
    const { numberOf, letterOf } = await throughShuffle(p)
    expect(Object.keys(numberOf).map(Number).sort()).toEqual([1, 2, 3, 4])
    expect(new Set(Object.values(numberOf))).toEqual(new Set(Object.keys(letterOf)))
    const s = await p.state('Nina')
    expect(s.game).toMatchObject({ phase: 'tasting', code: null, beers: 4 })
    expect(await p.state('Per')).not.toHaveProperty('shuffle')
  })
})

describe('handing a role over', () => {
  async function started() {
    const p = await party()
    ok(await p.run('Kari', 'set_beers', { names: BEERS }))
    ok(await p.run('Kari', 'set_roles', { wrapper: 2, shuffler: 3 }))
    ok(await p.run('Kari', 'start_game'))
    return p
  }

  it('lets the host give the innpakker role to Nina mid-wrapping; she carries on where Ola stopped', async () => {
    const p = await started()
    ok(await p.run('Ola', 'wrap', { step: 'done' }))
    refused(await p.run('Ola', 'hand_role', { role: 'wrapper', seat: 4 }), 'forbidden')
    ok(await p.run('Kari', 'hand_role', { role: 'wrapper', seat: 4 }))
    expect(await p.state('Ola')).not.toHaveProperty('wrap')
    refused(await p.run('Ola', 'wrap', { step: 'done' }), 'forbidden')
    const nina = (await p.state('Nina')).wrap
    expect(nina.current.letter).toBe('B')
    expect(nina.wrapped.map((w: any) => w.letter)).toEqual(['A'])
    expect((await p.state('Kari')).players.map((x: any) => x.role)).toEqual([null, null, 'shuffler', 'wrapper'])
  })

  it('never makes the stokker the innpakker, nor anyone who has wrapped the stokker', async () => {
    const p = await started()
    refused(await p.run('Kari', 'hand_role', { role: 'wrapper', seat: 3 }), 'invalid_input')
    ok(await p.run('Kari', 'hand_role', { role: 'wrapper', seat: 4 }))
    refused(await p.run('Kari', 'hand_role', { role: 'shuffler', seat: 2 }), 'invalid_input')
    refused(await p.run('Kari', 'hand_role', { role: 'shuffler', seat: 4 }), 'invalid_input')
    ok(await p.run('Kari', 'hand_role', { role: 'shuffler', seat: 1 }))
    expect((await p.state('Kari')).players.map((x: any) => x.role)).toEqual(['shuffler', null, null, 'wrapper'])
  })

  it('moves the stokker role during shuffling, but the innpakker role only while wrapping', async () => {
    const p = await started()
    for (let i = 0; i < 4; i++) ok(await p.run('Ola', 'wrap', { step: 'done' }))
    ok(await p.run('Ola', 'wrap_lock'))
    refused(await p.run('Kari', 'hand_role', { role: 'wrapper', seat: 4 }), 'wrong_phase')
    ok(await p.run('Per', 'shuffle', { step: 'start' }))
    ok(await p.run('Per', 'shuffle', { step: 'done' }))
    ok(await p.run('Kari', 'hand_role', { role: 'shuffler', seat: 4 }))
    expect(await p.state('Per')).not.toHaveProperty('shuffle')
    const nina = (await p.state('Nina')).shuffle
    expect(nina.current.number).toBe(2)
    expect(JSON.stringify(nina)).not.toMatch(/Juleøl/)
  })

  it('refuses unknown roles and seats, and any handover once tasting has started', async () => {
    const p = await started()
    refused(await p.run('Kari', 'hand_role', { role: 'host', seat: 4 }), 'invalid_input')
    refused(await p.run('Kari', 'hand_role', { role: 'wrapper', seat: 9 }), 'invalid_input')
    ok(await p.run('Kari', 'hand_role', { role: 'wrapper', seat: 2 }))
    const q = await party()
    await throughShuffle(q)
    refused(await q.run('Kari', 'hand_role', { role: 'shuffler', seat: 4 }), 'wrong_phase')
  })
})

/** The host pours every drink. */
async function pourAll(p: Awaited<ReturnType<typeof party>>) {
  for (let n = 1; n <= BEERS.length; n++) ok(await p.run('Kari', 'open_next'))
}

describe('tasting', () => {
  it('the host pours one drink at a time, and players rank only poured drinks', async () => {
    const p = await party()
    await throughShuffle(p)
    expect((await p.state('Nina')).game.opened).toBe(0)
    refused(await p.run('Nina', 'set_order', { order: [1] }), 'invalid_input')
    refused(await p.run('Ola', 'open_next'), 'forbidden')
    ok(await p.run('Kari', 'open_next'))
    expect((await p.state('Nina')).game.opened).toBe(1)
    ok(await p.run('Nina', 'set_order', { order: [1] }))
    refused(await p.run('Nina', 'set_order', { order: [1, 2] }), 'invalid_input')
    refused(await p.run('Nina', 'guess', { number: 2, item: null }), 'invalid_input')
    ok(await p.run('Kari', 'open_next'))
    ok(await p.run('Nina', 'set_order', { order: [2, 1] }))
    refused(await p.run('Nina', 'set_order', { order: [1, 1] }), 'invalid_input')
    refused(await p.run('Nina', 'set_order', { order: [7] }), 'invalid_input')
    expect((await p.state('Nina')).mine.order).toEqual([2, 1])
    // Others see how many she has placed, never her order.
    const kari = await p.state('Kari')
    expect(kari.mine.order).toEqual([])
    expect(kari.players.find((x: any) => x.nickname === 'Nina').rated).toBe(2)
    expect(JSON.stringify(kari)).not.toContain('[2,1]')
    ok(await p.run('Kari', 'open_next'))
    ok(await p.run('Kari', 'open_next'))
    refused(await p.run('Kari', 'open_next'), 'invalid_input')
    expect((await p.state('Nina')).game.opened).toBe(4)
  })

  it('locks only with every drink ranked and guessed, and then nothing changes', async () => {
    const p = await party()
    await throughShuffle(p)
    await pourAll(p)
    refused(await p.run('Nina', 'lock_list', { locked: true }), 'invalid_input')
    ok(await p.run('Nina', 'set_order', { order: [3, 1, 4, 2] }))
    refused(await p.run('Nina', 'lock_list', { locked: true }), 'invalid_input')
    const options: { id: string }[] = (await p.state('Nina')).options
    for (let n = 1; n <= 3; n++) ok(await p.run('Nina', 'guess', { number: n, item: options[n - 1]!.id }))
    refused(await p.run('Nina', 'lock_list', { locked: true }), 'invalid_input')
    ok(await p.run('Nina', 'guess', { number: 4, item: options[3]!.id }))
    ok(await p.run('Nina', 'set_order', { order: [3, 1, 4] }))
    refused(await p.run('Nina', 'lock_list', { locked: true }), 'invalid_input')
    ok(await p.run('Nina', 'set_order', { order: [3, 1, 4, 2] }))
    ok(await p.run('Nina', 'lock_list', { locked: true }))
    refused(await p.run('Nina', 'set_order', { order: [1, 2, 3, 4] }), 'wrong_phase')
    refused(await p.run('Nina', 'guess', { number: 1, item: null }), 'wrong_phase')
    ok(await p.run('Nina', 'lock_list', { locked: false }))
    ok(await p.run('Nina', 'set_order', { order: [1, 2, 3, 4] }))
  })

  it('before the reveal no reply to anyone holds a beer name next to a number', async () => {
    const p = await party()
    await throughShuffle(p)
    await pourAll(p)
    for (const who of ['Kari', 'Ola', 'Per', 'Nina']) {
      const state = await p.state(who)
      // The guessing list has names and random ids only, nothing else.
      expect(state.options.map((o: any) => Object.keys(o).sort())).toEqual(BEERS.map(() => ['id', 'name']))
      expect(state.options.map((o: any) => o.name).sort()).toEqual([...BEERS].sort())
      const { options: _, ...rest } = state
      const text = JSON.stringify(rest)
      // The host keeps the names list, but no letters or numbers come with it.
      expect(text).not.toMatch(/"letter"/)
      expect(text).not.toContain('"reveal"')
      if (who !== 'Kari') expect(text).not.toMatch(/Juleøl/)
    }
  })
})

describe('the reveal', () => {
  it('is for the host only; n points for first place make the group list, and the closest ranking wins', async () => {
    const p = await party()
    const { letterOf, numberOf } = await throughShuffle(p)
    await pourAll(p)
    const orders: Record<string, number[]> = { Kari: [1, 2, 3, 4], Ola: [1, 3, 2, 4], Per: [2, 1, 3, 4], Nina: [4, 3, 2, 1] }
    for (const [who, order] of Object.entries(orders)) ok(await p.run(who, 'set_order', { order }))
    refused(await p.run('Ola', 'reveal'), 'forbidden')
    const s = ok(await p.run('Kari', 'reveal')).state
    expect(s.game.phase).toBe('revealed')
    expect(s.reveal.beers).toEqual(
      [1, 2, 3, 4].map((n) => ({ number: n, letter: numberOf[n], name: letterOf[numberOf[n]!] })),
    )
    expect(s.reveal.orders[3]).toEqual({ seat: 4, order: [4, 3, 2, 1] })
    const r = s.reveal.result
    expect(r.points).toEqual([12, 11, 10, 7])
    expect(r.groupPlace).toEqual([1, 2, 3, 4])
    expect(r.bompoeng).toEqual({ '1': 0, '2': 2, '3': 2, '4': 8 })
    // Ola and Per both miss by two places, but Per misses at the top, which costs more.
    expect(r.likhet).toEqual({ '1': 100, '2': 86.4, '3': 71.5, '4': 36.4 })
    expect(r.standings).toEqual([
      { player: '1', place: 1, bompoeng: 0, likhet: 100 },
      { player: '2', place: 2, bompoeng: 2, likhet: 86.4 },
      { player: '3', place: 3, bompoeng: 2, likhet: 71.5 },
      { player: '4', place: 4, bompoeng: 8, likhet: 36.4 },
    ])
    expect(r.winners).toEqual(['1'])
    expect(r.decidedBy).toBe('likhet')
    refused(await p.run('Nina', 'set_order', { order: [1, 2, 3, 4] }), 'wrong_phase')
    expect(ok(await p.run('Kari', 'reveal')).state).toStrictEqual(s)
  })

  it('level drinks share the average place, and fully level players share the win', async () => {
    const p = await party()
    await throughShuffle(p)
    await pourAll(p)
    const orders: Record<string, number[]> = { Kari: [1, 2, 3, 4], Ola: [2, 1, 3, 4], Per: [1, 2, 4, 3], Nina: [2, 1, 4, 3] }
    for (const [who, order] of Object.entries(orders)) ok(await p.run(who, 'set_order', { order }))
    const r = ok(await p.run('Kari', 'reveal')).state.reveal.result
    expect(r.groupPlace).toEqual([1.5, 1.5, 3.5, 3.5])
    expect(r.winners).toEqual(['1', '2', '3', '4'])
    expect(r.decidedBy).toBe('delt')
  })

  it('counts only complete rankings, and with fewer than three ranks no players', async () => {
    const p = await party()
    await throughShuffle(p)
    await pourAll(p)
    ok(await p.run('Kari', 'set_order', { order: [1, 2, 3, 4] }))
    ok(await p.run('Ola', 'set_order', { order: [2, 1, 3, 4] }))
    ok(await p.run('Per', 'set_order', { order: [2, 1] }))
    const r = ok(await p.run('Kari', 'reveal')).state.reveal.result
    expect(r.inCompetition).toEqual(['1', '2'])
    expect(r.outside).toEqual(['3', '4'])
    expect(r.points).toEqual([7, 7, 4, 2])
    expect(r.standings).toBeNull()
    expect(r.winners).toEqual([])
  })
})

describe('tasting notes', () => {
  const SECRET = 'Smaker kanel og appelsin'

  it('are allowed only for poured drinks, while tasting and after the reveal', async () => {
    const p = await party()
    ok(await p.run('Kari', 'set_beers', { names: BEERS }))
    ok(await p.run('Kari', 'set_roles', { wrapper: 2, shuffler: 3 }))
    ok(await p.run('Kari', 'start_game'))
    refused(await p.run('Nina', 'note', { number: 1, text: SECRET }), 'wrong_phase')
    const q = await party()
    await throughShuffle(q)
    refused(await q.run('Nina', 'note', { number: 1, text: SECRET }), 'invalid_input')
    ok(await q.run('Kari', 'open_next'))
    ok(await q.run('Nina', 'note', { number: 1, text: SECRET }))
    refused(await q.run('Nina', 'note', { number: 2, text: SECRET }), 'invalid_input')
    expect((await q.state('Nina')).notes).toEqual([{ number: 1, text: SECRET }])
  })

  it('are shown to their writer only: not to the host or anyone else, not even after the reveal', async () => {
    const p = await party()
    await throughShuffle(p)
    await pourAll(p)
    const rev = (await p.state('Ola')).game.rev
    ok(await p.run('Nina', 'note', { number: 3, text: SECRET }))
    // Writing a note does not poke the others.
    expect((await p.state('Ola')).game.rev).toBe(rev)
    for (const who of ['Kari', 'Ola', 'Per']) {
      expect(JSON.stringify(await p.state(who))).not.toContain(SECRET)
      expect((await p.state(who)).notes).toEqual([])
    }
    const orders: Record<string, number[]> = { Kari: [1, 2, 3, 4], Ola: [1, 3, 2, 4], Per: [2, 1, 3, 4], Nina: [4, 3, 2, 1] }
    for (const [who, order] of Object.entries(orders)) ok(await p.run(who, 'set_order', { order }))
    ok(await p.run('Kari', 'reveal'))
    for (const who of ['Kari', 'Ola', 'Per']) expect(JSON.stringify(await p.state(who))).not.toContain(SECRET)
    expect((await p.state('Nina')).notes).toEqual([{ number: 3, text: SECRET }])
    ok(await p.run('Nina', 'note', { number: 4, text: 'Etterpå: for søt' }))
    expect((await p.state('Nina')).notes.map((n: any) => n.number)).toEqual([3, 4])
  })

  it('keep line breaks, refuse long or odd text, and an empty note removes it', async () => {
    const p = await party()
    await throughShuffle(p)
    await pourAll(p)
    ok(await p.run('Ola', 'note', { number: 1, text: '  Mørk\r\n\n\n\nlakris   og  kaffe  ' }))
    expect((await p.state('Ola')).notes).toEqual([{ number: 1, text: 'Mørk\n\nlakris og kaffe' }])
    ok(await p.run('Ola', 'note', { number: 2, text: 'æ'.repeat(300) }))
    refused(await p.run('Ola', 'note', { number: 2, text: 'x'.repeat(301) }), 'invalid_input')
    refused(await p.run('Ola', 'note', { number: 2, text: 'a\u0007b' }), 'invalid_input')
    refused(await p.run('Ola', 'note', { number: 2, text: 'a\u202Eb' }), 'invalid_input')
    refused(await p.run('Ola', 'note', { number: 2 }), 'invalid_input')
    ok(await p.run('Ola', 'note', { number: 1, text: '   ' }))
    expect((await p.state('Ola')).notes.map((n: any) => n.number)).toEqual([2])
  })
})

describe('likeness (the listomania rule)', () => {
  const likeness = async (order: number[], low: number[], high: number[]) => {
    const rows = await t.owner<{ v: number }>(
      `select round((100 * (1 - avg(app.likeness_cost(p.place::integer, l.low, h.high, cardinality($1::int[])))))::numeric, 2)::float8 as v
         from unnest($1::int[]) with ordinality as p(item, place)
         join unnest($2::int[]) with ordinality as l(low, item) on l.item = p.item
         join unnest($3::int[]) with ordinality as h(high, item) on h.item = p.item`,
      [order, low, high],
    )
    return rows[0]!.v
  }
  const single = (n: number) => Array.from({ length: n }, (_, i) => i + 1)

  it('gives exactly the owner\'s results for twelve drinks', async () => {
    const at = new Map(vectors.canon.map((name, i) => [name, i + 1]))
    for (const list of vectors.lists) {
      const order = list.order.map((name) => at.get(name)!)
      expect(await likeness(order, single(12), single(12)), list.id).toBe(list.expected)
    }
  })

  it('stretches the curve for other counts: the ends of the list still cost the most', async () => {
    expect(await likeness([1, 2, 3, 4, 5, 6], single(6), single(6))).toBe(100)
    // Swapping the first and the last drink costs two full misses, whatever the count.
    expect(await likeness([6, 2, 3, 4, 5, 1], single(6), single(6))).toBe(66.67)
    const topSwap = await likeness([2, 1, 3, 4, 5, 6, 7, 8], single(8), single(8))
    const middleSwap = await likeness([1, 2, 3, 5, 4, 6, 7, 8], single(8), single(8))
    expect(topSwap).toBeLessThan(middleSwap)
    expect(await likeness([3, 2, 1], single(3), single(3))).toBe(33.33)
  })

  it('counts a drink that shares a group place as a hit anywhere in the places it shares', async () => {
    // Drinks 1 and 2 share places 1-2; drinks 3 and 4 share places 3-4.
    expect(await likeness([2, 1, 4, 3], [1, 1, 3, 3], [2, 2, 4, 4])).toBe(100)
    expect(await likeness([3, 2, 1, 4], [1, 1, 3, 3], [2, 2, 4, 4])).toBeLessThan(100)
  })
})

describe('the guessing contest', () => {
  it('keeps guesses private, moves a beer guessed twice, and counts right ones at the reveal', async () => {
    const p = await party()
    const { letterOf, numberOf } = await throughShuffle(p)
    await pourAll(p)
    const options: { id: string; name: string }[] = (await p.state('Nina')).options
    const idOf = (name: string) => options.find((o) => o.name === name)!.id
    const truth = (n: number) => letterOf[numberOf[n]!]!

    ok(await p.run('Nina', 'guess', { number: 1, item: idOf(truth(1)) }))
    ok(await p.run('Nina', 'guess', { number: 2, item: idOf(truth(1)) }))
    // The beer moved: number 1 is empty again, number 2 holds it.
    expect((await p.state('Nina')).mine.guesses).toEqual([{ number: 2, item: idOf(truth(1)) }])
    ok(await p.run('Nina', 'guess', { number: 1, item: idOf(truth(1)) }))
    ok(await p.run('Nina', 'guess', { number: 2, item: idOf(truth(2)) }))
    ok(await p.run('Nina', 'guess', { number: 3, item: idOf(truth(4)) }))
    ok(await p.run('Nina', 'guess', { number: 3, item: null }))
    ok(await p.run('Nina', 'guess', { number: 4, item: idOf(truth(3)) }))

    for (const who of ['Kari', 'Ola', 'Per']) {
      const text = JSON.stringify(await p.state(who))
      expect(text).not.toContain(idOf(truth(1)) + '"}]')
      expect((await p.state(who)).mine.guesses).toEqual([])
    }
    refused(await p.run('Nina', 'guess', { number: 9, item: idOf(truth(1)) }), 'invalid_input')
    refused(await p.run('Nina', 'guess', { number: 1, item: randomUUID() }), 'invalid_input')
    refused(await p.run('Nina', 'guess', { number: 1 }), 'invalid_input')
    refused(await p.run('Nina', 'lock_list', { locked: true }), 'invalid_input')

    const reveal = ok(await p.run('Kari', 'reveal')).state.reveal
    const nina = reveal.guesses.find((g: any) => g.seat === 4)
    expect(nina.correct).toBe(2)
    expect(nina.guesses).toEqual([
      { number: 1, name: truth(1), correct: true },
      { number: 2, name: truth(2), correct: true },
      { number: 4, name: truth(3), correct: false },
    ])
    expect(reveal.guesses.find((g: any) => g.seat === 1)).toEqual({ seat: 1, correct: 0, guesses: [] })
  })

  it('offers no beer list before tasting', async () => {
    const p = await party()
    ok(await p.run('Kari', 'set_beers', { names: BEERS }))
    expect(await p.state('Nina')).not.toHaveProperty('options')
  })
})
