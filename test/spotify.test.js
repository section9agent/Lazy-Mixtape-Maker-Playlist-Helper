const test = require('node:test');
const assert = require('node:assert');
const Sp = require('../shared/spotify');

const ids = { a: '0U0ldCRmgCqhVvD6ksG63j', b: '4uLU6hMCjMI75M1A2tKUQC', c: '1rqqCSm0Qe4I9rUvWncaom', pl: '37i9dQZF1DXdLEN7aqioXM' };

// Shaped like Spotify's embed player page: Next.js data with the playlist and its track list.
function embedPage(tracks) {
  const data = { props: { pageProps: { state: { data: { entity: {
    type: 'playlist', name: 'Synthwave Drive', title: 'Synthwave Drive', uri: `spotify:playlist:${ids.pl}`, id: ids.pl,
    trackList: tracks,
  } } } } } };
  return `<!DOCTYPE html><html><head><script src="x.js"></script></head><body><div id="root"></div>
<script id="__NEXT_DATA__" type="application/json">${JSON.stringify(data)}</script></body></html>`;
}

test('Spotify links of every kind', () => {
  assert.deepStrictEqual(Sp.parseUrl(`https://open.spotify.com/playlist/${ids.pl}?si=abc123`), { type: 'playlist', id: ids.pl });
  assert.deepStrictEqual(Sp.parseUrl(`https://open.spotify.com/intl-de/album/${ids.a}`), { type: 'album', id: ids.a });
  assert.deepStrictEqual(Sp.parseUrl(`spotify:track:${ids.b}`), { type: 'track', id: ids.b });
  assert.strictEqual(Sp.parseUrl('https://open.spotify.com/artist/' + ids.a), null);
  assert.strictEqual(Sp.parseUrl('https://evil.example/playlist/' + ids.pl), null);
  assert.strictEqual(Sp.embedUrl({ type: 'playlist', id: ids.pl }), `https://open.spotify.com/embed/playlist/${ids.pl}`);
});

test("the player page's song list is read (new and old page layouts)", () => {
  const page = Sp.parseEmbed(embedPage([
    { uri: `spotify:track:${ids.a}`, uid: 'u1', title: 'Nightcall', subtitle: 'Kavinsky, Lovefoxxx', duration: 258000 },
    { uri: `spotify:track:${ids.b}`, uid: 'u2', title: 'Turbo Killer', subtitle: 'Carpenter Brut', duration: 210000 },
    { uri: `spotify:track:${ids.a}`, uid: 'u3', title: 'Nightcall', subtitle: 'Kavinsky', duration: 258000 },
  ]));
  assert.strictEqual(page.name, 'Synthwave Drive');
  assert.deepStrictEqual(page.tracks, [
    { spotifyId: ids.a, title: 'Nightcall', artist: 'Kavinsky, Lovefoxxx', duration: 258 },
    { spotifyId: ids.b, title: 'Turbo Killer', artist: 'Carpenter Brut', duration: 210 },
  ]);
  // the older page: base64 JSON with "name", "artists" and "duration_ms"
  const old = { name: 'Old Mix', uri: `spotify:album:${ids.c}`, tracks: { items: [
    { uri: `spotify:track:${ids.c}`, name: 'Tech Noir', artists: [{ name: 'Gunship' }], duration_ms: 304000 },
  ] } };
  const html = `<script id="resource" type="text/plain">${Buffer.from(JSON.stringify(old)).toString('base64')}</script>`;
  const p2 = Sp.parseEmbed(html);
  assert.strictEqual(p2.name, 'Old Mix');
  assert.deepStrictEqual(p2.tracks, [{ spotifyId: ids.c, title: 'Tech Noir', artist: 'Gunship', duration: 304 }]);
});

test('each Spotify song is matched to the right YouTube Music result', () => {
  const want = { title: 'Nightcall - 2010 Remaster', artist: 'Kavinsky, Lovefoxxx', duration: 258 };
  const m = Sp.pickMatch(want, [
    { title: 'Nightcall (Dustin N\'Guyen Remix)', artist: 'Kavinsky', duration: 300, kind: 'song' },
    { title: 'Nightcall', artist: 'Kavinsky', duration: 258, kind: 'song', videoId: 'good0000000' },
    { title: 'Nightcall (Official Video)', artist: 'KavinskyVEVO', duration: 270, kind: 'video' },
  ]);
  assert.strictEqual(m.track.videoId, 'good0000000');
  assert.strictEqual(Sp.pickMatch(want, [{ title: 'Something Else', artist: 'Nobody', duration: 100 }]), null);
  assert.strictEqual(Sp.query(want), 'Kavinsky Nightcall');
});

test('resolve: reads the page, searches each song, keeps the order and lists what was not found', async () => {
  const html = embedPage([
    { uri: `spotify:track:${ids.a}`, title: 'Nightcall', subtitle: 'Kavinsky', duration: 258000 },
    { uri: `spotify:track:${ids.b}`, title: 'Nowhere Song', subtitle: 'Unknown Band', duration: 200000 },
    { uri: `spotify:track:${ids.c}`, title: 'Tech Noir', subtitle: 'Gunship', duration: 304000 },
  ]);
  const asked = [];
  const progress = [];
  const res = await Sp.resolve(`https://open.spotify.com/playlist/${ids.pl}`, {
    getText: async (u) => {
      asked.push(u);
      return html;
    },
    search: async (q) => {
      if (/Kavinsky/.test(q)) return [{ source: 'youtube', videoId: 'aaaaaaaaaaa', url: 'https://music.youtube.com/watch?v=aaaaaaaaaaa', title: 'Nightcall', artist: 'Kavinsky', duration: 258 }];
      if (/Gunship/.test(q)) return [{ source: 'youtube', videoId: 'ccccccccccc', url: 'https://music.youtube.com/watch?v=ccccccccccc', title: 'Tech Noir', artist: 'GUNSHIP', duration: 305 }];
      return [];
    },
    onProgress: (d, t) => progress.push(`${d}/${t}`),
  });
  assert.deepStrictEqual(asked, [`https://open.spotify.com/embed/playlist/${ids.pl}`]);
  assert.deepStrictEqual(res.tracks.map((t) => t.videoId), ['aaaaaaaaaaa', 'ccccccccccc']);
  assert.strictEqual(res.tracks[1].spotifyId, ids.c);
  assert.deepStrictEqual(res.missing.map((t) => t.title), ['Nowhere Song']);
  assert.strictEqual(progress[progress.length - 1], '3/3');
  await assert.rejects(Sp.resolve(`https://open.spotify.com/playlist/${ids.pl}`, { getText: async () => '<html></html>', search: async () => [] }), /didn't list any songs/);
});
