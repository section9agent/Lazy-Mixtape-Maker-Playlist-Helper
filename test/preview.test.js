const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const { fileURLToPath } = require('url');
const P = require('../main/preview');
const ffmpeg = require('ffmpeg-static');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lmmh-prev-'));
const tone = (file, extra = []) => execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=2', ...extra, file]);

test('your own files play where they are; AVI and the like get an MP3 copy', async () => {
  const d = tmp();
  const mp3 = path.join(d, 'Song.mp3');
  tone(mp3);
  const a = await P.get({ source: 'local', path: mp3 });
  assert.strictEqual(fileURLToPath(a.url), mp3);
  assert.strictEqual(a.video, false);
  assert.strictEqual(a.canConvert, true);
  const avi = path.join(d, 'Clip.avi');
  execFileSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=160x120:duration=2',
    '-f', 'lavfi', '-i', 'sine=duration=2', '-shortest', '-c:v', 'mpeg4', '-c:a', 'mp3', avi]);
  const v = await P.get({ source: 'local', path: avi });
  assert.strictEqual(v.video, true);
  const c = await P.get({ source: 'local', path: avi, convert: true }, { ffmpeg });
  assert.match(c.file, /\.mp3$/);
  assert.ok(fs.statSync(c.file).size > 1000);
  assert.strictEqual(c.video, false);
  await assert.rejects(P.get({ source: 'local', path: path.join(d, 'gone.mp3') }), /no longer there/);
});

test("a song in a Lazy Mixtape Maker project plays the project's file", async () => {
  const d = tmp();
  fs.mkdirSync(path.join(d, 'songs'));
  tone(path.join(d, 'songs', 'a.mp3'));
  const proj = path.join(d, 'Mix.lmm');
  fs.writeFileSync(proj, '{"format":"lazy-mixtape-maker-session","songs":[{"id":"s1","title":"A","relpath":"songs/a.mp3","bpm":NaN},{"id":"s2","filename":"missing.mp3"}],"plan":{"tracks":[]}}');
  const r = await P.get({ source: 'lmm', songId: 's1' }, { projectFile: proj });
  assert.strictEqual(fileURLToPath(r.url), path.join(d, 'songs', 'a.mp3'));
  await assert.rejects(P.get({ source: 'lmm', songId: 's2' }, { projectFile: proj }), /wasn't found/);
});

test('YouTube previews come from yt-dlp once, then from the cache; phone songs explain themselves', async () => {
  const calls = [];
  const ytdlp = { preview: async (url, dir, { kind }) => {
    calls.push([url, kind]);
    fs.mkdirSync(dir, { recursive: true });
    const f = path.join(dir, `preview-zzTestPrev1-18.${kind === 'video' ? 'mp4' : 'm4a'}`);
    fs.writeFileSync(f, 'x');
    return f;
  } };
  for (const f of fs.existsSync(P.cacheDir()) ? fs.readdirSync(P.cacheDir()) : []) if (f.includes('zzTestPrev1')) fs.rmSync(path.join(P.cacheDir(), f));
  const t = { source: 'youtube', url: 'https://music.youtube.com/watch?v=zzTestPrev1', videoId: 'zzTestPrev1', kind: 'video' };
  const a = await P.get(t, { ytdlp });
  const b = await P.get(t, { ytdlp });
  assert.strictEqual(a.video, true);
  assert.strictEqual(a.file, b.file);
  assert.deepStrictEqual(calls, [[t.url, 'video']]);
  await assert.rejects(P.get({ source: 'device', title: 'x' }, { ytdlp }), /still on the phone/);
  for (const f of fs.readdirSync(P.cacheDir())) if (f.includes('zzTestPrev1')) fs.rmSync(path.join(P.cacheDir(), f));
});
