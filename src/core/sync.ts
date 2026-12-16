// Keeps one game's state fresh. Pure logic driven by events, so it can be
// tested with fake timers; useGame.ts connects it to the browser and backend.
//
// R1 apply only a state at least as new as the current one
// R2 at most one fetch in flight; requests meanwhile cause exactly one more
// R3 a poke with a higher rev fetches
// R4 live: fetch once and poll every 15 s; down: poll every 4 s, hint after 20 s
// R5 hidden: no timers; visible: fetch, rebuild after 30 s hidden, watchdog 8 s
// R6 online: fetch, and rebuild if not live
// R7 not_found: gone, everything stops
// R8 transport problem: keep the last state, show the notice, poll every 4 s

import type { ErrorCode, GameState } from './reply.ts'

export const POLL_LIVE = 15_000
export const POLL_DOWN = 4_000
export const WAKE_REBUILD_AFTER_HIDDEN = 30_000
export const WATCHDOG = 8_000
export const SLOW_HINT_AFTER = 20_000

export type Fetched = { ok: true; state: GameState } | { ok: false; code: ErrorCode }

export interface Live {
  rebuild(): void
  close(): void
}

export interface SyncEnv {
  fetchState(): Promise<Fetched>
  openLive(onPoke: (rev: number) => void, onLive: (live: boolean) => void): Live
  setTimer(fn: () => void, ms: number): unknown
  clearTimer(handle: unknown): void
  now(): number
  visible(): boolean
}

export interface Snapshot {
  state: GameState | null
  gone: boolean
  live: boolean
  slow: boolean
  /** The last fetch's problem, if it failed for a reason other than not_found. */
  problem: ErrorCode | null
}

export interface Sync {
  start(): void
  stop(): void
  apply(state: GameState): void
  visibility(visible: boolean): void
  online(): void
  subscribe(listener: () => void): () => void
  getSnapshot(): Snapshot
}

export function createSync(env: SyncEnv): Sync {
  let snap: Snapshot = { state: null, gone: false, live: false, slow: false, problem: null }
  const listeners = new Set<() => void>()
  let running = false
  let live: Live | null = null
  let inFlight = false
  let again = false
  let pollTimer: unknown = null
  let slowTimer: unknown = null
  let watchdogTimer: unknown = null
  let hiddenSince: number | null = null
  let generation = 0

  const set = (patch: Partial<Snapshot>) => {
    snap = { ...snap, ...patch }
    for (const l of listeners) l()
  }

  const clear = (h: unknown) => {
    if (h !== null) env.clearTimer(h)
    return null
  }

  const clearAll = () => {
    pollTimer = clear(pollTimer)
    slowTimer = clear(slowTimer)
    watchdogTimer = clear(watchdogTimer)
  }

  const active = () => running && !snap.gone && env.visible()

  const schedulePoll = () => {
    pollTimer = clear(pollTimer)
    if (!active()) return
    const ms = snap.live && snap.problem === null ? POLL_LIVE : POLL_DOWN
    pollTimer = env.setTimer(() => {
      pollTimer = null
      fetchNow()
    }, ms)
  }

  const scheduleSlow = () => {
    slowTimer = clear(slowTimer)
    if (!active() || snap.live) return
    slowTimer = env.setTimer(() => {
      slowTimer = null
      if (!snap.live) set({ slow: true })
    }, SLOW_HINT_AFTER)
  }

  const apply = (state: GameState) => {
    if (snap.gone) return
    if (snap.state === null || state.game.rev >= snap.state.game.rev) set({ state, problem: null })
  }

  const goGone = () => {
    clearAll()
    live?.close()
    live = null
    set({ gone: true, live: false, slow: false, problem: null })
  }

  function fetchNow() {
    if (!running || snap.gone) return
    if (inFlight) {
      again = true
      return
    }
    inFlight = true
    const gen = generation
    env.fetchState().then(
      (result) => done(gen, result),
      () => done(gen, { ok: false, code: 'internal' }),
    )
  }

  function done(gen: number, result: Fetched) {
    if (gen !== generation || !running) return
    inFlight = false
    if (result.ok) apply(result.state)
    else if (result.code === 'not_found') return goGone()
    else set({ problem: result.code })
    if (again) {
      again = false
      fetchNow()
      return
    }
    schedulePoll()
  }

  const onPoke = (rev: number) => {
    if (!running || snap.gone) return
    if (snap.state === null || rev > snap.state.game.rev) fetchNow()
  }

  const onLive = (isLive: boolean) => {
    if (!running || snap.gone) return
    if (isLive) {
      watchdogTimer = clear(watchdogTimer)
      slowTimer = clear(slowTimer)
      set({ live: true, slow: false })
      fetchNow()
    } else {
      if (snap.live) set({ live: false })
      if (slowTimer === null && !snap.slow) scheduleSlow()
    }
    if (!inFlight) schedulePoll()
  }

  const rebuild = () => {
    if (live === null) return
    live.rebuild()
  }

  const startWatchdog = () => {
    watchdogTimer = clear(watchdogTimer)
    watchdogTimer = env.setTimer(() => {
      watchdogTimer = null
      if (active() && !snap.live) rebuild()
    }, WATCHDOG)
  }

  return {
    start() {
      if (running) return
      running = true
      generation += 1
      if (snap.gone) return
      live = env.openLive(onPoke, onLive)
      fetchNow()
      scheduleSlow()
      hiddenSince = env.visible() ? null : env.now()
    },
    stop() {
      if (!running) return
      running = false
      generation += 1
      inFlight = false
      again = false
      clearAll()
      live?.close()
      live = null
      if (snap.live) set({ live: false })
    },
    apply,
    visibility(visible) {
      if (!running || snap.gone) return
      if (!visible) {
        hiddenSince = env.now()
        clearAll()
        return
      }
      const wasHiddenFor = hiddenSince === null ? 0 : env.now() - hiddenSince
      hiddenSince = null
      if (wasHiddenFor > WAKE_REBUILD_AFTER_HIDDEN) rebuild()
      fetchNow()
      scheduleSlow()
      startWatchdog()
    },
    online() {
      if (!running || snap.gone) return
      fetchNow()
      if (!snap.live) rebuild()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    getSnapshot: () => snap,
  }
}
