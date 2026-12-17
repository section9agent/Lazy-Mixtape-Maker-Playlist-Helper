// Opens a song pack (.lmmpack) from the phone: reads the session inside it, unpacks the phone's songs into a
// folder beside the pack, and turns those phone songs into ordinary local songs that point at the unpacked files.
// A pack is a normal zip file (see shared/songpack.js); this reads any zip the phone or a zip tool made of it.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { pipeline } = require('stream/promises');
const { Transform, Readable } = require('stream');
const Session = require('../shared/session');
const Pack = require('../shared/songpack');
const Names = require('../shared/names');

function readAt(fd, pos, len) {
  const b = Buffer.alloc(len);
  let got = 0;
  while (got < len) {
    const n = fs.readSync(fd, b, got, len - got, pos + got);
    if (!n) break;
    got += n;
  }
  return b.subarray(0, got);
}

const NOT_A_PACK = "This isn't a song pack from the phone (it isn't a readable zip file)";

// Lists a zip's files from its central directory.
function readEntries(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const size = fs.fstatSync(fd).size;
    const tailLen = Math.min(size, 22 + 65535);
    const tail = readAt(fd, size - tailLen, tailLen);
    let eocd = -1;
    for (let i = tail.length - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === 0x06054b50) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) throw new Error(NOT_A_PACK);
    const count = tail.readUInt16LE(eocd + 10);
    const cdSize = tail.readUInt32LE(eocd + 12);
    const cdOff = tail.readUInt32LE(eocd + 16);
    if (cdOff === 0xffffffff || count === 0xffff) throw new Error('This pack is too big to open (over 4 GB)');
    const cd = readAt(fd, cdOff, cdSize);
    const entries = [];
    let p = 0;
    for (let i = 0; i < count; i++) {
      if (p + 46 > cd.length || cd.readUInt32LE(p) !== 0x02014b50) throw new Error(NOT_A_PACK);
      const flags = cd.readUInt16LE(p + 8);
      const method = cd.readUInt16LE(p + 10);
      const crc = cd.readUInt32LE(p + 16);
      const csize = cd.readUInt32LE(p + 20);
      const usize = cd.readUInt32LE(p + 24);
      const nlen = cd.readUInt16LE(p + 28);
      const xlen = cd.readUInt16LE(p + 30);
      const clen = cd.readUInt16LE(p + 32);
      const offset = cd.readUInt32LE(p + 42);
      const raw = cd.subarray(p + 46, p + 46 + nlen);
      const name = (flags & 0x0800 ? raw.toString('utf8') : raw.toString('latin1')).replace(/\\/g, '/');
      entries.push({ name, flags, method, crc, csize, usize, offset });
      p += 46 + nlen + xlen + clen;
    }
    return entries;
  } finally {
    fs.closeSync(fd);
  }
}

function dataStart(file, entry) {
  const fd = fs.openSync(file, 'r');
  try {
    const h = readAt(fd, entry.offset, 30);
    if (h.length < 30 || h.readUInt32LE(0) !== 0x04034b50) throw new Error(NOT_A_PACK);
    return entry.offset + 30 + h.readUInt16LE(26) + h.readUInt16LE(28);
  } finally {
    fs.closeSync(fd);
  }
}

function entryStream(file, entry) {
  if (entry.flags & 1) throw new Error(`"${entry.name}" in the pack is password protected`);
  if (entry.method !== 0 && entry.method !== 8) throw new Error(`"${entry.name}" in the pack is packed in a way the helper can't read`);
  const start = dataStart(file, entry);
  const raw = entry.csize
    ? fs.createReadStream(file, { start, end: start + entry.csize - 1 })
    : require('stream').Readable.from([]);
  return entry.method === 8 ? raw.pipe(zlib.createInflateRaw()) : raw;
}

// Writes one entry to `dest`, checking its size and checksum, so a pack cut short in transfer is caught.
async function extractTo(file, entry, dest) {
  const tmp = dest + '.helper-tmp';
  let crc = 0;
  let size = 0;
  const check = new Transform({
    transform(chunk, _enc, cb) {
      crc = Pack.crcUpdate(crc, chunk);
      size += chunk.length;
      cb(null, chunk);
    },
  });
  try {
    await pipeline(entryStream(file, entry), check, fs.createWriteStream(tmp));
    if (size !== entry.usize || crc !== entry.crc) {
      throw new Error(`"${path.basename(dest)}" in the pack is damaged. The pack may not have finished copying; send it again.`);
    }
    fs.renameSync(tmp, dest);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    if (/unexpected end|incorrect header|invalid/i.test(e.message)) {
      throw new Error(`"${path.basename(dest)}" in the pack is damaged. The pack may not have finished copying; send it again.`);
    }
    throw e;
  }
}

async function readText(file, entry) {
  const chunks = [];
  for await (const c of entryStream(file, entry)) chunks.push(c);
  const all = Buffer.concat(chunks);
  if (all.length !== entry.usize || Pack.crcUpdate(0, all) !== entry.crc) {
    throw new Error('The playlist inside this pack is damaged. The pack may not have finished copying; send it again.');
  }
  return all.toString('utf8');
}

function isPack(file) {
  if (/\.(lmmpack|zip)$/i.test(file)) return true;
  try {
    const fd = fs.openSync(file, 'r');
    const h = readAt(fd, 0, 4);
    fs.closeSync(fd);
    return h.length === 4 && h.readUInt32LE(0) === 0x04034b50;
  } catch (e) {
    return false;
  }
}

// The folder a pack's songs go into: beside the pack, named after it.
function songsDirFor(file) {
  const stem = path.basename(file).replace(/\.(lmmpack|zip)$/i, '');
  return path.join(path.dirname(file), `${stem} songs`);
}

// Opens a pack. Returns { session, dir, unpacked, reused, missing }.
async function open(file, { dir, onEvent } = {}) {
  const entries = readEntries(file);
  const sessEntry = entries.find((e) => e.name === Pack.SESSION_ENTRY)
    || entries.find((e) => /(^|\/)[^/]+\.lmmhelper$/i.test(e.name));
  if (!sessEntry) throw new Error("This zip file has no playlist helper session in it, so it isn't a song pack from the phone");
  const prefix = sessEntry.name.includes('/') ? sessEntry.name.slice(0, sessEntry.name.lastIndexOf('/') + 1) : '';
  // cover pictures from covers/ fill in any the session itself lacks
  const covers = new Map();
  for (const e of entries) {
    const m = Pack.COVER_ENTRY.exec(e.name.startsWith(prefix) ? e.name.slice(prefix.length) : e.name);
    if (!m || e.usize > 2 * 1024 * 1024) continue;
    try {
      const chunks = [];
      for await (const c of entryStream(file, e)) chunks.push(c);
      const b = Buffer.concat(chunks);
      if (b.length === e.usize && Pack.crcUpdate(0, b) === e.crc) covers.set(m[1], b);
    } catch (err) {
      // a damaged picture just means that song shows its file's own cover
    }
  }
  const session = Session.parse(Pack.mergeCovers(await readText(file, sessEntry), covers));
  const byName = new Map(entries.map((e) => [e.name, e]));
  dir = dir || songsDirFor(file);

  const wanted = session.tracks.filter((t) => t.source === 'device' && t.packed);
  let unpacked = 0;
  let reused = 0;
  const missing = [];
  if (wanted.length) fs.mkdirSync(dir, { recursive: true });
  const tracks = [];
  const used = new Set();
  for (const t of session.tracks) {
    if (t.source !== 'device' || !t.packed) {
      tracks.push(t);
      continue;
    }
    const safe = Pack.safeSongEntry(t.packed);
    const entry = safe && (byName.get(prefix + safe) || byName.get(safe));
    if (!entry) {
      missing.push(t);
      const { packed, ...rest } = t;
      tracks.push(rest);
      continue;
    }
    // A song this computer packed for the phone, still where it was: use it there.
    if (t.computerPath && path.isAbsolute(t.computerPath)) {
      let st = null;
      try {
        st = fs.statSync(t.computerPath);
      } catch (e) {
        st = null;
      }
      if (st && st.isFile() && st.size === entry.usize) {
        reused++;
        tracks.push({
          id: t.id, source: 'local', title: t.title, artist: t.artist, album: t.album, duration: t.duration,
          path: t.computerPath, filename: path.basename(t.computerPath), size: st.size,
          infoEdited: t.infoEdited, cover: t.cover, noVocals: t.noVocals,
        });
        continue;
      }
    }
    // The song keeps the name it had on the phone ("03 - " is only there to keep names apart inside the pack).
    const inPack = path.basename(safe);
    const own = String(t.filename || '').split(/[\\/]/).pop();
    const ext = path.extname(own || inPack);
    const stem = Names.safeName(path.basename(own || inPack.replace(/^\d+ - /, ''), ext), 150);
    let dest = '';
    let reuse = false;
    for (let n = 1; n < 1000 && !dest; n++) {
      const cand = path.join(dir, `${stem}${n > 1 ? ` (${n})` : ''}${ext}`);
      let st = null;
      try {
        st = fs.statSync(cand);
      } catch (e) {
        st = null;
      }
      if (!st) dest = cand;
      else if (st.isFile() && st.size === entry.usize && !used.has(cand)) {
        dest = cand;   // opened before; the same file is already unpacked
        reuse = true;
      }
    }
    if (!dest) throw new Error(`Couldn't find a free file name for "${stem}" in ${dir}`);
    used.add(dest);
    const base = path.basename(dest);
    if (reuse) reused++;
    else {
      if (onEvent) onEvent({ type: 'unpack', title: t.title || base, done: unpacked + reused, total: wanted.length });
      await extractTo(file, entry, dest);
      unpacked++;
    }
    tracks.push({
      id: t.id, source: 'local', title: t.title, artist: t.artist, album: t.album, duration: t.duration,
      path: dest, filename: base, size: entry.usize, fromPack: true,
      infoEdited: t.infoEdited, cover: t.cover, noVocals: t.noVocals,   // your song info comes along
    });
  }
  const out = Session.create(session.name, tracks, session.settings, session.app, session.project, session.covers);
  out.created = session.created;
  return {
    session: out,
    dir, unpacked, reused, missing,
  };
}

// Saves a pack on the computer for the phone (or another computer): the session, its cover pictures and the
// computer's own song files. Those songs go in as phone songs, so the phone can play them and pack them again.
// YouTube songs stay links (the phone plays them from YouTube; the desktop downloads them).
// Returns { file, packed, missing, size }; missing are songs whose file is no longer there (they stay as links to
// this computer's file and the phone shows them as on the computer).
async function save(file, session, { onProgress } = {}) {
  const tracks = [];
  const files = new Map();
  const missing = [];
  for (const t of session.tracks) {
    let st = null;
    if (t.source === 'local' && t.path) {
      try {
        st = fs.statSync(t.path);
      } catch (e) {
        st = null;
      }
    }
    if (!st || !st.isFile()) {
      if (t.source === 'local') missing.push(t.title || t.filename || t.path);
      tracks.push(t);
      continue;
    }
    const { path: where, fromPack, ...rest } = t;
    const d = { ...rest, source: 'device', filename: path.basename(where), size: st.size, computerPath: where };
    files.set(Pack.key(d), await fs.openAsBlob(where));
    tracks.push(d);
  }
  const res = await Pack.pack({ ...session, tracks }, files, Session, onProgress);
  const tmp = `${file}.saving-${process.pid}`;
  try {
    await pipeline(Readable.fromWeb(res.blob.stream()), fs.createWriteStream(tmp));
    fs.renameSync(tmp, file);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
  return { file, packed: res.packed, missing, size: res.blob.size };
}

module.exports = { readEntries, open, save, isPack, songsDirFor };
