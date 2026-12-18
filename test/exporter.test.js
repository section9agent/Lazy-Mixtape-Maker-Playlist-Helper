const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const exporter = require('../main/exporter');
const S = require('../shared/session');
const ffmpeg = require('ffmpeg-static');

function tone(file, secs = 1) {
  execFileSync(ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', `sine=frequency=440:duration=${secs}`, file]);
}

// Stands in for yt-dlp: "downloads" by writing a small MP3, and counts the downloads.
function fakeYt() {
  const calls = [];
  return {
    calls,
    download: async (url, work) => {
      calls.push(url);
      fs.mkdirSync(work, { recursive: true });
      const f = path.join(work, url.slice(-11) + '.mp3');
      tone(f);
      return f;
    },
  };
}

test('builds the folder, and rebuilding after a reorder downloads nothing again', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lmmh-'));
  const src = path.join(root, 'src');
  const out = path.join(root, 'out');
  fs.mkdirSync(src);
  fs.mkdirSync(out);
  tone(path.join(src, 'Local Artist - Flac Song.flac'));
  tone(path.join(src, 'Oggy - Vorbis Song.ogg'));
  const yt = fakeYt();
  let tracks = [
    { source: 'youtube', videoId: 'aaaaaaaaaaa', title: 'First', artist: 'YT One - Topic', duration: 1 },
    { source: 'local', path: path.join(src, 'Local Artist - Flac Song.flac'), title: 'Flac Song', artist: 'Local Artist' },
    { source: 'local', path: path.join(src, 'Oggy - Vorbis Song.ogg'), title: 'Vorbis Song', artist: 'Oggy' },
    { source: 'youtube', videoId: 'bbbbbbbbbbb', title: 'Second', artist: 'YT Two', duration: 1 },
  ];
  let session = S.create('Night Drive: Vol 1', tracks);
  const res = await exporter.build({ session, parentDir: out, ytdlp: yt, ffmpeg });
  assert.deepStrictEqual(res.failed, []);
  assert.strictEqual(res.dir, path.join(out, 'Night Drive Vol 1'));
  const files = fs.readdirSync(res.dir).sort();
  assert.deepStrictEqual(files, [
    '01 - YT One - First.mp3', '02 - Local Artist - Flac Song.flac', '03 - Oggy - Vorbis Song.mp3', '04 - YT Two - Second.mp3',
    'Night Drive Vol 1.lmmhelper', 'Night Drive Vol 1.m3u8',
  ]);
  assert.strictEqual(yt.calls.length, 2);
  const m3u = fs.readFileSync(res.playlistFile, 'utf8');
  assert.match(m3u, /^#EXTM3U\n#PLAYLIST:Night Drive: Vol 1\n#EXTINF:1,YT One - First\n01 - YT One - First\.mp3\n/);

  // Swap the two YouTube songs and drop the OGG one: nothing is downloaded again, the dropped song moves aside.
  const saved = S.parse(fs.readFileSync(res.sessionFile, 'utf8'));
  assert.strictEqual(saved.tracks[0].file, '01 - YT One - First.mp3');
  session = S.create(saved.name, [saved.tracks[3], saved.tracks[1], saved.tracks[0]]);
  const res2 = await exporter.build({ session, parentDir: out, ytdlp: yt, ffmpeg });
  assert.deepStrictEqual(res2.failed, []);
  assert.strictEqual(yt.calls.length, 2, 'no new downloads');
  const files2 = fs.readdirSync(res2.dir).filter((f) => /\.(mp3|flac)$/.test(f)).sort();
  assert.deepStrictEqual(files2, ['01 - YT Two - Second.mp3', '02 - Local Artist - Flac Song.flac', '03 - YT One - First.mp3']);
  // The dropped song's original is still where it was, so its converted copy is deleted, not piled in "removed".
  assert.ok(!fs.existsSync(path.join(res2.dir, 'removed')));
  assert.ok(!fs.readdirSync(res2.dir).some((f) => /Oggy/.test(f)));
  assert.ok(!fs.existsSync(path.join(res2.dir, '.downloading')));
  fs.rmSync(root, { recursive: true, force: true });
});

test('a failed song does not stop the others', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lmmh-'));
  const yt = { download: async () => { throw new Error('Video unavailable'); } };
  const session = S.create('Mix', [
    { source: 'youtube', videoId: 'ccccccccccc', title: 'Gone' },
    { source: 'local', path: path.join(root, 'missing.mp3'), title: 'Missing' },
  ]);
  const res = await exporter.build({ session, parentDir: root, ytdlp: yt, ffmpeg });
  assert.strictEqual(res.done, 0);
  assert.deepStrictEqual(res.failed.map((f) => f.index), [0, 1]);
  assert.match(res.failed[0].error, /Video unavailable/);
  fs.rmSync(root, { recursive: true, force: true });
});

test('phone songs must be found on the computer first', async () => {
  const session = S.create('Mix', [{ source: 'device', filename: 'a.mp3', title: 'A' }]);
  await assert.rejects(exporter.build({ session, parentDir: os.tmpdir(), ytdlp: {}, ffmpeg }), /phone song/);
});

test('music videos stay videos, songs follow the format setting, and a format change downloads again', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lmmh-'));
  const out = path.join(root, 'out');
  const src = path.join(root, 'src');
  fs.mkdirSync(out);
  fs.mkdirSync(src);
  // a music video file of your own is copied as it is
  execFileSync(ffmpeg, ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc=size=160x90:rate=10:duration=1', '-f', 'lavfi', '-i', 'sine=duration=1',
    '-shortest', '-c:v', 'mpeg4', '-c:a', 'aac', path.join(src, 'Band - Clip.mp4')]);
  const calls = [];
  const yt = {
    download: async (url, work, o) => {
      calls.push({ url, format: o.format, videos: o.videos, kind: o.kind });
      fs.mkdirSync(work, { recursive: true });
      const isVid = o.videos === 'video' && (o.kind || (url.endsWith('vvvvvvvvvvv') ? 'video' : 'song')) === 'video';
      const f = path.join(work, url.slice(-11) + (isVid ? '.mp4' : o.format === 'flac' ? '.flac' : '.mp3'));
      fs.writeFileSync(f, 'media');
      return f;
    },
  };
  const tracks = [
    { source: 'youtube', videoId: 'vvvvvvvvvvv', title: 'Video', artist: 'A' },
    { source: 'youtube', videoId: 'sssssssssss', title: 'Song', artist: 'B', kind: 'song' },
    { source: 'local', path: path.join(src, 'Band - Clip.mp4'), title: 'Clip', artist: 'Band' },
  ];
  const res = await exporter.build({ session: S.create('Vids', tracks, { audioFormat: 'flac' }), parentDir: out, ytdlp: yt, ffmpeg });
  assert.deepStrictEqual(res.failed, []);
  const media = (d) => fs.readdirSync(d).filter((f) => /\.(mp3|flac|mp4)$/.test(f)).sort();
  assert.deepStrictEqual(media(res.dir), ['01 - A - Video.mp4', '02 - B - Song.flac', '03 - Band - Clip.mp4']);
  assert.match(fs.readFileSync(res.playlistFile, 'utf8'), /01 - A - Video\.mp4/);
  const saved = S.parse(fs.readFileSync(res.sessionFile, 'utf8'));
  assert.strictEqual(saved.tracks[0].kind, 'video', 'what was learned is kept');

  // Same list again with MP3 wanted: the video is kept, the FLAC song is downloaded again as MP3.
  const res2 = await exporter.build({ session: S.create('Vids', tracks, { audioFormat: 'mp3' }), parentDir: out, ytdlp: yt, ffmpeg });
  assert.deepStrictEqual(media(res2.dir), ['01 - A - Video.mp4', '02 - B - Song.mp3', '03 - Band - Clip.mp4']);
  assert.strictEqual(calls.length, 3);
  // The FLAC was replaced by the MP3 and YouTube can give it again, so it is deleted.
  assert.ok(!fs.existsSync(path.join(res2.dir, 'removed')));

  // Only the sound of videos: the video becomes an MP3 too.
  const res3 = await exporter.build({ session: S.create('Vids', tracks, { videos: 'audio' }), parentDir: out, ytdlp: yt, ffmpeg });
  assert.ok(media(res3.dir).includes('01 - A - Video.mp3'));
  fs.rmSync(root, { recursive: true, force: true });
});

test('YouTube songs downloaded for a song pack are moved into the mixtape folder instead of downloaded again', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lmmh-'));
  const out = path.join(root, 'out');
  const cache = path.join(out, 'YouTube downloads (playlist helper)');
  fs.mkdirSync(cache, { recursive: true });
  tone(path.join(cache, 'YT One - First [aaaaaaaaaaa].mp3'));
  tone(path.join(cache, 'YT Two - Second [bbbbbbbbbbb].flac'));   // FLAC, but this build wants MP3: downloaded fresh
  const yt = fakeYt();
  const session = S.create('Packed First', [
    { source: 'youtube', videoId: 'aaaaaaaaaaa', title: 'First', artist: 'YT One', duration: 1 },
    { source: 'youtube', videoId: 'bbbbbbbbbbb', title: 'Second', artist: 'YT Two', duration: 1 },
  ]);
  const res = await exporter.build({ session, parentDir: out, ytdlp: yt, ffmpeg });
  assert.strictEqual(res.done, 2);
  assert.deepStrictEqual(yt.calls, ['https://music.youtube.com/watch?v=bbbbbbbbbbb']);
  assert.ok(!fs.existsSync(path.join(cache, 'YT One - First [aaaaaaaaaaa].mp3')));
  assert.deepStrictEqual(fs.readdirSync(res.dir).filter((f) => f.endsWith('.mp3')).sort(), ['01 - YT One - First.mp3', '02 - YT Two - Second.mp3']);
});

test('a clip picked as a song\'s visual goes into the mixtape\'s clips folder and the saved session points there', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lmmh-'));
  const out = path.join(root, 'out');
  fs.mkdirSync(out);
  const clip = path.join(root, 'Rain Loop.mp4');
  fs.writeFileSync(clip, Buffer.alloc(4000, 7));
  const yt = fakeYt();
  const vis = { visual: '@clip', clip: { filename: 'Rain Loop.mp4', size: 4000, path: clip } };
  let session = S.create('Clip Mix', [
    { source: 'youtube', videoId: 'aaaaaaaaaaa', title: 'First', artist: 'One', duration: 1, ...vis },
    { source: 'youtube', videoId: 'bbbbbbbbbbb', title: 'Second', artist: 'Two', duration: 1, ...vis },
    { source: 'youtube', videoId: 'ccccccccccc', title: 'Third', artist: 'Three', duration: 1, visual: 'builtin:plasma' },
  ]);
  const res = await exporter.build({ session, parentDir: out, ytdlp: yt, ffmpeg });
  const inMix = path.join(res.dir, 'clips', 'Rain Loop.mp4');
  assert.ok(fs.existsSync(inMix), 'copied into the mixtape folder');
  assert.ok(fs.existsSync(clip), 'your clip stays where it was');
  assert.deepStrictEqual(fs.readdirSync(path.join(res.dir, 'clips')).filter((f) => !f.startsWith('.')), ['Rain Loop.mp4'], 'one copy for two songs');
  assert.deepStrictEqual(res.clipMoves.map((m) => m.clip.path), [inMix, inMix]);
  const saved = S.parse(fs.readFileSync(res.sessionFile, 'utf8'));
  assert.deepStrictEqual(saved.tracks.map((t) => t.visual), ['@clip', '@clip', 'builtin:plasma']);
  assert.strictEqual(saved.tracks[0].clip.path, inMix);
  // the clip taken off: the helper's copy goes on the next build
  session = S.create(saved.name, saved.tracks.map((t) => ({ ...t, visual: t.visual === '@clip' ? '' : t.visual, clip: undefined })));
  await exporter.build({ session, parentDir: out, ytdlp: yt, ffmpeg });
  assert.ok(!fs.existsSync(path.join(res.dir, 'clips')));
  fs.rmSync(root, { recursive: true, force: true });
});
