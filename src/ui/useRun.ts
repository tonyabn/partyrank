import { useState } from 'react'
import { cmd } from '../backend/cmd.ts'
import { stateOf } from '../core/reply.ts'
import type { ErrorCode } from '../core/reply.ts'
import { errorText } from '../core/texts.ts'
import type { GameView } from '../game/useGame.ts'

/** Runs a game command, feeds the new state to the screen, and keeps the error text. */
export function useRun(view: GameView, gameId: string, special: Partial<Record<ErrorCode, string>> = {}) {
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)

  async function run(name: string, args: Record<string, unknown> = {}): Promise<boolean> {
    setBusy(true)
    setFailure(null)
    const reply = stateOf(await cmd(name, { game: gameId, ...args }))
    setBusy(false)
    if (reply.ok) {
      view.apply(reply.result)
      return true
    }
    if (reply.code !== 'not_found') setFailure(special[reply.code] ?? errorText(reply.code))
    return false
  }

  return { run, busy, failure }
}
