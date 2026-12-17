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

// ---------- playlists and albums (0.5.0) ----------

const flex = (text) => ({ musicResponsiveListItemFlexColumnRenderer: { text: { runs: [{ text }] } } });
const plRow = (id, title, artist, album, len, mvt) => ({
  musicResponsiveListItemRenderer: {
    playlistItemData: { videoId: id },
    overlay: { musicItemThumbnailOverlayRenderer: { content: { musicPlayButtonRenderer: { playNavigationEndpoint: { watchEndpoint: {
      videoId: id, watchEndpointMusicSupportedConfigs: { watchEndpointMusicConfig: { musicVideoType: mvt } },
    } } } } } },
    flexColumns: [flex(title), flex(artist), flex(album)],
    fixedColumns: [{ musicResponsiveListItemFixedColumnRenderer: { text: { runs: [{ text: len }] } } }],
  },
});

test('playlist and album links are recognised; radio mixes are refused', () => {
  assert.deepStrictEqual(Y.listFromUrl('https://music.youtube.com/playlist?list=PLabcdefghij123'), { browseId: 'VLPLabcdefghij123', playlistId: 'PLabcdefghij123' });
  assert.deepStrictEqual(Y.listFromUrl('https://www.youtube.com/watch?v=abcdefghijk&list=OLAK5uy_abcdefghijk'), { browseId: 'VLOLAK5uy_abcdefghijk', playlistId: 'OLAK5uy_abcdefghijk' });
  assert.deepStrictEqual(Y.listFromUrl('https://music.youtube.com/browse/MPREb_abc123XYZ'), { browseId: 'MPREb_abc123XYZ' });
  assert.deepStrictEqual(Y.listFromUrl('https://music.youtube.com/watch?v=abcdefghijk&list=RDAMVMabcdefghijk'), { unsupported: 'RDAMVMabcdefghijk' });
  assert.strictEqual(Y.listFromUrl('https://music.youtube.com/watch?v=abcdefghijk'), null);
  assert.strictEqual(Y.listFromUrl('https://evil.example/playlist?list=PLabcdefghij123'), null);
});

test('playlist pages: songs and music videos are told apart, all pages are followed', async () => {
  const page1 = {
    header: { musicResponsiveHeaderRenderer: { title: { runs: [{ text: 'Neon Nights' }] } } },
    contents: { musicPlaylistShelfRenderer: { contents: [
      plRow('aaaaaaaaaaa', 'Nightcall', 'Kavinsky', 'OutRun', '4:18', 'MUSIC_VIDEO_TYPE_ATV'),
      plRow('bbbbbbbbbbb', 'Turbo Killer', 'Carpenter Brut', 'Trilogy', '3:30', 'MUSIC_VIDEO_TYPE_OMV'),
      { continuationItemRenderer: { continuationEndpoint: { continuationCommand: { token: 'NEXT1' } } } },
    ] } },
  };
  const page2 = { onResponseReceivedActions: [{ appendContinuationItemsAction: { continuationItems: [
    plRow('ccccccccccc', 'Tech Noir', 'Gunship', 'Gunship', '5:04', 'MUSIC_VIDEO_TYPE_UGC'),
    plRow('aaaaaaaaaaa', 'Nightcall', 'Kavinsky', 'OutRun', '4:18', 'MUSIC_VIDEO_TYPE_ATV'),
  ] } }] };
  const sent = [];
  const res = await Y.browseAll('https://music.youtube.com/playlist?list=PLabcdefghij123', async (url, body) => {
    sent.push(body.browseId || body.continuation);
    assert.strictEqual(url, Y.BROWSE_URL);
    return body.continuation ? page2 : page1;
  });
  assert.deepStrictEqual(sent, ['VLPLabcdefghij123', 'NEXT1']);
  assert.strictEqual(res.name, 'Neon Nights');
  assert.deepStrictEqual(res.tracks.map((t) => [t.videoId, t.kind, t.artist, t.album, t.duration]), [
    ['aaaaaaaaaaa', 'song', 'Kavinsky', 'OutRun', 258],
    ['bbbbbbbbbbb', 'video', 'Carpenter Brut', 'Trilogy', 210],
    ['ccccccccccc', 'video', 'Gunship', 'Gunship', 304],
  ]);
});

test('album pages take the artist from the header', async () => {
  const albumRow = (id, title, len) => ({ musicResponsiveListItemRenderer: {
    playlistItemData: { videoId: id }, flexColumns: [flex(title), { musicResponsiveListItemFlexColumnRenderer: { text: {} } }],
    fixedColumns: [{ musicResponsiveListItemFixedColumnRenderer: { text: { runs: [{ text: len }] } } }],
  } });
  const page = {
    header: { musicResponsiveHeaderRenderer: { title: { runs: [{ text: 'Trilogy' }] }, straplineTextOne: { runs: [{ text: 'Carpenter Brut' }] } } },
    contents: { musicShelfRenderer: { contents: [albumRow('ddddddddddd', 'Le Perv', '4:01'), albumRow('eeeeeeeeeee', 'Roller Mobster', '3:45')] } },
  };
  const res = await Y.browseAll('https://music.youtube.com/browse/MPREb_abc123XYZ', async () => page);
  assert.strictEqual(res.name, 'Trilogy');
  assert.deepStrictEqual(res.tracks.map((t) => [t.title, t.artist, t.duration]), [['Le Perv', 'Carpenter Brut', 241], ['Roller Mobster', 'Carpenter Brut', 225]]);
  await assert.rejects(Y.browseAll('https://music.youtube.com/watch?v=abcdefghijk&list=RDAMVMabcdefghijk', async () => page), /radio mix/);
  await assert.rejects(Y.browseAll('https://music.youtube.com/playlist?list=PLabcdefghij123', async () => ({})), /No songs found/);
});
