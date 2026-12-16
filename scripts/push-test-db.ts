// Pushes the migrations in supabase/migrations to the hosted TEST database.
//
//   npm run db:push:test               apply what is new
//   npm run db:push:test -- --dry-run  only list what would be applied
//
// The connection string is read from .env.local and handed straight to the
// Supabase CLI. It is never printed, and everything the CLI prints is filtered
// so that the password cannot end up in a terminal or a log.
//
// The CLI refuses to change a hosted project unless it is told --yes. That
// flag is passed here only after checkTestTarget has confirmed that the
// connection string belongs to the test project.

import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseEnv } from './setup-core.ts'
import { cliInstalled, runCli, secretsOf } from './supabase-cli.ts'
import { checkTestTarget } from './test-target.ts'

function fail(message: string): never {
  console.error(`push-test-db: ${message}`)
  process.exit(1)
}

const root = process.cwd()
const envFile = resolve(root, '.env.local')
const env = parseEnv(existsSync(envFile) ? readFileSync(envFile, 'utf8') : '')
const dbUrl = (env.TEST_DB_URL ?? '').trim()

const check = checkTestTarget(dbUrl, env.VITE_SUPABASE_URL ?? '')
if (!check.ok) fail(`${check.reason} Nothing was changed.`)
if (!cliInstalled(root)) fail('The Supabase CLI is not installed. Run npm install first.')

const result = await runCli({
  root,
  args: ['db', 'push', `--remote=${dbUrl}`, '--yes', ...process.argv.slice(2)],
  secrets: secretsOf(dbUrl, check.password),
  onLine: (line) => console.log(line),
})
process.exit(result.code)
