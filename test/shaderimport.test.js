// Importing visuals the way Lazy Mixtape Maker does, and adding them to its library in its own layout.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Pack = require('../shared/songpack');
const Session = require('../shared/session');
const SI = require('../shared/shaderimport');
const songPack = require('../main/songpack');
const { Library } = require('../main/visuals');

const FIX = path.join(__dirname, 'fixtures', 'shaders');
const read = (n) => new Uint8Array(fs.readFileSync(path.join(FIX, n)));
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lmmh-sh-'));

async function zipFiles(file) {
  return songPack.readAll(file);
}

test('Shadertoy JSON, code and MilkDrop presets are read as Lazy Mixtape Maker reads them', () => {
  const j = SI.fromFile('Neon Grid Sunset.json', read('Neon Grid Sunset.json'));
  assert.strictEqual(j.shaders.length, 1);
  assert.strictEqual(j.shaders[0].name, 'Neon Grid Sunset');
  assert.strictEqual(j.shaders[0].origin, 'shadertoy-json');
  assert.strictEqual(j.shaders[0].kind, 'shadertoy');
  assert.match(j.shaders[0].id, /^[0-9a-f]{10}$/);
  const g = SI.fromFile('neon-grid-sunset.glsl', read('neon-grid-sunset.glsl'));
  assert.strictEqual(g.shaders[0].origin, 'file');
  assert.match(g.shaders[0].source, /mainImage/);
  const m = SI.fromFile('Ohm-N-I - Blue Hour Glow.milk', read('Ohm-N-I - Blue Hour Glow.milk'));
  assert.strictEqual(m.shaders[0].kind, 'milkdrop');
  assert.strictEqual(m.shaders[0].name, 'Ohm-N-I - Blue Hour Glow');
  const two = SI.fromFile('Two shaders (profile export).json', read('Two shaders (profile export).json'));
  assert.deepStrictEqual(two.shaders.map((s) => s.name), ['Neon Grid Sunset', 'Chrome Trails']);
  assert.deepStrictEqual(two.missing.map((x) => [x.name, x.files]), [['Chrome Trails', ['vapor-grid.png']]]);
  assert.strictEqual(two.missing[0].id, two.shaders[1].id);
});

test('a Shadertoy ZIP brings its pictures, a MilkDrop ZIP its textures', async () => {
  const z = SI.fromZip('Chrome Trails.zip', await zipFiles(path.join(FIX, 'Chrome Trails.zip')));
  assert.strictEqual(z.shaders.length, 1);
  const sh = z.shaders[0];
  assert.strictEqual(sh.origin, 'shadertoy-zip');
  assert.ok(sh._media['vapor-grid.png'], 'the picture comes along');
  assert.ok(sh.passes.some((p) => p.type === 'common') && sh.passes.some((p) => p.type === 'buffer'));
  assert.deepStrictEqual(z.missing, []);
  const mz = SI.fromZip('Blue Hour Glow (milk with texture).zip', await zipFiles(path.join(FIX, 'Blue Hour Glow (milk with texture).zip')));
  assert.strictEqual(mz.shaders[0].kind, 'milkdrop');
  assert.ok(mz.shaders[0]._milk_files['glowtex.png']);
});

test('pasted code, JSON and presets; and what is turned away', () => {
  assert.strictEqual(SI.fromText('void mainImage(out vec4 c, in vec2 p) { c = vec4(1); }', 'Mine').shaders[0].name, 'Mine');
  assert.strictEqual(SI.fromText(fs.readFileSync(path.join(FIX, 'Ohm-N-I - Blue Hour Glow.milk'), 'utf8')).shaders[0].kind, 'milkdrop');
  assert.strictEqual(SI.fromText(fs.readFileSync(path.join(FIX, 'Neon Grid Sunset.json'), 'utf8'), 'Renamed').shaders[0].name, 'Renamed');
  assert.throws(() => SI.fromText('hello there'), /isn't Shadertoy code/);
  assert.throws(() => SI.fromText('{"a": 1}'), /isn't a Shadertoy shader/);
  assert.throws(() => SI.fromText('  '), /Nothing to import/);
});

test("added to Lazy Mixtape Maker's library in its own layout, once", async () => {
  const dir = tmp();
  const lib = new Library(dir);
  const list = [
    ...SI.fromZip('Chrome Trails.zip', await zipFiles(path.join(FIX, 'Chrome Trails.zip'))).shaders,
    ...SI.fromZip('Blue Hour Glow (milk with texture).zip', await zipFiles(path.join(FIX, 'Blue Hour Glow (milk with texture).zip'))).shaders,
    ...SI.fromFile('neon-grid-sunset.glsl', read('neon-grid-sunset.glsl')).shaders,
  ];
  const res = lib.addShaders(list);
  assert.deepStrictEqual(res.map((r) => r.status), ['added', 'added', 'added']);
  const sh = path.join(dir, 'shaders');
  assert.ok(fs.existsSync(path.join(sh, 'Chrome Trails', `${list[0].id}.json`)));
  assert.ok(fs.existsSync(path.join(sh, 'Chrome Trails', 'vapor-grid.png')));
  assert.ok(fs.existsSync(path.join(dir, 'media', 'vapor-grid.png')));
  assert.ok(fs.existsSync(path.join(sh, 'Ohm-N-I - Blue Hour Glow', 'glowtex.png')));
  const plain = JSON.parse(fs.readFileSync(path.join(sh, `${list[2].id}.json`), 'utf8'));
  assert.strictEqual(plain._media, undefined);
  assert.deepStrictEqual(Object.keys(plain).sort(), ['added', 'author', 'category', 'energy', 'id', 'kind', 'name', 'origin', 'passes', 'remix', 'source', 'url', 'warnings']);
  const again = new Library(dir).addShaders([list[0], { ...list[2], id: 'abcdef1234' }]);
  assert.deepStrictEqual(again.map((r) => r.status), ['there', 'same']);
  assert.strictEqual(new Library(dir).shaders.length, 3);
});

test('a session and a pack carry the phone\'s imported visuals', async () => {
  const sh = SI.fromZip('Chrome Trails.zip', await zipFiles(path.join(FIX, 'Chrome Trails.zip'))).shaders[0];
  const milk = SI.fromFile('Ohm-N-I - Blue Hour Glow.milk', read('Ohm-N-I - Blue Hour Glow.milk')).shaders[0];
  const s = Session.create('Mix', [{ source: 'device', filename: 'A - B.mp3', size: 3, artist: 'A', title: 'B' }]);
  const back = Session.parse(Session.serialize({ ...s, newShaders: [sh, milk, sh] }));
  assert.deepStrictEqual(back.newShaders.map((x) => x.id), [sh.id, milk.id]);
  assert.ok(back.newShaders[0]._media['vapor-grid.png']);
  assert.strictEqual(Session.parse(Session.serialize(s)).newShaders, undefined);

  const dir = tmp();
  const map = new Map([[Pack.key({ filename: 'A - B.mp3', size: 3 }), new Blob([new Uint8Array([1, 2, 3])])]]);
  const res = await Pack.pack({ ...s, newShaders: [sh, milk] }, map, Session);
  const file = path.join(dir, 'Mix.lmmpack');
  fs.writeFileSync(file, Buffer.from(await res.blob.arrayBuffer()));
  const got = await songPack.open(file, { dir: path.join(dir, 'out') });
  assert.deepStrictEqual(got.newShaders.map((x) => x.name), ['Chrome Trails', 'Ohm-N-I - Blue Hour Glow']);
});

test('a multi-pass paste is put together as Lazy Mixtape Maker does', () => {
  const img = 'void mainImage(out vec4 c, in vec2 p) { c = texture(iChannel0, p / iResolution.xy); }';
  const r = SI.fromPasses('Trails', 'float k() { return 1.0; }', { A: ['void mainImage(out vec4 c, in vec2 p) { c = vec4(k()); }', { 0: 'buffer:A', 1: 'texture:ab12cd34_grid.png', 3: 'webcam' }], B: ['  ', {}] },
    [img, { 0: 'buffer:A', 2: 'keyboard' }], { 'ab12cd34_grid.png': new Uint8Array([1, 2, 3]) });
  const sh = r.shaders[0];
  assert.deepStrictEqual(sh.passes.map((p) => [p.name, p.type, p.inputs]), [
    ['Common', 'common', {}], ['Buffer A', 'buffer', { 0: 'buffer:A', 1: 'texture:ab12cd34_grid.png' }], ['Image', 'image', { 0: 'buffer:A', 2: 'keyboard' }]]);
  assert.strictEqual(sh.source, `float k() { return 1.0; }\n${img}`);
  assert.strictEqual(sh._media['ab12cd34_grid.png'], 'AQID');
  assert.deepStrictEqual(r.missing, []);
  // a bare Image tab with nothing chosen is a plain shader (channel 0 hears the music)
  assert.deepStrictEqual(SI.fromPasses('', '', {}, [img, {}]).shaders[0].passes, []);
  assert.throws(() => SI.fromPasses('x', 'float a;', {}, ['  ', {}]), /Image tab is empty/);
});
