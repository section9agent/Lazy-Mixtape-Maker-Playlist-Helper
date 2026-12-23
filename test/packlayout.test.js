// The phone app plans a pack in the page and has its own Java code write it (0.7.5). The plan has to put every
// file exactly where the page's own zip writer would, or the songs would be read from the wrong place later.
const test = require('node:test');
const assert = require('node:assert');
const Pack = require('../shared/songpack.js');

test('zipLayout puts every entry where buildZip does, and gives the same size', async () => {
  const entries = [
    { name: Pack.SESSION_ENTRY, blob: new Blob(['{"name":"Late Night Drive"}']) },
    { name: 'covers/c1.jpg', blob: new Blob([new Uint8Array(1234)]) },
    { name: Pack.entryName(0, 'Ünïcode – song.mp3'), blob: new Blob([new Uint8Array(70000).fill(3)]) },
    { name: Pack.entryName(1, 'b.flac'), blob: new Blob([new Uint8Array(5)]) },
    { name: Pack.entryName(2, 'empty.mp3'), blob: new Blob([]) },
  ];
  const a = new Map();
  const b = new Map();
  const zip = await Pack.buildZip(entries, null, a);
  const plan = Pack.zipLayout(entries, b);
  assert.deepStrictEqual([...b], [...a]);
  assert.strictEqual(plan.size, zip.size);
  assert.strictEqual(plan.entries, entries);
  const bytes = new Uint8Array(await zip.arrayBuffer());
  for (const [name, at] of a) {
    const want = new Uint8Array(await entries.find((e) => e.name === name).blob.arrayBuffer());
    assert.deepStrictEqual(bytes.subarray(at.start, at.start + at.size), want, name);
  }
});

test('pack() with build: false plans the pack and reads nothing but the check', async () => {
  const S = { serialize: (s) => JSON.stringify(s), parse: (t) => JSON.parse(t) };
  let reads = 0;
  const src = (n) => ({ lazy: true, size: n, type: '', name: 'x.mp3', where: { directory: 'DATA', path: 'songs/x', offset: 0 }, read: async (a, b) => { reads++; return new Uint8Array(b - a); } });
  const session = { name: 'm', tracks: [{ source: 'device', filename: 'a.mp3', size: 100 }, { source: 'device', filename: 'b.mp3', size: 200 }] };
  const files = new Map([[Pack.key(session.tracks[0]), src(100)], [Pack.key(session.tracks[1]), src(200)]]);
  const checked = [];
  const res = await Pack.pack(session, files, S, null, { build: false, check: async (f) => { checked.push(f.size); } });
  assert.strictEqual(res.blob, null);
  assert.strictEqual(reads, 0);
  assert.deepStrictEqual(checked, [100, 200]);
  assert.strictEqual(res.packed, 2);
  assert.ok(res.plan.size > 300);
  assert.strictEqual(res.places.size, 2);
  // the song entries keep their source, so the app's own code knows where to read them
  assert.ok(res.plan.entries.filter((e) => e.blob.where).length === 2);
});
