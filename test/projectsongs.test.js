// Finding a project's song files the way Lazy Mixtape Maker does: saved path first, then by fingerprint.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const PS = require('../main/projectsongs');
const LP = require('../shared/lmmproject');
const preview = require('../main/preview');

function setup(songs) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmmps-'));
  fs.mkdirSync(path.join(dir, 'songs', 'Album'), { recursive: true });
  const out = [];
  for (const s of songs) {
    const bytes = crypto.randomBytes(s.bytes || 300000);
    const f = path.join(dir, s.actual);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, bytes);
    out.push({ id: PS.fileId(f), title: s.title, artist: 'Xori', filename: s.filename, relpath: s.relpath, size: bytes.length });
  }
  const doc = { format: LP.FORMAT, version: 1, name: 'Mix', songs: out,
    plan: { settings: {}, master_bpm: 120, tracks: out.map((s, i) => ({ uid: `u${i}`, song_id: s.id, src_start: 0, src_end: 10, effects: [] })), transitions: [] }, export: {}, extra: {} };
  const file = path.join(dir, 'Mix.lmm');
  fs.writeFileSync(file, LP.serialize(doc));
  return { dir, file, ids: out.map((s) => s.id) };
}

test('the saved relative path, with either kind of slash', () => {
  const { dir, file, ids } = setup([
    { actual: 'songs/Xori - Warm Nights.mp3', filename: 'Xori - Warm Nights.mp3', relpath: 'songs/Xori - Warm Nights.mp3', title: 'Warm Nights' },
    { actual: 'songs/Album/Xori - Cold Days.mp3', filename: 'Xori - Cold Days.mp3', relpath: 'songs\\Album\\Xori - Cold Days.mp3', title: 'Cold Days' },
  ]);
  assert.strictEqual(PS.find(file, ids[0]).file, path.join(dir, 'songs', 'Xori - Warm Nights.mp3'));
  assert.strictEqual(PS.find(file, ids[1]).file, path.join(dir, 'songs', 'Album', 'Xori - Cold Days.mp3'));
});

test('a path saved on another computer (Windows drive letter) or a renamed copy: found by fingerprint', () => {
  const { dir, file, ids } = setup([
    { actual: 'songs/Xori - Warm Nights (2).mp3', filename: 'Xori - Warm Nights.mp3', relpath: 'D:/Old PC/Music/Xori - Warm Nights.mp3', title: 'Warm Nights' },
    { actual: 'songs/03 - Xori - Warm Nights.mp3', filename: 'Xori - Night Bus.mp3', relpath: '../../Users/em/Music/Xori - Night Bus.mp3', title: 'Night Bus' },
    { actual: 'songs/Album/track 7.mp3', filename: 'Xori - Late.mp3', relpath: 'C:\\Users\\em\\Music\\Xori - Late.mp3', title: 'Late', bytes: 200000 },
  ]);
  assert.strictEqual(PS.find(file, ids[0]).file, path.join(dir, 'songs', 'Xori - Warm Nights (2).mp3'));
  assert.strictEqual(PS.find(file, ids[1]).file, path.join(dir, 'songs', '03 - Xori - Warm Nights.mp3'));
  assert.strictEqual(PS.find(file, ids[2]).file, path.join(dir, 'songs', 'Album', 'track 7.mp3'));
  assert.strictEqual(preview.projectSongFile(file, ids[0]), path.join(dir, 'songs', 'Xori - Warm Nights (2).mp3'));
});

test('a song whose file is really gone: the message says where it looked', async () => {
  const { dir, file, ids } = setup([{ actual: 'songs/Xori - Warm Nights.mp3', filename: 'Xori - Warm Nights.mp3', relpath: 'songs/Xori - Warm Nights.mp3', title: 'Warm Nights' }]);
  fs.rmSync(path.join(dir, 'songs', 'Xori - Warm Nights.mp3'));
  const r = PS.find(file, ids[0]);
  assert.strictEqual(r.file, '');
  await assert.rejects(preview.get({ source: 'lmm', songId: ids[0], uid: 'u0', title: 'Warm Nights' }, { projectFile: file }),
    (e) => e.message.includes(path.join(dir, 'songs', 'Xori - Warm Nights.mp3')) && /searched the project's folder/.test(e.message));
});

test("a file at the saved name that's another song now isn't used: each song gets its own file", async () => {
  // three songs saved as numbered names, then the files shifted by one (a renumbered folder): every saved name now
  // holds the song before it, which gave each song its neighbour's cover and sound before 0.8.2
  const { dir, file, ids } = setup([
    { actual: 'songs/01 - Xori - One.mp3', filename: '01 - Xori - One.mp3', relpath: 'songs/01 - Xori - One.mp3', title: 'One' },
    { actual: 'songs/02 - Xori - Two.mp3', filename: '02 - Xori - Two.mp3', relpath: 'songs/02 - Xori - Two.mp3', title: 'Two' },
    { actual: 'songs/03 - Xori - Three.mp3', filename: '03 - Xori - Three.mp3', relpath: 'songs/03 - Xori - Three.mp3', title: 'Three' },
  ]);
  const s = (n) => path.join(dir, 'songs', n);
  fs.renameSync(s('03 - Xori - Three.mp3'), s('04 - Xori - Three.mp3'));
  fs.renameSync(s('02 - Xori - Two.mp3'), s('03 - Xori - Three.mp3'));
  fs.renameSync(s('01 - Xori - One.mp3'), s('02 - Xori - Two.mp3'));
  assert.strictEqual(PS.find(file, ids[0]).file, s('02 - Xori - Two.mp3'));
  assert.strictEqual(PS.find(file, ids[1]).file, s('03 - Xori - Three.mp3'));
  assert.strictEqual(PS.find(file, ids[2]).file, s('04 - Xori - Three.mp3'));
  // and a saved name holding a different song, with the song itself nowhere: not found, and the message says why
  fs.rmSync(s('02 - Xori - Two.mp3'));
  fs.writeFileSync(s('01 - Xori - One.mp3'), crypto.randomBytes(300000));
  const r = PS.find(file, ids[0]);
  assert.strictEqual(r.file, '');
  assert.deepStrictEqual(r.other, [s('01 - Xori - One.mp3')]);
  await assert.rejects(preview.get({ source: 'lmm', songId: ids[0], uid: 'u0', title: 'One' }, { projectFile: file }),
    (e) => /01 - Xori - One\.mp3 is there, but it's a different song file now/.test(e.message));
});
