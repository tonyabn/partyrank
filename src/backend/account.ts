// Permanent accounts on top of the anonymous ones. Creating an account turns the
// anonymous account this phone already plays with into a permanent one, so
// every seat it holds is kept. Signing in on another phone gets the same seats.

import { useEffect, useState } from 'react'
import { usernameEmail } from '../core/account.ts'
import { forgetAllMyGames } from '../game/myGames.ts'
import { supabase } from './client.ts'
import { ensureSession } from './cmd.ts'
import { probeBackend } from './probe.ts'

/** What this phone is signed in as: no session yet, an anonymous account, or a username. */
export type Account = { kind: 'none' } | { kind: 'anonymous' } | { kind: 'user'; username: string }

export type AccountProblem = 'taken' | 'wrong' | 'weak' | 'limited' | 'offline' | 'paused' | 'internal'

async function transport(): Promise<AccountProblem> {
  const p = await probeBackend()
  return p === 'ok' ? 'internal' : p
}

export async function readAccount(): Promise<Account> {
  const { data } = await supabase.auth.getSession()
  const user = data.session?.user
  if (!user) return { kind: 'none' }
  const name: unknown = user.user_metadata?.username
  if (user.is_anonymous || typeof name !== 'string') return { kind: 'anonymous' }
  return { kind: 'user', username: name }
}

/** The account this phone is signed in as, kept current. Null while it loads. */
export function useAccount(): Account | null {
  const [account, setAccount] = useState<Account | null>(null)
  useEffect(() => {
    let alive = true
    const update = () => void readAccount().then((a) => alive && setAccount(a))
    update()
    const { data } = supabase.auth.onAuthStateChange(() => setTimeout(update, 0))
    return () => {
      alive = false
      data.subscription.unsubscribe()
    }
  }, [])
  return account
}

function problemOf(error: { status?: number; code?: string } | null): AccountProblem {
  if (error === null) return 'internal'
  if (error.code === 'email_exists' || error.code === 'user_already_exists') return 'taken'
  if (error.code === 'invalid_credentials') return 'wrong'
  if (error.code === 'weak_password') return 'weak'
  if (error.status === 429) return 'limited'
  return 'internal'
}

/** Turns this phone's account into a permanent one with a username and password. */
export async function createAccount(username: string, password: string): Promise<AccountProblem | null> {
  try {
    const session = await ensureSession()
    if (session === 'signin_limited') return 'limited'
    if (session === 'offline' || session === 'paused') return session
    if (session !== null) return 'internal'
    const email = usernameEmail(username)
    const { data, error } = await supabase.auth.updateUser({ email, password, data: { username } })
    if (error !== null) {
      if (error.status === undefined || error.status === 0 || error.status >= 500) return transport()
      return problemOf(error)
    }
    // If the project asked for the address to be confirmed, the account is not usable.
    if (data.user?.email !== email) return 'internal'
    await supabase.auth.refreshSession()
    return null
  } catch {
    return transport()
  }
}

/** Signs in with a username and password. The phone's earlier account is left behind. */
export async function signIn(username: string, password: string): Promise<AccountProblem | null> {
  try {
    const { error } = await supabase.auth.signInWithPassword({ email: usernameEmail(username), password })
    if (error !== null) {
      if (error.status === undefined || error.status === 0 || error.status >= 500) return transport()
      return problemOf(error)
    }
    forgetAllMyGames()
    return null
  } catch {
    return transport()
  }
}

export async function signOut(): Promise<void> {
  await supabase.auth.signOut({ scope: 'local' })
  forgetAllMyGames()
}
