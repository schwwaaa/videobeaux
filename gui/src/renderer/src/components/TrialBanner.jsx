// Header badge during a free trial: how many days are left, and an Upgrade link to the store.
export default function TrialBanner({ daysLeft, canBuy }) {
  const label = daysLeft === 1 ? 'Trial: 1 day left' : `Trial: ${daysLeft} days left`
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: 8,
      fontFamily: 'var(--font-mono)', fontWeight: 700, fontSize: 11, letterSpacing: '0.04em',
      color: 'var(--paper)', background: 'var(--purple)',
      border: '2px solid var(--ink)', borderRadius: 'var(--radius-sm)', padding: '3px 8px', whiteSpace: 'nowrap',
    }}>
      {label}
      {canBuy && (
        <button
          onClick={() => window.electronAPI.openExternal('buy')}
          style={{
            background: 'var(--paper)', color: 'var(--ink)', border: '2px solid var(--ink)', borderRadius: 'var(--radius-sm)',
            fontFamily: 'var(--font-mono)', fontWeight: 700, fontSize: 11, padding: '1px 6px', cursor: 'pointer',
          }}
        >
          Upgrade
        </button>
      )}
    </span>
  )
}
