// Licence for videobeaux: a Polar key, free for beta testers and paid later. Offline by design. The app makes no call home.
// The only network use is activateLicense(), which the user starts by entering a key. The lock reads the licence file in
// userData, so it works offline.
import { app, net } from 'electron'
import { createLicensing, production, sandbox, isConfigured } from 'electron-polar-license-package/core'
import licenseConfig from '../../license-config.json'

const isPlaceholder = (v) => !v || String(v).trim().toUpperCase().startsWith('PASTE')
const linkOf = (v) => (isPlaceholder(v) ? null : v)

// A packaged app always talks to the real Polar. A dev run uses the sandbox unless POLAR_ENV=production.
function environment() {
  const c = licenseConfig
  const useProduction = app.isPackaged || process.env.POLAR_ENV === 'production'
  return useProduction
    ? production(c.production.organizationId, c.production.benefitId)
    : sandbox(c.sandbox.organizationId, c.sandbox.benefitId)
}

let licensing = null
function getLicensing() {
  if (!licensing) {
    licensing = createLicensing({
      environment: environment(),
      dir: app.getPath('userData'),
      reclaimUrl: linkOf(licenseConfig.reclaimUrl),
      supportContact: linkOf(licenseConfig.supportContact),
      debug: !app.isPackaged,
      appName: app.getName(),
      appVersion: app.getVersion(),
      fetch: (url, init) => net.fetch(url, init),   // Chromium's network stack, which follows the computer's proxy settings
    })
  }
  return licensing
}

function lockMessage(s) {
  if (s.deactivated) return 'This license key is no longer active on this computer. Enter a key to continue.'
  return 'Enter your license key to use videobeaux, or get one.'
}

function view(v) {
  return {
    locked: false, configured: true, licensed: false, kind: null,
    displayKey: null, expiresAt: null, message: '',
    buyUrl: linkOf(licenseConfig.buyUrl),
    supportContact: linkOf(licenseConfig.supportContact),
    ...v,
  }
}

/** What the window should show. Local only: no network. */
export function licenseStatus() {
  // A build made with VB_NO_LICENSE=1 (npm run dist:free) has no licence check at all.
  if (!__VB_LICENSE__) return view({ licensed: true })
  // Dev only, for looking at the lock screen without Polar: VB_LICENSE=locked. Packaged builds ignore it.
  if (!app.isPackaged && process.env.VB_LICENSE === 'locked') return view({ locked: true, message: lockMessage({}) })
  if (!isConfigured(environment())) {
    // A packaged build with no Polar IDs must not open unlocked. A dev run still opens, so development isn't blocked.
    return view({
      configured: false, locked: app.isPackaged,
      message: app.isPackaged ? 'This build isn’t set up for licences yet.' : '',
    })
  }
  const s = getLicensing().status()
  const locked = !s.licensed
  return view({
    locked,
    licensed: s.licensed,
    kind: s.kind,
    displayKey: s.displayKey,
    expiresAt: s.expiresAt,
    message: locked ? lockMessage(s) : '',
  })
}

/** Enter a key. The one network call. */
export async function activateLicense(key) {
  try {
    await getLicensing().activate(key)
    return { ok: true, status: licenseStatus() }
  } catch (err) {
    return { ok: false, error: err.toJSON ? err.toJSON() : { message: String(err && err.message || err) } }
  }
}

export async function releaseLicense() {
  try {
    await getLicensing().release()
    return { ok: true, status: licenseStatus() }
  } catch (err) {
    return { ok: false, error: err.toJSON ? err.toJSON() : { message: String(err && err.message || err) } }
  }
}

/** Store links for the shell:openExternal allowlist. Placeholders are left out. */
export function licenseLinks() {
  const links = {}
  if (linkOf(licenseConfig.buyUrl)) links.buy = licenseConfig.buyUrl
  return links
}
