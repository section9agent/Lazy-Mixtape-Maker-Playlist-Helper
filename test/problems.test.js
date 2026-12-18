// Problems say which song or file it was, whether it's a local file or a YouTube link, why, and what to do.
const test = require('node:test');
const assert = require('node:assert');
const Pr = require('../shared/problems');
const Pack = require('../shared/songpack');
const S = require('../shared/session');

const phoneSong = { source: 'device', filename: 'Chrome Sunset.mp3', size: 9, title: 'Chrome Sunset', artist: 'Neon Harbor' };
const ytSong = { source: 'youtube', url: 'https://music.youtube.com/watch?v=dQw4w9WgXcQ', videoId: 'dQw4w9WgXcQ', title: 'Song', artist: 'Band' };
const notReadable = () => Object.assign(new Error('The requested file could not be read, typically due to permission problems that have occurred after a reference to a file was acquired.'), { name: 'NotReadableError' });

test('the phone error from the screenshot is named, explained and has a fix', () => {
  const line = Pr.songLine(phoneSong, 'pack', notReadable(), 'phone');
  assert.match(line, /^Couldn't pack "Neon Harbor - Chrome Sunset" \(a local file on the phone: Chrome Sunset\.mp3\): the phone won't let the app read this file any more/);
  assert.match(line, /Add the song again from the phone, or take it off the list/);
});

test('YouTube songs say they are a YouTube link, with the link', () => {
  const line = Pr.songLine(ytSong, 'download', new Error('ERROR: [youtube] dQw4w9WgXcQ: Video unavailable. This video is private'));
  assert.match(line, /"Band - Song" \(a YouTube link: https:\/\/music\.youtube\.com\/watch\?v=dQw4w9WgXcQ\): YouTube says the video isn't available/);
  assert.match(Pr.songText({ ...ytSong, spotifyId: '4uLU6hMCjMI75M1A2tKUQC' }), /a Spotify song matched to a YouTube link/);
  assert.match(Pr.songLine(ytSong, 'download', new Error("Unable to connect to proxy")), /couldn't be reached/);
});

test('local files on the computer say where they were', () => {
  const t = { source: 'local', path: '/music/a.mp3', title: 'A' };
  const line = Pr.songLine(t, 'copy', Object.assign(new Error('ENOENT: no such file'), { code: 'ENOENT' }));
  assert.match(line, /"A" \(a local file on the computer: \/music\/a\.mp3\): the file isn't there any more/);
  assert.match(line, /remove the song and add it again/);
});

test('raw errors in the log get the action; worded ones pass as they are', () => {
  assert.strictEqual(Pr.forLog(notReadable(), 'save the pack', 'phone').slice(0, 52), "Couldn't save the pack: the phone won't let the app ");
  assert.strictEqual(Pr.forLog(new Error('Add some songs first'), 'save the pack'), 'Add some songs first');
  assert.match(Pr.fileError('/x/Mix.lmmpack', 'open', notReadable(), 'phone').message, /^Couldn't open "Mix\.lmmpack" \(a file on this phone\)/);
});

test('a phone pack leaves out a file it cannot read, says which, and packs the rest', async () => {
  const good = { ...phoneSong, filename: 'good.mp3', title: 'Good', size: 5 };
  const bad = { ...phoneSong, filename: 'bad.mp3', title: 'Bad', size: 5 };
  const session = S.create('Mix', [good, bad]);
  const files = new Map([
    [Pack.key(good), new Blob(['hello'])],
    [Pack.key(bad), { lazy: true, size: 5, read: async () => { throw notReadable(); } }],
  ]);
  const checked = [];
  const res = await Pack.pack(session, files, S, null, { labelReads: true, onCheck: (d, n) => checked.push(`${d}/${n}`) });
  assert.strictEqual(res.packed, 1);
  assert.strictEqual(res.unreadable.length, 1);
  assert.strictEqual(res.unreadable[0].track.title, 'Bad');
  assert.deepStrictEqual(checked, ['0/2', '1/2', '2/2']);
  const text = new TextDecoder().decode(res.blob.lazy ? await res.blob.read(0, res.blob.size) : new Uint8Array(await res.blob.arrayBuffer()));
  assert.ok(text.includes('songs/01 - good.mp3'));
  assert.ok(!/songs\/\d+ - bad\.mp3/.test(text), 'the unreadable song is not in the pack');
  assert.ok(!session.tracks[1].packed);
});

test('a file that fails halfway through a pack names its song', async () => {
  let reads = 0;
  const flaky = { ...phoneSong, filename: 'flaky.mp3', title: 'Flaky', size: 200000 };
  const files = new Map([[Pack.key(flaky), { lazy: true, size: 200000, read: async (a, b) => { if (++reads > 2) throw notReadable(); return new Uint8Array(b - a); } }]]);
  await assert.rejects(Pack.pack(S.create('Mix', [flaky]), files, S, null, { labelReads: true }), /Couldn't read "Neon Harbor - Flaky" \(a local file on the phone: flaky\.mp3\)/);
});
