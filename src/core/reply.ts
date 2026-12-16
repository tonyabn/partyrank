// Hand-written guards for what the backend sends. Anything unexpected becomes
// 'internal', so the screens only ever handle known shapes and codes.

export const SERVER_CODES = [
  'not_found',
  'forbidden',
  'wrong_phase',
  'invalid_input',
  'name_taken',
  'game_full',
  'rate_limited',
  'internal',
] as const
export const CLIENT_CODES = ['offline', 'paused', 'signin_limited'] as const

export type ServerCode = (typeof SERVER_CODES)[number]
export type ErrorCode = ServerCode | (typeof CLIENT_CODES)[number]

export type Reply<T = unknown> = { ok: true; result: T } | { ok: false; code: ErrorCode }

export interface Player {
  seat: number
  nickname: string
  host: boolean
}

export interface GameState {
  game: { id: string; code: string | null; title: string; mode: string; phase: string; rev: number }
  players: Player[]
  me: { seat: number; host: boolean } | null
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v)

export function parseReply(body: unknown): Reply {
  if (isObj(body) && body.ok === true && 'result' in body) return { ok: true, result: body.result }
  if (isObj(body) && body.ok === false && (SERVER_CODES as readonly unknown[]).includes(body.code)) {
    return { ok: false, code: body.code as ServerCode }
  }
  return { ok: false, code: 'internal' }
}

function parsePlayer(v: unknown): Player | null {
  if (!isObj(v) || !isInt(v.seat) || typeof v.nickname !== 'string' || typeof v.host !== 'boolean') return null
  return { seat: v.seat, nickname: v.nickname, host: v.host }
}

export function parseState(v: unknown): GameState | null {
  if (!isObj(v) || !isObj(v.game) || !Array.isArray(v.players)) return null
  const g = v.game
  if (
    typeof g.id !== 'string' ||
    !(g.code === null || typeof g.code === 'string') ||
    typeof g.title !== 'string' ||
    typeof g.mode !== 'string' ||
    typeof g.phase !== 'string' ||
    !isInt(g.rev)
  ) {
    return null
  }
  const players = v.players.map(parsePlayer)
  if (players.some((p) => p === null)) return null
  let me: GameState['me'] = null
  if (v.me !== null) {
    if (!isObj(v.me) || !isInt(v.me.seat) || typeof v.me.host !== 'boolean') return null
    me = { seat: v.me.seat, host: v.me.host }
  }
  return {
    game: { id: g.id, code: g.code, title: g.title, mode: g.mode, phase: g.phase, rev: g.rev },
    players: players as Player[],
    me,
  }
}

/** Reads the `state` out of a command's result. */
export function stateOf(reply: Reply): Reply<GameState> {
  if (!reply.ok) return reply
  const state = isObj(reply.result) ? parseState(reply.result.state) : null
  return state === null ? { ok: false, code: 'internal' } : { ok: true, result: state }
}
