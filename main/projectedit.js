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

async function save({ file, expectHash, items, covers = {}, runLmm, ytdlp, ffmpeg, bitrate = 320, audioFormat = 'mp3', videos = 'video', onEvent = () => {}, signal }) {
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
  if (!what.changed && !what.info) return { ...what, backup: null };

  const backup = backupName(file);
  fs.copyFileSync(file, backup);
  if (!what.changed) {
    // only song info: no need to bother Lazy Mixtape Maker
    try {
      LP.applySongInfo(orig, infoEntries(orig, items, (i) => i.uid), covers);
      writeAtomic(file, LP.serialize(orig));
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
    if (fix) writeAtomic(file, LP.serialize(final.doc));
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
function applyToMix({ file, tracks, covers = {} }) {
  const { doc } = readProject(file);
  const byName = new Map();
  for (const s of doc.songs) {
    const n = String(s.filename || path.basename(String(s.relpath || ''))).toLowerCase();
    if (n) byName.set(n, s);
  }
  const entries = [];
  let matched = 0;
  const missing = [];
  for (const t of tracks) {
    if (!t.file) continue;
    const song = byName.get(path.basename(t.file).toLowerCase());
    if (!song) {
      if (t.infoEdited || t.noVocals) missing.push(names.displayName(t));
      continue;
    }
    matched++;
    const e = { songId: String(song.id), noVocals: !!t.noVocals };
    if (t.infoEdited) Object.assign(e, { infoEdited: true, title: t.title, artist: t.artist, cover: t.cover });
    entries.push(e);
  }
  if (!matched) throw new Error("None of this mixtape's songs are in that project. Pick the mix you saved in Lazy Mixtape Maker from this mixtape's folder.");
  const changes = LP.applySongInfo(doc, entries, covers);
  if (!changes) return { matched, missing, changes, backup: null };
  const backup = backupName(file);
  fs.copyFileSync(file, backup);
  writeAtomic(file, LP.serialize(doc));
  return { matched, missing, changes, backup };
}

module.exports = { readProject, save, applyToMix, describe, countInfo, infoEntries, backupName, usesSongsFolder, hash };
