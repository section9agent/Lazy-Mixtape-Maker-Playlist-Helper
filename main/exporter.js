// Builds the mixtape folder Lazy Mixtape Maker opens:
//
//   My Mix/
//     01 - Artist - Title.mp3     every song, numbered in mixtape order (MP3 or FLAC; music videos as MP4)
//     My Mix.m3u8                 the order, as plain file names (portable)
//     My Mix.lmmhelper            this helper's session, to change the song list later
//
// Songs already in the folder from an earlier run are kept, so a stopped or failed build can just be run again.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const names = require('../shared/names');
const Session = require('../shared/session');
const tagger = require('./tagger');
const songPack = require('./songpack');

function convertToMp3(ffmpeg, src, dest, bitrate = 320, signal) {
  return new Promise((resolve, reject) => {
    if (!ffmpeg) return reject(new Error('ffmpeg is missing, so this file type cannot be converted'));
    const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-i', src, '-map', '0:a:0',
      '-c:a', 'libmp3lame', '-b:a', `${bitrate}k`, '-map_metadata', '0', '-id3v2_version', '3', dest];
    const p = spawn(ffmpeg, args, { windowsHide: true });
    let err = '';
    p.stderr.on('data', (d) => { err += d; });
    if (signal) signal.addEventListener('abort', () => p.kill(), { once: true });
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve(dest) : reject(new Error(err.trim().split('\n').pop() || `ffmpeg stopped (code ${code})`))));
  });
}

function moveFile(src, dest) {
  try {
    fs.renameSync(src, dest);
  } catch (e) {
    if (e.code !== 'EXDEV') throw e;
    fs.copyFileSync(src, dest);
    fs.unlinkSync(src);
  }
}

function sameSong(a, b) {
  return a && b && a.source === b.source && (a.url || a.path || a.id) === (b.url || b.path || b.id);
}

// What a YouTube song is saved as: a music video stays a video (MP4) unless only sound is wanted; songs are
// MP3 or FLAC. A song whose kind isn't known yet is planned as sound, and renamed if it turns out a video.
function youtubeExt(t, settings) {
  if (t.kind === 'video' && settings.videos !== 'audio') return '.mp4';
  return settings.audioFormat === 'flac' ? '.flac' : '.mp3';
}

// The file name of every song, in mixtape order (numbered, no two the same).
function planFiles(tracks, settings) {
  const used = new Set();
  return tracks.map((t, i) => {
    let ext = '.mp3';
    if (t.source === 'youtube') ext = youtubeExt(t, settings);
    else {
      const srcExt = names.extOf(t.path || t.filename);
      if (names.lmmReads(srcExt)) ext = srcExt;
    }
    let file = names.trackFileName(t, i, tracks.length, ext, settings.numbered !== false);
    let n = 2;
    while (used.has(file.toLowerCase())) {
      file = file.replace(/( \(\d+\))?(\.[^.]+)$/, ` (${n++})$2`);
    }
    used.add(file.toLowerCase());
    return file;
  });
}

async function build({ session, parentDir, ytdlp, ffmpeg, onEvent = () => {}, signal }) {
  const settings = { ...Session.DEFAULT_SETTINGS, ...(session.settings || {}) };
  const tracks = session.tracks.map((t) => ({ ...t }));
  if (!tracks.length) throw new Error('The mixtape has no songs yet');
  const unresolved = tracks.filter((t) => t.source === 'device');
  if (unresolved.length) {
    throw new Error(`${unresolved.length} phone song(s) haven't been found on this computer yet. Use "Find phone songs" first, or remove them.`);
  }
  const folderName = names.safeName(session.name, 80);
  const dir = path.join(parentDir, folderName);
  const work = path.join(dir, '.downloading');
  fs.mkdirSync(dir, { recursive: true });

  const sessionFile = path.join(dir, folderName + Session.EXT);
  let previous = null;
  try {
    previous = Session.parse(fs.readFileSync(sessionFile, 'utf8'));
  } catch (e) {
    previous = null;
  }

  // What an earlier build learned about each YouTube item (song or video) still holds.
  if (previous) {
    for (const t of tracks) {
      if (t.source !== 'youtube' || t.kind) continue;
      const p = previous.tracks.find((x) => sameSong(x, t) && x.kind);
      if (p) t.kind = p.kind;
    }
  }

  const files = planFiles(tracks, settings);
  const keyOf = (t) => `${t.source}|${t.url || t.path || t.id}`;

  // Songs from an earlier build that now sit at a different number are moved aside first and put back under
  // their new name, so reordering never downloads a song again (and two songs can safely swap places).
  const staged = new Map();
  if (previous) {
    fs.mkdirSync(work, { recursive: true });
    for (const p of previous.tracks) {
      if (!p.file || !fs.existsSync(path.join(dir, p.file))) continue;
      const i = tracks.findIndex((t) => sameSong(t, p));
      if (i < 0 || files[i] === p.file || staged.has(keyOf(p))) continue;
      // A different kind of file than wanted now (MP3 -> FLAC, say): not reused; it moves to "removed" below.
      if (names.extOf(p.file) !== names.extOf(files[i])) continue;
      const tmp = path.join(work, `reuse-${staged.size}${names.extOf(p.file)}`);
      moveFile(path.join(dir, p.file), tmp);
      staged.set(keyOf(p), tmp);
    }
  }

  const done = [];
  const failed = [];

  for (let i = 0; i < tracks.length; i++) {
    if (signal && signal.aborted) throw new Error('Stopped');
    const t = tracks[i];
    let dest = path.join(dir, files[i]);
    const label = names.displayName(t);
    onEvent({ type: 'track', index: i, total: tracks.length, label, state: 'working' });
    try {
      const prevT = previous && previous.tracks.find((p) => sameSong(p, t) && p.file === files[i]);
      const prevAny = previous && previous.tracks.find((p) => sameSong(p, t) && p.file);
      const wasTagged = (prevAny && prevAny.tagged) || '';
      const sig = tagger.signature(t);
      let fresh = true;
      let youtubeFile = null;
      // A local song whose own info you went back to: copy the original again rather than keep the old tags.
      if (wasTagged && !sig && t.source === 'local' && fs.existsSync(t.path)) {
        if (staged.has(keyOf(t))) {
          fs.rmSync(staged.get(keyOf(t)), { force: true });
          staged.delete(keyOf(t));
        }
        if (fs.existsSync(dest)) fs.rmSync(dest);
      }
      if (staged.has(keyOf(t))) {
        fresh = false;
        moveFile(staged.get(keyOf(t)), dest);
        staged.delete(keyOf(t));
        onEvent({ type: 'track', index: i, label, state: 'kept' });
      } else if (fs.existsSync(dest) && fs.statSync(dest).size > 0 && (prevT || t.source !== 'youtube')) {
        fresh = false;
        onEvent({ type: 'track', index: i, label, state: 'kept' });
      } else if (t.source === 'youtube') {
        // downloaded already for a song pack: moved in from there
        const ok = settings.audioFormat === 'flac' ? ['.flac'] : ['.mp3'];
        if (settings.videos !== 'audio' && t.kind !== 'song') ok.push('.mp4');
        const cached = songPack.findDownload(songPack.downloadsDir(parentDir), t, ok);
        if (cached) {
          fs.mkdirSync(work, { recursive: true });
          const tmp = path.join(work, `cached${path.extname(cached)}`);
          moveFile(cached, tmp);
          youtubeFile = tmp;
        }
        const got = youtubeFile || await ytdlp.download(t.url, work, {
          bitrate: settings.bitrate,
          format: settings.audioFormat,
          videos: settings.videos,
          kind: t.kind || '',
          signal,
          onProgress: (pct) => onEvent({ type: 'progress', index: i, pct }),
        });
        const gotExt = names.extOf(got);
        if (gotExt && gotExt !== names.extOf(files[i])) {
          // It turned out to be a music video (or the other way round): same name, the right extension.
          let f = files[i].slice(0, -names.extOf(files[i]).length) + gotExt;
          for (let n = 2; files.some((x, j) => j !== i && x.toLowerCase() === f.toLowerCase()); n++) {
            f = files[i].slice(0, -names.extOf(files[i]).length) + ` (${n})` + gotExt;
          }
          files[i] = f;
          dest = path.join(dir, f);
        }
        if (!t.kind && settings.videos !== 'audio') t.kind = names.isVideo(got) ? 'video' : 'song';
        moveFile(got, dest);
        onEvent({ type: 'track', index: i, label, state: youtubeFile ? 'kept' : 'downloaded' });
      } else {
        if (!fs.existsSync(t.path)) throw new Error(`The file is gone: ${t.path}`);
        if (names.lmmReads(t.path)) fs.copyFileSync(t.path, dest);   // music videos included, as they are
        else await convertToMp3(ffmpeg, t.path, dest, settings.bitrate, signal);
        onEvent({ type: 'track', index: i, label, state: names.lmmReads(t.path) ? 'copied' : 'converted' });
      }
      // your song info into the folder's copy of the file
      t.tagged = wasTagged && !fresh ? wasTagged : '';
      const want = sig || (wasTagged && !fresh ? 'reset' : '');
      if (want && want !== t.tagged) {
        try {
          await tagger.tag(ffmpeg, dest, sig ? t : { title: t.title, artist: t.artist }, session.covers || {}, signal);
          t.tagged = sig;
          onEvent({ type: 'track', index: i, label, state: 'tagged' });
        } catch (e) {
          if (signal && signal.aborted) throw new Error('Stopped');
          onEvent({ type: 'stage', text: `The song info couldn't be written into "${label}": ${e.message}. Lazy Mixtape Maker will show the file's own.` });
        }
      }
      done.push({ ...t, file: files[i] });
    } catch (e) {
      if (signal && signal.aborted) throw new Error('Stopped');
      failed.push({ index: i, label, error: e.message });
      onEvent({ type: 'track', index: i, label, state: 'failed', error: e.message });
    }
  }

  // Files from an earlier build that no longer belong to the mixtape (removed songs) would confuse anyone
  // opening the folder, so they move into a "removed" folder instead of being deleted.
  const removed = path.join(dir, 'removed');
  const keep = new Set(files.map((f) => f.toLowerCase()));
  const toRemove = [];
  if (previous) {
    for (const p of previous.tracks) {
      const f = p.file && path.join(dir, p.file);
      if (f && !keep.has(p.file.toLowerCase()) && fs.existsSync(f)) toRemove.push([f, p.file]);
    }
  }
  let n = 0;
  for (const tmp of staged.values()) toRemove.push([tmp, `unused-${++n}${names.extOf(tmp)}`]);
  for (const [src, name] of toRemove) {
    fs.mkdirSync(removed, { recursive: true });
    moveFile(src, path.join(removed, name));
  }

  const playlistFile = path.join(dir, folderName + '.m3u8');
  fs.writeFileSync(playlistFile, names.m3u8(session.name, done), 'utf8');
  const out = Session.create(session.name, tracks, settings, session.app, null, session.covers);   // tracks now know their kind
  out.created = session.created || out.created;
  out.tracks = out.tracks.map((t, i) => ({ ...t, file: done.find((d) => d.id === t.id) ? files[i] : '' }));
  fs.writeFileSync(sessionFile, JSON.stringify({ ...out, saved: new Date().toISOString() }, null, 2), 'utf8');
  try {
    fs.rmSync(work, { recursive: true, force: true });
  } catch (e) {
    // leftovers in .downloading are harmless
  }
  return { dir, playlistFile, sessionFile, done: done.length, failed };
}

module.exports = { build, planFiles, youtubeExt, convertToMp3 };
