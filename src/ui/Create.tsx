import { useState } from 'react'
import type { FormEvent } from 'react'
import { cmd } from '../backend/cmd.ts'
import { cleanText } from '../core/names.ts'
import { stateOf } from '../core/reply.ts'
import { href } from '../core/route.ts'
import { errorText, t } from '../core/texts.ts'
import { saveMyGame } from '../game/myGames.ts'
import { RequireAccount } from './Account.tsx'
import { Field, Notice } from './parts.tsx'

export function Create() {
  return (
    <RequireAccount heading={t['account.createGameHeading']} lead={t['account.createGameLead']} back={href({ name: 'home' })}>
      <CreateForm />
    </RequireAccount>
  )
}

function CreateForm() {
  const [title, setTitle] = useState<string>(t['create.titleDefault'])
  const [nickname, setNickname] = useState('')
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)

  const cleanTitle = cleanText(title, 60)
  const cleanNick = cleanText(nickname, 20)
  const titleError = touched && cleanTitle === null ? errorText('invalid_input', 'title') : null
  const nickError = touched && cleanNick === null ? errorText('invalid_input', 'nickname') : null

  async function submit(event: FormEvent) {
    event.preventDefault()
    setTouched(true)
    if (busy || cleanTitle === null || cleanNick === null) return
    setBusy(true)
    setFailure(null)
    const reply = stateOf(await cmd('create_game', { title: cleanTitle, nickname: cleanNick }))
    setBusy(false)
    if (!reply.ok) {
      setFailure(errorText(reply.code, 'create'))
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
      <h1>{t['create.heading']}</h1>
      <form onSubmit={submit} noValidate>
        <Field
          label={t['create.titleLabel']}
          hint={t['create.titleHint']}
          error={titleError}
          value={title}
          onValue={setTitle}
          maxLength={80}
          autoComplete="off"
        />
        <Field
          label={t['create.nickLabel']}
          hint={t['create.nickHint']}
          error={nickError}
          value={nickname}
          onValue={setNickname}
          maxLength={40}
          autoComplete="off"
          autoCapitalize="words"
          enterKeyHint="go"
        />
        {failure && <Notice tone="error">{failure}</Notice>}
        <button type="submit" className="button" disabled={busy}>
          {busy ? t['create.busy'] : t['create.submit']}
        </button>
      </form>
    </main>
  )
}
