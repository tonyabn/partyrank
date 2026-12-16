// The private channel for one game. A poke carries only the new revision; the
// state itself is always fetched with get_state, which checks membership.

import type { RealtimeChannel } from '@supabase/supabase-js'
import type { Live } from '../core/sync.ts'
import { supabase } from './client.ts'

export function openChannel(gameId: string, onPoke: (rev: number) => void, onLive: (live: boolean) => void): Live {
  let channel: RealtimeChannel | null = null
  let closed = false

  const open = async () => {
    await supabase.realtime.setAuth()
    if (closed) return
    channel = supabase
      .channel(`game:${gameId}`, { config: { private: true } })
      .on('broadcast', { event: 'poke' }, (message) => {
        const rev = (message.payload as { rev?: unknown } | undefined)?.rev
        if (typeof rev === 'number' && Number.isInteger(rev)) onPoke(rev)
      })
      .subscribe((status) => {
        if (!closed) onLive(status === 'SUBSCRIBED')
      })
  }

  const drop = () => {
    if (channel !== null) void supabase.removeChannel(channel)
    channel = null
  }

  void open().catch(() => onLive(false))

  return {
    rebuild() {
      if (closed) return
      drop()
      supabase.realtime.disconnect()
      void open().catch(() => onLive(false))
    },
    close() {
      closed = true
      drop()
    },
  }
}
