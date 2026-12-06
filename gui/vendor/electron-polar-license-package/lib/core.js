// The licensing logic, with no Electron in it — so it can be tested in plain
// Node against a fake Polar, and reused anywhere Node runs.
//
// It is the voxel app's license.rs/license.js behavior exactly:
//   • activate once per computer; license.json bound to this computer's
//     fingerprint (SHA-256 of "polar-license-v1:" + the OS machine ID — the
//     same string the Rust machine-uid + sha2 code produces)
//   • licensed launches read the file only — no network, offline is fine
//   • a background launch check; only a genuine Polar 404 ResourceNotFound
//     marks the license revoked, and that takes effect at the NEXT launch
//   • "Release this machine" deactivates in Polar first, then deletes the file
//   • "limit reached" on this computer → ask the reclaim Worker to release
//     this computer's own old activation, then retry once
//   • paid and trial keys: a key from the optional trial benefit is reported
//     as kind "trial" with Polar's expiry date; the trial ends at the first
//     launch on or after that date (even offline), never mid-session; while
//     on a trial, entering a paid key upgrades in place
//
// Errors are LicenseError { kind, message }: `kind` for your code,
// `message` ready to show to a customer.

"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { machineFingerprint, machineLabel } = require("./fingerprint");

const FILE_VERSION = 1;
const NETWORK_TIMEOUT_MS = 15_000;

/** Machine-readable error kinds (same set as tauri-plugin-polar-license). */
const ErrorKind = Object.freeze({
  notConfigured: "notConfigured",
  emptyKey: "emptyKey",
  notRecognized: "notRecognized",
  wrongProduct: "wrongProduct",
  inUseElsewhere: "inUseElsewhere",
  deactivated: "deactivated",
  expired: "expired",
  network: "network",
  storage: "storage",
  nothingToRelease: "nothingToRelease",
  unexpected: "unexpected",
});

class LicenseError extends Error {
  constructor(kind, message) {
    super(message);
    this.name = "LicenseError";
    this.kind = kind;
  }
  toJSON() { return { kind: this.kind, message: this.message }; }
}

/** Launch-check states (same set as tauri-plugin-polar-license). */
const LaunchState = Object.freeze({
  pending: "pending",
  notLicensed: "notLicensed",
  confirmed: "confirmed",
  deactivated: "deactivated",
  offline: "offline",
});

/** Polar environment helpers. */
function production(organizationId, benefitId, extra = {}) {
  return { name: "production", apiBase: "https://api.polar.sh", organizationId, benefitId, ...extra };
}
function sandbox(organizationId, benefitId, extra = {}) {
  return { name: "sandbox", apiBase: "https://sandbox-api.polar.sh", organizationId, benefitId, ...extra };
}
const placeholder = (v) => !v || String(v).trim() === "" || String(v).trim().toUpperCase().startsWith("PASTE");
function isConfigured(e) {
  return !placeholder(e.organizationId) && !placeholder(e.benefitId);
}
/** The trial benefit ID, or null when there is none (or it's a placeholder). */
function trialBenefitOf(e) {
  return placeholder(e.trialBenefitId) ? null : String(e.trialBenefitId).trim();
}

/** Whole days left until `expiresMs`, rounded up; never below zero. */
function daysLeft(expiresMs, nowMs) {
  if (expiresMs <= nowMs) return 0;
  return Math.ceil((expiresMs - nowMs) / 86_400_000);
}

/**
 * @param {object} o
 * @param {{name:string, apiBase:string, organizationId:string, benefitId:string, trialBenefitId?:string}} o.environment
 * @param {string}   o.dir             folder that holds license.json
 * @param {string}  [o.supportContact] shown as "Need help? Contact …"
 * @param {string}  [o.reclaimUrl]     key-delivery Worker address ("" = off)
 * @param {boolean} [o.debug]          dev run: honors POLAR_API_BASE_OVERRIDE, LICENSE_TEST_* and adds "(Test build…)" hints
 * @param {string}  [o.fileName]       default "license.json"
 * @param {string}  [o.appName]        for the User-Agent
 * @param {string}  [o.appVersion]     sent to Polar in activation meta
 * @param {Function}[o.fetch]          default globalThis.fetch (Electron: net.fetch)
 * @param {Function}[o.log]            default console.error
 * @param {Function}[o.clock]          tests only: () => ms since 1970, used as the launch time and "now"
 */
function createLicensing(o) {
  const e = o.environment;
  const dir = o.dir;
  const debug = Boolean(o.debug);
  const fileName = o.fileName || "license.json";
  const appName = o.appName || "app";
  const appVersion = o.appVersion || "0.0.0";
  const doFetch = o.fetch || globalThis.fetch;
  const log = o.log || ((m) => console.error(m));
  const filePath = path.join(dir, fileName);
  const now = o.clock || Date.now;
  // The app's launch: a trial ends at the first launch on or after its
  // expiry date, never in the middle of a session.
  const launchedAt = now();
  const trialBenefit = trialBenefitOf(e);

  const fail = (kind, message) => { throw new LicenseError(kind, message); };
  const supportLine = () => (o.supportContact ? ` Need help? Contact ${o.supportContact}.` : "");
  const fingerprint = () => machineFingerprint(debug ? process.env.LICENSE_TEST_MACHINE : undefined);

  function apiBase() {
    if (debug && process.env.POLAR_API_BASE_OVERRIDE) return process.env.POLAR_API_BASE_OVERRIDE.replace(/\/+$/, "");
    return e.apiBase;
  }
  function reclaimBase() {
    if (debug && process.env.LICENSE_TEST_RECLAIM_URL) return process.env.LICENSE_TEST_RECLAIM_URL;
    const url = (o.reclaimUrl || "").trim();
    return url && !url.startsWith("PASTE") ? url.replace(/\/+$/, "") : null;
  }
  const postJson = (url, body) => doFetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "User-Agent": `${appName}/${appVersion}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(NETWORK_TIMEOUT_MS),
  });

  // ── paid or trial ──
  /** "paid" | "trial" | null (not this app's benefit). Never from the key's text. */
  function kindOf(benefitId) {
    if (benefitId === e.benefitId) return "paid";
    if (trialBenefit && benefitId === trialBenefit) return "trial";
    return null;
  }
  function expiryOf(rec) {
    if (!rec.expires_at) return null;
    const ms = Date.parse(rec.expires_at);
    if (Number.isNaN(ms)) {
      // Never lock anyone out over a date we can't read.
      log(`[polar-license] couldn't read expires_at ${JSON.stringify(rec.expires_at)}; ignoring it`);
      return null;
    }
    return ms;
  }
  /** A trial whose end date had passed when the app started. */
  function trialEnded(rec) {
    if (kindOf(rec.benefit_id) !== "trial") return false;
    const end = expiryOf(rec);
    return end !== null && end <= launchedAt;
  }

  // ── the file ──
  function loadRecord() {
    let s;
    try { s = JSON.parse(fs.readFileSync(filePath, "utf8")); } catch { return null; }
    const ok = s && s.version === FILE_VERSION && s.environment === e.name && s.organization_id === e.organizationId
      && kindOf(s.benefit_id) !== null && s.machine === fingerprint();
    if (!ok) return null;
    s.revoked = Boolean(s.revoked);
    if (typeof s.expires_at !== "string") s.expires_at = null;
    return s;
  }
  /** The saved license, only if usable now (not revoked, not an ended trial). */
  function load() { const s = loadRecord(); return s && !s.revoked && !trialEnded(s) ? s : null; }
  function save(s) {
    try {
      fs.mkdirSync(dir, { recursive: true });
      const tmp = `${filePath}.tmp`;
      const record = {
        version: s.version, environment: s.environment, organization_id: s.organization_id, benefit_id: s.benefit_id,
        key: s.key, display_key: s.display_key, activation_id: s.activation_id, label: s.label, machine: s.machine,
        activated_at: s.activated_at, revoked: s.revoked,
      };
      if (s.expires_at) record.expires_at = s.expires_at;
      fs.writeFileSync(tmp, JSON.stringify(record, null, 2));
      fs.renameSync(tmp, filePath); // a crash mid-write never leaves a half-written file
    } catch (err) {
      fail(ErrorKind.storage, `Couldn't save the license file: ${err.message}`);
    }
  }

  function status() {
    const saved = load();
    const record = loadRecord();
    const ended = record !== null && trialEnded(record);
    // The record the "License required" window describes: revoked, or a
    // trial that ended. An ended trial says so instead of "deactivated".
    const inactive = record && (record.revoked || ended) ? record : null;
    const kind = saved ? kindOf(saved.benefit_id) : null;
    const end = saved ? expiryOf(saved) : null;
    return {
      licensed: saved !== null,
      configured: isConfigured(e),
      environment: e.name,
      label: saved ? saved.label : null,
      displayKey: saved ? saved.display_key : null,
      activatedAt: saved ? saved.activated_at : null,
      kind,
      expiresAt: saved ? saved.expires_at : null,
      trialDaysLeft: kind === "trial" && end !== null ? daysLeft(end, now()) : null,
      trialEnded: ended,
      thisComputer: machineLabel(),
      deactivated: inactive !== null && !ended,
      previousKey: inactive ? inactive.display_key : null,
      previousActivatedAt: inactive ? inactive.activated_at : null,
    };
  }

  // ── Polar's answers → customer sentences ──
  function detailText(body) {
    try {
      const d = JSON.parse(body).detail;
      if (typeof d === "string") return d;
      if (Array.isArray(d)) return d.map((i) => i && i.msg).filter((m) => typeof m === "string").join("; ");
    } catch {}
    return Array.from(String(body)).slice(0, 200).join("");
  }
  const EXPIRED_MESSAGE = "This license key has expired. If it was a trial key, the trial is over: paste the license key from your purchase to keep using the app.";
  const isExpiredReply = (code, body) => code === 403 && detailText(body).toLowerCase().includes("expired");
  function activationError(code, body) {
    const detail = detailText(body);
    log(`[polar-license] activation refused: ${code} ${detail}`);
    if (isExpiredReply(code, body)) return new LicenseError(ErrorKind.expired, `${EXPIRED_MESSAGE}${supportLine()}`);
    if (code === 403 && detail.toLowerCase().includes("limit")) {
      return new LicenseError(ErrorKind.inUseElsewhere, `This license key is already activated on another computer. Each key works on one computer at a time. To move it here, open the app on the other computer and click "Release this machine" in the License section, then try again.${supportLine()}`);
    }
    if (code === 403) return new LicenseError(ErrorKind.deactivated, `This license key is no longer active.${supportLine()}`);
    if (code === 404) {
      const hint = debug ? ` (Test build: using ${e.name} Polar.)` : "";
      return new LicenseError(ErrorKind.notRecognized, `That license key wasn't recognized. Check that you pasted the whole key.${hint}${supportLine()}`);
    }
    return new LicenseError(ErrorKind.unexpected, `Activation didn't work. Try again in a moment.${supportLine()}`);
  }
  function networkError(err) {
    log(`[polar-license] network error: ${err && err.message}`);
    const timeout = err && (err.name === "TimeoutError" || err.name === "AbortError");
    return new LicenseError(ErrorKind.network, timeout
      ? "The license server didn't answer. Check your internet connection and try again."
      : "Couldn't connect to the license server. Check your internet connection and try again.");
  }

  /** What a 200 validate said about expiry: { reported: true, value } or { reported: false }. */
  function expiryInReply(text) {
    let v = null;
    try { v = JSON.parse(text); } catch {}
    if (!v || typeof v !== "object" || !Object.prototype.hasOwnProperty.call(v, "expires_at")) return { reported: false };
    return { reported: true, value: typeof v.expires_at === "string" ? v.expires_at : null };
  }

  /** { valid: true, expiry } · { valid: false, expired } (genuine 404 ResourceNotFound) · throws = no clear answer. */
  async function validate(saved) {
    let r;
    try {
      r = await postJson(`${apiBase()}/v1/customer-portal/license-keys/validate`, {
        key: saved.key, organization_id: saved.organization_id, activation_id: saved.activation_id, benefit_id: saved.benefit_id,
      });
    } catch (err) {
      log(`[polar-license] validate network error: ${err && err.message}`);
      throw new Error("offline or unreachable");
    }
    const text = await r.text().catch(() => "");
    if (r.status === 200) return { valid: true, expiry: expiryInReply(text) };
    if (r.status === 404) {
      let err = null;
      try { err = JSON.parse(text).error; } catch {}
      if (err === "ResourceNotFound") return { valid: false, expired: detailText(text).toLowerCase().includes("expired") };
      throw new Error("unexpected 404 response");
    }
    throw new Error(`Polar answered ${r.status}`);
  }

  async function reclaimOwnActivation(key, machine) {
    const base = reclaimBase();
    if (!base) return "nothing";
    let r;
    try { r = await postJson(`${base}/api/reclaim`, { key, machine }); } catch {
      log("[polar-license] reclaim: Worker unreachable");
      return "nothing";
    }
    let body = {};
    try { body = await r.json(); } catch {}
    log(`[polar-license] reclaim: ${JSON.stringify(body)}`);
    if (body && body.state === "reclaimed") return "released";
    if (body && body.state === "inactive") return "keyInactive";
    return "nothing";
  }

  async function requestActivation(key, label, machine) {
    try {
      const r = await postJson(`${apiBase()}/v1/customer-portal/license-keys/activate`, {
        key, organization_id: e.organizationId, label, meta: { machine, app_version: appVersion },
      });
      return [r.status, await r.text()];
    } catch (err) {
      throw networkError(err);
    }
  }

  async function deactivateRemote(key, activationId) {
    let r;
    try {
      r = await postJson(`${apiBase()}/v1/customer-portal/license-keys/deactivate`, { key, organization_id: e.organizationId, activation_id: activationId });
    } catch (err) {
      throw networkError(err);
    }
    if (r.status === 204 || r.status === 404) return; // 404: already released — that's the goal anyway
    const text = await r.text().catch(() => "");
    log(`[polar-license] release refused: ${r.status} ${detailText(text)}`);
    fail(ErrorKind.unexpected, `Couldn't release this computer right now. Try again in a moment.${supportLine()}`);
  }

  // ── public ──

  async function activate(rawKey) {
    if (!isConfigured(e)) fail(ErrorKind.notConfigured, `This build has no Polar IDs for the ${e.name} environment yet.`);
    const key = String(rawKey ?? "").trim();
    if (!key) fail(ErrorKind.emptyKey, "Paste your license key first.");

    // Already licensed: nothing to do, unless this is a trial and the
    // customer entered a different key (upgrading). The trial stays in place
    // until the new key has been activated.
    const current = load();
    if (current && (current.key === key || kindOf(current.benefit_id) === "paid")) return status();

    // This computer had this exact key before, and it was marked revoked or
    // its trial ended. If Polar accepts that activation again (key
    // re-enabled, or the trial extended), reuse it: no new slot needed.
    const record = loadRecord();
    const previous = record && (record.revoked || trialEnded(record)) && record.key === key ? record : null;
    if (previous) {
      let v = { valid: false };
      try { v = await validate(previous); } catch {}
      if (v.valid) {
        const rec = { ...previous, revoked: false };
        if (v.expiry.reported) rec.expires_at = v.expiry.value;
        if (!trialEnded(rec)) { save(rec); return status(); }
      }
    }

    const machine = fingerprint();
    const label = machineLabel();
    let [code, text] = await requestActivation(key, label, machine);

    if (code === 403 && detailText(text).toLowerCase().includes("limit")) {
      const r = await reclaimOwnActivation(key, machine);
      if (r === "released") [code, text] = await requestActivation(key, label, machine);
      else if (r === "keyInactive") {
        // This computer's own record says it was a trial that ended.
        if (previous && trialEnded(previous)) fail(ErrorKind.expired, `${EXPIRED_MESSAGE}${supportLine()}`);
        fail(ErrorKind.deactivated, `This license key has been deactivated.${supportLine()}`);
      }
    }

    if (code !== 200) {
      if (isExpiredReply(code, text)) throw activationError(code, text);
      if (code === 403 && previous) {
        log(`[polar-license] activation refused after revocation: ${detailText(text)}`);
        fail(ErrorKind.deactivated, `This license key has been deactivated.${supportLine()}`);
      }
      throw activationError(code, text);
    }

    let a;
    try {
      a = JSON.parse(text);
      if (typeof a.id !== "string" || typeof a.label !== "string" || typeof a.created_at !== "string"
        || !a.license_key || typeof a.license_key.benefit_id !== "string" || typeof a.license_key.display_key !== "string") {
        throw new Error("missing fields");
      }
    } catch (err) {
      fail(ErrorKind.unexpected, `Polar's answer couldn't be read (${err.message}).`);
    }

    const kind = kindOf(a.license_key.benefit_id);
    if (!kind) {
      try { await deactivateRemote(key, a.id); } catch {}
      fail(ErrorKind.wrongProduct, `This license key is for a different product. Check that you're using the key from this app's purchase.${supportLine()}`);
    }

    save({
      version: FILE_VERSION, environment: e.name, organization_id: e.organizationId, benefit_id: a.license_key.benefit_id,
      key, display_key: a.license_key.display_key, activation_id: a.id, label: a.label, machine,
      activated_at: a.created_at, revoked: false,
      expires_at: typeof a.license_key.expires_at === "string" ? a.license_key.expires_at : null,
    });
    log(`[polar-license] activated (${kind} key)`);

    // Upgraded from a trial: give the trial's slot back (best effort; the new
    // key is already saved either way).
    if (current) {
      try { await deactivateRemote(current.key, current.activation_id); log("[polar-license] released the trial's activation"); }
      catch { log("[polar-license] couldn't release the trial's activation (ignored)"); }
    }
    return status();
  }

  async function release() {
    const saved = load();
    if (!saved) fail(ErrorKind.nothingToRelease, "This computer has no active license to release.");
    await deactivateRemote(saved.key, saved.activation_id);
    try { fs.unlinkSync(filePath); } catch (err) {
      log(`[polar-license] couldn't delete license file: ${err.message}`);
      fail(ErrorKind.storage, "This computer was released, but its license file couldn't be removed. Restart the app.");
    }
  }

  const TRIAL_ENDED_CHECK = "Your trial has ended. The app keeps working until you close it; next time it opens, it will ask for a license key.";
  function trialConfirmed(days) {
    if (days === 0) return "Trial confirmed: it ends today.";
    return days === 1 ? "Trial confirmed: 1 day left." : `Trial confirmed: ${days} days left.`;
  }

  function describe(state) {
    switch (state) {
      case LaunchState.confirmed: return "License confirmed.";
      case LaunchState.deactivated: return `This license has been deactivated. The app keeps working until you close it; next time it opens, it will ask for a license key.${supportLine()}`;
      case LaunchState.notLicensed: return "Not activated.";
      case LaunchState.pending: return "Checking with Polar in the background…";
      default: return "License not checked this time (no connection). Nothing changed.";
    }
  }

  /** The background launch check. Returns { state, message }. Never throws. */
  async function launchCheck() {
    const saved = load();
    if (!saved) return { state: LaunchState.notLicensed, message: describe(LaunchState.notLicensed) };
    let v;
    try {
      v = await validate(saved);
    } catch (err) {
      log(`[polar-license] launch check inconclusive: ${err.message}`);
      return { state: LaunchState.offline, message: describe(LaunchState.offline) };
    }
    // Only touch the record we checked, not one written since.
    const same = () => { const c = load(); return c && c.activation_id === saved.activation_id ? c : null; };
    if (v.valid) {
      if (v.expiry.reported && v.expiry.value !== saved.expires_at) {
        const c = same();
        if (c) { try { save({ ...c, expires_at: v.expiry.value }); log("[polar-license] launch check: expiry date updated from Polar"); } catch {} }
      }
      const s = status();
      const message = s.kind === "trial" && s.trialDaysLeft !== null ? trialConfirmed(s.trialDaysLeft) : describe(LaunchState.confirmed);
      return { state: LaunchState.confirmed, message };
    }
    // Polar's reason, or the saved date (the clock may be off, so either is enough).
    const end = expiryOf(saved);
    const trialOver = kindOf(saved.benefit_id) === "trial" && (v.expired || (end !== null && end <= now()));
    const c = same();
    if (c) {
      const marked = { ...c, revoked: true };
      // Polar says the trial expired but the saved date is later (dates
      // changed, or this clock is behind): pull it in, so the next launch
      // says "trial ended" rather than "deactivated".
      if (trialOver && (end === null || end > now())) marked.expires_at = new Date(now()).toISOString();
      try { save(marked); } catch {}
    }
    return { state: LaunchState.deactivated, message: trialOver ? `${TRIAL_ENDED_CHECK}${supportLine()}` : describe(LaunchState.deactivated) };
  }

  return { status, activate, release, launchCheck, describe, filePath, machineFingerprint: fingerprint, environment: e };
}

module.exports = { createLicensing, production, sandbox, isConfigured, trialBenefitOf, ErrorKind, LaunchState, LicenseError };
