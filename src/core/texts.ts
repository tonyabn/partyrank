// Every text the players see. Norwegian bokmål. Placeholders are filled in as
// plain text by fill(); nothing here is ever treated as HTML.

import type { ErrorCode } from './reply.ts'

export const t = {
  'app.title': 'Rankingspill',
  'common.back': 'Tilbake',
  'common.cancel': 'Avbryt',
  'common.retry': 'Prøv igjen',
  'common.home': 'Til forsiden',
  'common.loading': 'Henter spillet …',
  'home.lead': 'Alle gir terningkast i hemmelighet. Til slutt ser dere gjengens liste – og hvem som traff den best.',
  'home.join': 'Bli med i et spill',
  'home.create': 'Lag et nytt spill',
  'home.yourGames': 'Spillene dine',
  'home.continue': 'Fortsett',
  'home.howTitle': 'Slik funker det',
  'home.how1': 'Verten lager et spill og viser fram en QR-kode.',
  'home.how2': 'Alle blir med på sin egen mobil og gir terningkast uten å se hva de andre gir.',
  'home.how3': 'Til slutt avsløres fasiten, og dere ser hvem som var mest enig med gjengen.',
  'home.privacy':
    'Du trenger ingen konto. I spillet lagrer vi kallenavnet ditt og terningkastene dine. Når fasiten avsløres, ser alle i spillet hva alle har gitt.',
  'create.heading': 'Nytt spill',
  'create.titleLabel': 'Navn på spillet',
  'create.titleDefault': 'Juleølsmaking',
  'create.titleHint': 'Alle i spillet ser dette navnet.',
  'create.nickLabel': 'Kallenavnet ditt',
  'create.nickHint': 'Slik ser de andre deg. Høyst 20 tegn.',
  'create.submit': 'Lag spillet',
  'create.busy': 'Lager spillet …',
  'join.heading': 'Bli med',
  'join.codeLabel': 'Kode',
  'join.codePlaceholder': '1234 5678',
  'join.codeHint': 'Åtte sifre. Verten finner koden under «Inviter flere».',
  'join.nickLabel': 'Kallenavnet ditt',
  'join.nickHint': 'Slik ser de andre deg. Høyst 20 tegn.',
  'join.submit': 'Bli med',
  'join.busy': 'Blir med …',
  'join.already': 'Du er allerede med i «{title}».',
  'lobby.hostLead': 'Du er vert. Når alle er med, trykker du «Start spillet».',
  'lobby.playerLead': 'Du er med, {name}! Nå venter vi på at verten starter.',
  'lobby.players': 'Med i spillet ({count})',
  'lobby.markHost': 'vert',
  'lobby.markYou': 'deg',
  'lobby.invite': 'Inviter flere',
  'lobby.start': 'Start spillet',
  'lobby.remove': 'Fjern',
  'lobby.removeTitle': 'Fjerne {name}?',
  'lobby.removeBody': '{name} forsvinner fra lista, men kan bli med igjen med koden så lenge spillet ikke har startet.',
  'lobby.removeYes': 'Fjern',
  'lobby.startTitle': 'Starte spillet nå?',
  'lobby.startBody': 'Når spillet har startet, kan ingen nye bli med.',
  'lobby.warnUnder3': 'Færre enn tre er med i kåringen. Da viser vi gjengens liste, men kårer ingen vinner.',
  'lobby.warn3': 'Med tre spillere avgjør tilfeldigheter mye. Fire eller flere gir en mer rettferdig kåring.',
  'lobby.startYes': 'Start',
  'lobby.startNo': 'Vent litt',
  'lobby.slow': 'Oppdaterer litt saktere enn vanlig.',
  'invite.heading': 'Inviter flere',
  'invite.scan': 'Skann QR-koden med kameraet på mobilen.',
  'invite.code': 'Kode: {code}',
  'invite.copy': 'Kopier lenken',
  'invite.copied': 'Lenken er kopiert.',
  'invite.copyFailed': 'Kunne ikke kopiere. Hold fingeren på lenken for å kopiere den selv.',
  'invite.share': 'Del lenken',
  'invite.shareText': 'Bli med i Rankingspill',
  'invite.note': 'Koden og lenken virker til verten starter spillet.',
  'invite.back': 'Tilbake til spillet',
  'started.heading': 'Spillet er i gang!',
  'started.body': 'Denne delen av appen er ikke ferdig ennå.',
  'gone.heading': 'Du er ikke med i dette spillet',
  'gone.body':
    'Denne mobilen er ikke med i spillet. Har verten fjernet deg, kan du bli med igjen med koden så lenge spillet ikke har startet.',
  'gone.join': 'Bli med igjen',
  'inApp.body': 'Du har åpnet spillet inne i en annen app. Åpne det heller i Safari eller Chrome, så mister du ikke plassen din.',
  'inApp.copy': 'Kopier lenken',
  'paused.heading': 'Spillet sover',
} as const

export type TextKey = keyof typeof t

export function fill(text: string, values: Record<string, string | number> = {}): string {
  return text.replace(/\{(\w+)\}/g, (whole, key: string) => (key in values ? String(values[key]) : whole))
}

export type ErrorContext = 'join' | 'create' | 'nickname' | 'title' | 'code' | 'other'

const base: Record<ErrorCode, string> = {
  not_found: 'Fant ikke noe spill med den koden. Sjekk sifrene og prøv igjen.',
  forbidden: 'Bare verten kan gjøre dette.',
  wrong_phase: 'Det går ikke nå. Spillet har kommet videre.',
  invalid_input: 'Noe av det du skrev, ble ikke godtatt. Sjekk og prøv igjen.',
  name_taken:
    'Noen i spillet heter allerede «{name}». Velg et annet kallenavn, for eksempel «{name} B». Er den andre «{name}» deg på en annen mobil, kan verten fjerne den, så kan du bruke navnet.',
  game_full: 'Spillet er fullt. Det er plass til 30.',
  rate_limited: 'For mange forsøk på kort tid. Vent ti minutter og prøv igjen.',
  internal: 'Noe gikk galt hos oss. Prøv igjen om litt.',
  offline: 'Ingen kontakt med nettet. Sjekk dekningen og prøv igjen.',
  paused:
    'Serveren bak spillet tar en pause. Den som eier Rankingspill, må vekke den. Prøv igjen om noen minutter etter det.',
  signin_limited: 'Mange har blitt med fra dette nettet den siste timen. Vent litt og prøv igjen.',
}

const byContext: Partial<Record<ErrorContext, Partial<Record<ErrorCode, string>>>> = {
  join: { wrong_phase: 'Spillet har allerede startet, så det er for sent å bli med.' },
  create: { rate_limited: 'Det er laget for mange spill det siste døgnet. Prøv igjen i morgen.' },
  nickname: {
    invalid_input:
      'Kallenavnet må ha 1–20 tegn og minst én bokstav eller ett tall. Bruk bokstaver, tall, mellomrom, vanlige skilletegn og emoji.',
  },
  title: {
    invalid_input:
      'Navnet på spillet må ha 1–60 tegn og minst én bokstav eller ett tall. Bruk bokstaver, tall, mellomrom, vanlige skilletegn og emoji.',
  },
  code: { invalid_input: 'Koden har åtte sifre, for eksempel 4821 7734.' },
}

export function errorText(code: ErrorCode, context: ErrorContext = 'other', values: Record<string, string> = {}): string {
  return fill(byContext[context]?.[code] ?? base[code], values)
}
