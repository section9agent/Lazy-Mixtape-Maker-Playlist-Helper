// Song packs (.lmmpack): a session plus the phone's own song files, in one ordinary zip file, so the
// desktop app gets the actual songs and doesn't have to hunt for copies of them.
//
// Inside the zip:
//   session.lmmhelper        the session; each packed song has `packed: "songs/03 - Artist - Title.mp3"`
//   songs/<n> - <filename>   the song files, stored as they are (music is already compressed, so no deflate):
//                            the phone's own songs, or from the desktop its songs, its downloaded YouTube songs
//                            and copies of the songs in the Lazy Mixtape Maker project being edited
//   clips/<n> - <filename>   video clips chosen as a song's visual (the song's `clip.packed` says which)
//   visuals.lmmshaders       the visuals you added to Lazy Mixtape Maker yourself, in its own backup format, so
//                            the phone knows what there is to choose from (the ones songs use are in the session too)
//   covers/<key>.jpg         the cover pictures you chose in "Song info" (also kept inside the session itself;
//                            these files are a second copy you can look at, and fill in if the session lacks one)
//
// A pack too big for one zip file (a plain zip, and a FAT32 memory card or USB stick, top out at 4 GB) comes in
// parts (0.9.1): "Mix.lmmpack", "Mix.part2.lmmpack", "Mix.part3.lmmpack"… Each part is an ordinary zip of its own
// under 4 GB, starting with pack-parts.json (which pack it belongs to, which part it is, how many there are); the
// session is in part 1. A file too big to fit in one part (a long concert video, say) goes in pieces, each an
// entry of its own named "<entry>.piece001of003" and so on, in one part or spread over the next ones. A pack small
// enough for one file is exactly as before, with no pack-parts.json, so older versions still open it.
//
// This file builds the zip in the Android app (from the File objects the person picked) and has the
// small helpers both sides share. The desktop unpacks it with main/songpack.js.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HelperSongPack = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const Problems = typeof module === 'object' && module.exports ? require('./problems') : self.HelperProblems;
  const EXT = '.lmmpack';
  const SESSION_ENTRY = 'session.lmmhelper';
  const SONG_DIR = 'songs/';
  const CLIP_DIR = 'clips/';
  const VISUALS_ENTRY = 'visuals.lmmshaders';
  const COVER_DIR = 'covers/';
  const COVER_ENTRY = /^covers\/([0-9a-f]{16})\.jpg$/;

  function b64ToBytes(b64) {
    if (typeof Buffer !== 'undefined') return new Uint8Array(Buffer.from(b64, 'base64'));
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function bytesToB64(bytes) {
    if (typeof Buffer !== 'undefined') return Buffer.from(bytes).toString('base64');
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin);
  }

  // The cover pictures a session uses, as pack entries.
  function coverEntries(session) {
    const used = new Set((session.tracks || []).map((t) => t.cover).filter(Boolean));
    const out = [];
    for (const [k, v] of Object.entries(session.covers || {})) {
      if (used.has(k) && /^[0-9a-f]{16}$/.test(k)) out.push({ name: `${COVER_DIR}${k}.jpg`, blob: new Blob([b64ToBytes(v)], { type: 'image/jpeg' }) });
    }
    return out;
  }

  // A session's text with any cover picture it lacks filled in from the pack's covers/ files.
  // covers: Map(key -> Uint8Array). Pictures that are in the session already win.
  function mergeCovers(text, covers) {
    if (!covers || !covers.size) return text;
    let doc;
    try {
      doc = JSON.parse(String(text).replace(/^\uFEFF/, ''));
    } catch (e) {
      return text;   // the session's own parse reports it
    }
    if (!doc || !Array.isArray(doc.tracks)) return text;
    const have = doc.covers && typeof doc.covers === 'object' ? doc.covers : {};
    let added = 0;
    for (const t of doc.tracks) {
      const k = t && t.cover;
      if (k && !have[k] && covers.has(k)) {
        have[k] = bytesToB64(covers.get(k));
        added++;
      }
    }
    if (!added) return text;
    doc.covers = have;
    return JSON.stringify(doc);
  }
  const LIMIT = 0xfffff000;   // a plain zip tops out just under 4 GB
  // The most one part of a pack may be, as a whole file: under 4 GB, so a plain zip (no zip64) can describe it and a
  // FAT32 memory card or USB stick can hold it.
  const PART_MAX = 0xffff0000;
  const PARTS_ENTRY = 'pack-parts.json';
  const PARTS_PAD = 512;   // its text is padded to this size, so a part's layout is known before it's written
  const PART_FILE = /^(.*)\.part(\d{1,3})\.lmmpack$/i;
  const PIECE = /^(.+)\.piece(\d{3})of(\d{3})$/;

  // ---------- CRC-32 (the checksum zip files use) ----------
  const TABLE = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  })();

  function crcUpdate(crc, bytes) {
    let c = crc ^ 0xffffffff;
    for (let i = 0; i < bytes.length; i++) c = TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  // A song can also be a "lazy" source instead of a Blob: { lazy: true, size, type, read(start, end) -> Uint8Array }.
  // The phone uses these for songs it keeps in its own storage or inside a pack it saved, so a big mix is read a
  // few MB at a time and never copied into memory or a temporary file.
  async function bytesOf(src, start, end) {
    if (src.lazy) return src.read(start, end);
    return new Uint8Array(await src.slice(start, end).arrayBuffer());
  }

  async function crcOfBlob(blob, onBytes) {
    const STEP = 4 * 1024 * 1024;
    let crc = 0;
    for (let off = 0; off < blob.size; off += STEP) {
      const part = await bytesOf(blob, off, Math.min(off + STEP, blob.size));
      crc = crcUpdate(crc, part);
      if (onBytes) onBytes(part.length);
    }
    return crc;
  }

  // ---------- names ----------
  // The name a song gets inside the pack: its place in the mix, then its own file name, made safe for any computer.
  function entryName(index, filename) {
    const base = String(filename || 'song').split(/[\\/]/).pop()
      .replace(/[<>:"|?*\u0000-\u001f]/g, '_').replace(/^\.+/, '').trim() || 'song';
    return `${SONG_DIR}${String(index + 1).padStart(2, '0')} - ${base}`;
  }

  // A pack's song path is trusted only if it's a plain file right inside songs/ (no "..", no folders).
  function safeSongEntry(p, dir = SONG_DIR) {
    p = String(p || '');
    if (!p.startsWith(dir)) return null;
    const rest = p.slice(dir.length);
    if (!rest || /[\\/]/.test(rest) || rest === '.' || rest === '..' || /[\u0000-\u001f]/.test(rest)) return null;
    return p;
  }
  const safeClipEntry = (p) => safeSongEntry(p, CLIP_DIR);
  const clipEntryName = (index, filename) => CLIP_DIR + entryName(index, filename).slice(SONG_DIR.length);

  // ---------- zip writing ----------
  function dosTime(d) {
    const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
    const date = (Math.max(d.getFullYear() - 1980, 0) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    return { time, date };
  }

  function u8(len) {
    return new Uint8Array(len);
  }

  // Builds the zip as a Blob. Files are referenced, not copied, so even a big pack doesn't fill the phone's memory;
  // each one is read once, in pieces, for its checksum. entries: [{ name, blob }]. onProgress(done, total) in bytes.
  // places (optional Map) gets entry name -> { start, size }: where each file's bytes sit in the zip.
  // Returns a Blob, or a lazy source (see bytesOf) when any entry is one.
  async function buildZip(entries, onProgress, places) {
    const enc = new TextEncoder();
    const now = dosTime(new Date());
    const total = entries.reduce((n, e) => n + e.blob.size, 0);
    let done = 0;
    let offset = 0;
    const parts = [];
    const central = [];
    for (const e of entries) {
      const name = enc.encode(e.name);
      const size = e.blob.size;
      const crc = await crcOfBlob(e.blob, (n) => {
        done += n;
        if (onProgress) onProgress(done, total);
      });
      if (offset + 30 + name.length + size > LIMIT) {
        throw new Error('This part of the pack came out over 4 GB, which one zip file can\'t hold');
      }
      const h = u8(30 + name.length);
      const v = new DataView(h.buffer);
      v.setUint32(0, 0x04034b50, true);
      v.setUint16(4, 20, true);           // version needed
      v.setUint16(6, 0x0800, true);       // names are UTF-8
      v.setUint16(8, 0, true);            // stored, not compressed
      v.setUint16(10, now.time, true);
      v.setUint16(12, now.date, true);
      v.setUint32(14, crc, true);
      v.setUint32(18, size, true);
      v.setUint32(22, size, true);
      v.setUint16(26, name.length, true);
      v.setUint16(28, 0, true);
      h.set(name, 30);
      parts.push(h, e.blob);
      if (places) places.set(e.name, { start: offset + h.length, size });

      const c = u8(46 + name.length);
      const cv = new DataView(c.buffer);
      cv.setUint32(0, 0x02014b50, true);
      cv.setUint16(4, 20, true);
      cv.setUint16(6, 20, true);
      cv.setUint16(8, 0x0800, true);
      cv.setUint16(10, 0, true);
      cv.setUint16(12, now.time, true);
      cv.setUint16(14, now.date, true);
      cv.setUint32(16, crc, true);
      cv.setUint32(20, size, true);
      cv.setUint32(24, size, true);
      cv.setUint16(28, name.length, true);
      cv.setUint32(42, offset, true);
      c.set(name, 46);
      central.push(c);
      offset += h.length + size;
    }
    const cdSize = central.reduce((n, c) => n + c.length, 0);
    const end = u8(22);
    const ev = new DataView(end.buffer);
    ev.setUint32(0, 0x06054b50, true);
    ev.setUint16(8, entries.length, true);
    ev.setUint16(10, entries.length, true);
    ev.setUint32(12, cdSize, true);
    ev.setUint32(16, offset, true);
    const all = [...parts, ...central, end];
    if (!all.some((x) => x.lazy)) return new Blob(all, { type: 'application/zip' });
    return lazyJoin(all, 'application/zip');
  }

  // Many pieces (bytes, Blobs, lazy sources) read as one lazy source.
  function lazyJoin(pieces, type) {
    const at = [];
    let size = 0;
    for (const x of pieces) {
      const n = x instanceof Uint8Array ? x.length : x.size;
      at.push({ x, from: size, to: size + n });
      size += n;
    }
    return {
      lazy: true,
      size,
      type,
      async read(start, end) {
        end = Math.min(end, size);
        const out = new Uint8Array(Math.max(0, end - start));
        for (const p of at) {
          if (p.to <= start || p.from >= end) continue;
          const a = Math.max(start, p.from) - p.from;
          const b = Math.min(end, p.to) - p.from;
          const got = p.x instanceof Uint8Array ? p.x.subarray(a, b) : await bytesOf(p.x, a, b);
          out.set(got, p.from + a - start);
        }
        return out;
      },
    };
  }

  // ---------- packs in parts (0.9.1) ----------
  const pad3 = (n) => String(n).padStart(3, '0');
  const pieceName = (name, i, n) => `${name}.piece${pad3(i)}of${pad3(n)}`;
  // The file name of part k (from 1) of a pack saved as "<base>.lmmpack".
  function partFileName(base, k) {
    return k === 1 ? `${base}${EXT}` : `${base}.part${k}${EXT}`;
  }
  // "<base>.lmmpack" or "<base>.partN.lmmpack" -> { base, part } (part 0: the name says nothing).
  function partOfName(file) {
    const n = String(file || '').split(/[\\/]/).pop();
    const m = PART_FILE.exec(n);
    if (m) return { base: m[1], part: Number(m[2]) };
    return { base: n.replace(/\.(lmmpack|zip)$/i, ''), part: 0 };
  }
  function newPackId() {
    const b = new Uint8Array(8);
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) crypto.getRandomValues(b);
    else for (let i = 0; i < 8; i++) b[i] = Math.floor(Math.random() * 256);
    return [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  }
  function partsText(id, part, parts, base, made) {
    const t = JSON.stringify({ lmmpack_parts: 1, id, part, parts, base, made });
    const bytes = new TextEncoder().encode(t);
    if (bytes.length > PARTS_PAD) throw new Error('The name of the mix is too long for a pack in parts');
    return t + ' '.repeat(PARTS_PAD - bytes.length);
  }
  // What pack-parts.json says, or null if it isn't one.
  function readPartsText(text) {
    try {
      const d = JSON.parse(String(text));
      if (!d || d.lmmpack_parts !== 1 || !/^[0-9a-f]{16}$/.test(String(d.id)) || !(d.part >= 1) || !(d.parts >= d.part) || d.parts > 999) return null;
      return { id: d.id, part: Math.floor(d.part), parts: Math.floor(d.parts), base: String(d.base || ''), made: String(d.made || '') };
    } catch (e) {
      return null;
    }
  }
  // A piece of a file: bytes a..b of a Blob or a lazy source.
  function sliceOf(src, a, b) {
    if (!src.lazy) return src.slice(a, b);
    const out = { lazy: true, size: b - a, type: src.type || '', name: src.name || '', read: (x, y) => src.read(a + x, a + Math.min(y, b - a)) };
    if (src.where) out.where = src.where.spans ? { spans: cutSpans(src.where.spans, a, b) } : { ...src.where, offset: (src.where.offset || 0) + a };
    return out;
  }
  // Bytes a..b of a file that lies in several places one after another ([{ directory, path, offset, length }]).
  function cutSpans(spans, a, b) {
    const out = [];
    let at = 0;
    for (const s of spans) {
      const from = Math.max(a, at);
      const to = Math.min(b, at + s.length);
      if (to > from) out.push({ ...s, offset: s.offset + (from - at), length: to - from });
      at += s.length;
    }
    return out;
  }
  const utf8Len = (t) => new TextEncoder().encode(t).length;
  const entryCost = (nameLen, size) => 30 + nameLen + size + 46 + nameLen;

  // Shares the pack's entries out between parts, each under `max` bytes as a whole file. One part if they fit (laid
  // out exactly as a one-file pack always was); otherwise every part starts with pack-parts.json, and a file too big
  // for what's left of a part goes in pieces. Returns { parts: [{ entries, size, time, date }], id, places } where
  // places is entry name -> { part, start, size } (part counted from 0), or { size, spans: [{ part, start, size }] }
  // for a file in pieces.
  function layoutParts(entries, { max = PART_MAX, base = 'mixtape', id = '', minPiece } = {}) {
    if (minPiece === undefined) minPiece = 64 * 1024 * 1024;
    const all = entries.reduce((n, e) => n + entryCost(utf8Len(e.name), e.blob.size), 22);
    if (all <= max) {
      const at = new Map();
      const plan = zipLayout(entries, at);
      const places = new Map();
      for (const [n, p] of at) places.set(n, { part: 0, start: p.start, size: p.size });
      return { parts: [plan], id: '', places };
    }
    id = id || newPackId();
    const made = new Date().toISOString();
    const fixed = 22 + entryCost(utf8Len(PARTS_ENTRY), PARTS_PAD);
    const parts = [];
    let cur = null;
    const open = () => {
      cur = { list: [], used: fixed };
      parts.push(cur);
    };
    open();
    const pieces = new Map();   // entry name -> [{ part, name, from, to }]
    for (const e of entries) {
      const nl = utf8Len(e.name);
      const c = entryCost(nl, e.blob.size);
      if (cur.used + c <= max) {
        cur.list.push({ ...e, of: e.name });
        cur.used += c;
        continue;
      }
      if (fixed + c <= max) {
        open();
        cur.list.push({ ...e, of: e.name });
        cur.used += c;
        continue;
      }
      // too big for any one part: in pieces, the first filling what's left of this part
      const over = entryCost(nl + 14, 0);
      const list = [];
      let from = 0;
      while (from < e.blob.size) {
        let room = max - cur.used - over;
        if (room <= 0 || (room < minPiece && room < e.blob.size - from)) {
          open();
          room = max - cur.used - over;
        }
        const to = Math.min(e.blob.size, from + room);
        list.push({ part: parts.length - 1, from, to });
        cur.list.push({ piece: list.length - 1, of: e.name, from, to, blob: e.blob, track: e.track, clip: e.clip });
        cur.used += over + (to - from);
        from = to;
      }
      pieces.set(e.name, list);
    }
    if (parts.length > 999) throw new Error('This pack would need more than 999 parts');
    // now the pieces can be named (the number of pieces is known)
    const out = [];
    const places = new Map();
    parts.forEach((p, k) => {
      const manifest = partsText(id, k + 1, parts.length, base, made);
      const list = [{ name: PARTS_ENTRY, blob: new Blob([manifest], { type: 'application/json' }) }];
      for (const x of p.list) {
        if (x.piece === undefined) list.push(x);
        else {
          const n = pieces.get(x.of).length;
          // (the song it belongs to comes along, so a piece that can't be read names its song)
          list.push({ name: pieceName(x.of, x.piece + 1, n), blob: sliceOf(x.blob, x.from, x.to), of: x.of, track: x.track, clip: x.clip });
        }
      }
      const at = new Map();
      const plan = zipLayout(list, at);
      plan.part = k + 1;
      plan.parts = parts.length;
      if (plan.size > max) throw new Error('A part of the pack came out over 4 GB');
      for (const x of list) {
        if (!x.of) continue;
        const where = at.get(x.name);
        if (!pieces.has(x.of)) places.set(x.of, { part: k, start: where.start, size: where.size });
        else {
          const have = places.get(x.of) || { size: 0, spans: [] };
          have.spans.push({ part: k, start: where.start, size: where.size });
          have.size += where.size;
          places.set(x.of, have);
        }
      }
      out.push(plan);
    });
    return { parts: out, id, places };
  }

  // Puts a pack's parts back together: given each part's entries (each with at least { name, size }) and what its
  // pack-parts.json said, in any order, returns { files: Map(entry name -> { size, pieces: [{ part, entry }] }) }
  // with part counted from 1, or throws an error that names a part that's missing or from another pack.
  // fileName(k) names part k for a message.
  function joinParts(parts, fileName = (k) => `part ${k}`) {
    const info = parts.map((p) => p.manifest);
    const first = info.find(Boolean);
    if (!first) {
      // an ordinary one-file pack
      const files = new Map();
      for (const e of parts[0].entries) files.set(e.name, { size: e.size, pieces: [{ part: 1, entry: e }] });
      return { files, parts: 1, id: '' };
    }
    const byPart = new Map();
    parts.forEach((p) => {
      const m = p.manifest;
      if (!m || m.id !== first.id) {
        const e = new Error(`${p.label || 'One of the files'} is from another pack (or isn't part of one), so it can't go with ${fileName(first.part)}.`);
        e.plain = true;
        throw e;
      }
      byPart.set(m.part, p);
    });
    const lost = [];
    for (let k = 1; k <= first.parts; k++) if (!byPart.has(k)) lost.push(k);
    if (lost.length) {
      const e = new Error(`This pack comes in ${first.parts} parts, and ${lost.length === 1 ? 'part' : 'parts'} ${lost.join(', ')} (${lost.map(fileName).join(', ')}) ${lost.length === 1 ? "isn't" : "aren't"} here.`);
      e.plain = true;
      e.missingParts = lost;
      throw e;
    }
    const files = new Map();
    const split = new Map();
    for (let k = 1; k <= first.parts; k++) {
      for (const e of byPart.get(k).entries) {
        if (e.name === PARTS_ENTRY) continue;
        const m = PIECE.exec(e.name);
        if (!m) {
          files.set(e.name, { size: e.size, pieces: [{ part: k, entry: e }] });
          continue;
        }
        const s = split.get(m[1]) || { n: Number(m[3]), got: [] };
        s.got[Number(m[2]) - 1] = { part: k, entry: e };
        split.set(m[1], s);
      }
    }
    for (const [name, s] of split) {
      const pieces = [];
      for (let i = 0; i < s.n; i++) {
        if (!s.got[i]) {
          const e = new Error(`Piece ${i + 1} of ${s.n} of "${name.split('/').pop()}" isn't in any part of the pack. The parts may be from different saves of the pack.`);
          e.plain = true;
          throw e;
        }
        pieces.push(s.got[i]);
      }
      files.set(name, { size: pieces.reduce((n, x) => n + x.entry.size, 0), pieces });
    }
    return { files, parts: first.parts, id: first.id, base: first.base };
  }

  // Puts the songs the phone still has into a pack. files: Map of key(track) -> File (or a lazy source).
  // Returns { blob, packed, missing, places }: missing are phone songs the phone has no file for; places is
  // key(track) -> { start, size }, where each song's bytes sit in the pack (the phone plays them from there later).
  // A song's video clip goes in clips/ (files.get(clipKey(t))); `visuals` is a .lmmshaders text for the pack.
  // A file that says which song it belongs to when it can't be read, so a problem halfway through a pack names it.
  function labelled(src, t, isClip) {
    const doing = isClip ? 'read the video clip picked for' : 'read';
    return {
      lazy: true, size: src.size, type: src.type || '', name: src.name || '',
      async read(a, b) {
        try {
          return await bytesOf(src, a, b);
        } catch (e) {
          throw e && e.plain ? e : Problems.songError(t, doing, e, 'phone');
        }
      },
    };
  }

  // Reads the start and end of a file: enough to find a file the phone won't let the app read any more.
  async function probe(src) {
    const n = Math.min(64 * 1024, src.size);
    if (!n) return;
    await bytesOf(src, 0, n);
    if (src.size > n) await bytesOf(src, src.size - n, src.size);
  }

  // labelReads: a file that can't be read while packing names its song.
  // onCheck(done, total, track): progress while each file is checked. Files that can't be read are left out of
  // the pack and come back in `unreadable` ([{ track, clip, error }]) instead of stopping the whole pack.
  // build: false leaves the zip unwritten and returns its plan instead (entries in order, each one's place, the
  // pack's size and the date stamp to use), so the phone app can have the file written outside the web page.
  // check(src): what reading a file to see it's still there means (default: read its start and end).
  async function pack(session, files, Session, onProgress, { visuals = '', onCheck = null, labelReads = false, build = true, check = probe, partMax = PART_MAX, partBase = '', minPiece } = {}) {
    const tracks = session.tracks.map((t) => ({ ...t, clip: t.clip ? { ...t.clip } : t.clip }));
    const entries = [];
    const missing = [];
    let n = 0;
    tracks.forEach((t, i) => {
      // Songs already in a Lazy Mixtape Maker project go along only when a copy of their file is at hand (a pack
      // from the desktop carries one so the phone can play them); the project itself still has them either way.
      if (t.source !== 'device' && t.source !== 'lmm') return;
      delete t.packed;
      const f = files.get(key(t));
      if (!f) {
        if (t.source === 'device') missing.push(t);
        return;
      }
      t.packed = entryName(i, t.filename || f.name);
      entries.push({ name: t.packed, blob: f, track: t });
      n++;
    });
    // video clips: one copy each, however many songs use it
    const clipAt = new Map();
    let clips = 0;
    tracks.forEach((t, i) => {
      if (t.visual !== '@clip' || !t.clip) return;
      delete t.clip.packed;
      const k = clipKey(t);
      if (clipAt.has(k)) {
        t.clip.packed = clipAt.get(k);
        return;
      }
      const f = files.get(k);
      if (!f) {
        if (!t.clip.youtube) missing.push({ ...t, missingClip: true });   // a YouTube video goes as its link
        return;
      }
      t.clip.packed = clipEntryName(i, t.clip.filename || f.name);
      clipAt.set(k, t.clip.packed);
      entries.push({ name: t.clip.packed, blob: f, track: t, clip: true });
      clips++;
    });
    // Check every file can still be read before packing, and leave out the ones that can't.
    const unreadable = [];
    const checks = entries.filter((e) => e.track);
    for (let c = 0; c < checks.length; c++) {
      const e = checks[c];
      if (onCheck) onCheck(c, checks.length, e.track);
      try {
        await check(e.blob);
      } catch (err) {
        unreadable.push({ track: e.track, clip: !!e.clip, error: err });
        entries.splice(entries.indexOf(e), 1);
        if (e.clip) {
          for (const t of tracks) if (t.clip && t.clip.packed === e.name) delete t.clip.packed;
          clips--;
        } else {
          delete e.track.packed;
          n--;
        }
      }
    }
    if (onCheck) onCheck(checks.length, checks.length, null);
    // (the phone's way: the pack is then read lazily, and a file that fails halfway says which song it was)
    if (labelReads) for (const e of entries) if (e.track) e.blob = labelled(e.blob, e.track, e.clip);
    if (visuals) entries.push({ name: VISUALS_ENTRY, blob: new Blob([visuals], { type: 'application/json' }) });
    const text = Session.serialize({ ...session, tracks });
    partBase = partBase || String(session.name || 'mixtape');
    entries.unshift(...coverEntries(Session.parse(text)));
    entries.unshift({ name: SESSION_ENTRY, blob: new Blob([text], { type: 'application/json' }) });
    const lay = layoutParts(entries, { max: partMax, base: partBase, minPiece });
    if (build) {
      // each part as a Blob (or lazy source); progress counts every part's files together
      const total = lay.parts.reduce((n, p) => n + p.entries.reduce((m, e) => m + e.blob.size, 0), 0);
      let before = 0;
      for (const p of lay.parts) {
        const own = p.entries.reduce((m, e) => m + e.blob.size, 0);
        p.blob = await buildZip(p.entries, onProgress ? (d) => onProgress(before + d, total) : null);
        before += own;
      }
    }
    const places = new Map();
    for (const t of tracks) if (t.packed && lay.places.has(t.packed)) places.set(key(t), lay.places.get(t.packed));
    for (const t of tracks) if (t.clip && t.clip.packed && lay.places.has(t.clip.packed)) places.set(clipKey(t), lay.places.get(t.clip.packed));
    const one = lay.parts.length === 1;
    return {
      parts: lay.parts, id: lay.id,
      blob: one && build ? lay.parts[0].blob : null, plan: one && !build ? lay.parts[0] : null,
      size: lay.parts.reduce((m, p) => m + (p.blob ? p.blob.size : p.size), 0),
      packed: n, clips, missing, places, unreadable,
    };
  }

  // Where buildZip would put each entry, without reading a byte: { entries, size, time, date }. places gets entry
  // name -> { start, size } as buildZip gives it.
  function zipLayout(entries, places) {
    const enc = new TextEncoder();
    const now = dosTime(new Date());
    let offset = 0;
    let cd = 0;
    for (const e of entries) {
      const name = enc.encode(e.name);
      const size = e.blob.size;
      if (offset + 30 + name.length + size > LIMIT) {
        throw new Error('This part of the pack came out over 4 GB, which one zip file can\'t hold');
      }
      if (places) places.set(e.name, { start: offset + 30 + name.length, size });
      offset += 30 + name.length + size;
      cd += 46 + name.length;
    }
    return { entries, size: offset + cd + 22, time: now.time, date: now.date };
  }

  // ---------- zip reading (on the phone, to open a pack it saved or was sent) ----------
  // Returns [{ name, size, crc, blob }]: each song is a lazy slice of the pack, so nothing is loaded until used.
  async function readZip(blob) {
    const NOT = "This isn't a song pack (it isn't a readable zip file)";
    const tailLen = Math.min(blob.size, 22 + 65535);
    const tail = new DataView(await blob.slice(blob.size - tailLen).arrayBuffer());
    let eocd = -1;
    for (let i = tail.byteLength - 22; i >= 0; i--) {
      if (tail.getUint32(i, true) === 0x06054b50) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) throw new Error(NOT);
    const count = tail.getUint16(eocd + 10, true);
    const cdSize = tail.getUint32(eocd + 12, true);
    const cdOff = tail.getUint32(eocd + 16, true);
    const cd = new DataView(await blob.slice(cdOff, cdOff + cdSize).arrayBuffer());
    const utf8 = new TextDecoder('utf-8');
    const latin = new TextDecoder('latin1');
    const out = [];
    let p = 0;
    for (let i = 0; i < count; i++) {
      if (p + 46 > cd.byteLength || cd.getUint32(p, true) !== 0x02014b50) throw new Error(NOT);
      const flags = cd.getUint16(p + 8, true);
      const method = cd.getUint16(p + 10, true);
      const crc = cd.getUint32(p + 16, true);
      const csize = cd.getUint32(p + 20, true);
      const size = cd.getUint32(p + 24, true);
      const nlen = cd.getUint16(p + 28, true);
      const xlen = cd.getUint16(p + 30, true);
      const clen = cd.getUint16(p + 32, true);
      const offset = cd.getUint32(p + 42, true);
      const raw = new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nlen);
      const name = (flags & 0x0800 ? utf8 : latin).decode(raw).replace(/\\/g, '/');
      p += 46 + nlen + xlen + clen;
      if (flags & 1) continue;   // password protected: not ours
      const lh = new DataView(await blob.slice(offset, offset + 30).arrayBuffer());
      if (lh.byteLength < 30 || lh.getUint32(0, true) !== 0x04034b50) throw new Error(NOT);
      const start = offset + 30 + lh.getUint16(26, true) + lh.getUint16(28, true);
      let data = blob.slice(start, start + csize);
      if (method === 8) {
        if (typeof DecompressionStream === 'undefined') continue;
        // (a file read through the phone's own code has no stream(): read the packed bytes first)
        const raw = data.stream ? data.stream() : new Blob([await data.arrayBuffer()]).stream();
        data = await new Response(raw.pipeThrough(new DecompressionStream('deflate-raw'))).blob();
      } else if (method !== 0) continue;
      out.push({ name, size, crc, blob: data, start: method === 0 ? start : -1 });
    }
    return out;
  }

  // Opens a pack: { text (the session), songs: Map(entry name -> Blob) }. Songs are checked when they're used.
  async function unpackLazy(blob) {
    const entries = await readZip(blob);
    const sess = entries.find((e) => e.name === SESSION_ENTRY) || entries.find((e) => /(^|\/)[^/]+\.lmmhelper$/i.test(e.name));
    if (!sess) throw new Error("This zip file has no playlist helper session in it, so it isn't a song pack");
    const bytes = new Uint8Array(await sess.blob.arrayBuffer());
    if (bytes.length !== sess.size || crcUpdate(0, bytes) !== sess.crc) {
      throw new Error('The playlist inside this pack is damaged. The pack may not have finished copying.');
    }
    const prefix = sess.name.includes('/') ? sess.name.slice(0, sess.name.lastIndexOf('/') + 1) : '';
    const songs = new Map();
    const places = new Map();   // entry name -> { start, size } for songs stored as they are (not compressed)
    const covers = new Map();
    let visuals = '';
    for (const e of entries) {
      const n = e.name.startsWith(prefix) ? e.name.slice(prefix.length) : e.name;
      if ((safeSongEntry(n) || safeClipEntry(n)) && e.blob.size === e.size) {
        songs.set(n, e.blob);
        if (e.start >= 0) places.set(n, { start: e.start, size: e.size });
      }
      if (n === VISUALS_ENTRY && e.size <= 64 * 1024 * 1024 && e.blob.size === e.size) {
        const b = new Uint8Array(await e.blob.arrayBuffer());
        if (crcUpdate(0, b) === e.crc) visuals = new TextDecoder('utf-8').decode(b);
      }
      const c = COVER_ENTRY.exec(n);
      if (c && e.size <= 2 * 1024 * 1024 && e.blob.size === e.size) {
        const b = new Uint8Array(await e.blob.arrayBuffer());
        if (crcUpdate(0, b) === e.crc) covers.set(c[1], b);
      }
    }
    return { text: mergeCovers(new TextDecoder('utf-8').decode(bytes), covers), songs, covers, places, visuals };
  }

  async function isZip(blob) {
    if (blob.size < 4) return false;
    const v = new DataView(await blob.slice(0, 4).arrayBuffer());
    return v.getUint32(0, true) === 0x04034b50;
  }

  // The phone remembers picked files by name and size (track ids are made later and can change).
  // A song in a Lazy Mixtape Maker project goes by its track id there.
  function key(t) {
    if (t.source === 'lmm') return `lmm|${t.uid || ''}`;
    return `${t.filename || ''}|${Number(t.size) || 0}`;
  }

  // A song's own video clip, by its name and size (the same clip picked for two songs is one file).
  function clipKey(t) {
    const c = (t && t.clip) || {};
    return `clip|${c.filename || ''}|${Number(c.size) || 0}`;
  }

  function sizeText(bytes) {
    if (bytes >= 1e9) return (bytes / 1e9).toFixed(1) + ' GB';
    if (bytes >= 1e6) return Math.round(bytes / 1e6) + ' MB';
    return Math.max(1, Math.round(bytes / 1e3)) + ' KB';
  }

  return { PART_MAX, PARTS_ENTRY, PARTS_PAD, PART_FILE, PIECE, pieceName, partFileName, partOfName, partsText, readPartsText, layoutParts, joinParts, sliceOf, cutSpans, newPackId, EXT, SESSION_ENTRY, SONG_DIR, CLIP_DIR, VISUALS_ENTRY, safeClipEntry, clipEntryName, clipKey, COVER_DIR, COVER_ENTRY, LIMIT, coverEntries, mergeCovers, b64ToBytes, bytesToB64, crcUpdate, crcOfBlob, bytesOf, lazyJoin, zipLayout, probe, entryName, safeSongEntry, buildZip, pack, readZip, unpackLazy, isZip, key, sizeText };
});
