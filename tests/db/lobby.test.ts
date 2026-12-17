import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { startDb, type TestDb } from './harness.ts'

// The lobby's commands, called the way a phone calls them: through api.cmd as
// a signed-in client. Each test makes its own accounts, so tests share no seats.

let t: TestDb

beforeAll(async () => {
  t = await startDb()
})

afterAll(async () => {
  await t?.close()
})

beforeEach(async () => {
  // Quotas are counted per ten minutes; start every test with none used.
  await t.owner(`delete from app.quota`)
})

type Reply = { ok: true; result: Record<string, any> } | { ok: false; code: string }

const CODES = ['not_found', 'forbidden', 'wrong_phase', 'invalid_input', 'name_taken', 'game_full', 'rate_limited', 'internal']

/** Calls api.cmd as the given account (null: a request with no user). */
async function cmd(uid: string | null, name: string, args: unknown = {}): Promise<Reply> {
  const rows = await t.as('authenticated', uid, (run) =>
    run<{ reply: Reply }>(`select api.cmd($1, $2::jsonb) as reply`, [name, JSON.stringify(args)]),
  )
  return rows[0]!.reply
}

function ok(reply: Reply): Record<string, any> {
  if (!reply.ok) throw new Error(`expected ok, got ${reply.code}`)
  expect(Object.keys(reply).sort()).toEqual(['ok', 'result'])
  return reply.result
}

function refused(reply: Reply, code: string) {
  expect(reply).toStrictEqual({ ok: false, code })
}

async function newGame(title = 'Juleølsmaking', nickname = 'Kari') {
  const host = randomUUID()
  const result = ok(await cmd(host, 'create_game', { title, nickname }))
  return { host, id: result.game_id as string, code: result.state.game.code as string, state: result.state }
}

async function join(code: string, nickname: string, uid = randomUUID()) {
  return { uid, reply: await cmd(uid, 'join_game', { code, nickname }) }
}

/** Gives the game three beers and both roles, then starts it (phase wrapping). */
async function start(g: { host: string; id: string; code: string }) {
  const players = ok(await cmd(g.host, 'get_state', { game: g.id })).state.players as { seat: number }[]
  let shuffler = players.find((p) => p.seat !== 1)?.seat
  if (shuffler === undefined) {
    ok((await join(g.code, 'Stokker')).reply)
    shuffler = (ok(await cmd(g.host, 'get_state', { game: g.id })).state.players as { seat: number }[]).at(-1)!.seat
  }
  ok(await cmd(g.host, 'set_beers', { game: g.id, names: ['A-øl', 'B-øl', 'C-øl'] }))
  ok(await cmd(g.host, 'set_roles', { game: g.id, wrapper: 1, shuffler }))
  return ok(await cmd(g.host, 'start_game', { game: g.id })).state
}

const P = (seat: number, nickname: string, host = false) => ({ seat, nickname, host, role: null, rated: 0, locked: false })
const ME = (seat: number, host = false) => ({ seat, host, role: null })

async function pokes(gameId: string): Promise<{ payload: unknown; event: string; private: boolean }[]> {
  return t.owner(`select payload, event, private from realtime.sent where topic = $1 order by id`, [`game:${gameId}`])
}

describe('create_game', () => {
  it('creates a lobby with the caller as host in seat 1, and an eight-digit code', async () => {
    const { state, id, code } = await newGame()
    expect(code).toMatch(/^[0-9]{8}$/)
    expect(state).toStrictEqual({
      game: { id, code, title: 'Juleølsmaking', mode: 'blind', phase: 'lobby', rev: state.game.rev, opened: 0, beers: 0 },
      players: [P(1, 'Kari', true)],
      me: ME(1, true),
      beers: [],
    })
  })

  it('cleans title and nickname before storing them', async () => {
    const { state } = await newGame('  Jule øl   2026 ', 'Ｋａｒｉ')
    expect(state.game.title).toBe('Jule øl 2026')
    expect(state.players[0].nickname).toBe('Kari')
  })

  it('refuses a bad title, nickname or mode with invalid_input and stores nothing', async () => {
    const uid = randomUUID()
    const bad = [
      { title: '', nickname: 'Kari' },
      { title: 'x'.repeat(61), nickname: 'Kari' },
      { title: 'Øl', nickname: '<b>Kari</b>' },
      { title: 'Øl', nickname: 'a'.repeat(21) },
      { title: 'Øl', nickname: '🍺' },
      { title: 'Øl', nickname: 'Kari‮' },
      { title: 'Øl', nickname: 42 },
      { title: 'Øl', nickname: 'Kari', mode: 'open' },
    ]
    for (const args of bad) refused(await cmd(uid, 'create_game', args), 'invalid_input')
    const rows = await t.owner(`select count(*)::int as n from app.games where created_by = $1`, [uid])
    expect(rows[0]).toEqual({ n: 0 })
  })

  it('refuses the 21st game in a day from one account', async () => {
    const uid = randomUUID()
    for (let i = 0; i < 20; i++) ok(await cmd(uid, 'create_game', { title: `Spill ${i}`, nickname: 'Kari' }))
    refused(await cmd(uid, 'create_game', { title: 'Ett til', nickname: 'Kari' }), 'rate_limited')
  })
})

describe('join_game', () => {
  it('joins by code with or without spaces and dashes, and pokes once', async () => {
    const g = await newGame()
    const spaced = `${g.code.slice(0, 4)} ${g.code.slice(4)}`
    const a = await join(spaced, 'Ola')
    const b = await join(`${g.code.slice(0, 4)}-${g.code.slice(4)}`, 'Per')
    expect(ok(a.reply).state.me).toStrictEqual(ME(2))
    const state = ok(b.reply).state
    expect(state.players).toStrictEqual([P(1, 'Kari', true), P(2, 'Ola'), P(3, 'Per')])
    expect(await pokes(g.id)).toHaveLength(2)
  })

  it('answers not_found for an unknown code and invalid_input for a malformed one', async () => {
    const g = await newGame()
    const unknown = g.code === '00000000' ? '00000001' : '00000000'
    refused((await join(unknown, 'Ola')).reply, 'not_found')
    refused((await join('1234', 'Ola')).reply, 'invalid_input')
    refused((await join('abcdefgh', 'Ola')).reply, 'invalid_input')
  })

  it('returns the same seat when joining again, ignores the nickname and sends no poke', async () => {
    const g = await newGame()
    const first = await join(g.code, 'Ola')
    const again = await join(g.code, 'Noe annet', first.uid)
    expect(ok(again.reply).state.me).toStrictEqual(ok(first.reply).state.me)
    expect(ok(again.reply).state.players).toHaveLength(2)
    expect(await pokes(g.id)).toHaveLength(1)
  })

  it('refuses a nickname another player has, whatever its case', async () => {
    const g = await newGame('Øl', 'øYVIND')
    refused((await join(g.code, 'Øyvind')).reply, 'name_taken')
    ok((await join(g.code, 'Kari')).reply)
    refused((await join(g.code, 'KARI')).reply, 'name_taken')
    refused((await join(g.code, 'kari ')).reply, 'name_taken')
  })

  it('gives the 31st player game_full', async () => {
    const g = await newGame()
    for (let i = 2; i <= 30; i++) ok((await join(g.code, `Spiller ${i}`)).reply)
    refused((await join(g.code, 'Spiller 31')).reply, 'game_full')
  })

  it('stays open while wrapping, refuses once tasting has started, but a member still gets their seat', async () => {
    const g = await newGame()
    const ola = await join(g.code, 'Ola')
    await start(g)
    ok((await join(g.code, 'Per')).reply)
    await t.owner(`update app.games set phase = 'tasting' where id = $1`, [g.id])
    refused((await join(g.code, 'Nina')).reply, 'wrong_phase')
    expect(ok((await join(g.code, 'Ola', ola.uid)).reply).state.me).toStrictEqual({ seat: 2, host: false, role: 'shuffler' })
  })

  it('counts every attempt, refused ones too: the 21st in ten minutes is rate_limited', async () => {
    const g = await newGame()
    const uid = randomUUID()
    for (let i = 0; i < 20; i++) refused((await join('1234', 'Ola', uid)).reply, 'invalid_input')
    refused((await join(g.code, 'Ola', uid)).reply, 'rate_limited')
  })

  it('after 300 failed lookups refuses an account that has failed, but not a first try', async () => {
    const g = await newGame()
    const guesser = randomUUID()
    const unknown = g.code === '00000000' ? '00000001' : '00000000'
    refused((await join(unknown, 'Ola', guesser)).reply, 'not_found')
    await t.owner(
      `insert into app.quota (bucket, window_start, hits)
       values ('join_fail', date_bin(interval '10 minutes', now(), timestamptz '2000-01-01'), 300)
       on conflict (bucket, window_start) do update set hits = 300`,
    )
    refused((await join(g.code, 'Ola', guesser)).reply, 'rate_limited')
    ok((await join(g.code, 'Per')).reply)
  })
})

describe('get_state', () => {
  it('returns exactly the documented keys, and no account id anywhere', async () => {
    const g = await newGame()
    const ola = await join(g.code, 'Ola')
    const reply = await cmd(ola.uid, 'get_state', { game: g.id })
    const state = ok(reply).state
    expect(Object.keys(ok(reply))).toEqual(['state'])
    expect(Object.keys(state).sort()).toEqual(['game', 'me', 'players'])
    expect(Object.keys(state.game).sort()).toEqual(['beers', 'code', 'id', 'mode', 'opened', 'phase', 'rev', 'title'])
    for (const p of state.players) expect(Object.keys(p).sort()).toEqual(['host', 'locked', 'nickname', 'rated', 'role', 'seat'])
    expect(Object.keys(state.me).sort()).toEqual(['host', 'role', 'seat'])
    const text = JSON.stringify(reply)
    expect(text).not.toContain(g.host)
    expect(text).not.toContain(ola.uid)
  })

  it('answers not_found to a non-member, a removed player and a malformed id', async () => {
    const g = await newGame()
    const ola = await join(g.code, 'Ola')
    refused(await cmd(randomUUID(), 'get_state', { game: g.id }), 'not_found')
    refused(await cmd(g.host, 'get_state', { game: 'not-a-uuid' }), 'not_found')
    refused(await cmd(g.host, 'get_state', { game: randomUUID() }), 'not_found')
    ok(await cmd(g.host, 'remove_player', { game: g.id, seat: 2 }))
    refused(await cmd(ola.uid, 'get_state', { game: g.id }), 'not_found')
  })

  it('keeps the code while people may still join, and hides it once tasting starts', async () => {
    const g = await newGame()
    expect((await start(g)).game).toMatchObject({ code: g.code, phase: 'wrapping' })
    await t.owner(`update app.games set phase = 'tasting' where id = $1`, [g.id])
    expect(ok(await cmd(g.host, 'get_state', { game: g.id })).state.game.code).toBeNull()
  })
})

describe('accounts', () => {
  async function anonymousCmd(uid: string, name: string, args: unknown = {}): Promise<Reply> {
    const rows = await t.as(
      'authenticated',
      uid,
      (run) => run<{ reply: Reply }>(`select api.cmd($1, $2::jsonb) as reply`, [name, JSON.stringify(args)]),
      { anonymous: true },
    )
    return rows[0]!.reply
  }

  it('refuses an anonymous account to create or join a game, and stores nothing', async () => {
    const g = await newGame()
    const anon = randomUUID()
    refused(await anonymousCmd(anon, 'create_game', { title: 'Anonym', nickname: 'Ano' }), 'forbidden')
    refused(await anonymousCmd(anon, 'join_game', { code: g.code, nickname: 'Ano' }), 'forbidden')
    const [count] = await t.owner<{ n: number }>(`select count(*)::int as n from app.players where user_id = $1`, [anon])
    expect(count!.n).toBe(0)
  })

  it('tells whether an address has a permanent account, whatever its case, and nothing else', async () => {
    const kari = randomUUID()
    await t.owner(`insert into auth.users (id, email) values ($1, 'Kari@Example.no')`, [kari])
    await t.owner(`insert into auth.users (id, email, is_anonymous) values ($1, 'anon@example.no', true)`, [randomUUID()])
    await t.owner(`insert into auth.users (id, email, deleted_at) values ($1, 'gone@example.no', now())`, [randomUUID()])
    const asker = randomUUID()
    expect(ok(await anonymousCmd(asker, 'email_status', { email: '  kari@example.NO ' }))).toEqual({ exists: true })
    for (const email of ['anon@example.no', 'gone@example.no', 'ukjent@example.no']) {
      expect(ok(await anonymousCmd(asker, 'email_status', { email }))).toEqual({ exists: false })
    }
    for (const email of ['', 'kari', 'kari@example', 'ka ri@example.no', `${'x'.repeat(250)}@e.no`, 7]) {
      refused(await anonymousCmd(asker, 'email_status', { email }), 'invalid_input')
    }
    expect(JSON.stringify(await anonymousCmd(asker, 'email_status', { email: 'kari@example.no' }))).not.toContain(kari)
  })

  it('answers rate_limited from the 21st address check in ten minutes', async () => {
    const asker = randomUUID()
    for (let i = 0; i < 20; i++) ok(await anonymousCmd(asker, 'email_status', { email: `p${i}@example.no` }))
    refused(await anonymousCmd(asker, 'email_status', { email: 'p21@example.no' }), 'rate_limited')
    ok(await anonymousCmd(randomUUID(), 'email_status', { email: 'p21@example.no' }))
  })
})

describe('my_games', () => {
  it("lists only the caller's own games, newest first, with exactly id, title, phase and code", async () => {
    const a = await newGame('Første')
    const b = await newGame('Andre')
    const ola = randomUUID()
    ok((await join(a.code, 'Ola', ola)).reply)
    ok((await join(b.code, 'Ola', ola)).reply)
    await t.owner(`update app.games set phase = 'tasting' where id = $1`, [a.id])
    const games = ok(await cmd(ola, 'my_games')).games as Record<string, unknown>[]
    expect(games.map((x) => x.title)).toEqual(['Andre', 'Første'])
    for (const x of games) expect(Object.keys(x).sort()).toEqual(['code', 'id', 'phase', 'title'])
    expect(games[0]).toMatchObject({ id: b.id, phase: 'lobby', code: b.code })
    expect(games[1]).toMatchObject({ id: a.id, phase: 'tasting', code: null })
    expect(ok(await cmd(randomUUID(), 'my_games')).games).toEqual([])
    const text = JSON.stringify(await cmd(ola, 'my_games'))
    expect(text).not.toContain(a.host)
    expect(text).not.toContain(ola)
  })

  it('drops a game once the player is removed from it', async () => {
    const g = await newGame()
    const ola = await join(g.code, 'Ola')
    ok(await cmd(g.host, 'remove_player', { game: g.id, seat: 2 }))
    expect(ok(await cmd(ola.uid, 'my_games')).games).toEqual([])
  })
})

describe('remove_player', () => {
  it('removes a seat; the player may join again, also with the same name', async () => {
    const g = await newGame()
    const ola = await join(g.code, 'Ola')
    const after = ok(await cmd(g.host, 'remove_player', { game: g.id, seat: 2 })).state
    expect(after.players).toStrictEqual([P(1, 'Kari', true)])
    expect(ok((await join(g.code, 'Ola', ola.uid)).reply).state.me).toStrictEqual(ME(3))
  })

  it('is for the host only, never removes the host, and only in the lobby', async () => {
    const g = await newGame()
    const ola = await join(g.code, 'Ola')
    await join(g.code, 'Per')
    refused(await cmd(ola.uid, 'remove_player', { game: g.id, seat: 3 }), 'forbidden')
    refused(await cmd(randomUUID(), 'remove_player', { game: g.id, seat: 3 }), 'not_found')
    refused(await cmd(g.host, 'remove_player', { game: g.id, seat: 1 }), 'forbidden')
    refused(await cmd(g.host, 'remove_player', { game: g.id, seat: '3' }), 'invalid_input')
    await start(g)
    refused(await cmd(g.host, 'remove_player', { game: g.id, seat: 3 }), 'wrong_phase')
  })

  it('answers ok without a change or a poke when the seat is already gone', async () => {
    const g = await newGame()
    await join(g.code, 'Ola')
    ok(await cmd(g.host, 'remove_player', { game: g.id, seat: 2 }))
    const before = (await pokes(g.id)).length
    const again = ok(await cmd(g.host, 'remove_player', { game: g.id, seat: 2 }))
    expect(again.state.players).toHaveLength(1)
    expect(await pokes(g.id)).toHaveLength(before)
  })
})

describe('start_game', () => {
  it('is for the host only, and starting again changes nothing', async () => {
    const g = await newGame()
    const ola = await join(g.code, 'Ola')
    refused(await cmd(ola.uid, 'start_game', { game: g.id }), 'forbidden')
    refused(await cmd(randomUUID(), 'start_game', { game: g.id }), 'not_found')
    const first = await start(g)
    const count = (await pokes(g.id)).length
    const second = ok(await cmd(g.host, 'start_game', { game: g.id })).state
    expect(second).toStrictEqual(first)
    expect(await pokes(g.id)).toHaveLength(count)
  })
})

describe('the dispatcher', () => {
  it('answers every refusal with exactly ok and a code from the fixed set', async () => {
    const g = await newGame()
    const stranger = randomUUID()
    const calls: [string | null, string, unknown][] = [
      [stranger, 'no_such_command', {}],
      [stranger, 'get_state', {}],
      [stranger, 'get_state', { game: 5 }],
      [stranger, 'join_game', {}],
      [stranger, 'join_game', { code: g.code }],
      [stranger, 'join_game', { code: 12345678, nickname: 'Ola' }],
      [stranger, 'create_game', { title: 'x' }],
      [stranger, 'create_game', []],
      [stranger, 'start_game', { game: g.id }],
      [stranger, 'remove_player', { game: g.id, seat: 2 }],
      [g.host, 'remove_player', { game: g.id }],
      [g.host, 'remove_player', { game: g.id, seat: 1.5 }],
      [g.host, 'remove_player', { game: g.id, seat: -1 }],
      [g.host, 'get_state', { game: g.id.toUpperCase().replace(/-/g, '') + 'x' }],
      [null, 'ping', {}],
      [null, 'get_state', { game: g.id }],
    ]
    for (const [uid, name, args] of calls) {
      const reply = await cmd(uid, name, args)
      expect(reply.ok, `${name} ${JSON.stringify(args)}`).toBe(false)
      expect(Object.keys(reply).sort()).toEqual(['code', 'ok'])
      expect(CODES).toContain((reply as { code: string }).code)
    }
  })

  it('turns a database error into internal and leaves no rows behind', async () => {
    const uid = randomUUID()
    await t.owner(`alter table app.games add constraint test_break check (title <> 'Brekk') not valid`)
    try {
      refused(await cmd(uid, 'create_game', { title: 'Brekk', nickname: 'Kari' }), 'internal')
    } finally {
      await t.owner(`alter table app.games drop constraint test_break`)
    }
    const rows = await t.owner(`select count(*)::int as n from app.games where created_by = $1`, [uid])
    expect(rows[0]).toEqual({ n: 0 })
  })

  it('refuses a read-only transaction and a request that asks to roll back, and counts nothing', async () => {
    const g = await newGame()
    const uid = randomUUID()
    const readOnly = await t.as(
      'authenticated',
      uid,
      (run) => run<{ reply: Reply }>(`select api.cmd('join_game', $1::jsonb) as reply`, [JSON.stringify({ code: g.code, nickname: 'Ola' })]),
      { readOnly: true },
    )
    refused(readOnly[0]!.reply, 'not_found')
    const rollback = await t.as('authenticated', uid, async (run) => {
      await run(`select set_config('request.headers', $1, true)`, [JSON.stringify({ prefer: 'return=representation, tx=rollback' })])
      return run<{ reply: Reply }>(`select api.cmd('join_game', $1::jsonb) as reply`, [JSON.stringify({ code: g.code, nickname: 'Ola' })])
    })
    refused(rollback[0]!.reply, 'not_found')
    const quota = await t.owner(`select count(*)::int as n from app.quota where bucket like $1`, [`%${uid}`])
    expect(quota[0]).toEqual({ n: 0 })
  })

  it('refuses p_args that is not an object or is longer than 2,000 bytes', async () => {
    const uid = randomUUID()
    for (const args of [[], 'x', 5, null, { title: 'x'.repeat(2100), nickname: 'Kari' }]) {
      refused(await cmd(uid, 'create_game', args), 'invalid_input')
    }
  })
})

describe('live updates', () => {
  it('sends a poke with only the new rev on the game topic, privately', async () => {
    const g = await newGame()
    await join(g.code, 'Ola')
    const sent = await pokes(g.id)
    expect(sent).toHaveLength(1)
    const state = ok(await cmd(g.host, 'get_state', { game: g.id })).state
    expect(sent[0]).toStrictEqual({ payload: { rev: state.game.rev }, event: 'poke', private: true })
  })

  it('lets members, and only members, read the game channel', async () => {
    const g = await newGame()
    const ola = await join(g.code, 'Ola')
    const topic = `game:${g.id}`
    await t.owner(`insert into realtime.messages (topic, extension, payload, event) values ($1, 'broadcast', '{"rev":2}', 'poke')`, [topic])
    const seen = (uid: string, asTopic = topic) =>
      t.as('authenticated', uid, async (run) => {
        await run(`select set_config('realtime.topic', $1, true)`, [asTopic])
        return (await run<{ n: number }>(`select count(*)::int as n from realtime.messages where topic = $1`, [topic]))[0]!.n
      })
    expect(await seen(g.host)).toBe(1)
    expect(await seen(ola.uid)).toBe(1)
    expect(await seen(randomUUID())).toBe(0)
    for (const bad of [`game:x`, `game:${g.id.toUpperCase()}`, `GAME:${g.id}`, `lobby:${g.id}`, `game:${g.id} `]) {
      expect(await seen(g.host, bad), bad).toBe(0)
    }
    ok(await cmd(g.host, 'remove_player', { game: g.id, seat: 2 }))
    expect(await seen(ola.uid)).toBe(0)
  })

  it('does not let a client send on a channel', async () => {
    const g = await newGame()
    await expect(
      t.as('authenticated', g.host, async (run) => {
        await run(`select set_config('realtime.topic', $1, true)`, [`game:${g.id}`])
        await run(`insert into realtime.messages (topic, extension, payload, event) values ($1, 'broadcast', '{}', 'poke')`, [`game:${g.id}`])
      }),
    ).rejects.toThrow()
  })
})

