# Example library

Ready-to-load canvases. Each one uses the bundled sample clips, so you can press Run straight away. There are two kinds:

- **Program modes**: one per mode. Input → program mode → Output. Modes that take a second or third video get extra Input
  nodes already wired to them.
- **Chains**: several program modes in a row, such as Stabilize → Gamma Fix → Speed, or Layer Blend → Lsd Feedback → Neon Edges.

In the app: **🧪 Examples** on the canvas toolbar opens the library. Pick an example and it loads with its clips already in
place. The result is written to **Documents → videobeaux → outputs**.

Files in this folder:

- `sample.mp4` is the main clip. `sample2.mp4` is the same footage hue-shifted, and `sample3.mp4` is the same footage played
  backwards. The second and third clips fill the extra video inputs (layer blend's second layer, triptych's second and third
  panels, and so on).
- `index.json` lists the examples with a name, a description, a category, and how many clips and program modes each one uses.
- `presets/` holds the canvases themselves.

These files are generated. To rebuild them after changing a program mode or a chain:

    python tools/make_example_presets.py

It makes the two extra clips from `sample.mp4`, writes a preset for every program mode that can run on the sample clips, adds
the chains listed in `CHAINS` in that script, tests each one, and prints anything it had to leave out and why. Program modes
that need a speech model or an image are left out, since the library doesn't include one, and so is Crop Black, since the sample
clips have no bars to crop (`NOT_ON_SAMPLES` in that script lists the modes left out on purpose). Commit the result.
