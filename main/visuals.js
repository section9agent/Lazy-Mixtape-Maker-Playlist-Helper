// The visuals you added to Lazy Mixtape Maker, read straight from where it keeps them (lazy_mixtape_maker/visuals.py):
//   <its data folder>/shaders/<id>.json, or shaders/<the visual's name>/<id>.json for a visual with its own files
//   (pictures and clips it reads sit beside it); other pictures and clips in <its data folder>/media.
// Its data folder: LMM_DATA_DIR if set, else %APPDATA%\LazyMixtapeMaker (Windows),
// ~/Library/Application Support/LazyMixtapeMaker (Mac), $XDG_DATA_HOME or ~/.local/share/LazyMixtapeMaker (Linux).
// The helper reads it, and adds the visuals you import with it (addShaders), laid out as Lazy Mixtape Maker does.
const fs = require('fs');
const path = require('path');
const os = require('os');
const Visuals = require('../shared/visuals');
const { sameCode } = require('../shared/shaderimport');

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

// The picture Lazy Mixtape Maker drew of a MilkDrop preset (lazy_mixtape_maker/thumbs.py), if it has drawn one: it
// keeps them in <its data folder>/thumbnails, named by a fingerprint of what decides the look. The helper uses that
// picture rather than drawing its own, because drawing one keeps the graphics chip busy (on a modest chip, the whole
// window can stop redrawing for a while). Only for presets: their look is just their text, so the name can be worked
// out exactly the way Lazy Mixtape Maker works it out (Python's json.dumps of the same list).
function pyStr(s) {
  return JSON.stringify(String(s)).replace(/[\u0080-\uffff]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, '0')}`);
}
function lmmPictureNames(kind, source) {
  const crypto = require('crypto');
  return [true, false].map((autoInput) => {
    const look = `[1, [256, 144], 4.0, ${pyStr(kind)}, ${pyStr(source)}, [], [], ${autoInput}]`;
    return `${crypto.createHash('sha1').update(look, 'utf8').digest('hex').slice(0, 24)}.jpg`;
  });
}

class Library {
  constructor(dir = dataDir()) {
    this.dir = dir;
    this.folder = path.join(dir, 'shaders');
    this.shaders = [];
    this.where = new Map();   // id -> the .json file
    this.reload();
  }

  // Lazy Mixtape Maker's own picture of one of your MilkDrop presets, as a data: URL, or '' when it hasn't drawn one.
  lmmPicture(id) {
    const f = this.where.get(String(id));
    if (!f) return '';
    let d;
    try {
      d = JSON.parse(fs.readFileSync(f, 'utf8'));
    } catch (e) {
      return '';
    }
    if (!d || d.kind !== 'milkdrop' || typeof d.source !== 'string' || (Array.isArray(d.passes) && d.passes.length)) return '';
    for (const n of lmmPictureNames(d.kind, d.source)) {
      const p = path.join(this.dir, 'thumbnails', n);
      try {
        const b = fs.readFileSync(p);
        if (b.length > 100 && b.length < 2_000_000) return `data:image/jpeg;base64,${b.toString('base64')}`;
      } catch (e) { /* not drawn yet */ }
    }
    return '';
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

  // Adds visuals (as a mix embeds them: fields plus _media / _milk_files, base64) to Lazy Mixtape Maker's own
  // library, the way it adds the ones a mix brings along (ShaderLibrary.import_embedded, _save, _attach_files):
  //   pictures and clips a Shadertoy visual reads go into <data>/media and beside the visual, which then gets a
  //   folder of its own (shaders/<its name>/<id>.json); a preset's pictures go in its folder too; a visual with
  //   no files of its own is shaders/<id>.json. Ids are kept, so a mix that names a visual still finds it.
  // A visual that's already there (same id, or the same code under another id) isn't added twice.
  // Returns [{ id, name, kind, status: 'added' | 'there' | 'same', as?: id of the copy already there }]
  addShaders(list) {
    this.reload();
    const out = [];
    const folderName = (sh) => {
      let name = (String(sh.name || '').replace(/[^A-Za-z0-9._ -]+/g, '').replace(/^[ .]+|[ .]+$/g, '') || 'Shader').slice(0, 60);
      const taken = new Set([...this.where.entries()].filter(([k, f]) => k !== sh.id && path.dirname(f) !== this.folder)
        .map(([, f]) => path.basename(path.dirname(f)).toLowerCase()));
      const other = path.join(this.folder, name);
      let clash = false;
      try {
        clash = fs.statSync(other).isDirectory() && !isFile(path.join(other, `${sh.id}.json`)) && fs.readdirSync(other).some((f) => f.endsWith('.json'));
      } catch (e) { /* not there */ }
      if (taken.has(name.toLowerCase()) || clash) name = `${name.slice(0, 50)} (${sh.id.slice(0, 4)})`;
      return path.join(this.folder, name);
    };
    for (const raw of list || []) {
      const sh = Visuals.cleanShader(raw);
      if (!sh || Visuals.isBuiltinId(sh.id)) continue;
      const info = { id: sh.id, name: sh.name, kind: sh.kind };
      if (this.get(sh.id)) {
        out.push({ ...info, status: 'there' });
        continue;
      }
      const twin = this.shaders.find((x) => sameCode(x, sh));
      if (twin) {
        out.push({ ...info, status: 'same', as: twin.id });
        continue;
      }
      const { _media, _milk_files, ...d } = sh;
      const doc = { id: d.id, name: d.name, source: d.source, author: d.author, origin: d.origin, url: d.url, energy: d.energy,
        warnings: d.warnings, added: d.added, passes: d.passes, remix: d.remix || {}, kind: d.kind, category: d.category };
      // the pictures and clips first, in the shared media folder (as import_embedded does)
      const mediaDir = path.join(this.dir, 'media');
      for (const [name, b] of Object.entries(_media || {})) {
        const f = path.join(mediaDir, Visuals.baseName(name));
        if (!isFile(f)) {
          fs.mkdirSync(mediaDir, { recursive: true });
          fs.writeFileSync(f, Buffer.from(b, 'base64'));
        }
      }
      const needs = Visuals.mediaInputs(sh).filter((m) => !path.isAbsolute(m.name));
      const milk = Object.entries(_milk_files || {});
      let target = path.join(this.folder, `${sh.id}.json`);
      if (needs.length || milk.length) {
        const folder = folderName(sh);
        fs.mkdirSync(folder, { recursive: true });
        for (const m of needs) {
          const src = this.mediaPath(m.name);
          const dst = path.join(folder, m.base);
          if (src && !isFile(dst)) fs.copyFileSync(src, dst);
        }
        for (const [name, b] of milk) {
          const dst = path.join(folder, Visuals.baseName(name));
          if (!isFile(dst)) fs.writeFileSync(dst, Buffer.from(b, 'base64'));
        }
        target = path.join(folder, `${sh.id}.json`);
      }
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, JSON.stringify(doc, null, 1), 'utf8');
      this.shaders.push(sh);
      this.where.set(sh.id, target);
      out.push({ ...info, status: 'added' });
    }
    this.reload();
    return out;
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

module.exports = { lmmPictureNames, dataDir, Library, findVlmThumbs, vlmThumb, EMBED_MAX };
