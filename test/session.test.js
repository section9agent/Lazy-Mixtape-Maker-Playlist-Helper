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
