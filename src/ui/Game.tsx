import { useState } from 'react'
import { cmd } from '../backend/cmd.ts'
import { formatCode } from '../core/names.ts'
import { stateOf } from '../core/reply.ts'
import type { GameState, Player } from '../core/reply.ts'
import { href, isGameId } from '../core/route.ts'
import { errorText, fill, t } from '../core/texts.ts'
import { readMyGames } from '../game/myGames.ts'
import { useGame } from '../game/useGame.ts'
import type { GameView } from '../game/useGame.ts'
import { ConfirmDialog, Notice, QrCode } from './parts.tsx'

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
  if (state.game.phase !== 'lobby') return <Started state={state} />
  if (invite && state.game.code !== null) return <Invite state={state} />
  return <Lobby view={view} state={state} />
}

function Lobby({ view, state }: { view: GameView; state: GameState }) {
  const [removing, setRemoving] = useState<Player | null>(null)
  const [starting, setStarting] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const isHost = state.me?.host === true
  const me = state.players.find((p) => p.seat === state.me?.seat)

  async function run(name: string, args: Record<string, unknown>) {
    setFailure(null)
    const reply = stateOf(await cmd(name, { game: state.game.id, ...args }))
    if (reply.ok) view.apply(reply.result)
    else if (reply.code !== 'not_found') setFailure(errorText(reply.code))
  }

  const count = state.players.length
  return (
    <main className="shell">
      <h1>{state.game.title}</h1>
      <p className="lead">{isHost ? t['lobby.hostLead'] : fill(t['lobby.playerLead'], { name: me?.nickname ?? '' })}</p>
      {view.problem && <Notice tone="error">{errorText(view.problem)}</Notice>}
      {view.slow && !view.problem && <Notice>{t['lobby.slow']}</Notice>}
      {failure && <Notice tone="error">{failure}</Notice>}

      <h2>{fill(t['lobby.players'], { count })}</h2>
      <ul className="list" aria-live="polite">
        {state.players.map((p) => (
          <li key={p.seat} className="list-row">
            <span className="grow">
              {p.nickname}
              {p.host && <span className="tag">{t['lobby.markHost']}</span>}
              {p.seat === state.me?.seat && <span className="tag">{t['lobby.markYou']}</span>}
            </span>
            {isHost && !p.host && (
              <button type="button" className="button small secondary" onClick={() => setRemoving(p)}>
                {t['lobby.remove']}
              </button>
            )}
          </li>
        ))}
      </ul>

      <div className="stack">
        <a className="button secondary" href={href({ name: 'invite', id: state.game.id })}>
          {t['lobby.invite']}
        </a>
        {isHost && (
          <button type="button" className="button" onClick={() => setStarting(true)}>
            {t['lobby.start']}
          </button>
        )}
      </div>

      <ConfirmDialog
        open={removing !== null}
        title={fill(t['lobby.removeTitle'], { name: removing?.nickname ?? '' })}
        yes={t['lobby.removeYes']}
        onNo={() => setRemoving(null)}
        onYes={() => {
          const seat = removing?.seat
          setRemoving(null)
          if (seat !== undefined) void run('remove_player', { seat })
        }}
      >
        <p>{fill(t['lobby.removeBody'], { name: removing?.nickname ?? '' })}</p>
      </ConfirmDialog>

      <ConfirmDialog
        open={starting}
        title={t['lobby.startTitle']}
        yes={t['lobby.startYes']}
        no={t['lobby.startNo']}
        onNo={() => setStarting(false)}
        onYes={() => {
          setStarting(false)
          void run('start_game', {})
        }}
      >
        <p>{t['lobby.startBody']}</p>
        {count < 3 && <p className="warn">{t['lobby.warnUnder3']}</p>}
        {count === 3 && <p className="warn">{t['lobby.warn3']}</p>}
      </ConfirmDialog>
    </main>
  )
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

function Started({ state }: { state: GameState }) {
  return (
    <main className="shell">
      <p className="eyebrow">{state.game.title}</p>
      <h1>{t['started.heading']}</h1>
      <p>{t['started.body']}</p>
      <a className="button secondary" href={href({ name: 'home' })}>
        {t['common.home']}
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
        <a className="button secondary" href={href({ name: 'home' })}>
          {t['common.home']}
        </a>
      </div>
    </main>
  )
}
