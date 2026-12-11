const test = require('node:test');
const assert = require('node:assert');
const Y = require('../shared/ytmusic');

const row = (id, title, second) => ({
  musicResponsiveListItemRenderer: {
    playlistItemData: { videoId: id },
    thumbnail: { musicThumbnailRenderer: { thumbnail: { thumbnails: [{ url: 'https://lh3.example/s.jpg' }, { url: 'https://lh3.example/l.jpg' }] } } },
    flexColumns: [
      { musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text: title }] } } },
      { musicResponsiveListItemFlexColumnRenderer: { text: { runs: second.split(/( • )/).map((text) => ({ text })) } } },
    ],
  },
});

test('YouTube Music search answer becomes songs', () => {
  const answer = {
    contents: { tabbedSearchResultsRenderer: { tabs: [{ tabRenderer: { content: { sectionListRenderer: { contents: [
      { musicShelfRenderer: { contents: [
        row('abcdefghijk', 'Nightcall', 'Kavinsky • OutRun • 4:18'),
        row('bbbbbbbbbbb', 'Tech Noir', 'Song • Gunship • Gunship • 5:04'),
        row('abcdefghijk', 'Nightcall', 'Kavinsky • OutRun • 4:18'),
        { musicResponsiveListItemRenderer: { flexColumns: [] } },
      ] } },
    ] } } } }] } },
  };
  const t = Y.parseSearch(answer);
  assert.strictEqual(t.length, 2);
  assert.deepStrictEqual(t[0], {
    source: 'youtube', url: 'https://music.youtube.com/watch?v=abcdefghijk', videoId: 'abcdefghijk',
    title: 'Nightcall', artist: 'Kavinsky', album: 'OutRun', duration: 258, thumbnail: 'https://lh3.example/l.jpg',
  });
  assert.strictEqual(t[1].artist, 'Gunship');
  assert.strictEqual(t[1].duration, 304);
});

test('song ids from links', () => {
  assert.strictEqual(Y.videoIdFromUrl('https://music.youtube.com/watch?v=abcdefghijk&list=RD'), 'abcdefghijk');
  assert.strictEqual(Y.videoIdFromUrl('https://youtu.be/abcdefghijk'), 'abcdefghijk');
  assert.strictEqual(Y.videoIdFromUrl('https://www.youtube.com/shorts/abcdefghijk'), 'abcdefghijk');
  assert.strictEqual(Y.videoIdFromUrl('https://evil.example/watch?v=abcdefghijk'), '');
  assert.strictEqual(Y.searchBody('x').params, 'EgWKAQIIAWoMEA4QChADEAQQCRAF');
});
