// The live preview's own code runs from start to drawing frames (with a stand-in for the graphics), so a slip like
// a missing name can't leave every preview black again, as it did in 0.7.1.
const test = require('node:test');
const assert = require('node:assert');
const SV = require('../shared/shaderview');

function fakeGl(calls) {
  let n = 1;
  const consts = {};
  return new Proxy({}, {
    get(_t, k) {
      if (typeof k !== 'string') return undefined;
      if (/^[A-Z0-9_]+$/.test(k)) return (consts[k] = consts[k] || n++);
      return (...a) => {
        calls.push(k);
        if (/^get(Shader|Program)Parameter$/.test(k)) return true;
        if (k === 'isContextLost') return false;
        if (k === 'getError') return 0;
        if (k === 'getParameter') return 'Fake GPU';
        if (k === 'getShaderInfoLog' || k === 'getProgramInfoLog') return '';
        if (k === 'readPixels') a[6].fill(200);
        return {};
      };
    },
  });
}

test('a visual loads and draws frames', () => {
  const calls = [];
  const queue = [];
  global.requestAnimationFrame = (f) => queue.push(f) && queue.length;
  global.cancelAnimationFrame = () => {};
  const canvas = { width: 320, height: 180, clientWidth: 320, clientHeight: 180, getContext: () => fakeGl(calls), addEventListener() {} };
  const view = SV.create(canvas);
  const plain = { id: 'x', name: 'Plain', kind: 'shadertoy', source: 'void mainImage(out vec4 c, in vec2 p) { c = vec4(iBeat); }', passes: [] };
  assert.strictEqual(view.load(plain, () => ''), '');
  view.start();
  for (let t = 0; t < 6; t++) {
    const f = queue.shift();
    assert.ok(f, 'the preview keeps asking for frames');
    f(100 + t * 40);
  }
  assert.ok(view.frames >= 5, `frames drawn: ${view.frames}`);
  assert.ok(calls.includes('drawArrays'));
  const d = view.diagnostics();
  assert.ok(d.lit && d.probes > 0);
  // a multi-pass visual with a buffer and a cube pass
  const multi = { id: 'y', name: 'Multi', kind: 'shadertoy', source: '', passes: [
    { name: 'Common', type: 'common', code: 'float k(){return 1.0;}', inputs: {} },
    { name: 'Buffer A', type: 'buffer', code: 'void mainImage(out vec4 c, in vec2 p) { c = vec4(k()); }', inputs: { 0: 'buffer:A' } },
    { name: 'Cube A', type: 'cubemap', code: 'void mainCubemap(out vec4 c, in vec2 f, in vec3 o, in vec3 d) { c = vec4(1); }', inputs: {} },
    { name: 'Image', type: 'image', code: 'void mainImage(out vec4 c, in vec2 p) { c = texture(iChannel0, p) + texture(iChannel1, vec3(1)); }', inputs: { 0: 'buffer:A', 1: 'cube:A' } }] };
  assert.strictEqual(view.load(multi, () => ''), '');
  view.start();
  const before = view.frames;
  for (let t = 0; t < 4; t++) queue.shift()(1000 + t * 40);
  assert.ok(view.frames > before);
});

test('the code each pass is compiled with', () => {
  const f = SV.fragment('void mainImage(out vec4 c, in vec2 p) { c = vec4(iBpm + iDropTimes[0]); } // dash \u2014 here', 'image', '', { 0: 'cube:A', 1: 'volume:B' });
  assert.match(f, /uniform float iBpm;/);
  assert.match(f, /uniform float iDropTimes\[8\];/);
  assert.match(f, /uniform samplerCube iChannel0;/);
  assert.match(f, /uniform sampler3D iChannel1;/);
  assert.match(f, /uniform sampler2D iChannel2;/);
  assert.match(f, /uniform float iFrameRate;/);
  assert.ok(!/[^\x00-\x7F]/.test(f));
  assert.match(SV.fragment('void mainCubemap(out vec4 c, in vec2 f, in vec3 o, in vec3 d) {}', 'cubemap'), /mainCubemap\(c, f/);
});

test('a small picture of a visual is drawn 4 seconds in', async () => {
  const calls = [];
  global.requestAnimationFrame = () => 1;
  global.cancelAnimationFrame = () => {};
  const canvas = { width: 0, height: 0, clientWidth: 0, clientHeight: 0, getContext: () => fakeGl(calls), addEventListener() {},
    toDataURL: (type) => `data:${type};base64,AAAA` };
  const view = SV.create(canvas);
  const sh = { id: 'x', name: 'Plain', kind: 'shadertoy', source: 'void mainImage(out vec4 c, in vec2 p) { c = vec4(1); }', passes: [] };
  assert.strictEqual(view.load(sh, () => ''), '');
  const url = await view.snapshot({ at: 4, w: 160, h: 90 });
  assert.strictEqual(url, 'data:image/jpeg;base64,AAAA');
  assert.deepStrictEqual([canvas.width, canvas.height], [160, 90]);
  assert.strictEqual(calls.filter((c) => c === 'drawArrays').length, 120);   // 4 s at 30 frames a second
});
