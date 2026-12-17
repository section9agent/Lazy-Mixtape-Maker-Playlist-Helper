// Writes your song info (title, artist and cover picture) into the song files of a built mixtape folder, so
// Lazy Mixtape Maker shows them when it opens the playlist: it reads a song's title and artist from the file's
// tags and its cover from the picture inside the file (lazy_mixtape_maker/audio_io.py).
//
// Only the copies in the mixtape folder are changed, never your original files. ffmpeg copies the sound as it
// is (no re-encoding) into a new file with the new tags, which then replaces the old copy.
//
// What each kind of file gets:
//   .mp3 .flac .m4a      title, artist and cover
//   .wav                 title and artist (WAV files can't hold a cover picture)
//   music videos         title and artist; Lazy Mixtape Maker uses a frame of the video as its cover anyway
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const names = require('../shared/names');

const COVER_EXTS = ['.mp3', '.flac', '.m4a'];

function canCover(file) {
  return COVER_EXTS.includes(names.extOf(file));
}

// What the file should say, as a short fingerprint, so a later build only retags songs whose info changed.
function signature(t) {
  if (!t.infoEdited) return '';
  return crypto.createHash('sha1').update([t.title, t.artist, t.cover === undefined ? '*file*' : t.cover].join('\u0001')).digest('hex').slice(0, 12);
}

function run(ffmpeg, args, signal) {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpeg, args, { windowsHide: true });
    let err = '';
    p.stderr.on('data', (d) => { err += d; });
    if (signal) signal.addEventListener('abort', () => p.kill(), { once: true });
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(err.trim().split('\n').pop() || `ffmpeg stopped (code ${code})`))));
  });
}

// t: { title, artist, cover } with cover '' (take the picture out), a key into `covers` (put this picture in)
// or undefined (keep whatever picture the file has).
async function tag(ffmpeg, file, t, covers = {}, signal) {
  if (!ffmpeg) throw new Error('ffmpeg is missing, so the song info could not be written into the file');
  const ext = names.extOf(file);
  const video = names.isVideo(file);
  const tmp = path.join(path.dirname(file), `.tagging-${process.pid}-${Date.now()}${ext}`);
  const pic = !video && canCover(file) && t.cover ? covers[t.cover] : null;
  const picFile = pic ? tmp + '.jpg' : null;
  const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', '-i', file];
  if (picFile) {
    fs.writeFileSync(picFile, Buffer.from(pic, 'base64'));
    args.push('-i', picFile);
  }
  if (video) {
    args.push('-map', '0', '-c', 'copy');
  } else if (picFile) {
    args.push('-map', '0:a', '-map', '1:0', '-c', 'copy', '-disposition:v:0', 'attached_pic',
      '-metadata:s:v:0', 'title=Album cover', '-metadata:s:v:0', 'comment=Cover (front)');
  } else if (t.cover === '' || !canCover(file)) {
    args.push('-map', '0:a', '-c', 'copy');   // no picture (WAV can't hold one anyway)
  } else {
    args.push('-map', '0', '-c', 'copy');     // keep the picture the file already has
  }
  args.push('-map_metadata', '0', '-metadata', `title=${t.title || ''}`, '-metadata', `artist=${t.artist || ''}`);
  if (ext === '.mp3') args.push('-id3v2_version', '3', '-write_id3v1', '1');
  if (ext === '.wav') args.push('-write_id3v2', '1');
  if (ext === '.m4a' || ext === '.mp4' || ext === '.m4v' || ext === '.mov') args.push('-movflags', '+faststart');
  args.push(tmp);
  try {
    await run(ffmpeg, args, signal);
    if (!fs.existsSync(tmp) || fs.statSync(tmp).size === 0) throw new Error('ffmpeg wrote an empty file');
    fs.renameSync(tmp, file);
  } finally {
    fs.rmSync(tmp, { force: true });
    if (picFile) fs.rmSync(picFile, { force: true });
  }
  return { cover: !!picFile, coverRemoved: t.cover === '' && canCover(file) && !video };
}

module.exports = { tag, signature, canCover, COVER_EXTS };
