// Changing the song list of a project (.lmm) that Lazy Mixtape Maker made.
//
// The helper never re-plans the mix itself. Lazy Mixtape Maker does, with its own command line:
//   LazyMixtapeMaker edit <project.lmm> add <song>     analyses the song and puts it at the end of the mix
//   LazyMixtapeMaker edit <project.lmm> replan         redoes what it chose by itself, keeping hand edits
// Between those two the helper only puts the tracks in the new order (and leaves out removed ones). That is what
// LMM's own "move" and "remove" do before they re-plan, so the result is the same as making the changes in LMM:
// tracks keep their uid, so hand-set start/end points, transitions you picked between songs that are still
// neighbours, effects you added, "no vocals", video settings and covers all stay. Tempos, AI blends and AI effects
// get redone, mostly around the changed songs; that's what the warning in the window is about.
//
// Song info set in the helper (title, artist, cover, "remove vocals") is written into the project the way LMM's own
// Song info box keeps it (shared/lmmproject.js applySongInfo). When only song info changed, LMM isn't run at all.
//
// Visuals chosen in the helper (a shader, the song's own video, or a video clip of your own) go into the project's
// Video settings the way LMM's per-song picker keeps them (shared/lmmproject.js applyVisuals). A clip is copied into
// "<project folder>/clips" so it stays with the mix; your own file is never moved.
//
// A copy of the project is saved beside it first, and put back if anything goes wrong.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const LP = require('../shared/lmmproject');
const names = require('../shared/names');
const { convertToMp3 } = require('./exporter');

function hash(text) {
  return crypto.createHash('sha1').update(text).digest('hex');
}

function readProject(file) {
  const text = fs.readFileSync(file, 'utf8');
  return { text, doc: LP.parse(text), hash: hash(text) };
}

function writeAtomic(file, text) {
  const tmp = file + '.helper-tmp';
  fs.writeFileSync(tmp, text, 'utf8');
  fs.renameSync(tmp, file);
}

function stamp(d = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

// The backup sits beside the project so its song locations (relative paths) still work if it's opened.
function backupName(file, d) {
  const ext = path.extname(file);
  return path.join(path.dirname(file), `${path.basename(file, ext)}.backup-${stamp(d)}${ext}`);
}

// A file name in `dir` that isn't taken: "Name.mp3", "Name (2).mp3", ...
function freeName(dir, base, ext) {
  let f = path.join(dir, base + ext);
  for (let n = 2; fs.existsSync(f); n++) f = path.join(dir, `${base} (${n})${ext}`);
  return f;
}

// Projects saved with "copy songs into the project" keep their songs in <project folder>/songs (LMM's own
// project.py). New songs go there too when the project works that way; YouTube songs always do.
function usesSongsFolder(file, doc) {
  const dir = path.dirname(file);
  if (fs.existsSync(path.join(dir, 'songs'))) return true;
  return doc.songs.some((s) => /^songs\//.test(String(s.relpath || '')));
}

// What a save would change, in words, from the project's tracks and the list in the window.
function describe(beforeUids, items) {
  const keep = items.filter((i) => i.source === 'lmm').map((i) => i.uid);
  const kept = new Set(keep);
  const removed = beforeUids.filter((u) => !kept.has(u)).length;
  const added = items.length - keep.length;
  const stayed = beforeUids.filter((u) => kept.has(u));
  const moved = stayed.join('|') !== keep.join('|');
  return { added, removed, moved, changed: added > 0 || removed > 0 || moved };
}

// The song info in the window, as entries for LP.applySongInfo. uidOf maps a window item to its project track.
function infoEntries(doc, items, uidOf) {
  const songOf = new Map(doc.plan.tracks.map((t) => [String(t.uid), String(t.song_id)]));
  const out = [];
  for (const it of items) {
    const uid = uidOf(it);
    if (!uid || !songOf.has(uid)) continue;
    const e = { uid, songId: songOf.get(uid), noVocals: !!it.noVocals };
    if (it.infoEdited) Object.assign(e, { infoEdited: true, title: it.title, artist: it.artist, cover: it.cover });
    out.push(e);
  }
  return out;
}

// How many song info changes saving would make to the songs already in the project.
function countInfo(doc, items, covers) {
  const trial = JSON.parse(JSON.stringify({ songs: doc.songs, plan: { tracks: doc.plan.tracks }, extra: doc.extra || {} }));
  return LP.applySongInfo(trial, infoEntries(trial, items.filter((i) => i.source === 'lmm'), (i) => i.uid), covers);
}


// ---- video clips that go with a mix ----
// Clips the helper put in a mix's "clips" folder are listed in it, so ones the mix stops using can be cleared away
// (never a clip you put there yourself).
const CLIP_LIST = '.helper-clips.json';
function clipList(dir) {
  try {
    const v = JSON.parse(fs.readFileSync(path.join(dir, CLIP_LIST), 'utf8'));
    return Array.isArray(v) ? v.filter((n) => typeof n === 'string' && n && !/[\\/]/.test(n)) : [];
  } catch (e) {
    return [];
  }
}
function sameFile(a, b) {
  try {
    return path.resolve(a) === path.resolve(b) || fs.realpathSync(a) === fs.realpathSync(b);
  } catch (e) {
    return false;
  }
}
const inside = (dir, f) => {
  const rel = path.relative(path.resolve(dir), path.resolve(f));
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
};
const sizeOf = (f) => {
  try { return fs.statSync(f).size; } catch (e) { return -1; }
};

// Where each song's clip will be for the mix in `dir`. Returns Map(item -> full path), without touching any file
// when `dry`. A clip already in the mix's folder stays where it is; one the mix already points at (same name and
// size) is used as it is; anything else is copied into <dir>/clips (or moved, when the helper unpacked it from a
// song pack only for this).
function placeClips(items, dir, { assigned = () => '', dry = false, onMissing = null } = {}) {
  const out = new Map();
  const clipsDir = path.join(dir, 'clips');
  const done = new Map();   // source path -> where it went (one copy for a clip used twice)
  let listed = null;
  for (const it of items) {
    if (it.visual !== '@clip' || !it.clip) continue;
    const c = it.clip;
    const had = assigned(it);
    if (had && fs.existsSync(had) && path.basename(had) === c.filename && (!c.size || sizeOf(had) === c.size)
      && (!c.path || sameFile(c.path, had) || !fs.existsSync(c.path) || sizeOf(c.path) === sizeOf(had))) {
      out.set(it, had);
      continue;
    }
    if (!c.path || !fs.existsSync(c.path)) {
      if (onMissing) {
        onMissing(it);
        continue;
      }
      throw new Error(`The video clip "${c.filename}" for "${names.displayName(it)}" isn't on this computer${c.device ? ' (it was picked on the phone; save a pack on the phone so the clip comes along)' : ''}. Pick the clip again, or choose another visual.`);
    }
    if (inside(dir, c.path)) {
      // (a clip a song pack unpacked straight into this folder becomes the helper's to tidy up from now on)
      if (c.fromPack && !dry && path.resolve(path.dirname(c.path)) === path.resolve(clipsDir)) {
        if (!listed) listed = clipList(clipsDir);
        listed.push(path.basename(c.path));
        fs.writeFileSync(path.join(clipsDir, CLIP_LIST), JSON.stringify([...new Set(listed)]), 'utf8');
      }
      out.set(it, path.resolve(c.path));
      continue;
    }
    const key = path.resolve(c.path);
    if (done.has(key)) {
      out.set(it, done.get(key));
      continue;
    }
    if (dry) {
      const f = path.join(clipsDir, c.filename);
      done.set(key, f);
      out.set(it, f);
      continue;
    }
    fs.mkdirSync(clipsDir, { recursive: true });
    const ext = path.extname(c.filename) || path.extname(c.path);
    const f = freeName(clipsDir, path.basename(c.filename, path.extname(c.filename)) || 'clip', ext);
    if (c.fromPack) {
      try {
        fs.renameSync(c.path, f);
      } catch (e) {
        fs.copyFileSync(c.path, f);
        fs.rmSync(c.path, { force: true });
      }
    } else fs.copyFileSync(c.path, f);
    if (!listed) listed = clipList(clipsDir);
    listed.push(path.basename(f));
    fs.writeFileSync(path.join(clipsDir, CLIP_LIST), JSON.stringify([...new Set(listed)]), 'utf8');
    done.set(key, f);
    out.set(it, f);
  }
  return out;
}

// After a save: clips the helper put in the mix's "clips" folder that the mix no longer uses are deleted, and so are
// clips a song pack unpacked there that nothing took. `used`: the doc of the saved mix, or a Set of full paths.
function tidyClips(dir, used) {
  const clipsDir = path.join(dir, 'clips');
  if (!(used instanceof Set)) used = clipsUsed(used);
  const unpacked = songPackLib().unpackedList(clipsDir);
  const list = clipList(clipsDir);
  if (!list.length && !unpacked.length) return;
  const left = [];
  for (const n of new Set([...list, ...unpacked])) {
    const f = path.join(clipsDir, n);
    if (used.has(path.resolve(f))) {
      if (list.includes(n)) left.push(n);
    } else fs.rmSync(f, { force: true });
  }
  try {
    fs.rmSync(path.join(clipsDir, songPackLib().UNPACKED_LIST), { force: true });
    if (left.length) fs.writeFileSync(path.join(clipsDir, CLIP_LIST), JSON.stringify(left), 'utf8');
    else {
      fs.rmSync(path.join(clipsDir, CLIP_LIST), { force: true });
      if (!fs.readdirSync(clipsDir).length) fs.rmdirSync(clipsDir);
    }
  } catch (e) {
    // only clutter
  }
}
function clipsUsed(doc) {
  const out = new Set();
  const v = doc && doc.extra && doc.extra.video;
  if (v && v.assignments) for (const a of Object.values(v.assignments)) if (typeof a === 'string' && a.startsWith('@clip:')) out.add(path.resolve(a.slice(6)));
  return out;
}

// The visuals in the window, as entries for LP.applyVisuals.
function visualEntries(doc, items, uidOf, clipAt) {
  const have = new Set(LP.uids(doc));
  const out = [];
  for (const it of items) {
    const uid = uidOf(it);
    if (!uid || !have.has(uid)) continue;
    const e = { uid, visual: it.visual || '' };
    if (it.visual === '@clip') e.clipPath = clipAt.get(it) || '';
    out.push(e);
  }
  return out;
}

// The clip a project track points at now, if any.
function assignedClip(doc, uid) {
  const v = doc && doc.extra && doc.extra.video;
  const a = v && v.mode === 'per_song' && v.assignments ? v.assignments[uid] : '';
  return typeof a === 'string' && a.startsWith('@clip:') ? a.slice(6) : '';
}

function countVisuals(doc, items, shaders, dir) {
  const trial = JSON.parse(JSON.stringify({ plan: { tracks: doc.plan.tracks }, extra: doc.extra || {} }));
  const own = items.filter((i) => i.source === 'lmm');
  const clipAt = placeClips(own, dir, { dry: true, assigned: (i) => assignedClip(doc, i.uid) });
  return LP.applyVisuals(trial, visualEntries(trial, own, (i) => i.uid, clipAt), shaders, { clearUnset: true });
}

async function save({ file, expectHash, items, covers = {}, shaders = {}, runLmm, ytdlp, ffmpeg, bitrate = 320, audioFormat = 'mp3', videos = 'video', onEvent = () => {}, signal }) {
  const before = readProject(file);
  if (expectHash && before.hash !== expectHash) {
    throw new Error('The project has changed since you opened it (maybe it was saved in Lazy Mixtape Maker). Open it again, then make your changes.');
  }
  const orig = before.doc;
  const origUids = LP.uids(orig);
  const known = new Set(origUids);
  for (const it of items) {
    if (it.source === 'lmm' && !known.has(it.uid)) throw new Error(`"${it.title || 'A song'}" isn't in the project any more. Open the project again.`);
    if (it.source === 'device') throw new Error(`"${it.title || 'A phone song'}" hasn't been found on this computer yet. Use "Find phone songs" first, or remove it.`);
  }
  if (items.length < 2) throw new Error('A mix needs at least two songs');
  const what = describe(origUids, items);
  what.info = countInfo(orig, items, covers);
  what.visuals = countVisuals(orig, items, shaders, path.dirname(file));
  if (!what.changed && !what.info && !what.visuals) return { ...what, backup: null };

  const backup = backupName(file);
  fs.copyFileSync(file, backup);
  if (!what.changed) {
    // only song info: no need to bother Lazy Mixtape Maker
    try {
      LP.applySongInfo(orig, infoEntries(orig, items, (i) => i.uid), covers);
      const clipAt = placeClips(items, path.dirname(file), { assigned: (i) => assignedClip(orig, i.uid) });
      LP.applyVisuals(orig, visualEntries(orig, items, (i) => i.uid, clipAt), shaders, { clearUnset: true });
      writeAtomic(file, LP.serialize(orig));
      tidyClips(path.dirname(file), orig);
      const done = readProject(file);
      tidyAfterSave(file, backup, path.join(path.dirname(file), 'songs'), [], []);
      return { ...what, backup, hash: done.hash, project: LP.summarize(done.doc) };
    } catch (e) {
      fs.copyFileSync(backup, file);
      fs.rmSync(backup, { force: true });
      e.message = `${e.message}. The project was put back as it was.`;
      throw e;
    }
  }
  const dir = path.dirname(file);
  const fresh = items.map((it, index) => ({ it, index })).filter((x) => x.it.source !== 'lmm');

  try {
    // 1) the new songs as files Lazy Mixtape Maker can read
    const songsDir = path.join(dir, 'songs');
    const intoSongs = usesSongsFolder(file, orig);
    const files = [];
    for (const { it, index } of fresh) {
      if (signal && signal.aborted) throw new Error('Stopped');
      const label = names.displayName(it);
      onEvent({ type: 'track', index, label, state: 'working' });
      let f;
      if (it.source === 'youtube') {
        fs.mkdirSync(songsDir, { recursive: true });
        const work = path.join(songsDir, '.downloading');
        const got = await ytdlp.download(it.url, work, {
          bitrate, format: audioFormat, videos, kind: it.kind || '', signal, onProgress: (pct) => onEvent({ type: 'progress', index, pct }),
        });
        f = freeName(songsDir, names.safeName(label, 120), path.extname(got) || '.mp3');
        fs.renameSync(got, f);
        try { fs.rmSync(work, { recursive: true, force: true }); } catch (e) { /* leftovers are harmless */ }
        onEvent({ type: 'track', index, label, state: 'downloaded' });
      } else {
        if (!fs.existsSync(it.path)) throw new Error(`The file is gone: ${it.path}`);
        if (!names.lmmReads(it.path)) {
          fs.mkdirSync(songsDir, { recursive: true });
          f = freeName(songsDir, names.safeName(path.basename(it.path, path.extname(it.path)), 120), '.mp3');
          await convertToMp3(ffmpeg, it.path, f, bitrate, signal);
          onEvent({ type: 'track', index, label, state: 'converted' });
        } else if ((intoSongs || it.fromPack) && path.resolve(path.dirname(it.path)) !== path.resolve(songsDir)) {
          // (songs unpacked from a phone's song pack always move into the project, so it doesn't lean on the pack's folder)
          fs.mkdirSync(songsDir, { recursive: true });
          f = freeName(songsDir, path.basename(it.path, path.extname(it.path)), path.extname(it.path));
          if (it.fromPack) {
            // unpacked by the helper and only waiting for this: moved, so there's one copy
            try {
              fs.renameSync(it.path, f);
            } catch (e) {
              fs.copyFileSync(it.path, f);
              fs.rmSync(it.path, { force: true });
            }
            onEvent({ type: 'track', index, label, state: 'moved' });
          } else {
            fs.copyFileSync(it.path, f);
            onEvent({ type: 'track', index, label, state: 'copied' });
          }
        } else {
          f = it.path;
        }
      }
      files.push(f);
    }

    // 2) Lazy Mixtape Maker analyses each one and adds it to the end of the mix
    const newUid = new Map();
    for (let k = 0; k < fresh.length; k++) {
      if (signal && signal.aborted) throw new Error('Stopped');
      const { it, index } = fresh[k];
      const label = names.displayName(it);
      onEvent({ type: 'track', index, label, state: 'analysing' });
      const count = LP.uids(readProject(file).doc).length;
      const r = await runLmm(['edit', file, 'add', files[k]], { signal, cwd: dir });
      const now = readProject(file).doc;
      const after = LP.uids(now);
      if (r.code !== 0 || after.length !== count + 1) {
        const why = (r.err || r.out || '').trim().split(/\r?\n/).filter(Boolean).pop();
        throw new Error(`Lazy Mixtape Maker couldn't add "${label}"${why ? `: ${why.replace(/^Error:\s*/, '')}` : r.code ? ` (it stopped with code ${r.code})` : ''}`);
      }
      newUid.set(it.id, after[after.length - 1]);
      onEvent({ type: 'track', index, label, state: 'added' });
    }

    // 3) the tracks in the new order, then Lazy Mixtape Maker re-plans around them
    const order = items.map((it) => (it.source === 'lmm' ? it.uid : newUid.get(it.id)));
    const cur = readProject(file).doc;
    if (LP.uids(cur).join('|') !== order.join('|')) {
      onEvent({ type: 'stage', text: 'Lazy Mixtape Maker is re-planning the mix…' });
      writeAtomic(file, LP.serialize(LP.withOrder(cur, order)));
      const r = await runLmm(['edit', file, 'replan'], { signal, cwd: dir });
      if (r.code !== 0) {
        const why = (r.err || r.out || '').trim().split(/\r?\n/).filter(Boolean).pop();
        throw new Error(`Lazy Mixtape Maker couldn't re-plan the mix${why ? `: ${why.replace(/^Error:\s*/, '')}` : ` (it stopped with code ${r.code})`}`);
      }
    }

    // 4) put back anything this Lazy Mixtape Maker dropped (fields from a newer version, song locations)
    const final = readProject(file);
    if (LP.uids(final.doc).join('|') !== order.join('|')) throw new Error('The saved project doesn\'t have the songs in the new order');
    let fix = LP.restoreLost(orig, final.doc);
    // 5) the song info: titles, artists and covers on the songs, "remove vocals" on the tracks
    fix += LP.applySongInfo(final.doc, infoEntries(final.doc, items, (i) => (i.source === 'lmm' ? i.uid : newUid.get(i.id))), covers);
    const uidOf = (i) => (i.source === 'lmm' ? i.uid : newUid.get(i.id));
    const clipAt = placeClips(items, dir, { assigned: (i) => assignedClip(final.doc, uidOf(i)) });
    // 6) the visuals: a shader, the song's own video or a clip for each song
    fix += LP.applyVisuals(final.doc, visualEntries(final.doc, items, uidOf, clipAt), shaders, { clearUnset: true });
    if (fix) writeAtomic(file, LP.serialize(final.doc));
    tidyClips(dir, final.doc);
    const done = readProject(file);
    tidyAfterSave(file, backup, songsDir, files, fresh.filter((x) => x.it.fromPack && x.it.path).map((x) => path.dirname(x.it.path)));
    return { ...what, backup, hash: done.hash, project: LP.summarize(done.doc) };
  } catch (e) {
    // a project that's half changed is worse than none: put the copy back
    try {
      fs.copyFileSync(backup, file);
      fs.rmSync(file + '.helper-tmp', { force: true });
      fs.rmSync(backup, { force: true });   // the project is whole again, so the copy is just clutter
    } catch (e2) {
      throw new Error(`${e.message}. Putting the project back failed too; the copy is ${backup}`);
    }
    e.message = `${e.message}. The project was put back as it was.`;
    throw e;
  }
}

// After a save went through: only the newest backup of the project is kept (older helper backups of it are
// deleted), and songs a pack unpacked into the project's "songs" folder that didn't go into the project are
// deleted, so nothing is left taking up room.
function tidyAfterSave(file, backup, songsDir, used, otherDirs = []) {
  const ext = path.extname(file);
  const stem = path.basename(file, ext);
  const re = new RegExp(`^${stem.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.backup-[\\dT-]+${ext.replace('.', '\\.')}$`);
  try {
    for (const n of fs.readdirSync(path.dirname(file))) {
      const f = path.join(path.dirname(file), n);
      if (re.test(n) && path.resolve(f) !== path.resolve(backup)) fs.rmSync(f, { force: true });
    }
  } catch (e) {
    // older backups are only clutter
  }
  const keep = new Set(used.map((f) => path.resolve(f)));
  const own = path.resolve(songsDir);
  for (const d of new Set([own, ...otherDirs.map((x) => path.resolve(x))])) {
    const list = songPackLib().unpackedList(d);
    if (!list.length) continue;
    try {
      if (d === own) {
        for (const n of list) {
          const f = path.join(d, n);
          if (!keep.has(path.resolve(f))) fs.rmSync(f, { force: true });
        }
        fs.rmSync(path.join(d, songPackLib().UNPACKED_LIST), { force: true });
      } else {
        // a "<pack> songs" folder beside the pack: the songs that went into the project moved out of it; the list
        // keeps the rest (Build or a later save may still want them) and the folder goes once it's empty
        const left = list.filter((n) => fs.existsSync(path.join(d, n)));
        if (left.length) fs.writeFileSync(path.join(d, songPackLib().UNPACKED_LIST), JSON.stringify(left), 'utf8');
        else {
          fs.rmSync(path.join(d, songPackLib().UNPACKED_LIST), { force: true });
          if (!fs.readdirSync(d).length) fs.rmdirSync(d);
        }
      }
    } catch (e) {
      // only clutter
    }
  }
}
const songPackLib = () => require('./songpack');

// A mix saved in Lazy Mixtape Maker from a mixtape folder the helper built: put the song info chosen in the helper
// (title, artist, cover, remove vocals) into it. A playlist can't carry covers or "remove vocals", so this is how
// they reach the project. Songs are matched by file name: the folder's files are what LMM analysed.
// tracks: the helper's tracks, each with `file` (its name in the mixtape folder).
function applyToMix({ file, tracks, covers = {}, shaders = {} }) {
  const { doc } = readProject(file);
  const byName = new Map();
  for (const s of doc.songs) {
    const n = String(s.filename || path.basename(String(s.relpath || ''))).toLowerCase();
    if (n) byName.set(n, s);
  }
  const entries = [];
  const withVisual = [];
  let matched = 0;
  const missing = [];
  for (const t of tracks) {
    if (!t.file) continue;
    const song = byName.get(path.basename(t.file).toLowerCase());
    if (!song) {
      if (t.infoEdited || t.noVocals || t.visual) missing.push(names.displayName(t));
      continue;
    }
    matched++;
    if (t.visual) for (const pt of doc.plan.tracks) if (String(pt.song_id) === String(song.id)) withVisual.push({ t, uid: String(pt.uid) });
    const e = { songId: String(song.id), noVocals: !!t.noVocals };
    if (t.infoEdited) Object.assign(e, { infoEdited: true, title: t.title, artist: t.artist, cover: t.cover });
    entries.push(e);
  }
  if (!matched) throw new Error("None of this mixtape's songs are in that project. Pick the mix you saved in Lazy Mixtape Maker from this mixtape's folder.");
  const dir = path.dirname(file);
  const before = LP.serialize(doc);
  let changes = LP.applySongInfo(doc, entries, covers);
  if (withVisual.length) {
    // (songs left on "let Lazy Mixtape Maker choose" keep whatever the mix already had)
    const items = withVisual.map((w) => ({ ...w.t, uid: w.uid }));
    const trial = JSON.parse(before);
    const dryAt = placeClips(items, dir, { dry: true, assigned: (i) => assignedClip(trial, i.uid) });
    if (LP.applyVisuals(trial, visualEntries(trial, items, (i) => i.uid, dryAt), shaders)) {
      const clipAt = placeClips(items, dir, { assigned: (i) => assignedClip(doc, i.uid) });
      changes += LP.applyVisuals(doc, visualEntries(doc, items, (i) => i.uid, clipAt), shaders);
    }
  }
  if (!changes) return { matched, missing, changes, backup: null };
  const backup = backupName(file);
  fs.copyFileSync(file, backup);
  writeAtomic(file, LP.serialize(doc));
  tidyClips(dir, doc);
  return { matched, missing, changes, backup };
}

module.exports = { readProject, save, applyToMix, describe, countInfo, countVisuals, infoEntries, visualEntries, placeClips, tidyClips, backupName, usesSongsFolder, hash, CLIP_LIST };
