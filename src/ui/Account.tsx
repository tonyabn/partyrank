import { useState } from 'react'
import type { FormEvent } from 'react'
import { createAccount, signIn, signOut, useAccount } from '../backend/account.ts'
import type { AccountProblem } from '../backend/account.ts'
import { cleanUsername, passwordOk, PASSWORD_MIN } from '../core/account.ts'
import { href } from '../core/route.ts'
import { errorText, fill, t } from '../core/texts.ts'
import { readMyGames } from '../game/myGames.ts'
import { Field, Notice } from './parts.tsx'

function problemText(p: AccountProblem): string {
  if (p === 'offline' || p === 'paused' || p === 'internal') return errorText(p)
  return t[`account.problem.${p}`]
}

/** Create an account, sign in, or sign out. `back` is the game to return to. */
export function Account({ back }: { back: string | null }) {
  const account = useAccount()
  const [mode, setMode] = useState<'create' | 'login'>('create')
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const backHref = back === null ? href({ name: 'home' }) : href({ name: 'game', id: back })

  const clean = cleanUsername(username)
  const nameError = touched && clean === null ? t['account.nameRule'] : null
  const passError = touched && !passwordOk(password) ? fill(t['account.passRule'], { min: PASSWORD_MIN }) : null
  // Signing in leaves this phone's anonymous account, and its seats, behind.
  const leavesGames = mode === 'login' && account?.kind === 'anonymous' && readMyGames().length > 0

  async function submit(event: FormEvent) {
    event.preventDefault()
    setTouched(true)
    if (busy || clean === null || !passwordOk(password)) return
    setBusy(true)
    setProblem(null)
    const p = mode === 'create' ? await createAccount(clean, password) : await signIn(clean, password)
    setBusy(false)
    if (p !== null) {
      setProblem(problemText(p))
      return
    }
    location.replace(mode === 'create' ? backHref : href({ name: 'home' }))
  }

  return (
    <main className="shell">
      <a className="back" href={backHref}>
        ‹ {t['common.back']}
      </a>
      {account === null ? null : account.kind === 'user' ? (
        <>
          <h1>{t['account.heading']}</h1>
          <p className="lead">{fill(t['account.signedIn'], { name: account.username })}</p>
          <p className="hint">{t['account.signedInHint']}</p>
          <button
            type="button"
            className="button secondary"
            disabled={busy}
            onClick={() => {
              setBusy(true)
              void signOut().then(() => location.replace(href({ name: 'home' })))
            }}
          >
            {t['account.signOut']}
          </button>
        </>
      ) : (
        <>
          <h1>{mode === 'create' ? t['account.createHeading'] : t['account.loginHeading']}</h1>
          <p className="lead">{mode === 'create' ? t['account.createLead'] : t['account.loginLead']}</p>
          <form onSubmit={submit} noValidate>
            <Field
              label={t['account.name']}
              hint={mode === 'create' ? t['account.nameHint'] : undefined}
              error={nameError}
              value={username}
              onValue={setUsername}
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={15}
            />
            <Field
              label={t['account.password']}
              hint={mode === 'create' ? fill(t['account.passHint'], { min: PASSWORD_MIN }) : undefined}
              error={passError}
              value={password}
              onValue={setPassword}
              type="password"
              autoComplete={mode === 'create' ? 'new-password' : 'current-password'}
            />
            {leavesGames && <Notice>{t['account.leavesGames']}</Notice>}
            {problem && <Notice tone="error">{problem}</Notice>}
            <button type="submit" className="button" disabled={busy}>
              {busy ? t['account.busy'] : mode === 'create' ? t['account.create'] : t['account.login']}
            </button>
          </form>
          <p className="center">
            <button
              type="button"
              className="linkish"
              onClick={() => {
                setMode(mode === 'create' ? 'login' : 'create')
                setProblem(null)
                setTouched(false)
              }}
            >
              {mode === 'create' ? t['account.toLogin'] : t['account.toCreate']}
            </button>
          </p>
          {mode === 'login' && <p className="small-print">{t['account.forgot']}</p>}
        </>
      )}
    </main>
  )
}

/** A short line that invites an anonymous player to make an account. */
export function AccountNudge({ gameId }: { gameId: string }) {
  const account = useAccount()
  if (account?.kind !== 'anonymous') return null
  return (
    <p className="hint nudge">
      {t['account.nudge']}{' '}
      <a href={href({ name: 'account', back: gameId })}>{t['account.nudgeLink']}</a>
    </p>
  )
}
