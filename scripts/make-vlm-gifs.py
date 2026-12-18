"""Short looping GIFs of each Jaguar CD VLM effect, made by Lazy Mixtape Maker's own engine (jaguar.VLMPlayer)
playing the same made-up dance track its thumbnail tool uses.
  LMM_JAGUAR_LIB=... python make_vlm_gifs.py <lmm repo> <out dir> [W H FPS SECONDS COLORS] [bank-effect ...]"""
import subprocess, sys, tempfile
from pathlib import Path
import numpy as np
from PIL import Image

lmm, out = Path(sys.argv[1]), Path(sys.argv[2])
W, H, FPS, SECS, COLORS = int(sys.argv[3]), int(sys.argv[4]), float(sys.argv[5]), float(sys.argv[6]), int(sys.argv[7])
only = sys.argv[8:]
sys.path.insert(0, str(lmm)); sys.path.insert(0, str(lmm / 'tools'))
from lazy_mixtape_maker import jaguar
import make_vlm_thumbs as T

music = T.track(14.0)
fn = lambda a, c: music[max(0, int(a * T.SR)):max(0, int(c * T.SR))]
out.mkdir(parents=True, exist_ok=True)
p = jaguar.VLMPlayer()
try:
    for b in range(1, jaguar.BANKS + 1):
        for e in range(1, jaguar.EFFECTS + 1):
            if only and f"{b}-{e}" not in only:
                continue
            p.key = None
            # start where its thumbnail tool found it liveliest
            best, start = -1.0, 4.0
            for at in (4.0, 5.5, 7.0):
                s = T.liveliness(p.show(b, e, at, fn))
                if s > best: best, start = s, at
            p.key = None
            n = int(round(SECS * FPS))
            with tempfile.TemporaryDirectory() as td:
                for k in range(n):
                    pic = p.show(b, e, start + k / FPS, fn)
                    Image.fromarray(pic).resize((W, H), Image.Resampling.LANCZOS).save(f"{td}/{k:04d}.png")
                f = out / f"{b}-{e}.gif"
                subprocess.run(['ffmpeg', '-v', 'error', '-y', '-framerate', str(FPS), '-i', f'{td}/%04d.png',
                    '-filter_complex', f'split[a][b];[a]palettegen=max_colors={COLORS}:stats_mode=full[p];[b][p]paletteuse=dither=none:diff_mode=rectangle',
                    '-loop', '0', str(f)], check=True)
            print(f"{b}-{e} {f.stat().st_size // 1024} KB", flush=True)
finally:
    p.close()
