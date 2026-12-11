const test = require('node:test');
const assert = require('node:assert');
const { tracksFromJson, searchUrl, isYoutubeUrl, lastError, YtDlp } = require('../main/ytdlp');

test('search results from yt-dlp become songs', () => {
  const json = JSON.stringify({
    _type: 'playlist',
    entries: [
      { id: 'abcdefghijk', title: 'Resonance', channel: 'HOME - Topic', duration: 213, thumbnails: [{ url: 'https://i.ytimg.com/a.jpg' }] },
      { id: 'zzzzzzzzzzz', title: 'Turbo Killer', artists: ['Carpenter Brut'], album: 'Trilogy', duration: 210 },
      { id: 'UCxxxxxxxxxxxxxxxxxxxx', url: 'https://www.youtube.com/channel/UCxxxx', ie_key: 'YoutubeTab', title: 'A channel' },
    ],
  });
  const t = tracksFromJson(json);
  assert.strictEqual(t.length, 2);
  assert.deepStrictEqual(t[0], {
    source: 'youtube', url: 'https://music.youtube.com/watch?v=abcdefghijk', videoId: 'abcdefghijk',
    title: 'Resonance', artist: 'HOME', album: '', duration: 213, thumbnail: 'https://i.ytimg.com/a.jpg',
  });
  assert.strictEqual(t[1].artist, 'Carpenter Brut');
  assert.strictEqual(t[1].album, 'Trilogy');
});

test('a single song link gives one song', () => {
  const t = tracksFromJson(JSON.stringify({ id: 'abcdefghijk', title: 'X', track: 'Real Title', artist: 'Y', duration: 99 }));
  assert.strictEqual(t.length, 1);
  assert.strictEqual(t[0].title, 'Real Title');
});

test('links and search addresses', () => {
  assert.ok(isYoutubeUrl('https://music.youtube.com/playlist?list=PL123'));
  assert.ok(isYoutubeUrl('https://youtu.be/abcdefghijk'));
  assert.ok(!isYoutubeUrl('https://example.com/watch?v=abc'));
  assert.strictEqual(searchUrl('Daft Punk & friends'), 'https://music.youtube.com/search?q=Daft%20Punk%20%26%20friends#songs');
  assert.strictEqual(lastError('WARNING: x\nERROR: [youtube] abc: Video unavailable\n'), '[youtube] abc: Video unavailable');
});

test('download asks yt-dlp for MP3 at the chosen quality', () => {
  const y = new YtDlp({ ffmpeg: () => '/ff/ffmpeg', deno: () => null, ytdlp: () => null, env: () => ({}) });
  const a = y.downloadArgs('https://music.youtube.com/watch?v=abcdefghijk', '/tmp/w', { bitrate: 320 });
  const at = (flag) => a[a.indexOf(flag) + 1];
  assert.strictEqual(at('--audio-format'), 'mp3');
  assert.strictEqual(at('--audio-quality'), '320K');
  assert.strictEqual(at('--ffmpeg-location'), '/ff/ffmpeg');
  assert.ok(a.includes('--no-playlist') && a.includes('--embed-thumbnail') && a.includes('--no-simulate'));
  assert.strictEqual(a[a.length - 1], 'https://music.youtube.com/watch?v=abcdefghijk');
});
