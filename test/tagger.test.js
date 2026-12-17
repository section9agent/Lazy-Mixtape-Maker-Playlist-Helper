const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync, spawnSync } = require('child_process');
const ffmpeg = require('ffmpeg-static');
const tagger = require('../main/tagger');
const exporter = require('../main/exporter');
const S = require('../shared/session');

function make(file, extra = []) {
  execFileSync(ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=1', ...extra, file]);
}

// A 600x600 JPEG cover, the way the song info box makes them, as base64 with its key.
function cover(color) {
  const f = path.join(os.tmpdir(), `cov-${crypto.randomBytes(4).toString('hex')}.jpg`);
  execFileSync(ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${color}:s=600x600`, '-frames:v', '1', f]);
  const b = fs.readFileSync(f);
  fs.rmSync(f);
  return { key: crypto.createHash('sha1').update(b).digest('hex').slice(0, 16), b64: b.toString('base64'), bytes: b };
}

// What a file says: its tags and whether it holds a picture (read with ffmpeg itself).
function probe(file) {
  const meta = spawnSync(ffmpeg, ['-v', 'error', '-i', file, '-f', 'ffmetadata', '-'], { encoding: 'utf8' }).stdout;
  const info = spawnSync(ffmpeg, ['-hide_banner', '-i', file], { encoding: 'utf8' }).stderr;
  const tag = (k) => ((new RegExp(`^${k}=(.*)$`, 'mi')).exec(meta) || [])[1];
  return { title: tag('title'), artist: tag('artist'), picture: /\(attached pic\)/.test(info), audio: /Audio:/.test(info) };
}

test('writes title, artist and cover into MP3, FLAC and M4A copies; WAV and videos get title and artist', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tag-'));
  const c = cover('0x1f4fff');
  const covers = { [c.key]: c.b64 };
  for (const ext of ['.mp3', '.flac', '.m4a', '.wav']) {
    const f = path.join(dir, 'song' + ext);
    make(f);
    const r = await tagger.tag(ffmpeg, f, { title: 'Neon Rain', artist: 'Grid Runner', cover: c.key }, covers);
    const p = probe(f);
    assert.deepStrictEqual([p.title, p.artist, p.audio], ['Neon Rain', 'Grid Runner', true], ext);
    assert.strictEqual(p.picture, ext !== '.wav', `${ext} picture`);
    assert.strictEqual(r.cover, ext !== '.wav');
  }
  // the picture inside is the one chosen, byte for byte
  const got = execFileSync(ffmpeg, ['-v', 'error', '-i', path.join(dir, 'song.mp3'), '-an', '-c:v', 'copy', '-f', 'image2pipe', '-']);
  assert.ok(got.equals(c.bytes));

  // "keep the file's own": a new title, the picture stays. "No cover": the picture goes.
  const mp3 = path.join(dir, 'song.mp3');
  await tagger.tag(ffmpeg, mp3, { title: 'Neon Rain (Edit)', artist: 'Grid Runner' }, covers);
  assert.deepStrictEqual(probe(mp3), { title: 'Neon Rain (Edit)', artist: 'Grid Runner', picture: true, audio: true });
  await tagger.tag(ffmpeg, mp3, { title: 'Neon Rain', artist: 'Grid Runner', cover: '' }, covers);
  assert.strictEqual(probe(mp3).picture, false);

  const mp4 = path.join(dir, 'clip.mp4');
  execFileSync(ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=160x90:duration=1', '-f', 'lavfi', '-i', 'sine=duration=1', '-shortest', '-pix_fmt', 'yuv420p', mp4]);
  await tagger.tag(ffmpeg, mp4, { title: 'Video Song', artist: 'Clip Maker', cover: c.key }, covers);
  const v = probe(mp4);
  assert.deepStrictEqual([v.title, v.artist, v.audio], ['Video Song', 'Clip Maker', true]);
  assert.deepStrictEqual(fs.readdirSync(dir).filter((f) => f.startsWith('.tagging')), [], 'no leftovers');
});

test('the mixtape folder gets your song info; originals stay untouched; a rebuild only retags what changed', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tagb-'));
  const src = path.join(root, 'src');
  fs.mkdirSync(src);
  const a = path.join(src, 'Somebody - Track A.mp3');
  const b = path.join(src, 'Other - Track B.flac');
  make(a, ['-metadata', 'title=Track A', '-metadata', 'artist=Somebody']);
  make(b);
  const before = fs.readFileSync(a);
  const c = cover('0xff2fa0');
  const yt = { download: async (url, work) => { fs.mkdirSync(work, { recursive: true }); const f = path.join(work, 'x.mp3'); make(f); return f; } };
  let tracks = [
    { id: 'a', source: 'local', path: a, title: 'Track A (My Name)', artist: 'Somebody', infoEdited: true, cover: c.key },
    { id: 'b', source: 'local', path: b, title: 'Track B', artist: 'Other', noVocals: true },
    { id: 'y', source: 'youtube', videoId: 'ccccccccccc', title: 'Tube', artist: 'Uploader', infoEdited: true, cover: '' },
  ];
  const events = [];
  let res = await exporter.build({ session: { ...S.create('Tagged', tracks, {}, {}, null, { [c.key]: c.b64 }) }, parentDir: root, ytdlp: yt, ffmpeg, onEvent: (e) => events.push(e) });
  assert.deepStrictEqual(res.failed, []);
  assert.ok(fs.readFileSync(a).equals(before), 'your own file is never changed');
  const files = fs.readdirSync(res.dir).sort();
  assert.deepStrictEqual(files.filter((f) => /\.(mp3|flac)$/.test(f)), ['01 - Somebody - Track A (My Name).mp3', '02 - Other - Track B.flac', '03 - Uploader - Tube.mp3']);
  assert.deepStrictEqual(probe(path.join(res.dir, files[0])), { title: 'Track A (My Name)', artist: 'Somebody', picture: true, audio: true });
  assert.strictEqual(probe(path.join(res.dir, files[2])).title, 'Tube');
  assert.strictEqual(events.filter((e) => e.state === 'tagged').length, 2);
  const saved = S.parse(fs.readFileSync(res.sessionFile, 'utf8'));
  assert.strictEqual(saved.version, 3);
  assert.deepStrictEqual(Object.keys(saved.covers), [c.key], 'the cover picture is kept in the folder\'s session too');
  assert.ok(saved.tracks[0].tagged && !saved.tracks[1].tagged);
  assert.strictEqual(saved.tracks[1].noVocals, true);

  // the same again: nothing retagged. A new title on B: only B.
  events.length = 0;
  await exporter.build({ session: saved, parentDir: root, ytdlp: yt, ffmpeg, onEvent: (e) => events.push(e) });
  assert.strictEqual(events.filter((e) => e.state === 'tagged').length, 0);
  const s2 = S.parse(fs.readFileSync(res.sessionFile, 'utf8'));
  s2.tracks[1] = { ...s2.tracks[1], infoEdited: true, title: 'Track B', artist: 'Other Person' };
  s2.tracks[0] = { ...s2.tracks[0], infoEdited: false, title: 'Track A', cover: undefined };   // back to the file's own
  events.length = 0;
  res = await exporter.build({ session: s2, parentDir: root, ytdlp: yt, ffmpeg, onEvent: (e) => events.push(e) });
  assert.deepStrictEqual(events.filter((e) => e.state === 'tagged').map((e) => e.index), [1]);
  const f2 = fs.readdirSync(res.dir).filter((f) => /^0[12] /.test(f)).sort();
  assert.deepStrictEqual(probe(path.join(res.dir, f2[0])), { title: 'Track A', artist: 'Somebody', picture: false, audio: true }, 'a fresh copy of the original');
  assert.strictEqual(probe(path.join(res.dir, f2[1])).artist, 'Other Person');
});
