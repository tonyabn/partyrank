// «Spillene dine»: the games this phone is in, kept in localStorage so a player
// can find their way back. Only ids, titles and codes; nothing secret.

export interface MyGame {
  id: string
  title: string
  code: string | null
  savedAt: number
}

const KEY = 'rankingspill:games'
const MAX = 10

export function readMyGames(): MyGame[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter(
        (g): g is MyGame =>
          typeof g === 'object' &&
          g !== null &&
          typeof g.id === 'string' &&
          typeof g.title === 'string' &&
          (g.code === null || typeof g.code === 'string') &&
          typeof g.savedAt === 'number',
      )
      .sort((a, b) => b.savedAt - a.savedAt)
  } catch {
    return []
  }
}

function write(games: MyGame[]) {
  try {
    localStorage.setItem(KEY, JSON.stringify(games.slice(0, MAX)))
  } catch {
    // Private mode or full storage: the list is a convenience only.
  }
}

export function saveMyGame(game: { id: string; title: string; code: string | null }) {
  const others = readMyGames().filter((g) => g.id !== game.id)
  write([{ ...game, savedAt: Date.now() }, ...others])
}

export function updateMyGame(game: { id: string; title: string; code: string | null }) {
  const games = readMyGames()
  const found = games.find((g) => g.id === game.id)
  if (found === undefined || (found.title === game.title && found.code === game.code)) return
  write(games.map((g) => (g.id === game.id ? { ...g, title: game.title, code: game.code } : g)))
}

export function forgetMyGame(id: string) {
  write(readMyGames().filter((g) => g.id !== id))
}

/** Forgets every game on this phone, when another account signs in or this one signs out. */
export function forgetAllMyGames() {
  write([])
}

/** The account's own games as the server knows them, newest first; null if it could not ask. */
export function parseServerGames(result: unknown): { id: string; title: string; code: string | null; phase: string }[] | null {
  if (typeof result !== 'object' || result === null) return null
  const games = (result as { games?: unknown }).games
  if (!Array.isArray(games)) return null
  const out = []
  for (const g of games) {
    if (typeof g !== 'object' || g === null) return null
    const { id, title, code, phase } = g as Record<string, unknown>
    if (typeof id !== 'string' || typeof title !== 'string' || typeof phase !== 'string') return null
    if (code !== null && typeof code !== 'string') return null
    out.push({ id, title, code, phase })
  }
  return out
}

/** Replaces this phone's list with the account's own games from the server. */
export function replaceMyGames(games: { id: string; title: string; code: string | null }[]) {
  const now = Date.now()
  write(games.map((g, i) => ({ id: g.id, title: g.title, code: g.code, savedAt: now - i })))
}
