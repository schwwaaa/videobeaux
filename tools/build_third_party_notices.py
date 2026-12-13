#!/usr/bin/env python3
"""
Builds THIRD_PARTY_NOTICES.txt for the Videobeaux installer: every third-party
component the installer ships, with its licence and the full licence texts the
component itself provides.

Run it with the Python that will ship (the installer build does this for you,
see gui/scripts/build-python-env.mjs), so the list matches the packages that
are actually installed in it:

    gui/resources/python/bin/python3 tools/build_third_party_notices.py --out gui/resources/THIRD_PARTY_NOTICES.txt

What goes in:
  1. Python packages installed in the running interpreter (name, version,
     licence from the package metadata, and every LICENSE/COPYING/NOTICE file
     the package installs).
  2. JavaScript packages bundled into the app: the non-dev entries of
     gui/package-lock.json, with LICENSE files read from gui/node_modules.
  3. FFmpeg: the licence summary in LICENSES/FFMPEG-LICENSES.txt.
  4. Fonts and the face-detection model in videobeaux/assets.
  5. Models the app can download on request (not included in the installer).

Electron and Chromium licences are added to the app by electron-builder
(LICENSE.electron.txt and LICENSES.chromium.html) and are not repeated here.

Standard library only. This is an inventory with licence texts, not legal advice.
"""
from __future__ import annotations

import argparse
import datetime as dt
import importlib.metadata as md
import json
import platform
import re
import sys
from pathlib import Path

REPO = Path(__file__).resolve().parents[1]
LICENCE_NAME = re.compile(r"(^|/)(LICEN[CS]E|COPYING|NOTICE|AUTHORS|COPYRIGHT)([._-][^/]*)?$", re.I)
RULE = "=" * 78


def section(title: str) -> list[str]:
    return ["", RULE, title, RULE, ""]


def read_text(p: Path) -> str | None:
    try:
        return p.read_text(encoding="utf-8", errors="replace").strip()
    except OSError:
        return None


def licence_from_metadata(meta) -> str:
    expr = meta.get("License-Expression")
    if expr:
        return expr.strip()
    lic = (meta.get("License") or "").strip()
    # Some packages put the whole licence text in this field; keep only a short name.
    if lic and len(lic) < 120 and "\n" not in lic:
        return lic
    classifiers = [c.split("::")[-1].strip() for c in (meta.get_all("Classifier") or []) if c.startswith("License ::")]
    if classifiers:
        return "; ".join(classifiers)
    return "not stated in package metadata (see licence text below, or the project page)"


def python_packages() -> list[str]:
    out = section("1. Python packages (bundled Python interpreter)")
    out.append(f"Interpreter: Python {platform.python_version()} ({sys.platform}, {platform.machine()})")
    out.append("The interpreter itself: Python Software Foundation License (https://docs.python.org/3/license.html).")
    out.append("")
    seen: dict[str, md.Distribution] = {}
    for d in md.distributions():
        name = (d.metadata.get("Name") or "").strip()
        if not name or name.lower() == "videobeaux":
            continue
        seen.setdefault(name.lower(), d)
    for key in sorted(seen):
        d = seen[key]
        meta = d.metadata
        out.append(f"--- {meta['Name']} {d.version}")
        out.append(f"Licence: {licence_from_metadata(meta)}")
        home = meta.get("Home-page") or next(
            (u.split(",", 1)[1].strip() for u in (meta.get_all("Project-URL") or []) if "," in u), "")
        if home:
            out.append(f"Project: {home}")
        texts = []
        for f in sorted(d.files or [], key=str):
            if LICENCE_NAME.search(str(f)):
                t = read_text(Path(d.locate_file(f)))
                if t:
                    texts.append((str(f).split("/")[-1], t))
        if texts:
            for fname, t in texts:
                out.extend(["", f"[{fname}]", t])
        else:
            out.append("(No licence file is installed with this package.)")
        out.append("")
    return out


def js_packages() -> list[str]:
    out = section("2. JavaScript packages (bundled into the app)")
    lock_path = REPO / "gui" / "package-lock.json"
    nm = REPO / "gui" / "node_modules"
    try:
        lock = json.loads(lock_path.read_text())["packages"]
    except (OSError, KeyError, ValueError):
        out.append("gui/package-lock.json could not be read.")
        return out
    for path, info in sorted(lock.items()):
        if not path.startswith("node_modules/") or info.get("dev") or info.get("devOptional"):
            continue
        name = path.split("node_modules/")[-1]
        out.append(f"--- {name} {info.get('version', '')}")
        out.append(f"Licence: {info.get('license') or 'not stated in package-lock.json'}")
        pkg_dir = nm / path[len("node_modules/"):]
        files = sorted(p for p in pkg_dir.glob("*") if p.is_file() and LICENCE_NAME.search(p.name)) if pkg_dir.is_dir() else []
        if files:
            for p in files:
                t = read_text(p)
                if t:
                    out.extend(["", f"[{p.name}]", t])
        elif pkg_dir.is_dir():
            out.append("(No licence file is included in this package.)")
        else:
            out.append("(gui/node_modules not installed when this file was built: licence text not included.)")
        out.append("")
    return out


def ffmpeg() -> list[str]:
    out = section("3. FFmpeg (bundled as a separate program)")
    t = read_text(REPO / "LICENSES" / "FFMPEG-LICENSES.txt")
    out.append(t or "LICENSES/FFMPEG-LICENSES.txt was not found.")
    out.append("")
    out.append("The GNU General Public License, version 2: https://www.gnu.org/licenses/old-licenses/gpl-2.0.html")
    return out


def assets() -> list[str]:
    out = section("4. Fonts and models included in the app")
    fonts = REPO / "videobeaux" / "assets" / "fonts"
    lic_dir = fonts / "licenses"
    out.append("Fonts in videobeaux/assets/fonts. Each font's licence text ships next to it in")
    out.append("videobeaux/assets/fonts/licenses/ (and DejaVu-LICENSE.txt); it is repeated here.")
    out.append("")
    for p in sorted(list(lic_dir.glob("*.txt")) + [fonts / "DejaVu-LICENSE.txt"]):
        t = read_text(p)
        if t:
            out.extend([f"--- {p.name}", t, ""])
    out.extend([
        "--- face_detection_yunet_2023mar.onnx (videobeaux/assets)",
        "YuNet face detector from the OpenCV Zoo (https://github.com/opencv/opencv_zoo/tree/main/models/face_detection_yunet).",
        "Licence: MIT (full text: https://github.com/opencv/opencv_zoo/blob/main/models/face_detection_yunet/LICENSE).",
        "",
    ])
    return out


def downloads() -> list[str]:
    out = section("5. Models the app downloads only when you ask (not included in the installer)")
    out.extend([
        "These are fetched from their publishers on request and are covered by the publishers' licences:",
        "",
        "--- Vosk speech models (vosk-model-small-en-us-0.15, vosk-model-en-us-0.22-lgraph)",
        "Source: https://alphacephei.com/vosk/models   Licence: Apache 2.0",
        "",
        "--- Kokoro TTS model (kokoro-v1.0.onnx, voices-v1.0.bin)",
        "Source: https://github.com/nazdridoy/kokoro-tts/releases   Licence: Apache 2.0 (Kokoro-82M)",
        "",
        "--- U²-Net background-removal models (u2netp, u2net_human_seg)",
        "Source: https://github.com/danielgatis/rembg/releases   Licence: Apache 2.0 (U²-Net)",
        "",
    ])
    return out


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--out", default="THIRD_PARTY_NOTICES.txt", help="Output file (default: THIRD_PARTY_NOTICES.txt)")
    args = ap.parse_args()
    lines = [
        "VIDEOBEAUX — THIRD-PARTY SOFTWARE NOTICES",
        "",
        "Videobeaux includes the third-party software listed below. Each component is",
        "used under its own licence, reproduced or referenced here.",
        "",
        f"Generated {dt.date.today().isoformat()} by tools/build_third_party_notices.py",
    ]
    for part in (python_packages, js_packages, ffmpeg, assets, downloads):
        lines.extend(part())
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text("\n".join(lines).rstrip() + "\n", encoding="utf-8")
    print(f"Wrote {out} ({out.stat().st_size // 1024} KB)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
