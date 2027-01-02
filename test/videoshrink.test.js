// "Make smaller" on the computer (0.9.2): a re-encoded copy of a video, with the original left as it was.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const vs = require('../main/videoshrink');

let FF = '';
try { FF = require('ffmpeg-static'); } catch (e) { /* not installed */ }
const have = FF && fs.existsSync(FF);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vshrink-'));
const make = (name, args) => { const f = path.join(dir, name); execFileSync(FF, ['-hide_banner', '-v', 'error', '-y', ...args, f]); return f; };

test('the copy is named after the original and never overwrites it', () => {
  const f = path.join(dir, 'My Clip.mov');
  fs.writeFileSync(f, 'x');
  assert.strictEqual(path.basename(vs.copyName(dir, f)), 'My Clip (smaller).mp4');
  fs.writeFileSync(path.join(dir, 'My Clip (smaller).mp4'), 'x');
  assert.strictEqual(path.basename(vs.copyName(dir, f)), 'My Clip (smaller 2).mp4');
});

test('a big video with sound shrinks, keeps its sound and length, and the original is untouched', { skip: !have && 'no ffmpeg' }, async () => {
  const src = make('Big Song.mp4', ['-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30', '-f', 'lavfi', '-i', 'sine=f=440:r=48000', '-t', '4', '-c:v', 'libx264', '-b:v', '12M', '-c:a', 'aac', '-b:a', '192k', '-shortest']);
  const before = fs.statSync(src).size;
  let last = 0;
  const r = await vs.shrink(FF, src, path.join(dir, 'out'), { codec: 'h265', maxSide: 1080, sound: true, onProgress: (p) => { last = p; } });
  assert.strictEqual(r.kept, 'copy');
  assert.ok(r.size < before * 0.6, `${r.size} vs ${before}`);
  assert.strictEqual(fs.statSync(src).size, before);
  const info = await vs.probe(FF, r.file);
  assert.strictEqual(info.vcodec, 'hevc');
  assert.strictEqual(info.acodec, 'aac');
  assert.ok(Math.abs(info.duration - 4) < 0.2, String(info.duration));
  assert.ok(last > 0);
  assert.ok(!fs.readdirSync(path.join(dir, 'out')).some((f) => f.endsWith('.part')));
});

test('a portrait clip is brought down to 720 on its short side and loses its sound', { skip: !have && 'no ffmpeg' }, async () => {
  const src = make('Tall.mp4', ['-f', 'lavfi', '-i', 'testsrc2=s=1080x1920:r=30', '-f', 'lavfi', '-i', 'sine=f=220', '-t', '2', '-c:v', 'libx264', '-b:v', '16M', '-c:a', 'aac', '-shortest']);
  const r = await vs.shrink(FF, src, path.join(dir, 'out'), { codec: 'h264', maxSide: 720, sound: false });
  assert.strictEqual(r.kept, 'copy');
  assert.deepStrictEqual([r.width, r.height], [720, 1280]);
  const info = await vs.probe(FF, r.file);
  assert.strictEqual(info.vcodec, 'h264');
  assert.ok(!info.acodec);
});

test('a video that is already small stays as it is, with no copy left behind', { skip: !have && 'no ffmpeg' }, async () => {
  const src = make('Tiny.mp4', ['-f', 'lavfi', '-i', 'color=c=blue:s=320x240:r=30', '-t', '2', '-c:v', 'libx265', '-crf', '40', '-x265-params', 'log-level=error']);
  const out = path.join(dir, 'tiny-out');
  const r = await vs.shrink(FF, src, out, { codec: 'h265', maxSide: 1080, sound: false });
  assert.strictEqual(r.kept, 'original');
  assert.deepStrictEqual(fs.existsSync(out) ? fs.readdirSync(out) : [], []);
});

test('Stop leaves nothing behind', { skip: !have && 'no ffmpeg' }, async () => {
  const src = make('Long.mp4', ['-f', 'lavfi', '-i', 'testsrc2=s=1280x720:r=30', '-t', '20', '-c:v', 'libx264', '-b:v', '10M']);
  const out = path.join(dir, 'stop-out');
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 700);
  await assert.rejects(vs.shrink(FF, src, out, { codec: 'h265', sound: false, signal: ac.signal }), /Stopped/);
  assert.deepStrictEqual(fs.existsSync(out) ? fs.readdirSync(out) : [], []);
});

test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
