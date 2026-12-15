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
  assert.strictEqual(s.version, 2);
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
