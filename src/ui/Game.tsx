import { useState } from 'react'
import { formatCode } from '../core/names.ts'
import type { GameState } from '../core/reply.ts'
import { href, isGameId } from '../core/route.ts'
import { errorText, fill, t } from '../core/texts.ts'
import { readMyGames } from '../game/myGames.ts'
import { useGame } from '../game/useGame.ts'
import { Lobby } from './Lobby.tsx'
import { Notice, QrCode } from './parts.tsx'
import { Results, Shuffling, Wrapping } from './Play.tsx'
import { Tasting } from './Tasting.tsx'

export function GameScreen({ id, invite }: { id: string; invite: boolean }) {
  // Remember the code before a «Gone» answer removes the game from the list.
  const [knownCode] = useState(() => readMyGames().find((g) => g.id === id)?.code ?? '')
  if (!isGameId(id)) return <Gone code={knownCode} />
  return <Connected key={id} id={id} invite={invite} knownCode={knownCode} />
}

function Connected({ id, invite, knownCode }: { id: string; invite: boolean; knownCode: string }) {
  const view = useGame(id)
  if (view.gone) return <Gone code={view.state?.game.code ?? knownCode} />
  if (view.state === null) {
    return (
      <main className="shell">
        {view.problem ? <Notice tone="error">{errorText(view.problem)}</Notice> : <p>{t['common.loading']}</p>}
      </main>
    )
  }
  const state = view.state
  if (invite && state.game.code !== null) return <Invite state={state} />
  switch (state.game.phase) {
    case 'lobby':
      return <Lobby view={view} state={state} />
    case 'wrapping':
      return <Wrapping view={view} state={state} />
    case 'shuffling':
      return <Shuffling view={view} state={state} />
    case 'tasting':
      return <Tasting view={view} state={state} />
    case 'revealed':
      return <Results view={view} state={state} />
  }
}

function Invite({ state }: { state: GameState }) {
  const code = state.game.code ?? ''
  const link = `${location.origin}${location.pathname}${href({ name: 'join', code })}`
  const [copy, setCopy] = useState<'idle' | 'done' | 'failed'>('idle')
  const canShare = typeof navigator.share === 'function'

  return (
    <main className="shell">
      <h1>{t['invite.heading']}</h1>
      <p>{t['invite.scan']}</p>
      <div className="qr-card">
        <QrCode text={link} label={fill(t['invite.code'], { code: formatCode(code) })} />
      </div>
      <p className="code">{fill(t['invite.code'], { code: formatCode(code) })}</p>
      <div className="stack">
        <button
          type="button"
          className="button"
          onClick={() => {
            const done = navigator.clipboard?.writeText(link)
            if (done === undefined) setCopy('failed')
            else done.then(() => setCopy('done'), () => setCopy('failed'))
          }}
        >
          {t['invite.copy']}
        </button>
        {canShare && (
          <button
            type="button"
            className="button secondary"
            onClick={() => void navigator.share({ title: t['app.title'], text: t['invite.shareText'], url: link }).catch(() => {})}
          >
            {t['invite.share']}
          </button>
        )}
      </div>
      {copy === 'done' && <Notice>{t['invite.copied']}</Notice>}
      {copy === 'failed' && (
        <>
          <Notice tone="error">{t['invite.copyFailed']}</Notice>
          <input className="link-box" readOnly value={link} onFocus={(e) => e.target.select()} />
        </>
      )}
      <p className="small-print">{t['invite.note']}</p>
      <a className="button secondary" href={href({ name: 'game', id: state.game.id })}>
        {t['invite.back']}
      </a>
    </main>
  )
}

function Gone({ code }: { code: string }) {
  return (
    <main className="shell">
      <h1>{t['gone.heading']}</h1>
      <p>{t['gone.body']}</p>
      <div className="stack">
        <a className="button" href={href({ name: 'join', code })}>
          {t['gone.join']}
        </a>
        <a className="button secondary" href={href({ name: 'account', back: null })}>
          {t['gone.signIn']}
        </a>
        <a className="button secondary" href={href({ name: 'home' })}>
          {t['common.home']}
        </a>
      </div>
      <p className="hint">{t['gone.signInHint']}</p>
    </main>
  )
}
