// Packs in parts (0.9.1): a pack too big for one zip file is shared out between ordinary zip files ("parts"), and a
// file too big for one part goes in pieces. Tried here with a tiny part size so everything runs in memory.
const test = require('node:test');
const assert = require('node:assert');
const Pack = require('../shared/songpack');
const Session = require('../shared/session');

const bytes = (n, seed) => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) b[i] = (i * 7 + seed) & 0xff; return b; };

async function partsOf(session, files, max, visuals = '') {
  const res = await Pack.pack(session, files, Session, null, { partMax: max, visuals, minPiece: 0 });
  return res;
}
async function entriesOf(blob) {
  const list = await Pack.readZip(blob);
  const m = list.find((e) => e.name === Pack.PARTS_ENTRY);
  const manifest = m ? Pack.readPartsText(new TextDecoder().decode(new Uint8Array(await m.blob.arrayBuffer()))) : null;
  return { entries: list, manifest };
}
async function joined(file) {
  const out = [];
  for (const p of file.pieces) out.push(new Uint8Array(await p.entry.blob.arrayBuffer()));
  const all = new Uint8Array(out.reduce((n, x) => n + x.length, 0));
  let at = 0;
  for (const x of out) { all.set(x, at); at += x.length; }
  return all;
}

const track = (i, name, size) => ({ id: 't' + i, source: 'device', title: name, artist: 'Ohm-N-I', filename: name, size });

test('a pack that fits in one file is laid out exactly as before (no pack-parts.json)', async () => {
  const songs = [bytes(1000, 1), bytes(2000, 2)];
  const session = { name: 'Small Mix', tracks: [track(0, 'a.mp3', 1000), track(1, 'b.mp3', 2000)], settings: {} };
  const files = new Map(session.tracks.map((t, i) => [Pack.key(t), new Blob([songs[i]])]));
  const res = await Pack.pack(session, files, Session, null, {});
  assert.strictEqual(res.parts.length, 1);
  assert.ok(res.blob, 'one pack, as a blob');
  const list = await Pack.readZip(res.blob);
  assert.ok(!list.some((e) => e.name === Pack.PARTS_ENTRY));
  const p = res.places.get(Pack.key(session.tracks[1]));
  assert.strictEqual(p.part, 0);
  assert.deepStrictEqual(new Uint8Array(await res.blob.slice(p.start, p.start + p.size).arrayBuffer()), songs[1]);
});

test('a big pack comes in parts; a file too big for a part goes in pieces; both read back whole', async () => {
  const sizes = [40000, 150000, 30000, 30000];   // the second is bigger than a part
  const songs = sizes.map((n, i) => bytes(n, i + 3));
  const session = { name: 'Big "Mix"', tracks: sizes.map((n, i) => track(i, `song ${i}.mp4`, n)), settings: {},
    covers: { ['a'.repeat(16)]: Buffer.from(bytes(500, 9)).toString('base64') } };
  session.tracks[0].cover = 'a'.repeat(16);
  const files = new Map(session.tracks.map((t, i) => [Pack.key(t), new Blob([songs[i]])]));
  const MAX = 64 * 1024;
  const res = await partsOf(session, files, MAX, JSON.stringify({ lmm_shader_backup: 1, shaders: [], media: {} }));
  assert.ok(res.parts.length >= 4, `parts: ${res.parts.length}`);
  for (const p of res.parts) assert.ok(p.blob.size <= MAX, `part ${p.part} is ${p.blob.size}`);
  assert.strictEqual(res.parts[0].entries[0].name, Pack.PARTS_ENTRY);
  assert.strictEqual(res.parts[0].entries[1].name, Pack.SESSION_ENTRY);
  // read every part back (in a shuffled order) and put them together
  const read = [];
  for (const p of [...res.parts].reverse()) read.push({ ...(await entriesOf(p.blob)), label: `part ${p.part}` });
  const set = Pack.joinParts(read, (k) => Pack.partFileName('Big Mix', k));
  assert.strictEqual(set.parts, res.parts.length);
  const sess = Session.parse(new TextDecoder().decode(await joined(set.files.get(Pack.SESSION_ENTRY))));
  assert.strictEqual(sess.tracks.length, 4);
  for (const t of sess.tracks) {
    const f = set.files.get(t.packed);
    assert.ok(f, t.packed);
    assert.deepStrictEqual(await joined(f), songs[Number(t.id.slice(1))], t.packed);
  }
  assert.ok(set.files.get(sess.tracks[1].packed).pieces.length >= 2, 'the big one is in pieces');
  assert.ok(set.files.has(Pack.VISUALS_ENTRY));
  // where each song sits, as the phone keeps it
  const big = res.places.get(Pack.key(session.tracks[1]));
  assert.ok(big.spans && big.spans.length >= 2);
  assert.strictEqual(big.size, 150000);
  const got = [];
  for (const sp of big.spans) got.push(new Uint8Array(await res.parts[sp.part].blob.slice(sp.start, sp.start + sp.size).arrayBuffer()));
  assert.deepStrictEqual(new Uint8Array(Buffer.concat(got)), songs[1]);
  const small = res.places.get(Pack.key(session.tracks[3]));
  assert.deepStrictEqual(new Uint8Array(await res.parts[small.part].blob.slice(small.start, small.start + small.size).arrayBuffer()), songs[3]);

  // a part missing, and a part from another pack, are named
  assert.throws(() => Pack.joinParts(read.filter((p) => p.manifest.part !== 2), (k) => Pack.partFileName('Big Mix', k)), /comes in \d+ parts, and part 2 \(Big Mix\.part2\.lmmpack\) isn't here/);
  const other = await partsOf({ ...session, name: 'Other' }, files, MAX);
  const stranger = { ...(await entriesOf(other.parts[1].blob)), label: 'Other.part2.lmmpack' };
  assert.throws(() => Pack.joinParts([read.find((p) => p.manifest.part === 1), stranger]), /Other\.part2\.lmmpack is from another pack/);
});

test('part names', () => {
  assert.strictEqual(Pack.partFileName('Mix', 1), 'Mix.lmmpack');
  assert.strictEqual(Pack.partFileName('Mix', 3), 'Mix.part3.lmmpack');
  assert.deepStrictEqual(Pack.partOfName('/x/Mix.part12.lmmpack'), { base: 'Mix', part: 12 });
  assert.deepStrictEqual(Pack.partOfName('Mix.lmmpack'), { base: 'Mix', part: 0 });
  assert.strictEqual(Pack.readPartsText(Pack.partsText('0123456789abcdef', 2, 3, 'Mix', 'x')).part, 2);
  assert.strictEqual(Pack.readPartsText('{"nope":1}'), null);
  assert.deepStrictEqual(Pack.cutSpans([{ path: 'a', offset: 10, length: 5 }, { path: 'b', offset: 0, length: 5 }], 3, 7),
    [{ path: 'a', offset: 13, length: 2 }, { path: 'b', offset: 0, length: 2 }]);
});

// The computer app: saving a pack in parts, and opening it from any part (renamed parts found too).
test('computer: saves a pack in parts and opens it from any part; a missing or stray part is named', async () => {
  const fs = require('fs');
  const os = require('os');
  const path = require('path');
  const songPack = require('../main/songpack');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmmh-parts-'));
  const sizes = [90000, 300000, 50000];
  const tracks = sizes.map((n, i) => {
    const f = path.join(dir, `song ${i}.mp3`);
    fs.writeFileSync(f, Buffer.from(bytes(n, i + 11)));
    return { id: 'l' + i, source: 'local', title: `Song ${i}`, artist: 'Ohm-N-I', path: f, filename: path.basename(f), size: n };
  });
  const out = path.join(dir, 'out');
  fs.mkdirSync(out);
  const file = path.join(out, 'Part Mix.lmmpack');
  // an earlier, bigger save left a part this one won't have
  const res = await songPack.save(file, { name: 'Part Mix', tracks, settings: {} }, { partMax: 160 * 1024 });
  assert.ok(res.parts.length >= 3, `parts ${res.parts.length}`);
  for (const p of res.parts) assert.ok(fs.statSync(p).size <= 160 * 1024);
  assert.deepStrictEqual(res.parts.map((p) => path.basename(p)).slice(0, 2), ['Part Mix.lmmpack', 'Part Mix.part2.lmmpack']);
  // open from the last part, with part 2 renamed
  fs.renameSync(res.parts[1], path.join(out, 'renamed.lmmpack'));
  const got = await songPack.open(res.parts[res.parts.length - 1], { dir: path.join(dir, 'unpacked') });
  assert.strictEqual(got.unpacked + got.reused, 3);
  assert.strictEqual(got.parts.length, res.parts.length);
  for (const t of got.session.tracks) {
    const i = Number(t.title.split(' ')[1]);
    assert.deepStrictEqual(fs.readFileSync(t.path), Buffer.from(bytes(sizes[i], i + 11)), t.title);
  }
  // part 2 gone: the message names it
  fs.rmSync(path.join(out, 'renamed.lmmpack'));
  await assert.rejects(songPack.open(file, { dir: path.join(dir, 'u2') }), /comes in \d+ parts, and part 2 \(Part Mix\.part2\.lmmpack\) isn't in/);
  // a part 2 from another save of the pack
  const other = path.join(dir, 'other');
  fs.mkdirSync(other);
  const res2 = await songPack.save(path.join(other, 'Part Mix.lmmpack'), { name: 'Part Mix', tracks, settings: {} }, { partMax: 160 * 1024 });
  fs.copyFileSync(res2.parts[1], path.join(out, 'Part Mix.part2.lmmpack'));
  await assert.rejects(songPack.open(file, { dir: path.join(dir, 'u3') }), /Part Mix\.part2\.lmmpack is there, but it's from another save of the pack/);
  // saving again smaller removes the parts it no longer has
  const res3 = await songPack.save(file, { name: 'Part Mix', tracks: tracks.slice(0, 1), settings: {} }, { partMax: 160 * 1024 });
  assert.strictEqual(res3.parts.length, 1);
  assert.ok(res3.staleParts.length >= 1);
  assert.ok(!fs.existsSync(path.join(out, 'Part Mix.part2.lmmpack')));
  fs.rmSync(dir, { recursive: true, force: true });
});
