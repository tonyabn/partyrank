import { useState } from 'react'
import { moveInList, myList } from '../core/mylist.ts'
import type { GameState } from '../core/reply.ts'
import { fill, t } from '../core/texts.ts'
import type { GameView } from '../game/useGame.ts'
import { PlayerRows, StatusNotices } from './Lobby.tsx'
import { ConfirmDialog, Notice } from './parts.tsx'
import { useRun } from './useRun.ts'

type Props = { view: GameView; state: GameState }

const NORWEGIAN = new Intl.Collator('nb', { sensitivity: 'base' })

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
      <StatusNotices view={view} />
      <PlayerRows state={state} />
    </main>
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

export function Tasting({ view, state }: Props) {
  const { run, busy, failure } = useRun(view, state.game.id)
  const [revealing, setRevealing] = useState(false)
  const mine = state.mine ?? { scores: [], order: [], locked: false, guesses: [] }
  const total = state.game.beers
  const scoreOf = (n: number) => mine.scores.find((s) => s.number === n)?.score ?? null
  // The guessing list: every beer in play, in Norwegian order (Aa sorts as Å).
  const options = [...(state.options ?? [])].sort((a, b) => NORWEGIAN.compare(a.name, b.name))
  const guesses = mine.guesses ?? []
  const guessOf = (n: number) => guesses.find((g) => g.number === n)?.item ?? null
  const guessName = (n: number) => options.find((o) => o.id === guessOf(n))?.name ?? null
  const numberGuessed = (item: string) => guesses.find((g) => g.item === item)?.number ?? null
  // Every drink needs both a score and a guess before the list can be locked.
  const needsGuess = options.length > 0
  const unrated = Array.from({ length: total }, (_, i) => i + 1).filter(
    (n) => scoreOf(n) === null || (needsGuess && guessOf(n) === null),
  )
  const missingScores = Array.from({ length: total }, (_, i) => i + 1).filter((n) => scoreOf(n) === null).length
  const missingGuesses = needsGuess ? total - guesses.length : 0
  // The drink on screen, or null for the player's list.
  const [at, setAt] = useState<number | null>(() => (mine.locked ? null : (unrated[0] ?? null)))
  const [picked, setPicked] = useState<number | null>(() => (at === null ? null : scoreOf(at)))
  const [moved, setMoved] = useState<string | null>(null)

  const go = (n: number | null) => {
    setAt(n)
    setPicked(n === null ? null : scoreOf(n))
    setMoved(null)
    window.scrollTo(0, 0)
  }

  async function guess(n: number, item: string) {
    const from = item === '' ? null : numberGuessed(item)
    if (!(await run('guess', { number: n, item: item === '' ? null : item }))) return
    const name = options.find((o) => o.id === item)?.name ?? ''
    setMoved(from !== null && from !== n ? fill(t['guess.moved'], { name, number: from }) : null)
  }
  // After drink n: the next unrated drink after it, else any unrated one, else the list.
  const nextAfter = (n: number) => unrated.find((u) => u > n) ?? unrated.find((u) => u !== n) ?? null

  async function save(n: number) {
    if (picked === null) return
    if (picked !== scoreOf(n) && !(await run('rate', { number: n, score: picked }))) return
    const left = unrated.filter((u) => u !== n)
    go(left.find((u) => u > n) ?? left[0] ?? null)
  }

  if (at !== null && !mine.locked) {
    const rated = total - unrated.length
    return (
      <main className="shell">
        <p className="eyebrow">{state.game.title}</p>
        <h1>{fill(t['taste.drink'], { number: at, total })}</h1>
        <progress className="meter" max={total} value={rated} aria-label={fill(t['taste.statusRow'], { rated, total })} />
        <StatusNotices view={view} />
        {failure && <Notice tone="error">{failure}</Notice>}

        <section className="card rate-card">
          <h2>{t['taste.question']}</h2>
          <div className="score-row" role="group" aria-label={t['taste.question']}>
            {[1, 2, 3, 4, 5].map((s) => (
              <button
                key={s}
                type="button"
                className={`score${picked === s ? ' chosen' : ''}`}
                aria-pressed={picked === s}
                disabled={busy}
                onClick={() => setPicked(s)}
              >
                {s}
              </button>
            ))}
          </div>
          {options.length > 0 && (
            <div className="field guess-field">
              <label>
                {t['guess.label']}
                <select value={guessOf(at) ?? ''} disabled={busy} onChange={(e) => void guess(at, e.target.value)}>
                  <option value="">{t['guess.none']}</option>
                  {options.map((o) => {
                    const on = numberGuessed(o.id)
                    return (
                      <option key={o.id} value={o.id}>
                        {on !== null && on !== at ? fill(t['guess.elsewhere'], { name: o.name, number: on }) : o.name}
                      </option>
                    )
                  })}
                </select>
              </label>
              {moved && <p className="hint">{moved}</p>}
            </div>
          )}
          {(picked === null || (needsGuess && guessOf(at) === null)) && (
            <p className="hint">{picked === null && needsGuess && guessOf(at) === null ? t['taste.needBoth'] : picked === null ? t['taste.needScore'] : t['taste.needGuess']}</p>
          )}
          <button
            type="button"
            className="button"
            disabled={busy || picked === null || (needsGuess && guessOf(at) === null)}
            onClick={() => void save(at)}
          >
            {unrated.filter((u) => u !== at).length === 0 ? t['taste.saveLast'] : t['taste.saveNext']}
          </button>
          <p className="hint">{t['taste.lead']}</p>
        </section>

        <div className="row-between">
          {at > 1 ? (
            <button type="button" className="linkish" disabled={busy} onClick={() => go(at - 1)}>
              {t['taste.prev']}
            </button>
          ) : (
            <span />
          )}
          <button type="button" className="linkish" disabled={busy} onClick={() => go(nextAfter(at))}>
            {t['taste.skip']}
          </button>
        </div>
        <p className="center">
          <button type="button" className="linkish" disabled={busy} onClick={() => go(null)}>
            {t['taste.toList']}
          </button>
        </p>
      </main>
    )
  }

  const list = myList(mine.scores, mine.order)
  const isHost = state.me?.host === true
  const unlocked = state.players.filter((p) => !p.locked).map((p) => p.nickname)

  return (
    <main className="shell">
      <p className="eyebrow">{state.game.title}</p>
      <h1>{t['taste.all']}</h1>
      <StatusNotices view={view} />
      {failure && <Notice tone="error">{failure}</Notice>}

      <section className="card all-card">
        {!mine.locked && <p className="hint">{t['taste.allHint']}</p>}
        <ul className="list">
          {Array.from({ length: total }, (_, i) => i + 1).map((n) => {
            const score = scoreOf(n)
            const name = guessName(n)
            const body = (
              <>
                <span className="drink-no">{n}</span>
                <span className="grow">
                  <span className={name ? '' : 'muted'}>{name ?? t['taste.noGuess']}</span>
                </span>
                <span className={score === null ? 'pill-score empty' : 'pill-score'}>{score ?? '–'}</span>
              </>
            )
            return (
              <li key={n} className="list-row">
                {mine.locked ? (
                  body
                ) : (
                  <button type="button" className="row-button" onClick={() => go(n)} aria-label={fill(t['taste.short'], { number: n })}>
                    {body}
                  </button>
                )}
              </li>
            )
          })}
        </ul>
        {!mine.locked && missingScores > 0 && <p className="warn">{fill(t['taste.missing'], { count: missingScores })}</p>}
        {!mine.locked && missingGuesses > 0 && <p className="warn">{fill(t['taste.missingGuess'], { count: missingGuesses })}</p>}
      </section>

      <h2>{t['taste.myList']}</h2>
      <section className="card">
        {list.length > 0 && <p className="hint">{t['taste.myListHint']}</p>}
        <ol className="list">
          {list.map((s, i) => (
            <li key={s.number} className="list-row">
              <span className="grow">
                <strong>{s.score}</strong> · {fill(t['taste.short'], { number: s.number })}
                {guessName(s.number) && <span className="muted"> · {guessName(s.number)}</span>}
              </span>
              {!mine.locked && (
                <>
                  <button type="button" className="linkish" disabled={busy} onClick={() => go(s.number)}>
                    {t['taste.edit']}
                  </button>
                  <button
                    type="button"
                    className="button small secondary"
                    aria-label={fill(t['taste.up'], { number: s.number })}
                    disabled={busy || moveInList(list, i, -1) === null}
                    onClick={() => void run('set_order', { order: moveInList(list, i, -1) })}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    className="button small secondary"
                    aria-label={fill(t['taste.down'], { number: s.number })}
                    disabled={busy || moveInList(list, i, 1) === null}
                    onClick={() => void run('set_order', { order: moveInList(list, i, 1) })}
                  >
                    ↓
                  </button>
                </>
              )}
            </li>
          ))}
        </ol>
        {mine.locked ? (
          <>
            <Notice>{t['taste.locked']}</Notice>
            <button type="button" className="button secondary" disabled={busy} onClick={() => void run('lock_list', { locked: false })}>
              {t['taste.unlock']}
            </button>
          </>
        ) : (
          <button type="button" className="button" disabled={busy || unrated.length > 0} onClick={() => void run('lock_list', { locked: true })}>
            {t['taste.lock']}
          </button>
        )}
      </section>

      <h2>{t['taste.status']}</h2>
      <PlayerRows
        state={state}
        extra={(p) => (
          <span className="hint">
            {p.locked ? t['taste.statusLocked'] : fill(t['taste.statusRow'], { rated: p.rated, total })}
          </span>
        )}
      />

      {isHost && (
        <button type="button" className="button wide" disabled={busy} onClick={() => setRevealing(true)}>
          {t['taste.reveal']}
        </button>
      )}
      <ConfirmDialog
        open={revealing}
        title={t['taste.revealTitle']}
        yes={t['taste.reveal']}
        onNo={() => setRevealing(false)}
        onYes={() => {
          setRevealing(false)
          void run('reveal')
        }}
      >
        <p>{t['taste.revealBody']}</p>
        {unlocked.length > 0 && <p className="warn">{fill(t['taste.revealUnlocked'], { names: unlocked.join(', ') })}</p>}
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
    .map((n, i) => ({ n, place: result?.groupPlace[i] ?? 0 }))
    .sort((a, b) => a.place - b.place || a.n - b.n)
  const counted = new Set(inCompetition)
  const outside = state.players.filter((p) => result !== null && !counted.has(String(p.seat)))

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
        {result?.decidedBy === 'karakterer' && <p className="hint">{t['result.decidedBy.karakterer']}</p>}
      </section>

      <h2>{t['result.group']}</h2>
      <ol className="list">
        {group.map(({ n, place }) => {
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
            </span>
            <span className="hint">{fill(t['result.bom'], { count: s.bompoeng })}</span>
          </li>
          ))}
        </ol>
      )}
      {outside.length > 0 && (
        <p className="hint">
          {t['result.outside']}: {outside.map((p) => p.nickname).join(', ')}
        </p>
      )}

      {reveal.guesses.some((g) => g.guesses.length > 0) && <Guessing state={state} />}

      <h2>{t['result.table']}</h2>
      <div className="table-wrap">
        <table className="score-table">
          <thead>
            <tr>
              <th scope="col">{t['result.beer']}</th>
              {reveal.scores.map((s) => (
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
                {reveal.scores.map((s) => (
                  <td key={s.seat}>{s.scores.find((x) => x.number === b.number)?.score ?? '–'}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </main>
  )
}

/** Seats with the most right guesses, or none when nobody guessed right. */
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
