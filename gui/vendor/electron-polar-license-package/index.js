// electron-polar-license-package — main-process entry.
//
// What this is: an npm PACKAGE for Electron, not a plugin. Electron has no
// plugin system (unlike Tauri, whose tauri-plugin-polar-license is a real
// plugin with .plugin(...) registration and permissions). An Electron app
// adds this the way it adds any npm package: require it and call
// setupPolarLicense(). The name says so: electron-polar-license-package is
// the npm package, tauri-plugin-polar-license is the Tauri plugin.
//
//   const { setupPolarLicense, production, sandbox } = require("electron-polar-license-package");
//
//   // Call BEFORE app.whenReady(), at the top of your main file.
//   const license = setupPolarLicense({
//     production: production("ORG-ID", "BENEFIT-ID", { trialBenefitId: "TRIAL-BENEFIT-ID" }), // trial optional
//     sandbox: sandbox("SANDBOX-ORG-ID", "SANDBOX-BENEFIT-ID"),
//     reclaimUrl: "https://polar-key-delivery.you.workers.dev", // optional
//     supportContact: "support@example.com",
//     onLicensed: (status) => startYourEngine(),                // runs once
//   });
//
// What it does, in order:
//   1. Picks the Polar world (see chooseEnvironment below).
//   2. Registers the IPC handler "polar-license" (status, activate, release,
//      launchCheck, quit).
//   3. When the app is ready: registers its own preload script on the
//      session, so every page gets `window.polarLicense` without you
//      touching your preload. (session.registerPreloadScript, Electron 35+.)
//   4. When the app is ready: if this computer is licensed, calls
//      onLicensed(status) immediately (no network), then runs the launch
//      check in the background. A revocation found there takes effect at the
//      NEXT launch; the running session is never interrupted.
//   5. After a successful activate(), calls onLicensed(status) (once).
//
// The same flow as tauri-plugin-polar-license's Builder + on_licensed.

"use strict";

const path = require("node:path");
const { createLicensing, production, sandbox, isConfigured, trialBenefitOf, ErrorKind, LaunchState, LicenseError } = require("./lib/core");
const { machineFingerprint, machineLabel } = require("./lib/fingerprint");

const CHANNEL = "polar-license";

/**
 * Which Polar world this run talks to.
 *   • useSandbox given (true/false) → that, always. Use this for a packaged
 *     sandbox build, e.g. from a build-time flag file.
 *   • dev run (not packaged) → sandbox, unless POLAR_ENV=production.
 *   • packaged app → production. POLAR_ENV is ignored in packaged apps, so a
 *     customer can't switch a shipped app to the sandbox (where test-card
 *     "purchases" are free).
 */
function chooseEnvironment({ production: prod, sandbox: sbx, useSandbox, isPackaged, envFlag }) {
  if (useSandbox === true) return sbx;
  if (useSandbox === false) return prod;
  if (!isPackaged) return envFlag === "production" ? prod : sbx;
  return prod;
}

/**
 * @param {object} options
 * @param {object} options.production           production(orgId, benefitId, { trialBenefitId? })
 * @param {object} options.sandbox              sandbox(orgId, benefitId)
 * @param {boolean} [options.useSandbox]        force a world (see chooseEnvironment)
 * @param {string} [options.reclaimUrl]         key-delivery Worker; a per-environment
 *                                              `reclaimUrl` on production()/sandbox() wins
 * @param {string} [options.supportContact]     "Need help? Contact …"
 * @param {(status: object) => any} [options.onLicensed]  start your app; runs once
 * @param {string} [options.licenseDir]         default app.getPath("userData")
 * @param {string} [options.fileName]           default "license.json"
 * @param {(webContents: object) => boolean} [options.allow]  which pages may call
 *                                              the license commands (default: all
 *                                              main frames of this app's windows)
 * @param {boolean} [options.registerPreload]   default true
 * @param {object} [options.session]            default session.defaultSession
 */
function setupPolarLicense(options) {
  const { app, ipcMain, net, session } = require("electron");
  const o = { registerPreload: true, ...options };
  if (!o.production || !o.sandbox) throw new Error("setupPolarLicense: production and sandbox are required");

  const environment = chooseEnvironment({
    production: o.production, sandbox: o.sandbox, useSandbox: o.useSandbox,
    isPackaged: app.isPackaged, envFlag: process.env.POLAR_ENV,
  });

  let licensing = null;
  const get = () => {
    if (!licensing) {
      licensing = createLicensing({
        environment,
        dir: o.licenseDir || app.getPath("userData"),
        fileName: o.fileName,
        supportContact: o.supportContact,
        reclaimUrl: environment.reclaimUrl ?? o.reclaimUrl,
        debug: !app.isPackaged,
        appName: app.getName(),
        appVersion: app.getVersion(),
        // Chromium's network stack: follows the computer's proxy settings.
        fetch: (url, init) => net.fetch(url, init),
      });
    }
    return licensing;
  };

  let check = { state: LaunchState.pending, message: "Checking with Polar in the background…" };
  let licensedFired = false;
  // This session's status, frozen when it became licensed (at launch or on
  // activation). The launch check may mark the file revoked a moment later;
  // without this, a page that asks for the status after that would show the
  // activation gate over a session that must keep running. The revocation
  // shows at the next launch, as intended.
  let sessionStatus = null;
  async function fireLicensed(status) {
    sessionStatus = status;
    if (licensedFired || !o.onLicensed) return;
    licensedFired = true;
    await o.onLicensed(status);
  }
  const currentStatus = () => sessionStatus || get().status();

  const commands = {
    status: () => currentStatus(),
    activate: async ({ key }) => {
      const s = await get().activate(key);
      // Same as tauri-plugin-polar-license: the panel's "Last check" says so.
      check = { state: LaunchState.confirmed, message: "Activated with Polar." };
      await fireLicensed(s);
      return s;
    },
    release: async () => {
      await get().release();
      sessionStatus = null;
      check = { state: LaunchState.notLicensed, message: get().describe(LaunchState.notLicensed) };
    },
    launchCheck: () => check,
    quit: () => { app.quit(); },
  };

  ipcMain.handle(CHANNEL, async (event, { command, args } = {}) => {
    const wc = event.sender;
    const allowed = o.allow ? o.allow(wc) : event.senderFrame === wc.mainFrame;
    if (!allowed) return { ok: false, error: { kind: ErrorKind.unexpected, message: "Not allowed." } };
    if (!Object.prototype.hasOwnProperty.call(commands, command)) {
      return { ok: false, error: { kind: ErrorKind.unexpected, message: `Unknown command: ${command}` } };
    }
    try {
      return { ok: true, value: (await commands[command](args || {})) ?? null };
    } catch (err) {
      const error = err instanceof LicenseError ? err.toJSON() : { kind: ErrorKind.unexpected, message: String(err && err.message || err) };
      return { ok: false, error };
    }
  });

  const ready = (async () => {
    await app.whenReady();
    if (o.registerPreload) {
      (o.session || session.defaultSession).registerPreloadScript({
        type: "frame",
        id: "electron-polar-license-package",
        filePath: path.join(__dirname, "preload.js"),
      });
    }
    const l = get();
    console.error(`[polar-license] Polar ${environment.name}; license file: ${l.filePath}`);
    const s = l.status();
    if (!s.licensed) {
      check = { state: LaunchState.notLicensed, message: l.describe(LaunchState.notLicensed) };
      return s;
    }
    // Licensed on a previous launch: start right away, no network.
    try { await fireLicensed(s); } catch (err) { console.error(`[polar-license] onLicensed failed: ${err && err.message || err}`); }
    // Then check with Polar in the background.
    l.launchCheck().then((c) => {
      check = c;
      console.error(`[polar-license] launch check: ${c.state}`);
    });
    return s;
  })();

  return {
    /** Resolves with the launch status once the app is ready. */
    ready,
    environment,
    /** This session's status (frozen once licensed; see sessionStatus). */
    status: () => currentStatus(),
    /** Whether this session is licensed. */
    isLicensed: () => currentStatus().licensed,
    launchCheck: () => check,
    activate: (key) => commands.activate({ key }),
    release: () => commands.release(),
    get licensing() { return get(); },
  };
}

module.exports = {
  setupPolarLicense, chooseEnvironment, production, sandbox, isConfigured, trialBenefitOf,
  createLicensing, machineFingerprint, machineLabel, ErrorKind, LaunchState, LicenseError,
};
