import { useEffect, useState } from 'react'
import UpgradeScreen from '../components/UpgradeScreen'
import { licenseScreen } from './gate'

// Shows the lock screen until a licence key is entered, then the app.
export default function LicenseGate({ children }) {
  const [status, setStatus] = useState(null)

  useEffect(() => {
    // If the check itself fails, stay locked and say so, rather than opening unlicensed.
    window.electronAPI.license.status()
      .then(setStatus)
      .catch(() => setStatus({ locked: true, configured: true, message: 'Couldn’t check the licence on this computer. Restart videobeaux.' }))
  }, [])

  const screen = licenseScreen(status)
  if (screen === 'loading') return <div style={{ height: '100vh', background: 'var(--paper)' }} />
  if (screen === 'upgrade') return <UpgradeScreen status={status} onChange={setStatus} />
  return children
}
