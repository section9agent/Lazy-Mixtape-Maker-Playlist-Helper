// A YouTube video picked as a song's visual: the link is kept in sessions and packs, and the desktop downloads it
// into the mix's clips folder (once per video), reusing a copy that's already there.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const V = require('../shared/visuals');
const S = require('../shared/session');
const Y = require('../main/ytclips');

test('youtubeId reads the usual link shapes and refuses others', () => {
  for (const u of ['https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'https://youtu.be/dQw4w9WgXcQ?si=x', 'https://music.youtube.com/watch?v=dQw4w9WgXcQ&list=PL1',
    'https://www.youtube.com/shorts/dQw4w9WgXcQ', 'https://www.youtube.com/embed/dQw4w9WgXcQ']) assert.strictEqual(V.youtubeId(u), 'dQw4w9WgXcQ', u);
  for (const u of ['https://example.com/watch?v=dQw4w9WgXcQ', 'not a link', '']) assert.ok(!V.youtubeId(u), u);
});

test('youtubeClip names the file after the title, or says YouTube video when there is none', () => {
  const c = V.youtubeClip('https://youtu.be/dQw4w9WgXcQ', 'Neon: Rain / Loop');
  assert.deepStrictEqual(c, { filename: 'Neon Rain Loop [dQw4w9WgXcQ].mp4', size: 0, youtube: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', ytTitle: 'Neon: Rain / Loop' });
  assert.strictEqual(V.youtubeClip('https://youtu.be/dQw4w9WgXcQ').filename, 'YouTube video [dQw4w9WgXcQ].mp4');
  assert.strictEqual(V.clipYoutubeId(c), 'dQw4w9WgXcQ');
  assert.strictEqual(V.describe({ visual: '@clip', clip: c }), 'YouTube: Neon: Rain / Loop');
});

test('sessions keep the YouTube link and title on a clip', () => {
  const clip = V.youtubeClip('https://youtu.be/dQw4w9WgXcQ', 'Rain');
  const s = S.parse(S.serialize(S.create('X', [{ source: 'local', path: '/a.mp3', title: 'A', visual: '@clip', clip }])));
  assert.strictEqual(s.tracks[0].clip.youtube, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  assert.strictEqual(s.tracks[0].clip.ytTitle, 'Rain');
  assert.strictEqual(S.cleanClip({ filename: 'x.mp4', youtube: 'https://evil.example/x' }).youtube, undefined);
});

test('fetchAll downloads each video once, reuses one already there, and reports failures', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmmh-yt-'));
  fs.writeFileSync(path.join(dir, 'Old [bbbbbbbbbbb].mp4'), 'x');
  const t1 = { visual: '@clip', clip: V.youtubeClip('https://youtu.be/aaaaaaaaaaa', 'Rain') };
  const t2 = { visual: '@clip', clip: V.youtubeClip('https://youtu.be/aaaaaaaaaaa', 'Rain') };
  const t3 = { visual: '@clip', clip: V.youtubeClip('https://youtu.be/bbbbbbbbbbb', 'Old') };
  const t4 = { visual: '@clip', clip: V.youtubeClip('https://youtu.be/ccccccccccc') };
  const t5 = { visual: 'some-shader' };
  assert.strictEqual(Y.waiting([t1, t2, t3, t4, t5]).length, 4);
  const calls = [];
  const ytdlp = { async downloadClip(url, file) {
    calls.push(url);
    if (url.includes('ccccccccccc')) throw new Error('ERROR: [youtube] ccccccccccc: Video unavailable');
    fs.writeFileSync(file, 'video'); return file;
  } };
  const events = [];
  const r = await Y.fetchAll([t1, t2, t3, t4, t5], dir, { ytdlp, onEvent: (e) => events.push(e) });
  assert.deepStrictEqual(calls, ['https://www.youtube.com/watch?v=aaaaaaaaaaa', 'https://www.youtube.com/watch?v=ccccccccccc']);
  assert.strictEqual(r.failed.length, 1);
  assert.strictEqual(r.failed[0].track, t4);
  assert.match(r.failed[0].error, /^Video unavailable/);
  assert.strictEqual(t1.clip.path, path.join(dir, 'Rain [aaaaaaaaaaa].mp4'));
  assert.strictEqual(t2.clip.path, t1.clip.path);
  assert.strictEqual(t3.clip.path, path.join(dir, 'Old [bbbbbbbbbbb].mp4'));
  assert.ok(t1.clip.fromPack && t1.clip.youtube);
  assert.deepStrictEqual(Y.waiting([t1, t2, t3, t4]), [t4]);
  assert.ok(events.some((e) => /couldn't be downloaded/.test(e.text)));
});
