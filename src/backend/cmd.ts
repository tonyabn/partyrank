// Runs a command behind api.cmd and maps every outcome to a Reply. Transport
// problems become 'offline', 'paused' or 'internal'; the screens never see a
// raw error.

import { parseReply } from '../core/reply.ts'
import type { ErrorCode, Reply } from '../core/reply.ts'
import { supabase } from './client.ts'
import { probeBackend } from './probe.ts'

async function transportProblem(): Promise<ErrorCode> {
  const probe = await probeBackend()
  return probe === 'ok' ? 'internal' : probe
}

export async function hasSession(): Promise<boolean> {
  const { data } = await supabase.auth.getSession()
  return data.session !== null
}

/** Signs in anonymously if this phone has no session yet. */
export async function ensureSession(): Promise<ErrorCode | null> {
  try {
    if (await hasSession()) return null
    const { error } = await supabase.auth.signInAnonymously()
    if (error === null) return null
    if (error.status === 429) return 'signin_limited'
    if (error.status === undefined || error.status === 0 || error.status >= 500) return transportProblem()
    return 'internal'
  } catch {
    return transportProblem()
  }
}

export async function cmd(name: string, args: Record<string, unknown> = {}): Promise<Reply> {
  const problem = await ensureSession()
  if (problem !== null) return { ok: false, code: problem }

  for (let attempt = 0; attempt < 2; attempt++) {
    let result
    try {
      result = await supabase.rpc('cmd', { p_name: name, p_args: args })
    } catch {
      return { ok: false, code: await transportProblem() }
    }
    const { data, error, status } = result
    if (error === null) return parseReply(data)
    if (status === 401 && attempt === 0) {
      const refreshed = await supabase.auth.refreshSession()
      if (refreshed.error === null) continue
      return { ok: false, code: 'internal' }
    }
    if (!status || status >= 500) return { ok: false, code: await transportProblem() }
    return { ok: false, code: 'internal' }
  }
  return { ok: false, code: 'internal' }
}
