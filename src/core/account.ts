// Accounts are e-mail and password. The checks here match the database's.

export const PASSWORD_MIN = 8
export const PASSWORD_MAX = 72

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

/** The address in its stored form (trimmed, lower case), or null if it does not look like one. */
export function cleanEmail(raw: string): string | null {
  const email = raw.normalize('NFC').trim().toLowerCase()
  return email.length <= 254 && EMAIL.test(email) ? email : null
}

export function passwordOk(password: string): boolean {
  return password.length >= PASSWORD_MIN && new TextEncoder().encode(password).length <= PASSWORD_MAX
}
