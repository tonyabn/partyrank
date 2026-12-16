// The content security policy for the built site. GitHub Pages cannot send
// headers, so vite.config.ts injects this as a <meta> tag at build time.

export function contentSecurityPolicy(supabaseUrl: string): string {
  const url = new URL(supabaseUrl)
  if (url.protocol !== 'https:') throw new Error('VITE_SUPABASE_URL must use https')
  const host = url.host
  return [
    "default-src 'self'",
    `connect-src 'self' https://${host} wss://${host}`,
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self'",
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join('; ')
}
