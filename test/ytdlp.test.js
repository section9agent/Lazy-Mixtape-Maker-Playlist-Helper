const test = require('node:test');
const assert = require('node:assert');
const { tracksFromJson, searchUrl, isYoutubeUrl, lastError, YtDlp, kindOf } = require('../main/ytdlp');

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
    title: 'Resonance', artist: 'HOME', album: '', duration: 213, thumbnail: 'https://i.ytimg.com/a.jpg', kind: 'song',
  });
  assert.strictEqual(t[1].kind, undefined, 'not known yet: asked about at download time');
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

test('FLAC has no quality setting, and a music video comes as an MP4 video', () => {
  const y = new YtDlp({ ffmpeg: () => '/ff/ffmpeg', deno: () => null, ytdlp: () => null, env: () => ({}) });
  const f = y.downloadArgs('https://music.youtube.com/watch?v=abcdefghijk', '/tmp/w', { format: 'flac' });
  assert.strictEqual(f[f.indexOf('--audio-format') + 1], 'flac');
  assert.ok(!f.includes('--audio-quality'));
  const v = y.downloadArgs('https://music.youtube.com/watch?v=abcdefghijk', '/tmp/w', { asVideo: true });
  assert.ok(!v.includes('-x') && !v.includes('--audio-format'));
  assert.strictEqual(v[v.indexOf('--merge-output-format') + 1], 'mp4');
  assert.match(v[v.indexOf('-f') + 1], /^bv\*\[height<=1080\]\[vcodec\^=avc1\]\+ba\[ext=m4a\]/);
});

test('YouTube Music audio tracks are songs; everything else is a video', () => {
  assert.strictEqual(kindOf({ channel: 'Kavinsky - Topic', description: 'Provided to YouTube by Record Makers' }), 'song');
  assert.strictEqual(kindOf({ channel: 'Somebody', description: 'Provided to YouTube by DistroKid\n\nSong' }), 'song');
  assert.strictEqual(kindOf({ channel: 'KavinskyVEVO', description: 'Official video for Nightcall' }), 'video');
  assert.strictEqual(kindOf({ id: 'x' }), '');
});

test('download: asks what an unknown item is only when videos are kept', async () => {
  const y = new YtDlp({ ffmpeg: () => '/ff', deno: () => null, ytdlp: () => '/yt', env: () => ({}) });
  const runs = [];
  const fs = require('fs');
  const os = require('os');
  const dir = fs.mkdtempSync(require('path').join(os.tmpdir(), 'yt-'));
  y._run = async (args, o) => {
    runs.push(args);
    if (args[0] === '-J') return JSON.stringify({ channel: 'Band', description: 'Official video' });
    const out = require('path').join(dir, args.includes('--merge-output-format') ? 'x.mp4' : 'x.mp3');
    fs.writeFileSync(out, 'x');
    o.onLine('[file] ' + out);
    return '';
  };
  assert.match(await y.download('u', dir, {}), /x\.mp4$/);
  assert.strictEqual(runs.length, 2);
  assert.match(await y.download('u', dir, { kind: 'song' }), /x\.mp3$/);
  assert.match(await y.download('u', dir, { videos: 'audio' }), /x\.mp3$/);
  assert.strictEqual(runs.filter((a) => a[0] === '-J').length, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});
