const test = require('node:test');
const assert = require('node:assert');
const N = require('../shared/names');

test('file names are safe and numbered in order', () => {
  assert.strictEqual(N.safeName('AC/DC: Back <in> Black?'), 'AC DC Back in Black');
  assert.strictEqual(N.safeName('con'), '_con');
  assert.strictEqual(N.safeName('...'), 'Untitled');
  assert.strictEqual(N.trackFileName({ artist: 'Daft Punk - Topic', title: 'Around the World' }, 0, 12, '.mp3'), '01 - Daft Punk - Around the World.mp3');
  assert.strictEqual(N.trackFileName({ artist: 'X', title: 'Y' }, 4, 150, '.flac'), '005 - X - Y.flac');
  assert.strictEqual(N.trackFileName({ artist: '', title: 'Solo' }, 0, 3, '.mp3', false), 'Solo.mp3');
});

test('Lazy Mixtape Maker formats', () => {
  for (const f of ['a.mp3', 'b.FLAC', 'c.wav', 'd.m4a', 'e.mp4']) assert.ok(N.lmmReads(f), f);
  for (const f of ['a.ogg', 'b.opus', 'c.wma', 'd.aac']) assert.ok(!N.lmmReads(f), f);
});

test('m3u8 holds plain file names in order', () => {
  const txt = N.m3u8('My Mix', [
    { artist: 'A', title: 'One', duration: 200.4, file: '01 - A - One.mp3' },
    { artist: '', title: 'Two', duration: 0, file: '02 - Two.flac' },
  ]);
  assert.strictEqual(txt, '#EXTM3U\n#PLAYLIST:My Mix\n#EXTINF:200,A - One\n01 - A - One.mp3\n#EXTINF:-1,Two\n02 - Two.flac\n');
  assert.ok(!/[\\/]/.test(txt.split('\n').filter((l) => !l.startsWith('#')).join('')));
});

test('matching phone songs to files', () => {
  const want = { artist: 'Kavinsky', title: 'Nightcall', duration: 258 };
  const files = [
    { filename: '03 - Kavinsky - Nightcall (Official Audio).mp3', title: '', artist: '', duration: 259 },
    { filename: 'Kavinsky - Odd Look.mp3', title: 'Odd Look', artist: 'Kavinsky', duration: 251 },
    { filename: 'track07.flac', title: 'Nightcall', artist: 'Lovefoxxx', duration: 120 },
  ];
  const best = N.bestMatch(want, files);
  assert.ok(best);
  assert.strictEqual(best.candidate.filename, files[0].filename);
  assert.strictEqual(N.bestMatch({ artist: 'Nobody', title: 'Missing Song' }, files), null);
});

test('time format', () => {
  assert.strictEqual(N.fmtTime(65), '1:05');
  assert.strictEqual(N.fmtTime(3725), '1:02:05');
});

test('music video files Lazy Mixtape Maker can use are accepted and marked as videos', () => {
  const N = require('../shared/names');
  for (const ext of ['.mp4', '.mkv', '.mov', '.webm', '.avi', '.m4v', '.mp3', '.flac', '.wav', '.m4a']) assert.ok(N.LOCAL_EXTS.includes(ext), ext);
  assert.strictEqual(N.isVideo('My Clip.MP4'), true);
  assert.strictEqual(N.isVideo('song.flac'), false);
});
