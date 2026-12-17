// The rules that keep a game screen fresh (src/core/sync.ts), with fake timers.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { GameState } from '../../src/core/reply.ts'
import { createSync, POLL_DOWN, POLL_LIVE, SLOW_HINT_AFTER, WATCHDOG } from '../../src/core/sync.ts'
import type { Fetched } from '../../src/core/sync.ts'

function state(rev: number): GameState {
  return {
    game: { id: 'g', code: '12345678', title: 'T', mode: 'blind', phase: 'lobby', rev, beers: 0, opened: 0 },
    players: [],
    me: { seat: 1, host: true, role: null },
  }
}

function setup() {
  let visible = true
  const pending: Array<(r: Fetched) => void> = []
  const env = {
    fetches: 0,
    rebuilds: 0,
    closed: 0,
    onPoke: (_rev: number) => {},
    onLive: (_live: boolean) => {},
  }
  const sync = createSync({
    fetchState: () => {
      env.fetches += 1
      return new Promise<Fetched>((resolve) => pending.push(resolve))
    },
    openLive: (onPoke, onLive) => {
      env.onPoke = onPoke
      env.onLive = onLive
      return { rebuild: () => (env.rebuilds += 1), close: () => (env.closed += 1) }
    },
    setTimer: (fn, ms) => setTimeout(fn, ms),
    clearTimer: (h) => clearTimeout(h as ReturnType<typeof setTimeout>),
    now: () => Date.now(),
    visible: () => visible,
  })
  const answer = async (result: Fetched) => {
    pending.shift()?.(result)
    await vi.advanceTimersByTimeAsync(0)
  }
  return {
    sync,
    env,
    answer,
    setVisible: (v: boolean) => {
      visible = v
      sync.visibility(v)
    },
  }
}

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

describe('sync', () => {
  it('fetches on start and applies the state', async () => {
    const { sync, env, answer } = setup()
    sync.start()
    expect(env.fetches).toBe(1)
    await answer({ ok: true, state: state(2) })
    expect(sync.getSnapshot().state?.game.rev).toBe(2)
  })

  it('a poke with a higher rev fetches once; an equal or lower one is ignored', async () => {
    const { sync, env, answer } = setup()
    sync.start()
    await answer({ ok: true, state: state(5) })
    env.onPoke(5)
    env.onPoke(4)
    expect(env.fetches).toBe(1)
    env.onPoke(6)
    expect(env.fetches).toBe(2)
  })

  it('pokes during a fetch cause exactly one more fetch', async () => {
    const { sync, env, answer } = setup()
    sync.start()
    env.onPoke(2)
    env.onPoke(3)
    env.onPoke(4)
    expect(env.fetches).toBe(1)
    await answer({ ok: true, state: state(4) })
    expect(env.fetches).toBe(2)
  })

  it('an older state never replaces a newer one', async () => {
    const { sync, answer } = setup()
    sync.start()
    sync.apply(state(7))
    await answer({ ok: true, state: state(6) })
    expect(sync.getSnapshot().state?.game.rev).toBe(7)
  })

  it('polls every 15 s while live, every 4 s while down, and never while hidden', async () => {
    const { sync, env, answer, setVisible } = setup()
    sync.start()
    await answer({ ok: true, state: state(1) })
    await vi.advanceTimersByTimeAsync(POLL_DOWN)
    expect(env.fetches).toBe(2)
    await answer({ ok: true, state: state(1) })

    env.onLive(true)
    expect(env.fetches).toBe(3)
    await answer({ ok: true, state: state(1) })
    await vi.advanceTimersByTimeAsync(POLL_LIVE - 1)
    expect(env.fetches).toBe(3)
    await vi.advanceTimersByTimeAsync(1)
    expect(env.fetches).toBe(4)
    await answer({ ok: true, state: state(1) })

    setVisible(false)
    await vi.advanceTimersByTimeAsync(10 * POLL_LIVE)
    expect(env.fetches).toBe(4)
  })

  it('shows the slow hint after 20 s down, and clears it when live', async () => {
    const { sync, env, answer } = setup()
    sync.start()
    await answer({ ok: true, state: state(1) })
    env.onLive(false)
    for (let i = 0; i < SLOW_HINT_AFTER / POLL_DOWN; i++) {
      await vi.advanceTimersByTimeAsync(POLL_DOWN)
      await answer({ ok: true, state: state(1) })
    }
    expect(sync.getSnapshot().slow).toBe(true)
    env.onLive(true)
    expect(sync.getSnapshot().slow).toBe(false)
  })

  it('becoming visible fetches at once, and rebuilds only after 30 s hidden', async () => {
    const { sync, env, answer, setVisible } = setup()
    sync.start()
    await answer({ ok: true, state: state(1) })
    env.onLive(true)
    await answer({ ok: true, state: state(1) })
    const before = env.fetches

    setVisible(false)
    await vi.advanceTimersByTimeAsync(10_000)
    setVisible(true)
    expect(env.fetches).toBe(before + 1)
    expect(env.rebuilds).toBe(0)
    await answer({ ok: true, state: state(1) })

    setVisible(false)
    await vi.advanceTimersByTimeAsync(31_000)
    setVisible(true)
    expect(env.rebuilds).toBe(1)
  })

  it('the watchdog rebuilds once if the channel is not live 8 s after waking', async () => {
    const { sync, env, answer, setVisible } = setup()
    sync.start()
    await answer({ ok: true, state: state(1) })
    setVisible(false)
    setVisible(true)
    await answer({ ok: true, state: state(1) })
    await vi.advanceTimersByTimeAsync(WATCHDOG)
    expect(env.rebuilds).toBe(1)
    await vi.advanceTimersByTimeAsync(5 * WATCHDOG)
    expect(env.rebuilds).toBe(1)
  })

  it('not_found stops everything', async () => {
    const { sync, env, answer } = setup()
    sync.start()
    await answer({ ok: false, code: 'not_found' })
    expect(sync.getSnapshot().gone).toBe(true)
    expect(env.closed).toBe(1)
    env.onPoke(99)
    sync.online()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(env.fetches).toBe(1)
  })

  it('a transport problem keeps the last state and polls every 4 s', async () => {
    const { sync, env, answer } = setup()
    sync.start()
    await answer({ ok: true, state: state(3) })
    env.onLive(true)
    await answer({ ok: false, code: 'offline' })
    expect(sync.getSnapshot()).toMatchObject({ problem: 'offline', state: { game: { rev: 3 } } })
    await vi.advanceTimersByTimeAsync(POLL_DOWN)
    expect(env.fetches).toBe(3)
    await answer({ ok: true, state: state(3) })
    expect(sync.getSnapshot().problem).toBeNull()
  })

  it('can be stopped and started again, as React StrictMode does', async () => {
    const { sync, env, answer } = setup()
    sync.start()
    sync.stop()
    sync.stop()
    sync.start()
    expect(env.closed).toBe(1)
    await answer({ ok: true, state: state(1) })
    expect(sync.getSnapshot().state).toBeNull()
    await answer({ ok: true, state: state(2) })
    expect(sync.getSnapshot().state?.game.rev).toBe(2)
  })
})
