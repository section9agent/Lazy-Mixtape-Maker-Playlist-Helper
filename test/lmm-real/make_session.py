"""Makes a real Lazy Mixtape Maker project with LMM's own code (plan_mix, edit operations, save_session),
then hand edits like a user would make in the app. Usage: make_session.py <folder>"""
import os, sys, json
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import fakeanalysis
from lazy_mixtape_maker import plan as P
from lazy_mixtape_maker.session import Session, save_session

root = Path(sys.argv[1]); proj = root / "Friday Mix"; songs = proj / "songs"
songs.mkdir(parents=True, exist_ok=True)
specs = [("Neon Arcade - Night Drive", 118, 8, "B", 210), ("Synth Ghost - Chrome Heart", 120, 9, "B", 190),
         ("Vapor Lane - Mall Lights", 122, 9, "A", 240), ("Laser Kid - Gridrunner", 124, 10, "B", 200),
         ("Pink Static - Satellite Love", 126, 10, "A", 220), ("Ohm Tape - Blue Hour", 128, 11, "B", 205)]
files = []
for i, (n, bpm, c, ab, d) in enumerate(specs):
    f = songs / f"{n} [{bpm}bpm {c}{ab} {d}s].mp3"
    f.write_bytes(os.urandom(300_000 + i * 1000))
    files.append(f)
lib = {}
paths = {}
for f in files:
    an = fakeanalysis.fake(f); lib[an.id] = an; paths[an.id] = str(f.resolve())
lib[list(lib)[2]].key_confidence = float("nan")            # Python writes NaN into the JSON
plan = P.plan_mix(lib, list(lib), P.MixSettings(order="given"))
t = plan.tracks
P.set_track_bounds(plan, lib, 1, 20.0, 170.0)               # hand-set start/end on track 2
P.set_transition(plan, lib, 2, "crossfade", 16)             # picked blend between tracks 3 and 4
e = P.add_effect(plan, 3, "echo", "end", -6.0, 3.0, {"feedback": 0.6})   # own effect on track 4
P.set_no_vocals(plan, lib, 4, True)                         # track 5 without vocals
s = Session(library=lib, plan=plan, paths=paths, name="Friday Mix")
s.extra = {"video": {"mode": "per_song", "assignments": {x.uid: f"shader-{i}" for i, x in enumerate(t)},
                     "transitions": {t[3].uid: {"kind": "glitch"}}},
           "songinfo": {"info": {t[0].song_id: {"cover": "c1"}}, "covers": {"c1": "AAAA"}}}
s.export = {"format": "mp3", "bitrate": 320}
save_session(s, proj / "Friday Mix.lmm")
print(proj / "Friday Mix.lmm")
