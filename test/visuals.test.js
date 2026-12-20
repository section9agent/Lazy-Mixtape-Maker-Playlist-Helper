// Each song's visual in Lazy Mixtape Maker's video: a shader from its library, the song's own video, or a clip.
// How the helper reads LMM's library and backups, carries the choices in sessions and packs, and writes them into
// a mix the way LMM's own per-song picker does.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const V = require('../shared/visuals');
const S = require('../shared/session');
const LP = require('../shared/lmmproject');
const Pack = require('../shared/songpack');
const pe = require('../main/projectedit');
const songPack = require('../main/songpack');
const media = require('../main/media');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lmmh-vis-'));
const OWN = {
  id: 'a1b2c3d4e5f6', name: 'Neon Grid', source: 'shadertoy', origin: 'user',
  passes: [{ name: 'Image', code: 'void mainImage(out vec4 c, in vec2 p){ c = vec4(texture(iChannel0, p / iResolution.xy).rgb, 1.0); }', inputs: { 0: 'texture:grid.png' } }],
};
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da6364f8ff3f0005fe02fea7d6a5d70000000049454e44ae426082', 'hex').toString('base64');

function bytes(n, seed) {
  const b = Buffer.alloc(n);
  for (let i = 0; i < n; i++) b[i] = (i * 13 + seed) & 0xff;
  return b;
}

// ---------------------------------------------------------------- the library
test('a visuals backup from Lazy Mixtape Maker reads back, built-ins first and your own after', () => {
  assert.ok(V.builtins().length > 100, 'all of LMM\'s built-in visuals are listed');
  assert.ok(V.isBuiltinId('builtin:plasma'));
  const text = V.makeBackup([OWN, { ...OWN, id: 'builtin:plasma' }], { 'grid.png': PNG });
  const back = V.parseBackup(text);
  assert.deepStrictEqual(back.shaders.map((s) => s.id), ['a1b2c3d4e5f6'], 'a built-in in a backup is skipped');
  assert.strictEqual(back.media['grid.png'], PNG);
  assert.throws(() => V.parseBackup('{"nope":1}'), /lmmshaders/);
  const lib = V.library(back.shaders, {}, back.media);
  assert.ok(lib.get('builtin:plasma') && lib.get('a1b2c3d4e5f6'));
  assert.strictEqual(lib.media('grid.png'), PNG);
  // a session carries the code (and picture) of your own visuals that songs use, and nothing else
  const emb = V.embedFor([{ visual: 'a1b2c3d4e5f6' }, { visual: 'builtin:plasma' }, { visual: '@video' }], lib);
  assert.deepStrictEqual(Object.keys(emb), ['a1b2c3d4e5f6']);
  assert.strictEqual(emb['a1b2c3d4e5f6']._media['grid.png'], PNG);
  assert.match(V.describe({ visual: 'a1b2c3d4e5f6' }, lib), /Neon Grid/);
  assert.match(V.describe({ visual: '@clip', clip: { filename: 'rain.mp4' } }, lib), /rain\.mp4/);
});

// ---------------------------------------------------------------- sessions
test('sessions keep each song\'s visual and clip, and only the shaders songs use (format 4)', () => {
  const s = S.create('Vis', [
    { source: 'local', path: '/m/a.mp3', title: 'A', visual: 'a1b2c3d4e5f6' },
    { source: 'local', path: '/m/b.mp3', title: 'B', visual: '@clip', clip: { filename: 'rain.mp4', size: 99, path: '/v/rain.mp4', packed: 'songs/x.mp4' } },
    { source: 'local', path: '/m/c.mp3', title: 'C', visual: '@clip' },          // a clip choice with no clip is dropped
    { source: 'local', path: '/m/d.mp3', title: 'D', visual: 'not a real id!' },  // so is nonsense
  ], {}, {}, null, null, { 'a1b2c3d4e5f6': OWN, 'f6e5d4c3b2a1': { ...OWN, id: 'f6e5d4c3b2a1' } });
  assert.strictEqual(s.version, 4);
  const back = S.parse(S.serialize(s));
  assert.deepStrictEqual(back.tracks.map((t) => t.visual || ''), ['a1b2c3d4e5f6', '@clip', '', '']);
  assert.deepStrictEqual(back.tracks[1].clip, { filename: 'rain.mp4', size: 99, path: '/v/rain.mp4' }, 'a clip can\'t claim to be a song in the pack');
  assert.deepStrictEqual(Object.keys(back.shaders), ['a1b2c3d4e5f6']);
  // with no visuals, nothing changes for older helpers
  assert.ok(S.create('Plain', [{ source: 'local', path: '/m/a.mp3' }]).version < 4);
});

// ---------------------------------------------------------------- writing into a mix
function mix(video, n = 3) {
  return {
    format: LP.FORMAT, version: 1, name: 'Mix',
    songs: Array.from({ length: n }, (_, i) => ({ id: `s${i}`, title: `Song ${i}`, filename: `s${i}.mp3`, relpath: `s${i}.mp3` })),
    plan: { tracks: Array.from({ length: n }, (_, i) => ({ uid: `u${i}`, song_id: `s${i}` })), transitions: [] },
    extra: video === undefined ? {} : { video },
  };
}

test('visuals go into a mix the way Lazy Mixtape Maker\'s per-song picker keeps them', () => {
  // a mix that showed one visual all through keeps it on the songs nobody chose for
  let d = mix({ mode: 'single', single_shader: 'builtin:tunnel', fps: 30 });
  assert.ok(LP.applyVisuals(d, [{ uid: 'u1', visual: 'a1b2c3d4e5f6' }], { 'a1b2c3d4e5f6': OWN }) > 0);
  assert.deepStrictEqual(d.extra.video, {
    mode: 'per_song', single_shader: 'builtin:tunnel', fps: 30, clips: {},
    assignments: { u0: 'builtin:tunnel', u1: 'a1b2c3d4e5f6', u2: 'builtin:tunnel' },
  });
  assert.deepStrictEqual(Object.keys(d.extra.shaders), ['a1b2c3d4e5f6'], 'your own shader\'s code goes with the mix');

  // a clip, the song's own video, and a song left to Lazy Mixtape Maker
  d = mix({ mode: 'auto', use_video: false, assignments: { u2: 'builtin:plasma' } });
  LP.applyVisuals(d, [{ uid: 'u0', visual: '@clip', clipPath: '/mix/clips/rain.mp4' }, { uid: 'u1', visual: '@video' }, { uid: 'u2', visual: '' }]);
  assert.strictEqual(d.extra.video.mode, 'per_song');
  assert.deepStrictEqual(d.extra.video.assignments, { u0: '@clip:/mix/clips/rain.mp4', u2: 'builtin:plasma' }, '"" leaves the mix\'s own choice');
  assert.deepStrictEqual(d.extra.video.clips, { u0: '/mix/clips/rain.mp4' });
  assert.strictEqual(d.extra.video.use_video, true);
  // what the helper shows when it opens the mix again
  const p = LP.summarize(d);
  assert.deepStrictEqual(p.tracks.map((t) => t.visual || ''), ['@clip', '', 'builtin:plasma']);
  assert.strictEqual(p.tracks[0].clip.filename, 'rain.mp4');
  // a project edit clears what you cleared; a song that left the mix takes its choice with it
  LP.applyVisuals(d, [{ uid: 'u0', visual: 'builtin:plasma' }, { uid: 'u2', visual: '' }], {}, { clearUnset: true });
  assert.deepStrictEqual(d.extra.video.assignments, { u0: 'builtin:plasma' });
  assert.deepStrictEqual(d.extra.video.clips, {}, 'a clip no song uses isn\'t offered again');
  d.plan.tracks.shift();
  LP.applyVisuals(d, [{ uid: 'u1', visual: 'builtin:plasma' }]);
  assert.deepStrictEqual(d.extra.video.assignments, { u1: 'builtin:plasma' });
  // nothing chosen at all: a mix without video settings is left alone
  const plain = mix(undefined);
  assert.strictEqual(LP.applyVisuals(plain, [{ uid: 'u0', visual: '' }]), 0);
  assert.deepStrictEqual(plain.extra, {});
});

// ---------------------------------------------------------------- clips in a project
// Acts like `LazyMixtapeMaker edit <file> add|replan` without analysing anything.
function fakeLmm() {
  return async (args) => {
    const file = args[1];
    const doc = LP.parse(fs.readFileSync(file, 'utf8'));
    if (args[2] === 'add') {
      const id = 'new' + doc.songs.length;
      doc.songs.push({ id, title: path.basename(args[3]), relpath: path.relative(path.dirname(file), args[3]) });
      doc.plan.tracks.push({ uid: 'n' + doc.plan.tracks.length, song_id: id });
    }
    fs.writeFileSync(file, LP.serialize(doc));
    return { code: 0, out: '', err: '' };
  };
}

function projectItems(file) {
  return LP.summarize(LP.parse(fs.readFileSync(file, 'utf8'))).tracks.map((t) => S.cleanTrack({ ...t, id: t.uid }));
}

test('project save: a clip is copied into the project\'s clips folder, and the helper\'s copy goes when nothing uses it', async () => {
  const dir = tmp();
  const file = path.join(dir, 'Mix.lmm');
  fs.writeFileSync(file, LP.serialize(mix({ mode: 'random', single_shader: 'builtin:plasma' }, 4)));
  const away = path.join(tmp(), 'Rain Loop.mp4');
  fs.writeFileSync(away, bytes(5000, 3));
  const mine = path.join(dir, 'My Own.mov');   // a clip already in the project's folder stays where it is
  fs.writeFileSync(mine, bytes(3000, 4));

  let list = projectItems(file);
  list[0] = { ...list[0], visual: '@clip', clip: { filename: 'Rain Loop.mp4', size: 5000, path: away } };
  list[1] = { ...list[1], visual: '@clip', clip: { filename: 'My Own.mov', size: 3000, path: mine } };
  list[2] = { ...list[2], visual: 'a1b2c3d4e5f6' };
  let res = await pe.save({ file, items: list, shaders: { 'a1b2c3d4e5f6': OWN }, runLmm: fakeLmm() });
  assert.ok(res.visuals > 0);
  const copy = path.join(dir, 'clips', 'Rain Loop.mp4');
  assert.ok(fs.readFileSync(copy).equals(fs.readFileSync(away)), 'copied with the mix');
  assert.ok(fs.existsSync(away), 'your clip stays where it was');
  let doc = LP.parse(fs.readFileSync(file, 'utf8'));
  assert.deepStrictEqual(doc.extra.video.assignments, { u0: '@clip:' + copy, u1: '@clip:' + mine, u2: 'a1b2c3d4e5f6' });
  assert.ok(doc.extra.shaders['a1b2c3d4e5f6']);
  assert.strictEqual(doc.extra.video.single_shader, 'builtin:plasma', 'the other video settings stay');

  // saving again with the same choices writes nothing and copies nothing again
  res = await pe.save({ file, items: res.project.tracks.map((t) => S.cleanTrack({ ...t, id: t.uid })), shaders: { 'a1b2c3d4e5f6': OWN }, runLmm: fakeLmm() });
  assert.strictEqual(res.backup, null);
  assert.deepStrictEqual(fs.readdirSync(path.join(dir, 'clips')).filter((f) => !f.startsWith('.')), ['Rain Loop.mp4']);

  // a song added with a clip, and the first song's clip taken away
  const song = path.join(dir, 'New - Song.mp3');
  fs.writeFileSync(song, 'x');
  list = projectItems(file);
  list[0] = { ...list[0], visual: '' };
  delete list[0].clip;
  const fresh = S.cleanTrack({ id: 'k', source: 'local', path: song, title: 'Song', artist: 'New', visual: '@clip', clip: { filename: 'Rain Loop.mp4', size: 5000, path: away } });
  await pe.save({ file, items: [...list, fresh], runLmm: fakeLmm() });
  doc = LP.parse(fs.readFileSync(file, 'utf8'));
  const added = doc.plan.tracks[4].uid;
  assert.ok(!('u0' in doc.extra.video.assignments));
  assert.match(doc.extra.video.assignments[added], /^@clip:.*clips[\\/]Rain Loop/);
  assert.ok(fs.existsSync(doc.extra.video.assignments[added].slice(6)));

  // nothing uses the helper's copies any more: they're deleted, and the empty folder too; your own clip stays
  list = projectItems(file).map((t) => ({ ...t, visual: t.visual === '@clip' && t.clip.filename !== 'My Own.mov' ? '' : t.visual }));
  await pe.save({ file, items: list, runLmm: fakeLmm() });
  assert.ok(!fs.existsSync(path.join(dir, 'clips')), 'the clips folder is gone');
  assert.ok(fs.existsSync(mine));
});

test('project save: a clip picked on a phone that never came along says so clearly', async () => {
  const dir = tmp();
  const file = path.join(dir, 'Mix.lmm');
  fs.writeFileSync(file, LP.serialize(mix(undefined, 2)));
  const list = projectItems(file);
  list[0] = { ...list[0], visual: '@clip', clip: { filename: 'phone.mp4', size: 9, device: true } };
  await assert.rejects(pe.save({ file, items: list, runLmm: fakeLmm() }), /phone\.mp4.*picked on the phone/);
  assert.strictEqual(LP.parse(fs.readFileSync(file, 'utf8')).extra.video, undefined, 'the mix is left as it was');
});

test('"Put song info into a saved mix" also puts the visuals in, matched by file name', () => {
  const dir = tmp();
  const file = path.join(dir, 'Built.lmm');
  fs.writeFileSync(file, LP.serialize(mix({ mode: 'auto' }, 2)));
  const clip = path.join(tmp(), 'loop.webm');
  fs.writeFileSync(clip, bytes(1000, 1));
  const tracks = [
    S.cleanTrack({ id: 'a', source: 'local', path: '/x/a.mp3', title: 'A', visual: '@clip', clip: { filename: 'loop.webm', size: 1000, path: clip } }),
    S.cleanTrack({ id: 'b', source: 'local', path: '/x/b.mp3', title: 'B', visual: 'builtin:plasma' }),
  ];
  tracks[0].file = 's0.mp3';
  tracks[1].file = 's1.mp3';
  const r = pe.applyToMix({ file, tracks });
  assert.ok(r.changes > 0 && fs.existsSync(r.backup));
  const v = LP.parse(fs.readFileSync(file, 'utf8')).extra.video;
  assert.strictEqual(v.mode, 'per_song');
  assert.deepStrictEqual(v.assignments, { u0: '@clip:' + path.join(dir, 'clips', 'loop.webm'), u1: 'builtin:plasma' });
  assert.strictEqual(pe.applyToMix({ file, tracks }).backup, null, 'already there: nothing written');
});

// ---------------------------------------------------------------- packs
test('a clip travels in the pack once, the phone gets the visuals list, and the computer unpacks the clip into clips/', async () => {
  const dir = tmp();
  const song = bytes(20000, 1);
  const clip = bytes(30000, 2);
  const tracks = [
    { source: 'device', filename: 'A - One.mp3', size: song.length, title: 'One', artist: 'A', visual: '@clip', clip: { filename: 'Rain.mp4', size: clip.length, device: true } },
    { source: 'youtube', url: 'https://music.youtube.com/watch?v=dQw4w9WgXcQ', videoId: 'dQw4w9WgXcQ', title: 'Two', visual: '@clip', clip: { filename: 'Rain.mp4', size: clip.length, device: true } },
    { source: 'youtube', url: 'https://music.youtube.com/watch?v=aaaaaaaaaaa', videoId: 'aaaaaaaaaaa', title: 'Three', visual: '@clip', clip: { filename: 'Lost.mp4', size: 5, device: true } },
    { source: 'youtube', url: 'https://music.youtube.com/watch?v=bbbbbbbbbbb', videoId: 'bbbbbbbbbbb', title: 'Four', visual: 'a1b2c3d4e5f6' },
  ];
  const session = S.create('Phone Mix', tracks, {}, {}, null, null, { 'a1b2c3d4e5f6': OWN });
  const files = new Map([
    [Pack.key(tracks[0]), new Blob([song])],
    [Pack.clipKey(tracks[0]), new Blob([clip])],
  ]);
  const visuals = V.makeBackup([OWN], { 'grid.png': PNG });
  const res = await Pack.pack(session, files, S, null, { visuals });
  assert.strictEqual(res.clips, 1, 'one copy for two songs');
  assert.deepStrictEqual(res.missing.map((t) => [t.title, !!t.missingClip]), [['Three', true]]);
  const file = path.join(dir, 'Phone Mix.lmmpack');
  fs.writeFileSync(file, Buffer.from(await res.blob.arrayBuffer()));
  assert.ok(songPack.readEntries(file).some((e) => e.name === 'clips/01 - Rain.mp4'));
  assert.ok(songPack.readEntries(file).some((e) => e.name === Pack.VISUALS_ENTRY));

  // the phone opens it again: the clip, and the visuals list
  const ph = await Pack.unpackLazy(await fs.openAsBlob(file));
  const ps = S.parse(ph.text);
  assert.strictEqual(ps.tracks[0].clip.packed, 'clips/01 - Rain.mp4');
  assert.strictEqual(ps.tracks[1].clip.packed, 'clips/01 - Rain.mp4');
  assert.ok(Buffer.from(await ph.songs.get('clips/01 - Rain.mp4').arrayBuffer()).equals(clip));
  assert.deepStrictEqual(V.parseBackup(ph.visuals).shaders.map((s) => s.id), ['a1b2c3d4e5f6']);
  assert.ok(ps.shaders['a1b2c3d4e5f6']);

  // the computer: the clip goes in the mixtape's clips folder, once, ready to be moved in
  const out = path.join(dir, 'Mixtapes', 'Phone Mix');
  const op = await songPack.open(file, { dirFor: () => out, clipsDirFor: () => path.join(out, 'clips') });
  assert.strictEqual(op.clipsUnpacked, 1);
  const t0 = op.session.tracks[0];
  assert.strictEqual(t0.visual, '@clip');
  assert.strictEqual(t0.clip.path, path.join(out, 'clips', 'Rain.mp4'));
  assert.strictEqual(t0.clip.fromPack, true);
  assert.strictEqual(op.session.tracks[1].clip.path, t0.clip.path);
  assert.ok(fs.readFileSync(t0.clip.path).equals(clip));
  assert.strictEqual(op.session.tracks[3].visual, 'a1b2c3d4e5f6');
  assert.ok(op.session.shaders['a1b2c3d4e5f6']);

  // and the computer packs it again for the phone, remembering where the clip is here
  const back = path.join(dir, 'Back.lmmpack');
  const saved = await songPack.save(back, op.session, { visuals });
  assert.strictEqual(saved.clips, 1);
  const again = S.parse((await Pack.unpackLazy(await fs.openAsBlob(back))).text);
  assert.strictEqual(again.tracks[0].clip.computerPath, t0.clip.path);
  // opened on this computer again, the clip is used where it is: nothing unpacked
  const op2 = await songPack.open(back, { dirFor: () => out, clipsDirFor: () => path.join(out, 'clips') });
  assert.strictEqual(op2.clipsUnpacked, 0);
  assert.strictEqual(op2.session.tracks[0].clip.path, t0.clip.path);
});

test('clip entries that try to leave the clips folder are ignored', () => {
  assert.ok(!Pack.safeClipEntry('clips/../x.mp4'));
  assert.ok(!Pack.safeClipEntry('songs/a.mp4'));
  assert.strictEqual(Pack.safeClipEntry('clips/01 - a.mp4'), 'clips/01 - a.mp4');
});

// ---------------------------------------------------------------- the preview's file addresses
test('the window can only open files it was given an address for, with byte ranges for seeking', async () => {
  const f = path.join(tmp(), 'clip.mp4');
  fs.writeFileSync(f, bytes(1000, 9));
  const url = media.urlFor(f);
  assert.match(url, /^helpermedia:\/\/f\/[0-9a-f]{24}\/clip\.mp4$/);
  assert.strictEqual(media.urlFor(f), url, 'one address per file');
  const req = (u, range) => ({ url: u, headers: new Headers(range ? { range } : {}) });
  let r = media.respond(req(url));
  assert.strictEqual(r.status, 200);
  assert.strictEqual(r.headers.get('content-type'), 'video/mp4');
  assert.strictEqual((await r.arrayBuffer()).byteLength, 1000);
  r = media.respond(req(url, 'bytes=100-199'));
  assert.strictEqual(r.status, 206);
  assert.strictEqual(r.headers.get('content-range'), 'bytes 100-199/1000');
  assert.ok(Buffer.from(await r.arrayBuffer()).equals(fs.readFileSync(f).subarray(100, 200)));
  r = media.respond(req(url, 'bytes=-10'));
  assert.strictEqual(r.headers.get('content-range'), 'bytes 990-999/1000');
  await r.arrayBuffer();
  assert.strictEqual(media.respond(req(url, 'bytes=5000-')).status, 416);
  assert.strictEqual(media.respond(req('helpermedia://f/0123456789abcdef01234567/x.mp4')).status, 404);
});

test('the line under a song says what its video uses', () => {
  const V = require('../shared/visuals');
  const lib = V.library([], {}, {});
  assert.strictEqual(V.rowLabel({ visual: '@video' }, lib), 'Own video');
  assert.strictEqual(V.rowLabel({ visual: '@clip', clip: { youtube: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ', filename: 'x.mp4' } }, lib), 'YouTube clip');
  assert.strictEqual(V.rowLabel({ visual: '@clip', clip: { filename: 'my clip.mp4', size: 3 } }, lib), 'External video');
  assert.strictEqual(V.rowLabel({ visual: 'builtin:plasma' }, lib), 'Plasma Waves');
  assert.strictEqual(V.rowLabel({}, lib), '');
});
