"""Writes shared/lmmbuiltins.js: the visuals that come with Lazy Mixtape Maker, read from its own source.

    python3 scripts/lmm-builtins.py /path/to/lazy-mixtape-maker

The helper can't run Lazy Mixtape Maker's Python, so it carries this list: the built-in Shadertoy visuals (with
their code, so the helper can preview them), the featured MilkDrop presets and the Jaguar CD effects (names and
ids only: those are drawn by Lazy Mixtape Maker's own engines). Run it again when Lazy Mixtape Maker gets new
built-in visuals."""
import json
import sys
from pathlib import Path

lmm = Path(sys.argv[1] if len(sys.argv) > 1 else "../lazy-mixtape-maker").resolve()
sys.path.insert(0, str(lmm))

from lazy_mixtape_maker import __version__, jaguar, milkdrop, visuals  # noqa: E402

out = []
for sh in visuals.BUILTIN.values():
    out.append({"id": sh.id, "name": sh.name, "kind": "shadertoy", "energy": sh.energy, "author": sh.author,
                "source": sh.source, "passes": sh.passes})
for it in milkdrop.featured():
    out.append({"id": it["id"], "name": it["name"], "kind": "milkdrop", "energy": it.get("energy", "mid"),
                "author": it.get("author", ""), "category": it.get("category", "")})
for b in range(1, jaguar.BANKS + 1):
    for e in range(1, jaguar.EFFECTS + 1):
        out.append({"id": f"vlm:{b}-{e}", "name": jaguar.effect_name(b, e), "kind": "jaguar",
                    "energy": visuals._VLM_ENERGY[b], "author": "Jeff Minter", "category": f"Bank {b}"})

dest = Path(__file__).resolve().parent.parent / "shared" / "lmmbuiltins.js"
dest.write_text(
    "// The visuals that come with Lazy Mixtape Maker " + __version__ + ", made by scripts/lmm-builtins.py from its source.\n"
    "// Don't edit by hand: run the script again when Lazy Mixtape Maker gets new built-in visuals.\n"
    "(function (root, list) {\n"
    "  if (typeof module === 'object' && module.exports) module.exports = list;\n"
    "  else root.LmmBuiltinVisuals = list;\n"
    "})(typeof self !== 'undefined' ? self : this, " + json.dumps(out, indent=1, ensure_ascii=False) + ");\n",
    encoding="utf-8")
print(f"{len(out)} visuals -> {dest}")
