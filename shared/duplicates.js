// Finds songs that are in the tracklist more than once, and says why each one looks like a copy.
// The first copy in the list is the one kept; the others are offered for removal.
//
// Strong matches (ticked for removal by default):
//   - the same file on this computer, the same file from the phone, the same YouTube video,
//     the same song twice in a Lazy Mixtape Maker mix
// Loose matches:
//   - the same artist and title once "(Official Video)", "[HD]" and the like are taken off. Ticked only when
//     the lengths agree (or one is unknown); a big length difference is shown, because it may be another
//     version (a remix, an extended or live take). "Remix", "Live", "Edit" and so on are never taken off.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HelperDuplicates = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const NOISE = /^(official( music| lyric| audio| hd)?( video| audio| visualizer)?|music video|lyric(s)?( video)?|audio( only)?|video|visuali[sz]er|hd|hq|4k|explicit|clean|remaster(ed)?( \d{4})?( version)?|\d{4} remaster(ed)?|from .+|out now|free download)$/;

  function fold(s) {
    return String(s || '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/&/g, ' and ');
  }

  function words(s) {
    return fold(s).replace(/[^a-z0-9]+/g, ' ').trim();
  }

  // "Title (Official Video) [HD] feat. X" -> "title"; "Title (Extended Mix)" keeps "extended mix".
  function cleanTitle(t) {
    let s = fold(t);
    s = s.replace(/[([{]([^)\]}]*)[)\]}]/g, (m, inner) => (NOISE.test(words(inner)) || /^(feat|ft)\b/.test(words(inner)) ? ' ' : ` ${inner} `));
    s = s.replace(/\s(feat|ft|featuring)\.?\s.*$/, ' ');
    s = s.replace(/\s[-|]\s*(official( music)? video|lyrics?( video)?|audio|hd|hq)\s*$/, ' ');
    return words(s);
  }

  function cleanArtist(a) {
    return words(String(a || '').replace(/\s+-\s+Topic$/i, '').replace(/\b(vevo|official)\b/gi, ' ').split(/\s(?:feat|ft|featuring)\.?\s|,|\s&\s|\sx\s/i)[0]);
  }

  // Artist and title as a matching key. YouTube often puts "Artist - Title" in the title with a channel as artist.
  function songKey(t) {
    let artist = String(t.artist || '');
    let title = String(t.title || '');
    const m = /^(.+?)\s+[-–—]\s+(.+)$/.exec(title);
    if (m && (!artist || t.source === 'youtube' || words(m[1]).includes(cleanArtist(artist)) || cleanArtist(artist).includes(words(m[1])))) {
      artist = m[1];
      title = m[2];
    }
    const a = cleanArtist(artist);
    const ti = cleanTitle(title);
    if (!ti) return '';
    return `${a}|${ti}`;
  }

  function fileKey(p) {
    return String(p || '').replace(/\\/g, '/').replace(/\/+/g, '/').toLowerCase();
  }

  // Ways two tracks can be the same, strongest first: [why, strong?, key].
  function keysOf(t) {
    const out = [];
    if (t.source === 'youtube') {
      const id = t.videoId || (/[?&]v=([\w-]{11})/.exec(t.url || '') || [])[1] || (/youtu\.be\/([\w-]{11})/.exec(t.url || '') || [])[1];
      if (id) out.push(['the same YouTube video', true, 'yt:' + id]);
    }
    if (t.source === 'local' && t.path) out.push(['the same file', true, 'path:' + fileKey(t.path)]);
    if (t.source === 'lmm' && t.songId) out.push(['the same song twice in the mix', true, 'lmm:' + t.songId]);
    if ((t.source === 'device' || t.source === 'local' || t.source === 'lmm') && t.filename && t.size) {
      out.push(['the same file name and size', true, 'file:' + fold(t.filename) + '|' + t.size]);
    }
    const k = songKey(t);
    if (k) out.push(['the same artist and title', false, 'song:' + k]);
    return out;
  }

  // Returns [{ keep, copies: [{ index, why, strong, lengthNote }] }] in list order. Indexes point into `tracks`.
  function find(tracks) {
    const parent = tracks.map((_, i) => i);
    const root = (i) => (parent[i] === i ? i : (parent[i] = root(parent[i])));
    const firstByKey = new Map();
    tracks.forEach((t, i) => {
      for (const [, , key] of keysOf(t)) {
        if (firstByKey.has(key)) {
          const a = root(firstByKey.get(key));
          const b = root(i);
          if (a !== b) parent[Math.max(a, b)] = Math.min(a, b);
        } else firstByKey.set(key, i);
      }
    });
    const groups = new Map();
    tracks.forEach((_, i) => {
      const r = root(i);
      if (!groups.has(r)) groups.set(r, []);
      groups.get(r).push(i);
    });
    const out = [];
    for (const members of groups.values()) {
      if (members.length < 2) continue;
      const keep = members[0];
      const keepKeys = new Map(keysOf(tracks[keep]).map(([why, strong, key]) => [key, [why, strong]]));
      const copies = members.slice(1).map((index) => {
        const t = tracks[index];
        // why it matches the kept song itself, if it does; else why it matches another copy
        let hit = keysOf(t).find(([, , key]) => keepKeys.has(key));
        if (!hit) {
          for (const j of members) {
            if (j === index) continue;
            const other = new Set(keysOf(tracks[j]).map((x) => x[2]));
            hit = keysOf(t).find(([, , key]) => other.has(key));
            if (hit) break;
          }
        }
        const [why, strongKey] = hit || ['the same song', false];
        const a = Number(tracks[keep].duration) || 0;
        const b = Number(t.duration) || 0;
        const apart = a && b ? Math.abs(a - b) : 0;
        let lengthNote = '';
        if (apart > 8) lengthNote = `lengths differ by ${fmt(apart)}, so it may be another version`;
        return { index, why, strong: strongKey || apart <= 8, lengthNote };
      });
      out.push({ keep, copies });
    }
    return out.sort((x, y) => x.keep - y.keep);
  }

  function fmt(s) {
    s = Math.round(s);
    return s >= 60 ? `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}` : `${s} s`;
  }

  return { find, songKey, cleanTitle, keysOf };
});
