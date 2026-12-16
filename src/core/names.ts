// Mirrors app.clean_text, app.name_key and the join-code rule in
// supabase/migrations/20261215000400_lobby_commands.sql. The database decides;
// these only let the forms answer before a round trip. A test checks that both
// sides agree.

const ALLOWED =
  /^(?:[A-Za-z0-9À-ÖØ-öø-ſ .,:;!?'"()&/#+_@*%–—‘’“”«»-]|[☀-➿\u{1F1E6}-\u{1F1FF}\u{1F300}-\u{1FAFF}]️?(?:‍[☀-➿\u{1F300}-\u{1FAFF}]️?)*)+$/u
const HAS_LETTER = /[A-Za-z0-9À-ÖØ-öø-ſ]/

const utf8 = new TextEncoder()

/** Returns the cleaned text, or null when the database would refuse it. */
export function cleanText(text: string, max: number): string | null {
  if (text.includes('\u0000') || utf8.encode(text).length > 400) return null
  const value = text.normalize('NFKC').replace(/[\t\n\v\f\r ]+/g, ' ').replace(/^ +| +$/g, '')
  const length = [...value].length
  if (length < 1 || length > max) return null
  if (!ALLOWED.test(value) || !HAS_LETTER.test(value)) return null
  return value
}

const UPPER = 'ÀÁÂÃÄÅÆÇÈÉÊËÌÍÎÏÐÑÒÓÔÕÖØÙÚÛÜÝÞĀĂĄĆĈĊČĎĐĒĔĖĘĚĜĞĠĢĤĦĨĪĬĮĲĴĶĹĻĽĿŁŃŅŇŊŌŎŐŒŔŖŘŚŜŞŠŢŤŦŨŪŬŮŰŲŴŶŸŹŻŽ'
const LOWER = 'àáâãäåæçèéêëìíîïðñòóôõöøùúûüýþāăąćĉċčďđēĕėęěĝğġģĥħĩīĭįĳĵķĺļľŀłńņňŋōŏőœŕŗřśŝşšţťŧũūŭůűųŵŷÿźżž'

/** The key two nicknames in one game must not share. */
export function nameKey(name: string): string {
  let out = ''
  for (const ch of name.replace(/[️‍]/g, '')) {
    const i = UPPER.indexOf(ch)
    const mapped = i >= 0 ? (LOWER[i] ?? ch) : ch
    out += mapped >= 'A' && mapped <= 'Z' ? mapped.toLowerCase() : mapped
  }
  return out
}

/** Eight digits, or null. Spaces and dashes are ignored, as the database does. */
export function parseCode(input: string): string | null {
  const digits = input.normalize('NFKC').replace(/[\t\n\v\f\r -]/g, '')
  return /^[0-9]{8}$/.test(digits) ? digits : null
}

export function formatCode(code: string): string {
  return code.length === 8 ? `${code.slice(0, 4)} ${code.slice(4)}` : code
}
