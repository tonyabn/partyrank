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

export type Role = 'wrapper' | 'shuffler' | null
export type Phase = 'lobby' | 'wrapping' | 'shuffling' | 'tasting' | 'revealed'

export interface Player {
  seat: number
  nickname: string
  host: boolean
  role: Role
  rated: number
  locked: boolean
}

export interface Score {
  number: number
  score: number
}

export interface Guess {
  number: number
  item: string
}

export interface Option {
  id: string
  name: string
}

export interface Standing {
  player: string
  place: number
  bompoeng: number
  /** Percentage like the group's list; missing in games revealed before it existed. */
  likhet: number | null
}

/** The parts of app.score's result the results page uses. */
export interface ScoreResult {
  itemsInPlay: number[]
  groupPlace: number[]
  /** Points per drink, aligned with itemsInPlay. */
  points: number[]
  standings: Standing[]
  winners: string[]
  /** Seats (as strings) counted in the ranking; under three means no ranking. */
  inCompetition: string[]
  decidedBy: string | null
  maxBompoeng: number | null
}

export interface GameState {
  game: { id: string; code: string | null; title: string; mode: string; phase: Phase; rev: number; beers: number; opened: number }
  players: Player[]
  me: { seat: number; host: boolean; role: Role } | null
  /** Host only, before the reveal: the beer names, alphabetical. */
  beers?: string[]
  progress?: { done: number; total: number }
  wrap?: { current: { letter: string; name: string } | null; left: number; wrapped: { letter: string; name: string }[] }
  shuffle?: {
    started: boolean
    letters: string[]
    current: { number: number; letter: string } | null
    pairs: { number: number; letter: string }[]
  }
  mine?: { scores: Score[]; order: number[]; locked: boolean; guesses: Guess[] }
  /** While tasting: every beer in play, for the guessing contest. */
  options?: Option[]
  /** The player's own tasting notes; never anyone else's. */
  notes?: { number: number; text: string }[]
  reveal?: {
    beers: { number: number; name: string; letter: string }[]
    scores: { seat: number; scores: Score[] }[]
    /** Each player's ranking, best first. */
    orders: { seat: number; order: number[] }[]
    result: ScoreResult | null
    guesses: { seat: number; correct: number; guesses: { number: number; name: string; correct: boolean }[] }[]
  }
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v)
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const isStr = (v: unknown): v is string => typeof v === 'string'
const PHASES: readonly string[] = ['lobby', 'wrapping', 'shuffling', 'tasting', 'revealed']

class Bad extends Error {}
function need<T>(ok: boolean, value: T): T {
  if (!ok) throw new Bad()
  return value
}
function list<T>(v: unknown, item: (x: unknown) => T): T[] {
  return need(Array.isArray(v), v as unknown[]).map(item)
}
const role = (v: unknown): Role => need(v === null || v === 'wrapper' || v === 'shuffler', v as Role)
const score = (v: unknown): Score => {
  const o = need(isObj(v), v as Obj)
  return { number: need(isInt(o.number), o.number as number), score: need(isInt(o.score), o.score as number) }
}
const letterName = (v: unknown) => {
  const o = need(isObj(v), v as Obj)
  return { letter: need(isStr(o.letter), o.letter as string), name: need(isStr(o.name), o.name as string) }
}
const numberLetter = (v: unknown) => {
  const o = need(isObj(v), v as Obj)
  return { number: need(isInt(o.number), o.number as number), letter: need(isStr(o.letter), o.letter as string) }
}

function parseResult(v: unknown): ScoreResult | null {
  if (v === null || v === undefined) return null
  const o = need(isObj(v), v as Obj)
  return {
    itemsInPlay: list(o.itemsInPlay ?? [], (x) => need(isInt(x), x as number)),
    groupPlace: list(o.groupPlace ?? [], (x) => need(isNum(x), x as number)),
    points: list(o.points ?? [], (x) => need(isNum(x), x as number)),
    standings: list(o.standings ?? [], (x) => {
      const s = need(isObj(x), x as Obj)
      return {
        player: need(isStr(s.player), s.player as string),
        place: need(isNum(s.place), s.place as number),
        bompoeng: need(isNum(s.bompoeng), s.bompoeng as number),
        likhet: isNum(s.likhet) ? s.likhet : null,
      }
    }),
    winners: list(o.winners ?? [], (x) => need(isStr(x), x as string)),
    inCompetition: list(o.inCompetition ?? [], (x) => need(isStr(x), x as string)),
    decidedBy: isStr(o.decidedBy) ? o.decidedBy : null,
    maxBompoeng: isNum(o.maxBompoeng) ? o.maxBompoeng : null,
  }
}

export function parseReply(body: unknown): Reply {
  if (isObj(body) && body.ok === true && 'result' in body) return { ok: true, result: body.result }
  if (isObj(body) && body.ok === false && (SERVER_CODES as readonly unknown[]).includes(body.code)) {
    return { ok: false, code: body.code as ServerCode }
  }
  return { ok: false, code: 'internal' }
}

export function parseState(v: unknown): GameState | null {
  try {
    const o = need(isObj(v), v as Obj)
    const g = need(isObj(o.game), o.game as Obj)
    const state: GameState = {
      game: {
        id: need(isStr(g.id), g.id as string),
        code: need(g.code === null || isStr(g.code), g.code as string | null),
        title: need(isStr(g.title), g.title as string),
        mode: need(isStr(g.mode), g.mode as string),
        phase: need(PHASES.includes(g.phase as string), g.phase as Phase),
        rev: need(isInt(g.rev), g.rev as number),
        beers: need(isInt(g.beers), g.beers as number),
        opened: g.opened === undefined ? 0 : need(isInt(g.opened), g.opened as number),
      },
      players: list(o.players, (x) => {
        const p = need(isObj(x), x as Obj)
        return {
          seat: need(isInt(p.seat), p.seat as number),
          nickname: need(isStr(p.nickname), p.nickname as string),
          host: need(typeof p.host === 'boolean', p.host as boolean),
          role: role(p.role),
          rated: need(isInt(p.rated), p.rated as number),
          locked: need(typeof p.locked === 'boolean', p.locked as boolean),
        }
      }),
      me: null,
    }
    if (o.me !== null) {
      const m = need(isObj(o.me), o.me as Obj)
      state.me = {
        seat: need(isInt(m.seat), m.seat as number),
        host: need(typeof m.host === 'boolean', m.host as boolean),
        role: role(m.role),
      }
    }
    if (o.beers !== undefined) state.beers = list(o.beers, (x) => need(isStr(x), x as string))
    if (o.progress !== undefined) {
      const p = need(isObj(o.progress), o.progress as Obj)
      state.progress = { done: need(isInt(p.done), p.done as number), total: need(isInt(p.total), p.total as number) }
    }
    if (o.wrap !== undefined) {
      const w = need(isObj(o.wrap), o.wrap as Obj)
      state.wrap = {
        current: w.current === null ? null : letterName(w.current),
        left: need(isInt(w.left), w.left as number),
        wrapped: list(w.wrapped, letterName),
      }
    }
    if (o.shuffle !== undefined) {
      const s = need(isObj(o.shuffle), o.shuffle as Obj)
      state.shuffle = {
        started: need(typeof s.started === 'boolean', s.started as boolean),
        letters: list(s.letters, (x) => need(isStr(x), x as string)),
        current: s.current === null ? null : numberLetter(s.current),
        pairs: list(s.pairs, numberLetter),
      }
    }
    if (o.mine !== undefined) {
      const m = need(isObj(o.mine), o.mine as Obj)
      state.mine = {
        scores: list(m.scores, score),
        order: list(m.order, (x) => need(isInt(x), x as number)),
        locked: need(typeof m.locked === 'boolean', m.locked as boolean),
        guesses: list(m.guesses ?? [], (x) => {
          const q = need(isObj(x), x as Obj)
          return { number: need(isInt(q.number), q.number as number), item: need(isStr(q.item), q.item as string) }
        }),
      }
    }
    if (o.notes !== undefined) {
      state.notes = list(o.notes, (x) => {
        const q = need(isObj(x), x as Obj)
        return { number: need(isInt(q.number), q.number as number), text: need(isStr(q.text), q.text as string) }
      })
    }
    if (o.options !== undefined) {
      state.options = list(o.options, (x) => {
        const q = need(isObj(x), x as Obj)
        return { id: need(isStr(q.id), q.id as string), name: need(isStr(q.name), q.name as string) }
      })
    }
    if (o.reveal !== undefined) {
      const r = need(isObj(o.reveal), o.reveal as Obj)
      state.reveal = {
        beers: list(r.beers, (x) => ({ ...numberLetter(x), name: letterName(x).name })),
        scores: list(r.scores, (x) => {
          const s = need(isObj(x), x as Obj)
          return { seat: need(isInt(s.seat), s.seat as number), scores: list(s.scores, score) }
        }),
        orders: list(r.orders ?? [], (x) => {
          const s = need(isObj(x), x as Obj)
          return { seat: need(isInt(s.seat), s.seat as number), order: list(s.order, (y) => need(isInt(y), y as number)) }
        }),
        result: parseResult(r.result),
        guesses: list(r.guesses ?? [], (x) => {
          const g = need(isObj(x), x as Obj)
          return {
            seat: need(isInt(g.seat), g.seat as number),
            correct: need(isInt(g.correct), g.correct as number),
            guesses: list(g.guesses, (y) => {
              const q = need(isObj(y), y as Obj)
              return {
                number: need(isInt(q.number), q.number as number),
                name: need(isStr(q.name), q.name as string),
                correct: need(typeof q.correct === 'boolean', q.correct as boolean),
              }
            }),
          }
        }),
      }
    }
    return state
  } catch (e) {
    if (e instanceof Bad) return null
    throw e
  }
}

/** Reads the `state` out of a command's result. */
export function stateOf(reply: Reply): Reply<GameState> {
  if (!reply.ok) return reply
  const state = isObj(reply.result) ? parseState(reply.result.state) : null
  return state === null ? { ok: false, code: 'internal' } : { ok: true, result: state }
}
