# stand-in for testing Lazy Mixtape Maker's session/plan code without audio libraries
def info(*a, **k): raise RuntimeError("soundfile stub")
def read(*a, **k): raise RuntimeError("soundfile stub")
