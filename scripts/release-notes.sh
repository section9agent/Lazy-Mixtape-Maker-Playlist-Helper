#!/bin/sh
# The notes for a new draft release: the newest version's section of RELEASE-NOTES.md, plus the sections of any
# versions after the last published release (drafts that were never published), and nothing older.
# Usage: scripts/release-notes.sh <last published version, like 0.8.1 or v0.8.1, or empty> > notes.md
LAST=$(printf '%s' "$1" | sed 's/^v//')
awk -v last="$LAST" '
  function newer(a, b,   x, y, i, n) {   # is version a newer than b?
    n = split(a, x, "."); split(b, y, ".")
    for (i = 1; i <= 3; i++) { if ((x[i] + 0) > (y[i] + 0)) return 1; if ((x[i] + 0) < (y[i] + 0)) return 0 }
    return 0
  }
  /^## / {
    n++
    v = $NF
    if (n > 1 && (last == "" || !newer(v, last))) exit
  }
  n >= 1 { print }
' RELEASE-NOTES.md
