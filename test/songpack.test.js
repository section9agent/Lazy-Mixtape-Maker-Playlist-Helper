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
  assert.deepStrictEqual(fs.readdirSync(got.dir).sort(), ['.unpacked-songs.json', 'Björk - Jóga.flac', 'Daft Punk - One More Time.mp3']);
  assert.deepStrictEqual(songPack.unpackedList(got.dir).sort(), ['Björk - Jóga.flac', 'Daft Punk - One More Time.mp3']);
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

test('song info and cover pictures travel in the pack, on both apps', async () => {
  const dir = tmpdir();
  const pic = execFileSync(require('ffmpeg-static'), ['-v', 'error', '-f', 'lavfi', '-i', 'color=c=0x2266ff:s=600x600', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'mjpeg', '-']);
  const key = require('crypto').createHash('sha1').update(pic).digest('hex').slice(0, 16);
  const song = bytes(4000, 3);
  const map = new Map([[Pack.key({ filename: 'Phone - Song.mp3', size: song.length }), new Blob([song])]]);
  const session = Session.create('Info Mix', [
    { source: 'device', filename: 'Phone - Song.mp3', size: song.length, title: 'My Title', artist: 'My Artist', infoEdited: true, cover: key, noVocals: true },
    { source: 'youtube', videoId: 'dQw4w9WgXcQ', title: 'No Cover Please', infoEdited: true, cover: '' },
  ], {}, {}, null, { [key]: pic.toString('base64') });
  const res = await Pack.pack(session, map, Session);
  const file = path.join(dir, 'Info Mix.lmmpack');
  fs.writeFileSync(file, Buffer.from(await res.blob.arrayBuffer()));
  const names = execFileSync('python3', ['-c', 'import sys,zipfile;print("\\n".join(zipfile.ZipFile(sys.argv[1]).namelist()))', file]).toString().trim().split('\n');
  assert.deepStrictEqual(names, ['session.lmmhelper', `covers/${key}.jpg`, 'songs/01 - Phone - Song.mp3']);

  // the desktop unpacks it: the song becomes a local song and keeps its info
  const got = await songPack.open(file);
  const [a, b] = got.session.tracks;
  assert.deepStrictEqual([a.source, a.title, a.artist, a.infoEdited, a.cover, a.noVocals], ['local', 'My Title', 'My Artist', true, key, true]);
  assert.deepStrictEqual([b.cover, b.infoEdited], ['', true]);
  assert.ok(Buffer.from(got.session.covers[key], 'base64').equals(pic));

  // the phone opens it again
  const lazy = await Pack.unpackLazy(new Blob([fs.readFileSync(file)]));
  assert.ok(Buffer.from(lazy.covers.get(key)).equals(pic));
  assert.strictEqual(Session.parse(lazy.text).tracks[0].cover, key);

  // a session that lost its copy of the picture gets it back from covers/
  const stripped = path.join(dir, 'stripped.lmmpack');
  execFileSync('python3', ['-c', `import sys,zipfile,json
src=zipfile.ZipFile(sys.argv[1]); out=zipfile.ZipFile(sys.argv[2],'w')
for n in src.namelist():
    d=src.read(n)
    if n=='session.lmmhelper':
        j=json.loads(d); j['covers']={}; d=json.dumps(j).encode()
    out.writestr(n,d)
out.close()`, file, stripped]);
  assert.strictEqual((await songPack.open(stripped, { dir: path.join(dir, 's2') })).session.tracks[0].cover, key);
  assert.strictEqual(Session.parse((await Pack.unpackLazy(new Blob([fs.readFileSync(stripped)]))).text).tracks[0].cover, key);
});

test('the desktop saves a pack the phone can open, and opening it on the desktop again uses the files where they are', async () => {
  const dir = tmpdir();
  const music = path.join(dir, 'Music');
  fs.mkdirSync(music);
  const a = path.join(music, 'Neon Harbor - Chrome Sunset.mp3');
  const b = path.join(music, 'Test Signal - Gridline Drive.mp4');
  fs.writeFileSync(a, bytes(70000, 1));
  fs.writeFileSync(b, bytes(90000, 2));
  const KEY = '0123456789abcdef';
  const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 0xff, 0xd9]).toString('base64');
  const session = Session.create('Desk Mix', [
    { source: 'local', path: a, title: 'Chrome Sunset', artist: 'Neon Harbor', duration: 16, infoEdited: true, cover: KEY, noVocals: true },
    { source: 'youtube', url: 'https://music.youtube.com/watch?v=dQw4w9WgXcQ', videoId: 'dQw4w9WgXcQ', title: 'Linked', artist: 'YT' },
    { source: 'local', path: b, title: 'Gridline Drive', artist: 'Test Signal', duration: 16 },
    { source: 'local', path: path.join(music, 'gone.mp3'), title: 'Gone', artist: 'Nobody' },
  ], {}, {}, null, { [KEY]: JPEG });
  const file = path.join(dir, 'Desk Mix.lmmpack');
  const res = await songPack.save(file, session);
  assert.strictEqual(res.packed, 2);
  assert.strictEqual(res.missing.length, 1);
  assert.match(res.missing[0], /^"Nobody - Gone" \(a local file on the computer: .*gone\.mp3\)$/);
  assert.deepStrictEqual(songPack.readEntries(file).map((e) => e.name),
    ['session.lmmhelper', `covers/${KEY}.jpg`, 'songs/01 - Neon Harbor - Chrome Sunset.mp3', 'songs/03 - Test Signal - Gridline Drive.mp4']);

  // the phone: songs come in as phone songs it can play and pack again, with their song info
  const blob = await fs.openAsBlob(file);
  const ph = await Pack.unpackLazy(blob);
  const ps = Session.parse(ph.text);
  assert.deepStrictEqual(ps.tracks.map((t) => [t.source, t.packed || '']),
    [['device', 'songs/01 - Neon Harbor - Chrome Sunset.mp3'], ['youtube', ''], ['device', 'songs/03 - Test Signal - Gridline Drive.mp4'], ['local', '']]);
  assert.strictEqual(ps.tracks[0].cover, KEY);
  assert.strictEqual(ps.tracks[0].noVocals, true);
  assert.strictEqual(ps.covers[KEY], JPEG);
  assert.strictEqual(Buffer.from(await ph.songs.get(ps.tracks[0].packed).arrayBuffer()).equals(fs.readFileSync(a)), true);
  // the phone packs it again (as it does on "Save pack"): where the songs were on the computer comes along
  const again = await Pack.pack(ps, new Map(ps.tracks.filter((t) => t.packed).map((t) => [Pack.key(t), ph.songs.get(t.packed)])), Session);
  const back = path.join(dir, 'Back.lmmpack');
  fs.writeFileSync(back, Buffer.from(await again.blob.arrayBuffer()));

  // the desktop again: the songs are still where they were, so nothing is unpacked
  const op = await songPack.open(back);
  assert.strictEqual(op.unpacked, 0);
  assert.deepStrictEqual(op.session.tracks.filter((t) => t.source === 'local').map((t) => t.path), [a, b, path.join(music, 'gone.mp3')]);
  assert.strictEqual(op.session.tracks[0].cover, KEY);
  assert.ok(!fs.existsSync(songPack.songsDirFor(back)) || fs.readdirSync(songPack.songsDirFor(back)).length === 0);
  // a song that moved on the computer is unpacked beside the pack as usual
  fs.renameSync(b, b + '.moved');
  const op2 = await songPack.open(back);
  assert.strictEqual(op2.unpacked, 1);
  assert.strictEqual(path.dirname(op2.session.tracks[2].path), songPack.songsDirFor(back));
});

// A stand-in for yt-dlp: "downloads" made-up bytes, or fails for the links listed in `bad`.
function fakeYtdlp(bad = {}) {
  const calls = [];
  return {
    calls,
    async download(url, work, opts) {
      calls.push(url);
      if (bad[url]) throw new Error(bad[url]);
      fs.mkdirSync(work, { recursive: true });
      const id = /v=([\w-]{11})/.exec(url)[1];
      const f = path.join(work, `${id}.${opts.format === 'flac' ? 'flac' : 'mp3'}`);
      fs.writeFileSync(f, bytes(50000 + calls.length, calls.length + 7));
      if (opts.onProgress) opts.onProgress(100);
      return f;
    },
  };
}

test('the desktop packs every song it has a file for, YouTube songs and project songs included, and it all comes back', async () => {
  const dir = tmpdir();
  const music = path.join(dir, 'Music');
  const out = path.join(dir, 'Mixtapes');
  fs.mkdirSync(music);
  const a = path.join(music, 'Neon Harbor - Chrome Sunset.mp3');
  fs.writeFileSync(a, bytes(70000, 1));
  const yt = (id, title) => ({ source: 'youtube', url: `https://music.youtube.com/watch?v=${id}`, videoId: id, title, artist: 'YT Artist', thumbnail: `https://i.ytimg.com/vi/${id}/hq.jpg` });
  // an earlier build of this mixtape already downloaded the first YouTube song
  const builtDir = path.join(out, 'Desk Mix');
  fs.mkdirSync(builtDir, { recursive: true });
  fs.writeFileSync(path.join(builtDir, '02 - YT Artist - Built Song.mp3'), bytes(60000, 3));
  fs.writeFileSync(path.join(builtDir, 'Desk Mix.lmmhelper'), Session.serialize(Session.create('Desk Mix', [
    { ...yt('aaaaaaaaaaa', 'Built Song'), file: '02 - YT Artist - Built Song.mp3' },
  ])));
  // a Lazy Mixtape Maker project being edited, with one of its songs
  const projDir = path.join(dir, 'Friday Mix');
  fs.mkdirSync(projDir);
  const projSong = path.join(projDir, 'In The Mix.mp3');
  fs.writeFileSync(projSong, bytes(40000, 4));
  const projFile = path.join(projDir, 'Friday Mix.lmm');
  fs.writeFileSync(projFile, JSON.stringify({ format: 'lazy-mixtape-maker-session', plan: { tracks: [{ uid: 'u1', song_id: 's1' }] }, songs: [{ id: 's1', path: projSong, filename: 'In The Mix.mp3' }] }));
  const session = Session.create('Desk Mix', [
    { source: 'lmm', uid: 'u1', songId: 's1', filename: 'In The Mix.mp3', title: 'In The Mix', artist: 'Mixed' },
    { source: 'local', path: a, title: 'Chrome Sunset', artist: 'Neon Harbor', noVocals: true },
    yt('aaaaaaaaaaa', 'Built Song'),
    yt('bbbbbbbbbbb', 'Fresh Song'),
    yt('ccccccccccc', 'Blocked Song'),
  ], {}, {}, { file: projFile, name: 'Friday Mix', uids: ['u1'] });
  const ytdlp = fakeYtdlp({ 'https://music.youtube.com/watch?v=ccccccccccc': 'Video unavailable' });
  const file = path.join(dir, 'Desk Mix.lmmpack');
  const events = [];
  const res = await songPack.save(file, session, { ytdlp, outputDir: out, onEvent: (e) => events.push(e) });
  assert.strictEqual(res.packed, 4);
  assert.strictEqual(res.downloaded, 1);
  assert.deepStrictEqual(ytdlp.calls, ['https://music.youtube.com/watch?v=bbbbbbbbbbb', 'https://music.youtube.com/watch?v=ccccccccccc']);
  assert.deepStrictEqual(res.failed, [{ title: 'YT Artist - Blocked Song', error: "YouTube says the video isn't available (Video unavailable)", url: 'https://music.youtube.com/watch?v=ccccccccccc' }]);
  assert.deepStrictEqual(res.left, []);
  // the download is in the pack now, so the download itself is cleared (and its folder, now empty)
  const fresh = path.join(out, 'YouTube downloads (playlist helper)', 'YT Artist - Fresh Song [bbbbbbbbbbb].mp3');
  assert.strictEqual(res.cleared, 1);
  assert.ok(!fs.existsSync(fresh));
  assert.ok(!fs.existsSync(path.join(out, 'YouTube downloads (playlist helper)')));
  assert.ok(events.some((e) => e.type === 'track' && e.index === 3 && e.state === 'downloaded'));
  assert.ok(events.some((e) => e.type === 'track' && e.index === 4 && e.state === 'failed'));

  // the phone: everything with a file plays from the pack, and the YouTube songs keep their link and picture
  const ph = await Pack.unpackLazy(await fs.openAsBlob(file));
  const ps = Session.parse(ph.text);
  assert.deepStrictEqual(ps.tracks.map((t) => [t.source, !!(t.packed && ph.songs.get(t.packed)), t.ytUrl || '']), [
    ['lmm', true, ''],
    ['device', true, ''],
    ['device', true, 'https://music.youtube.com/watch?v=aaaaaaaaaaa'],
    ['device', true, 'https://music.youtube.com/watch?v=bbbbbbbbbbb'],
    ['youtube', false, ''],
  ]);
  assert.strictEqual(ps.tracks[3].thumbnail, 'https://i.ytimg.com/vi/bbbbbbbbbbb/hq.jpg');
  assert.strictEqual(ps.tracks[1].noVocals, true);
  assert.strictEqual(ps.project.name, 'Friday Mix');
  assert.ok(Buffer.from(await ph.songs.get(ps.tracks[0].packed).arrayBuffer()).equals(fs.readFileSync(projSong)));

  // the phone saves its pack again: every file it got goes back, project song copy included
  const picked = new Map(ps.tracks.filter((t) => t.packed).map((t) => [Pack.key(t), ph.songs.get(t.packed)]));
  const again = await Pack.pack(ps, picked, Session);
  assert.strictEqual(again.packed, 4);
  const back = path.join(dir, 'Back.lmmpack');
  fs.writeFileSync(back, Buffer.from(await again.blob.arrayBuffer()));

  // the desktop opens it: the files are used where they are, the project song is the project's again
  // (only the cleared download comes out of the pack; the rest are used where they are)
  const op = await songPack.open(back);
  assert.strictEqual(op.unpacked, 1);
  const t = op.session.tracks;
  assert.deepStrictEqual(t.map((x) => x.source), ['lmm', 'local', 'local', 'local', 'youtube']);
  assert.strictEqual(t[0].packed, undefined);
  assert.deepStrictEqual(t.slice(1, 3).map((x) => x.path), [a, path.join(builtDir, '02 - YT Artist - Built Song.mp3')]);
  assert.strictEqual(path.dirname(t[3].path), op.dir);
  assert.strictEqual(t[3].ytUrl, 'https://music.youtube.com/watch?v=bbbbbbbbbbb');

  // saving a pack again, under another name, takes the fresh song out of the first pack instead of downloading it
  const ytdlp2 = fakeYtdlp({ 'https://music.youtube.com/watch?v=ccccccccccc': 'Video unavailable' });
  const res2 = await songPack.save(path.join(dir, 'Other Name.lmmpack'), session, { ytdlp: ytdlp2, outputDir: out, packs: [file] });
  assert.deepStrictEqual(ytdlp2.calls, ['https://music.youtube.com/watch?v=ccccccccccc']);
  assert.strictEqual(res2.packed, 4);
  assert.strictEqual(res2.downloaded, 0);
  assert.ok(!fs.existsSync(path.join(out, 'YouTube downloads (playlist helper)')), 'the song taken out for a moment is gone again');
  const ph2 = await Pack.unpackLazy(await fs.openAsBlob(path.join(dir, 'Other Name.lmmpack')));
  const fs2 = Session.parse(ph2.text).tracks[3];
  assert.ok(Buffer.from(await ph2.songs.get(fs2.packed).arrayBuffer()).equals(Buffer.from(await ph.songs.get(ps.tracks[3].packed).arrayBuffer())));
});

test('when YouTube downloads keep failing the same way, the rest stay links without trying each one', async () => {
  const dir = tmpdir();
  const tracks = [];
  const bad = {};
  for (let i = 0; i < 8; i++) {
    const id = `song${i}xxxxxx`.slice(0, 11);
    tracks.push({ source: 'youtube', url: `https://music.youtube.com/watch?v=${id}`, videoId: id, title: `Song ${i}` });
    bad[tracks[i].url] = 'yt-dlp could not reach YouTube';
  }
  const ytdlp = fakeYtdlp(bad);
  const res = await songPack.save(path.join(dir, 'Links.lmmpack'), Session.create('Links', tracks), { ytdlp });
  assert.strictEqual(ytdlp.calls.length, 5);
  assert.strictEqual(res.failed.length, 8);
  assert.strictEqual(res.packed, 0);
  const ps = Session.parse((await Pack.unpackLazy(await fs.openAsBlob(path.join(dir, 'Links.lmmpack')))).text);
  assert.ok(ps.tracks.every((t) => t.source === 'youtube'));
});

test('stopping a pack save leaves no pack behind', async () => {
  const dir = tmpdir();
  const ctl = new AbortController();
  const ytdlp = {
    async download() {
      ctl.abort();
      throw new Error('killed');
    },
  };
  const file = path.join(dir, 'Stop.lmmpack');
  const s = Session.create('Stop', [{ source: 'youtube', url: 'https://music.youtube.com/watch?v=ddddddddddd', videoId: 'ddddddddddd', title: 'x' }]);
  await assert.rejects(songPack.save(file, s, { ytdlp, signal: ctl.signal }), /Stopped/);
  assert.ok(!fs.existsSync(file));
});

test('phone to desktop to phone: the phone gets back its own songs and the YouTube songs it added, as files', async () => {
  const dir = tmpdir();
  const yt = { source: 'youtube', url: 'https://music.youtube.com/watch?v=eeeeeeeeeee', videoId: 'eeeeeeeeeee', title: 'Phone Link', artist: 'YT' };
  const { file } = await makePack(dir, [['Neon Harbor - Chrome Sunset.mp3', bytes(30000, 1)], ['Test Signal - Gridline Drive.mp4', bytes(40000, 2)]], [yt]);
  const op = await songPack.open(file);   // the desktop opens the phone's pack
  const ytdlp = fakeYtdlp();
  const back = path.join(dir, 'For Phone.lmmpack');
  const res = await songPack.save(back, op.session, { ytdlp });   // and saves one for the phone
  assert.strictEqual(res.packed, 3);
  assert.strictEqual(res.downloaded, 1);
  const ph = await Pack.unpackLazy(await fs.openAsBlob(back));
  const ps = Session.parse(ph.text);
  assert.ok(ps.tracks.every((t) => t.source === 'device' && ph.songs.get(t.packed)));
  assert.deepStrictEqual(ps.tracks.map((t) => t.filename), ['Neon Harbor - Chrome Sunset.mp3', 'Test Signal - Gridline Drive.mp4', 'YT - Phone Link [eeeeeeeeeee].mp3']);
  assert.ok(Buffer.from(await ph.songs.get(ps.tracks[1].packed).arrayBuffer()).equals(bytes(40000, 2)));
});
