// Small building blocks shared by the screens. Player text is always rendered
// as React text children, never as HTML.

import { useEffect, useId, useRef, useState } from 'react'
import type { InputHTMLAttributes, ReactNode } from 'react'
import { encode } from 'uqr'
import { t } from '../core/texts.ts'

interface FieldProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange'> {
  label: string
  hint?: string
  error?: string | null
  value: string
  onValue: (value: string) => void
}

export function Field({ label, hint, error, value, onValue, ...input }: FieldProps) {
  const id = useId()
  const describedBy = [hint ? `${id}-hint` : '', error ? `${id}-error` : ''].filter(Boolean).join(' ')
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        value={value}
        onChange={(e) => onValue(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy || undefined}
        {...input}
      />
      {hint && (
        <p className="hint" id={`${id}-hint`}>
          {hint}
        </p>
      )}
      {error && (
        <p className="error" id={`${id}-error`} role="alert">
          {error}
        </p>
      )}
    </div>
  )
}

export function Notice({ children, tone = 'info' }: { children: ReactNode; tone?: 'info' | 'error' }) {
  return (
    <p className={`notice notice-${tone}`} role={tone === 'error' ? 'alert' : 'status'}>
      {children}
    </p>
  )
}

interface ConfirmProps {
  open: boolean
  title: string
  children?: ReactNode
  yes: string
  no?: string
  onYes: () => void
  onNo: () => void
}

export function ConfirmDialog({ open, title, children, yes, no = t['common.cancel'], onYes, onNo }: ConfirmProps) {
  const ref = useRef<HTMLDialogElement>(null)
  const headingId = useId()
  useEffect(() => {
    const dialog = ref.current
    if (dialog === null) return
    if (open && !dialog.open) dialog.showModal()
    if (!open && dialog.open) dialog.close()
  }, [open])
  return (
    <dialog ref={ref} className="dialog" onCancel={onNo} aria-labelledby={headingId}>
      <h2 id={headingId}>{title}</h2>
      {children}
      <div className="row">
        <button type="button" className="button secondary" onClick={onNo}>
          {no}
        </button>
        <button type="button" className="button" onClick={onYes}>
          {yes}
        </button>
      </div>
    </dialog>
  )
}

/** A QR code drawn as one SVG path. */
export function QrCode({ text, label }: { text: string; label: string }) {
  const { data, size } = encode(text, { ecc: 'M', border: 2 })
  let path = ''
  data.forEach((row, y) =>
    row.forEach((dark, x) => {
      if (dark) path += `M${x} ${y}h1v1h-1z`
    }),
  )
  return (
    <svg className="qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label={label} shapeRendering="crispEdges">
      <rect width={size} height={size} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  )
}

const IN_APP = /FBAN|FBAV|FB_IAB|Instagram|Snapchat|MicroMessenger|Line\/|TikTok|musical_ly/i

export function InAppBanner() {
  const [copied, setCopied] = useState(false)
  if (!IN_APP.test(navigator.userAgent)) return null
  return (
    <div className="banner" role="note">
      <p>{t['inApp.body']}</p>
      <button
        type="button"
        className="button secondary"
        onClick={() => {
          void navigator.clipboard?.writeText(location.href).then(() => setCopied(true))
        }}
      >
        {copied ? t['invite.copied'] : t['inApp.copy']}
      </button>
    </div>
  )
}
