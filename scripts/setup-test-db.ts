// Setup wizard for the TEST database. Run it in a terminal:
//
//   npm run setup:test
//
// It asks the owner for the database address and password, checks that they
// belong to the test project and that they work, and saves them in .env.local.
// The conversation itself lives in setup-core.ts; this file only connects it
// to the real terminal, clipboard, browser and files.

import { execFile } from 'node:child_process'
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { Writable } from 'node:stream'
import { runSetup } from './setup-core.ts'
import type { SetupIo } from './setup-core.ts'
import { testConnection } from './supabase-cli.ts'

const root = process.cwd()
const envFile = resolve(root, '.env.local')

// --- Terminal ---------------------------------------------------------------
//
// Node's own line editor reads the keyboard. Everything it would echo goes
// through a stream that can be muted, which is how the password stays off the
// screen: while a secret is typed, nothing the editor writes gets through.

const isTerminal = process.stdin.isTTY === true

let muted = false
const screen = new Writable({
  write(chunk, _encoding, callback) {
    if (!muted) process.stdout.write(chunk)
    callback()
  },
})

const lineEditor = createInterface({
  input: process.stdin,
  output: screen,
  terminal: isTerminal,
  // No history: the arrow keys must never bring a typed password back up.
  historySize: 0,
})

const queued: string[] = []
let waiting: ((line: string) => void) | undefined
let inputEnded = false

lineEditor.on('line', (line) => {
  if (waiting !== undefined) {
    const done = waiting
    waiting = undefined
    done(line)
    return
  }
  // A line nobody asked for. From a keyboard it is a double Enter or the tail
  // of a paste, and is dropped. From a pipe it is the answer to a later
  // question, and is kept.
  if (!isTerminal) queued.push(line)
})

// When the input ends (a closed terminal, or a pipe that runs dry), questions
// are answered with an empty line instead of waiting for ever.
lineEditor.on('close', () => {
  inputEnded = true
  if (waiting !== undefined) {
    const done = waiting
    waiting = undefined
    done('')
  }
})

lineEditor.on('SIGINT', () => {
  muted = false
  process.stdout.write('\nAvbrutt. Ingenting mer ble endret.\n')
  process.exit(130)
})

function nextLine(): Promise<string> {
  const ready = queued.shift()
  if (ready !== undefined) return Promise.resolve(ready)
  if (inputEnded) return Promise.resolve('')
  return new Promise((done) => {
    waiting = done
  })
}

async function ask(prompt: string): Promise<string> {
  lineEditor.setPrompt(prompt)
  lineEditor.prompt()
  const answer = await nextLine()
  // A keyboard's Enter has already moved to a new line; a pipe has not.
  if (!isTerminal) process.stdout.write('\n')
  return answer
}

async function askSecret(prompt: string): Promise<string> {
  process.stdout.write(prompt)
  lineEditor.setPrompt('')
  muted = true
  try {
    return await nextLine()
  } finally {
    muted = false
    process.stdout.write('\n')
  }
}

// --- Clipboard and browser (Windows) ----------------------------------------

function readClipboard(): Promise<string | undefined> {
  return new Promise((done) => {
    execFile(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Get-Clipboard -Raw',
      ],
      { encoding: 'utf8', windowsHide: true, timeout: 15_000 },
      (error, stdout) => done(error === null ? stdout : undefined),
    )
  })
}

function openInBrowser(url: string): Promise<void> {
  // For trying the wizard out without windows popping up. The address is
  // always printed as well, so nothing is lost.
  if (process.env.RANKINGSPILL_NO_BROWSER === '1') return Promise.resolve()
  return new Promise((done) => {
    // No shell is involved, so the & in the address needs no quoting.
    execFile('rundll32.exe', ['url.dll,FileProtocolHandler', url], { windowsHide: true }, () => done())
  })
}

// --- Supabase ---------------------------------------------------------------

async function anonymousSignIns(projectUrl: string, publishableKey: string): Promise<boolean | undefined> {
  try {
    const response = await fetch(`${projectUrl.replace(/\/+$/, '')}/auth/v1/settings`, {
      headers: { apikey: publishableKey },
      signal: AbortSignal.timeout(20_000),
    })
    if (!response.ok) return undefined
    const body: unknown = await response.json()
    if (typeof body !== 'object' || body === null) return undefined
    const external: unknown = (body as Record<string, unknown>).external
    if (typeof external !== 'object' || external === null) return undefined
    const value: unknown = (external as Record<string, unknown>).anonymous_users
    return typeof value === 'boolean' ? value : undefined
  } catch {
    return undefined
  }
}

// --- Files ------------------------------------------------------------------

function writeEnv(content: string): void {
  // Written to a neighbour first and then moved into place, so that a crash
  // cannot leave half a file behind.
  const temporary = `${envFile}.tmp.local`
  writeFileSync(temporary, content, { encoding: 'utf8' })
  renameSync(temporary, envFile)
}

const io: SetupIo = {
  say: (line = '') => console.log(line),
  ask,
  askSecret,
  readClipboard,
  openInBrowser,
  readEnv: () => (existsSync(envFile) ? readFileSync(envFile, 'utf8') : ''),
  writeEnv,
  testConnection: (dbUrl, password) => testConnection(root, dbUrl, password),
  anonymousSignIns,
}

runSetup(io)
  .then(() => process.exit(0))
  .catch(() => {
    // The error itself is not printed: it could carry the address.
    muted = false
    console.log('\nNoe gikk galt i veiviseren. Ingenting mer ble endret. Si fra til Claude.')
    process.exit(1)
  })
