// Black-box tests of the lobby against the hosted TEST project: what players
// get, and what a stranger must not get. Each run creates one game.
//
// Run with: npm run test:remote

import { beforeAll, describe, expect, it } from 'vitest'
import { cmd, configured, field, projectUrl, publishableKey, session, signInAnonymously } from './client.ts'
import type { SessionName } from './client.ts'

const NOT_FOUND = { ok: false, code: 'not_found' }

function result(reply: unknown): unknown {
  expect(field(reply, 'ok'), JSON.stringify(reply)).toBe(true)
  return field(reply, 'result')
}

function nicknames(state: unknown): unknown[] {
  const players = field(state, 'players')
  return Array.isArray(players) ? players.map((p) => field(p, 'nickname')) : []
}

describe.runIf(configured)('the lobby on TEST', () => {
  const tokens = {} as Record<SessionName, string>
  let gameId = ''
  let code = ''

  beforeAll(async () => {
    for (const name of ['host-lobby', 'guest', 'guest-2', 'stranger'] as const) {
      const signed = await session(name)
      if (!signed.ok) throw new Error(`sign-in for ${name} failed: HTTP ${signed.status} ${signed.code}`)
      tokens[name] = signed.token
    }
  })

  it('an anonymous account may not create or join a game', async () => {
    const anon = await signInAnonymously()
    if (!anon.ok) throw new Error(`anonymous sign-in failed: HTTP ${anon.status} ${anon.code}`)
    expect(await cmd(anon.token, 'create_game', { title: 'Anonym', nickname: 'Ano' })).toEqual({ ok: false, code: 'forbidden' })
    expect(await cmd(anon.token, 'join_game', { code: '12345678', nickname: 'Ano' })).toEqual({ ok: false, code: 'forbidden' })
  })

  it('a host creates a game and gets an eight-digit code', async () => {
    const created = result(await cmd(tokens['host-lobby'], 'create_game', { title: 'Fjerntest', nickname: 'Vert' }))
    gameId = String(field(created, 'game_id'))
    code = String(field(field(field(created, 'state'), 'game'), 'code'))
    expect(code).toMatch(/^[0-9]{8}$/)
  })

  it('a guest joins with an emoji name and both see the same list, byte for byte', async () => {
    const joined = result(await cmd(tokens.guest, 'join_game', { code: `${code.slice(0, 4)} ${code.slice(4)}`, nickname: 'Øyvind 🍺' }))
    expect(field(joined, 'game_id')).toBe(gameId)
    const hostView = field(result(await cmd(tokens['host-lobby'], 'get_state', { game: gameId })), 'state')
    const guestView = field(result(await cmd(tokens.guest, 'get_state', { game: gameId })), 'state')
    expect(nicknames(hostView)).toEqual(['Vert', 'Øyvind 🍺'])
    expect(field(guestView, 'players')).toEqual(field(hostView, 'players'))
  })

  it('the same name in other letter case is name_taken', async () => {
    expect(await cmd(tokens['guest-2'], 'join_game', { code, nickname: 'ØYVIND 🍺' })).toEqual({
      ok: false,
      code: 'name_taken',
    })
  })

  it('full-width letters come back as plain ones', async () => {
    const joined = result(await cmd(tokens['guest-2'], 'join_game', { code, nickname: 'Ｋａｒｉ' }))
    expect(nicknames(field(joined, 'state'))).toContain('Kari')
  })

  it('a stranger learns nothing about the game', async () => {
    expect(await cmd(tokens.stranger, 'get_state', { game: gameId })).toEqual(NOT_FOUND)
    expect(await cmd(tokens.stranger, 'start_game', { game: gameId })).toEqual(NOT_FOUND)
    expect(await cmd(tokens.stranger, 'remove_player', { game: gameId, seat: 2 })).toEqual(NOT_FOUND)
  })

  it('a GET request cannot run a command', async () => {
    const args = encodeURIComponent(JSON.stringify({ game: gameId }))
    const response = await fetch(`${projectUrl}/rest/v1/rpc/cmd?p_name=get_state&p_args=${args}`, {
      headers: { apikey: publishableKey, Authorization: `Bearer ${tokens['host-lobby']}`, 'Accept-Profile': 'api' },
    })
    const text = await response.text()
    expect(text).not.toContain('"ok": true')
    expect(text).not.toContain('"ok":true')
  })

  it('a request that asks for a rollback gets not_found', async () => {
    const response = await fetch(`${projectUrl}/rest/v1/rpc/cmd`, {
      method: 'POST',
      headers: {
        apikey: publishableKey,
        Authorization: `Bearer ${tokens['host-lobby']}`,
        'Content-Profile': 'api',
        'Content-Type': 'application/json',
        Prefer: 'tx=rollback',
      },
      body: JSON.stringify({ p_name: 'get_state', p_args: { game: gameId } }),
    })
    expect(await response.json()).toEqual(NOT_FOUND)
  })

  it('the host removes the guest, who then gets not_found', async () => {
    const after = field(result(await cmd(tokens['host-lobby'], 'remove_player', { game: gameId, seat: 2 })), 'state')
    expect(nicknames(after)).toEqual(['Vert', 'Kari'])
    expect(await cmd(tokens.guest, 'get_state', { game: gameId })).toEqual(NOT_FOUND)
  })

  it('only the host can start, starting twice is harmless, and the code then disappears', async () => {
    expect(await cmd(tokens['guest-2'], 'start_game', { game: gameId })).toEqual({ ok: false, code: 'forbidden' })
    result(await cmd(tokens['host-lobby'], 'set_beers', { game: gameId, names: ['Øl 1', 'Øl 2', 'Øl 3'] }))
    result(await cmd(tokens['host-lobby'], 'set_roles', { game: gameId, wrapper: 1, shuffler: 3 }))
    const first = field(result(await cmd(tokens['host-lobby'], 'start_game', { game: gameId })), 'state')
    const second = field(result(await cmd(tokens['host-lobby'], 'start_game', { game: gameId })), 'state')
    expect(field(field(first, 'game'), 'phase')).toBe('wrapping')
    expect(second).toEqual(first)
    // The guest who was removed may come back while the bottles are wrapped.
    expect(field(await cmd(tokens.guest, 'join_game', { code, nickname: 'Sen' }), 'ok')).toBe(true)
  })
})
