// YouTube Music search for the Android app, which has no yt-dlp. It asks YouTube Music's own web API (the one
// music.youtube.com uses) and reads the song list out of the answer. Search only: nothing is downloaded on the phone.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HelperYtMusic = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const SEARCH_URL = 'https://music.youtube.com/youtubei/v1/search?prettyPrint=false';
  const SONGS_FILTER = 'EgWKAQIIAWoMEA4QChADEAQQCRAF'; // the "Songs" chip on music.youtube.com

  function searchBody(query, songsOnly = true) {
    const body = {
      context: { client: { clientName: 'WEB_REMIX', clientVersion: '1.20251201.01.00', hl: 'en', gl: 'US' } },
      query,
    };
    if (songsOnly) body.params = SONGS_FILTER;
    return body;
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

  function parseItem(r) {
    const cols = (r.flexColumns || []).map((c) => (c.musicResponsiveListItemFlexColumnRenderer || {}).text || {});
    const titleRuns = (cols[0] && cols[0].runs) || [];
    const videoId = (r.playlistItemData && r.playlistItemData.videoId) ||
      ((((titleRuns[0] || {}).navigationEndpoint || {}).watchEndpoint || {}).videoId) || '';
    if (!/^[\w-]{11}$/.test(videoId)) return null;
    // Second column: "Artist • Album • 3:45" (songs) or "Song • Artist • Album • 3:45" (mixed results).
    const parts = runsText(cols[1] && cols[1].runs).split(' • ').map((s) => s.trim()).filter(Boolean);
    if (parts[0] && /^(Song|Video)$/i.test(parts[0])) parts.shift();
    const last = parts[parts.length - 1] || '';
    const duration = toSeconds(last);
    if (duration) parts.pop();
    const thumbs = ((((r.thumbnail || {}).musicThumbnailRenderer || {}).thumbnail || {}).thumbnails) || [];
    return {
      source: 'youtube',
      url: `https://music.youtube.com/watch?v=${videoId}`,
      videoId,
      title: runsText(titleRuns),
      artist: parts[0] || '',
      album: parts.length > 1 ? parts[1] : '',
      duration,
      thumbnail: thumbs.length ? thumbs[thumbs.length - 1].url : '',
    };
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

  return { SEARCH_URL, searchBody, parseSearch, videoIdFromUrl, toSeconds };
});
