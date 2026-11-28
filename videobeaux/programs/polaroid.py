"""
polaroid: puts the picture in an instant-photo frame. A white, cream or black border goes round the picture, and the
bottom edge is thicker, like a Polaroid print. The picture is not cropped, so the output is a little bigger than the
input. Pure ffmpeg; the audio is copied unchanged.
"""
from videobeaux.utils.ffmpeg_operations import run_ffmpeg_with_progress

FRAMES = {"white": "0xFFFFFF", "cream": "0xF5EFDC", "black": "0x101010"}

GUI_METADATA = {
    'args': {
        'frame': {'type': 'select', 'label': 'Frame', 'default': 'white', 'choices': list(FRAMES),
                  'help': 'The colour of the border. White and cream look like instant prints; black looks like a dark frame.'},
        'border': {'label': 'Border (% of width)', 'min': 1, 'max': 15, 'good_min': 3, 'good_max': 8,
                   'help': 'How wide the border is, as a share of the picture width. Each side gets this much.'},
        'bottom': {'label': 'Bottom border (x sides)', 'min': 1, 'max': 4, 'good_min': 2, 'good_max': 3,
                   'help': 'The bottom border as a multiple of the side borders. A Polaroid is about 3.'},
    }
}


def register_arguments(parser):
    parser.description = (
        "Polaroid: puts the picture in an instant-photo frame, with a thicker bottom edge. "
        "The frame can be white, cream or black. The output is a little larger than the input."
    )
    parser.add_argument("--frame", choices=list(FRAMES), default="white",
                        help="Border colour: white (default), cream or black.")
    parser.add_argument("--border", type=float, default=5.0,
                        help="Side border width, as a percent of the picture width, 1-15. Default: 5.")
    parser.add_argument("--bottom", type=float, default=3.0,
                        help="Bottom border as a multiple of the side border, 1-4. Default: 3.")


def run(args):
    side = max(1.0, min(15.0, float(args.border))) / 100
    bottom = max(1.0, min(4.0, float(args.bottom))) * side
    color = FRAMES[args.frame]
    vf = (f"pad=w=iw*{1 + 2 * side:.4f}:h=ih+iw*{side + bottom:.4f}"
          f":x=iw*{side:.4f}:y=iw*{side:.4f}:color={color},"
          "scale=trunc(iw/2)*2:trunc(ih/2)*2")
    cmd = ["ffmpeg", "-hide_banner", "-i", args.input,
           "-vf", vf,
           "-map", "0:v", "-c:v", "libx264", "-preset", "medium", "-crf", "18", "-pix_fmt", "yuv420p",
           "-map", "0:a?", "-c:a", "copy", "-movflags", "+faststart"]
    if getattr(args, "force", False):
        cmd.insert(1, "-y")
    cmd.append(str(args.output))
    run_ffmpeg_with_progress(cmd, args.input, args.output)
