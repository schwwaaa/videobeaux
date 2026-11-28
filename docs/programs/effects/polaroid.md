# polaroid

## Description
Puts the picture in an instant-photo frame. A white, cream or black border goes round the picture, and the bottom edge is thicker, like a Polaroid print. The picture is not cropped, so the output is a little larger than the input.

## Purpose
A quick, fun frame for clips you want to look like printed snapshots, for social posts, or for a scrapbook-style montage.

## How It Works
1. **Border**
   `border` sets the width of each side, as a percentage of the picture width. The top and sides get this much.
2. **Bottom edge**
   `bottom` is a multiple of the side border. The default of 3 gives the classic Polaroid look.
3. **Frame colour**
   `frame` picks white, cream or black.
4. **Size**
   The picture is placed on a larger canvas, so the output is bigger than the input. The sides, top and bottom are not cut off.

## Program Template
```bash
videobeaux -P polaroid -i input.mp4 -o output.mp4 --frame white --border 5 --bottom 3
```

## Arguments
- **frame**: `white` (default), `cream` or `black`.
- **border**: side border width, as a percent of the picture width, 1–15. Default `5`.
- **bottom**: bottom border as a multiple of the side border, 1–4. Default `3`.

## Technical Notes
- Pure ffmpeg (`pad`), with H.264 video at CRF 18. Sound is copied unchanged.
- The output is rounded to even dimensions for H.264, so it can be one pixel smaller than the exact frame size.
- Each frame is the same, so the frame stays still and the picture moves inside it.
