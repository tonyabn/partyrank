// Black-box probe of the hosted TEST project.
//
// Everything here is done with the public address and the publishable key
// only. The first group tells what is still missing in a project's setup. The
// second group is what a stranger must never get. The third is what a player
// gets, and what a player must not get either.
//
// Run with: npm run test:remote

import { beforeAll, describe, expect, it } from 'vitest'
import { call, configured, field, publishableKey, rpc, signInAnonymously } from './client.ts'
import type { Reply, SignIn } from './client.ts'

// What the Data API answers when asked for a schema it does not expose.
const SCHEMA_NOT_EXPOSED = 'PGRST106'

function describeReply(reply: Reply): string {
  return `HTTP ${reply.status} ${reply.text.slice(0, 300)}`
}

/** True when the reply handed over nothing: not a success, and no game payload. */
function refused(reply: Reply): boolean {
  return reply.status >= 400 && field(reply.json, 'ok') === undefined
}

describe('configuration', () => {
  it('has the address and publishable key of the test project', () => {
    expect(
      configured,
      'Set VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY in .env.local (see .env.example).',
    ).toBe(true)
    expect(publishableKey.startsWith('sb_secret_'), 'A secret key must never be used here.').toBe(false)
  })
})

describe.runIf(configured)('project setup', () => {
  it('accepts the publishable key', async () => {
    const reply = await call('/auth/v1/settings')
    expect(reply.status, describeReply(reply)).toBe(200)
  })

  it('has anonymous sign-ins switched on', async () => {
    const reply = await call('/auth/v1/settings')
    const external = field(reply.json, 'external')
    expect(
      field(external, 'anonymous_users'),
      'Switch on anonymous sign-ins: Supabase dashboard > Authentication > Sign In / Providers.',
    ).toBe(true)
  })

  it('exposes schema api through the Data API', async () => {
    const reply = await rpc('cmd', { p_name: 'ping' })
    expect(
      field(reply.json, 'code'),
      `The Data API does not serve schema api. The exposure migration sets this (pgrst.db_schemas). Got: ${describeReply(reply)}`,
    ).not.toBe(SCHEMA_NOT_EXPOSED)
  })

  it('does not expose schema public or the GraphQL schema', async () => {
    for (const schema of ['public', 'graphql_public']) {
      const reply = await call('/rest/v1/rpc/cmd', { schema, body: { p_name: 'ping' } })
      expect(
        field(reply.json, 'code'),
        `The Data API still serves schema ${schema}. The exposure migration sets this (pgrst.db_schemas). Got: ${describeReply(reply)}`,
      ).toBe(SCHEMA_NOT_EXPOSED)
    }
  })
})

describe.runIf(configured)('a stranger with only the public key', () => {
  it('cannot run a command', async () => {
    const reply = await rpc('cmd', { p_name: 'ping' })
    expect(refused(reply), describeReply(reply)).toBe(true)
  })

  it('cannot reach schema app at all', async () => {
    const read = await call('/rest/v1/config?select=*', { schema: 'app' })
    expect(field(read.json, 'code'), describeReply(read)).toBe(SCHEMA_NOT_EXPOSED)

    const run = await call('/rest/v1/rpc/cmd', { schema: 'app', body: { p_name: 'ping', p_args: {} } })
    expect(field(run.json, 'code'), describeReply(run)).toBe(SCHEMA_NOT_EXPOSED)
  })

  it('finds no table named config in any schema it may ask for', async () => {
    for (const schema of [undefined, 'api', 'public']) {
      const reply = await call('/rest/v1/config?select=*', { schema })
      expect(reply.status, `${schema ?? 'default schema'}: ${describeReply(reply)}`).toBeGreaterThanOrEqual(400)
      expect(Array.isArray(reply.json), describeReply(reply)).toBe(false)
    }
  })

  it('cannot read the description of the API', async () => {
    const reply = await call('/rest/v1/')
    expect(reply.status, describeReply(reply)).toBeGreaterThanOrEqual(400)
  })

  it('gets nothing from GraphQL', async () => {
    const reply = await call('/graphql/v1', { body: { query: '{ __schema { types { name } } }' } })
    expect(field(reply.json, 'data') ?? null, describeReply(reply)).toBeNull()
  })
})

describe.runIf(configured)('a signed-in anonymous player', () => {
  let session: SignIn = { ok: false, status: 0, code: 'not_attempted' }
  let token = ''

  beforeAll(async () => {
    session = await signInAnonymously()
    if (session.ok) token = session.token
  })

  it('can sign in', () => {
    expect(session, 'Anonymous sign-in failed. See the project setup group above.').toMatchObject({ ok: true })
  })

  it('gets an answer from ping', async ({ skip }) => {
    skip(!session.ok, 'no session')
    const reply = await rpc('cmd', { p_name: 'ping' }, token)
    expect(reply.status, describeReply(reply)).toBe(200)
    expect(field(reply.json, 'ok'), describeReply(reply)).toBe(true)
    expect(typeof field(field(reply.json, 'result'), 'schema_version'), describeReply(reply)).toBe('number')
  })

  it('is told not_found for a command that does not exist', async ({ skip }) => {
    skip(!session.ok, 'no session')
    const reply = await rpc('cmd', { p_name: 'no_such_command', p_args: {} }, token)
    expect(reply.status, describeReply(reply)).toBe(200)
    expect(reply.json, describeReply(reply)).toEqual({ ok: false, code: 'not_found' })
  })

  it('cannot reach schema app, signed in or not', async ({ skip }) => {
    skip(!session.ok, 'no session')
    const read = await call('/rest/v1/config?select=*', { schema: 'app', token })
    expect(field(read.json, 'code'), describeReply(read)).toBe(SCHEMA_NOT_EXPOSED)

    const write = await call('/rest/v1/config', {
      schema: 'app',
      token,
      body: { key: 'schema_version', value: 999 },
    })
    expect(field(write.json, 'code'), describeReply(write)).toBe(SCHEMA_NOT_EXPOSED)

    const run = await call('/rest/v1/rpc/cmd', { schema: 'app', token, body: { p_name: 'ping', p_args: {} } })
    expect(field(run.json, 'code'), describeReply(run)).toBe(SCHEMA_NOT_EXPOSED)
  })

  it('finds no table to read or write in schema api', async ({ skip }) => {
    skip(!session.ok, 'no session')
    const read = await call('/rest/v1/config?select=*', { schema: 'api', token })
    expect(read.status, describeReply(read)).toBeGreaterThanOrEqual(400)
    expect(Array.isArray(read.json), describeReply(read)).toBe(false)

    const write = await call('/rest/v1/config', { schema: 'api', token, body: { key: 'x', value: 1 } })
    expect(write.status, describeReply(write)).toBeGreaterThanOrEqual(400)
  })

  it('gets nothing from GraphQL', async ({ skip }) => {
    skip(!session.ok, 'no session')
    const reply = await call('/graphql/v1', { token, body: { query: '{ __schema { types { name } } }' } })
    expect(field(reply.json, 'data') ?? null, describeReply(reply)).toBeNull()
  })
})
