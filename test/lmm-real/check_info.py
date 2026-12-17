"""Reads song info the helper wrote into a project with Lazy Mixtape Maker's own code.

check_info.py <project.lmm> <expect.json>
expect.json: {"<song id>": {"title", "artist", "cover": null | "" | "picture", "no_vocals": bool}}
Prints OK or raises."""
import base64
import io
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import fakeanalysis  # noqa: E402,F401  (puts LMM on the path)
from lazy_mixtape_maker import songinfo  # noqa: E402
from lazy_mixtape_maker.session import load_session  # noqa: E402

proj, expect_f = sys.argv[1:3]
s = load_session(proj)
want = json.loads(Path(expect_f).read_text())
for sid, w in want.items():
    an = s.library[sid]
    assert an.title == w["title"], ("title", sid, an.title)
    assert an.artist == w["artist"], ("artist", sid, an.artist)
    state = songinfo.custom_cover_state(s.extra, sid)
    if w["cover"] == "picture":
        assert state, ("cover", sid, state)
        path = songinfo.cover_file(s.extra, state, Path(proj).parent)
        from PIL import Image
        im = Image.open(path)
        assert im.format == "JPEG" and max(im.size) <= 600, (im.format, im.size)
    else:
        assert state == w["cover"], ("cover", sid, state)
    nv = [t.no_vocals for t in s.plan.tracks if t.song_id == sid]
    assert nv and all(v == w["no_vocals"] for v in nv), ("no vocals", sid, nv)
before = dict(s.extra.get("covers", {}))
songinfo.prune(s.extra)
assert s.extra.get("covers", {}) == before, "the project kept pictures nothing uses"
print("OK")
