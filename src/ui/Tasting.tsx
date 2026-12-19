import { useEffect, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent, ReactNode } from 'react'
import { moveInList, placeAt, waiting } from '../core/mylist.ts'
import type { GameState } from '../core/reply.ts'
import { fill, t } from '../core/texts.ts'
import type { GameView } from '../game/useGame.ts'
import { PlayerRows, StatusNotices } from './Lobby.tsx'
import { NoteField } from './Note.tsx'
import { ConfirmDialog, Notice } from './parts.tsx'
import { useRun } from './useRun.ts'

type Props = { view: GameView; state: GameState }

const NORWEGIAN = new Intl.Collator('nb', { sensitivity: 'base' })

/** A drink being dragged by its handle: where it started and where the pointer is. */
type Drag = { n: number; startY: number; y: number; moved: boolean }

/**
 * Tasting: the host pours one drink at a time, and every player builds their
 * own ranking of the poured drinks, best first, by dragging (or with the
 * arrows), and guesses what each drink is. Drinks poured but not yet placed
 * wait in a box above the list.
 */
export function Tasting({ view, state }: Props) {
  const { run, busy, failure } = useRun(view, state.game.id)
  const [revealing, setRevealing] = useState(false)
  const [moved, setMoved] = useState<string | null>(null)
  const mine = state.mine ?? { scores: [], order: [], locked: false, guesses: [] }
  const total = state.game.beers
  const opened = state.game.opened ?? 0
  const serverOrder = mine.order
  // The order on screen: the server's, or the one just sent while it is on its way.
  const [pending, setPending] = useState<number[] | null>(null)
  const serverKey = serverOrder.join(',')
  useEffect(() => setPending(null), [serverKey])
  const order = pending ?? serverOrder
  const waitingNow = waiting(order, opened)
  const unopened = Array.from({ length: total - opened }, (_, i) => opened + i + 1)

  // The guessing list: every beer in play, in Norwegian order (Aa sorts as Å).
  const options = [...(state.options ?? [])].sort((a, b) => NORWEGIAN.compare(a.name, b.name))
  const guesses = mine.guesses ?? []
  const guessOf = (n: number) => guesses.find((g) => g.number === n)?.item ?? null
  const numberGuessed = (item: string) => guesses.find((g) => g.item === item)?.number ?? null
  const missingGuesses = total - guesses.length
  const complete = order.length === total && missingGuesses === 0

  async function sendOrder(next: number[]) {
    setPending(next)
    if (!(await run('set_order', { order: next }))) setPending(null)
  }

  async function guess(n: number, item: string) {
    const from = item === '' ? null : numberGuessed(item)
    if (!(await run('guess', { number: n, item: item === '' ? null : item }))) return
    const name = options.find((o) => o.id === item)?.name ?? ''
    setMoved(from !== null && from !== n ? fill(t['guess.moved'], { name, number: from }) : null)
  }

  // Dragging -------------------------------------------------------------------
  const listRef = useRef<HTMLOListElement>(null)
  const [drag, setDrag] = useState<Drag | null>(null)

  /** Where in the ranking (0 = top) a drink dropped at pointer height y lands. */
  function dropIndex(n: number, y: number): number {
    const rows = [...(listRef.current?.querySelectorAll<HTMLElement>('[data-drink]') ?? [])].filter(
      (el) => el.dataset.drink !== String(n),
    )
    return rows.filter((el) => {
      const r = el.getBoundingClientRect()
      return r.top + r.height / 2 < y
    }).length
  }

  function startDrag(n: number, e: ReactPointerEvent) {
    if (busy || mine.locked) return
    e.currentTarget.setPointerCapture(e.pointerId)
    setDrag({ n, startY: e.clientY, y: e.clientY, moved: false })
  }
  function moveDrag(e: ReactPointerEvent) {
    if (drag === null) return
    const y = e.clientY
    if (y < 70) window.scrollBy(0, -12)
    else if (y > window.innerHeight - 70) window.scrollBy(0, 12)
    setDrag({ ...drag, y, moved: drag.moved || Math.abs(y - drag.startY) > 6 })
  }
  function endDrag() {
    if (drag === null) return
    const { n, y, moved: didMove } = drag
    setDrag(null)
    if (!didMove) return
    const next = placeAt(order, n, dropIndex(n, y))
    if (next.join(',') !== order.join(',')) void sendOrder(next)
  }

  const handle = (n: number) => (
    <button
      type="button"
      className="drag-handle"
      aria-label={fill(t['rank.drag'], { number: n })}
      disabled={busy || mine.locked}
      onPointerDown={(e) => startDrag(n, e)}
      onPointerMove={moveDrag}
      onPointerUp={endDrag}
      onPointerCancel={() => setDrag(null)}
    >
      ⋮⋮
    </button>
  )
  const lift = (n: number) =>
    drag?.n === n && drag.moved ? { transform: `translateY(${drag.y - drag.startY}px)`, zIndex: 5 } : undefined
  const markerAt = drag?.moved ? dropIndex(drag.n, drag.y) : null

  const guessField = (n: number) => (
    <label className="guess-inline">
      <span className="visually-hidden">{fill(t['rank.guessFor'], { number: n })}</span>
      <select value={guessOf(n) ?? ''} disabled={busy || mine.locked} onChange={(e) => void guess(n, e.target.value)}>
        <option value="">{t['guess.none']}</option>
        {options.map((o) => {
          const on = numberGuessed(o.id)
          return (
            <option key={o.id} value={o.id}>
              {on !== null && on !== n ? fill(t['guess.elsewhere'], { name: o.name, number: on }) : o.name}
            </option>
          )
        })}
      </select>
    </label>
  )

  const noteOf = (n: number) => state.notes?.find((x) => x.number === n)?.text ?? ''
  const note = (n: number) => <NoteField key={`note-${n}`} view={view} gameId={state.game.id} number={n} text={noteOf(n)} />

  const isHost = state.me?.host === true
  const unlocked = state.players.filter((p) => !p.locked).map((p) => p.nickname)
  const rows: ReactNode[] = []
  order.forEach((n, i) => {
    if (markerAt === i && drag?.n !== n) rows.push(<li key="marker" className="drop-marker" aria-hidden="true" />)
    rows.push(
      <li key={n} data-drink={n} className={`rank-row${drag?.n === n && drag.moved ? ' dragging' : ''}`} style={lift(n)}>
        {!mine.locked && handle(n)}
        <span className="rank-place">{i + 1}.</span>
        <span className="grow rank-body">
          <strong>{fill(t['taste.short'], { number: n })}</strong>
          {guessField(n)}
          {note(n)}
        </span>
        {!mine.locked && (
          <span className="rank-arrows">
            <button
              type="button"
              className="button small secondary"
              aria-label={fill(t['taste.up'], { number: n })}
              disabled={busy || moveInList(order, i, -1) === null}
              onClick={() => void sendOrder(moveInList(order, i, -1)!)}
            >
              ↑
            </button>
            <button
              type="button"
              className="button small secondary"
              aria-label={fill(t['taste.down'], { number: n })}
              disabled={busy || moveInList(order, i, 1) === null}
              onClick={() => void sendOrder(moveInList(order, i, 1)!)}
            >
              ↓
            </button>
          </span>
        )}
      </li>,
    )
  })
  if (markerAt !== null && markerAt >= order.filter((x) => x !== drag?.n).length) {
    rows.push(<li key="marker" className="drop-marker" aria-hidden="true" />)
  }

  return (
    <main className="shell">
      <p className="eyebrow">{state.game.title}</p>
      <h1>{t['rank.heading']}</h1>
      <p className="lead">{opened === 0 ? t['rank.noneYet'] : fill(t['rank.poured'], { opened, total })}</p>
      <StatusNotices view={view} />
      {failure && <Notice tone="error">{failure}</Notice>}

      {isHost && opened < total && (
        <section className="card pour-card">
          <button type="button" className="button wide" disabled={busy} onClick={() => void run('open_next')}>
            {fill(t['rank.pour'], { number: opened + 1 })}
          </button>
          <p className="hint">{t['rank.pourHint']}</p>
        </section>
      )}

      {!mine.locked && waitingNow.length > 0 && (
        <section className="card waiting-card">
          <h2>{t['rank.place']}</h2>
          <p className="hint">{t['rank.placeHint']}</p>
          <ul className="list">
            {waitingNow.map((n) => (
              <li key={n} data-waiting={n} className={`rank-row${drag?.n === n && drag.moved ? ' dragging' : ''}`} style={lift(n)}>
                {handle(n)}
                <span className="grow rank-body">
                  <span className="rank-title">
                    <strong>{fill(t['taste.short'], { number: n })}</strong>
                    <button
                      type="button"
                      className="linkish"
                      disabled={busy}
                      onClick={() => void sendOrder(placeAt(order, n, order.length))}
                    >
                      {t['rank.addBottom']}
                    </button>
                  </span>
                  {guessField(n)}
                  {note(n)}
                </span>
              </li>
            ))}
          </ul>
          {moved && <p className="hint">{moved}</p>}
        </section>
      )}

      <section className="card rank-card">
        <h2>{t['rank.mine']}</h2>
        {order.length === 0 ? (
          <p className="hint">{t['rank.empty']}</p>
        ) : (
          !mine.locked && <p className="hint">{t['rank.hint']}</p>
        )}
        <ol className="list rank-list" ref={listRef}>
          {rows}
        </ol>
        {waitingNow.length === 0 && moved && <p className="hint">{moved}</p>}
        {unopened.length > 0 && (
          <p className="muted unopened">
            {fill(t['rank.unopened'], { numbers: unopened.join(', ') })}
          </p>
        )}
        {!mine.locked && opened === total && waitingNow.length > 0 && (
          <p className="warn">{fill(t['rank.missingPlace'], { count: waitingNow.length })}</p>
        )}
        {!mine.locked && opened === total && missingGuesses > 0 && (
          <p className="warn">{fill(t['taste.missingGuess'], { count: missingGuesses })}</p>
        )}
        {mine.locked ? (
          <>
            <Notice>{t['taste.locked']}</Notice>
            <button type="button" className="button secondary" disabled={busy} onClick={() => void run('lock_list', { locked: false })}>
              {t['taste.unlock']}
            </button>
          </>
        ) : (
          <button type="button" className="button" disabled={busy || !complete} onClick={() => void run('lock_list', { locked: true })}>
            {t['taste.lock']}
          </button>
        )}
        <p className="hint">{t['rank.secret']}</p>
        <p className="hint">{t['note.private']}</p>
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
        <button type="button" className="button wide secondary" disabled={busy} onClick={() => setRevealing(true)}>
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
