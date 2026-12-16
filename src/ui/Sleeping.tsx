import { errorText, t } from '../core/texts.ts'

export function Sleeping({ onRetry }: { onRetry: () => void }) {
  return (
    <main className="shell">
      <h1>{t['paused.heading']}</h1>
      <p>{errorText('paused')}</p>
      <button type="button" className="button" onClick={onRetry}>
        {t['common.retry']}
      </button>
    </main>
  )
}
