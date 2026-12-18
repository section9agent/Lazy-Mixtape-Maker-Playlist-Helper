// Nothing extra left on disk once a mixtape is saved: packs unpack into the mixtape's own folder and Build moves
// those songs in, YouTube downloads made for a pack are cleared once they're in it, and Build takes them out of the
// saved pack instead of downloading them again.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const ffmpeg = require('ffmpeg-static');
const exporter = require('../main/exporter');
const songPack = require('../main/songpack');
const Pack = require('../shared/songpack');
const Session = require('../shared/session');

function tmpdir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'lmmh-clean-'));
}

function tone(file, freq = 440) {
  execFileSync(ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=${freq}:duration=1`, '-b:a', '128k', file]);
  return fs.readFileSync(file);
}

// every file under a folder, as paths relative to it
function walk(dir, base = dir) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).flatMap((n) => {
    const f = path.join(dir, n);
    return fs.statSync(f).isDirectory() ? walk(f, base) : [path.relative(base, f)];
  }).sort();
}

test('a phone pack unpacks into the mixtape folder, Build moves the songs in, and songs taken off the list are deleted', async () => {
  const root = tmpdir();
  const out = path.join(root, 'Mixtapes');
  const src = path.join(root, 'src');
  fs.mkdirSync(src);
  const songs = [['Neon - One.mp3', tone(path.join(src, 'a.mp3'), 300)], ['Neon - Two.mp3', tone(path.join(src, 'b.mp3'), 500)], ['Neon - Three.mp3', tone(path.join(src, 'c.mp3'), 700)]];
  const map = new Map();
  const tracks = songs.map(([filename, data]) => {
    map.set(Pack.key({ filename, size: data.length }), new Blob([data]));
    return { source: 'device', filename, size: data.length, title: filename.slice(7, -4), artist: 'Neon' };
  });
  const packed = await Pack.pack(Session.create('Road Trip', tracks), map, Session);
  const packFile = path.join(root, 'Downloads', 'Road Trip.lmmpack');
  fs.mkdirSync(path.dirname(packFile));
  fs.writeFileSync(packFile, Buffer.from(await packed.blob.arrayBuffer()));

  // the desktop opens it straight into the mixtape's own folder (what main.js's dirFor picks)
  const got = await songPack.open(packFile, { dirFor: (s) => path.join(out, s.name) });
  assert.strictEqual(got.dir, path.join(out, 'Road Trip'));
  assert.strictEqual(got.unpacked, 3);
  assert.ok(!fs.existsSync(path.join(root, 'Downloads', 'Road Trip songs')), 'no "songs" folder beside the pack');

  // one song is taken off the list before building
  const session = Session.create('Road Trip', got.session.tracks.filter((t) => t.title !== 'Two'));
  const res = await exporter.build({ session, parentDir: out, ytdlp: null, ffmpeg });
  assert.deepStrictEqual(res.failed, []);
  assert.strictEqual(res.moved.length, 2);
  assert.ok(res.deleted >= 1);
  // the mixtape folder holds the numbered songs and nothing else from the pack: no loose copies, no list file
  assert.deepStrictEqual(walk(res.dir), ['01 - Neon - One.mp3', '02 - Neon - Three.mp3', 'Road Trip.lmmhelper', 'Road Trip.m3u8']);
  assert.deepStrictEqual(res.moved.map((m) => m.path), [path.join(res.dir, '01 - Neon - One.mp3'), path.join(res.dir, '02 - Neon - Three.mp3')]);
  // the pack you received is yours: never touched
  assert.ok(fs.existsSync(packFile));

  // building again (after the app took on the new places) keeps everything as it is
  const again = Session.create('Road Trip', session.tracks.map((t) => {
    const m = res.moved.find((x) => x.id === t.id);
    return m ? { ...t, path: m.path, filename: m.filename } : t;
  }));
  const res2 = await exporter.build({ session: again, parentDir: out, ytdlp: null, ffmpeg });
  assert.deepStrictEqual(res2.failed, []);
  assert.deepStrictEqual(walk(res2.dir), ['01 - Neon - One.mp3', '02 - Neon - Three.mp3', 'Road Trip.lmmhelper', 'Road Trip.m3u8']);
  fs.rmSync(root, { recursive: true, force: true });
});

test('a pack opened somewhere else (no mixtape folder chosen) still leaves no "songs" folder after Build', async () => {
  const root = tmpdir();
  const out = path.join(root, 'Mixtapes');
  const data = tone(path.join(root, 'x.mp3'));
  const map = new Map([[Pack.key({ filename: 'A - B.mp3', size: data.length }), new Blob([data])]]);
  const packed = await Pack.pack(Session.create('Solo', [{ source: 'device', filename: 'A - B.mp3', size: data.length, title: 'B', artist: 'A' }]), map, Session);
  const packFile = path.join(root, 'Solo.lmmpack');
  fs.writeFileSync(packFile, Buffer.from(await packed.blob.arrayBuffer()));
  const got = await songPack.open(packFile);
  assert.strictEqual(got.dir, path.join(root, 'Solo songs'));
  const res = await exporter.build({ session: got.session, parentDir: out, ytdlp: null, ffmpeg });
  assert.deepStrictEqual(res.failed, []);
  assert.ok(!fs.existsSync(path.join(root, 'Solo songs')), 'the emptied "songs" folder is gone');
  assert.deepStrictEqual(walk(res.dir), ['01 - A - B.mp3', 'Solo.lmmhelper', 'Solo.m3u8']);
  fs.rmSync(root, { recursive: true, force: true });
});

test('YouTube songs downloaded for a pack are cleared once saved, and Build takes them from the pack', async () => {
  const root = tmpdir();
  const out = path.join(root, 'Mixtapes');
  const calls = [];
  const ytdlp = {
    async download(url, work) {
      calls.push(url);
      fs.mkdirSync(work, { recursive: true });
      const f = path.join(work, `${url.slice(-11)}.mp3`);
      tone(f, 400 + calls.length * 100);
      return f;
    },
  };
  const yt = (id, title) => ({ source: 'youtube', url: `https://music.youtube.com/watch?v=${id}`, videoId: id, title, artist: 'YT', kind: 'song' });
  const session = Session.create('Tube Mix', [yt('aaaaaaaaaaa', 'First'), yt('bbbbbbbbbbb', 'Second')]);
  const packFile = path.join(root, 'Tube Mix.lmmpack');
  const saved = await songPack.save(packFile, session, { ytdlp, outputDir: out });
  assert.strictEqual(saved.downloaded, 2);
  assert.strictEqual(saved.cleared, 2);
  assert.deepStrictEqual(walk(out), [], 'nothing left in the mixtapes folder but the pack you saved');

  const res = await exporter.build({ session, parentDir: out, ytdlp, ffmpeg, packs: [packFile] });
  assert.deepStrictEqual(res.failed, []);
  assert.strictEqual(calls.length, 2, 'nothing downloaded again');
  assert.deepStrictEqual(walk(out), ['Tube Mix/01 - YT - First.mp3', 'Tube Mix/02 - YT - Second.mp3', 'Tube Mix/Tube Mix.lmmhelper', 'Tube Mix/Tube Mix.m3u8']);

  // the pack gone too: then Build downloads, as before
  fs.rmSync(packFile);
  fs.rmSync(path.join(out, 'Tube Mix'), { recursive: true });
  const res2 = await exporter.build({ session, parentDir: out, ytdlp, ffmpeg, packs: [packFile] });
  assert.deepStrictEqual(res2.failed, []);
  assert.strictEqual(calls.length, 4);
  fs.rmSync(root, { recursive: true, force: true });
});

test('a pack of lazily read songs is the same zip, and says where each song sits in it', async () => {
  const a = Buffer.alloc(300000, 7);
  const b = Buffer.from('second song bytes '.repeat(500));
  const lazy = (buf) => ({ lazy: true, size: buf.length, type: 'audio/mpeg', read: async (s, e) => new Uint8Array(buf.subarray(s, e)) });
  const tracks = [{ source: 'device', filename: 'A.mp3', size: a.length, title: 'A' }, { source: 'device', filename: 'B.mp3', size: b.length, title: 'B' }];
  const s = Session.create('Lazy', tracks);
  const plain = await Pack.pack(s, new Map([[Pack.key(tracks[0]), new Blob([a])], [Pack.key(tracks[1]), new Blob([b])]]), Session);
  const viaLazy = await Pack.pack(s, new Map([[Pack.key(tracks[0]), lazy(a)], [Pack.key(tracks[1]), new Blob([b])]]), Session);
  assert.ok(viaLazy.blob.lazy, 'a lazy song makes a lazy pack');
  const zipA = Buffer.from(await plain.blob.arrayBuffer());
  const zipB = Buffer.from(await viaLazy.blob.read(0, viaLazy.blob.size));
  assert.strictEqual(zipB.length, zipA.length);   // only the session's save time differs
  assert.ok(zipA.subarray(1000).equals(zipB.subarray(1000)) || zipA.subarray(1000, 300000).equals(zipB.subarray(1000, 300000)));
  const back = await Pack.unpackLazy(new Blob([zipB]));
  const bs = Session.parse(back.text);
  assert.ok(Buffer.from(await back.songs.get(bs.tracks[0].packed).arrayBuffer()).equals(a));
  assert.ok(Buffer.from(await back.songs.get(bs.tracks[1].packed).arrayBuffer()).equals(b));
  for (const [t, buf] of [[tracks[0], a], [tracks[1], b]]) {
    const at = viaLazy.places.get(Pack.key(t));
    assert.ok(zipB.subarray(at.start, at.start + at.size).equals(buf), `${t.filename} sits where places says`);
  }
});
