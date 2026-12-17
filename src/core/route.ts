// Hash routes. GitHub Pages cannot rewrite unknown paths, and a fragment never
// leaves the phone.

export type Route =
  | { name: 'home' }
  | { name: 'create' }
  | { name: 'join'; code: string }
  | { name: 'game'; id: string }
  | { name: 'invite'; id: string }
  | { name: 'account'; back: string | null }

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export function parseRoute(hash: string): Route {
  const parts = hash.replace(/^#/, '').replace(/^\/+/, '').split('/')
  const [head, arg, tail] = parts
  if (head === 'ny' && parts.length === 1) return { name: 'create' }
  if (head === 'j' && parts.length <= 2) {
    return { name: 'join', code: (arg ?? '').replace(/[^0-9]/g, '').slice(0, 8) }
  }
  if (head === 'bruker' && parts.length <= 2) {
    const back = arg?.toLowerCase() ?? ''
    return { name: 'account', back: UUID.test(back) ? back : null }
  }
  if (head === 'g' && arg !== undefined) {
    const id = arg.toLowerCase()
    if (UUID.test(id)) {
      if (parts.length === 2) return { name: 'game', id }
      if (parts.length === 3 && tail === 'inviter') return { name: 'invite', id }
    }
    // A malformed id still opens the game screen, which shows «Gone».
    if (parts.length === 2) return { name: 'game', id }
  }
  return { name: 'home' }
}

export function href(route: Route): string {
  switch (route.name) {
    case 'home':
      return '#/'
    case 'create':
      return '#/ny'
    case 'join':
      return route.code === '' ? '#/j' : `#/j/${route.code}`
    case 'game':
      return `#/g/${route.id}`
    case 'invite':
      return `#/g/${route.id}/inviter`
    case 'account':
      return route.back === null ? '#/bruker' : `#/bruker/${route.back}`
  }
}

export function isGameId(id: string): boolean {
  return UUID.test(id)
}
