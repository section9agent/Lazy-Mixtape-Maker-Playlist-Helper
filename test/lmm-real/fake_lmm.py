"""Runs Lazy Mixtape Maker's real command line (lazy_mixtape_maker/cli.py) with only the audio analysis faked."""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent))
import fakeanalysis
from lazy_mixtape_maker import engine, cli

def analyze_library(files, progress=None, cache_dir=None, force=False):
    lib, paths = {}, {}
    for f in files:
        an = fakeanalysis.fake(f); lib[an.id] = an; paths[an.id] = str(Path(f).resolve())
    return lib, paths, {}
engine.analyze_library = analyze_library
if __name__ == "__main__":
    cli.main(sys.argv[1:])
