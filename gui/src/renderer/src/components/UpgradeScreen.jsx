import { useState } from 'react'

// Shown instead of the app when the licence is missing, expired or revoked. Entering a key is the only thing it does
// online, and only when the user clicks Activate.
export default function UpgradeScreen({ status, onChange }) {
  const [key, setKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const title = status.trialEnded ? 'Your free trial has ended' : 'Unlock videobeaux'
  const canEnterKey = status.configured !== false

  async function activate(e) {
    e.preventDefault()
    if (busy || !key.trim()) return
    setBusy(true)
    setError('')
    const result = await window.electronAPI.license.activate(key)
    setBusy(false)
    if (result.ok) onChange(result.status)
    else setError(result.error?.message || 'That key didn’t work. Try again.')
  }

  const buttonStyle = {
    background: 'var(--paper)', color: 'var(--ink)', padding: '8px 12px', borderRadius: 'var(--radius-sm)',
    fontFamily: 'var(--font-mono)', fontWeight: 700, fontSize: 12, border: '2px solid var(--ink)', cursor: 'pointer',
  }

  return (
    <div style={{
      height: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center',
      background: 'var(--paper)', padding: 16, boxSizing: 'border-box',
    }}>
      <form onSubmit={activate} style={{
        maxWidth: 460, width: '100%', boxSizing: 'border-box', padding: 28,
        border: '2px solid var(--ink)', borderRadius: 'var(--radius-sm)', display: 'flex', flexDirection: 'column', gap: 14,
      }}>
        <div style={{ fontFamily: 'var(--font-display)', fontSize: 24, color: 'var(--ink)' }}>{title}</div>
        <p style={{ margin: 0, color: 'var(--ink)', lineHeight: 1.5 }}>{status.message}</p>

        {canEnterKey && (
          <>
            <input
              value={key}
              onChange={e => setKey(e.target.value)}
              placeholder="Paste your license key"
              aria-label="License key"
              spellCheck={false}
              style={{ padding: '8px 10px', fontFamily: 'var(--font-mono)', fontSize: 13, border: '2px solid var(--ink)', borderRadius: 'var(--radius-sm)' }}
            />
            <button type="submit" disabled={busy || !key.trim()} style={{ ...buttonStyle, background: 'var(--purple)', color: 'var(--paper)' }}>
              {busy ? 'Checking…' : 'Activate'}
            </button>
            {error && <p role="alert" style={{ margin: 0, color: 'var(--ink)' }}>{error}</p>}
            <p style={{ margin: 0, fontSize: 12, color: 'var(--ink)', opacity: 0.75 }}>
              Activating connects to Polar once to check the key. After that, videobeaux works offline.
            </p>
          </>
        )}

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {status.buyUrl && <button type="button" style={buttonStyle} onClick={() => window.electronAPI.openExternal('buy')}>Buy a license</button>}
          {status.trialUrl && <button type="button" style={buttonStyle} onClick={() => window.electronAPI.openExternal('trial')}>Get a free trial key</button>}
        </div>

        {status.supportContact && (
          <p style={{ margin: 0, fontSize: 12, color: 'var(--ink)', opacity: 0.75 }}>Need help? Contact {status.supportContact}.</p>
        )}
      </form>
    </div>
  )
}
