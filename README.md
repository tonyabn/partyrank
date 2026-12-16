# Rankingspill

Et selskapsspill for venner, der alle spiller på hver sin mobil. Alle vurderer det samme utvalget, for eksempel juleøl i en blindsmaking. Til slutt lager appen en sammenlagt liste, og den som har rangert nærmest den sammenlagte lista, vinner.

Spillet er under bygging og kan ikke spilles ennå.

## Slik er det bygget

- Nettsiden er en statisk side (React, TypeScript, Vite) som ligger på GitHub Pages.
- All spillogikk og alle data ligger i en Supabase-database. Nettsiden får bare vite det databasen velger å svare.
- Ingen hemmeligheter ligger i denne koden. Hvem som pakket inn hva, og hva hver enkelt har svart, finnes bare i databasen fram til avsløringen.

## Kjøre lokalt

```
npm install
npm test
npm run dev
```

`npm test` trenger ikke nett. Testene kjører databasen i minnet.
