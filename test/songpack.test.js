// Song packs: the phone's zip writer (shared/songpack.js) and the desktop's reader (main/songpack.js).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { execFileSync } = require('child_process');
const Pack = require('../shared/songpack');
const Session = require('../shared/session');
const songPack = require('../main/songpack');

function tmpdir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'lmmh-pack-'));
}

function bytes(n, seed) {
  const b = Buffer.alloc(n);
  for (let i = 0; i < n; i++) b[i] = (i * 31 + seed) & 0xff;
  return b;
}

async function makePack(dir, files, extraTracks = []) {
  const map = new Map();
  const tracks = [];
  for (const [filename, data] of files) {
    map.set(Pack.key({ filename, size: data.length }), new Blob([data]));
    const m = /^(.+?) - (.+)\.\w+$/.exec(filename);
    tracks.push({ source: 'device', filename, size: data.length, artist: m ? m[1] : '', title: m ? m[2] : filename, duration: 200 });
  }
  const session = Session.create('Phone Mix', [...tracks, ...extraTracks]);
  const res = await Pack.pack(session, map, Session);
  const file = path.join(dir, 'Phone Mix.lmmpack');
  fs.writeFileSync(file, Buffer.from(await res.blob.arrayBuffer()));
  return { file, res, session };
}

test('crc32 matches zlib', () => {
  const b = bytes(100000, 7);
  assert.strictEqual(Pack.crcUpdate(Pack.crcUpdate(0, b.subarray(0, 333)), b.subarray(333)), zlib.crc32(b));
});

test('the phone packs its songs and the desktop unpacks them as local songs', async () => {
  const dir = tmpdir();
  const songA = bytes(5 * 1024 * 1024 + 17, 1);   // bigger than one 4 MB checksum step
  const songB = bytes(1234, 2);
  const yt = { source: 'youtube', url: 'https://music.youtube.com/watch?v=dQw4w9WgXcQ', videoId: 'dQw4w9WgXcQ', title: 'Song' };
  const { file, res } = await makePack(dir, [['Daft Punk - One More Time.mp3', songA], ['Björk - Jóga.flac', songB]], [yt,
    { source: 'device', filename: 'Not picked.mp3', size: 99, title: 'Not picked' }]);
  assert.strictEqual(res.packed, 2);
  assert.strictEqual(res.missing.length, 1);

  // Any zip tool can read it.
  const py = execFileSync('python3', ['-c', 'import sys,zipfile;z=zipfile.ZipFile(sys.argv[1]);print(z.testzip());print("\\n".join(z.namelist()))', file]).toString();
  assert.match(py, /^None\nsession\.lmmhelper\nsongs\/01 - Daft Punk - One More Time\.mp3\nsongs\/02 - Björk - Jóga\.flac\n$/);

  const events = [];
  const got = await songPack.open(file, { onEvent: (e) => events.push(e) });
  assert.strictEqual(got.unpacked, 2);
  assert.strictEqual(got.dir, path.join(dir, 'Phone Mix songs'));
  const t = got.session.tracks;
  assert.deepStrictEqual(t.map((x) => x.source), ['local', 'local', 'youtube', 'device']);
  assert.strictEqual(t[0].path, path.join(got.dir, 'Daft Punk - One More Time.mp3'));
  assert.ok(fs.readFileSync(t[0].path).equals(songA));
  assert.ok(fs.readFileSync(t[1].path).equals(songB));
  assert.strictEqual(t[1].filename, 'Björk - Jóga.flac');
  assert.strictEqual(t[0].fromPack, true);
  assert.strictEqual(t[0].title, 'One More Time');
  assert.strictEqual(t[3].packed, undefined);
  assert.strictEqual(events.length, 2);

  // Opening it again reuses the unpacked files instead of making copies.
  const again = await songPack.open(file);
  assert.strictEqual(again.unpacked, 0);
  assert.strictEqual(again.reused, 2);
  assert.deepStrictEqual(fs.readdirSync(got.dir).sort(), ['Björk - Jóga.flac', 'Daft Punk - One More Time.mp3']);
});

test('a pack re-zipped by another tool (compressed) still opens', async () => {
  const dir = tmpdir();
  const { file } = await makePack(dir, [['A - B.mp3', bytes(70000, 3)]]);
  const x = path.join(dir, 'x');
  execFileSync('python3', ['-c', `import sys,zipfile
src=zipfile.ZipFile(sys.argv[1]); out=zipfile.ZipFile(sys.argv[2],'w',zipfile.ZIP_DEFLATED)
for n in src.namelist(): out.writestr('Phone Mix/'+n, src.read(n))
out.close()`, file, path.join(dir, 'rezipped.zip')]);
  const got = await songPack.open(path.join(dir, 'rezipped.zip'), { dir: x });
  assert.strictEqual(got.unpacked, 1);
  assert.ok(fs.readFileSync(got.session.tracks[0].path).equals(bytes(70000, 3)));
});

test('a damaged or cut-short pack is caught and leaves no half file', async () => {
  const dir = tmpdir();
  const { file } = await makePack(dir, [['A - B.mp3', bytes(50000, 4)]]);
  const buf = fs.readFileSync(file);
  buf[Math.floor(buf.length / 2)] ^= 0xff;   // in the middle of the song
  const sess = Buffer.from(buf);
  sess[60] ^= 0x01;                           // inside the playlist
  const badSession = path.join(dir, 'bad-session.lmmpack');
  fs.writeFileSync(badSession, sess);
  await assert.rejects(songPack.open(badSession, { dir: path.join(dir, 'out2') }), /damaged/);
  const bad = path.join(dir, 'bad.lmmpack');
  fs.writeFileSync(bad, buf);
  await assert.rejects(songPack.open(bad, { dir: path.join(dir, 'out') }), /damaged/);
  assert.deepStrictEqual(fs.readdirSync(path.join(dir, 'out')), []);

  const cut = path.join(dir, 'cut.lmmpack');
  fs.writeFileSync(cut, fs.readFileSync(file).subarray(0, 20000));
  await assert.rejects(songPack.open(cut), /isn't a song pack/);
});

test('song paths that try to leave the songs folder are ignored', () => {
  assert.strictEqual(Pack.safeSongEntry('songs/../../evil.mp3'), null);
  assert.strictEqual(Pack.safeSongEntry('songs/a/b.mp3'), null);
  assert.strictEqual(Pack.safeSongEntry('/etc/passwd'), null);
  assert.strictEqual(Pack.safeSongEntry('songs/01 - ok.mp3'), 'songs/01 - ok.mp3');
  const t = Session.cleanTrack({ source: 'device', filename: 'x.mp3', packed: 'songs/../x.mp3' });
  assert.strictEqual(t.packed, undefined);
  assert.strictEqual(Pack.entryName(2, 'C:\\phone\\a:b?.mp3'), 'songs/03 - a_b_.mp3');
});

test('a zip without a session is refused clearly', async () => {
  const dir = tmpdir();
  const blob = await Pack.buildZip([{ name: 'hello.txt', blob: new Blob(['hi']) }]);
  const f = path.join(dir, 'other.zip');
  fs.writeFileSync(f, Buffer.from(await blob.arrayBuffer()));
  await assert.rejects(songPack.open(f), /no playlist helper session/);
});

test('the phone can open a pack again and get its songs back without copying them', async () => {
  const dir = tmpdir();
  const songA = bytes(300000, 5);
  const { file } = await makePack(dir, [['Daft Punk - One More Time.mp3', songA]]);
  const blob = new Blob([fs.readFileSync(file)]);
  assert.strictEqual(await Pack.isZip(blob), true);
  assert.strictEqual(await Pack.isZip(new Blob(['{"format":1}'])), false);
  const { text, songs } = await Pack.unpackLazy(blob);
  const s = Session.parse(text);
  const t = s.tracks[0];
  assert.strictEqual(t.packed, 'songs/01 - Daft Punk - One More Time.mp3');
  const got = Buffer.from(await songs.get(t.packed).arrayBuffer());
  assert.ok(got.equals(songA));

  // A pack someone re-zipped with compression opens too.
  const re = path.join(dir, 're.zip');
  execFileSync('python3', ['-c', `import sys,zipfile
src=zipfile.ZipFile(sys.argv[1]); out=zipfile.ZipFile(sys.argv[2],'w',zipfile.ZIP_DEFLATED)
for n in src.namelist(): out.writestr('x/'+n, src.read(n))
out.close()`, file, re]);
  const again = await Pack.unpackLazy(new Blob([fs.readFileSync(re)]));
  assert.ok(Buffer.from(await again.songs.get(t.packed).arrayBuffer()).equals(songA));
});
