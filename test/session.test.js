const test = require('node:test');
const assert = require('node:assert');
const S = require('../shared/session');

test('a session survives saving and opening', () => {
  const s = S.create('Night Drive', [
    { source: 'youtube', videoId: 'dQw4w9WgXcQ', title: 'Song', artist: 'Band', duration: 212 },
    { source: 'local', path: '/music/a.flac', title: 'A' },
    { source: 'device', filename: 'B - C.mp3', size: 123, title: 'C', artist: 'B' },
  ]);
  const back = S.parse(S.serialize(s));
  assert.strictEqual(back.format, S.FORMAT);
  assert.strictEqual(back.name, 'Night Drive');
  assert.strictEqual(back.tracks.length, 3);
  assert.strictEqual(back.tracks[0].url, 'https://music.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.strictEqual(back.tracks[1].filename, 'a.flac');
  assert.strictEqual(back.tracks[2].source, 'device');
  assert.deepStrictEqual(back.settings, { audioFormat: 'mp3', bitrate: 320, numbered: true, videos: 'video' });
});

test('bad files are refused with a clear reason', () => {
  assert.throws(() => S.parse('not json'), /isn't a playlist helper session/);
  assert.throws(() => S.parse('{"format":"lazy-mixtape-maker-session"}'), /isn't a playlist helper session/);
  assert.throws(() => S.parse(JSON.stringify({ format: S.FORMAT, version: 99, tracks: [] })), /newer version/);
  assert.throws(() => S.create('x', [{ source: 'youtube', url: 'https://evil.example/x' }]), /no YouTube link/);
  assert.throws(() => S.create('x', [{ source: 'ftp' }]), /Unknown song source/);
});

// The phone writes Save progress a piece at a time: joined, the pieces are the same session as serialize gives.
test('serializePieces gives the same session as serialize, a cover or visual per piece', () => {
  const k1 = 'a'.repeat(16), k2 = 'b'.repeat(16);
  const session = {
    name: 'Big "quoted" mix 🎧', created: '2026-12-01T00:00:00.000Z',
    tracks: [
      { id: 't1', source: 'device', title: 'Neon \u2028 Harbor', artist: 'Ohm-N-I', path: 'x.mp3', cover: k1, visual: 'c0ffee00aa10' },
      { id: 't2', source: 'youtube', url: 'https://youtu.be/abcdefghijk', title: 'Gridline', cover: k2 },
    ],
    settings: {}, covers: { [k1]: 'QUJD'.repeat(5000), [k2]: 'REVG' },
    shaders: { c0ffee00aa10: { id: 'c0ffee00aa10', name: 'Rain', origin: 'user', passes: [{ name: 'Image', type: 'image', code: 'void mainImage(out vec4 f, in vec2 p){ f = vec4(1); }', inputs: {} }], _media: { 'rain.mp4': 'AAAA' } } },
    newShaders: [{ id: 'dd00dd00dd00', name: 'New one', origin: 'user', passes: [{ name: 'Image', type: 'image', code: 'void mainImage(out vec4 f, in vec2 p){ f = vec4(0); }', inputs: {} }] }],
  };
  const pieces = [...S.serializePieces(session)];
  const joined = JSON.parse(pieces.join(''));
  const whole = JSON.parse(S.serialize(session));
  delete joined.saved; delete whole.saved;
  assert.deepStrictEqual(joined, whole);
  assert.ok(pieces.length >= 8, 'covers and visuals come as pieces of their own');
  assert.ok(Math.max(...pieces.map((p) => p.length)) < 20100, 'no piece is much bigger than the biggest cover');
  // opens again as a session
  const back = S.parse(pieces.join(''));
  assert.strictEqual(back.tracks.length, 2);
  assert.strictEqual(back.covers[k1].length, 20000);
  // a session with no covers or visuals
  const plain = [...S.serializePieces({ name: 'x', tracks: [], settings: {} })].join('');
  assert.strictEqual(S.parse(plain).name, 'x');
});
