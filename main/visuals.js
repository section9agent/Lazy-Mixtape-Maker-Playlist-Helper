// The visuals you added to Lazy Mixtape Maker, read straight from where it keeps them (lazy_mixtape_maker/visuals.py):
//   <its data folder>/shaders/<id>.json, or shaders/<the visual's name>/<id>.json for a visual with its own files
//   (pictures and clips it reads sit beside it); other pictures and clips in <its data folder>/media.
// Its data folder: LMM_DATA_DIR if set, else %APPDATA%\LazyMixtapeMaker (Windows),
// ~/Library/Application Support/LazyMixtapeMaker (Mac), $XDG_DATA_HOME or ~/.local/share/LazyMixtapeMaker (Linux).
// The helper only reads it; Lazy Mixtape Maker adds a visual a mix brings along to its library itself.
const fs = require('fs');
const path = require('path');
const os = require('os');
const Visuals = require('../shared/visuals');

const MILK_TEX = ['.jpg', '.jpeg', '.png', '.bmp', '.tga', '.dds'];
const EMBED_MAX = 20 << 20;          // Lazy Mixtape Maker leaves files of 20 MB or more out of a mix
const PACK_FILE_MAX = 4 << 20;       // a picture or clip carried in a pack for the phone's previews
const PACK_TOTAL_MAX = 40 << 20;

function dataDir(env = process.env, platform = process.platform, home = os.homedir()) {
  if (env.LMM_DATA_DIR) return env.LMM_DATA_DIR;
  if (platform === 'win32') return path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'LazyMixtapeMaker');
  if (platform === 'darwin') return path.join(home, 'Library', 'Application Support', 'LazyMixtapeMaker');
  return path.join(env.XDG_DATA_HOME || path.join(home, '.local', 'share'), 'LazyMixtapeMaker');
}

function isFile(p) {
  try {
    return fs.statSync(p).isFile();
  } catch (e) {
    return false;
  }
}

function sizeOf(p) {
  try {
    return fs.statSync(p).size;
  } catch (e) {
    return 0;
  }
}

class Library {
  constructor(dir = dataDir()) {
    this.dir = dir;
    this.folder = path.join(dir, 'shaders');
    this.shaders = [];
    this.where = new Map();   // id -> the .json file
    this.reload();
  }

  reload() {
    this.shaders = [];
    this.where = new Map();
    let entries = [];
    try {
      entries = fs.readdirSync(this.folder, { withFileTypes: true });
    } catch (e) {
      return this;
    }
    const files = [];
    for (const e of entries) {
      const p = path.join(this.folder, e.name);
      if (e.isFile() && e.name.endsWith('.json')) files.push(p);
      else if (e.isDirectory()) {
        try {
          for (const f of fs.readdirSync(p)) if (f.endsWith('.json')) files.push(path.join(p, f));
        } catch (err) { /* a folder it can't read */ }
      }
    }
    for (const f of files.sort()) {
      try {
        const sh = Visuals.cleanShader(JSON.parse(fs.readFileSync(f, 'utf8')));
        if (!sh || Visuals.isBuiltinId(sh.id)) continue;
        if (!this.where.has(sh.id)) this.shaders.push(sh);
        this.where.set(sh.id, f);
      } catch (e) { /* one bad file must not hide the rest */ }
    }
    this.shaders.sort((a, b) => String(a.added).localeCompare(String(b.added)));
    return this;
  }

  get found() {
    return fs.existsSync(this.dir);
  }

  get(id) {
    return this.shaders.find((s) => s.id === id) || null;
  }

  // The file behind a "texture:<name>" / "video:<name>" input, the way Lazy Mixtape Maker looks for it.
  mediaPath(name) {
    if (!name) return null;
    if (path.isAbsolute(name)) return isFile(name) ? name : null;
    const base = Visuals.baseName(name);
    if (!base || base === '.' || base === '..') return null;
    try {
      for (const e of fs.readdirSync(this.folder, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
        if (!e.isDirectory()) continue;
        const c = path.join(this.folder, e.name, base);
        if (isFile(c)) return c;
      }
    } catch (e) { /* no shaders folder */ }
    const p = path.join(this.dir, 'media', base);
    return isFile(p) ? p : null;
  }

  // The pictures a MilkDrop preset of yours keeps in its own folder.
  milkFiles(sh) {
    const f = this.where.get(sh.id);
    if (!f || sh.kind !== 'milkdrop' || path.dirname(f) === this.folder) return {};
    const out = {};
    try {
      for (const n of fs.readdirSync(path.dirname(f))) {
        const p = path.join(path.dirname(f), n);
        if (isFile(p) && MILK_TEX.includes(path.extname(n).toLowerCase())) out[n] = p;
      }
    } catch (e) { /* gone */ }
    return out;
  }

  // For a mix (.lmm extra.shaders), a session or a pack: the visuals of yours these ids name, with their pictures
  // and clips, exactly as Lazy Mixtape Maker's export_used makes them. `known` holds visuals a session brought along
  // (from the phone or another computer); those are used when this computer's library doesn't have them.
  embed(ids, known = {}) {
    const out = {};
    for (const id of new Set(ids)) {
      if (!id || id.startsWith('@') || Visuals.isBuiltinId(id)) continue;
      const sh = this.get(id);
      if (!sh) {
        const k = known && known[id] && Visuals.cleanShader({ ...known[id], id });
        if (k) out[id] = k;
        continue;
      }
      const { _media, _milk_files, ...d } = sh;
      const media = {};
      for (const m of Visuals.mediaInputs(sh)) {
        if (media[m.name]) continue;
        const f = this.mediaPath(m.name);
        if (f && sizeOf(f) < EMBED_MAX) media[m.name] = fs.readFileSync(f).toString('base64');
        else if (known && known[id] && known[id]._media && known[id]._media[m.name]) media[m.name] = known[id]._media[m.name];
      }
      if (Object.keys(media).length) d._media = media;
      const milk = {};
      for (const [n, f] of Object.entries(this.milkFiles(sh))) if (sizeOf(f) < EMBED_MAX) milk[n] = fs.readFileSync(f).toString('base64');
      if (Object.keys(milk).length) d._milk_files = milk;
      out[id] = d;
    }
    return out;
  }

  // Your whole library for the phone, in Lazy Mixtape Maker's own backup format (.lmmshaders), so the phone knows
  // which visuals you have. Small pictures and clips come along for its previews; big ones stay behind (the
  // visuals a mix actually uses carry all their files in the session anyway).
  packBackup() {
    const media = {};
    let total = 0;
    for (const sh of this.shaders) {
      for (const m of Visuals.mediaInputs(sh)) {
        if (media[m.name]) continue;
        const f = this.mediaPath(m.name);
        const n = f ? sizeOf(f) : 0;
        if (!f || n > PACK_FILE_MAX || total + n > PACK_TOTAL_MAX) continue;
        media[m.name] = fs.readFileSync(f).toString('base64');
        total += n;
      }
    }
    return Visuals.makeBackup(this.shaders.map(({ _media, _milk_files, ...s }) => s), media);
  }
}

// Lazy Mixtape Maker keeps a still picture of each Jaguar CD effect (assets/jaguar/thumbs/<bank>-<effect>.png). The
// helper shows those for "vlm:" visuals when it can find them beside Lazy Mixtape Maker.
function findVlmThumbs(lmmPath) {
  if (!lmmPath) return null;
  let base = lmmPath;
  try {
    if (!fs.statSync(base).isDirectory()) base = path.dirname(base);
  } catch (e) {
    return null;
  }
  const tail = path.join('lazy_mixtape_maker', 'assets', 'jaguar', 'thumbs');
  const tries = [];
  for (let d = base, i = 0; i < 3; i++, d = path.dirname(d)) {
    tries.push(path.join(d, tail), path.join(d, '_internal', tail), path.join(d, 'Contents', 'Resources', tail),
      path.join(d, 'Contents', 'Frameworks', tail), path.join(d, 'Resources', tail), path.join(d, 'assets', 'jaguar', 'thumbs'));
  }
  return tries.find((t) => isFile(path.join(t, '1-1.png'))) || null;
}

function vlmThumb(dir, id) {
  const m = /^vlm:(\d{1,2})-(\d{1,2})$/.exec(String(id));
  if (!dir || !m) return null;
  const f = path.join(dir, `${Number(m[1])}-${Number(m[2])}.png`);
  return isFile(f) ? f : null;
}

module.exports = { dataDir, Library, findVlmThumbs, vlmThumb, EMBED_MAX };
