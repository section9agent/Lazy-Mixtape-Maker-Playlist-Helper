const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawn } = require('child_process');
const LP = require('../shared/lmmproject');
const S = require('../shared/session');
const pe = require('../main/projectedit');

// ---------------------------------------------------------------- reading and writing .lmm files
const PY_TEXT = '{\n "format": "lazy-mixtape-maker-session",\n "version": 1,\n "name": "Say \\"NaN\\" Infinity",\n "songs": [\n  {\n   "id": "a",\n   "title": "NaN-a-thon",\n   "key_confidence": NaN,\n   "x": Infinity,\n   "y": -Infinity\n  }\n ],\n "plan": {\n  "tracks": [],\n  "transitions": []\n }\n}';

test('reads and writes Python\'s NaN / Infinity exactly, leaving strings alone', () => {
  const doc = LP.parse(PY_TEXT);
  assert.strictEqual(doc.name, 'Say "NaN" Infinity');
  assert.strictEqual(doc.songs[0].title, 'NaN-a-thon');
  assert.strictEqual(LP.serialize(doc), PY_TEXT);
});

test('refuses files that are not Lazy Mixtape Maker projects', () => {
  assert.throws(() => LP.parse('{"format":"lmm-playlist-helper-session"}'), /isn't a Lazy Mixtape Maker project/);
  assert.throws(() => LP.parse('nope'), /readable JSON/);
  assert.throws(() => LP.parse('{"format":"lazy-mixtape-maker-session","version":9,"songs":[],"plan":{"tracks":[]}}'), /newer/);
});

test('puts back song locations and fields an older Lazy Mixtape Maker dropped', () => {
  const orig = { format: 'x', future: 1, songs: [{ id: 'a', relpath: 'songs/a.mp3', filename: 'a.mp3', size: 9, newField: true }],
    plan: { settings: { mode: 'full', later: 2 }, tracks: [{ uid: 'u1', song_id: 'a', extra: 'keep', effects: [{ id: 'e1', type: 'echo', k: 1 }] }],
      transitions: [{ from_uid: 'u1', to_uid: 'u2', type: 'cut', z: 3 }] } };
  const res = { format: 'x', songs: [{ id: 'a', relpath: '', filename: 'a.mp3', size: 0 }],
    plan: { settings: { mode: 'clips' }, tracks: [{ uid: 'u1', song_id: 'a', effects: [{ id: 'e1', type: 'echo' }] }],
      transitions: [{ from_uid: 'u1', to_uid: 'u2', type: 'eq_swap' }] } };
  assert.ok(LP.restoreLost(orig, res) > 0);
  assert.strictEqual(res.future, 1);
  assert.deepStrictEqual(res.songs[0], { id: 'a', relpath: 'songs/a.mp3', filename: 'a.mp3', size: 9, newField: true });
  assert.deepStrictEqual(res.plan.settings, { mode: 'clips', later: 2 });   // what LMM changed stays changed
  assert.strictEqual(res.plan.tracks[0].extra, 'keep');
  assert.strictEqual(res.plan.tracks[0].effects[0].k, 1);
  assert.deepStrictEqual(res.plan.transitions[0], { from_uid: 'u1', to_uid: 'u2', type: 'eq_swap', z: 3 });
});

test('helper sessions can carry a planned project edit', () => {
  const s = S.parse(S.serialize({ name: 'Mix', tracks: [{ source: 'lmm', uid: 'u1', songId: 's1', title: 'A' }],
    project: { file: 'Mix.lmm', name: 'Mix', uids: ['u1', 'u2'] } }));
  assert.strictEqual(s.version, 3);   // project edits now carry each song's vocals setting
  assert.strictEqual(s.keepProjectVocals, undefined);
  // one from an older helper says nothing about vocals, so the project's own setting stays
  const old = S.parse(JSON.stringify({ format: S.FORMAT, version: 2, name: 'Mix', tracks: [{ source: 'lmm', uid: 'u1', songId: 's1', title: 'A' }], project: { file: 'Mix.lmm', name: 'Mix', uids: ['u1'] } }));
  assert.strictEqual(old.keepProjectVocals, true);
  assert.ok(!S.serialize(old).includes('keepProjectVocals'));
  assert.deepStrictEqual(s.project.uids, ['u1', 'u2']);
  assert.strictEqual(s.tracks[0].uid, 'u1');
  assert.throws(() => S.create('x', [{ source: 'lmm', uid: 'u1' }]), /need the project/);
  assert.strictEqual(S.parse(S.serialize({ name: 'Plain', tracks: [] })).version, 1);
});

// ---------------------------------------------------------------- saving, with a stand-in for LMM
function project(dir, n = 4, rel = 'songs/') {
  const doc = {
    format: LP.FORMAT, version: 1, name: 'Mix',
    songs: Array.from({ length: n }, (_, i) => ({ id: `s${i}`, title: `Song ${i}`, artist: 'A', duration: 100, filename: `s${i}.mp3`, relpath: `${rel}s${i}.mp3`, size: 1 })),
    plan: { settings: {}, master_bpm: 120, tracks: Array.from({ length: n }, (_, i) => ({ uid: `u${i}`, song_id: `s${i}`, src_start: 0, src_end: 100, effects: [] })), transitions: [] },
    export: {}, extra: { video: { assignments: { u1: 'x' } } },
  };
  const file = path.join(dir, 'Mix.lmm');
  fs.writeFileSync(file, LP.serialize(doc));
  return file;
}

// Acts like `LazyMixtapeMaker edit <file> add|replan` without analysing anything.
function fakeLmm(log, { failOn } = {}) {
  return async (args) => {
    log.push(args.slice(2).join(' '));
    if (failOn && args.includes(failOn)) return { code: 1, out: '', err: 'Error: could not read the song' };
    const file = args[1];
    const doc = LP.parse(fs.readFileSync(file, 'utf8'));
    if (args[2] === 'add') {
      const id = 'new' + doc.songs.length;
      doc.songs.push({ id, title: path.basename(args[3]), relpath: path.relative(path.dirname(file), args[3]) });
      doc.plan.tracks.push({ uid: 'n' + doc.plan.tracks.length, song_id: id, src_start: 0, src_end: 50, effects: [] });
    }
    doc.plan.replanned = (doc.plan.replanned || 0) + 1;
    fs.writeFileSync(file, LP.serialize(doc));
    return { code: 0, out: 'Session updated.', err: '' };
  };
}

function items(file, uids, extra = []) {
  const p = LP.summarize(LP.parse(fs.readFileSync(file, 'utf8')));
  const by = new Map(p.tracks.map((t) => [t.uid, t]));
  return [...uids.map((u) => (typeof u === 'string' ? S.cleanTrack({ ...by.get(u), id: u }) : u)), ...extra];
}

test('save: removes, adds and reorders through Lazy Mixtape Maker, with a backup', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmmp-'));
  const file = project(dir);
  const song = path.join(dir, 'Elsewhere - New One.mp3');
  fs.writeFileSync(song, 'x');
  const { hash } = pe.readProject(file);
  const log = [];
  const older = path.join(dir, 'Mix.backup-20260101-101010.lmm');   // a backup from an earlier save
  fs.writeFileSync(older, fs.readFileSync(file));
  const newTrack = S.cleanTrack({ id: 'k1', source: 'local', path: song, title: 'New One', artist: 'Elsewhere' });
  const res = await pe.save({ file, expectHash: hash, items: items(file, ['u2', 'u0']).concat([newTrack], items(file, ['u3'])), runLmm: fakeLmm(log) });
  assert.deepStrictEqual(log, [`add ${path.join(dir, 'songs', 'Elsewhere - New One.mp3')}`, 'replan']);
  const doc = LP.parse(fs.readFileSync(file, 'utf8'));
  assert.deepStrictEqual(LP.uids(doc), ['u2', 'u0', 'n4', 'u3']);
  assert.deepStrictEqual(doc.extra, { video: { assignments: { u1: 'x' } } });
  assert.ok(fs.existsSync(path.join(dir, 'songs', 'Elsewhere - New One.mp3')), 'copied into the project\'s songs folder');
  assert.ok(fs.existsSync(res.backup) && /Mix\.backup-\d{8}-\d{6}\.lmm$/.test(res.backup));
  assert.deepStrictEqual(LP.uids(LP.parse(fs.readFileSync(res.backup, 'utf8'))), ['u0', 'u1', 'u2', 'u3']);
  assert.deepStrictEqual([res.added, res.removed, res.moved], [1, 1, true]);
  assert.strictEqual(res.hash, pe.readProject(file).hash);
  assert.ok(!fs.existsSync(older), 'only the newest backup is kept');
  assert.ok(fs.existsSync(song), 'your own song stays where it was');
});

test('save: songs added at the end need no re-plan, and nothing changed means nothing written', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmmp-'));
  const file = project(dir, 2, '');
  const song = path.join(dir, 'b.flac');
  fs.writeFileSync(song, 'x');
  const before = fs.readFileSync(file, 'utf8');
  const log = [];
  const same = await pe.save({ file, items: items(file, ['u0', 'u1']), runLmm: fakeLmm(log) });
  assert.strictEqual(same.backup, null);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), before);
  await pe.save({ file, items: items(file, ['u0', 'u1'], [S.cleanTrack({ id: 'k', source: 'local', path: song })]), runLmm: fakeLmm(log) });
  assert.deepStrictEqual(log, [`add ${song}`]);   // used where it is: this project doesn't copy songs
});

test('save: a failure puts the project back exactly as it was', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmmp-'));
  const file = project(dir);
  const before = fs.readFileSync(file, 'utf8');
  const song = path.join(dir, 'c.mp3');
  fs.writeFileSync(song, 'x');
  const a = S.cleanTrack({ id: 'k', source: 'local', path: song, title: 'C' });
  await assert.rejects(pe.save({ file, items: [a, ...items(file, ['u3', 'u2', 'u1'])], runLmm: fakeLmm([], { failOn: 'add' }) }),
    /couldn't add "C": could not read the song\. The project was put back as it was/);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), before);
  assert.deepStrictEqual(fs.readdirSync(dir).filter((f) => f.endsWith('.lmm')), ['Mix.lmm'], 'no backup left over');
  await assert.rejects(pe.save({ file, items: items(file, ['u3', 'u2', 'u1']), runLmm: fakeLmm([], { failOn: 'replan' }) }), /re-plan/);
  assert.strictEqual(fs.readFileSync(file, 'utf8'), before);
});

test('save: refuses a project that changed since it was opened, and phone songs not found yet', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmmp-'));
  const file = project(dir);
  await assert.rejects(pe.save({ file, expectHash: 'old', items: items(file, ['u1', 'u0']), runLmm: fakeLmm([]) }), /changed since you opened it/);
  const phone = S.cleanTrack({ id: 'p', source: 'device', title: 'Pocket' });
  await assert.rejects(pe.save({ file, items: [...items(file, ['u1', 'u0']), phone], runLmm: fakeLmm([]) }), /"Pocket" hasn't been found/);
  await assert.rejects(pe.save({ file, items: items(file, ['u1']), runLmm: fakeLmm([]) }), /at least two songs/);
});

// ---------------------------------------------------------------- song info
const JPEG_B64 = '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAAEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQH/wAALCAABAAEBAREA/8QAFAABAAAAAAAAAAAAAAAAAAAACv/EABQQAQAAAAAAAAAAAAAAAAAAAAD/2gAIAQEAAD8AN//Z';
const KEY = '0123456789abcdef';

test('project summary shows LMM\'s own song info, and applySongInfo writes it back the same way', () => {
  const doc = { songs: [{ id: 's0', title: 'A', artist: 'X' }, { id: 's1', title: 'B', artist: 'Y' }, { id: 's2', title: 'C', artist: '' }],
    plan: { tracks: [{ uid: 'u0', song_id: 's0', no_vocals: true }, { uid: 'u1', song_id: 's1' }, { uid: 'u2', song_id: 's2' }] },
    extra: { song_info: { s0: { cover: KEY }, s1: { cover: '' } }, covers: { [KEY]: JPEG_B64, ffffffffffffffff: 'AAAA' } } };
  const sum = LP.summarize(doc);
  assert.deepStrictEqual(sum.tracks.map((t) => [t.cover, t.noVocals]), [[KEY, true], ['', undefined], [undefined, undefined]]);
  assert.deepStrictEqual(sum.covers, { [KEY]: JPEG_B64 });
  const k2 = 'aaaaaaaaaaaaaaaa';
  const n = LP.applySongInfo(doc, [
    { songId: 's0', uid: 'u0', noVocals: false, infoEdited: true, title: 'A2', artist: 'X', cover: undefined },   // back to the file's own
    { songId: 's1', noVocals: true, infoEdited: true, title: '', artist: 'Y2', cover: k2 },   // empty title is ignored
    { songId: 's2', infoEdited: true, title: 'C', artist: '', cover: '' },
    { songId: 'nope', infoEdited: true, title: 'Z' },
  ], { [k2]: JPEG_B64 });
  assert.strictEqual(n, 7);
  assert.deepStrictEqual(doc.songs.map((s) => [s.title, s.artist]), [['A2', 'X'], ['B', 'Y2'], ['C', '']]);
  assert.deepStrictEqual(doc.extra.song_info, { s1: { cover: k2 }, s2: { cover: '' } });
  assert.deepStrictEqual(doc.extra.covers, { [k2]: JPEG_B64 });   // pictures nothing uses are gone, like LMM's prune()
  assert.deepStrictEqual(doc.plan.tracks.map((t) => !!t.no_vocals), [false, true, false]);
  assert.strictEqual(LP.applySongInfo(doc, [{ songId: 's1', infoEdited: true, title: 'B', artist: 'Y2', cover: 'not-a-key' }], {}), 1, 'a broken cover means the file\'s own');
});

test('helper sessions carry song info and only the pictures that are used', () => {
  const s = S.parse(S.serialize({ name: 'Mix', covers: { [KEY]: JPEG_B64, aaaaaaaaaaaaaaaa: JPEG_B64, bbbbbbbbbbbbbbbb: 'not base64!' }, tracks: [
    { source: 'local', path: '/m/a.mp3', title: 'Mine', artist: 'Me', infoEdited: true, cover: KEY, noVocals: true },
    { source: 'local', path: '/m/b.mp3', cover: 'bbbbbbbbbbbbbbbb' },
    { source: 'local', path: '/m/c.mp3' }] }));
  assert.strictEqual(s.version, 3);
  assert.deepStrictEqual(Object.keys(s.covers), [KEY]);
  assert.deepStrictEqual([s.tracks[0].infoEdited, s.tracks[0].cover, s.tracks[0].noVocals], [true, KEY, true]);
  assert.strictEqual(s.tracks[1].cover, undefined, 'a picture that is missing falls back to the file\'s own');
  assert.ok(!S.hasInfo(s.tracks[2]));
  assert.strictEqual(S.parse(S.serialize({ name: 'Plain', tracks: [{ source: 'local', path: '/m/c.mp3' }] })).version, 1);
});

test('save: song info alone is written without running Lazy Mixtape Maker; with other changes it lands after the re-plan', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmmp-'));
  const file = project(dir);
  const log = [];
  const list = items(file, ['u0', 'u1', 'u2', 'u3']);
  list[1] = { ...list[1], infoEdited: true, title: 'Better Name', artist: 'Someone', cover: KEY };
  list[2] = { ...list[2], noVocals: true };
  const res = await pe.save({ file, items: list, covers: { [KEY]: JPEG_B64 }, runLmm: fakeLmm(log) });
  assert.deepStrictEqual(log, [], 'LMM is not needed for song info');
  assert.deepStrictEqual([res.added, res.removed, res.moved, res.info], [0, 0, false, 4]);
  assert.ok(fs.existsSync(res.backup));
  let doc = LP.parse(fs.readFileSync(file, 'utf8'));
  assert.deepStrictEqual([doc.songs[1].title, doc.songs[1].artist], ['Better Name', 'Someone']);
  assert.deepStrictEqual(doc.extra.song_info, { s1: { cover: KEY } });
  assert.strictEqual(doc.extra.covers[KEY], JPEG_B64);
  assert.strictEqual(doc.extra.video.assignments.u1, 'x', 'other settings stay');
  assert.deepStrictEqual(doc.plan.tracks.map((t) => !!t.no_vocals), [false, false, true, false]);
  assert.deepStrictEqual(res.project.tracks[1].cover, KEY);
  assert.strictEqual((await pe.save({ file, items: res.project.tracks.map((t) => S.cleanTrack({ ...t, id: t.uid })), covers: res.project.covers, runLmm: fakeLmm(log) })).backup, null, 'the same again changes nothing');

  // a new song with its own info and vocals off, and a reorder
  const song = path.join(dir, 'x.mp3');
  fs.writeFileSync(song, 'x');
  const fresh = S.cleanTrack({ id: 'k', source: 'local', path: song, title: 'Fresh', artist: 'New', infoEdited: true, cover: '', noVocals: true });
  const now = items(file, ['u3', 'u1', 'u2', 'u0']);
  await pe.save({ file, items: [...now, fresh], covers: {}, runLmm: fakeLmm(log) });
  assert.deepStrictEqual(log, [`add ${path.join(dir, 'songs', 'x.mp3')}`, 'replan']);
  doc = LP.parse(fs.readFileSync(file, 'utf8'));
  const nt = doc.plan.tracks[4];
  assert.strictEqual(nt.no_vocals, true);
  const ns = doc.songs.find((x) => x.id === nt.song_id);
  assert.deepStrictEqual([ns.title, ns.artist], ['Fresh', 'New']);
  assert.deepStrictEqual(doc.extra.song_info[nt.song_id], { cover: '' });
  assert.deepStrictEqual(doc.extra.song_info.s1, { cover: KEY }, 'the earlier cover stays');
  assert.strictEqual(doc.plan.tracks.find((t) => t.uid === 'u2').no_vocals, true);
});

// ---------------------------------------------------------------- against Lazy Mixtape Maker's real code
// Runs when LMM_SRC points to the lazy-mixtape-maker source (see test/lmm-real/README.md).
const REAL = path.join(__dirname, 'lmm-real');
const python = process.platform === 'win32' ? 'python' : 'python3';
const lmmSrc = process.env.LMM_SRC;

function runPy(args, opts = {}) {
  return new Promise((resolve) => {
    const p = spawn(python, args, { ...opts, env: { ...process.env, LMM_SRC: lmmSrc } });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    p.on('close', (code) => resolve({ code, out, err }));
  });
}

test('real Lazy Mixtape Maker: hand edits stay, and the mix is what LMM makes itself', { skip: !lmmSrc && 'LMM_SRC not set' }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lmmreal-'));
  const file = execFileSync(python, [path.join(REAL, 'make_session.py'), root], { env: { ...process.env, LMM_SRC: lmmSrc } }).toString().trim();
  const { hash, doc } = pe.readProject(file);
  const t = LP.summarize(doc).tracks;
  const byUid = (u) => S.cleanTrack({ ...t.find((x) => x.uid === u), id: u });
  const elsewhere = path.join(root, 'elsewhere');
  fs.mkdirSync(elsewhere);
  const newSong = path.join(elsewhere, 'Retro Wave - New Song [121bpm 9B 230s].mp3');
  fs.writeFileSync(newSong, require('crypto').randomBytes(250000));
  const fresh = S.cleanTrack({ id: 'k1', source: 'local', path: newSong, title: 'New Song', artist: 'Retro Wave' });
  const yt = S.cleanTrack({ id: 'k2', source: 'youtube', url: 'https://music.youtube.com/watch?v=abcdefghijk', title: 'Tube Song', artist: 'Streamer' });
  const ytdlp = {
    download: async (_url, work) => {
      fs.mkdirSync(work, { recursive: true });
      const f = path.join(work, 'Streamer - Tube Song [119bpm 8A 180s].mp3');
      fs.writeFileSync(f, require('crypto').randomBytes(260000));
      return f;
    },
  };
  // the old track 5 first; track 6 taken out; a new song between 1 and 2; a YouTube song at the end.
  // Tracks 3 and 4 (a hand-picked blend between them) stay neighbours.
  const u = t.map((x) => x.uid);
  const list = [byUid(u[4]), byUid(u[0]), fresh, byUid(u[1]), byUid(u[2]), byUid(u[3]), yt];
  const res = await pe.save({
    file, expectHash: hash, items: list, ytdlp,
    runLmm: (args, o) => runPy([path.join(REAL, 'fake_lmm.py'), ...args], o),
  });
  assert.ok(fs.existsSync(res.backup));
  const added = fs.readdirSync(path.join(path.dirname(file), 'songs'));
  assert.ok(added.includes('Retro Wave - New Song [121bpm 9B 230s].mp3'), 'local song copied into songs/');
  assert.ok(added.some((f) => f.startsWith('Streamer - Tube Song')), 'YouTube song saved in songs/');
  const order = list.map((x) => (x.source === 'lmm' ? { uid: x.uid } : {
    new: x.source === 'local' ? path.join(path.dirname(file), 'songs', path.basename(x.path)) : path.join(path.dirname(file), 'songs', added.find((f) => f.startsWith('Streamer'))),
  }));
  const orderFile = path.join(root, 'order.json');
  fs.writeFileSync(orderFile, JSON.stringify(order));
  const chk = await runPy([path.join(REAL, 'check.py'), res.backup, file, orderFile]);
  assert.strictEqual(chk.code, 0, chk.err + chk.out);
  assert.match(chk.out, /OK/);
  assert.match(fs.readFileSync(file, 'utf8'), /NaN/, 'NaN written back the way Python wrote it');
});

test('real Lazy Mixtape Maker: reads the song info the helper wrote', { skip: !lmmSrc && 'LMM_SRC not set' }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lmmreal-'));
  const file = execFileSync(python, [path.join(REAL, 'make_session.py'), root], { env: { ...process.env, LMM_SRC: lmmSrc } }).toString().trim();
  const { doc } = pe.readProject(file);
  const t = LP.summarize(doc).tracks.map((x) => S.cleanTrack({ ...x, id: x.uid }));
  // a real 600x600 JPEG made the way the window makes them
  const jpg = execFileSync(python, ['-c', 'import io,base64,sys\nfrom PIL import Image\nb=io.BytesIO()\nImage.new("RGB",(600,600),(30,60,200)).save(b,"JPEG",quality=88)\nsys.stdout.write(base64.b64encode(b.getvalue()).decode())']).toString();
  const key = require('crypto').createHash('sha1').update(Buffer.from(jpg, 'base64')).digest('hex').slice(0, 16);
  t[0] = { ...t[0], infoEdited: true, title: 'Neon Title', artist: 'Grid Artist', cover: key };
  t[1] = { ...t[1], infoEdited: true, title: t[1].title, artist: t[1].artist, cover: '' };
  t[2] = { ...t[2], noVocals: true };
  const res = await pe.save({ file, items: t, covers: { [key]: jpg }, runLmm: async () => { throw new Error('not needed'); } });
  assert.ok(res.info >= 4);
  const want = {
    [t[0].songId]: { title: 'Neon Title', artist: 'Grid Artist', cover: 'picture', no_vocals: !!t[0].noVocals },
    [t[1].songId]: { title: t[1].title, artist: t[1].artist, cover: '', no_vocals: !!t[1].noVocals },
    [t[2].songId]: { title: t[2].title, artist: t[2].artist, cover: null, no_vocals: true },
  };
  const wf = path.join(root, 'expect.json');
  fs.writeFileSync(wf, JSON.stringify(want));
  const chk = await runPy([path.join(REAL, 'check_info.py'), file, wf]);
  assert.strictEqual(chk.code, 0, chk.err + chk.out);
  assert.match(chk.out, /OK/);
});

test('real Lazy Mixtape Maker: picks the visuals and clips the helper chose, with your own shader brought along', { skip: !lmmSrc && 'LMM_SRC not set' }, async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lmmreal-'));
  const file = execFileSync(python, [path.join(REAL, 'make_session.py'), root], { env: { ...process.env, LMM_SRC: lmmSrc } }).toString().trim();
  const t = LP.summarize(pe.readProject(file).doc).tracks.map((x) => S.cleanTrack({ ...x, id: x.uid }));
  const clip = path.join(root, 'Rain Loop.mp4');
  fs.writeFileSync(clip, Buffer.alloc(2048, 1));
  const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da6364f8ff3f0005fe02fea7d6a5d70000000049454e44ae426082', 'hex').toString('base64');
  const own = { id: 'a1b2c3d4e5f6', name: 'Neon Grid', source: '', origin: 'user', energy: 'high',
    passes: [{ name: 'Image', type: 'image', code: 'void mainImage(out vec4 c, in vec2 p){ c = texture(iChannel0, p / iResolution.xy); }', inputs: { 0: 'texture:neon-grid.png' } }],
    _media: { 'neon-grid.png': PNG } };
  t[0] = { ...t[0], visual: own.id };
  t[1] = { ...t[1], visual: '@clip', clip: { filename: 'Rain Loop.mp4', size: 2048, path: clip } };
  t[2] = { ...t[2], visual: 'builtin:plasma' };
  t[3] = { ...t[3], visual: '' };   // LMM chooses
  const res = await pe.save({ file, items: t, shaders: { [own.id]: own }, runLmm: async () => { throw new Error('not needed'); } });
  assert.ok(res.visuals > 0);
  const want = { [t[0].uid]: own.id, [t[1].uid]: '@clip:' + path.join(path.dirname(file), 'clips', 'Rain Loop.mp4'), [t[2].uid]: 'builtin:plasma', [t[3].uid]: null };
  const wf = path.join(root, 'expect-vis.json');
  fs.writeFileSync(wf, JSON.stringify(want));
  const data = path.join(root, 'lmm-data');
  fs.mkdirSync(data);
  const chk = await runPy([path.join(REAL, 'check_visuals.py'), file, wf, data]);
  assert.strictEqual(chk.code, 0, chk.err + chk.out);
  assert.match(chk.out, /OK/);
});

test('song info goes into a mix saved in Lazy Mixtape Maker from a built folder, matched by file name', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmmp-'));
  const file = project(dir, 3, '');
  const tracks = [
    S.cleanTrack({ id: 'a', source: 'local', path: '/x/a.mp3', title: 'Named Right', artist: 'Me', infoEdited: true, cover: KEY, noVocals: true }),
    S.cleanTrack({ id: 'b', source: 'local', path: '/x/b.mp3', title: 'B' }),
    S.cleanTrack({ id: 'c', source: 'local', path: '/x/c.mp3', title: 'Not Here', infoEdited: true }),
  ];
  tracks[0].file = 'S0.MP3';   // file names compared without caring about upper/lower case
  tracks[1].file = 's1.mp3';
  tracks[2].file = 'gone.mp3';
  const r = pe.applyToMix({ file, tracks, covers: { [KEY]: JPEG_B64 } });
  assert.deepStrictEqual([r.matched, r.missing, r.changes], [2, ['Not Here'], 4]);
  assert.ok(fs.existsSync(r.backup));
  const doc = LP.parse(fs.readFileSync(file, 'utf8'));
  assert.deepStrictEqual([doc.songs[0].title, doc.songs[0].artist], ['Named Right', 'Me']);
  assert.deepStrictEqual(doc.extra.song_info, { s0: { cover: KEY } });
  assert.strictEqual(doc.plan.tracks[0].no_vocals, true);
  assert.strictEqual(pe.applyToMix({ file, tracks, covers: { [KEY]: JPEG_B64 } }).backup, null, 'already there: nothing written');
  assert.throws(() => pe.applyToMix({ file, tracks: [tracks[2]] }), /None of this mixtape's songs/);
});

test('save: phone songs unpacked beside a pack move into the project, and the emptied folder goes', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmmp-'));
  const file = project(dir);
  const beside = path.join(dir, 'From Phone songs');
  fs.mkdirSync(beside);
  const a = path.join(beside, 'Phone - A.mp3');
  const b = path.join(beside, 'Phone - B.mp3');
  fs.writeFileSync(a, 'a');
  fs.writeFileSync(b, 'b');
  fs.writeFileSync(path.join(beside, '.unpacked-songs.json'), JSON.stringify(['Phone - A.mp3', 'Phone - B.mp3']));
  const add = (id, p) => S.cleanTrack({ id, source: 'local', path: p, fromPack: true, title: id });
  await pe.save({ file, items: items(file, ['u0', 'u1', 'u2', 'u3']).concat([add('pa', a)]), runLmm: fakeLmm([]) });
  assert.ok(fs.existsSync(path.join(dir, 'songs', 'Phone - A.mp3')), 'moved into the project');
  assert.ok(!fs.existsSync(a));
  assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(beside, '.unpacked-songs.json'), 'utf8')), ['Phone - B.mp3'], 'the song not added yet stays listed');
  const { hash } = pe.readProject(file);
  await pe.save({ file, expectHash: hash, items: items(file, ['u0', 'u1', 'u2', 'u3']).concat([add('pb', b)]), runLmm: fakeLmm([]) });
  assert.ok(!fs.existsSync(beside), 'the folder beside the pack is gone once empty');
  assert.strictEqual(fs.readdirSync(dir).filter((f) => /\.backup-/.test(f)).length, 1, 'one backup');
});
