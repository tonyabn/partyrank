// A deliberately small HTTP client for the black-box tests. It talks to the
// hosted project with nothing but the public address and the publishable key,
// which is exactly what any stranger on the internet has.
//
// It does not use supabase-js on purpose: these tests check what the platform
// answers, not what the client library makes of it.

import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'

export const projectUrl = (process.env.VITE_SUPABASE_URL ?? '').replace(/\/+$/, '')
export const publishableKey = process.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? ''
export const configured = projectUrl !== '' && publishableKey !== ''

export interface Reply {
  status: number
  /** The parsed JSON body, or undefined when the body is not JSON. */
  json: unknown
  text: string
}

export interface CallOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'DELETE'
  /** Access token of a signed-in user. Without it the call is anonymous. */
  token?: string
  /** The schema the Data API should use for this request. */
  schema?: string
  body?: unknown
}

export async function call(path: string, options: CallOptions = {}): Promise<Reply> {
  const method = options.method ?? (options.body === undefined ? 'GET' : 'POST')
  const headers: Record<string, string> = { apikey: publishableKey }
  if (options.token !== undefined) headers.Authorization = `Bearer ${options.token}`
  if (options.schema !== undefined) {
    // The Data API reads the schema from one header for reads and another for writes.
    headers['Accept-Profile'] = options.schema
    headers['Content-Profile'] = options.schema
  }
  if (options.body !== undefined) headers['Content-Type'] = 'application/json'

  const response = await fetch(`${projectUrl}${path}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  })
  const text = await response.text()
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    json = undefined
  }
  return { status: response.status, json, text }
}

/** Calls a function in schema api the way the web app does. */
export function rpc(name: string, args: unknown, token?: string): Promise<Reply> {
  return call(`/rest/v1/rpc/${name}`, { schema: 'api', body: args, token })
}

export function field(value: unknown, key: string): unknown {
  if (typeof value !== 'object' || value === null) return undefined
  return (value as Record<string, unknown>)[key]
}

// --- Anonymous session ------------------------------------------------------
//
// Supabase allows a limited number of anonymous sign-ins per hour from one
// address, and every sign-in leaves a user row behind. The access token is
// therefore kept in node_modules/.cache between runs and reused until shortly
// before it expires.

const cacheFile = resolve(process.cwd(), 'node_modules/.cache/rankingspill/remote-session.json')

interface CachedSession {
  url: string
  token: string
  expiresAt: number
}

function readCache(): CachedSession | undefined {
  if (!existsSync(cacheFile)) return undefined
  try {
    const parsed: unknown = JSON.parse(readFileSync(cacheFile, 'utf8'))
    const url = field(parsed, 'url')
    const token = field(parsed, 'token')
    const expiresAt = field(parsed, 'expiresAt')
    if (typeof url !== 'string' || typeof token !== 'string' || typeof expiresAt !== 'number') {
      return undefined
    }
    return { url, token, expiresAt }
  } catch {
    return undefined
  }
}

export type SignIn = { ok: true; token: string } | { ok: false; status: number; code: string }

export async function signInAnonymously(): Promise<SignIn> {
  const nowSeconds = Math.floor(Date.now() / 1000)
  const cached = readCache()
  if (cached !== undefined && cached.url === projectUrl && cached.expiresAt - nowSeconds > 120) {
    return { ok: true, token: cached.token }
  }

  // An anonymous sign-in is a sign-up without e-mail, phone or password.
  const reply = await call('/auth/v1/signup', { body: { data: {} } })
  const token = field(reply.json, 'access_token')
  const expiresIn = field(reply.json, 'expires_in')
  if (reply.status !== 200 || typeof token !== 'string') {
    const code = field(reply.json, 'error_code') ?? field(reply.json, 'code') ?? 'unknown'
    return { ok: false, status: reply.status, code: String(code) }
  }

  const session: CachedSession = {
    url: projectUrl,
    token,
    expiresAt: nowSeconds + (typeof expiresIn === 'number' ? expiresIn : 3600),
  }
  mkdirSync(dirname(cacheFile), { recursive: true })
  writeFileSync(cacheFile, JSON.stringify(session))
  return { ok: true, token }
}

// --- Named sessions -----------------------------------------------------------
//
// The lobby tests need several players, and playing needs a permanent account.
// Each name keeps its own account between runs: its refresh token is cached,
// and a new account (a made-up address that never receives mail, and a random
// password) is registered only when the refresh fails. That keeps the sign-up
// count and the games per account low.

const sessionsFile = resolve(process.cwd(), 'node_modules/.cache/rankingspill/remote-accounts.json')

interface StoredSession {
  url: string
  token: string
  refresh: string
  expiresAt: number
}

function readSessions(): Record<string, StoredSession> {
  if (!existsSync(sessionsFile)) return {}
  try {
    const parsed: unknown = JSON.parse(readFileSync(sessionsFile, 'utf8'))
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, StoredSession>) : {}
  } catch {
    return {}
  }
}

function storeSession(name: string, reply: Reply): SignIn {
  const token = field(reply.json, 'access_token')
  const refresh = field(reply.json, 'refresh_token')
  const expiresIn = field(reply.json, 'expires_in')
  if (reply.status !== 200 || typeof token !== 'string' || typeof refresh !== 'string') {
    const code = field(reply.json, 'error_code') ?? field(reply.json, 'code') ?? 'unknown'
    return { ok: false, status: reply.status, code: String(code) }
  }
  const all = readSessions()
  all[name] = {
    url: projectUrl,
    token,
    refresh,
    expiresAt: Math.floor(Date.now() / 1000) + (typeof expiresIn === 'number' ? expiresIn : 3600),
  }
  mkdirSync(dirname(sessionsFile), { recursive: true })
  writeFileSync(sessionsFile, JSON.stringify(all))
  return { ok: true, token }
}

export type SessionName = 'host-lobby' | 'host-live' | 'guest' | 'guest-2' | 'stranger'

export async function session(name: SessionName): Promise<SignIn> {
  const stored = readSessions()[name]
  if (stored !== undefined && stored.url === projectUrl) {
    if (stored.expiresAt - Math.floor(Date.now() / 1000) > 120) return { ok: true, token: stored.token }
    const refreshed = storeSession(
      name,
      await call('/auth/v1/token?grant_type=refresh_token', { body: { refresh_token: stored.refresh } }),
    )
    if (refreshed.ok) return refreshed
  }
  const email = `fjerntest-${name}-${randomBytes(6).toString('hex')}@brukere.partyrank.tonynorgaard.no`
  const password = randomBytes(18).toString('base64url')
  return storeSession(name, await call('/auth/v1/signup', { body: { email, password } }))
}

/** Runs a command the way the web app does and returns the parsed reply body. */
export async function cmd(token: string, name: string, args: unknown = {}): Promise<unknown> {
  const reply = await rpc('cmd', { p_name: name, p_args: args }, token)
  if (reply.status !== 200) throw new Error(`cmd ${name}: HTTP ${reply.status} ${reply.text.slice(0, 200)}`)
  return reply.json
}
