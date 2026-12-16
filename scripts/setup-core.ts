// The setup wizard for the TEST database, without any real input or output.
//
// Everything the wizard does to the outside world goes through SetupIo, so the
// whole conversation can be tested offline. The entry point that wires it to
// the terminal, the clipboard and the browser is setup-test-db.ts.
//
// The texts are Norwegian on purpose: the wizard is run by the owner of the
// game, not by a developer.

import { checkTestTarget, isPasswordPlaceholder, projectRef } from './test-target.ts'
import type { TargetProblem } from './test-target.ts'
import type { ConnectResult } from './supabase-cli.ts'

export interface SetupIo {
  say(line?: string): void
  /** Asks for a line that may be shown while it is typed. */
  ask(question: string): Promise<string>
  /** Asks for a line that must not be shown while it is typed. */
  askSecret(question: string): Promise<string>
  /** What is on the clipboard, or undefined when it cannot be read from here. */
  readClipboard(): Promise<string | undefined>
  openInBrowser(url: string): Promise<void>
  /** The content of .env.local, or an empty string when it does not exist. */
  readEnv(): string
  writeEnv(content: string): void
  testConnection(dbUrl: string, password: string): Promise<ConnectResult>
  /** Whether anonymous sign-ins are on; undefined when it could not be found out. */
  anonymousSignIns(projectUrl: string, publishableKey: string): Promise<boolean | undefined>
}

export interface SetupOutcome {
  dbUrlSaved: boolean
  connectionVerified: boolean
  anonymousSignIns: boolean | undefined
}

// --- Pure helpers -----------------------------------------------------------

export function parseEnv(content: string): Record<string, string> {
  const values: Record<string, string> = {}
  for (const line of content.split(/\r?\n/)) {
    const match = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line)
    if (match === null) continue
    const key = match[1] ?? ''
    const raw = match[2] ?? ''
    const quoted = /^(["'])(.*)\1$/.exec(raw)
    values[key] = quoted === null ? raw : (quoted[2] ?? '')
  }
  return values
}

/** Sets KEY=value on the first line that assigns KEY, or adds the line at the end. */
export function setEnvValue(content: string, key: string, value: string): string {
  const newline = content.includes('\r\n') ? '\r\n' : '\n'
  const lines = content === '' ? [] : content.split(/\r?\n/)
  const index = lines.findIndex((line) => new RegExp(`^\\s*${key}\\s*=`).test(line))
  if (index >= 0) {
    lines[index] = `${key}=${value}`
    return lines.join(newline)
  }
  while (lines.length > 0 && lines[lines.length - 1] === '') lines.pop()
  lines.push(`${key}=${value}`, '')
  return lines.join(newline)
}

/** Finds a database address in whatever was copied or typed. */
export function findConnectionString(text: string): string | undefined {
  const match = /postgres(?:ql)?:\/\/[^\s"'<>]+/i.exec(text)
  return match?.[0]
}

interface Parts {
  scheme: string
  user: string
  password: string
  rest: string
}

// The password is everything between the first colon after the user name and
// the LAST @, so a password that itself contains @ or : is still found.
function splitConnectionString(value: string): Parts | undefined {
  const match = /^(postgres(?:ql)?:\/\/)([^:@/]+):(.*)@([^@]+)$/i.exec(value)
  if (match === null) return undefined
  return { scheme: match[1] ?? '', user: match[2] ?? '', password: match[3] ?? '', rest: match[4] ?? '' }
}

/** The password part of a copied address, exactly as it stands there. */
export function passwordIn(copied: string): string | undefined {
  return splitConnectionString(copied)?.password
}

/** Puts a password into a copied address, encoded so that any character works. */
export function withPassword(copied: string, password: string): string | undefined {
  const parts = splitConnectionString(copied)
  if (parts === undefined) return undefined
  return `${parts.scheme}${parts.user}:${encodeURIComponent(password)}@${parts.rest}`
}

function looksLikePassword(text: string): boolean {
  const value = text.trim()
  return value.length >= 6 && value.length <= 200 && !/\s/.test(value) && findConnectionString(value) === undefined
}

// --- Texts ------------------------------------------------------------------

const ADDRESS_HINTS: Partial<Record<TargetProblem, string>> = {
  not_pooler: 'Dette er adressen for «Direct connection». Velg «Session pooler» og kopier adressen derfra.',
  wrong_port: 'Dette er «Transaction pooler». Velg «Session pooler» og kopier adressen derfra.',
  wrong_project: 'Adressen hører til et annet Supabase-prosjekt enn testprosjektet. Åpne testprosjektet og kopier derfra.',
  wrong_scheme: 'Adressen skal begynne med postgresql://',
  wrong_database: 'Adressen skal slutte med /postgres. Kopier den på nytt fra «Session pooler».',
  not_a_url: 'Dette ser ikke ut som en databaseadresse. Den skal begynne med postgresql://',
  bad_encoding: 'Adressen inneholder tegn jeg ikke klarer å lese. Kopier den på nytt fra «Session pooler».',
}

const MAX_ADDRESS_TRIES = 6
const MAX_PASSWORD_TRIES = 2
const MAX_SIGN_IN_CHECKS = 6

// --- The conversation -------------------------------------------------------

/** Opens a page, and shows its address in case no browser window appears. */
async function open(io: SetupIo, url: string): Promise<void> {
  await io.openInBrowser(url)
  io.say(`  (Åpnet det seg ikke noe vindu? Gå til ${url} )`)
}

export async function runSetup(io: SetupIo): Promise<SetupOutcome> {
  const outcome: SetupOutcome = { dbUrlSaved: false, connectionVerified: false, anonymousSignIns: undefined }

  const env = parseEnv(io.readEnv())
  const projectUrl = env.VITE_SUPABASE_URL ?? ''
  const publishableKey = env.VITE_SUPABASE_PUBLISHABLE_KEY ?? ''
  const ref = projectRef(projectUrl)

  io.say()
  io.say('Rankingspill – oppsett av testdatabasen')
  io.say('=======================================')
  io.say()

  if (ref === undefined) {
    io.say('Fila .env.local mangler adressen til testprosjektet (VITE_SUPABASE_URL).')
    io.say('Si fra til Claude, så ordnes det. Ingenting ble endret.')
    return outcome
  }

  const dashboard = `https://supabase.com/dashboard/project/${ref}`
  io.say('Tre korte trinn. Passordet vises aldri på skjermen, og det lagres bare')
  io.say('i fila .env.local på denne PC-en.')
  io.say()

  // Already done on an earlier run?
  const existing = (env.TEST_DB_URL ?? '').trim()
  const existingCheck = checkTestTarget(existing, projectUrl)
  let needAddress = true
  // An address that is right in every way, but still has Supabase's placeholder
  // where the password belongs. Then only the password is left to ask for.
  let copied: string | undefined
  if (!existingCheck.ok && existingCheck.code === 'placeholder_password') {
    copied = existing
    io.say('Trinn 1 er allerede gjort: adressen til databasen ligger i .env.local.')
    io.say('Bare passordet mangler.')
    io.say()
  }
  if (existingCheck.ok) {
    io.say('Det ligger allerede en adresse i .env.local. Tester den ...')
    const result = await io.testConnection(existing, existingCheck.password)
    if (result.ok) {
      io.say('OK: tilkoblingen virker. Trinn 1 og 2 er allerede gjort.')
      outcome.dbUrlSaved = true
      outcome.connectionVerified = true
      needAddress = false
    } else if (result.kind === 'wrong_password') {
      io.say('Den lagrede adressen har feil passord. Vi legger inn en ny.')
    } else {
      io.say('Jeg fikk ikke testet den lagrede adressen akkurat nå. Vi legger den inn på nytt.')
    }
    io.say()
  }

  if (needAddress) {
    if (copied === undefined) copied = await askForAddress(io, projectUrl, dashboard)
    if (copied === undefined) {
      io.say()
      io.say('Vi stopper her. Ingenting ble endret. Si fra til Claude hva som skjedde.')
      return outcome
    }
    await askForPassword(io, projectUrl, dashboard, copied, outcome)
    io.say()
  }

  await checkAnonymousSignIns(io, projectUrl, publishableKey, dashboard, outcome)

  io.say()
  io.say('---------------------------------------')
  io.say(`Adressen til databasen: ${outcome.dbUrlSaved ? 'lagret' : 'IKKE lagret'}${outcome.dbUrlSaved && !outcome.connectionVerified ? ' (ikke testet)' : ''}`)
  io.say(`Anonym innlogging:      ${outcome.anonymousSignIns === true ? 'på' : outcome.anonymousSignIns === false ? 'AV' : 'ukjent'}`)
  io.say()
  if (outcome.dbUrlSaved && outcome.anonymousSignIns === true) {
    io.say('Alt er på plass. Gå tilbake til Claude og skriv «ferdig».')
  } else {
    io.say('Ikke alt ble ferdig. Gå tilbake til Claude og si hva som stoppet.')
  }
  io.say('Tips: passordet kan fortsatt ligge på utklippstavla. Kopier noe annet for å fjerne det.')
  io.say()
  return outcome
}

async function askForAddress(io: SetupIo, projectUrl: string, dashboard: string): Promise<string | undefined> {
  io.say('Trinn 1 av 3 – adressen til databasen')
  io.say()
  io.say('  Jeg åpner Supabase i nettleseren din. I vinduet som kommer opp:')
  io.say('    1. Finn «Session pooler».')
  io.say('    2. Trykk på kopier-knappen ved adressen som begynner med postgresql://')
  io.say()
  await io.ask('  Trykk Enter for å åpne siden. ')
  await open(io, `${dashboard}?showConnect=true&method=session`)
  io.say()
  io.say('  Kom tilbake hit når adressen er kopiert. Lim den inn (Ctrl+V eller høyreklikk)')
  io.say('  og trykk Enter. Det du limer inn, vises ikke på skjermen.')

  for (let attempt = 1; attempt <= MAX_ADDRESS_TRIES; attempt++) {
    // Hidden like the password: the address may already have the password in it.
    const typed = await io.askSecret('  Adresse: ')
    let source = typed
    if (typed.trim() === '') {
      // Nothing was pasted. The address may still be on the clipboard.
      const clipboard = await io.readClipboard()
      if (clipboard === undefined) {
        io.say('  Jeg fikk ingenting. Lim inn adressen med Ctrl+V eller høyreklikk, og trykk Enter.')
        continue
      }
      source = clipboard
    }
    const copied = findConnectionString(source)
    if (copied === undefined) {
      io.say('  Det var ikke en databaseadresse. Den skal begynne med postgresql://')
      io.say('  Kopier den på nytt fra «Session pooler» og lim den inn her.')
      continue
    }

    // Check everything except the password, which comes in the next step.
    const probe = withPassword(copied, 'x-placeholder-check')
    const check = probe === undefined ? undefined : checkTestTarget(probe, projectUrl)
    if (check === undefined || !check.ok) {
      const code = check === undefined ? 'not_a_url' : check.code
      io.say(`  ${ADDRESS_HINTS[code] ?? 'Denne adressen kan ikke brukes. Kopier den på nytt fra «Session pooler».'}`)
      continue
    }
    io.say('  OK: adressen er riktig (testprosjektet, Session pooler).')
    io.say()
    return copied
  }
  return undefined
}

async function askForPassword(
  io: SetupIo,
  projectUrl: string,
  dashboard: string,
  copied: string,
  outcome: SetupOutcome,
): Promise<void> {
  io.say('Trinn 2 av 3 – passordet til databasen')
  io.say()

  // Some people paste the password into the address before copying it.
  const embedded = passwordIn(copied) ?? ''
  let candidate: string | undefined
  if (!isPasswordPlaceholder(embedded)) {
    let decoded = embedded
    try {
      decoded = decodeURIComponent(embedded)
    } catch {
      decoded = embedded
    }
    io.say('  Adressen inneholder allerede et passord. Jeg bruker det.')
    candidate = decoded
  }

  for (let attempt = 1; attempt <= MAX_PASSWORD_TRIES; attempt++) {
    const password = candidate ?? (await readPassword(io, dashboard))
    candidate = undefined
    if (password === undefined) return

    const dbUrl = withPassword(copied, password)
    const check = dbUrl === undefined ? undefined : checkTestTarget(dbUrl, projectUrl)
    if (dbUrl === undefined || check === undefined || !check.ok) {
      io.say('  Det ble ikke en gyldig adresse med det passordet. Prøv igjen.')
      continue
    }

    io.say('  Tester tilkoblingen ...')
    const result = await io.testConnection(dbUrl, password)
    if (result.ok) {
      io.writeEnv(setEnvValue(io.readEnv(), 'TEST_DB_URL', dbUrl))
      outcome.dbUrlSaved = true
      outcome.connectionVerified = true
      io.say('  OK: tilkoblingen virker. Adressen er lagret i .env.local.')
      return
    }
    if (result.kind === 'wrong_password') {
      io.say('  Supabase godtok ikke passordet.')
      if (attempt < MAX_PASSWORD_TRIES) io.say('  Prøv én gang til.')
      continue
    }
    if (result.kind === 'unknown_project') {
      io.say('  Supabase kjente ikke igjen prosjektet på denne adressen.')
      io.say('  Kjør veiviseren på nytt og kopier adressen fra «Session pooler» en gang til.')
      return
    }

    // The password could not be checked. Keep it, so that the work is not lost.
    io.writeEnv(setEnvValue(io.readEnv(), 'TEST_DB_URL', dbUrl))
    outcome.dbUrlSaved = true
    io.say('  Jeg fikk ikke testet tilkoblingen herfra. Adressen er lagret likevel,')
    io.say('  så sjekker Claude resten.')
    return
  }

  io.say()
  io.say('  Vi stopper her. For mange feil passord kan gi en midlertidig sperre hos Supabase.')
  io.say('  Lag et nytt passord (se over) og kjør veiviseren på nytt. Ingenting ble lagret.')
}

async function readPassword(io: SetupIo, dashboard: string): Promise<string | undefined> {
  for (let round = 1; round <= 4; round++) {
    io.say('  Lim inn eller skriv databasepassordet og trykk Enter. Det vises ikke på skjermen.')
    io.say('  Husker du det ikke? Skriv n og trykk Enter.')
    const typed = (await io.askSecret('  Passord: ')).trim()

    if (typed.toLowerCase() === 'n') {
      io.say()
      io.say('  Jeg åpner databaseinnstillingene i nettleseren din:')
      await open(io, `${dashboard}/database/settings`)
      io.say('    1. Trykk «Reset database password».')
      io.say('    2. La Supabase lage et passord, og kopier det.')
      io.say('    3. Bekreft at passordet skal byttes.')
      io.say('  Ingenting annet bruker passordet ennå, så det er trygt å lage et nytt.')
      io.say()
      continue
    }
    if (typed !== '') {
      // Text that cannot be the password is turned away here, before it is
      // tried against the database: every wrong try counts with Supabase.
      const address = findConnectionString(typed)
      if (address !== undefined) {
        const inside = passwordIn(address) ?? ''
        if (!isPasswordPlaceholder(inside)) {
          // The whole address was pasted, with the password already in it.
          try {
            return decodeURIComponent(inside)
          } catch {
            return inside
          }
        }
        io.say('  Det var adressen, ikke passordet. Passordet står ikke i Supabase: det er det du')
        io.say('  valgte eller fikk laget da prosjektet ble opprettet. Husker du det ikke, skriv n.')
        io.say()
        continue
      }
      if (/[\r\n]/.test(typed) || typed.length > 200) {
        io.say('  Det ser ikke ut som et passord: det er flere linjer eller veldig langt.')
        io.say('  Kopier bare selve passordet og prøv igjen.')
        io.say()
        continue
      }
      if (/\s/.test(typed)) {
        const sure = await io.ask('  Det du skrev inneholder mellomrom, og det har passord sjelden. Er det hele passordet? (j/n) ')
        if (!['j', 'ja'].includes(sure.trim().toLowerCase())) {
          io.say('  Da prøver vi igjen. Kopier bare selve passordet.')
          io.say()
          continue
        }
      }
      return typed
    }

    // Nothing was typed. A password that was just copied may be on the clipboard.
    const clipboard = ((await io.readClipboard()) ?? '').trim()
    if (looksLikePassword(clipboard)) return clipboard
    io.say('  Jeg fikk ikke noe passord. Lim det inn med Ctrl+V eller høyreklikk, og trykk Enter.')
    io.say()
  }
  io.say('  Vi stopper her. Ingenting ble lagret.')
  return undefined
}

async function checkAnonymousSignIns(
  io: SetupIo,
  projectUrl: string,
  publishableKey: string,
  dashboard: string,
  outcome: SetupOutcome,
): Promise<void> {
  io.say('Trinn 3 av 3 – anonym innlogging')
  io.say()
  io.say('  Spillerne skal slippe å lage konto. Da må anonym innlogging være slått på.')

  outcome.anonymousSignIns = await io.anonymousSignIns(projectUrl, publishableKey)
  if (outcome.anonymousSignIns === true) {
    io.say('  OK: den er allerede slått på.')
    return
  }

  io.say('  Jeg åpner innstillingen i nettleseren din:')
  io.say('    1. Slå på bryteren «Allow anonymous sign-ins».')
  io.say('    2. Trykk «Save».')
  await open(io, `${dashboard}/auth/providers`)

  for (let attempt = 1; attempt <= MAX_SIGN_IN_CHECKS; attempt++) {
    const answer = await io.ask('  Trykk Enter her når det er gjort (skriv h for å hoppe over). ')
    if (answer.trim().toLowerCase() === 'h') {
      io.say('  Hoppet over. Dette må gjøres før spillet kan prøves.')
      return
    }
    outcome.anonymousSignIns = await io.anonymousSignIns(projectUrl, publishableKey)
    if (outcome.anonymousSignIns === true) {
      io.say('  OK: anonym innlogging er på.')
      return
    }
    if (outcome.anonymousSignIns === undefined) {
      io.say('  Jeg fikk ikke sjekket innstillingen herfra. Claude sjekker den etterpå.')
      return
    }
    io.say('  Den er fortsatt av. Husk å trykke «Save» nederst på siden.')
  }
}
