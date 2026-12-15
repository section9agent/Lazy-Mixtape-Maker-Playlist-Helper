"""Deterministic stand-in for LMM's audio analysis: tempo/key/length from the test file's name
(e.g. 'Artist - Title [124bpm 5A 200s].mp3'). Everything else is LMM's real code."""
import os, re, sys
from pathlib import Path
LMM = os.environ.get("LMM_SRC", str(Path(__file__).resolve().parents[3] / "lazy-mixtape-maker"))
sys.path[:0] = [str(Path(__file__).parent / "stubs"), LMM]
from lazy_mixtape_maker import audio_io
from lazy_mixtape_maker.analysis import SongAnalysis, Section

def fake(f):
    f = Path(f)
    m = re.search(r"\[(\d+)bpm (\d+)([AB]) (\d+)s\]", f.name)
    bpm, cam, ab, dur = (float(m[1]), int(m[2]), m[3], float(m[4])) if m else (120.0, 8, "B", 180.0)
    stem = f.stem.split(" [")[0]
    artist, _, title = stem.partition(" - ")
    bp = 60.0 / bpm
    secs = [Section(**s) for s in []]
    return SongAnalysis(id=audio_io.file_id(f), path=str(f.resolve()), title=title or stem, artist=artist if title else "",
        duration=dur, bpm=bpm, beat_period=bp, grid_origin=0.1, key_tonic=(cam * 7) % 12, key_mode="minor" if ab == "A" else "major",
        key_name="x", camelot=f"{cam}{ab}", key_confidence=0.8, audio_start=0.1, audio_end=dur - 0.5, loudness_lufs=-10.0,
        sections=secs, bar_energy=[0.5] * int(dur / (4 * bp)), bar_energy_origin=0.1, wave=[50] * int(dur * 10))
