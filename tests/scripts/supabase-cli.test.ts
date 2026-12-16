// The parts of the CLI wrapper that keep the password out of the output and
// make sense of a failed connection.

import { describe, expect, it } from 'vitest'
import { classifyConnectFailure, redact, secretsOf } from '../../scripts/supabase-cli.ts'

const PASSWORD = 'p@ss/word'
const DB_URL = `postgresql://postgres.abcdefghijklmnopqrst:${encodeURIComponent(PASSWORD)}@aws-1-eu-north-1.pooler.supabase.com:5432/postgres`

describe('redact', () => {
  it('removes the address and the password in every form', () => {
    const secrets = secretsOf(DB_URL, PASSWORD)
    const noisy = [
      `connecting to ${DB_URL}`,
      `password=${PASSWORD} host=aws-1-eu-north-1.pooler.supabase.com`,
      `encoded ${encodeURIComponent(PASSWORD)} twice ${encodeURIComponent(PASSWORD)}`,
    ].join('\n')
    const clean = redact(noisy, secrets)

    expect(clean).not.toContain(PASSWORD)
    expect(clean).not.toContain(encodeURIComponent(PASSWORD))
    expect(clean).toContain('host=aws-1-eu-north-1.pooler.supabase.com')
    expect(clean.match(/\*\*\*/g)).toHaveLength(4)
  })

  it('handles a plain password and leaves other text alone', () => {
    const secrets = secretsOf('postgresql://u:simple@h:5432/postgres', 'simple')
    expect(redact('nothing secret here', secrets)).toBe('nothing secret here')
    expect(redact('it was simple', secrets)).toBe('it was ***')
  })
})

describe('classifyConnectFailure', () => {
  it('recognises the failures a person can act on', () => {
    const cases: Array<[string, string]> = [
      ['wrong_password', 'failed SASL auth (FATAL: password authentication failed for user "postgres" (SQLSTATE 28P01))'],
      ['unknown_project', 'FATAL: Tenant or user not found (SQLSTATE XX000)'],
      [
        'network',
        '{"_tag":"Error","error":{"code":"DbConnectError","message":"failed to connect to postgres: dial error (connect ECONNREFUSED 127.0.0.1:1)"}}',
      ],
      ['network', 'hostname resolving error (lookup aws-9.pooler.supabase.com: no such host)'],
      ['other', 'something nobody has seen before'],
    ]
    for (const [expected, output] of cases) {
      expect(classifyConnectFailure(output), output).toBe(expected)
    }
  })
})
