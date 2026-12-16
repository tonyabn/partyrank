import { config } from '../config.ts'

export type Probe = 'ok' | 'paused' | 'offline'

/** Tells a sleeping backend apart from a phone without network. */
export async function probeBackend(): Promise<Probe> {
  try {
    const response = await fetch(`${config.url}/auth/v1/settings`, {
      headers: { apikey: config.publishableKey },
      signal: AbortSignal.timeout(6000),
    })
    if (response.ok) return 'ok'
  } catch {
    // fall through to the site check
  }
  try {
    await fetch(location.href.split('#')[0] ?? '/', { method: 'HEAD', cache: 'no-store' })
    return 'paused'
  } catch {
    return 'offline'
  }
}
