// Public settings, baked in at build time. Both values are public by design:
// any visitor's browser receives them.

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined

if (!url || !publishableKey) {
  throw new Error('Missing VITE_SUPABASE_URL or VITE_SUPABASE_PUBLISHABLE_KEY (see .env.example).')
}
if (publishableKey.startsWith('sb_secret_')) {
  throw new Error('A secret key must never be built into the site.')
}

export const config = { url: url.replace(/\/+$/, ''), publishableKey }
