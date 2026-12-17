// Spotify playlists and albums, turned into YouTube songs. Spotify's music can't be downloaded, so the helper
// reads the song list from Spotify's public player page (the one sites embed, no account needed) and finds each
// song on YouTube Music. Both apps use this; each brings its own way to fetch a page and to search.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HelperSpotify = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const ID = /^[A-Za-z0-9]{22}$/;

  // { type: 'playlist' | 'album' | 'track', id } from a Spotify link or "spotify:playlist:…" uri, or null.
  function parseUrl(text) {
    const s = String(text || '').trim();
    let m = /^spotify:(playlist|album|track):([A-Za-z0-9]{22})$/.exec(s);
    if (m) return { type: m[1], id: m[2] };
    try {
      const u = new URL(s);
      if (!/^(open|play)\.spotify\.com$/.test(u.hostname)) return null;
      m = /^\/(?:intl-[a-z-]+\/|embed\/)?(playlist|album|track)\/([A-Za-z0-9]{22})/.exec(u.pathname);
      return m ? { type: m[1], id: m[2] } : null;
    } catch (e) {
      return null;
    }
  }

  function embedUrl(what) {
    return `https://open.spotify.com/embed/${what.type}/${what.id}`;
  }

  // The JSON the player page carries: Next.js's __NEXT_DATA__ (now), or the older base64 "resource" block.
  function pageJson(html) {
    const blocks = [];
    const re = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
    let m;
    while ((m = re.exec(String(html)))) {
      if (/application\/json/i.test(m[1]) || /id=["'](__NEXT_DATA__|resource|initial-state)["']/i.test(m[1])) blocks.push(m[2].trim());
    }
    const out = [];
    for (const b of blocks) {
      let text = b;
      if (!/^[{[]/.test(text)) {
        try {
          text = typeof atob === 'function' ? decodeURIComponent(escape(atob(text))) : Buffer.from(text, 'base64').toString('utf8');
        } catch (e) {
          continue;
        }
      }
      try {
        out.push(JSON.parse(text));
      } catch (e) {
        // not JSON after all
      }
    }
    return out;
  }

  function msToSec(v) {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? Math.round(n / 1000) : 0;
  }

  function artistsText(o) {
    if (typeof o.subtitle === 'string' && o.subtitle) return o.subtitle;
    const list = Array.isArray(o.artists) ? o.artists : (o.artists && Array.isArray(o.artists.items) ? o.artists.items : []);
    const namesList = list.map((a) => (a && (a.name || (a.profile && a.profile.name))) || '').filter(Boolean);
    return namesList.join(', ');
  }

  // Every song object in the page's data, in page order: anything with a "spotify:track:…" uri and a name.
  function collectTracks(node, out, seen, depth = 0) {
    if (!node || typeof node !== 'object' || depth > 60) return;
    if (Array.isArray(node)) {
      node.forEach((n) => collectTracks(n, out, seen, depth + 1));
      return;
    }
    const uri = typeof node.uri === 'string' ? node.uri : '';
    const title = typeof node.title === 'string' ? node.title : typeof node.name === 'string' ? node.name : '';
    const m = /^spotify:track:([A-Za-z0-9]{22})$/.exec(uri);
    if (m && title) {
      if (!seen.has(m[1])) {
        seen.add(m[1]);
        const d = node.duration && typeof node.duration === 'object'
          ? node.duration.totalMilliseconds : node.duration != null ? node.duration : node.duration_ms != null ? node.duration_ms : node.durationMs;
        out.push({ spotifyId: m[1], title, artist: artistsText(node), duration: msToSec(d) });
      }
      return;
    }
    for (const k of Object.keys(node)) collectTracks(node[k], out, seen, depth + 1);
  }

  // The thing the page is about (its name, and how many songs it says it has).
  function findEntity(node, depth = 0) {
    if (!node || typeof node !== 'object' || depth > 40) return null;
    if (!Array.isArray(node) && /^spotify:(playlist|album|track):/.test(node.uri || '') && (node.name || node.title)) return node;
    for (const k of Object.keys(node)) {
      const v = findEntity(node[k], depth + 1);
      if (v) return v;
    }
    return null;
  }

  function parseEmbed(html) {
    const docs = pageJson(html);
    const tracks = [];
    const seen = new Set();
    let entity = null;
    for (const d of docs) {
      collectTracks(d, tracks, seen);
      entity = entity || findEntity(d);
    }
    return { name: entity ? String(entity.name || entity.title || '') : '', tracks };
  }

  // ---------- finding each song on YouTube Music ----------

  function fold(s) {
    return String(s || '').toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
      .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
  }

  // Spotify writes "Song - 2011 Remaster" and "Song - Radio Edit"; YouTube Music usually has the same words.
  function baseTitle(t) {
    return fold(String(t || '').replace(/\s+-\s+.*$/, '').replace(/\((feat|ft|with)\.?[^)]*\)/i, ''));
  }

  function wordsOf(s) {
    return new Set(fold(s).split(' ').filter(Boolean));
  }

  // 0..1: how well a YouTube Music result fits a Spotify song.
  function score(want, cand) {
    const wt = wordsOf(baseTitle(want.title));
    const ct = wordsOf(cand.title);
    if (!wt.size || !ct.size) return 0;
    let hit = 0;
    for (const w of wt) if (ct.has(w)) hit++;
    const titleFit = hit / wt.size;
    const extra = [...ct].filter((w) => !wt.has(w) && !wordsOf(want.title).has(w));
    const wa = wordsOf(String(want.artist || '').split(',')[0]);
    const ca = wordsOf(cand.artist);
    let ah = 0;
    for (const w of wa) if (ca.has(w) || ct.has(w)) ah++;
    const artistFit = wa.size ? ah / wa.size : 0.5;
    let s = titleFit * 0.6 + artistFit * 0.4;
    // "Remix", "Live", "Cover" in the result but not in the Spotify title: probably another version.
    if (extra.some((w) => /^(remix|live|cover|karaoke|instrumental|sped|slowed|nightcore|acoustic|reverb)$/.test(w))) s *= 0.6;
    if (want.duration && cand.duration) {
      const diff = Math.abs(want.duration - cand.duration);
      if (diff <= 3) s += 0.05;
      else if (diff > 15) s *= diff > 60 ? 0.5 : 0.8;
    }
    if (cand.kind === 'song') s += 0.03;   // an audio track over a music video when they tie
    return Math.min(1, Math.round(s * 1000) / 1000);
  }

  function pickMatch(want, candidates, threshold = 0.6) {
    let best = null;
    for (const c of candidates || []) {
      const s = score(want, c);
      if (s >= threshold && (!best || s > best.score)) best = { score: s, track: c };
    }
    return best;
  }

  function query(t) {
    return `${String(t.artist || '').split(',')[0]} ${String(t.title || '').replace(/\s+-\s+.*$/, '')}`.trim();
  }

  // The whole job: read the page, then find each song. `getText(url)` fetches a page; `search(q)` searches
  // YouTube Music and returns songs. Returns { name, tracks, missing: [Spotify songs not found] }.
  async function resolve(link, { getText, search, onProgress, concurrency = 3 } = {}) {
    const what = parseUrl(link);
    if (!what) return null;
    const page = parseEmbed(await getText(embedUrl(what)));
    if (!page.tracks.length) throw new Error("Spotify's page didn't list any songs. The playlist may be private, or Spotify changed its page.");
    const found = new Array(page.tracks.length).fill(null);
    let next = 0;
    let done = 0;
    async function worker() {
      while (next < page.tracks.length) {
        const i = next++;
        const want = page.tracks[i];
        try {
          const m = pickMatch(want, await search(query(want)));
          if (m) found[i] = { ...m.track, spotifyId: want.spotifyId };
        } catch (e) {
          found[i] = null;
        }
        done++;
        if (onProgress) onProgress(done, page.tracks.length);
      }
    }
    await Promise.all(Array.from({ length: Math.max(1, concurrency) }, worker));
    return {
      name: page.name,
      tracks: found.filter(Boolean),
      missing: page.tracks.filter((_, i) => !found[i]),
    };
  }

  return { ID, parseUrl, embedUrl, parseEmbed, score, pickMatch, query, resolve };
});
