// Unit tests for src/core: routes, replies, texts and the content security
// policy. Runs in Node; src/core touches no DOM.

import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { contentSecurityPolicy } from '../../src/core/csp.ts'
import { formatCode, parseCode } from '../../src/core/names.ts'
import { CLIENT_CODES, parseReply, parseState, SERVER_CODES, stateOf } from '../../src/core/reply.ts'
import { ACCOUNT_DOMAIN, cleanUsername, passwordOk, usernameEmail } from '../../src/core/account.ts'
import { href, parseRoute } from '../../src/core/route.ts'
import { errorText, fill } from '../../src/core/texts.ts'
import type { ErrorContext } from '../../src/core/texts.ts'

const ID = '0f8fad5b-d9cb-469f-a165-70867728950e'

describe('routes', () => {
  it('parses every route and goes home for anything else', () => {
    expect(parseRoute('')).toEqual({ name: 'home' })
    expect(parseRoute('#/')).toEqual({ name: 'home' })
    expect(parseRoute('#/ny')).toEqual({ name: 'create' })
    expect(parseRoute('#/j')).toEqual({ name: 'join', code: '' })
    expect(parseRoute(`#/g/${ID}`)).toEqual({ name: 'game', id: ID })
    expect(parseRoute(`#/g/${ID.toUpperCase()}/inviter`)).toEqual({ name: 'invite', id: ID })
    expect(parseRoute('#/elsewhere')).toEqual({ name: 'home' })
    expect(parseRoute('#access_token=abc')).toEqual({ name: 'home' })
  })

  it('a code link keeps only its digits', () => {
    expect(parseRoute('#/j/1234-5678<b>')).toEqual({ name: 'join', code: '12345678' })
  })

  it('href and parseRoute agree', () => {
    for (const route of [
      { name: 'home' },
      { name: 'create' },
      { name: 'join', code: '12345678' },
      { name: 'game', id: ID },
      { name: 'invite', id: ID },
      { name: 'account', back: null },
      { name: 'account', back: ID },
    ] as const) {
      expect(parseRoute(href(route))).toEqual(route)
    }
  })
})

describe('usernames', () => {
  it('accepts 3–15 letters a–å, digits, - and _, in lower case', () => {
    expect(cleanUsername('  Kari_99 ')).toBe('kari_99')
    expect(cleanUsername('Bjørn-Åge')).toBe('bjørn-åge')
    for (const bad of ['ab', 'a'.repeat(16), 'kari nordmann', 'kari@x', '<b>', '']) expect(cleanUsername(bad)).toBeNull()
  })
  it('maps a username to one fixed made-up address, the same for every case', () => {
    expect(usernameEmail('kari')).toBe('u6b617269@' + ACCOUNT_DOMAIN)
    expect(usernameEmail(cleanUsername('ØØØØØØØØØØØØØØØ')!).split('@')[0]!.length).toBeLessThanOrEqual(64)
    expect(usernameEmail(cleanUsername('Kari')!)).toBe(usernameEmail(cleanUsername('KARI')!))
  })
  it('needs a password of at least eight characters', () => {
    expect(passwordOk('1234567')).toBe(false)
    expect(passwordOk('12345678')).toBe(true)
    expect(passwordOk('x'.repeat(73))).toBe(false)
  })
  it('opens the account page from #/bruker, with or without a game to go back to', () => {
    expect(parseRoute('#/bruker')).toEqual({ name: 'account', back: null })
    expect(parseRoute('#/bruker/nope')).toEqual({ name: 'account', back: null })
  })
})

describe('codes', () => {
  it('accepts eight digits with spaces or dashes, and formats them in two groups', () => {
    expect(parseCode(' 1234-5678 ')).toBe('12345678')
    expect(parseCode('１２３４５６７８')).toBe('12345678')
    expect(parseCode('1234567')).toBeNull()
    expect(parseCode('1234567a')).toBeNull()
    expect(formatCode('12345678')).toBe('1234 5678')
  })
})

describe('replies', () => {
  it('keeps known codes and turns everything unexpected into internal', () => {
    for (const code of SERVER_CODES) expect(parseReply({ ok: false, code })).toEqual({ ok: false, code })
    for (const body of [null, 'x', { ok: false, code: 'boom' }, { ok: false, code: 'offline' }, { ok: 'true' }, []]) {
      expect(parseReply(body)).toEqual({ ok: false, code: 'internal' })
    }
  })

  it('rejects a state with a missing or mistyped key', () => {
    const good = {
      game: { id: ID, code: '12345678', title: 'T', mode: 'blind', phase: 'lobby', rev: 3, beers: 0, opened: 0 },
      players: [{ seat: 1, nickname: 'A', host: true, role: null, rated: 0, locked: false }],
      me: { seat: 1, host: true, role: null },
    }
    expect(parseState(good)).toEqual(good)
    expect(parseState({ ...good, me: null })?.me).toBeNull()
    expect(parseState({ ...good, game: { ...good.game, rev: '3' } })).toBeNull()
    expect(parseState({ ...good, players: [{ seat: 1, nickname: 2, host: true }] })).toBeNull()
    expect(parseState({ game: good.game, me: null })).toBeNull()
    expect(stateOf({ ok: true, result: { state: { nope: 1 } } })).toEqual({ ok: false, code: 'internal' })
  })
})

describe('texts', () => {
  it('every error code has a text in every context', () => {
    const contexts: ErrorContext[] = ['join', 'create', 'nickname', 'title', 'code', 'other']
    for (const code of [...SERVER_CODES, ...CLIENT_CODES]) {
      for (const context of contexts) expect(errorText(code, context).length).toBeGreaterThan(10)
    }
  })

  it('fills placeholders as plain text', () => {
    expect(fill('Hei {name}!', { name: '<b>x</b>' })).toBe('Hei <b>x</b>!')
    expect(errorText('name_taken', 'nickname', { name: 'Kari' })).toContain('«Kari B»')
  })
})

describe('content security policy', () => {
  it('lets the page talk only to the configured project, over https and wss', () => {
    const csp = contentSecurityPolicy('https://abc.supabase.co/')
    expect(csp).toContain("connect-src 'self' https://abc.supabase.co wss://abc.supabase.co;")
    expect(csp).toContain("script-src 'self'")
    expect(csp).not.toContain('unsafe')
    expect(() => contentSecurityPolicy('http://abc.supabase.co')).toThrow()
  })
})

describe('the source', () => {
  it('never renders HTML from strings or evaluates code', () => {
    const banned = /dangerouslySetInnerHTML|innerHTML|outerHTML|insertAdjacentHTML|document\.write|eval\(|new Function\(/
    const walk = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const path = join(dir, name)
        return statSync(path).isDirectory() ? walk(path) : [path]
      })
    const offenders = walk(join(process.cwd(), 'src')).filter((file) => banned.test(readFileSync(file, 'utf8')))
    expect(offenders).toEqual([])
  })
})

describe('my list', () => {
  it('places, moves and lists waiting drinks', async () => {
    const { placeAt, moveInList, waiting } = await import('../../src/core/mylist.ts')
    expect(placeAt([], 1, 0)).toEqual([1])
    expect(placeAt([1, 2], 3, 1)).toEqual([1, 3, 2])
    expect(placeAt([1, 2], 3, 9)).toEqual([1, 2, 3])
    expect(placeAt([1, 2, 3], 1, 2)).toEqual([2, 3, 1])
    expect(placeAt([1, 2, 3], 3, 0)).toEqual([3, 1, 2])
    expect(moveInList([1, 2, 3], 2, -1)).toEqual([1, 3, 2])
    expect(moveInList([1, 2, 3], 0, -1)).toBeNull()
    expect(moveInList([1, 2, 3], 2, 1)).toBeNull()
    expect(waiting([2], 3)).toEqual([1, 3])
    expect(waiting([1, 2], 2)).toEqual([])
  })
})
