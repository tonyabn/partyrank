import { createClient } from '@supabase/supabase-js'
import { config } from '../config.ts'

// The single client. detectSessionInUrl stays off: the app uses hash routes and
// no OAuth, and left on, a crafted link could sign a visitor into someone
// else's session.
export const supabase = createClient(config.url, config.publishableKey, {
  db: { schema: 'api' },
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false },
})
