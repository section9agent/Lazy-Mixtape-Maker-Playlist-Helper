// "Make smaller": a copy of a video (a song's own music video, or a clip picked as a song's visual) re-encoded so it
// takes less space. The original is never touched; the copy goes into its own folder, and the song points at the
// copy once you press Save in its song info box.
//
// H.265 (HEVC) by default: about half the size of H.264 for the same picture. Lazy Mixtape Maker reads it (its
// ffmpeg decodes it), and the previews play it where the computer's graphics chip can (Windows, Mac, Android).
// H.264 is the choice that plays everywhere, the previews on Linux and the Steam Deck included.
// A clip plays silently in the mix, so its copy has no sound; a song's own video keeps its sound as it is (copied,
// not re-encoded, so the music the mix is made from doesn't change), and stays in step with the picture.
const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');

const CODECS = {
  h265: { enc: 'libx265', args: ['-preset', 'fast', '-crf', '26', '-tag:v', 'hvc1', '-x265-params', 'log-level=error'], name: 'H.265' },
  h264: { enc: 'libx264', args: ['-preset', 'medium', '-crf', '22'], name: 'H.264' },
};
// sound the mp4 copy can carry as it is
const COPY_AUDIO = new Set(['aac', 'mp3', 'opus', 'alac', 'ac3', 'eac3', 'flac']);

let encodersOf = new Map();
function encoders(ffmpeg) {
  if (encodersOf.has(ffmpeg)) return encodersOf.get(ffmpeg);
  const p = new Promise((resolve) => {
    execFile(ffmpeg, ['-hide_banner', '-encoders'], { maxBuffer: 4e6 }, (err, out) => resolve(err ? '' : String(out)));
  });
  encodersOf.set(ffmpeg, p);
  return p;
}

// What ffmpeg says about a video: { duration (s), width, height, vcodec, acodec, bitrate }.
function probe(ffmpeg, file) {
  return new Promise((resolve) => {
    execFile(ffmpeg, ['-hide_banner', '-i', file], { maxBuffer: 4e6 }, (_err, _out, err) => {
      const t = String(err || '');
      const d = /Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/.exec(t);
      const br = /bitrate: (\d+) kb\/s/.exec(t);
      // the first video stream that isn't a cover picture
      const v = t.split('\n').find((l) => /Stream #.*Video:/.test(l) && !/attached pic/.test(l)) || '';
      const a = t.split('\n').find((l) => /Stream #.*Audio:/.test(l)) || '';
      const wh = /, (\d{2,5})x(\d{2,5})/.exec(v);
      const rot = /rotate\s*:\s*(-?\d+)/.exec(t) || /rotation of (-?\d+)/.exec(t);
      let [w, h] = wh ? [Number(wh[1]), Number(wh[2])] : [0, 0];
      if (rot && Math.abs(Number(rot[1])) % 180 === 90) [w, h] = [h, w];
      resolve({
        duration: d ? Number(d[1]) * 3600 + Number(d[2]) * 60 + Number(d[3]) : 0,
        width: w, height: h,
        vcodec: (/Video: (\w+)/.exec(v) || [])[1] || '',
        acodec: (/Audio: (\w+)/.exec(a) || [])[1] || '',
        bitrate: br ? Number(br[1]) * 1000 : 0,
      });
    });
  });
}

function freeSpace(dir) {
  try {
    const st = fs.statfsSync(dir);
    return Number(st.bavail) * Number(st.bsize);
  } catch (e) {
    return Infinity;
  }
}

const sizeText = (n) => (n >= 1e9 ? `${(n / 1e9).toFixed(1)} GB` : n >= 1e6 ? `${Math.round(n / 1e6)} MB` : `${Math.max(1, Math.round(n / 1e3))} KB`);

// The copy's name: the original's, with "(smaller)" (and a number if that's taken by another file).
function copyName(dir, file) {
  const stem = path.basename(file, path.extname(file)).replace(/ \(smaller( \d+)?\)$/, '');
  for (let n = 1; n < 1000; n++) {
    const cand = path.join(dir, `${stem} (smaller${n > 1 ? ` ${n}` : ''}).mp4`);
    if (!fs.existsSync(cand)) return cand;
  }
  throw new Error(`Couldn't find a free name for the smaller copy of ${path.basename(file)}`);
}

// Makes the smaller copy. opts: { codec: 'h265'|'h264', maxSide: 0 (keep) or 1080/720, sound: true (a song's own
// video) or false (a clip), onProgress(fraction), signal }. Returns { file, size, before, codec, width, height,
// kept: 'copy' } or, when the copy doesn't come out smaller, { kept: 'original', before, after } (copy deleted).
async function shrink(ffmpeg, input, outDir, { codec = 'h265', maxSide = 1080, sound = true, onProgress, signal } = {}) {
  if (!ffmpeg) throw new Error("ffmpeg isn't set up, so videos can't be made smaller");
  const st = fs.statSync(input);
  const info = await probe(ffmpeg, input);
  if (!info.width) throw new Error(`${path.basename(input)} has no picture that ffmpeg can read`);
  let pick = CODECS[codec] || CODECS.h265;
  let note = '';
  const have = await encoders(ffmpeg);
  if (!have.includes(pick.enc)) {
    if (!have.includes(CODECS.h264.enc)) throw new Error("This computer's ffmpeg can't encode H.265 or H.264 video");
    note = `This computer's ffmpeg has no ${pick.name} encoder, so the copy is H.264.`;
    pick = CODECS.h264;
  }
  fs.mkdirSync(outDir, { recursive: true });
  if (freeSpace(outDir) < st.size + 64 * 1024 * 1024) {
    const e = new Error(`There isn't enough free space in ${outDir} for the smaller copy: it may need up to ${sizeText(st.size)}, and there's ${sizeText(freeSpace(outDir))} free.`);
    e.plain = true;
    throw e;
  }
  const out = copyName(outDir, input);
  const tmp = `${out}.part`;
  // the shorter side at most maxSide (a portrait phone video too); always even, as the encoders need
  const short = Math.min(info.width, info.height);
  const scale = maxSide && short > maxSide
    ? (info.width >= info.height ? `scale=-2:${maxSide}` : `scale=${maxSide}:-2`)
    : 'scale=trunc(iw/2)*2:trunc(ih/2)*2';
  // A cap on the copy's bitrate, so a very grainy video (which a quality setting alone can make bigger) still
  // shrinks: 60% of what the original uses, but never below a fair rate for the picture size (the same one the
  // phone app asks its encoder for), so a video that's already small isn't squeezed further and left blurry.
  const shortOut = maxSide && short > maxSide ? maxSide : short;
  const outPixels = info.width && info.height ? (info.width * info.height * (shortOut / short) ** 2) : 1920 * 1080;
  const fair = outPixels * 30 * (codec === 'h264' ? 0.13 : 0.085);
  const total = info.bitrate || (info.duration ? (st.size * 8) / info.duration : 0);
  const videoBps = total ? Math.max(total - (sound && info.acodec ? 256000 : 0), total / 2) : 0;
  const cap = videoBps ? Math.round(Math.max(videoBps * 0.6, fair)) : 0;
  const capArgs = cap ? ['-maxrate', String(cap), '-bufsize', String(cap * 2)] : [];
  const audio = !sound || !info.acodec ? ['-an'] : COPY_AUDIO.has(info.acodec) ? ['-map', '0:a:0', '-c:a', 'copy'] : ['-map', '0:a:0', '-c:a', 'aac', '-b:a', '256k'];
  const args = ['-hide_banner', '-nostdin', '-y', '-i', input, '-map', '0:V:0',
    '-vf', scale, '-c:v', pick.enc, ...pick.args, ...capArgs, '-pix_fmt', 'yuv420p',
    ...audio, '-map_metadata', '0', '-movflags', '+faststart', '-progress', 'pipe:1', '-nostats', '-f', 'mp4', tmp];
  await new Promise((resolve, reject) => {
    const p = spawn(ffmpeg, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let err = '';
    let buf = '';
    const stop = () => p.kill('SIGKILL');
    if (signal) {
      if (signal.aborted) stop();
      signal.addEventListener('abort', stop, { once: true });
    }
    p.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        const m = /^out_time_us=(\d+)/.exec(line);
        if (m && info.duration && onProgress) onProgress(Math.min(1, Number(m[1]) / 1e6 / info.duration));
      }
    });
    p.stderr.on('data', (d) => { err = (err + d).slice(-4000); });
    p.on('error', reject);
    p.on('close', (code) => {
      if (signal) signal.removeEventListener('abort', stop);
      if (signal && signal.aborted) reject(Object.assign(new Error('Stopped. The video is as it was.'), { plain: true }));
      else if (code === 0) resolve();
      else reject(new Error(`ffmpeg couldn't re-encode ${path.basename(input)}: ${err.trim().split('\n').slice(-2).join(' ') || `it stopped with code ${code}`}`));
    });
  }).catch((e) => {
    fs.rmSync(tmp, { force: true });
    throw e;
  });
  const after = fs.statSync(tmp).size;
  if (after >= st.size * 0.95) {
    fs.rmSync(tmp, { force: true });
    return { kept: 'original', before: st.size, after, codec: pick.name, note };
  }
  fs.renameSync(tmp, out);
  const got = await probe(ffmpeg, out);
  return { kept: 'copy', file: out, size: after, before: st.size, codec: pick.name, width: got.width, height: got.height, duration: got.duration, sourceDuration: info.duration, note };
}

module.exports = { shrink, probe, copyName, CODECS };
