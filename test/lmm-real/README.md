# Tests against Lazy Mixtape Maker's real code

`test/projectedit.test.js` runs these when `LMM_SRC` points to a copy of the lazy-mixtape-maker source
(the folder that holds `lazy_mixtape_maker/`). They use LMM's real session, plan and command-line code; only
the audio analysis is faked (tempo, key and length come from the test files' names), so no audio libraries
are needed. `stubs/` stands in for soundfile and scipy, which that code imports but these tests never call.

- `make_session.py <folder>` makes a project the way LMM does, with hand edits on some tracks.
- `fake_lmm.py` is LMM's command line (`edit`, `show`...) with the faked analysis.
- `check.py <before.lmm> <after.lmm> <expected order json>` opens the result with LMM and checks what stayed.
