// Licence for videobeaux: Polar keys, paid or a free trial key. Offline by design. The app makes no call home. The only
// network use is activateLicense(), which the user starts by entering a key. The lock and the trial countdown read the
// licence file in userData, so they work offline.
import { app, net } from 'electron'
import { join } from 'path'
import { readFileSync, writeFileSync } from 'fs'
import { createLicensing, production, sandbox, isConfigured } from 'electron-polar-license-package/core'
import licenseConfig from '../../license-config.json'
import { clockWentBack, nextLastSeen } from './license-clock.js'

const isPlaceholder = (v) => !v || String(v).trim().toUpperCase().startsWith('PASTE')
const linkOf = (v) => (isPlaceholder(v) ? null : v)

// A packaged app always talks to the real Polar. A dev run uses the sandbox unless POLAR_ENV=production.
function environment() {
  const c = licenseConfig
  const useProduction = app.isPackaged || process.env.POLAR_ENV === 'production'
  return useProduction
    ? production(c.production.organizationId, c.production.benefitId, { trialBenefitId: c.production.trialBenefitId })
    : sandbox(c.sandbox.organizationId, c.sandbox.benefitId, { trialBenefitId: c.sandbox.trialBenefitId })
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

// ── clock guard (trial only) ──
const clockPath = () => join(app.getPath('userData'), 'license-clock.json')
function readLastSeen() {
  try { return JSON.parse(readFileSync(clockPath(), 'utf8')).lastSeen ?? null } catch { return null }
}
function writeLastSeen(ms) {
  try { writeFileSync(clockPath(), JSON.stringify({ lastSeen: ms })) } catch { /* best effort: never lock someone out over a file we can't write */ }
}

const CLOCK_MESSAGE = 'This computer’s clock is set earlier than it was last time, so the trial can’t continue. Set the date and time back to the right value, then reopen videobeaux.'

function lockMessage(s) {
  if (s.trialEnded) return 'Your free trial has ended. Enter a license key to keep using videobeaux, or buy one.'
  if (s.deactivated) return 'This license key is no longer active on this computer. Enter a key to continue.'
  return 'Enter a license key to use videobeaux, or get a free trial key.'
}

function view(v) {
  return {
    locked: false, configured: true, licensed: false, kind: null, trial: false, trialDaysLeft: null,
    trialEnded: false, clockBack: false, displayKey: null, expiresAt: null, message: '',
    buyUrl: linkOf(licenseConfig.buyUrl), trialUrl: linkOf(licenseConfig.trialUrl),
    supportContact: linkOf(licenseConfig.supportContact),
    ...v,
  }
}

/** What the window should show. Local only: no network. */
export function licenseStatus() {
  // A build made with VB_NO_LICENSE=1 (npm run dist:free) has no licence check at all.
  if (!__VB_LICENSE__) return view({ licensed: true })
  // Dev only, for looking at the screens without Polar: VB_LICENSE=locked shows the lock, VB_LICENSE=trial the trial banner.
  // Packaged builds ignore it.
  const forced = !app.isPackaged && process.env.VB_LICENSE
  if (forced === 'locked') return view({ locked: true, message: lockMessage({}) })
  if (forced === 'trial') return view({ licensed: true, kind: 'trial', trial: true, trialDaysLeft: 12, message: '' })
  if (!isConfigured(environment())) {
    // A packaged build with no Polar IDs must not open unlocked. A dev run still opens, so development isn't blocked.
    return view({
      configured: false, locked: app.isPackaged,
      message: app.isPackaged ? 'This build isn’t set up for licences yet.' : '',
    })
  }
  const s = getLicensing().status()
  const trial = s.licensed && s.kind === 'trial'
  let clockBack = false
  if (trial) {
    const now = Date.now()
    const last = readLastSeen()
    clockBack = clockWentBack(last, now)
    if (!clockBack) writeLastSeen(nextLastSeen(last, now))
  }
  const locked = !s.licensed || clockBack
  return view({
    locked,
    licensed: s.licensed && !clockBack,
    kind: s.kind,
    trial: trial && !clockBack,
    trialDaysLeft: trial && !clockBack ? s.trialDaysLeft : null,
    trialEnded: s.trialEnded,
    clockBack,
    displayKey: s.displayKey,
    expiresAt: s.expiresAt,
    message: clockBack ? CLOCK_MESSAGE : locked ? lockMessage(s) : '',
  })
}

/** Enter a key (paid or trial). The one network call. */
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
  if (linkOf(licenseConfig.trialUrl)) links.trial = licenseConfig.trialUrl
  return links
}
