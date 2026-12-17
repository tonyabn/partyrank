import { useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { emailStatus, register, signIn, signOut, useAccount } from '../backend/account.ts'
import type { AccountProblem } from '../backend/account.ts'
import { cleanEmail, passwordOk, PASSWORD_MIN } from '../core/account.ts'
import { href } from '../core/route.ts'
import { errorText, fill, t } from '../core/texts.ts'
import { Field, Notice } from './parts.tsx'

function problemText(p: AccountProblem): string {
  if (p === 'offline' || p === 'paused' || p === 'internal') return errorText(p)
  return t[`account.problem.${p}`]
}

/**
 * Sign in or register: the e-mail first, then «Logg inn» if the address has an
 * account and «Lag bruker» if not. The parent re-renders once signed in.
 */
export function AuthGate({ heading, lead }: { heading: string; lead: string }) {
  const [step, setStep] = useState<'email' | 'login' | 'register'>('email')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [touched, setTouched] = useState(false)
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const clean = cleanEmail(email)
  const emailError = touched && step === 'email' && clean === null ? t['account.emailRule'] : null
  const passError =
    touched && step !== 'email' && !passwordOk(password) ? fill(t['account.passRule'], { min: PASSWORD_MIN }) : null

  async function submit(event: FormEvent) {
    event.preventDefault()
    setTouched(true)
    if (busy || clean === null) return
    if (step === 'email') {
      setBusy(true)
      setProblem(null)
      const status = await emailStatus(clean)
      setBusy(false)
      if (status === 'exists' || status === 'new') {
        setStep(status === 'exists' ? 'login' : 'register')
        setTouched(false)
      } else setProblem(problemText(status))
      return
    }
    if (!passwordOk(password)) return
    setBusy(true)
    setProblem(null)
    const p = step === 'login' ? await signIn(clean, password) : await register(clean, password)
    setBusy(false)
    if (p !== null) setProblem(problemText(p))
  }

  return (
    <>
      <h1>{step === 'email' ? heading : step === 'login' ? t['account.loginHeading'] : t['account.registerHeading']}</h1>
      <p className="lead">
        {step === 'email' ? lead : fill(step === 'login' ? t['account.loginLead'] : t['account.registerLead'], { email: clean ?? '' })}
      </p>
      <form onSubmit={submit} noValidate>
        {step === 'email' ? (
          <Field
            label={t['account.email']}
            error={emailError}
            value={email}
            onValue={setEmail}
            type="email"
            inputMode="email"
            autoComplete="email"
            autoCapitalize="none"
            spellCheck={false}
            maxLength={254}
          />
        ) : (
          <>
            {/* Lets the browser's password manager pair the password with the address. */}
            <input type="email" value={clean ?? ''} autoComplete="username" readOnly hidden />
            <Field
              label={t['account.password']}
              hint={step === 'register' ? fill(t['account.passHint'], { min: PASSWORD_MIN }) : undefined}
              error={passError}
              value={password}
              onValue={setPassword}
              type="password"
              autoComplete={step === 'register' ? 'new-password' : 'current-password'}
              autoFocus
            />
          </>
        )}
        {problem && <Notice tone="error">{problem}</Notice>}
        <button type="submit" className="button" disabled={busy}>
          {busy
            ? t['account.busy']
            : step === 'email'
              ? t['account.next']
              : step === 'login'
                ? t['account.login']
                : t['account.register']}
        </button>
      </form>
      {step !== 'email' && (
        <p className="center">
          <button
            type="button"
            className="linkish"
            onClick={() => {
              setStep('email')
              setPassword('')
              setProblem(null)
              setTouched(false)
            }}
          >
            {t['account.otherEmail']}
          </button>
        </p>
      )}
      {step === 'login' && <p className="small-print">{t['account.forgot']}</p>}
    </>
  )
}

/**
 * Shows the children only to a signed-in player; everyone else first gets the
 * sign-in or register flow, with the given heading and lead.
 */
export function RequireAccount({ heading, lead, back, children }: { heading: string; lead: string; back: string; children: ReactNode }) {
  const account = useAccount()
  if (account?.kind === 'user') return <>{children}</>
  return (
    <main className="shell">
      <a className="back" href={back}>
        ‹ {t['common.back']}
      </a>
      {account !== null && <AuthGate heading={heading} lead={lead} />}
    </main>
  )
}

/** #/bruker: who is signed in, with «Logg ut»; or the sign-in flow. */
export function Account({ back }: { back: string | null }) {
  const account = useAccount()
  const [busy, setBusy] = useState(false)
  const backHref = back === null ? href({ name: 'home' }) : href({ name: 'game', id: back })

  return (
    <RequireAccount heading={t['account.signInHeading']} lead={t['account.signInLead']} back={backHref}>
      <main className="shell">
        <a className="back" href={backHref}>
          ‹ {t['common.back']}
        </a>
        <h1>{t['account.heading']}</h1>
        <p className="lead">{fill(t['account.signedIn'], { email: account?.kind === 'user' ? account.email : '' })}</p>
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
      </main>
    </RequireAccount>
  )
}
