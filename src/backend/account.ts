// Accounts. Every player signs in with e-mail and password before creating or
// joining a game. Registering turns the phone's anonymous session (needed to
// ask whether an address is known) into the permanent account.

import { useEffect, useState } from 'react'
import { forgetAllMyGames, parseServerGames, replaceMyGames } from '../game/myGames.ts'
import { supabase } from './client.ts'
import { cmd, ensureSession } from './cmd.ts'
import { probeBackend } from './probe.ts'

/** What this phone is signed in as. Only 'user' may play. */
export type Account = { kind: 'none' } | { kind: 'anonymous' } | { kind: 'user'; email: string }

export type AccountProblem = 'wrong' | 'taken' | 'weak' | 'limited' | 'offline' | 'paused' | 'internal'

async function transport(): Promise<AccountProblem> {
  const p = await probeBackend()
  return p === 'ok' ? 'internal' : p
}

export async function readAccount(): Promise<Account> {
  const { data } = await supabase.auth.getSession()
  const user = data.session?.user
  if (!user) return { kind: 'none' }
  if (user.is_anonymous || !user.email) return { kind: 'anonymous' }
  return { kind: 'user', email: user.email }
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

function problemOf(error: { status?: number; code?: string }): AccountProblem {
  if (error.code === 'invalid_credentials') return 'wrong'
  if (error.code === 'email_exists' || error.code === 'user_already_exists') return 'taken'
  if (error.code === 'weak_password') return 'weak'
  if (error.status === 429) return 'limited'
  return 'internal'
}

function isTransport(error: { status?: number }): boolean {
  return error.status === undefined || error.status === 0 || error.status >= 500
}

/** Whether a clean address already has an account. */
export async function emailStatus(email: string): Promise<'exists' | 'new' | AccountProblem> {
  const reply = await cmd('email_status', { email })
  if (!reply.ok) {
    if (reply.code === 'rate_limited' || reply.code === 'signin_limited') return 'limited'
    if (reply.code === 'offline' || reply.code === 'paused') return reply.code
    return 'internal'
  }
  const exists = (reply.result as { exists?: unknown } | null)?.exists
  return exists === true ? 'exists' : exists === false ? 'new' : 'internal'
}

/** Registers: turns this phone's session into an account with the address and password. */
export async function register(email: string, password: string): Promise<AccountProblem | null> {
  try {
    const session = await ensureSession()
    if (session === 'signin_limited') return 'limited'
    if (session === 'offline' || session === 'paused') return session
    if (session !== null) return 'internal'
    const { data, error } = await supabase.auth.updateUser({ email, password })
    if (error !== null) return isTransport(error) ? transport() : problemOf(error)
    // If the project asked for the address to be confirmed, the account is not usable yet.
    if (data.user?.email !== email) return 'internal'
    // A fresh token carries is_anonymous = false, which the database checks.
    await supabase.auth.refreshSession()
    forgetAllMyGames()
    return null
  } catch {
    return transport()
  }
}

export async function signIn(email: string, password: string): Promise<AccountProblem | null> {
  try {
    const { error } = await supabase.auth.signInWithPassword({ email, password })
    if (error !== null) return isTransport(error) ? transport() : problemOf(error)
    // This phone's list belonged to whoever was here before; take the account's own.
    const reply = await cmd('my_games')
    const games = reply.ok ? parseServerGames(reply.result) : null
    if (games !== null) replaceMyGames(games)
    else forgetAllMyGames()
    return null
  } catch {
    return transport()
  }
}

export async function signOut(): Promise<void> {
  await supabase.auth.signOut({ scope: 'local' })
  forgetAllMyGames()
}
