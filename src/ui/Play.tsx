import { useState } from 'react'
import { describeLikeness } from '../core/likeness.ts'
import { FunFacts } from './FunFacts.tsx'
import type { GameState } from '../core/reply.ts'
import { fill, t } from '../core/texts.ts'
import type { GameView } from '../game/useGame.ts'
import { PlayerRows, StatusNotices } from './Lobby.tsx'
import { ConfirmDialog, Notice } from './parts.tsx'
import { useRun } from './useRun.ts'

type Props = { view: GameView; state: GameState }


const nameOf = (state: GameState, seat: number) => state.players.find((p) => p.seat === seat)?.nickname ?? `#${seat}`
const nameOfRole = (state: GameState, role: 'wrapper' | 'shuffler') =>
  state.players.find((p) => p.role === role)?.nickname ?? ''

/** Everyone who is not doing the bottle step sees only how far it has come. */
function Waiting({ view, state, note }: Props & { note?: string }) {
  const wrapping = state.game.phase === 'wrapping'
  const p = state.progress ?? { done: 0, total: 0 }
  return (
    <main className="shell">
      <p className="eyebrow">{state.game.title}</p>
      {note && <Notice>{note}</Notice>}
      <h1>
        {fill(wrapping ? t['wait.wrapping'] : t['wait.shuffling'], {
          name: nameOfRole(state, wrapping ? 'wrapper' : 'shuffler'),
          done: p.done,
          total: p.total,
        })}
      </h1>
      <progress className="meter" max={Math.max(p.total, 1)} value={p.done} />
      <p>{t['wait.rule']}</p>
      {wrapping && state.me?.role === 'shuffler' && <Notice>{t['wait.shufflerNext']}</Notice>}
      {state.me?.host && wrapping && <HandRole view={view} state={state} role="wrapper" />}
      {state.me?.host && <HandRole view={view} state={state} role="shuffler" />}
      <StatusNotices view={view} />
      <PlayerRows state={state} />
    </main>
  )
}

/** Host only: when the innpakker or stokker must leave, someone else takes over. */
function HandRole({ view, state, role }: Props & { role: 'wrapper' | 'shuffler' }) {
  const { run, busy, failure } = useRun(view, state.game.id, { invalid_input: t['hand.refused'] })
  const [seat, setSeat] = useState<number | null>(null)
  const [asking, setAsking] = useState(false)
  const holder = state.players.find((p) => p.role === role)
  if (holder === undefined) return null
  const word = t[role === 'wrapper' ? 'role.wrapper' : 'role.shuffler']
  const others = state.players.filter((p) => p.role === null)
  const pick = seat !== null && others.some((p) => p.seat === seat) ? seat : null
  const words = { name: holder.nickname, old: holder.nickname, new: pick === null ? '' : nameOf(state, pick), role: word }
  return (
    <details className="card">
      <summary>{fill(t['hand.summary'], words)}</summary>
      <p className="hint">{fill(t['hand.lead'], words)}</p>
      <div className="field">
        <label>
          {fill(t['hand.pick'], words)}
          <select value={pick ?? ''} disabled={busy} onChange={(e) => setSeat(e.target.value === '' ? null : Number(e.target.value))}>
            <option value="">{t['setup.choose']}</option>
            {others.map((p) => (
              <option key={p.seat} value={p.seat}>
                {p.nickname}
              </option>
            ))}
          </select>
        </label>
      </div>
      {failure && <p className="warn">{failure}</p>}
      <button type="button" className="button secondary" disabled={busy || pick === null} onClick={() => setAsking(true)}>
        {t['hand.button']}
      </button>
      <ConfirmDialog
        open={asking}
        title={fill(t['hand.title'], words)}
        yes={t['hand.yes']}
        onNo={() => setAsking(false)}
        onYes={async () => {
          setAsking(false)
          if (pick !== null && (await run('hand_role', { role, seat: pick }))) setSeat(null)
        }}
      >
        <p>{fill(t['hand.body'], words)}</p>
      </ConfirmDialog>
    </details>
  )
}

export function Wrapping({ view, state }: Props) {
  const wrap = state.wrap
  const { run, busy, failure } = useRun(view, state.game.id)
  const [extra, setExtra] = useState('')
  const [locking, setLocking] = useState(false)
  if (wrap === undefined) return <Waiting view={view} state={state} />
  const shuffler = nameOfRole(state, 'shuffler')

  return (
    <main className="shell">
      <h1>{t['wrap.heading']}</h1>
      <p>{t['wrap.intro']}</p>
      <StatusNotices view={view} />
      {failure && <Notice tone="error">{failure}</Notice>}

      {wrap.current ? (
        <section className="card big-card">
          <p className="big-letter" aria-hidden="true">
            {wrap.current.letter}
          </p>
          <h2>{fill(t['wrap.card'], { letter: wrap.current.letter })}</h2>
          <p>{fill(t['wrap.cardBody'], { name: wrap.current.name, letter: wrap.current.letter })}</p>
          <div className="stack">
            <button type="button" className="button" disabled={busy} onClick={() => void run('wrap', { step: 'done' })}>
              {t['wrap.done']}
            </button>
            <button
              type="button"
              className="button secondary"
              disabled={busy}
              onClick={() => void run('wrap', { step: 'missing' })}
            >
              {t['wrap.missing']}
            </button>
          </div>
          <p className="hint">{fill(t['wrap.left'], { count: wrap.left })}</p>
        </section>
      ) : (
        <section className="card">
          <p>{t['wrap.summary']}</p>
          <ul className="list">
            {wrap.wrapped.map((w) => (
              <li key={w.letter} className="list-row">
                <strong className="pair">{w.letter}</strong>
                <span className="grow">{w.name}</span>
              </li>
            ))}
          </ul>
          <form
            className="inline-form"
            onSubmit={(e) => {
              e.preventDefault()
              void run('wrap', { step: 'add', name: extra }).then((ok) => ok && setExtra(''))
            }}
          >
            <label>
              {t['wrap.extraTitle']}
              <input value={extra} maxLength={60} placeholder={t['wrap.extraLabel']} onChange={(e) => setExtra(e.target.value)} />
            </label>
            <button type="submit" className="button small secondary" disabled={busy || extra.trim() === ''}>
              {t['wrap.extraAdd']}
            </button>
          </form>
          <button type="button" className="button" disabled={busy} onClick={() => setLocking(true)}>
            {t['wrap.lock']}
          </button>
        </section>
      )}

      <ConfirmDialog
        open={locking}
        title={t['wrap.lockTitle']}
        yes={t['wrap.lock']}
        onNo={() => setLocking(false)}
        onYes={() => {
          setLocking(false)
          void run('wrap_lock')
        }}
      >
        <p>{fill(t['wrap.lockBody'], { name: shuffler })}</p>
      </ConfirmDialog>
    </main>
  )
}

export function Shuffling({ view, state }: Props) {
  const sh = state.shuffle
  const { run, busy, failure } = useRun(view, state.game.id)
  const [mismatch, setMismatch] = useState(false)
  const [locking, setLocking] = useState(false)
  // The innpakker has just locked: they get a plain «step away» screen.
  if (sh === undefined) {
    const note = state.me?.role === 'wrapper' ? fill(t['wrap.locked'], { name: nameOfRole(state, 'shuffler') }) : undefined
    return <Waiting view={view} state={state} note={note} />
  }

  const allDone = sh.started && sh.current === null
  return (
    <main className="shell">
      <h1>{t['shuffle.heading']}</h1>
      <StatusNotices view={view} />
      {failure && <Notice tone="error">{failure}</Notice>}

      {!sh.started && (
        <section className="card">
          <p>{t['shuffle.intro']}</p>
          <p className="lead">
            {fill(t['shuffle.check'], { count: sh.letters.length, letters: sh.letters.join(' ') })}
          </p>
          <div className="stack">
            <button type="button" className="button" disabled={busy} onClick={() => void run('shuffle', { step: 'start' })}>
              {t['shuffle.yes']}
            </button>
            <button type="button" className="button secondary" onClick={() => setMismatch(true)}>
              {t['shuffle.no']}
            </button>
          </div>
          {mismatch && <Notice tone="error">{t['shuffle.noHelp']}</Notice>}
        </section>
      )}

      {sh.current && (
        <section className="card big-card">
          <p className="big-letter" aria-hidden="true">
            {sh.current.number}
          </p>
          <h2>{fill(t['shuffle.card'], { number: sh.current.number })}</h2>
          <p>{fill(t['shuffle.cardBody'], { number: sh.current.number, letter: sh.current.letter })}</p>
          <button type="button" className="button" disabled={busy} onClick={() => void run('shuffle', { step: 'done' })}>
            {t['shuffle.done']}
          </button>
        </section>
      )}

      {allDone && (
        <section className="card">
          <p>{t['shuffle.control']}</p>
          <ul className="list">
            {sh.pairs.map((p) => (
              <li key={p.number} className="list-row">
                <strong className="pair">{p.number}</strong>
                <span className="grow">= {p.letter}</span>
              </li>
            ))}
          </ul>
          <p className="lead">{t['shuffle.remove']}</p>
          <button type="button" className="button" disabled={busy} onClick={() => setLocking(true)}>
            {t['shuffle.lock']}
          </button>
        </section>
      )}

      <ConfirmDialog
        open={locking}
        title={t['shuffle.lockTitle']}
        yes={t['shuffle.lock']}
        onNo={() => setLocking(false)}
        onYes={() => {
          setLocking(false)
          void run('shuffle_lock')
        }}
      >
        <p>{t['shuffle.lockBody']}</p>
      </ConfirmDialog>
    </main>
  )
}

export function Results({ view, state }: Props) {
  const reveal = state.reveal
  if (reveal === undefined) return null
  const result = reveal.result
  const beer = (n: number) => reveal.beers.find((b) => b.number === n)
  const inCompetition = result?.inCompetition ?? []
  // With fewer than three in the ranking it has no winner; the guessing contest decides instead.
  const small = result !== null && result.standings.length === 0 && inCompetition.length > 0
  const guessWin = guessWinners(state)
  const winners = (small ? guessWin.map(String) : (result?.winners ?? [])).map((s) => nameOf(state, Number(s)))
  const inPlay = result?.itemsInPlay ?? []
  const group = inPlay
    .map((n, i) => ({ n, place: result?.groupPlace[i] ?? 0, points: result?.points[i] ?? null }))
    .sort((a, b) => a.place - b.place || a.n - b.n)
  const counted = new Set(inCompetition)
  const outside = state.players.filter((p) => result !== null && !counted.has(String(p.seat)))
  const likhet = (result?.standings ?? []).some((s) => s.likhet !== null)

  return (
    <main className="shell">
      <p className="eyebrow">{state.game.title}</p>
      <h1>{t['result.heading']}</h1>
      <StatusNotices view={view} />

      <section className="card">
        <p className="lead winner">
          {winners.length === 0
            ? small
              ? t['result.smallNoWinner']
              : t['result.noWinner']
            : fill(winners.length === 1 ? t['result.winner'] : t['result.winners'], { names: winners.join(' og ') })}
        </p>
        {small && <p className="hint">{t['result.smallDecided']}</p>}
        {result?.decidedBy === 'toppen' && <p className="hint">{t['result.decidedBy.toppen']}</p>}
      </section>

      <h2>{t['result.group']}</h2>
      <ol className="list">
        {group.map(({ n, place, points }) => {
          const b = beer(n)
          // Beers level with each other share an averaged place (1.5); show the
          // place they start at (1.) and mark it as shared.
          const shown = 1 + group.filter((g) => g.place < place).length
          const shared = group.filter((g) => g.place === place).length > 1
          return (
            <li key={n} className="list-row">
              <span className="grow">
                {fill(t['result.groupRow'], { place: shown, name: b?.name ?? '' })}
                {shared && <span className="tag">{t['result.shared']}</span>}
              </span>
              <span className="hint">
                {points !== null && <>{fill(t['result.points'], { points })} · </>}
                {fill(t['result.number'], { number: n })} · {b?.letter}
              </span>
            </li>
          )
        })}
      </ol>

      <h2>{t['result.standings']}</h2>
      {small && <p className="hint">{t['result.smallStandings']}</p>}
      {!small && (
        <ol className="list">
          {(result?.standings ?? []).map((s) => (
          <li key={s.player} className="list-row">
            <span className="grow">
              {s.place}. {nameOf(state, Number(s.player))}
              {s.likhet !== null && <LikenessNote state={state} seat={Number(s.player)} />}
            </span>
            <span className="hint">
              {s.likhet === null ? fill(t['result.bom'], { count: s.bompoeng }) : fill(t['result.likhet'], { percent: percent(s.likhet) })}
            </span>
          </li>
          ))}
        </ol>
      )}
      {!small && likhet && <p className="hint">{t['result.likhetHow']}</p>}
      {!small && new Set((result?.standings ?? []).map((s) => (likhet ? s.likhet : s.bompoeng))).size < (result?.standings ?? []).length && (
        <p className="hint">{t[likhet ? 'result.tieRuleLikhet' : 'result.tieRule']}</p>
      )}
      {outside.length > 0 && (
        <p className="hint">
          {t['result.outside']}: {outside.map((p) => p.nickname).join(', ')}
        </p>
      )}

      <FunFacts state={state} />

      {(state.notes ?? []).length > 0 && (
        <>
          <h2>{t['result.notes']}</h2>
          <ul className="list">
            {(state.notes ?? []).map((note) => (
              <li key={note.number} className="list-row">
                <span className="grow">
                  <strong>{fill(t['result.noteRow'], { number: note.number, name: beer(note.number)?.name ?? '' })}</strong>
                  <span className="note-text">{note.text}</span>
                </span>
              </li>
            ))}
          </ul>
          <p className="hint">{t['note.private']}</p>
        </>
      )}

      {reveal.guesses.some((g) => g.guesses.length > 0) && <Guessing state={state} />}

      <h2>{t['result.table']}</h2>
      <div className="table-wrap">
        <table className="score-table">
          <thead>
            <tr>
              <th scope="col">{t['result.beer']}</th>
              {reveal.orders.map((s) => (
                <th key={s.seat} scope="col">
                  {nameOf(state, s.seat)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {reveal.beers.map((b) => (
              <tr key={b.number}>
                <th scope="row">
                  {b.number}. {b.name}
                </th>
                {reveal.orders.map((s) => {
                  const at = s.order.indexOf(b.number)
                  return <td key={s.seat}>{at === -1 ? '–' : `${at + 1}.`}</td>
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </main>
  )
}

/** Seats with the most right guesses, or none when nobody guessed right. */
const percent = (n: number) => n.toLocaleString('nb-NO', { maximumFractionDigits: 1 })

/** One line under a player in the standings: how their list differs from the group's. */
function LikenessNote({ state, seat }: { state: GameState; seat: number }) {
  const reveal = state.reveal
  const result = reveal?.result
  const order = reveal?.orders.find((o) => o.seat === seat)?.order
  if (!reveal || !result || !order) return null
  const places = new Map(result.itemsInPlay.map((n, i) => [n, result.groupPlace[i] ?? 0]))
  const l = describeLikeness(order, places)
  const name = (n: number) => reveal.beers.find((b) => b.number === n)?.name ?? ''
  const parts = l.moves.map((m) => fill(t['likeness.move'], { name: name(m.item), group: m.group, mine: m.mine }))
  if (l.more > 0) parts.push(fill(t['likeness.more'], { count: l.more }))
  return (
    <span className="hint likeness">
      {t[`likeness.${l.kind}`]}
      {parts.length > 0 && <> – {parts.join(', ')}</>}
    </span>
  )
}

function guessWinners(state: GameState): number[] {
  const rows = state.reveal?.guesses ?? []
  const best = Math.max(0, ...rows.map((r) => r.correct))
  return best > 0 ? rows.filter((r) => r.correct === best).map((r) => r.seat) : []
}

function Guessing({ state }: { state: GameState }) {
  const reveal = state.reveal
  if (reveal === undefined) return null
  const total = reveal.beers.length
  const rows = [...reveal.guesses].sort((a, b) => b.correct - a.correct || a.seat - b.seat)
  const best = rows[0]?.correct ?? 0
  const winners = best > 0 ? rows.filter((r) => r.correct === best).map((r) => nameOf(state, r.seat)) : []
  return (
    <>
      <h2>{t['result.guessing']}</h2>
      <section className="card guess-card">
        <p className="lead">
          {winners.length > 0 ? fill(t['result.guessWinner'], { names: winners.join(' og ') }) : t['result.guessNone']}
        </p>
        <p className="hint">{t['result.guessOpen']}</p>
        <ol className="list">
          {rows.map((r) => (
            <li key={r.seat} className="guess-player">
              <details>
                <summary className="list-row">
                  <span className="grow">{nameOf(state, r.seat)}</span>
                  <span className="hint">{fill(t['result.guessRow'], { correct: r.correct, total })}</span>
                </summary>
                <ul className="guess-detail">
                  {reveal.beers.map((b) => {
                    const g = r.guesses.find((x) => x.number === b.number)
                    return (
                      <li key={b.number} className={g?.correct ? 'right' : 'wrong'}>
                        <span className="drink-no">{b.number}</span>
                        <span className="grow">
                          {g ? g.name : <span className="muted">{t['taste.noGuess']}</span>}
                          {!g?.correct && <span className="muted"> · {fill(t['result.guessWas'], { name: b.name })}</span>}
                        </span>
                        <span aria-label={g?.correct ? t['result.guessRight'] : t['result.guessWrong']}>{g?.correct ? '✓' : '✗'}</span>
                      </li>
                    )
                  })}
                </ul>
              </details>
            </li>
          ))}
        </ol>
      </section>
    </>
  )
}
