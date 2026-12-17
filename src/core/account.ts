// Usernames for permanent accounts. Supabase Auth signs in with an e-mail
// address, so a username is mapped to a made-up address on our own domain.
// No mail is ever sent to it: the project confirms addresses automatically.

export const ACCOUNT_DOMAIN = 'brukere.partyrank.tonynorgaard.no'
export const PASSWORD_MIN = 8
export const PASSWORD_MAX = 72

const USERNAME = /^[a-z0-9æøå_-]{3,15}$/

/** The username in its stored form (lower case), or null if it is not allowed. */
export function cleanUsername(raw: string): string | null {
  const name = raw.normalize('NFC').trim().toLowerCase()
  return USERNAME.test(name) ? name : null
}

/** The made-up sign-in address for a clean username: «u» plus its UTF-8 bytes in hex. */
export function usernameEmail(clean: string): string {
  const hex = [...new TextEncoder().encode(clean)].map((b) => b.toString(16).padStart(2, '0')).join('')
  return `u${hex}@${ACCOUNT_DOMAIN}`
}

export function passwordOk(password: string): boolean {
  return password.length >= PASSWORD_MIN && new TextEncoder().encode(password).length <= PASSWORD_MAX
}
