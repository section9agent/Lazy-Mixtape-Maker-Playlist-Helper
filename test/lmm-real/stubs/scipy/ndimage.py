def __getattr__(name):
    def f(*a, **k): raise RuntimeError("scipy stub: " + name)
    return f
def maximum_filter1d(*a, **k): raise RuntimeError("stub")
def uniform_filter1d(*a, **k): raise RuntimeError("stub")
