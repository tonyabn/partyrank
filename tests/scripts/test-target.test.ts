// The guard that decides whether unattended database changes are allowed.
// It must accept the test project's session-pooler string and nothing else.

import { describe, expect, it } from 'vitest'
import { checkTestTarget, projectRef } from '../../scripts/test-target.ts'

const REF = 'abcdefghijklmnopqrst'
const OTHER_REF = 'zyxwvutsrqponmlkjihg'
const PROJECT_URL = `https://${REF}.supabase.co`
const PASSWORD = 'correct-horse-battery'

function dbUrl(parts: { ref?: string; password?: string; host?: string; port?: string; path?: string } = {}): string {
  const ref = parts.ref ?? REF
  const password = parts.password ?? PASSWORD
  const host = parts.host ?? 'aws-1-eu-north-1.pooler.supabase.com'
  const port = parts.port ?? '5432'
  const path = parts.path ?? '/postgres'
  return `postgresql://postgres.${ref}:${password}@${host}:${port}${path}`
}

describe('projectRef', () => {
  it('reads the reference out of a project address', () => {
    expect(projectRef(PROJECT_URL)).toBe(REF)
    expect(projectRef(`${PROJECT_URL}/`)).toBe(REF)
  })

  it('rejects anything that is not a project address', () => {
    for (const value of ['', 'not a url', 'https://example.com', 'https://short.supabase.co', `https://${REF}.supabase.co.evil.example`]) {
      expect(projectRef(value), value).toBeUndefined()
    }
  })
})

describe('checkTestTarget', () => {
  it('accepts the session-pooler string of the same project', () => {
    expect(checkTestTarget(dbUrl(), PROJECT_URL)).toEqual({ ok: true, password: PASSWORD })
  })

  it('decodes a percent-encoded password', () => {
    expect(checkTestTarget(dbUrl({ password: 'p%40ss%2Fword' }), PROJECT_URL)).toEqual({ ok: true, password: 'p@ss/word' })
  })

  it('refuses a connection string that belongs to another project', () => {
    const result = checkTestTarget(dbUrl({ ref: OTHER_REF }), PROJECT_URL)
    expect(result.ok).toBe(false)
  })

  it('refuses everything that is not the session pooler of that project', () => {
    const cases: Record<string, [string, string]> = {
      empty: ['', 'empty'],
      blank: ['   ', 'empty'],
      'not a url': ['just some text', 'not_a_url'],
      'wrong scheme': [dbUrl().replace('postgresql://', 'https://'), 'wrong_scheme'],
      'direct host': [dbUrl({ host: `db.${REF}.supabase.co` }), 'not_pooler'],
      'look-alike host': [dbUrl({ host: 'pooler.supabase.com.evil.example' }), 'not_pooler'],
      'transaction pooler': [dbUrl({ port: '6543' }), 'wrong_port'],
      'other database': [dbUrl({ path: '/other' }), 'wrong_database'],
      'other project': [dbUrl({ ref: OTHER_REF }), 'wrong_project'],
      'placeholder password': [dbUrl({ password: '[YOUR-PASSWORD]' }), 'placeholder_password'],
      'placeholder password, long form': [dbUrl({ password: '[YOUR-DATABASE-PASSWORD]' }), 'placeholder_password'],
      'no password': [dbUrl({ password: '' }), 'placeholder_password'],
    }
    for (const [name, [value, code]] of Object.entries(cases)) {
      expect(checkTestTarget(value, PROJECT_URL), name).toMatchObject({ ok: false, code })
    }
  })

  it('refuses when the project address is missing', () => {
    expect(checkTestTarget(dbUrl(), '').ok).toBe(false)
  })

  it('never repeats the password or the connection string in a reason', () => {
    const attempts = [
      dbUrl({ ref: OTHER_REF }),
      dbUrl({ host: `db.${REF}.supabase.co` }),
      dbUrl({ port: '6543' }),
      dbUrl({ path: '/other' }),
      dbUrl().replace('postgresql://', 'https://'),
    ]
    for (const attempt of attempts) {
      const result = checkTestTarget(attempt, PROJECT_URL)
      expect(result.ok).toBe(false)
      if (!result.ok) {
        expect(result.reason).not.toContain(PASSWORD)
        expect(result.reason).not.toContain(attempt)
      }
    }
  })
})
