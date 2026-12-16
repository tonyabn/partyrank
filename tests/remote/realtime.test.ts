// Black-box tests of live updates on the hosted TEST project, with the same
// client library the web app uses. Only members may listen, a poke carries
// nothing but the revision, and no client can send on a game's channel.
//
// Run with: npm run test:remote

import { createClient } from '@supabase/supabase-js'
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { cmd, configured, field, projectUrl, publishableKey, session } from './client.ts'

const clients: SupabaseClient[] = []

async function clientFor(token: string): Promise<SupabaseClient> {
  const client = createClient(projectUrl, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  })
  await client.realtime.setAuth(token)
  clients.push(client)
  return client
}

interface Listener {
  channel: RealtimeChannel
  status: Promise<string>
  pokes: unknown[]
}

/** Joins a channel and resolves with the first final status, or 'NO_ANSWER' after 8 s. */
function listen(client: SupabaseClient, topic: string, isPrivate: boolean): Listener {
  const pokes: unknown[] = []
  const channel = client.channel(topic, { config: { private: isPrivate } })
  channel.on('broadcast', { event: 'poke' }, (message) => pokes.push(message.payload))
  const status = new Promise<string>((resolve) => {
    const timer = setTimeout(() => resolve('NO_ANSWER'), 8000)
    channel.subscribe((value, error) => {
      clearTimeout(timer)
      resolve(error === undefined ? value : `${value}: ${error.message}`)
    })
  })
  return { channel, status, pokes }
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

describe.runIf(configured)('live updates on TEST', () => {
  let hostToken = ''
  let guestToken = ''
  let strangerToken = ''
  let topic = ''
  let code = ''

  beforeAll(async () => {
    const tokens = await Promise.all([session('host-live'), session('guest'), session('stranger')])
    for (const signed of tokens) if (!signed.ok) throw new Error(`sign-in failed: HTTP ${signed.status} ${signed.code}`)
    const [h, g, s] = tokens.map((t) => (t.ok ? t.token : ''))
    hostToken = h ?? ''
    guestToken = g ?? ''
    strangerToken = s ?? ''
    const created = field(await cmd(hostToken, 'create_game', { title: 'Direktetest', nickname: 'Vert' }), 'result')
    topic = `game:${String(field(created, 'game_id'))}`
    code = String(field(field(field(created, 'state'), 'game'), 'code'))
  })

  afterAll(async () => {
    for (const client of clients) await client.removeAllChannels()
  })

  let host: Listener

  it("a member's private subscription is accepted", async () => {
    host = listen(await clientFor(hostToken), topic, true)
    expect(await host.status).toBe('SUBSCRIBED')
  })

  it("a stranger's private subscription is refused", async () => {
    const stranger = listen(await clientFor(strangerToken), topic, true)
    expect(await stranger.status).not.toBe('SUBSCRIBED')
  })

  it('a stranger cannot listen on the same topic as a public channel', async () => {
    const stranger = listen(await clientFor(strangerToken), topic, false)
    expect(
      await stranger.status,
      'Public channels are still allowed: turn off "Allow public access" in the Realtime settings.',
    ).not.toBe('SUBSCRIBED')
  })

  it('a join sends the member exactly one poke, and it carries only the revision', async () => {
    const joined = await cmd(guestToken, 'join_game', { code, nickname: 'Gjest' })
    const rev = field(field(field(field(joined, 'result'), 'state'), 'game'), 'rev')
    for (let i = 0; i < 50 && host.pokes.length === 0; i++) await wait(100)
    await wait(500)
    // Realtime adds a random message id to every broadcast; nothing else may be there.
    expect(host.pokes).toEqual([{ rev, id: expect.stringMatching(/^[0-9a-f-]{36}$/) }])
  })

  it("a member's own broadcast reaches no one", async () => {
    const guest = listen(await clientFor(guestToken), topic, true)
    expect(await guest.status).toBe('SUBSCRIBED')
    const before = host.pokes.length
    await guest.channel.send({ type: 'broadcast', event: 'poke', payload: { rev: 999 } })
    await wait(3000)
    expect(host.pokes.length).toBe(before)
  })
})
