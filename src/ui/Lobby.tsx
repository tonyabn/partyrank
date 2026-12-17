import { useState } from 'react'
import type { GameState, Player, Role } from '../core/reply.ts'
import { href } from '../core/route.ts'
import { errorText, fill, t } from '../core/texts.ts'
import type { GameView } from '../game/useGame.ts'
import { AccountNudge } from './Account.tsx'
import { ConfirmDialog, Notice } from './parts.tsx'
import { useRun } from './useRun.ts'

export function roleText(role: Role): string {
  return role === 'wrapper' ? t['role.wrapper'] : role === 'shuffler' ? t['role.shuffler'] : ''
}

export function PlayerRows({ state, extra }: { state: GameState; extra?: (p: Player) => React.ReactNode }) {
  return (
    <ul className="list" aria-live="polite">
      {state.players.map((p) => (
        <li key={p.seat} className="list-row">
          <span className="grow">
            {p.nickname}
            {p.host && <span className="tag">{t['lobby.markHost']}</span>}
            {p.role && <span className="tag">{roleText(p.role)}</span>}
            {p.seat === state.me?.seat && <span className="tag">{t['lobby.markYou']}</span>}
          </span>
          {extra?.(p)}
        </li>
      ))}
    </ul>
  )
}

export function StatusNotices({ view }: { view: GameView }) {
  return (
    <>
      {view.problem && <Notice tone="error">{errorText(view.problem)}</Notice>}
      {view.slow && !view.problem && <Notice>{t['lobby.slow']}</Notice>}
    </>
  )
}

export function Lobby({ view, state }: { view: GameView; state: GameState }) {
  const { run, busy, failure } = useRun(view, state.game.id, { invalid_input: t['setup.missing'] })
  const [removing, setRemoving] = useState<Player | null>(null)
  const isHost = state.me?.host === true
  const me = state.players.find((p) => p.seat === state.me?.seat)

  return (
    <main className="shell">
      <h1>{state.game.title}</h1>
      <p className="lead">
        {isHost ? t['lobby.hostLead'] : fill(t['lobby.playerLeadBlind'], { name: me?.nickname ?? '' })}
      </p>
      {state.me?.role && <Notice>{fill(t['lobby.youAre'], { role: roleText(state.me.role) })}</Notice>}
      <StatusNotices view={view} />
      {failure && <Notice tone="error">{failure}</Notice>}
      <AccountNudge gameId={state.game.id} />

      <h2>{fill(t['lobby.players'], { count: state.players.length })}</h2>
      <PlayerRows
        state={state}
        extra={(p) =>
          isHost && !p.host ? (
            <button type="button" className="button small secondary" onClick={() => setRemoving(p)}>
              {t['lobby.remove']}
            </button>
          ) : null
        }
      />

      <div className="stack">
        <a className="button secondary" href={href({ name: 'invite', id: state.game.id })}>
          {t['lobby.invite']}
        </a>
      </div>

      {isHost && <Setup state={state} run={run} busy={busy} />}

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
    </main>
  )
}

type Run = (name: string, args?: Record<string, unknown>) => Promise<boolean>

function Setup({ state, run, busy }: { state: GameState; run: Run; busy: boolean }) {
  const savedText = (state.beers ?? []).join('\n')
  const [text, setText] = useState(savedText)
  const [saved, setSaved] = useState(false)
  const [starting, setStarting] = useState(false)
  const names = text
    .split('\n')
    .map((s) => s.trim())
    .filter((s) => s !== '')
  // The server keeps the names alphabetical, so compare as sets of lines.
  const sorted = (list: string[]) => [...list].sort().join('\n')
  const dirty = sorted(names) !== sorted(state.beers ?? [])
  const wrapper = state.players.find((p) => p.role === 'wrapper')
  const shuffler = state.players.find((p) => p.role === 'shuffler')
  const ready = wrapper !== undefined && shuffler !== undefined && !dirty && state.game.beers >= 3 && state.game.beers <= 15

  const setRoles = (w: number | null, s: number | null) => run('set_roles', { wrapper: w, shuffler: s })
  const pickRandom = () => {
    const seats = state.players.map((p) => p.seat)
    const a = seats.splice(Math.floor(Math.random() * seats.length), 1)[0] ?? null
    const b = seats.length > 0 ? (seats[Math.floor(Math.random() * seats.length)] ?? null) : null
    void setRoles(a, b)
  }
  const seatSelect = (label: string, hint: string, value: number | undefined, onPick: (seat: number | null) => void) => (
    <div className="field">
      <label>
        {label}
        <select
          value={value ?? ''}
          onChange={(e) => onPick(e.target.value === '' ? null : Number(e.target.value))}
          disabled={busy}
        >
          <option value="">{t['setup.choose']}</option>
          {state.players.map((p) => (
            <option key={p.seat} value={p.seat}>
              {p.nickname}
            </option>
          ))}
        </select>
      </label>
      <p className="hint">{hint}</p>
    </div>
  )

  return (
    <section className="card">
      <h2>{t['setup.heading']}</h2>
      <div className="field">
        <label>
          {fill(t['setup.beers'], { count: names.length })}
          <textarea
            rows={Math.max(4, names.length + 1)}
            value={text}
            onChange={(e) => {
              setText(e.target.value)
              setSaved(false)
            }}
            autoComplete="off"
          />
        </label>
        <p className="hint">{t['setup.beersHint']}</p>
      </div>
      <button
        type="button"
        className="button secondary"
        disabled={busy || !dirty}
        onClick={() => void run('set_beers', { names }).then((ok) => setSaved(ok))}
      >
        {t['setup.beersSave']}
      </button>
      {saved && !dirty && <p className="hint">{t['setup.beersSaved']}</p>}

      {seatSelect(t['setup.wrapper'], t['setup.wrapperHint'], wrapper?.seat, (seat) =>
        void setRoles(seat, seat !== null && seat === shuffler?.seat ? null : (shuffler?.seat ?? null)),
      )}
      {seatSelect(t['setup.shuffler'], t['setup.shufflerHint'], shuffler?.seat, (seat) =>
        void setRoles(seat !== null && seat === wrapper?.seat ? null : (wrapper?.seat ?? null), seat),
      )}
      {state.players.length >= 2 && (
        <button type="button" className="button small secondary" disabled={busy} onClick={pickRandom}>
          {t['setup.random']}
        </button>
      )}

      <div className="stack">
        <button type="button" className="button" disabled={busy || !ready} onClick={() => setStarting(true)}>
          {t['setup.start']}
        </button>
        {!ready && <p className="hint">{t['setup.missing']}</p>}
      </div>

      <ConfirmDialog
        open={starting}
        title={t['setup.startTitle']}
        yes={t['lobby.startYes']}
        no={t['lobby.startNo']}
        onNo={() => setStarting(false)}
        onYes={() => {
          setStarting(false)
          void run('start_game')
        }}
      >
        <p>{fill(t['setup.startBody'], { wrapper: wrapper?.nickname ?? '' })}</p>
        {state.players.length < 3 && <p className="warn">{t['lobby.warnUnder3']}</p>}
        {state.players.length === 3 && <p className="warn">{t['lobby.warn3']}</p>}
      </ConfirmDialog>
    </section>
  )
}
