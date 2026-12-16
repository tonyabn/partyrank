// Decides whether a database connection string may be used for unattended
// changes. Only the TEST project qualifies: its connection string must belong
// to the same project as the public address in .env.local, and it must go
// through Supabase's session pooler.
//
// A reason returned from here is safe to print. It never contains the
// connection string or any part of the password.

export type TargetProblem =
  | 'no_project_url'
  | 'empty'
  | 'not_a_url'
  | 'wrong_scheme'
  | 'not_pooler'
  | 'wrong_port'
  | 'wrong_database'
  | 'bad_encoding'
  | 'wrong_project'
  | 'placeholder_password'

export type TargetCheck =
  | { ok: true; password: string }
  | { ok: false; code: TargetProblem; reason: string }

/** The 20-letter project reference in an address like https://<ref>.supabase.co. */
export function projectRef(projectUrl: string): string | undefined {
  let host: string
  try {
    host = new URL(projectUrl).hostname
  } catch {
    return undefined
  }
  return /^([a-z]{20})\.supabase\.co$/.exec(host)?.[1]
}

/** True for the text Supabase shows where the password belongs, such as [YOUR-PASSWORD]. */
export function isPasswordPlaceholder(password: string): boolean {
  return password === '' || /^\[.*\]$/.test(password) || /YOUR-(DATABASE-)?PASSWORD/i.test(password)
}

function refuse(code: TargetProblem, reason: string): TargetCheck {
  return { ok: false, code, reason }
}

export function checkTestTarget(dbUrl: string, projectUrl: string): TargetCheck {
  const ref = projectRef(projectUrl)
  if (ref === undefined) {
    return refuse('no_project_url', 'VITE_SUPABASE_URL is missing or is not a Supabase project address.')
  }
  if (dbUrl.trim() === '') {
    return refuse('empty', 'TEST_DB_URL is empty.')
  }

  let url: URL
  try {
    url = new URL(dbUrl.trim())
  } catch {
    return refuse(
      'not_a_url',
      'TEST_DB_URL is not a valid connection string. A password with special characters must be percent-encoded.',
    )
  }

  if (url.protocol !== 'postgresql:' && url.protocol !== 'postgres:') {
    return refuse('wrong_scheme', 'TEST_DB_URL must start with postgresql://')
  }
  if (!url.hostname.endsWith('.pooler.supabase.com')) {
    return refuse(
      'not_pooler',
      'TEST_DB_URL must be the "Session pooler" string, whose host ends in pooler.supabase.com.',
    )
  }
  if (url.port !== '5432') {
    return refuse('wrong_port', 'TEST_DB_URL must use port 5432 (the session pooler, not the transaction pooler).')
  }
  if (url.pathname !== '/postgres') {
    return refuse('wrong_database', 'TEST_DB_URL must end in /postgres')
  }

  let user: string
  let password: string
  try {
    user = decodeURIComponent(url.username)
    password = decodeURIComponent(url.password)
  } catch {
    return refuse('bad_encoding', 'TEST_DB_URL contains a broken percent-encoding.')
  }

  if (user !== `postgres.${ref}`) {
    return refuse(
      'wrong_project',
      'TEST_DB_URL belongs to another project than VITE_SUPABASE_URL. Only the test project may be used here.',
    )
  }
  if (isPasswordPlaceholder(password)) {
    return refuse(
      'placeholder_password',
      'TEST_DB_URL still has the password placeholder. Put the database password in its place.',
    )
  }

  return { ok: true, password }
}
