// Runs the Supabase CLI that is installed in this project, and keeps the
// database password out of everything it prints.

import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

export interface CliResult {
  /** Exit code; 1 when the CLI could not be started at all. */
  code: number
  /** Everything the CLI wrote, with every secret replaced by ***. */
  output: string
}

export function cliPath(root: string): string {
  return resolve(root, 'node_modules/supabase/dist/supabase.js')
}

export function cliInstalled(root: string): boolean {
  return existsSync(cliPath(root))
}

/** Every form the password could take in the CLI's output, longest first. */
export function secretsOf(dbUrl: string, password: string): string[] {
  let encodedInUrl = ''
  try {
    encodedInUrl = new URL(dbUrl).password
  } catch {
    encodedInUrl = ''
  }
  return [dbUrl, password, encodeURIComponent(password), encodedInUrl]
    .filter((secret) => secret.length > 0)
    .sort((a, b) => b.length - a.length)
}

export function redact(text: string, secrets: readonly string[]): string {
  let result = text
  for (const secret of secrets) result = result.split(secret).join('***')
  return result
}

export interface RunOptions {
  root: string
  args: readonly string[]
  secrets: readonly string[]
  /** Called with each complete, already redacted line as it arrives. */
  onLine?: (line: string) => void
}

export function runCli(options: RunOptions): Promise<CliResult> {
  return new Promise((done) => {
    const child = spawn(process.execPath, [cliPath(options.root), ...options.args], {
      cwd: options.root,
      stdio: ['ignore', 'pipe', 'pipe'],
    })

    const lines: string[] = []
    // Output is handled one whole line at a time, so that a secret cannot
    // slip through by being split across two chunks.
    const collect = (source: NodeJS.ReadableStream): void => {
      let pending = ''
      const emit = (line: string): void => {
        const safe = redact(line, options.secrets)
        lines.push(safe)
        options.onLine?.(safe)
      }
      source.setEncoding('utf8')
      source.on('data', (chunk: string) => {
        pending += chunk
        const parts = pending.split('\n')
        pending = parts.pop() ?? ''
        for (const part of parts) emit(part.replace(/\r$/, ''))
      })
      source.on('end', () => {
        if (pending !== '') emit(pending)
      })
    }
    collect(child.stdout)
    collect(child.stderr)

    child.on('error', () => done({ code: 1, output: 'The Supabase CLI could not be started.' }))
    child.on('close', (code) => done({ code: code ?? 1, output: lines.join('\n') }))
  })
}

export type ConnectProblem = 'wrong_password' | 'unknown_project' | 'network' | 'other'

export type ConnectResult = { ok: true } | { ok: false; kind: ConnectProblem; detail: string }

/** Sorts a connection failure into the few cases a person can act on. */
export function classifyConnectFailure(output: string): ConnectProblem {
  if (/28P01|password authentication failed|failed SASL auth|invalid password/i.test(output)) return 'wrong_password'
  if (/tenant or user not found|XX000/i.test(output)) return 'unknown_project'
  if (/ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|dial error|hostname resolving|timeout|no such host/i.test(output)) {
    return 'network'
  }
  return 'other'
}

/** Connects and runs one harmless read-only statement. Changes nothing. */
export async function testConnection(root: string, dbUrl: string, password: string): Promise<ConnectResult> {
  if (!cliInstalled(root)) {
    return { ok: false, kind: 'other', detail: 'The Supabase CLI is not installed. Run npm install first.' }
  }
  const result = await runCli({
    root,
    // A dry run of the push connects, reads the migration history and writes
    // nothing. (Tried against a local Postgres: `db query --read-only` could
    // not connect there, while this did.) No `--yes` here: a dry run
    // changes nothing, and only push-test-db.ts may pass that flag.
    args: ['db', 'push', `--remote=${dbUrl}`, '--dry-run', '--output-format', 'json'],
    secrets: secretsOf(dbUrl, password),
  })
  if (result.code === 0 && !/"_tag"\s*:\s*"Error"/.test(result.output)) return { ok: true }
  return { ok: false, kind: classifyConnectFailure(result.output), detail: result.output.slice(-600) }
}
