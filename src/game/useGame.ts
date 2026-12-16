// Connects core/sync to the backend and to the browser's visibility and
// network events. One sync per open game.

import { useEffect, useState, useSyncExternalStore } from 'react'
import { cmd, hasSession } from '../backend/cmd.ts'
import { openChannel } from '../backend/live.ts'
import { stateOf } from '../core/reply.ts'
import type { GameState } from '../core/reply.ts'
import { createSync } from '../core/sync.ts'
import type { Fetched, Snapshot, Sync } from '../core/sync.ts'
import { forgetMyGame, updateMyGame } from './myGames.ts'

function makeSync(id: string): Sync {
  return createSync({
    async fetchState(): Promise<Fetched> {
      // No session means this phone was never in the game: do not sign in just to ask.
      if (!(await hasSession())) return { ok: false, code: 'not_found' }
      const reply = stateOf(await cmd('get_state', { game: id }))
      return reply.ok ? { ok: true, state: reply.result } : reply
    },
    openLive: (onPoke, onLive) => openChannel(id, onPoke, onLive),
    setTimer: (fn, ms) => window.setTimeout(fn, ms),
    clearTimer: (handle) => window.clearTimeout(handle as number),
    now: () => Date.now(),
    visible: () => document.visibilityState === 'visible',
  })
}

export interface GameView extends Snapshot {
  /** Feeds the state from a command's reply, so the screen updates at once. */
  apply(state: GameState): void
}

export function useGame(id: string): GameView {
  const [sync] = useState(() => makeSync(id))
  const snap = useSyncExternalStore(sync.subscribe, sync.getSnapshot)

  useEffect(() => {
    sync.start()
    const onVisibility = () => sync.visibility(document.visibilityState === 'visible')
    const onPageShow = (event: PageTransitionEvent) => {
      if (event.persisted) sync.visibility(true)
    }
    const onOnline = () => sync.online()
    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('pageshow', onPageShow)
    window.addEventListener('online', onOnline)
    return () => {
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('pageshow', onPageShow)
      window.removeEventListener('online', onOnline)
      sync.stop()
    }
  }, [sync])

  useEffect(() => {
    if (snap.state !== null) {
      updateMyGame({ id, title: snap.state.game.title, code: snap.state.game.code })
    }
  }, [id, snap.state])

  useEffect(() => {
    if (snap.gone) forgetMyGame(id)
  }, [id, snap.gone])

  return { ...snap, apply: sync.apply }
}
