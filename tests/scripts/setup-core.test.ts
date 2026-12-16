// The setup wizard, driven by a scripted stand-in for the owner. No terminal,
// clipboard, browser, network or file is touched.

import { describe, expect, it } from 'vitest'
import {
  findConnectionString,
  parseEnv,
  passwordIn,
  runSetup,
  setEnvValue,
  withPassword,
} from '../../scripts/setup-core.ts'
import type { SetupIo } from '../../scripts/setup-core.ts'
import type { ConnectResult } from '../../scripts/supabase-cli.ts'

const REF = 'abcdefghijklmnopqrst'
const OTHER_REF = 'zyxwvutsrqponmlkjihg'
const PROJECT_URL = `https://${REF}.supabase.co`
const HOST = 'aws-1-eu-north-1.pooler.supabase.com'
const COPIED = `postgresql://postgres.${REF}:[YOUR-PASSWORD]@${HOST}:5432/postgres`
const DIRECT = `postgresql://postgres:[YOUR-PASSWORD]@db.${REF}.supabase.co:5432/postgres`
const TRANSACTION = `postgresql://postgres.${REF}:[YOUR-PASSWORD]@${HOST}:6543/postgres`
const PASSWORD = 'S3cret-Passw0rd-xyz'

const ENV = [
  '# Norske instruksjoner her',
  'TEST_DB_URL=',
  '',
  `VITE_SUPABASE_URL=${PROJECT_URL}`,
  'VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_example',
  '',
].join('\n')

interface Script {
  env?: string
  /** Answers to visible questions, in order. Missing answers are empty lines. */
  answers?: string[]
  /** Answers to the hidden questions (address, then password), in order. Missing answers are empty lines. */
  secrets?: string[]
  /** What the clipboard holds each time it is read; undefined means it cannot be read. The last value repeats. */
  clipboard?: Array<string | undefined>
  /** Results of each connection test. The last value repeats. */
  connections?: ConnectResult[]
  /** Results of each check for anonymous sign-ins. The last value repeats. */
  signIns?: Array<boolean | undefined>
}

function stage(script: Script) {
  const said: string[] = []
  const opened: string[] = []
  const tested: Array<{ dbUrl: string; password: string }> = []
  let env = script.env ?? ENV
  let writes = 0
  const answers = [...(script.answers ?? [])]
  const secrets = [...(script.secrets ?? [])]
  const clipboard: Array<string | undefined> = [...(script.clipboard ?? [''])]
  const connections = [...(script.connections ?? [{ ok: true } as ConnectResult])]
  const signIns = [...(script.signIns ?? [true])]

  function next<T>(queue: T[]): T {
    const value = queue.length > 1 ? queue.shift() : queue[0]
    return value as T
  }

  const io: SetupIo = {
    say: (line = '') => {
      said.push(line)
    },
    ask: async (question) => {
      said.push(question)
      return answers.shift() ?? ''
    },
    askSecret: async (question) => {
      said.push(question)
      return secrets.shift() ?? ''
    },
    readClipboard: async () => next(clipboard),
    openInBrowser: async (url) => {
      opened.push(url)
    },
    readEnv: () => env,
    writeEnv: (content) => {
      env = content
      writes += 1
    },
    testConnection: async (dbUrl, password) => {
      tested.push({ dbUrl, password })
      return next(connections)
    },
    anonymousSignIns: async () => next(signIns),
  }

  return {
    io,
    said,
    opened,
    tested,
    env: () => env,
    writes: () => writes,
    output: () => said.join('\n'),
  }
}

describe('helpers', () => {
  it('reads values out of an env file', () => {
    expect(parseEnv('# c\nA=1\n B = two words \nC="quoted"\nD=\nnot a line\n')).toEqual({
      A: '1',
      B: 'two words',
      C: 'quoted',
      D: '',
    })
  })

  it('replaces a value in place and keeps everything else', () => {
    const result = setEnvValue(ENV, 'TEST_DB_URL', 'postgresql://x')
    expect(result.split('\n')).toEqual(ENV.replace('TEST_DB_URL=', 'TEST_DB_URL=postgresql://x').split('\n'))
  })

  it('adds the value when the file does not have it, and keeps Windows line endings', () => {
    expect(setEnvValue('', 'TEST_DB_URL', 'v')).toBe('TEST_DB_URL=v\n')
    expect(setEnvValue('A=1\r\nB=2\r\n', 'TEST_DB_URL', 'v')).toBe('A=1\r\nB=2\r\nTEST_DB_URL=v\r\n')
  })

  it('finds an address in copied text', () => {
    expect(findConnectionString(`  ${COPIED}\r\n`)).toBe(COPIED)
    expect(findConnectionString(`psql "${COPIED}"`)).toBe(COPIED)
    expect(findConnectionString('npm install @supabase/supabase-js')).toBeUndefined()
    expect(findConnectionString('')).toBeUndefined()
  })

  it('puts any password into the address so that it survives being parsed back', () => {
    for (const password of ['plain', 'with@at', 'a:b/c?d#e', 'spa ce', '100%', 'æøå€']) {
      const dbUrl = withPassword(COPIED, password)
      expect(dbUrl, password).toBeDefined()
      expect(decodeURIComponent(new URL(dbUrl ?? '').password), password).toBe(password)
      expect(new URL(dbUrl ?? '').hostname, password).toBe(HOST)
    }
  })

  it('reads the password part even when it contains @ or :', () => {
    expect(passwordIn(COPIED)).toBe('[YOUR-PASSWORD]')
    expect(passwordIn(`postgresql://postgres.${REF}:a@b:c@${HOST}:5432/postgres`)).toBe('a@b:c')
    expect(passwordIn('not an address')).toBeUndefined()
  })
})

describe('the wizard', () => {
  it('saves a working address and never shows the password', async () => {
    const s = stage({ clipboard: [COPIED, PASSWORD], signIns: [false, true] })
    const outcome = await runSetup(s.io)

    expect(outcome).toEqual({ dbUrlSaved: true, connectionVerified: true, anonymousSignIns: true })
    expect(s.output()).toContain('Alt er på plass')
    expect(parseEnv(s.env()).TEST_DB_URL).toBe(`postgresql://postgres.${REF}:${PASSWORD}@${HOST}:5432/postgres`)
    expect(parseEnv(s.env()).VITE_SUPABASE_URL).toBe(PROJECT_URL)
    expect(s.env().startsWith('# Norske instruksjoner her\n')).toBe(true)
    expect(s.writes()).toBe(1)
    expect(s.tested).toHaveLength(1)
    expect(s.output()).not.toContain(PASSWORD)
    expect(s.opened).toEqual([
      `https://supabase.com/dashboard/project/${REF}?showConnect=true&method=session`,
      `https://supabase.com/dashboard/project/${REF}/auth/providers`,
    ])
  })

  it('accepts a password typed at the hidden prompt and encodes special characters', async () => {
    const typed = 'p@ss:w/rd #1'
    // The second visible answer confirms that the space belongs to the password.
    const s = stage({ clipboard: [COPIED], secrets: ['', typed], answers: ['', 'j'] })
    await runSetup(s.io)

    const saved = parseEnv(s.env()).TEST_DB_URL ?? ''
    expect(decodeURIComponent(new URL(saved).password)).toBe(typed)
    expect(s.tested[0]?.password).toBe(typed)
    expect(s.output()).not.toContain(typed)
  })

  it('explains the wrong kind of address and lets the owner try again', async () => {
    const s = stage({ clipboard: [DIRECT, TRANSACTION, 'nothing useful', COPIED, PASSWORD] })
    const outcome = await runSetup(s.io)

    expect(outcome.dbUrlSaved).toBe(true)
    expect(s.output()).toContain('Direct connection')
    expect(s.output()).toContain('Transaction pooler')
    expect(s.output()).toContain('Det var ikke en databaseadresse')
  })

  it('works by pasting alone when the clipboard cannot be read', async () => {
    const s = stage({ secrets: ['', COPIED, '', PASSWORD], clipboard: [undefined] })
    const outcome = await runSetup(s.io)

    expect(outcome).toMatchObject({ dbUrlSaved: true, connectionVerified: true })
    expect(parseEnv(s.env()).TEST_DB_URL).toBe(`postgresql://postgres.${REF}:${PASSWORD}@${HOST}:5432/postgres`)
    expect(s.output()).toContain('Jeg fikk ingenting')
    expect(s.output()).toContain('Jeg fikk ikke noe passord')
    expect(s.output()).not.toContain(PASSWORD)
    expect(s.output()).not.toContain(COPIED)
  })

  it('never shows a pasted address, which may carry the password', async () => {
    const filled = COPIED.replace('[YOUR-PASSWORD]', PASSWORD)
    const s = stage({ secrets: [filled], clipboard: [undefined] })
    const outcome = await runSetup(s.io)

    expect(outcome.dbUrlSaved).toBe(true)
    expect(s.output()).not.toContain(PASSWORD)
    expect(s.output()).not.toContain(HOST)
  })

  it('never accepts an address from another project', async () => {
    const other = COPIED.replace(REF, OTHER_REF)
    const s = stage({ clipboard: [other] })
    const outcome = await runSetup(s.io)

    expect(outcome.dbUrlSaved).toBe(false)
    expect(s.writes()).toBe(0)
    expect(s.tested).toHaveLength(0)
    expect(s.output()).toContain('et annet Supabase-prosjekt')
    expect(s.output()).toContain('Ingenting ble endret')
  })

  it('stops after two wrong passwords and saves nothing', async () => {
    const wrong: ConnectResult = { ok: false, kind: 'wrong_password', detail: '' }
    const s = stage({ clipboard: [COPIED, PASSWORD], connections: [wrong] })
    const outcome = await runSetup(s.io)

    expect(outcome.dbUrlSaved).toBe(false)
    expect(s.writes()).toBe(0)
    expect(s.tested).toHaveLength(2)
    expect(s.output()).toContain('midlertidig sperre')
    expect(s.output()).not.toContain(PASSWORD)
  })

  it('keeps the address when the connection could not be tested at all', async () => {
    const offline: ConnectResult = { ok: false, kind: 'network', detail: 'dial error' }
    const s = stage({ clipboard: [COPIED, PASSWORD], connections: [offline] })
    const outcome = await runSetup(s.io)

    expect(outcome).toMatchObject({ dbUrlSaved: true, connectionVerified: false })
    expect(s.tested).toHaveLength(1)
    expect(s.output()).toContain('(ikke testet)')
  })

  it('shows how to make a new password when the owner has forgotten it', async () => {
    const s = stage({ clipboard: [COPIED, PASSWORD], secrets: ['', 'n', ''] })
    const outcome = await runSetup(s.io)

    expect(outcome.dbUrlSaved).toBe(true)
    expect(s.opened).toContain(`https://supabase.com/dashboard/project/${REF}/database/settings`)
    expect(s.output()).toContain('Reset database password')
  })

  it('does not mistake the address still on the clipboard for a password', async () => {
    const s = stage({ clipboard: [COPIED, COPIED, COPIED, COPIED, COPIED] })
    const outcome = await runSetup(s.io)

    expect(outcome.dbUrlSaved).toBe(false)
    expect(s.tested).toHaveLength(0)
    expect(s.writes()).toBe(0)
  })

  it('uses a password that was already put into the copied address', async () => {
    const filled = COPIED.replace('[YOUR-PASSWORD]', 'already%40there')
    const s = stage({ clipboard: [filled] })
    const outcome = await runSetup(s.io)

    expect(outcome.dbUrlSaved).toBe(true)
    expect(s.tested[0]?.password).toBe('already@there')
    expect(s.output()).not.toContain('Passord: ')
  })

  it('skips the first two steps when a saved address already works', async () => {
    const saved = `postgresql://postgres.${REF}:${PASSWORD}@${HOST}:5432/postgres`
    const s = stage({ env: ENV.replace('TEST_DB_URL=', `TEST_DB_URL=${saved}`) })
    const outcome = await runSetup(s.io)

    expect(outcome).toEqual({ dbUrlSaved: true, connectionVerified: true, anonymousSignIns: true })
    expect(s.writes()).toBe(0)
    expect(s.opened).toEqual([])
    expect(s.output()).not.toContain(PASSWORD)
  })

  describe('when the address is already saved without a password', () => {
    // What Supabase's Connect dialog shows today, placeholder and all.
    const saved = `postgresql://postgres.${REF}:[YOUR-DATABASE-PASSWORD]@${HOST}:5432/postgres`
    const env = ENV.replace('TEST_DB_URL=', `TEST_DB_URL=${saved}`)

    it('asks only for the password', async () => {
      const s = stage({ env, secrets: [PASSWORD] })
      const outcome = await runSetup(s.io)

      expect(outcome).toEqual({ dbUrlSaved: true, connectionVerified: true, anonymousSignIns: true })
      expect(parseEnv(s.env()).TEST_DB_URL).toBe(`postgresql://postgres.${REF}:${PASSWORD}@${HOST}:5432/postgres`)
      expect(s.output()).toContain('Bare passordet mangler')
      expect(s.output()).not.toContain('Adresse: ')
      expect(s.output()).not.toContain(PASSWORD)
      expect(s.opened).toEqual([])
      expect(s.tested).toHaveLength(1)
      expect(s.writes()).toBe(1)
    })

    it('does not try text that cannot be a password against the database', async () => {
      const s = stage({
        env,
        secrets: ['1. Connection string', saved, 'Copy the connection\ndetails', PASSWORD],
        clipboard: [undefined],
      })
      const outcome = await runSetup(s.io)

      expect(outcome.dbUrlSaved).toBe(true)
      expect(s.tested).toHaveLength(1)
      expect(s.tested[0]?.password).toBe(PASSWORD)
      expect(s.output()).toContain('inneholder mellomrom')
      expect(s.output()).toContain('Det var adressen, ikke passordet')
      expect(s.output()).toContain('Det ser ikke ut som et passord')
    })

    it('takes the password out of a whole address pasted at the password prompt', async () => {
      const s = stage({ env, secrets: [saved.replace('[YOUR-DATABASE-PASSWORD]', 'in%40side')] })
      const outcome = await runSetup(s.io)

      expect(outcome.dbUrlSaved).toBe(true)
      expect(s.tested[0]?.password).toBe('in@side')
      expect(s.output()).not.toContain('in@side')
      expect(s.output()).not.toContain('in%40side')
    })

    it('saves nothing when the password is wrong twice', async () => {
      const wrong: ConnectResult = { ok: false, kind: 'wrong_password', detail: '' }
      const s = stage({ env, secrets: ['first-wrong-one', 'second-wrong-one'], connections: [wrong] })
      const outcome = await runSetup(s.io)

      expect(outcome.dbUrlSaved).toBe(false)
      expect(s.tested).toHaveLength(2)
      expect(s.writes()).toBe(0)
      expect(parseEnv(s.env()).TEST_DB_URL).toBe(saved)
    })
  })

  it('says so when the sign-in setting cannot be checked, instead of claiming it is off', async () => {
    const s = stage({ clipboard: [COPIED, PASSWORD], signIns: [false, undefined] })
    const outcome = await runSetup(s.io)

    expect(outcome).toMatchObject({ dbUrlSaved: true, anonymousSignIns: undefined })
    expect(s.output()).toContain('Jeg fikk ikke sjekket innstillingen')
    expect(s.output()).toContain('Ikke alt ble ferdig')
  })

  it('lets the owner skip the sign-in step', async () => {
    const s = stage({ clipboard: [COPIED, PASSWORD], answers: ['', 'h'], signIns: [false] })
    const outcome = await runSetup(s.io)

    expect(outcome).toMatchObject({ dbUrlSaved: true, anonymousSignIns: false })
    expect(s.output()).toContain('Hoppet over')
  })

  it('changes nothing when the project address is missing from the env file', async () => {
    const s = stage({ env: 'TEST_DB_URL=\n' })
    const outcome = await runSetup(s.io)

    expect(outcome).toEqual({ dbUrlSaved: false, connectionVerified: false, anonymousSignIns: undefined })
    expect(s.writes()).toBe(0)
    expect(s.opened).toEqual([])
  })
})
