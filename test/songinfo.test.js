// Finding song info online (shared/songinfo.js), tested on saved answers from the two music catalogues
// (the real services can't be reached from the test machine).
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const SI = require('../shared/songinfo');

const itunes = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'itunes-search.json'), 'utf8'));
const deezer = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', 'deezer-search.json'), 'utf8'));

test('what gets searched for: the song without YouTube clutter', () => {
  assert.deepStrictEqual(SI.query({ title: 'Chrome Sunset (Official Music Video) [HD]', artist: 'Neon Harbor - Topic' }),
    { title: 'Chrome Sunset', artist: 'Neon Harbor', text: 'Neon Harbor Chrome Sunset' });
  assert.deepStrictEqual(SI.query({ title: 'Neon Harbor - Chrome Sunset', artist: '' }).artist, 'Neon Harbor');
  assert.strictEqual(SI.query({ title: 'Neon Harbor - Chrome Sunset', artist: 'Neon Harbor' }).title, 'Chrome Sunset');
  assert.match(SI.itunesUrl('a b&c'), /^https:\/\/itunes\.apple\.com\/search\?media=music&entity=song&limit=10&term=a%20b%26c$/);
  assert.match(SI.deezerUrl('a b'), /^https:\/\/api\.deezer\.com\/search\?limit=10&q=a%20b$/);
});

test('reads both catalogues\' answers, with a 600 px cover from Apple', () => {
  const a = SI.parseItunes(itunes);
  assert.strictEqual(a.length, 2, 'the audiobook is left out');
  assert.deepStrictEqual(a[0], { from: 'Apple Music', title: 'Chrome Sunset', artist: 'Neon Harbor', album: 'Midnight Grid', year: '1986', duration: 245,
    cover: 'https://is1-ssl.mzstatic.com/image/thumb/Music/v4/aa/bb/cc/source/600x600bb.jpg',
    thumb: 'https://is1-ssl.mzstatic.com/image/thumb/Music/v4/aa/bb/cc/source/100x100bb.jpg' });
  const d = SI.parseDeezer(deezer);
  assert.strictEqual(d[0].cover, 'https://e-cdns-images.dzcdn.net/images/cover/abc/1000x1000-000000-80-0-0.jpg');
  assert.deepStrictEqual(SI.parseItunes(null), []);
  assert.deepStrictEqual(SI.parseDeezer({ error: { message: 'quota' } }), []);
});

test('the best match comes first, the same song is shown once, and pictures only come from the catalogues', async () => {
  const asked = [];
  const got = await SI.search({ title: 'Chrome Sunset (Official Video)', artist: 'Neon Harbor', duration: 246 }, async (url) => {
    asked.push(new URL(url).hostname);
    return url.includes('itunes') ? itunes : deezer;
  });
  assert.deepStrictEqual(asked.sort(), ['api.deezer.com', 'itunes.apple.com']);
  assert.strictEqual(got[0].title, 'Chrome Sunset');
  assert.strictEqual(got[0].artist, 'Neon Harbor');
  assert.strictEqual(got.filter((r) => r.title === 'Chrome Sunset' && r.album === 'Midnight Grid').length, 1, 'shown once');
  const cover = got.find((r) => r.artist === 'Cover Band');
  assert.strictEqual(cover.cover, '', 'a picture from anywhere else is dropped');
  assert.ok(got.indexOf(cover) > 0);
  assert.ok(SI.imageAllowed('https://is1-ssl.mzstatic.com/x.jpg'));
  assert.ok(SI.imageAllowed('https://e-cdns-images.dzcdn.net/x.jpg'));
  assert.ok(!SI.imageAllowed('http://is1-ssl.mzstatic.com/x.jpg'), 'https only');
  assert.ok(!SI.imageAllowed('https://mzstatic.com.evil.example/x.jpg'));
  assert.ok(!SI.imageAllowed('not a url'));
});

test('one catalogue down still gives answers; both down says so', async () => {
  const one = await SI.search({ title: 'Chrome Sunset', artist: 'Neon Harbor' }, async (url) => {
    if (url.includes('deezer')) throw new Error('offline');
    return itunes;
  });
  assert.strictEqual(one[0].from, 'Apple Music');
  await assert.rejects(SI.search({ title: 'X' }, async () => { throw new Error('offline'); }), /couldn't be reached/);
  await assert.rejects(SI.search({ title: '', artist: '' }, async () => itunes), /needs a title/);
});
