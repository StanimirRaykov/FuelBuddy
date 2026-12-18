import { useEffect, useState } from 'react'
import { formatShortDate } from '../../lib/format'
import { supabase } from '../../lib/supabase'

// Personal keys for the "Log fill" Siri Shortcut. The key is shown once;
// only its SHA-256 hash is stored, and the log-fill Edge Function checks it.

export const LOG_FILL_URL = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/log-fill`

const newKey = () => {
  const bytes = crypto.getRandomValues(new Uint8Array(24))
  const text = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  return `fb_${text}`
}

const sha256 = async (text) => {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

function CopyField({ label, value }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    } catch {
      setCopied(false)
    }
  }
  return (
    <div className="siri-copy">
      <span className="siri-copy-label">{label}</span>
      <div className="siri-copy-row">
        <code className="siri-copy-value">{value}</code>
        <button type="button" className="secondary-button button-sm" onClick={copy}>
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
    </div>
  )
}

export function SiriPanel({ userId }) {
  const [keys, setKeys] = useState([])
  const [available, setAvailable] = useState(true)
  const [freshKey, setFreshKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!supabase || !userId) return
    let cancelled = false
    supabase
      .from('api_keys')
      .select('id, label, created_at, last_used_at')
      .order('created_at', { ascending: false })
      .then(({ data, error: loadError }) => {
        if (cancelled) return
        if (loadError) setAvailable(false)
        else setKeys(data ?? [])
      })
    return () => { cancelled = true }
  }, [userId])

  const createKey = async () => {
    setBusy(true)
    setError('')
    const key = newKey()
    const { data, error: insertError } = await supabase
      .from('api_keys')
      .insert({ user_id: userId, label: 'Siri', key_hash: await sha256(key) })
      .select('id, label, created_at, last_used_at')
      .single()
    setBusy(false)
    if (insertError) {
      setError('The key could not be created. Try again.')
      return
    }
    setKeys((current) => [data, ...current])
    setFreshKey(key)
  }

  const revokeKey = async (id) => {
    const { error: deleteError } = await supabase.from('api_keys').delete().eq('id', id)
    if (deleteError) {
      setError('The key could not be removed. Try again.')
      return
    }
    setKeys((current) => current.filter((key) => key.id !== id))
  }

  if (!available) return null

  return (
    <details className="siri-panel">
      <summary>Log fills with Siri</summary>
      <div className="siri-body">
        <p className="siri-text">
          Say “Log fill” to Siri, on your phone or through CarPlay, and answer litres,
          price and odometer. The fill goes to the car you filled most recently.
        </p>

        {freshKey ? (
          <div className="siri-fresh">
            <CopyField label="Address" value={LOG_FILL_URL} />
            <CopyField label="Your key (shown once)" value={freshKey} />
            <p className="siri-text">
              Paste both into the shortcut now. Anyone with this key can add fills to your cars.
            </p>
          </div>
        ) : (
          <button type="button" className="secondary-button button-sm" onClick={createKey} disabled={busy}>
            {busy ? 'Creating key…' : 'Create Siri key'}
          </button>
        )}

        {error && <p className="receipt-scan-error" role="alert">{error}</p>}

        {keys.length > 0 && (
          <ul className="siri-keys">
            {keys.map((key) => (
              <li key={key.id}>
                <span>
                  Key from {formatShortDate(key.created_at)}
                  <span className="siri-key-meta">
                    {key.last_used_at ? `, last used ${formatShortDate(key.last_used_at)}` : ', not used yet'}
                  </span>
                </span>
                <button type="button" className="siri-remove" onClick={() => revokeKey(key.id)}>
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </details>
  )
}
