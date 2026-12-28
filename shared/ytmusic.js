// YouTube Music search, playlists and albums without yt-dlp (the Android app, and the desktop's Spotify matching).
// It asks YouTube Music's own web API (the one music.youtube.com uses) and reads the song list out of the answer.
// Nothing is downloaded here.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HelperYtMusic = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const SEARCH_URL = 'https://music.youtube.com/youtubei/v1/search?prettyPrint=false';
  const BROWSE_URL = 'https://music.youtube.com/youtubei/v1/browse?prettyPrint=false';
  const SONGS_FILTER = 'EgWKAQIIAWoMEA4QChADEAQQCRAF'; // the "Songs" chip on music.youtube.com
  const CONTEXT = { client: { clientName: 'WEB_REMIX', clientVersion: '1.20251201.01.00', hl: 'en', gl: 'US' } };

  function searchBody(query, songsOnly = true) {
    const body = { context: CONTEXT, query };
    if (songsOnly) body.params = SONGS_FILTER;
    return body;
  }

  // YouTube Music's own word for what a row is: an audio track (a "song"), or a music video.
  const VIDEO_TYPES = { MUSIC_VIDEO_TYPE_ATV: 'song', MUSIC_VIDEO_TYPE_OMV: 'video', MUSIC_VIDEO_TYPE_UGC: 'video',
    MUSIC_VIDEO_TYPE_OFFICIAL_SOURCE_MUSIC: 'video', MUSIC_VIDEO_TYPE_PODCAST_EPISODE: '' };

  function findKey(node, key, depth = 0) {
    if (!node || typeof node !== 'object' || depth > 40) return undefined;
    if (!Array.isArray(node) && Object.prototype.hasOwnProperty.call(node, key)) return node[key];
    for (const k of Object.keys(node)) {
      const v = findKey(node[k], key, depth + 1);
      if (v !== undefined) return v;
    }
    return undefined;
  }

  function runsText(runs) {
    return (runs || []).map((r) => r.text).join('');
  }

  function toSeconds(s) {
    if (!/^\d+(:\d{1,2}){1,2}$/.test(s || '')) return 0;
    return s.split(':').reduce((acc, p) => acc * 60 + Number(p), 0);
  }

  // Walk the whole answer and collect every song row, wherever YouTube put it this month.
  function collect(node, out) {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach((n) => collect(n, out));
      return;
    }
    if (node.musicResponsiveListItemRenderer) {
      out.push(node.musicResponsiveListItemRenderer);
      return;
    }
    for (const k of Object.keys(node)) collect(node[k], out);
  }

  function colText(c) {
    if (!c) return '';
    return c.simpleText || runsText(c.runs);
  }

  // One song row. Search rows read "Artist • Album • 3:45" (or "Song • Artist • ..." in mixed results) in the
  // second column; playlist rows have artist, album and length in their own columns; album rows have no artist
  // (it's the album's), so `fallbackArtist` fills it in.
  function parseItem(r, fallbackArtist = '') {
    const cols = (r.flexColumns || []).map((c) => (c.musicResponsiveListItemFlexColumnRenderer || {}).text || {});
    const fixed = (r.fixedColumns || []).map((c) => (c.musicResponsiveListItemFixedColumnRenderer || {}).text || {});
    const titleRuns = (cols[0] && cols[0].runs) || [];
    const watch = ((titleRuns[0] || {}).navigationEndpoint || {}).watchEndpoint ||
      findKey(r.overlay, 'watchEndpoint') || {};
    const videoId = (r.playlistItemData && r.playlistItemData.videoId) || watch.videoId || '';
    if (!/^[\w-]{11}$/.test(videoId)) return null;
    const parts = colText(cols[1]).split(' • ').map((s) => s.trim()).filter(Boolean);
    let kind = '';
    if (parts[0] && /^(Song|Video)$/i.test(parts[0])) kind = /^Song$/i.test(parts.shift()) ? 'song' : 'video';
    let duration = toSeconds(parts[parts.length - 1] || '');
    if (duration) parts.pop();
    if (!duration) duration = toSeconds(colText(fixed[0]).trim());
    let album = parts.length > 1 ? parts[1] : '';
    if (!album && cols[2]) album = toSeconds(colText(cols[2]).trim()) ? '' : colText(cols[2]).trim();
    if (!duration && cols[2]) duration = toSeconds(colText(cols[2]).trim());
    const mvt = (((watch.watchEndpointMusicSupportedConfigs || {}).watchEndpointMusicConfig || {}).musicVideoType) ||
      findKey(r, 'musicVideoType');
    if (mvt && VIDEO_TYPES[mvt] !== undefined) kind = VIDEO_TYPES[mvt];
    const thumbs = ((((r.thumbnail || {}).musicThumbnailRenderer || {}).thumbnail || {}).thumbnails) || [];
    const t = {
      source: 'youtube',
      url: `https://music.youtube.com/watch?v=${videoId}`,
      videoId,
      title: runsText(titleRuns),
      artist: parts[0] || fallbackArtist || '',
      album,
      duration,
      thumbnail: thumbs.length ? thumbs[thumbs.length - 1].url : '',
    };
    if (kind) t.kind = kind;
    return t;
  }

  function parseSearch(json) {
    const rows = [];
    collect(json, rows);
    const seen = new Set();
    const out = [];
    for (const r of rows) {
      const t = parseItem(r);
      if (t && !seen.has(t.videoId)) {
        seen.add(t.videoId);
        out.push(t);
      }
    }
    return out;
  }

  // ---------- playlists and albums ----------

  // What to ask YouTube Music for, from a pasted link: a playlist ("list=PL…", album playlists "OLAK5uy_…") or
  // an album page ("/browse/MPREb_…"). Radio mixes ("RD…") are made up on the fly and can't be listed.
  function listFromUrl(url) {
    try {
      const u = new URL(String(url).trim());
      if (!/(^|\.)youtube\.com$|^youtu\.be$/.test(u.hostname)) return null;
      const b = /^\/browse\/(MPREb_[\w-]+|VL[\w-]+)/.exec(u.pathname);
      if (b) return { browseId: b[1] };
      const list = u.searchParams.get('list');
      if (!list || !/^[\w-]{10,}$/.test(list)) return null;
      if (/^RD/.test(list) || list === 'LL' || list === 'WL' || list === 'LM') return { unsupported: list };
      return { browseId: 'VL' + list, playlistId: list };
    } catch (e) {
      return null;
    }
  }

  function browseBody(browseId) {
    return { context: CONTEXT, browseId };
  }

  function continuationBody(token) {
    return { context: CONTEXT, continuation: token };
  }

  // The "more songs" token at the end of a long playlist, wherever this month's layout keeps it.
  function findContinuation(node, depth = 0) {
    if (!node || typeof node !== 'object' || depth > 60) return '';
    if (!Array.isArray(node)) {
      const cc = node.continuationCommand || (node.continuationEndpoint || {}).continuationCommand;
      if (cc && typeof cc.token === 'string') return cc.token;
      if (node.nextContinuationData && typeof node.nextContinuationData.continuation === 'string') return node.nextContinuationData.continuation;
    }
    for (const k of Object.keys(node)) {
      const v = findContinuation(node[k], depth + 1);
      if (v) return v;
    }
    return '';
  }

  // The playlist's or album's name and its artist (album pages put the artist in the header, not the rows).
  function headerInfo(json) {
    const header = findKey(json, 'musicResponsiveHeaderRenderer') || findKey(json, 'musicDetailHeaderRenderer') ||
      findKey(json, 'musicEditablePlaylistDetailHeaderRenderer') || {};
    const title = colText(header.title);
    let artist = colText(header.straplineTextOne);
    if (!artist && header.subtitle) {
      const p = colText(header.subtitle).split(' • ').map((x) => x.trim());
      if (/^(Album|EP|Single)$/i.test(p[0] || '')) artist = p[1] || '';
    }
    return { title, artist };
  }

  function parseBrowse(json, fallbackArtist = '') {
    const head = headerInfo(json);
    const rows = [];
    collect(json, rows);
    const tracks = rows.map((r) => parseItem(r, fallbackArtist || head.artist)).filter(Boolean);
    return { title: head.title, artist: head.artist, tracks, continuation: findContinuation(json) };
  }

  // Every song of a playlist or album, following "more songs" pages. `post(url, body)` sends the request
  // (the phone and the desktop each have their own way to reach YouTube).
  async function browseAll(url, post, { maxPages = 40, onProgress } = {}) {
    const what = listFromUrl(url);
    if (!what) return null;
    if (what.unsupported) throw new Error('YouTube makes that kind of list (a radio mix, liked songs) on the fly for each person, so it can\'t be read. Use a normal playlist or album link.');
    let page = parseBrowse(await post(BROWSE_URL, browseBody(what.browseId)));
    const name = page.title;
    const artist = page.artist;
    const seen = new Set();
    const tracks = [];
    const take = (list) => {
      let n = 0;
      for (const t of list) {
        if (seen.has(t.videoId)) continue;
        seen.add(t.videoId);
        tracks.push(t);
        n++;
      }
      return n;
    };
    take(page.tracks);
    for (let i = 1; i < maxPages && page.continuation; i++) {
      if (onProgress) onProgress(tracks.length);
      page = parseBrowse(await post(BROWSE_URL, continuationBody(page.continuation)), artist);
      if (!take(page.tracks)) break;
    }
    if (!tracks.length) throw new Error('No songs found in that playlist. It may be private.');
    return { name, tracks };
  }

  // Video id from a YouTube / YouTube Music song link, or '' if it isn't one.
  function videoIdFromUrl(url) {
    try {
      const u = new URL(String(url).trim());
      if (!/(^|\.)youtube\.com$|^youtu\.be$/.test(u.hostname)) return '';
      const id = u.hostname === 'youtu.be' ? u.pathname.slice(1) : u.searchParams.get('v') || (u.pathname.match(/^\/(shorts|embed)\/([\w-]{11})/) || [])[2];
      return /^[\w-]{11}$/.test(id || '') ? id : '';
    } catch (e) {
      return '';
    }
  }

  // ---------- finding a song's music video (plain YouTube, for a song's visual) ----------
  // YouTube's own web search API (the one youtube.com uses), "Videos" only. The answer lists videoRenderer rows.
  const VIDEO_SEARCH_URL = 'https://www.youtube.com/youtubei/v1/search?prettyPrint=false';
  const VIDEOS_FILTER = 'EgIQAQ%3D%3D';   // youtube.com's "Videos" filter (sp=EgIQAQ==)
  const WEB_CONTEXT = { client: { clientName: 'WEB', clientVersion: '2.20251201.01.00', hl: 'en', gl: 'US' } };
  // What to look for: the song's artist and title, then "music video".
  function musicVideoQuery(t) {
    const artist = String((t && t.artist) || '').trim();
    const title = String((t && t.title) || '').trim() || String((t && t.filename) || '').replace(/\.[^.]+$/, '').trim();
    return [artist, title, 'music video'].filter(Boolean).join(' ');
  }
  function videoSearchBody(query) {
    return { context: WEB_CONTEXT, query, params: decodeURIComponent(VIDEOS_FILTER) };
  }
  function collectKey(node, key, out, depth = 0) {
    if (!node || typeof node !== 'object' || depth > 60) return;
    if (Array.isArray(node)) {
      node.forEach((n) => collectKey(n, key, out, depth + 1));
      return;
    }
    if (node[key]) {
      out.push(node[key]);
      return;
    }
    for (const k of Object.keys(node)) collectKey(node[k], key, out, depth + 1);
  }
  // [{ videoId, title, channel, duration (seconds), length ('4:15'), thumb, url }]
  function parseVideoSearch(json) {
    const rows = [];
    collectKey(json, 'videoRenderer', rows);
    const seen = new Set();
    const out = [];
    for (const r of rows) {
      const id = r && r.videoId;
      if (!/^[\w-]{11}$/.test(id || '') || seen.has(id)) continue;
      // live streams and upcoming premieres have no length: not much use as a song's video
      const length = (r.lengthText && (r.lengthText.simpleText || runsText(r.lengthText.runs))) || '';
      if (!length) continue;
      seen.add(id);
      const thumbs = (r.thumbnail && r.thumbnail.thumbnails) || [];
      out.push({
        videoId: id,
        title: (r.title && (r.title.simpleText || runsText(r.title.runs))) || '',
        channel: runsText((r.ownerText || r.longBylineText || r.shortBylineText || {}).runs),
        length,
        duration: toSeconds(length),
        views: (r.shortViewCountText && (r.shortViewCountText.simpleText || runsText(r.shortViewCountText.runs))) || '',
        thumb: `https://i.ytimg.com/vi/${id}/mqdefault.jpg`,
        thumbs: thumbs.map((x) => x.url).filter(Boolean),
        url: `https://www.youtube.com/watch?v=${id}`,
      });
    }
    return out;
  }
  // YouTube Music's own "Videos" section, as a second way when youtube.com's search doesn't answer.
  const MUSIC_VIDEOS_FILTER = 'EgWKAQIQAWoMEA4QChADEAQQCRAF';
  function musicVideoSearchBody(query) {
    return { context: CONTEXT, query, params: MUSIC_VIDEOS_FILTER };
  }
  function parseMusicVideoSearch(json) {
    return parseSearch(json).filter((t) => t.videoId).map((t) => ({
      videoId: t.videoId,
      title: t.title,
      channel: t.artist || '',
      length: t.duration ? `${Math.floor(t.duration / 60)}:${String(Math.round(t.duration % 60)).padStart(2, '0')}` : '',
      duration: t.duration || 0,
      views: '',
      thumb: `https://i.ytimg.com/vi/${t.videoId}/mqdefault.jpg`,
      thumbs: [],
      url: `https://www.youtube.com/watch?v=${t.videoId}`,
    }));
  }

  return { SEARCH_URL, BROWSE_URL, searchBody, parseSearch, parseItem, videoIdFromUrl, toSeconds,
    listFromUrl, browseBody, continuationBody, parseBrowse, browseAll,
    VIDEO_SEARCH_URL, musicVideoQuery, videoSearchBody, parseVideoSearch, musicVideoSearchBody, parseMusicVideoSearch };
});
