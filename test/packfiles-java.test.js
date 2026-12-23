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
    fs.writeFileSync(path.join(dir, 'spec'), [out, want.readUInt16LE(10), want.readUInt16LE(12), want.length, stopAt, ...spec.map((s) => [s[0], path.join(dir, s[1]), s[2], s[3]].join('\t'))].join('\n'));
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
