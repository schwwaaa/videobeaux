Installing videobeaux on Windows (test build)
=============================================

This is an early test build. It is not yet signed with a code-signing certificate, so Windows will
show a warning the first time. The steps below get past it. The app is safe to run.

What you need
- Windows 10 or 11, 64-bit
- At least 4 GB of free disk space
- Nothing else: Python and the video tools are included in the installer

1. Run "videobeaux Setup 0.1.0.exe" (the file you were sent).

2. Windows will say "Windows protected your PC". Click "More info", then "Run anyway".
   This appears because the app isn't signed yet, not because anything is wrong with it.

3. Follow the installer. The default folder is fine. It adds a Start menu entry and a desktop shortcut.

4. Start videobeaux. The first launch shows a Setup screen that checks the built-in engine and
   video tools. Speech, voice and background-removal features download their models only when you
   first use them. Some of those downloads are large.

5. Try it:
   - Drag a short video file onto the canvas (or click "+ Input video").
   - In the program list, search "bad" and drag "Bad Predator" onto the canvas.
   - Connect the dots: Input → Bad Predator → Output (click one dot, then the other).
   - Press "Run Pipeline". The bottom bar shows progress, then "✓ Done" when it finishes.
   - The result is saved to the file named on the Output node (use "Save As…" to pick a place).

If something goes wrong
- Click "Copy" in the bottom bar (it copies the log), paste it into an email or message, and
  attach a screenshot of the window. That's enough to diagnose almost anything.
- To remove it, use Settings → Apps → videobeaux → Uninstall.
