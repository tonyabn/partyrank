import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'

const here = dirname(fileURLToPath(import.meta.url))
const migrationsDir = join(here, '..', '..', 'supabase', 'migrations')

/** The roles a browser can hold when it talks to the Data API. */
export type ClientRole = 'anon' | 'authenticated'

/** Runs one SQL statement and returns its rows. */
export type Run = <Row = Record<string, unknown>>(sql: string, params?: unknown[]) => Promise<Row[]>

export interface AsOptions {
  /** Start the transaction read only, as the Data API does for a GET request. */
  readOnly?: boolean
  /** Mark the token as an anonymous account (is_anonymous), as Supabase does. */
  anonymous?: boolean
}

export interface TestDb {
  /** Runs SQL as the database owner. For setup and for inspecting the catalog. */
  owner: Run
  /**
   * Runs `fn` the way the Data API runs a request: in one transaction, as a
   * client role, with the caller's user id in the token claims. Pass `null`
   * as `uid` for a request that carries no user.
   */
  as<T>(role: ClientRole, uid: string | null, fn: (run: Run) => Promise<T>, options?: AsOptions): Promise<T>
  close(): Promise<void>
}

/** Starts an empty in-process Postgres and applies the shim and every migration. */
export async function startDb(): Promise<TestDb> {
  const db = await PGlite.create()

  await db.exec(readFileSync(join(here, 'shim.sql'), 'utf8'))
  const migrations = readdirSync(migrationsDir)
    .filter((name) => name.endsWith('.sql'))
    .sort()
  for (const name of migrations) {
    await db.exec(readFileSync(join(migrationsDir, name), 'utf8'))
  }

  const run: Run = async <Row>(sql: string, params: unknown[] = []) => {
    const result = await db.query<Row>(sql, params)
    return result.rows
  }

  return {
    owner: run,
    async as(role, uid, fn, options = {}) {
      const claims = uid === null ? '' : JSON.stringify({ sub: uid, role, ...(options.anonymous ? { is_anonymous: true } : {}) })
      await db.exec(options.readOnly ? 'begin read only' : 'begin')
      try {
        await db.query(`select set_config('request.jwt.claims', $1, true)`, [claims])
        // `role` comes from a fixed union type, so it is safe to place in the statement.
        await db.exec(`set local role ${role}`)
        const value = await fn(run)
        await db.exec('commit')
        return value
      } catch (error) {
        await db.exec('rollback')
        throw error
      }
    },
    close: () => db.close(),
  }
}
