Installing videobeaux on a Mac (until the app is notarized)
==========================================================

This build is not yet signed with an Apple developer certificate, so macOS asks you to confirm
that you trust it the first time. That's normal for apps shared outside the App Store. It's safe
to open; the steps below just tell macOS you meant to.

Requirements: a Mac with Apple silicon (M1 or later).

1. Unzip the download and drag "videobeaux" into your Applications folder.

2. Open it once, from the Applications folder. macOS will say it "cannot be opened" or that it's
   from an unidentified developer. Click Done (or OK). Do not move it to the Trash.

3. Open System Settings → Privacy & Security. Scroll down to the message about "videobeaux" and
   click "Open Anyway". Enter your password if asked. The app now opens normally from then on.

If you don't see the "Open Anyway" button, use Terminal instead (paste this, then press Return):

    xattr -dr com.apple.quarantine /Applications/videobeaux.app

That removes the download flag macOS adds to files you download. It doesn't change the app.
Then open videobeaux as usual.

Python and the video tools are already inside the app. Some features (speech recognition, voices,
background removal) may ask to download their models the first time you use them.
