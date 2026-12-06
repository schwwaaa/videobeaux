<div align="center">

# electron-polar-license-package

**Sell your Electron desktop app with [Polar.sh](https://polar.sh) license keys —
without ever locking a paying customer out of their own software.**

![Electron 35+](https://img.shields.io/badge/Electron-35%2B-47848F)
![Platforms](https://img.shields.io/badge/platforms-macOS%20%7C%20Windows%20%7C%20Linux-informational)
![License](https://img.shields.io/badge/license-MIT%20OR%20Apache--2.0-blue)

</div>

---

An **npm package for Electron**: the Electron counterpart of
[tauri-plugin-polar-license](https://github.com/schwwaaa/polar-license),
with the same Polar setup, the same user experience, the same `license.json`,
the same machine fingerprint and the same reclaim Worker.

> **Package, not plugin.** Electron has no plugin system, so this is an
> ordinary npm package: you `require` it and call `setupPolarLicense()`.
> (Tauri does have plugins, which is why the Tauri version is
> `tauri-plugin-polar-license`.) The name says which one this is:
> `electron-polar-license-package` is the Electron package,
> `tauri-plugin-polar-license` the Tauri plugin.

Polar handles payments, taxes and license keys. This package handles
everything that happens **inside your app**: the activation screen,
per-computer activations, offline-safe launches, revocation, moving to a new
computer, and recovering a computer that lost its license file.

It was built for live-performance video software, where the one unacceptable
failure is a license check stopping the app mid-show. So the rule is simple:
**once activated, the app always starts, online or not**. Revocations are
picked up quietly in the background and take effect at the next launch.

## Features

- 🔑 **One-time activation per computer**, enforced by Polar's activation limits
- 🛫 **Never blocks a launch.** Licensed launches read a local file and start instantly, even offline
- 🔍 **Background launch check** that catches revoked, disabled and refunded keys, and never interrupts a running session
- ⏳ **Paid and trial keys** (optional): a second, expiring License Keys benefit on a free trial product. The status says *paid* or *trial* and the days left; the trial ends at the next launch after Polar's end date, even offline, never mid-session; entering a paid key upgrades in place → [Trials](docs/trials.md)
- 💻 **"Release this machine"**, so customers can move their key to a new computer themselves
- ♻️ **Automatic self-recovery** (optional): a computer that lost its license file gets its *own* activation back, via a tiny free Cloudflare Worker (`workers/reclaim/` in the repo)
- 🚦 **Startup gating.** Your engine or main window starts only once the license is valid (`onLicensed`)
- 🧩 **No preload edits.** The package registers its own preload, so every page gets `window.polarLicense`, sandboxed pages included
- 🧱 **Drop-in UI**: an activation gate, an "Activated" confirmation popup (full license or trial) and a license panel you can open from your About menu, plain JS and CSS, safe under a strict CSP
- 🛡️ **Cross-product protection.** A key bought for one of your apps can't unlock another
- 🧪 **Tested against a fake Polar**, in Node and in a real Electron window ([Testing](docs/testing.md))
- 🍎 🪟 🐧 macOS, Windows and Linux

## How it works

```
                 ┌──────────────────────── POLAR ────────────────────────┐
                 │  Product → License Keys benefit → license key         │
                 │  status · activation limit · activations              │
                 └───────▲──────────────────────────────▲────────────────┘
      public endpoints   │                              │  your access token
      (no secret needed) │                              │  (never in the app)
   ┌─────────────────────┴───────────┐         ┌────────┴─────────┐
   │ YOUR APP                        │         │  RECLAIM WORKER  │
   │ main process: this package      │────────►│  (optional, free)│
   │   activate · launch check ·     │ only on │  releases THIS   │
   │   release · license.json        │ "limit  │  computer's own  │
   │ preload: window.polarLicense    │ reached"│  old activation  │
   │ page: gate + license panel      │         └──────────────────┘
   └─────────────────────────────────┘
```

| Moment | What happens | Network? |
|---|---|---|
| First launch | The gate asks for the key. Polar records an **activation** for this computer; the package saves it to `license.json`, bound to this computer's fingerprint, then calls `onLicensed`. | Yes, once |
| Every later launch | `onLicensed` runs immediately from the file. | **No** |
| Same launch, in the background | The **launch check** asks Polar whether the activation is still valid. Only a genuine Polar "not found" marks it deactivated. | Yes, never blocks |
| Revoked / disabled / refunded | The running session continues. The **next** launch shows the gate, marked "Deactivated". | — |
| Offline or unclear answer | Nothing changes. | — |
| "Release this machine" | Polar frees the activation first, then the file is deleted. | Yes |
| Trial key (optional) | Like a paid key until Polar's end date. At the first launch on or after it, the gate says "Your trial has ended". | No |

Full walkthrough: [docs/how-it-works.md](docs/how-it-works.md).

## Install

Not published to npm yet. Install it from your copy of the
[polar-license](https://github.com/schwwaaa/polar-license) repo, in your
app's folder:

```
npm install ~/Projects/polar-license/packages/electron-polar-license-package
```

npm records it as a `file:` dependency and links it into `node_modules`.
Once it's on npm, this becomes `npm install electron-polar-license-package`.

Requires Electron 35 or newer (it uses `session.registerPreloadScript`).
Tested with Electron 45.4.1 on Node 22.

## Quick start

### 1. Polar (once per environment)

Create a product with a **License Keys** benefit, **activation limit 1**, in
the Polar sandbox and in production, and copy each one's **organization
ID** and **benefit ID**. Step by step: [docs/polar-setup.md](docs/polar-setup.md).

Offering a free trial? Add a free product with a second License Keys benefit
that has an expiration (e.g. 14 days) and an activation limit, and note its
benefit ID too. → [docs/trials.md](docs/trials.md)

### 2. Main process

At the top of your main file, **before** `app.whenReady()`:

```js
const { setupPolarLicense, production, sandbox } = require("electron-polar-license-package");

setupPolarLicense({
  production: production("PROD-ORG-ID", "PROD-BENEFIT-ID", {
    trialBenefitId: "PROD-TRIAL-BENEFIT-ID",          // optional, see docs/trials.md
  }),
  sandbox: sandbox("SANDBOX-ORG-ID", "SANDBOX-BENEFIT-ID", {
    trialBenefitId: "SANDBOX-TRIAL-BENEFIT-ID",
  }),
  supportContact: "support@example.com",
  reclaimUrl: "https://polar-license.you.workers.dev", // optional, see docs/worker.md
  onLicensed: async (status) => {
    // Start whatever needs a license: your engine, a window, a renderer.
    // Runs once: at launch if this computer is licensed, or right after a
    // successful activation.
  },
});
```

Which Polar it talks to: dev runs (`app.isPackaged` false) → **sandbox**;
packaged apps → **production**. `POLAR_ENV=production` switches a dev run to
production. Packaged apps ignore `POLAR_ENV`; pass `useSandbox: true` for a
packaged sandbox build. Details: [docs/api.md](docs/api.md#which-polar).

### 3. Page

Either the drop-in UI. Copy `ui/polar-license.js` and `ui/polar-license.css`
from the package into the folder your HTML loads from, then:

```html
<link rel="stylesheet" href="polar-license.css">
<script src="polar-license.js"></script>
<script>
  PolarLicenseUI.mount({
    appName: "My App",
    onQuit: () => polarLicense.quit(),
    onReleased: () => polarLicense.quit(),
  });
  // Optional: a "License…" button
  document.querySelector("#license").onclick = () => PolarLicenseUI.openPanel();
</script>
```

Or your own UI with `window.polarLicense`:

```js
const status = await polarLicense.getStatus();       // instant, offline
if (!status.licensed) {
  try {
    await polarLicense.activate(key);                 // calls onLicensed first
  } catch (e) {
    showError(e.message);                             // { kind, message }
  }
}
```

(Inline `<script>` blocks are blocked by a strict CSP; put that code in a
file, as `test/electron-app/page.js` does.)

### 4. Before you ship

- Fill in the production IDs and test a **packaged** build (`useSandbox: true`) against the sandbox.
- Turn on the ASAR integrity fuses and, on macOS without a Developer ID, `resetAdHocDarwinSignature` ([caveats E1, E2](docs/caveats.md#electron-specific)).
- Read [docs/caveats.md](docs/caveats.md): C4 (revoke is permanent) and C7 (a lost license file) matter most for support.

## What customers see

| Situation | Message |
|---|---|
| Typo'd key | That license key wasn't recognized. Check that you pasted the whole key. |
| Key for another of your products | This license key is for a different product. Check that you're using the key from this app's purchase. |
| Key in use on another computer | This license key is already activated on another computer. Each key works on one computer at a time. To move it here, open the app on the other computer and click "Release this machine" in the License section, then try again. |
| Revoked or disabled key | This license key has been deactivated. |
| Key past its end date (e.g. an ended trial) | This license key has expired. If it was a trial key, the trial is over: paste the license key from your purchase to keep using the app. |
| Trial key accepted | (popup) Your 14-day trial has started |
| Paid key accepted | (popup) Thank you! |
| Launch check on a trial | Trial confirmed: 9 days left. |
| Launch check found the trial expired | Your trial has ended. The app keeps working until you close it; next time it opens, it will ask for a license key. |
| Launch check found a revocation | This license has been deactivated. The app keeps working until you close it; next time it opens, it will ask for a license key. |
| Offline at launch | License not checked this time (no connection). Nothing changed. |

Each ends with "Need help? Contact *supportContact*." Polar's raw answers go
to the Terminal (`[polar-license] …`), never to the customer.

## Where the license is stored

`license.json` in the app's userData folder (`app.getPath("userData")`), or
`licenseDir` if you set one. It holds the key, the activation ID, this
computer's name and hashed fingerprint, the Polar IDs, and, for a trial
key, Polar's end date (`expires_at`). The file is
written atomically (temp file, then rename).

## Documentation

| | |
|---|---|
| [how-it-works.md](docs/how-it-works.md) | The flow, the process boundary, the fingerprint, the session status |
| [api.md](docs/api.md) | `setupPolarLicense`, `window.polarLicense`, `createLicensing`, error kinds |
| [trials.md](docs/trials.md) | Paid and trial keys: Polar setup, configuration, About menu, exact rules |
| [frontend.md](docs/frontend.md) | The drop-in gate, activated popup and panel |
| [polar-setup.md](docs/polar-setup.md) | Polar dashboard, step by step |
| [worker.md](docs/worker.md) | The optional reclaim Worker (`workers/reclaim/` at the repo root) |
| [caveats.md](docs/caveats.md) | C1–C20 (Polar) and E1–E7 (Electron) |
| [testing.md](docs/testing.md) | The fake Polar and the two test suites |
| [support-playbook.md](docs/support-playbook.md), [tracking-activations.md](docs/tracking-activations.md), [terminology.md](docs/terminology.md) | Support and vocabulary |

## Example

[electron-polar-license-example](https://github.com/schwwaaa/polar-license/tree/main/examples/electron):
a WebGPU voxel renderer in Electron (the Tauri app's wgpu renderer ported
to JavaScript, same WGSL shaders), licensed the same way.

## License

MIT or Apache-2.0, at your option.
