// Runs the phone app's own pack writer (PackFiles.java) on this computer, when Java is installed, and checks its
// pack is byte for byte the one the page's zip writer makes, that a stopped save leaves the old pack as it was,
// and that the page can read the result.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
const Pack = require('../shared/songpack.js');

const SRC = path.join(__dirname, '..', 'android-app/android/app/src/main/java/app/lazymixtapemaker/playlisthelper/PackFiles.java');
const hasJava = spawnSync('javac', ['-version']).status === 0;

test('PackFiles.java writes the same pack as buildZip, and a stopped save changes nothing', { skip: !hasJava && 'no Java here' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'packfiles-'));
  execFileSync('javac', ['-d', path.join(dir, 'out'), SRC, path.join(__dirname, 'fixtures/java/Cli.java')], { stdio: 'ignore' });
  const song = (n, seed) => Buffer.from(Array.from({ length: n }, (_, i) => (i * seed) & 255));
  const files = { a: song(300000, 7), b: song(123457, 13) };
  for (const [k, v] of Object.entries(files)) fs.writeFileSync(path.join(dir, k), v);
  // b also sits inside an "old pack", 900 bytes in
  fs.writeFileSync(path.join(dir, 'old'), Buffer.concat([Buffer.alloc(900, 1), files.b, Buffer.alloc(10)]));
  fs.writeFileSync(path.join(dir, 'sess'), '{"name":"Ünï"}');
  const spec = [[Pack.SESSION_ENTRY, 'sess', 0, Buffer.byteLength('{"name":"Ünï"}')], [Pack.entryName(0, 'a.mp3'), 'a', 0, files.a.length], [Pack.entryName(1, 'b – é.mp3'), 'old', 900, files.b.length]];
  const entries = [{ name: spec[0][0], blob: new Blob(['{"name":"Ünï"}']) }, { name: spec[1][0], blob: new Blob([files.a]) }, { name: spec[2][0], blob: new Blob([files.b]) }];
  const want = Buffer.from(await (await Pack.buildZip(entries)).arrayBuffer());
  const out = path.join(dir, 'pack.lmmpack');
  const run = (stopAt) => {
    fs.writeFileSync(path.join(dir, "spec"), [out, want.readUInt16LE(10), want.readUInt16LE(12), want.length, String(stopAt), ...spec.map((s) => [s[0], path.join(dir, s[1]), s[2], s[3]].join('\t'))].join('\n'));
    return execFileSync('java', ['-cp', path.join(dir, 'out'), 'app.lazymixtapemaker.playlisthelper.Cli', path.join(dir, 'spec')], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  };
  fs.writeFileSync(out, 'the good old pack');
  assert.match(run(200000), /^ERR\tStopped/);
  assert.strictEqual(fs.readFileSync(out, 'utf8'), 'the good old pack');
  assert.deepStrictEqual(fs.readdirSync(dir).filter((f) => /\.(saving|old|part)$/.test(f)), []);
  assert.strictEqual(run(-1), `OK\t${want.length}`);
  assert.ok(Buffer.compare(fs.readFileSync(out), want) === 0, 'same bytes as buildZip');
  const back = await Pack.unpackLazy(new Blob([fs.readFileSync(out)]));
  assert.strictEqual(back.songs.size, 2);
  fs.rmSync(dir, { recursive: true, force: true });
});

// 0.9.1: an entry read from pieces of several files, parts put in place as one step (finished after being cut
// off), and ranges joined into one file.
test('PackFiles.java: entries from pieces, committing a pack\'s parts, joining pieces', { skip: !hasJava && 'no Java here' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'packfiles-parts-'));
  execFileSync('javac', ['-d', path.join(dir, 'out'), SRC, path.join(__dirname, 'fixtures/java/Cli.java')], { stdio: 'ignore' });
  const cli = (...args) => execFileSync('java', ['-cp', path.join(dir, 'out'), 'app.lazymixtapemaker.playlisthelper.Cli', ...args], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
  const song = Buffer.from(Array.from({ length: 250000 }, (_, i) => (i * 31) & 255));
  // the song lies in two "old parts": its first 100000 bytes 50 bytes into one, the rest 7 bytes into another
  fs.writeFileSync(path.join(dir, 'p1'), Buffer.concat([Buffer.alloc(50), song.subarray(0, 100000)]));
  fs.writeFileSync(path.join(dir, 'p2'), Buffer.concat([Buffer.alloc(7), song.subarray(100000)]));
  const want = Buffer.from(await (await Pack.buildZip([{ name: 'songs/01 - x.mp4', blob: new Blob([song]) }])).arrayBuffer());
  const out = path.join(dir, 'Mix.part2.lmmpack');
  fs.writeFileSync(path.join(dir, 'spec'), [out, want.readUInt16LE(10), want.readUInt16LE(12), want.length, '-1\tstage',
    `songs/01 - x.mp4\tSEG\t${path.join(dir, 'p1')},50,100000;${path.join(dir, 'p2')},7,150000`].join('\n'));
  fs.writeFileSync(out, 'old part 2');
  assert.strictEqual(cli(path.join(dir, 'spec')), `OK\t${want.length}`);
  assert.strictEqual(fs.readFileSync(out, 'utf8'), 'old part 2', 'staged: the old part is still there');
  assert.ok(Buffer.compare(fs.readFileSync(out + '.saving'), want) === 0, 'same bytes as buildZip');
  // commit two parts at once
  const p1 = path.join(dir, 'Mix.lmmpack');
  fs.writeFileSync(p1, 'old part 1');
  fs.writeFileSync(p1 + '.saving', 'new part 1');
  assert.strictEqual(cli('commit', p1, out), 'OK');
  assert.strictEqual(fs.readFileSync(p1, 'utf8'), 'new part 1');
  assert.ok(Buffer.compare(fs.readFileSync(out), want) === 0);
  assert.deepStrictEqual(fs.readdirSync(dir).filter((f) => /\.(saving|old|commit)$/.test(f)), []);
  // cut off half way: part 1 already in place, part 2 not yet (its old one moved aside): finishing it puts the new one in
  fs.writeFileSync(p1 + '.commit', `${p1}.saving\t${p1}\n${out}.saving\t${out}\n`);
  fs.writeFileSync(out + '.old', 'old part 2');
  fs.renameSync(out, out + '.saving');
  assert.strictEqual(cli('roll', p1 + '.commit'), 'OK');
  assert.ok(Buffer.compare(fs.readFileSync(out), want) === 0);
  assert.deepStrictEqual(fs.readdirSync(dir).filter((f) => /\.(saving|old|commit)$/.test(f)), []);
  // joining the two pieces gives the song back
  const joined = path.join(dir, 'joined.mp4');
  assert.strictEqual(cli('join', joined, `${path.join(dir, 'p1')},50,100000`, `${path.join(dir, 'p2')},7,150000`), 'OK\t250000');
  assert.ok(Buffer.compare(fs.readFileSync(joined), song) === 0);
  fs.rmSync(dir, { recursive: true, force: true });
});
