// Songs on this computer: reading their tags, and finding the songs a phone session lists.
const fs = require('fs');
const path = require('path');
const { LOCAL_EXTS, extOf, bestMatch } = require('../shared/names');

const { spawnSync } = require('child_process');

let mm = null;
let ffmpegPath = null;
// Set once by main.js: used for the length of files the tag reader doesn't know (AVI videos, for one).
function setFfmpeg(p) {
  ffmpegPath = p || null;
}

function ffmpegDuration(file) {
  if (!ffmpegPath) return 0;
  try {
    const r = spawnSync(ffmpegPath, ['-hide_banner', '-nostdin', '-i', file], { encoding: 'utf8', timeout: 15000, windowsHide: true });
    const m = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(r.stderr || '');
    return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0;
  } catch (e) {
    return 0;
  }
}
async function musicMetadata() {
  if (!mm) mm = await import('music-metadata');
  return mm;
}

async function readTags(file) {
  const stat = fs.statSync(file);
  const info = { filename: path.basename(file), path: file, size: stat.size, title: '', artist: '', album: '', duration: 0 };
  try {
    const { parseFile } = await musicMetadata();
    const meta = await parseFile(file, { duration: true, skipCovers: true });
    info.title = meta.common.title || '';
    info.artist = meta.common.artist || (meta.common.artists || []).join(', ') || '';
    info.album = meta.common.album || '';
    info.duration = Number(meta.format.duration) || 0;
  } catch (e) {
    // no readable tags: fall back to the file name
  }
  if (!info.duration) info.duration = ffmpegDuration(file);
  if (!info.title) {
    const base = info.filename.replace(/\.[^.]+$/, '').replace(/^\d{1,3}\s*[-._)]\s*/, '');
    const m = /^(.+?)\s+-\s+(.+)$/.exec(base);
    if (m) {
      info.artist = info.artist || m[1].trim();
      info.title = m[2].trim();
    } else info.title = base;
  }
  return info;
}

function localTrack(info) {
  return {
    source: 'local', path: info.path, filename: info.filename, size: info.size,
    title: info.title, artist: info.artist, album: info.album, duration: info.duration,
  };
}

// Every music file in the folders (subfolders too), skipping hidden folders.
function listMusic(dirs, limit = 50000) {
  const out = [];
  const stack = [...dirs].filter((d) => d && fs.existsSync(d));
  while (stack.length && out.length < limit) {
    const d = stack.pop();
    let items;
    try {
      items = fs.readdirSync(d, { withFileTypes: true });
    } catch (e) {
      continue;
    }
    for (const it of items) {
      if (it.name.startsWith('.')) continue;
      const p = path.join(d, it.name);
      if (it.isDirectory()) stack.push(p);
      else if (it.isFile() && LOCAL_EXTS.includes(extOf(it.name))) out.push(p);
    }
  }
  return out.sort();
}

class Library {
  constructor(cacheFile) {
    this.cacheFile = cacheFile;
    this.cache = {};
    try {
      this.cache = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
    } catch (e) {
      this.cache = {};
    }
  }

  _save() {
    try {
      fs.mkdirSync(path.dirname(this.cacheFile), { recursive: true });
      fs.writeFileSync(this.cacheFile, JSON.stringify(this.cache));
    } catch (e) {
      // the cache is only a speed-up
    }
  }

  async info(file) {
    const st = fs.statSync(file);
    const key = file;
    const hit = this.cache[key];
    if (hit && hit.size === st.size && hit.mtime === st.mtimeMs) return hit.info;
    const info = await readTags(file);
    this.cache[key] = { size: st.size, mtime: st.mtimeMs, info };
    return info;
  }

  // Find each phone ("device") song in the music folders. Returns { found: {id: localTrack}, missing: [ids] }.
  async matchDevice(tracks, dirs, onProgress) {
    const want = tracks.filter((t) => t.source === 'device');
    const result = { found: {}, missing: [] };
    if (!want.length) return result;
    const files = listMusic(dirs);
    const infos = [];
    for (let i = 0; i < files.length; i++) {
      try {
        infos.push(await this.info(files[i]));
      } catch (e) {
        // unreadable file: skip it
      }
      if (onProgress && i % 50 === 0) onProgress(i / files.length);
    }
    this._save();
    for (const t of want) {
      // Same file name and size is as good as a fingerprint for a song copied from the PC to the phone.
      const exact = infos.find((c) => t.filename && c.filename === t.filename && (!t.size || c.size === t.size));
      const hit = exact ? { candidate: exact } : bestMatch(t, infos);
      if (hit) result.found[t.id] = { ...localTrack(hit.candidate), id: t.id };
      else result.missing.push(t.id);
    }
    return result;
  }
}

module.exports = { Library, readTags, localTrack, listMusic, setFfmpeg };
