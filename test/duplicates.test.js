const test = require('node:test');
const assert = require('node:assert');
const D = require('../shared/duplicates');

const yt = (id, title, artist, duration = 200) => ({ source: 'youtube', url: `https://music.youtube.com/watch?v=${id}`, videoId: id, title, artist, duration });
const local = (path, title, artist, duration = 200, size = 1000) => ({ source: 'local', path, filename: path.split('/').pop(), title, artist, duration, size });

test('titles lose the noise but keep what makes a different version', () => {
  assert.strictEqual(D.cleanTitle('One More Time (Official Video) [HD]'), 'one more time');
  assert.strictEqual(D.cleanTitle('Strobe (Extended Mix)'), 'strobe extended mix');
  assert.strictEqual(D.cleanTitle('Get Lucky feat. Pharrell Williams'), 'get lucky');
  assert.strictEqual(D.cleanTitle('Jóga (2003 Remaster)'), 'joga');
  assert.strictEqual(D.cleanTitle('Song - Live at Wembley'), 'song live at wembley');
  assert.strictEqual(D.songKey(yt('aaaaaaaaaaa', 'Daft Punk - One More Time (Official Video)', 'Daft Punk')), 'daft punk|one more time');
  assert.strictEqual(D.songKey(yt('aaaaaaaaaaa', 'Daft Punk - One More Time', 'Some Music Channel')), 'daft punk|one more time');
  assert.strictEqual(D.songKey({ source: 'local', title: 'One More Time', artist: 'Daft Punk feat. Romanthony' }), 'daft punk|one more time');
});

test('finds copies, keeps the first and says why', () => {
  const tracks = [
    yt('dQw4w9WgXcQ', 'Never Gonna Give You Up', 'Rick Astley', 213),     // 0 keep
    local('/m/a.mp3', 'Strobe', 'deadmau5', 600),                        // 1 keep
    yt('dQw4w9WgXcQ', 'Never Gonna Give You Up (Official Video)', 'RickAstleyVEVO', 213), // 2 same video
    local('/M/a.mp3', 'Strobe', 'deadmau5', 600),                        // 3 same file (case)
    local('/m/b.mp3', 'Never Gonna Give You Up', 'Rick Astley', 214),    // 4 same artist+title, lengths agree
    local('/m/c.mp3', 'Strobe (Extended Mix)', 'deadmau5', 637),         // 5 different version: not a copy
    yt('xxxxxxxxxxx', 'deadmau5 - Strobe', 'deadmau5', 210),             // 6 same title, 6:30 shorter
    { source: 'device', filename: 'x.mp3', size: 5, title: 'Phone song' }, // 7
    { source: 'device', filename: 'x.mp3', size: 5, title: 'Phone song copy' }, // 8 same phone file
    { source: 'lmm', uid: 'u1', songId: 's1', title: 'Mix Song', artist: 'A' },  // 9
    { source: 'lmm', uid: 'u2', songId: 's1', title: 'Mix Song', artist: 'A' },  // 10 same song twice in the mix
  ];
  const g = D.find(tracks);
  assert.deepStrictEqual(g.map((x) => x.keep), [0, 1, 7, 9]);
  const byIndex = Object.fromEntries(g.flatMap((x) => x.copies.map((c) => [c.index, c])));
  assert.strictEqual(byIndex[2].why, 'the same YouTube video');
  assert.strictEqual(byIndex[2].strong, true);
  assert.strictEqual(byIndex[3].why, 'the same file');
  assert.strictEqual(byIndex[4].why, 'the same artist and title');
  assert.strictEqual(byIndex[4].strong, true);
  assert.strictEqual(byIndex[5], undefined);
  assert.strictEqual(byIndex[6].strong, false);
  assert.match(byIndex[6].lengthNote, /6:30.*another version/);
  assert.strictEqual(byIndex[8].why, 'the same file name and size');
  assert.strictEqual(byIndex[10].why, 'the same song twice in the mix');
});

test('no duplicates means an empty list', () => {
  assert.deepStrictEqual(D.find([yt('aaaaaaaaaaa', 'A', 'B'), yt('bbbbbbbbbbb', 'C', 'D')]), []);
});
