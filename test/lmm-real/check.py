"""Opens a project the helper changed with Lazy Mixtape Maker's own code and checks it.

check.py <before.lmm> <after.lmm> <order.json>
order.json: the expected tracks in order, each {"uid": "..."} for a track that was already there or
{"new": "<song file path>"} for an added song. Prints OK or raises."""
import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))
import fakeanalysis  # noqa: E402  (puts LMM on the path)
from lazy_mixtape_maker import plan as P  # noqa: E402
from lazy_mixtape_maker.session import load_session  # noqa: E402

before_f, after_f, order_f = sys.argv[1:4]
order = json.loads(Path(order_f).read_text())
before = load_session(before_f)
after = load_session(after_f)               # LMM can open it
raw_after = json.loads(Path(after_f).read_text())
raw_before = json.loads(Path(before_f).read_text())

# 1) the tracks, in the new order
assert len(after.plan.tracks) == len(order), (len(after.plan.tracks), len(order))
for t, want in zip(after.plan.tracks, order):
    if "uid" in want:
        assert t.uid == want["uid"], (t.uid, want)
    else:
        an = fakeanalysis.fake(want["new"])
        assert t.song_id == an.id, ("new song", want)
        assert after.paths.get(t.song_id), "new song has no file"

# 2) hand edits on the tracks that stayed
old = {t.uid: t for t in before.plan.tracks}
for t in after.plan.tracks:
    o = old.get(t.uid)
    if not o:
        continue
    if not o.auto_bounds:
        assert (t.src_start, t.src_end, t.auto_bounds) == (o.src_start, o.src_end, False), ("bounds", t.uid)
    mine_o = [e for e in o.effects if not e.auto]
    mine_t = [e for e in t.effects if not e.auto]
    assert [vars(e) for e in mine_o] == [vars(e) for e in mine_t], ("own effects", t.uid)
    assert t.no_vocals == o.no_vocals, ("no vocals", t.uid)

pairs = {(a.uid, b.uid) for a, b in zip(after.plan.tracks, after.plan.tracks[1:])}
now = {(x.from_uid, x.to_uid): x for x in after.plan.transitions}
for x in before.plan.transitions:
    if not x.auto and (x.from_uid, x.to_uid) in pairs:
        y = now[(x.from_uid, x.to_uid)]
        assert (y.type, y.overlap_beats, y.auto, y.fx) == (x.type, x.overlap_beats, False, x.fx), ("transition", x)

# 3) video settings, covers, export settings and song locations
assert raw_after["extra"] == raw_before["extra"], "extra changed"
assert raw_after["export"] == raw_before["export"], "export changed"
for s in raw_after["songs"]:
    assert s["relpath"], ("song lost its location", s.get("title"))

# 4) the same as Lazy Mixtape Maker itself makes from that order: its own add (song at the end), then the
#    tracks in the new order and its own recompute (what "move" / "remove" / "replan" do)
ref = load_session(before_f)
lib = ref.library
added = []
for w in order:
    if "new" in w:
        an = fakeanalysis.fake(w["new"])
        lib[an.id] = an
        added.append(P.add_track(ref.plan, lib, an.id))
remap = dict(zip((t.uid for t in added), (t.uid for t, w in zip(after.plan.tracks, order) if "new" in w)))
for t in added:
    t.uid = remap[t.uid]
for x in ref.plan.transitions:
    x.from_uid, x.to_uid = remap.get(x.from_uid, x.from_uid), remap.get(x.to_uid, x.to_uid)
by = {t.uid: t for t in ref.plan.tracks}
ref.plan.tracks = [by[t.uid] for t in after.plan.tracks]
P.recompute(ref.plan, lib)


def norm(plan):
    d = plan.to_dict()
    for t in d["tracks"]:
        for e in t["effects"]:
            if e["auto"]:
                e.pop("id")          # the AI's effects get new random ids every time
    return d


assert norm(ref.plan) == norm(after.plan), "differs from what Lazy Mixtape Maker makes itself"
print("OK")
