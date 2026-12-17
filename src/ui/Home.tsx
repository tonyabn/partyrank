import { useEffect, useState } from 'react'
import { useAccount } from '../backend/account.ts'
import { cmd, hasSession } from '../backend/cmd.ts'
import { probeBackend } from '../backend/probe.ts'
import type { Probe } from '../backend/probe.ts'
import { href } from '../core/route.ts'
import { errorText, fill, t } from '../core/texts.ts'
import { parseServerGames, readMyGames } from '../game/myGames.ts'
import { Notice } from './parts.tsx'
import { Sleeping } from './Sleeping.tsx'

export function Home() {
  const [probe, setProbe] = useState<Probe | null>(null)
  const [games, setGames] = useState<{ id: string; title: string }[]>(() => readMyGames().slice(0, 5))
  const account = useAccount()

  // The server knows every game this account is in, also those joined on another phone.
  useEffect(() => {
    let alive = true
    void (async () => {
      if (!(await hasSession())) return
      const reply = await cmd('my_games')
      const list = reply.ok ? parseServerGames(reply.result) : null
      if (alive && list !== null) setGames(list.slice(0, 8))
    })()
    return () => {
      alive = false
    }
  }, [account?.kind])

  useEffect(() => {
    let alive = true
    void probeBackend().then((p) => alive && setProbe(p))
    return () => {
      alive = false
    }
  }, [])

  if (probe === 'paused') return <Sleeping onRetry={() => location.reload()} />

  return (
    <main className="shell">
      <h1>{t['app.title']}</h1>
      <p className="lead">{t['home.lead']}</p>
      {account !== null && (
        <p className="account-line">
          {account.kind === 'user' ? (
            <>
              {fill(t['home.signedIn'], { name: account.username })}{' '}
              <a href={href({ name: 'account', back: null })}>{t['home.accountLink']}</a>
            </>
          ) : (
            <a href={href({ name: 'account', back: null })}>{t['home.signIn']}</a>
          )}
        </p>
      )}
      {probe === 'offline' && <Notice tone="error">{errorText('offline')}</Notice>}

      <div className="stack">
        <a className="button" href={href({ name: 'join', code: '' })}>
          {t['home.join']}
        </a>
        <a className="button secondary" href={href({ name: 'create' })}>
          {t['home.create']}
        </a>
      </div>

      {games.length > 0 && (
        <section>
          <h2>{t['home.yourGames']}</h2>
          <ul className="list">
            {games.map((g) => (
              <li key={g.id} className="list-row">
                <span className="grow">{g.title}</span>
                <a className="button small" href={href({ name: 'game', id: g.id })}>
                  {t['home.continue']}
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section>
        <h2>{t['home.howTitle']}</h2>
        <ol className="how">
          <li>{t['home.how1']}</li>
          <li>{t['home.how2']}</li>
          <li>{t['home.how3']}</li>
        </ol>
        <p className="small-print">{t['home.privacy']}</p>
      </section>
    </main>
  )
}
