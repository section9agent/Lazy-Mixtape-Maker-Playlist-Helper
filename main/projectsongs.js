// Finds the file a Lazy Mixtape Maker project uses for one of its songs, the way Lazy Mixtape Maker itself does.
//
// A project (.lmm) keeps, for each song, its file name, its path relative to the project ("relpath", or a full
// path when the song was on another drive) and its size. The song's id is a fingerprint of the file itself
// (lazy_mixtape_maker/audio_io.py file_id): sha1 of the size, the first 128 KB, 64 KB from the middle and the last
// 128 KB. So when the saved path doesn't lead to the file (the project came from another computer, the drive
// letter changed, or the copy in the songs folder got another name), the songs beside the project are searched
// for the same fingerprint, just as Lazy Mixtape Maker does when it opens the project.
const fs = require('fs');
const crypto = require('crypto');
const path = require('path');
const LP = require('../shared/lmmproject');

const AUDIO_EXTS = new Set(['.mp3', '.wav', '.flac', '.m4a', '.mp4', '.mkv', '.mov', '.webm', '.avi', '.m4v']);
const SKIP_DIRS = new Set(['exports', 'mashups', 'stems', 'clips', 'node_modules']);
const MAX_FILES = 20000;
const MAX_DEPTH = 4;

function fileId(file) {
  const size = fs.statSync(file).size;
  const h = crypto.createHash('sha1');
  h.update(String(size));
  const fd = fs.openSync(file, 'r');
  try {
    const read = (pos, len) => {
      const b = Buffer.alloc(len);
      const n = fs.readSync(fd, b, 0, len, pos);
      return b.subarray(0, n);
    };
    h.update(read(0, 131072));
    if (size > 262144) {
      h.update(read(Math.floor(size / 2), 65536));
      h.update(read(Math.max(0, size - 131072), 131072));
    }
  } finally {
    fs.closeSync(fd);
  }
  return h.digest('hex').slice(0, 20);
}

function isFile(f) {
  try {
    return fs.statSync(f).isFile();
  } catch (e) {
    return false;
  }
}

// The project, read once until it changes.
const docs = new Map();
function readDoc(projectFile) {
  const st = fs.statSync(projectFile);
  const hit = docs.get(projectFile);
  if (hit && hit.mtime === st.mtimeMs && hit.size === st.size) return hit.doc;
  const doc = LP.parse(fs.readFileSync(projectFile, 'utf8'));
  docs.set(projectFile, { doc, mtime: st.mtimeMs, size: st.size });
  return doc;
}

// The audio and video files in and below the project's folder (its songs folder first), by size.
const indexes = new Map();
function folderIndex(base) {
  const hit = indexes.get(base);
  if (hit && Date.now() - hit.at < 60000) return hit;
  const bySize = new Map();
  let count = 0;
  const walk = (dir, depth) => {
    let list;
    try {
      list = fs.readdirSync(dir, { withFileTypes: true });
    } catch (e) {
      return;
    }
    // the songs folder before anything else
    list.sort((a, b) => (b.name.toLowerCase() === 'songs') - (a.name.toLowerCase() === 'songs'));
    for (const e of list) {
      if (count >= MAX_FILES) return;
      const f = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (depth < MAX_DEPTH && !e.name.startsWith('.') && !SKIP_DIRS.has(e.name.toLowerCase())) walk(f, depth + 1);
      } else if (AUDIO_EXTS.has(path.extname(e.name).toLowerCase())) {
        let size = -1;
        try {
          size = fs.statSync(f).size;
        } catch (err) {
          continue;
        }
        count++;
        if (!bySize.has(size)) bySize.set(size, []);
        bySize.get(size).push(f);
      }
    }
  };
  walk(base, 0);
  const idx = { at: Date.now(), bySize, ids: new Map() };
  indexes.set(base, idx);
  return idx;
}

// (by the file's size and age too, so a file replaced since isn't taken for the old one)
function idOf(idx, f) {
  return idAt(f);
}

// Where a saved path points, whichever way its slashes go. A full path from another kind of computer (C:/... on
// a Mac, say) can't be followed, so it's only tried as it is.
function fromSaved(base, p) {
  if (!p) return '';
  const s = String(p).replace(/\\/g, '/');
  if (/^[A-Za-z]:\//.test(s) && path.sep === '/') return s;
  return path.resolve(base, s.split('/').join(path.sep));
}

// A file's fingerprint, remembered while the file stays the same size and age.
const seen = new Map();
function idAt(f) {
  try {
    const st = fs.statSync(f);
    const hit = seen.get(f);
    if (hit && hit.mtime === st.mtimeMs && hit.size === st.size) return hit.id;
    const id = fileId(f);
    seen.set(f, { mtime: st.mtimeMs, size: st.size, id });
    return id;
  } catch (e) {
    return '';
  }
}

// Returns { file, tried, song, other }: file is '' when nothing was found; tried lists the places looked at; other
// lists files that were where the song should be but are a different song.
//
// Like Lazy Mixtape Maker (session.py relink), a file at the saved place only counts when its fingerprint is the
// song's: a file there can be another song by now (songs renamed or renumbered, a folder copied over another).
// Before 0.8.2 the helper took whatever file had the saved name, so a renumbered folder gave each song the file
// (and the cover, and the sound) of its neighbour.
function find(projectFile, songId) {
  const base = path.dirname(projectFile);
  const doc = readDoc(projectFile);
  const song = (doc.songs || []).find((s) => String(s.id) === String(songId)) || null;
  const tried = [];
  const other = [];
  if (!song) return { file: '', tried, song: null, other };
  // (a song id that isn't a fingerprint can't be checked, so the saved place is taken as it is)
  const checkable = /^[0-9a-f]{20}$/.test(String(songId));
  const name = String(song.filename || '').split(/[\\/]/).pop();
  const direct = [song.path, fromSaved(base, song.relpath), name && path.join(base, 'songs', name), name && path.join(base, name)];
  for (const f of direct) {
    if (!f || tried.includes(f)) continue;
    tried.push(f);
    if (!isFile(f)) continue;
    if (!checkable || idAt(f) === String(songId)) return { file: f, tried, song, other };
    other.push(f);
  }
  // the same file under another name or in another folder: by its fingerprint, like Lazy Mixtape Maker
  const idx = folderIndex(base);
  const size = Number(song.size) || 0;
  const pools = size > 0 && idx.bySize.has(size) ? [idx.bySize.get(size)] : [];
  if (!size) pools.push([...idx.bySize.values()].flat());
  for (const pool of pools) {
    const sorted = [...pool].sort((a, b) => (path.basename(b) === name) - (path.basename(a) === name));
    // (the list of files is kept for a minute, so one deleted since is passed over)
    for (const f of sorted) if (idOf(idx, f) === String(songId) && isFile(f)) return { file: f, tried, song, other };
  }
  indexes.delete(base);   // nothing: look again next time, in case files were added
  tried.push(`${path.join(base, 'songs')} (every song file in and below the project's folder, by its fingerprint)`);
  return { file: '', tried, song, other };
}

module.exports = { find, fileId, fromSaved };
