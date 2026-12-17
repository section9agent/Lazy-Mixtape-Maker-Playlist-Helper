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

async function save({ file, expectHash, items, runLmm, ytdlp, ffmpeg, bitrate = 320, audioFormat = 'mp3', videos = 'video', onEvent = () => {}, signal }) {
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
  if (!what.changed) return { ...what, backup: null };

  const backup = backupName(file);
  fs.copyFileSync(file, backup);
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
          fs.copyFileSync(it.path, f);
          onEvent({ type: 'track', index, label, state: 'copied' });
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
    if (LP.restoreLost(orig, final.doc)) writeAtomic(file, LP.serialize(final.doc));
    const done = readProject(file);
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

module.exports = { readProject, save, describe, backupName, usesSongsFolder, hash };
