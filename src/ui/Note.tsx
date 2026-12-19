import { useEffect, useState } from 'react'
import { fill, t } from '../core/texts.ts'
import type { GameView } from '../game/useGame.ts'
import { useRun } from './useRun.ts'

const MAX = 300

/** A player's private note for one drink: folded away until opened, saved with a button. */
export function NoteField({ view, gameId, number, text }: { view: GameView; gameId: string; number: number; text: string }) {
  const { run, busy, failure } = useRun(view, gameId)
  const [open, setOpen] = useState(false)
  const [draft, setDraft] = useState(text)
  const [saved, setSaved] = useState(false)
  useEffect(() => {
    if (!open) setDraft(text)
  }, [text, open])

  if (!open) {
    return (
      <button type="button" className="linkish note-toggle" onClick={() => setOpen(true)}>
        {text === '' ? t['note.add'] : `${t['note.edit']}: ${text.length > 28 ? `${text.slice(0, 28)}…` : text}`}
      </button>
    )
  }
  const left = MAX - draft.length
  return (
    <span className="note-field">
      <label>
        <span className="visually-hidden">{fill(t['note.label'], { number })}</span>
        <textarea
          rows={3}
          maxLength={MAX}
          value={draft}
          placeholder={t['note.placeholder']}
          onChange={(e) => {
            setDraft(e.target.value)
            setSaved(false)
          }}
        />
      </label>
      <span className="row note-actions">
        <button
          type="button"
          className="button small"
          disabled={busy || draft === text}
          onClick={async () => {
            if (await run('note', { number, text: draft })) {
              setSaved(true)
              setOpen(false)
            }
          }}
        >
          {t['note.save']}
        </button>
        <button type="button" className="linkish" disabled={busy} onClick={() => setOpen(false)}>
          {t['common.cancel']}
        </button>
        <span className="hint">{saved ? t['note.saved'] : fill(t['note.left'], { count: left })}</span>
      </span>
      {failure && <span className="warn">{failure}</span>}
    </span>
  )
}
