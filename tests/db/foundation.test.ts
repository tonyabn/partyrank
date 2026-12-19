import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { startDb, type TestDb } from './harness.ts'

const PLAYER = '11111111-1111-4111-8111-111111111111'

/** Every function a client role is allowed to execute. Adding to this list is a deliberate change. */
const CLIENT_FUNCTIONS = ['api.cmd', 'app.can_listen', 'app.cmd']

let t: TestDb

beforeAll(async () => {
  t = await startDb()
})

afterAll(async () => {
  await t.close()
})

describe('what a client can do', () => {
  it('lets a signed-in client call ping', async () => {
    const rows = await t.as('authenticated', PLAYER, (run) =>
      run<{ reply: unknown }>(`select api.cmd('ping') as reply`),
    )
    expect(rows[0]?.reply).toEqual({ ok: true, result: { schema_version: 10 } })
  })

  it('answers not_found for an unknown command', async () => {
    const rows = await t.as('authenticated', PLAYER, (run) =>
      run<{ reply: unknown }>(`select api.cmd('no_such_command') as reply`),
    )
    expect(rows[0]?.reply).toEqual({ ok: false, code: 'not_found' })
  })

  it('answers not_found when the request carries no user', async () => {
    const rows = await t.as('authenticated', null, (run) =>
      run<{ reply: unknown }>(`select api.cmd('ping') as reply`),
    )
    expect(rows[0]?.reply).toEqual({ ok: false, code: 'not_found' })
  })

  it('refuses a signed-in client that reads a table directly', async () => {
    await expect(
      t.as('authenticated', PLAYER, (run) => run(`select * from app.config`)),
    ).rejects.toThrow(/permission denied/)
  })

  it('refuses a signed-in client that writes a table directly', async () => {
    await expect(
      t.as('authenticated', PLAYER, (run) =>
        run(`update app.config set value = to_jsonb(2) where key = 'schema_version'`),
      ),
    ).rejects.toThrow(/permission denied/)
  })

  it('refuses an anonymous client everything', async () => {
    await expect(
      t.as('anon', null, (run) => run(`select api.cmd('ping')`)),
    ).rejects.toThrow(/permission denied/)
    await expect(
      t.as('anon', null, (run) => run(`select * from app.config`)),
    ).rejects.toThrow(/permission denied/)
  })
})

/** Every privilege a client role holds on a table or view in app. Must be empty. */
const TABLE_PRIVILEGES = `
  select c.relname, r.rolname, p.privilege
  from pg_class as c
  join pg_namespace as n on n.oid = c.relnamespace
  cross join (values ('anon'), ('authenticated'), ('service_role')) as r (rolname)
  cross join (values ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'),
                     ('TRUNCATE'), ('REFERENCES'), ('TRIGGER')) as p (privilege)
  where n.nspname = 'app'
    and c.relkind in ('r', 'p', 'v', 'm')
    and has_table_privilege(r.rolname, c.oid, p.privilege)
`

describe('what the catalog says', () => {
  it('gives client roles no privilege on any table in app', async () => {
    expect(await t.owner(TABLE_PRIVILEGES)).toEqual([])
  })

  it('notices a leaked privilege, and row level security still hides the rows', async () => {
    await t.owner(`grant select on app.config to authenticated`)
    try {
      // The check above is not vacuous: it reports the grant.
      expect(await t.owner(TABLE_PRIVILEGES)).toEqual([
        { relname: 'config', rolname: 'authenticated', privilege: 'SELECT' },
      ])
      // The second lock holds on its own: the deny-all policy returns no rows.
      const rows = await t.as('authenticated', PLAYER, (run) => run(`select * from app.config`))
      expect(rows).toEqual([])
    } finally {
      await t.owner(`revoke select on app.config from authenticated`)
    }
  })

  it('has row level security on every table in app', async () => {
    const rows = await t.owner(`
      select c.relname
      from pg_class as c
      join pg_namespace as n on n.oid = c.relnamespace
      where n.nspname = 'app' and c.relkind in ('r', 'p') and not c.relrowsecurity
    `)
    expect(rows).toEqual([])
  })

  it('lets a signed-in client execute exactly the allowlisted functions', async () => {
    const rows = await t.owner<{ fn: string }>(`
      select n.nspname || '.' || p.proname as fn
      from pg_proc as p
      join pg_namespace as n on n.oid = p.pronamespace
      where n.nspname in ('app', 'api', 'public')
        and has_function_privilege('authenticated', p.oid, 'EXECUTE')
      order by 1
    `)
    expect(rows.map((row) => row.fn)).toEqual(CLIENT_FUNCTIONS)
  })

  it('lets an anonymous client execute nothing', async () => {
    const rows = await t.owner(`
      select n.nspname || '.' || p.proname as fn
      from pg_proc as p
      join pg_namespace as n on n.oid = p.pronamespace
      where n.nspname in ('app', 'api', 'public')
        and has_function_privilege('anon', p.oid, 'EXECUTE')
    `)
    expect(rows).toEqual([])
  })

  it('pins an empty search_path on every function in app and api', async () => {
    const rows = await t.owner<{ fn: string; config: string[] | null }>(`
      select n.nspname || '.' || p.proname as fn, p.proconfig as config
      from pg_proc as p
      join pg_namespace as n on n.oid = p.pronamespace
      where n.nspname in ('app', 'api')
      order by 1
    `)
    expect(rows.length).toBeGreaterThan(0)
    for (const row of rows) {
      expect(row.config, row.fn).toContain('search_path=""')
    }
  })

  it('tells the Data API to serve schema api and nothing else', async () => {
    const rows = await t.owner<{ config: string[] }>(`
      select s.setconfig as config
      from pg_db_role_setting as s
      join pg_roles as r on r.oid = s.setrole
      where r.rolname = 'authenticator' and s.setdatabase = 0
    `)
    expect(rows).toHaveLength(1)
    expect(rows[0]?.config).toEqual(['pgrst.db_schemas=api'])
  })

  it('keeps a function created later closed to clients', async () => {
    await t.owner(`create function app.later_probe() returns int language sql as 'select 1'`)
    try {
      await expect(
        t.as('authenticated', PLAYER, (run) => run(`select app.later_probe()`)),
      ).rejects.toThrow(/permission denied/)
    } finally {
      await t.owner(`drop function app.later_probe()`)
    }
  })
})
