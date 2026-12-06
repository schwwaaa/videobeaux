// This computer's fingerprint and name.
//
// The fingerprint must match tauri-plugin-polar-license's byte for byte:
// SHA-256 of "polar-license-v1:" + the raw OS machine ID, lowercase hex.
// The raw ID is read exactly the way the Rust `machine-uid` crate (0.5)
// reads it:
//
//   macOS    `ioreg -rd1 -c IOPlatformExpertDevice` → the IOPlatformUUID line,
//            the part after the last "=", quotes and whitespace stripped
//   Windows  HKLM\SOFTWARE\Microsoft\Cryptography → MachineGuid (64-bit view)
//   Linux    /var/lib/dbus/machine-id, else /etc/machine-id, trimmed
//
// Matching matters because the reclaim Worker identifies "this computer's
// own activation" by this hash, and because a Rust helper process (like the
// voxel renderer) can check the same license.json.

"use strict";

const fs = require("node:fs");
const os = require("node:os");
const crypto = require("node:crypto");
const { execFileSync } = require("node:child_process");

function rawMachineId() {
  try {
    if (process.platform === "darwin") {
      const out = execFileSync("ioreg", ["-rd1", "-c", "IOPlatformExpertDevice"], { encoding: "utf8" });
      const line = out.split("\n").find((l) => l.includes("IOPlatformUUID"));
      if (!line) throw new Error("no IOPlatformUUID");
      return line.slice(line.lastIndexOf("=") + 1).replace(/^[\s"]+|[\s"]+$/g, "");
    }
    if (process.platform === "win32") {
      const out = execFileSync("reg", ["query", "HKLM\\SOFTWARE\\Microsoft\\Cryptography", "/v", "MachineGuid", "/reg:64"], { encoding: "utf8", windowsHide: true });
      const m = out.match(/MachineGuid\s+REG_SZ\s+(.+)/);
      if (!m) throw new Error("no MachineGuid");
      return m[1].trim();
    }
    for (const p of ["/var/lib/dbus/machine-id", "/etc/machine-id"]) {
      try { return fs.readFileSync(p, "utf8").trim(); } catch {}
    }
    throw new Error("no machine-id");
  } catch {
    return "unknown-machine";
  }
}

let cached = null;
/** @param {string} [override] tests only: pretend to be another computer */
function machineFingerprint(override) {
  const raw = override || (cached ??= rawMachineId());
  return crypto.createHash("sha256").update("polar-license-v1:").update(raw, "utf8").digest("hex");
}

/** The name Polar shows next to the activation, e.g. "Cyruss-MacBook-Pro". */
function machineLabel() {
  let host = os.hostname();
  if (host.endsWith(".local")) host = host.slice(0, -6);
  host = host.trim() || "Unnamed computer";
  return Array.from(host).slice(0, 80).join("");
}

module.exports = { machineFingerprint, machineLabel, rawMachineId };
