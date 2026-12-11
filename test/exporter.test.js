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
  assert.deepStrictEqual(fs.readdirSync(path.join(res2.dir, 'removed')), ['03 - Oggy - Vorbis Song.mp3']);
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
