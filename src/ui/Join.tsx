import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { cmd } from '../backend/cmd.ts'
import { cleanText, formatCode, parseCode } from '../core/names.ts'
import { stateOf } from '../core/reply.ts'
import { href } from '../core/route.ts'
import { errorText, fill, t } from '../core/texts.ts'
import type { ErrorContext } from '../core/texts.ts'
import { parseServerGames, readMyGames, saveMyGame } from '../game/myGames.ts'
import { RequireAccount } from './Account.tsx'
import { Field, Notice } from './parts.tsx'

export function Join({ initialCode }: { initialCode: string }) {
  return (
    <RequireAccount heading={t['account.joinHeading']} lead={t['account.joinLead']} back={href({ name: 'home' })}>
      <JoinForm initialCode={initialCode} />
    </RequireAccount>
  )
}

function JoinForm({ initialCode }: { initialCode: string }) {
  const [code, setCode] = useState(formatCode(initialCode))
  const [nickname, setNickname] = useState('')
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<{ text: string; field: ErrorContext } | null>(null)

  const parsed = parseCode(code)
  const cleanNick = cleanText(nickname, 20)
  // The account's own games, from the server, so «already in» also works right after signing in.
  const [mine, setMine] = useState<{ id: string; title: string; code: string | null }[] | null>(null)
  useEffect(() => {
    let alive = true
    void cmd('my_games').then((reply) => {
      const list = reply.ok ? parseServerGames(reply.result) : null
      if (alive && list !== null) setMine(list)
    })
    return () => {
      alive = false
    }
  }, [])
  const already = parsed === null ? undefined : (mine ?? readMyGames()).find((g) => g.code === parsed)

  const codeError =
    failure?.field === 'code' ? failure.text : touched && parsed === null ? errorText('invalid_input', 'code') : null
  const nickError =
    failure?.field === 'nickname'
      ? failure.text
      : touched && cleanNick === null
        ? errorText('invalid_input', 'nickname')
        : null

  async function submit(event: FormEvent) {
    event.preventDefault()
    setTouched(true)
    if (busy || parsed === null || cleanNick === null) return
    setBusy(true)
    setFailure(null)
    const reply = stateOf(await cmd('join_game', { code: parsed, nickname: cleanNick }))
    setBusy(false)
    if (!reply.ok) {
      if (reply.code === 'not_found') setFailure({ text: errorText('not_found', 'join'), field: 'code' })
      else if (reply.code === 'name_taken' || reply.code === 'invalid_input') {
        setFailure({ text: errorText(reply.code, 'nickname', { name: cleanNick }), field: 'nickname' })
      } else setFailure({ text: errorText(reply.code, 'join'), field: 'other' })
      return
    }
    const game = reply.result.game
    saveMyGame({ id: game.id, title: game.title, code: game.code })
    location.replace(href({ name: 'game', id: game.id }))
  }

  return (
    <main className="shell">
      <a className="back" href={href({ name: 'home' })}>
        ‹ {t['common.back']}
      </a>
      <h1>{t['join.heading']}</h1>
      {already && (
        <div className="card">
          <p>{fill(t['join.already'], { title: already.title })}</p>
          <a className="button" href={href({ name: 'game', id: already.id })}>
            {t['home.continue']}
          </a>
        </div>
      )}
      <form onSubmit={submit} noValidate>
        <Field
          label={t['join.codeLabel']}
          hint={t['join.codeHint']}
          error={codeError}
          value={code}
          onValue={(v) => {
            setCode(v)
            if (failure?.field === 'code') setFailure(null)
          }}
          placeholder={t['join.codePlaceholder']}
          inputMode="numeric"
          autoComplete="off"
          maxLength={20}
        />
        <Field
          label={t['join.nickLabel']}
          hint={t['join.nickHint']}
          error={nickError}
          value={nickname}
          onValue={(v) => {
            setNickname(v)
            if (failure?.field === 'nickname') setFailure(null)
          }}
          maxLength={40}
          autoComplete="off"
          autoCapitalize="words"
          enterKeyHint="go"
        />
        {failure?.field === 'other' && <Notice tone="error">{failure.text}</Notice>}
        <button type="submit" className="button" disabled={busy}>
          {busy ? t['join.busy'] : t['join.submit']}
        </button>
      </form>
    </main>
  )
}
