// Opens a song pack (.lmmpack) from the phone: reads the session inside it, unpacks the phone's songs into a
// folder beside the pack, and turns those phone songs into ordinary local songs that point at the unpacked files.
// A pack is a normal zip file (see shared/songpack.js); this reads any zip the phone or a zip tool made of it.
const Problems = require('../shared/problems');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { pipeline } = require('stream/promises');
const { Transform, Readable } = require('stream');
const Session = require('../shared/session');
const Pack = require('../shared/songpack');
const Names = require('../shared/names');
const { projectSongFile } = require('./preview');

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

// The list of songs a pack put into a folder, kept in the folder until the songs have their place in the mixtape
// (Build then deletes the ones that were taken off the list, so nothing is left lying around).
const UNPACKED_LIST = '.unpacked-songs.json';

function unpackedList(dir) {
  try {
    const v = JSON.parse(fs.readFileSync(path.join(dir, UNPACKED_LIST), 'utf8'));
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string' && !/[\\/]/.test(x)) : [];
  } catch (e) {
    return [];
  }
}

// Opens a pack. Returns { session, dir, unpacked, reused, missing }.
// dirFor(session) can choose where the songs go (the mixtape's own folder, say); otherwise beside the pack.
async function open(file, { dir, dirFor, clipsDirFor, onEvent } = {}) {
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
  dir = dir || (dirFor && dirFor(session)) || songsDirFor(file);

  const wanted = session.tracks.filter((t) => t.source === 'device' && t.packed);
  let unpacked = 0;
  let reused = 0;
  const missing = [];
  if (wanted.length) fs.mkdirSync(dir, { recursive: true });
  const tracks = [];
  const used = new Set();
  for (const t of session.tracks) {
    if (t.source === 'lmm' && t.packed) {
      // The copy was for the phone; here the project has the song. Where it sits in the pack is kept, in case the
      // project file on this computer turns out not to have it (an older copy, say): then it's added from here.
      const { packed, ...rest } = t;
      const safe = Pack.safeSongEntry(packed);
      const entry = safe && (byName.get(prefix + safe) || byName.get(safe));
      tracks.push(entry ? { ...rest, packRef: { packFile: file, entry: entry.name } } : rest);
      continue;
    }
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
          ytUrl: t.ytUrl, thumbnail: t.thumbnail, kind: t.kind, visual: t.visual, clip: t.clip,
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
      const list = unpackedList(dir);
      if (!list.includes(base)) fs.writeFileSync(path.join(dir, UNPACKED_LIST), JSON.stringify([...list, base]), 'utf8');
    }
    tracks.push({
      id: t.id, source: 'local', title: t.title, artist: t.artist, album: t.album, duration: t.duration,
      path: dest, filename: base, size: entry.usize, fromPack: true,
      infoEdited: t.infoEdited, cover: t.cover, noVocals: t.noVocals,   // your song info comes along
      ytUrl: t.ytUrl, thumbnail: t.thumbnail, kind: t.kind, visual: t.visual, clip: t.clip,
    });
  }
  // Video clips picked as songs' visuals: used where they are if this computer packed them and they're still
  // there, otherwise unpacked into the mixtape's (or project's) "clips" folder, one copy each.
  const clipsDir = (clipsDirFor && clipsDirFor(session)) || path.join(dir, 'clips');
  const clipDone = new Map();
  let clipsUnpacked = 0;
  const missingClips = [];
  for (const t of tracks) {
    if (t.visual !== '@clip' || !t.clip) continue;
    const c = t.clip;
    const safe = c.packed && Pack.safeClipEntry(c.packed);
    const entry = safe && (byName.get(prefix + safe) || byName.get(safe));
    if (!entry) {
      if ((!c.path || !fileSize(c.path)) && !c.youtube) missingClips.push(t);   // (a YouTube one is downloaded later)
      const { packed, ...rest } = c;
      t.clip = rest;
      continue;
    }
    if (clipDone.has(safe)) {
      t.clip = { ...clipDone.get(safe) };
      continue;
    }
    let got = null;
    if (c.computerPath && path.isAbsolute(c.computerPath) && fileSize(c.computerPath) === entry.usize) {
      got = { filename: path.basename(c.computerPath), size: entry.usize, path: c.computerPath };
    } else {
      fs.mkdirSync(clipsDir, { recursive: true });
      const own = String(c.filename || '').split(/[\\/]/).pop() || path.basename(safe).replace(/^\d+ - /, '');
      const ext = path.extname(own);
      const stem = Names.safeName(path.basename(own, ext), 150) || 'clip';
      let dest = '';
      let reuse = false;
      for (let n = 1; n < 1000 && !dest; n++) {
        const cand = path.join(clipsDir, `${stem}${n > 1 ? ` (${n})` : ''}${ext}`);
        const sz = fs.existsSync(cand) ? fileSize(cand) : -1;
        if (sz < 0) dest = cand;
        else if (sz === entry.usize) {
          dest = cand;
          reuse = true;
        }
      }
      if (!dest) throw new Error(`Couldn't find a free file name for the clip "${stem}" in ${clipsDir}`);
      if (!reuse) {
        if (onEvent) onEvent({ type: 'unpack', title: `clip ${path.basename(dest)}`, done: clipsUnpacked, total: 0 });
        await extractTo(file, entry, dest);
        clipsUnpacked++;
        const list = unpackedList(clipsDir);
        if (!list.includes(path.basename(dest))) fs.writeFileSync(path.join(clipsDir, UNPACKED_LIST), JSON.stringify([...list, path.basename(dest)]), 'utf8');
      }
      got = { filename: path.basename(dest), size: entry.usize, path: dest, fromPack: true };
    }
    if (c.youtube) Object.assign(got, { youtube: c.youtube }, c.ytTitle ? { ytTitle: c.ytTitle } : {});
    clipDone.set(safe, got);
    t.clip = { ...got };
  }
  // the visuals you added to Lazy Mixtape Maker on the computer that made the pack (only kept for the session:
  // the ones songs use are what matter, and those are in the session already)
  const out = Session.create(session.name, tracks, session.settings, session.app, session.project, session.covers, session.shaders);
  out.created = session.created;
  return {
    session: out,
    newShaders: session.newShaders || [],   // visuals imported on the phone, for Lazy Mixtape Maker's library
    dir, unpacked, reused, missing, clipsUnpacked, missingClips, clipsDir,
  };
}

// The YouTube songs an earlier build of this mixtape already downloaded: videoId or link -> file.
function builtSongs(outputDir, session) {
  const map = new Map();
  if (!outputDir) return map;
  const folder = Names.safeName(session.name, 80);
  const dir = path.join(outputDir, folder);
  let prev = null;
  try {
    prev = Session.parse(fs.readFileSync(path.join(dir, folder + Session.EXT), 'utf8'));
  } catch (e) {
    return map;
  }
  for (const p of prev.tracks) {
    if (p.source !== 'youtube' || !p.file) continue;
    const f = path.join(dir, p.file);
    if (fileSize(f)) map.set(p.videoId || p.url, f);
  }
  return map;
}

function fileSize(f) {
  try {
    const st = fs.statSync(f);
    return st.isFile() ? st.size : 0;
  } catch (e) {
    return 0;
  }
}

const DOWNLOADED = /\.(mp3|flac|m4a|mp4|webm|opus|ogg|wav)$/i;
const DOWNLOADS_DIR = 'YouTube downloads (playlist helper)';

// Where YouTube songs downloaded for a pack wait: in the folder mixtape folders go in, so building the mixtape
// afterwards moves them in instead of downloading them again (beside the pack if that folder isn't set).
function downloadsDir(outputDir, packFile) {
  return outputDir ? path.join(outputDir, DOWNLOADS_DIR) : songsDirFor(packFile);
}

// A YouTube song downloaded earlier for a pack ("Artist - Title [videoId].mp3"). `exts` limits which kinds of file
// count (a build wants what the settings ask for).
function findDownload(dir, t, exts) {
  if (!dir || !/^[\w-]{11}$/.test(t.videoId || '')) return null;
  let list = [];
  try {
    list = fs.readdirSync(dir);
  } catch (e) {
    return null;
  }
  const f = list.find((n) => n.includes(`[${t.videoId}]`) && DOWNLOADED.test(n) && (!exts || exts.includes(path.extname(n).toLowerCase()))
    && fileSize(path.join(dir, n)));
  return f ? path.join(dir, f) : null;
}

// Saves a pack on the computer for the phone (or another computer): the session, its cover pictures and a file
// for every song it can, so the phone can play everything and pack it all again:
//   your own songs           as they are
//   YouTube songs            the copy an earlier build of this mixtape made, or downloaded now (with the same
//                            settings a build uses) into downloadsDir, where saving a pack again or building the
//                            mixtape finds them
//   songs in the LMM project a copy of the file the project uses (they stay project songs; the copy is to hear them)
//   phone songs              the file this computer packed earlier, if it's still there
// These songs go in as phone songs, each remembering where it was on this computer, so opening the pack here again
// uses the files where they are. A downloaded YouTube song also remembers its link and picture.
// Returns { file, packed, downloaded, missing, failed, left, size, songsDir }: missing are your songs whose file is
// gone, failed are YouTube songs that couldn't be downloaded (they stay links), left are songs with no file to send.
async function save(file, session, { onProgress, onEvent = () => {}, ytdlp, settings = {}, outputDir, signal, packs = [], visuals = '' } = {}) {
  const set = { ...Session.DEFAULT_SETTINGS, ...(session.settings || {}), ...settings };
  const songsDir = downloadsDir(outputDir, file);
  const work = path.join(songsDir, '.downloading');
  const built = builtSongs(outputDir, session);
  const projectFile = session.project && session.project.file;
  const stopped = () => signal && signal.aborted;
  const tracks = [];
  const files = new Map();
  const missing = [];
  const failed = [];
  const left = [];
  let downloaded = 0;
  let giveUp = '';
  let fails = 0;
  const findInPacks = fromPacks(packs);
  const ALL_EXTS = ['.mp3', '.flac', '.m4a', '.mp4', '.webm', '.opus', '.ogg', '.wav'];
  const toFetch = session.tracks.filter((t) => t.source === 'youtube' && !built.get(t.videoId || t.url) && !findDownload(songsDir, t)).length;
  if (toFetch) onEvent({ type: 'stage', text: `Getting ${toFetch} YouTube song${toFetch === 1 ? '' : 's'} for the pack (from a pack saved earlier, or downloaded into ${songsDir})…` });

  for (let i = 0; i < session.tracks.length; i++) {
    if (stopped()) throw new Error('Stopped');
    const t = session.tracks[i];
    const label = Names.displayName(t);
    let where = null;
    if (t.source === 'local') {
      if (t.path && fileSize(t.path)) where = t.path;
      else missing.push(Problems.songText(t, 'computer'));
    } else if (t.source === 'device') {
      if (t.computerPath && path.isAbsolute(t.computerPath) && fileSize(t.computerPath)) where = t.computerPath;
      else left.push(Problems.songText(t, 'computer'));
    } else if (t.source === 'lmm') {
      let f = null;
      try {
        f = projectFile && path.isAbsolute(projectFile) && projectSongFile(projectFile, t.songId);
      } catch (e) {
        f = null;
      }
      if (f && fileSize(f)) {
        files.set(Pack.key(t), await fs.openAsBlob(f));
      } else left.push(Problems.songText(t, 'computer'));
      tracks.push(t);
      continue;
    } else if (t.source === 'youtube') {
      where = built.get(t.videoId || t.url) || findDownload(songsDir, t);
      if (!where && /^[\w-]{11}$/.test(t.videoId || '')) {
        // a pack saved earlier has it: taken out of that pack for a moment, not downloaded again
        const hit = await findInPacks(t, ALL_EXTS);
        if (hit) {
          try {
            fs.mkdirSync(songsDir, { recursive: true });
            const ext = path.extname(hit.entry.name).toLowerCase();
            const dest = path.join(songsDir, `${Names.safeName(Names.displayName(t), 140)} [${t.videoId}]${ext}`);
            await extractTo(hit.file, hit.entry, dest);
            where = dest;
          } catch (e) {
            where = null;
          }
        }
      }
      if (where) onEvent({ type: 'track', index: i, label, state: 'kept' });
      else if (giveUp) failed.push({ title: label, error: giveUp, url: t.url || '' });
      else {
        onEvent({ type: 'track', index: i, label, state: 'working' });
        try {
          if (!ytdlp) throw new Error("yt-dlp isn't set up, so YouTube songs can't be downloaded");
          const got = await ytdlp.download(t.url, work, {
            bitrate: set.bitrate, format: set.audioFormat, videos: set.videos, kind: t.kind || '', signal,
            onProgress: (pct) => onEvent({ type: 'progress', index: i, pct }),
          });
          const ext = path.extname(got).toLowerCase();
          const stem = Names.safeName(Names.displayName(t), 140);
          const tag = /^[\w-]{11}$/.test(t.videoId || '') ? ` [${t.videoId}]` : '';
          let dest = path.join(songsDir, `${stem}${tag}${ext}`);
          for (let n = 2; fs.existsSync(dest); n++) dest = path.join(songsDir, `${stem} (${n})${tag}${ext}`);
          fs.renameSync(got, dest);
          where = dest;
          downloaded++;
          fails = 0;
          onEvent({ type: 'track', index: i, label, state: 'downloaded' });
        } catch (e) {
          if (stopped()) throw new Error('Stopped');
          const why = Problems.plain(e, 'computer');
          failed.push({ title: label, error: why, url: t.url || '' });
          onEvent({ type: 'track', index: i, label, state: 'failed', error: why, line: Problems.songLine(t, 'download', e, 'computer') });
          // The same failure five times in a row with nothing downloaded: YouTube or yt-dlp isn't working right now,
          // so the rest aren't tried one by one.
          fails++;
          if (fails >= 5 && !downloaded && failed.slice(-5).every((f) => f.error === why)) giveUp = why;
        }
      }
    }
    if (!where) {
      tracks.push(t);
      continue;
    }
    const { path: _p, fromPack, file: _f, tagged, url, videoId, spotifyId, computerPath, packed, ...rest } = t;
    const d = { ...rest, source: 'device', filename: path.basename(where), size: fileSize(where), computerPath: where };
    if (t.source === 'youtube') d.ytUrl = url;
    files.set(Pack.key(d), await fs.openAsBlob(where));
    tracks.push(d);
  }
  try {
    fs.rmSync(work, { recursive: true, force: true });
  } catch (e) {
    // leftovers in .downloading are harmless
  }
  if (stopped()) throw new Error('Stopped');
  // video clips picked as songs' visuals go along, each remembering where it is on this computer
  const clipsMissing = [];
  for (let i = 0; i < tracks.length; i++) {
    const t = tracks[i];
    if (t.visual !== '@clip' || !t.clip) continue;
    const c = t.clip;
    const where = (c.path && fileSize(c.path) && c.path) || (c.computerPath && path.isAbsolute(c.computerPath) && fileSize(c.computerPath) && c.computerPath) || '';
    const yt = c.youtube ? { youtube: c.youtube, ...(c.ytTitle ? { ytTitle: c.ytTitle } : {}) } : {};
    if (!where) {
      // a YouTube video not downloaded yet travels as its link (the phone plays it in YouTube's player)
      if (c.youtube) tracks[i] = { ...t, clip: { filename: c.filename, size: 0, ...yt } };
      else clipsMissing.push(Problems.clipText(t));
      continue;
    }
    const clip = { filename: path.basename(where), size: fileSize(where), computerPath: where, ...yt };
    tracks[i] = { ...t, clip };
    files.set(Pack.clipKey(tracks[i]), await fs.openAsBlob(where));
  }
  const res = await Pack.pack({ ...session, tracks }, files, Session, onProgress, { visuals });
  const tmp = `${file}.saving-${process.pid}`;
  try {
    await pipeline(Readable.fromWeb(res.blob.stream()), fs.createWriteStream(tmp));
    fs.renameSync(tmp, file);
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    throw e;
  }
  // The YouTube songs downloaded for the pack are in the pack now, which is the one copy that's needed: Build takes
  // them out of it later (see fromPacks) instead of downloading them again. So the downloads are deleted.
  let cleared = 0;
  for (const t of tracks) {
    const w = t.computerPath;
    if (!t.ytUrl || !w || path.resolve(path.dirname(w)) !== path.resolve(songsDir) || !DOWNLOADED.test(path.basename(w))) continue;
    try {
      fs.rmSync(w);
      cleared++;
    } catch (e) {
      // in use somewhere: left for next time
    }
  }
  try {
    if (fs.existsSync(songsDir) && !fs.readdirSync(songsDir).length) fs.rmdirSync(songsDir);
  } catch (e) {
    // not empty: other mixes' downloads
  }
  return { file, packed: res.packed, clips: res.clips, clipsMissing, downloaded, missing, failed, left, size: res.blob.size, songsDir, cleared };
}

// Finds YouTube songs inside saved packs, so Build can take them from there instead of downloading them again.
// packFiles: packs saved on this computer, newest first. Returns find(track, exts) -> { file, entry } or null.
function fromPacks(packFiles) {
  const cache = new Map();
  async function songsIn(file) {
    if (cache.has(file)) return cache.get(file);
    let out = [];
    try {
      const entries = readEntries(file);
      const sessEntry = entries.find((e) => e.name === Pack.SESSION_ENTRY);
      const sess = sessEntry && Session.parse(await readText(file, sessEntry));
      const byName = new Map(entries.map((e) => [e.name, e]));
      out = sess ? sess.tracks.filter((t) => t.ytUrl && t.packed && byName.has(t.packed) && byName.get(t.packed).method === 0)
        .map((t) => ({ t, entry: byName.get(t.packed) })) : [];
    } catch (e) {
      out = [];
    }
    cache.set(file, out);
    return out;
  }
  const vid = (u) => (/[?&]v=([\w-]{11})/.exec(u || '') || /youtu\.be\/([\w-]{11})/.exec(u || '') || [])[1] || '';
  return async (t, exts) => {
    const want = t.videoId || vid(t.url);
    if (!want) return null;
    for (const file of packFiles || []) {
      if (!file || !fs.existsSync(file)) continue;
      for (const x of await songsIn(file)) {
        if (vid(x.t.ytUrl) === want && exts.includes(path.extname(x.t.packed).toLowerCase())) return { file, entry: x.entry };
      }
    }
    return null;
  };
}

// Takes one song out of a pack into `dir` (under a free name, or the same file if it's already there).
async function extractSong(file, entryName, dir, wantName) {
  const entries = readEntries(file);
  const entry = entries.find((e) => e.name === entryName);
  if (!entry || !/(^|\/)songs\/[^/]+$/.test(entry.name)) throw new Error("That song isn't in the pack");
  const inPack = path.basename(entry.name);
  const own = String(wantName || '').split(/[\\/]/).pop();
  const ext = path.extname(own || inPack);
  const stem = Names.safeName(path.basename(own || inPack.replace(/^\d+ - /, ''), ext), 150);
  fs.mkdirSync(dir, { recursive: true });
  for (let n = 1; n < 1000; n++) {
    const cand = path.join(dir, `${stem}${n > 1 ? ` (${n})` : ''}${ext}`);
    let st = null;
    try {
      st = fs.statSync(cand);
    } catch (e) {
      st = null;
    }
    if (st && !(st.isFile() && st.size === entry.usize)) continue;
    if (!st) {
      await extractTo(file, entry, cand);
      const base = path.basename(cand);
      const list = unpackedList(dir);
      if (!list.includes(base)) fs.writeFileSync(path.join(dir, UNPACKED_LIST), JSON.stringify([...list, base]), 'utf8');
    }
    return { path: cand, filename: path.basename(cand), size: entry.usize };
  }
  throw new Error(`Couldn't find a free file name for "${stem}" in ${dir}`);
}

// Every file in a zip as bytes: [{ name, bytes }] (shader downloads; refuses anything over `max` unpacked).
async function readAll(file, max = 512 * 1024 * 1024) {
  const entries = readEntries(file).filter((e) => !e.name.endsWith('/'));
  if (entries.reduce((n, e) => n + e.usize, 0) > max) throw new Error("it's too big to be a shader download (over 512 MB unpacked)");
  const out = [];
  for (const e of entries) {
    const chunks = [];
    for await (const c of entryStream(file, e)) chunks.push(c);
    out.push({ name: e.name, bytes: new Uint8Array(Buffer.concat(chunks)) });
  }
  return out;
}

module.exports = { readAll, extractSong, readEntries, open, save, isPack, songsDirFor, downloadsDir, findDownload, fromPacks, extractTo, unpackedList, UNPACKED_LIST, DOWNLOADS_DIR };
