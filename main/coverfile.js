// The cover that is inside a song's own file, for the song info box to show ("Use the file's own").
// Like Lazy Mixtape Maker (lazy_mixtape_maker/audio_io.py extract_cover): the picture stored in the file, or for a
// music video a frame one second in. Returned as a small JPEG in base64, or null when the file has none.
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const names = require('../shared/names');
const { projectSongFile } = require('./preview');

function fileOf(track, projectFile) {
  if (track.source === 'local') return track.path && fs.existsSync(track.path) ? track.path : null;
  if (track.source === 'lmm') return projectFile ? projectSongFile(projectFile, track.songId) : null;
  return null;
}

function extract(ffmpeg, file) {
  return new Promise((resolve) => {
    if (!ffmpeg) return resolve(null);
    const out = path.join(os.tmpdir(), `lmmh-cover-${crypto.randomBytes(6).toString('hex')}.jpg`);
    const pre = names.isVideo(file) ? ['-ss', '1'] : [];
    const args = ['-hide_banner', '-loglevel', 'error', '-nostdin', '-y', ...pre, '-i', file, '-an', '-frames:v', '1',
      '-vf', 'scale=600:600:force_original_aspect_ratio=decrease', '-q:v', '3', out];
    const p = spawn(ffmpeg, args, { windowsHide: true });
    p.on('error', () => resolve(null));
    p.on('close', (code) => {
      try {
        if (code === 0 && fs.existsSync(out) && fs.statSync(out).size > 0) return resolve(fs.readFileSync(out).toString('base64'));
        return resolve(null);
      } finally {
        fs.rmSync(out, { force: true });
      }
    });
  });
}

async function get(track, { ffmpeg, projectFile } = {}) {
  const f = fileOf(track || {}, projectFile);
  return f ? extract(ffmpeg, f) : null;
}

module.exports = { get };
