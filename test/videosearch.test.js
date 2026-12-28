// Finding a song's music video for its visual (both apps): the search words, and reading youtube.com's answer.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const Y = require('../shared/ytmusic.js');
const V = require('../shared/visuals.js');

test('the search is the artist and title, then "music video"', () => {
  assert.strictEqual(Y.musicVideoQuery({ artist: 'GLUMLOT', title: 'Everhalls (Original Soundtrack)' }), 'GLUMLOT Everhalls (Original Soundtrack) music video');
  assert.strictEqual(Y.musicVideoQuery({ title: 'Untitled jam' }), 'Untitled jam music video');
  assert.strictEqual(Y.musicVideoQuery({ filename: '03 - Song.mp3' }), '03 - Song music video');
  const body = Y.videoSearchBody('x music video');
  assert.strictEqual(body.query, 'x music video');
  assert.strictEqual(body.params, 'EgIQAQ==');
  assert.strictEqual(body.context.client.clientName, 'WEB');
});

test("youtube.com's answer gives videos with a length, once each, wherever they sit", () => {
  const json = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/yt-video-search.json'), 'utf8'));
  const got = Y.parseVideoSearch(json);
  assert.deepStrictEqual(got.map((v) => v.videoId), ['aaaaaaaaaaa', 'bbbbbbbbbbb', 'ddddddddddd']);
  assert.strictEqual(got[0].title, 'GLUMLOT - Everhalls (Official Music Video)');
  assert.strictEqual(got[0].channel, 'GLUMLOT');
  assert.strictEqual(got[0].length, '4:15');
  assert.strictEqual(got[0].duration, 255);
  assert.strictEqual(got[2].duration, 3723);
  assert.strictEqual(got[0].url, 'https://www.youtube.com/watch?v=aaaaaaaaaaa');
  assert.strictEqual(got[0].thumb, 'https://i.ytimg.com/vi/aaaaaaaaaaa/mqdefault.jpg');
  assert.deepStrictEqual(Y.parseVideoSearch({}), []);
});

test('a picked video becomes the same YouTube clip a pasted link makes', () => {
  const [v] = Y.parseVideoSearch(JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures/yt-video-search.json'), 'utf8')));
  const picked = V.youtubeClip(v.url, v.title);
  const pasted = V.youtubeClip('https://youtu.be/aaaaaaaaaaa', 'GLUMLOT - Everhalls (Official Music Video)');
  assert.deepStrictEqual(picked, pasted);
  assert.strictEqual(picked.youtube, 'https://www.youtube.com/watch?v=aaaaaaaaaaa');
});
