// Song info looked up online: the song's proper title, artist, album and cover picture, for the "Find online"
// button in the song info box. Two free music catalogues that need no account are asked:
//   Apple's iTunes search   https://itunes.apple.com/search?entity=song&term=...
//   Deezer's search         https://api.deezer.com/search?q=...
// The matches are ranked against the song (the same scoring the Spotify matching uses) and shown to you to
// pick from; nothing changes until you choose one and press Save.
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HelperSongInfo = api;
})(typeof self !== 'undefined' ? self : this, function (root) {
  const Sp = typeof module === 'object' && module.exports ? require('./spotify') : root.HelperSpotify;

  // Pictures may only be fetched from these catalogues' own picture servers.
  const IMAGE_HOSTS = /(^|\.)(mzstatic\.com|dzcdn\.net|ytimg\.com|ggpht\.com|googleusercontent\.com)$/i;

  function imageAllowed(url) {
    try {
      const u = new URL(url);
      return u.protocol === 'https:' && IMAGE_HOSTS.test(u.hostname);
    } catch (e) {
      return false;
    }
  }

  // What to search for: the song's own words without the YouTube clutter ("(Official Video)", "[HD]"...).
  function cleanTitle(s) {
    return String(s || '')
      .replace(/\s*[([](official|lyric|lyrics|audio|video|music video|hd|hq|4k|visuali[sz]er|explicit|clean)[^)\]]*[)\]]/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function cleanArtist(s) {
    return String(s || '').replace(/\s*-\s*Topic$/i, '').replace(/VEVO$/i, '').trim();
  }

  function query(t) {
    let title = cleanTitle(t.title);
    let artist = cleanArtist(t.artist);
    // "Artist - Title" written into the title (common for YouTube uploads and file names)
    if (!artist && / - /.test(title)) [artist, title] = title.split(/ - (.+)/);
    if (artist && title.toLowerCase().startsWith(artist.toLowerCase() + ' - ')) title = title.slice(artist.length + 3);
    return { title: title.trim(), artist: (artist || '').trim(), text: [artist, title].filter(Boolean).join(' ').trim() };
  }

  function itunesUrl(text) {
    return `https://itunes.apple.com/search?media=music&entity=song&limit=10&term=${encodeURIComponent(text)}`;
  }

  function deezerUrl(text) {
    return `https://api.deezer.com/search?limit=10&q=${encodeURIComponent(text)}`;
  }

  function str(v) {
    return v == null ? '' : String(v).trim();
  }

  function parseItunes(json) {
    const list = (json && Array.isArray(json.results)) ? json.results : [];
    return list.filter((r) => r && (r.kind === 'song' || r.wrapperType === 'track') && r.trackName).map((r) => {
      const art = str(r.artworkUrl100 || r.artworkUrl60);
      return {
        from: 'Apple Music',
        title: str(r.trackName),
        artist: str(r.artistName),
        album: str(r.collectionName),
        year: str(r.releaseDate).slice(0, 4),
        duration: Math.round((Number(r.trackTimeMillis) || 0) / 1000),
        cover: art ? art.replace(/\/\d+x\d+(bb)?(-\d+)?\.(jpg|png|webp)$/i, '/600x600bb.jpg') : '',
        thumb: art,
      };
    });
  }

  function parseDeezer(json) {
    const list = (json && Array.isArray(json.data)) ? json.data : [];
    return list.filter((r) => r && r.title).map((r) => {
      const al = r.album || {};
      return {
        from: 'Deezer',
        title: str(r.title),
        artist: str((r.artist || {}).name),
        album: str(al.title),
        year: '',
        duration: Math.round(Number(r.duration) || 0),
        cover: str(al.cover_xl || al.cover_big || al.cover_medium),
        thumb: str(al.cover_medium || al.cover_small || al.cover_big),
      };
    });
  }

  // The best matches first; the same song from both catalogues is shown once (the one with the better picture).
  function rank(t, results, max = 8) {
    const want = { title: query(t).title, artist: query(t).artist, duration: t.duration || 0 };
    const seen = new Map();
    for (const r of results) {
      if (r.cover && !imageAllowed(r.cover)) r.cover = '';
      if (r.thumb && !imageAllowed(r.thumb)) r.thumb = '';
      const score = Sp.score(want, { title: r.title, artist: r.artist, duration: r.duration });
      const k = `${r.artist}|${r.title}|${r.album}`.toLowerCase();
      const prev = seen.get(k);
      if (!prev || (!prev.cover && r.cover)) seen.set(k, { ...r, score: Math.round(score * 100) / 100 });
    }
    return [...seen.values()].sort((a, b) => b.score - a.score).slice(0, max);
  }

  // getJson(url) fetches and parses a catalogue's answer (the phone and the desktop each have their own way).
  async function search(t, getJson) {
    const q = query(t);
    if (!q.text) throw new Error('This song needs a title (or an artist) to look it up');
    const asks = [
      getJson(itunesUrl(q.text)).then(parseItunes),
      getJson(deezerUrl(q.text)).then(parseDeezer),
    ];
    const got = await Promise.allSettled(asks);
    const results = got.filter((g) => g.status === 'fulfilled').flatMap((g) => g.value);
    if (!results.length && got.every((g) => g.status === 'rejected')) {
      throw new Error("The music catalogues couldn't be reached. Check the internet connection and try again.");
    }
    return rank(t, results);
  }

  return { IMAGE_HOSTS, imageAllowed, cleanTitle, query, itunesUrl, deezerUrl, parseItunes, parseDeezer, rank, search };
});
