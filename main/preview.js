// Song previews on the desktop: what to play for a song in the list or in search results.
//   your files       played where they are
//   songs in a mix   the file the Lazy Mixtape Maker project points to
//   YouTube          a small copy fetched by yt-dlp into a temporary folder (the sound only, or YouTube's 360p
//                    MP4 for a music video), kept for a while so the same song plays again at once
const fs = require('fs');
const crypto = require('crypto');
const { spawn } = require('child_process');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const names = require('../shared/names');
const LP = require('../shared/lmmproject');

const KEEP = 30;   // previews kept in the temporary folder

function cacheDir() {
  return path.join(os.tmpdir(), 'lmm-playlist-helper-previews');
}

function media(file) {
  return { url: pathToFileURL(file).href, video: names.isVideo(file) || /\.mp4$/i.test(file), file };
}

function tidy(dir) {
  try {
    const files = fs.readdirSync(dir).map((f) => path.join(dir, f)).filter((f) => fs.statSync(f).isFile())
      .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
    for (const f of files.slice(KEEP)) fs.rmSync(f, { force: true });
  } catch (e) {
    // a messy temp folder is harmless
  }
}

// A quick MP3 copy (first 10 minutes) of a file the window can't play as it is: AVI, WMA, APE and the like.
function toMp3(ffmpeg, src, signal) {
  const dir = cacheDir();
  fs.mkdirSync(dir, { recursive: true });
  const st = fs.statSync(src);
  const out = path.join(dir, 'local-' + crypto.createHash('sha1').update(`${src}|${st.size}|${st.mtimeMs}`).digest('hex').slice(0, 16) + '.mp3');
  if (fs.existsSync(out) && fs.statSync(out).size > 0) return Promise.resolve(out);
  return new Promise((resolve, reject) => {
    if (!ffmpeg) return reject(new Error('ffmpeg is missing, so this file can\'t be previewed'));
    const p = spawn(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-i', src, '-vn', '-t', '600',
      '-c:a', 'libmp3lame', '-b:a', '160k', out + '.part.mp3'], { windowsHide: true });
    let err = '';
    p.stderr.on('data', (d) => { err += d; });
    if (signal) signal.addEventListener('abort', () => p.kill(), { once: true });
    p.on('error', reject);
    p.on('close', (code) => {
      if (code !== 0) return reject(new Error(err.trim().split('\n').pop() || 'This file couldn\'t be previewed'));
      fs.renameSync(out + '.part.mp3', out);
      tidy(dir);
      resolve(out);
    });
  });
}

// The file a Lazy Mixtape Maker project uses for one of its songs.
function projectSongFile(projectFile, songId) {
  const doc = LP.parse(fs.readFileSync(projectFile, 'utf8'));
  const song = (doc.songs || []).find((s) => String(s.id) === String(songId));
  if (!song) return null;
  const base = path.dirname(projectFile);
  const tries = [song.path, song.relpath && path.resolve(base, song.relpath), song.filename && path.join(base, 'songs', song.filename),
    song.filename && path.join(base, song.filename)].filter(Boolean);
  return tries.find((f) => fs.existsSync(f)) || null;
}

function videoIdOf(url) {
  const m = /[?&]v=([\w-]{11})/.exec(url) || /youtu\.be\/([\w-]{11})/.exec(url);
  return m ? m[1] : '';
}

async function get(track, { ytdlp, ffmpeg, projectFile, signal } = {}) {
  const t = track || {};
  let file = null;
  if (t.source === 'local') {
    if (!t.path || !fs.existsSync(t.path)) throw new Error('That file is no longer there');
    file = t.path;
  } else if (t.source === 'lmm') {
    file = projectFile && projectSongFile(projectFile, t.songId);
    if (!file) throw new Error('The project\'s file for this song wasn\'t found');
  }
  if (file) {
    if (t.convert) return { ...media(await toMp3(ffmpeg, file, signal)), video: false };
    return { ...media(file), canConvert: true };
  }
  if (t.source === 'device' && t.ytUrl) return get({ source: 'youtube', url: t.ytUrl, videoId: videoIdOf(t.ytUrl), kind: t.kind }, { ytdlp, signal });
  if (t.source === 'device') throw new Error('This song is still on the phone. Find it on this computer first (or send it in a song pack).');
  if (t.source !== 'youtube' || !t.url) throw new Error('Nothing to play for this song');
  const dir = cacheDir();
  const id = /^[\w-]{11}$/.test(t.videoId || '') ? t.videoId : '';
  if (id && fs.existsSync(dir)) {
    const have = fs.readdirSync(dir).find((f) => f.startsWith(`preview-${id}-`) && (t.kind === 'video') === /\.mp4$/i.test(f));
    if (have) {
      const f = path.join(dir, have);
      fs.utimesSync(f, new Date(), new Date());
      return media(f);
    }
  }
  const f = await ytdlp.preview(t.url, dir, { kind: t.kind || '', signal });
  tidy(dir);
  return media(f);
}

module.exports = { get, cacheDir, projectSongFile, toMp3 };
