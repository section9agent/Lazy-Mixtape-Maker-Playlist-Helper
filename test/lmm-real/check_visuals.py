"""Reads the visuals the helper wrote into a project with Lazy Mixtape Maker's own code: the video settings,
the shaders that came inside the project (import_embedded, as LMM does when it opens one) and the visual LMM
then picks for each song.

check_visuals.py <project.lmm> <expect.json> <empty data folder>
expect.json: {"<track uid>": "<shader id>" | "@clip:<path>" | null (LMM chooses)}
Prints OK or raises."""
import json
import os
import sys
from pathlib import Path

proj, expect_f, data = sys.argv[1:4]
os.environ["LMM_DATA_DIR"] = data          # LMM's own data folder for this check only
sys.path.insert(0, str(Path(__file__).parent))
import fakeanalysis  # noqa: E402,F401  (puts LMM on the path)
from lazy_mixtape_maker import video  # noqa: E402
from lazy_mixtape_maker.session import load_session  # noqa: E402
from lazy_mixtape_maker.visuals import ShaderLibrary, media_dir  # noqa: E402

s = load_session(proj)
lib = ShaderLibrary()
vs = video.restore_from_session(s, lib)
assert vs.mode == "per_song", vs.mode
want = json.loads(Path(expect_f).read_text())
picked = dict(zip([t.uid for t in s.plan.tracks], video.resolve_assignments(s.plan, s.library, vs, lib)))
for uid, w in want.items():
    if w is None:
        assert uid not in vs.assignments, ("LMM should choose", uid, vs.assignments.get(uid))
        continue
    assert picked[uid] == w, ("visual", uid, picked[uid], w)
    if w.startswith("@clip:"):
        assert Path(w[6:]).is_file(), ("clip missing", w)
        assert vs.clips.get(uid) == w[6:], ("remembered clip", uid, vs.clips.get(uid))
    elif not w.startswith("builtin:"):
        sh = lib.get(w)
        assert sh is not None and sh.id == w, ("own shader not imported", w)
        for _p, _c, _t, name in sh.media_inputs():
            assert (media_dir() / Path(name).name).is_file(), ("shader picture not unpacked", name)
print("OK")
