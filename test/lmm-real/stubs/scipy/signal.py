def __getattr__(name):
    def f(*a, **k): raise RuntimeError("scipy stub: " + name)
    return f
