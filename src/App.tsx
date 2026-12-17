import { useSyncExternalStore } from 'react'
import { parseRoute } from './core/route.ts'
import { Account } from './ui/Account.tsx'
import { Create } from './ui/Create.tsx'
import { GameScreen } from './ui/Game.tsx'
import { Home } from './ui/Home.tsx'
import { Join } from './ui/Join.tsx'
import { InAppBanner } from './ui/parts.tsx'

const subscribe = (fn: () => void) => {
  window.addEventListener('hashchange', fn)
  return () => window.removeEventListener('hashchange', fn)
}
const getHash = () => location.hash

export function App() {
  const route = parseRoute(useSyncExternalStore(subscribe, getHash))
  let screen
  switch (route.name) {
    case 'home':
      screen = <Home />
      break
    case 'create':
      screen = <Create />
      break
    case 'join':
      screen = <Join key={route.code} initialCode={route.code} />
      break
    case 'account':
      screen = <Account back={route.back} />
      break
    case 'game':
    case 'invite':
      screen = <GameScreen key={route.id} id={route.id} invite={route.name === 'invite'} />
      break
  }
  return (
    <>
      <InAppBanner />
      {screen}
    </>
  )
}
