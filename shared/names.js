// Names, playlists and song matching. Plain JavaScript with no dependencies, so the desktop app (Node)
// and the Android app (a web page inside Capacitor) share exactly the same rules.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HelperNames = api;
})(typeof self !== 'undefined' ? self : this, function () {
  // Formats Lazy Mixtape Maker reads as-is (lazy_mixtape_maker/audio_io.py). Anything else gets converted to MP3.
  const LMM_AUDIO_EXTS = ['.mp3', '.wav', '.flac', '.m4a'];
  const LMM_VIDEO_EXTS = ['.mp4', '.mkv', '.mov', '.webm', '.avi', '.m4v'];
  // Songs and music videos you can add from your own files. Video is kept as video: Lazy Mixtape Maker mixes its
  // sound and, in video exports, shows its picture.
  const LOCAL_EXTS = [...LMM_AUDIO_EXTS, ...LMM_VIDEO_EXTS, '.ogg', '.opus', '.aac', '.wma', '.aif', '.aiff', '.alac', '.ape', '.wv'];

  function extOf(name) {
    const m = /\.[^./\\]+$/.exec(name || '');
    return m ? m[0].toLowerCase() : '';
  }

  function lmmReads(name) {
    const e = extOf(name);
    return LMM_AUDIO_EXTS.includes(e) || LMM_VIDEO_EXTS.includes(e);
  }

  function isVideo(name) {
    return LMM_VIDEO_EXTS.includes(extOf(name));
  }

  // A file name that is safe on Windows, macOS, Linux and SD cards (FAT32/exFAT).
  function safeName(text, max = 120) {
    let s = String(text || '')
      .normalize('NFC')
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .replace(/[<>:"/\\|?*]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/[. ]+$/, '');
    if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(s)) s = '_' + s;
    if (s.length > max) s = s.slice(0, max).trim().replace(/[. ]+$/, '');
    return s || 'Untitled';
  }

  // "Some Artist - Topic" is how YouTube names its auto-made music channels.
  function cleanArtist(a) {
    return String(a || '').replace(/\s+-\s+Topic$/i, '').trim();
  }

  function displayName(track) {
    const artist = cleanArtist(track.artist);
    const title = String(track.title || '').trim() || 'Untitled';
    return artist ? `${artist} - ${title}` : title;
  }

  // "01 - Artist - Title.mp3". Width grows for 100+ songs so the names still sort in order.
  function trackFileName(track, index, total, ext, numbered = true) {
    const width = Math.max(2, String(total).length);
    const base = safeName(displayName(track));
    const num = numbered ? String(index + 1).padStart(width, '0') + ' - ' : '';
    return num + base + ext;
  }

  // Lazy Mixtape Maker reads relative entries against the playlist's own folder (playlist.py),
  // so plain file names keep the playlist portable: the folder can move or be copied to a friend.
  function m3u8(name, entries) {
    const lines = ['#EXTM3U', `#PLAYLIST:${String(name || '').replace(/[\r\n]+/g, ' ')}`];
    for (const e of entries) {
      const secs = Number.isFinite(e.duration) && e.duration > 0 ? Math.round(e.duration) : -1;
      lines.push(`#EXTINF:${secs},${displayName(e).replace(/[\r\n]+/g, ' ')}`);
      lines.push(e.file);
    }
    return lines.join('\n') + '\n';
  }

  // Loose text for matching "Artist - Title" against files and tags.
  function norm(s) {
    return String(s || '')
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/\.[a-z0-9]{2,4}$/, '')
      .replace(/\((official|lyric|audio|video|hd|hq|remaster(ed)?( \d{4})?)[^)]*\)|\[[^\]]*\]/g, ' ')
      .replace(/\bfeat\.?|\bft\.?|&/g, ' ')
      .replace(/^\d{1,3}\s*[-._)]\s*/, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }

  function words(s) {
    return new Set(norm(s).split(' ').filter(Boolean));
  }

  // 0..1: how well a candidate file (tags and/or file name) fits a wanted song.
  function matchScore(want, cand) {
    const wTitle = words(want.title);
    const wArtist = words(cleanArtist(want.artist));
    const cText = words([cand.artist, cand.title, cand.filename].filter(Boolean).join(' '));
    if (!wTitle.size) return 0;
    let t = 0;
    for (const w of wTitle) if (cText.has(w)) t++;
    let a = 0;
    for (const w of wArtist) if (cText.has(w)) a++;
    const titleFit = t / wTitle.size;
    const artistFit = wArtist.size ? a / wArtist.size : 1;
    let score = titleFit * 0.7 + artistFit * 0.3;
    if (cand.title && norm(cand.title) === norm(want.title)) score = Math.min(1, score + 0.1);
    if (want.duration && cand.duration && Math.abs(want.duration - cand.duration) > 20) score *= 0.85;
    return Math.round(score * 1000) / 1000;
  }

  function bestMatch(want, candidates, threshold = 0.75) {
    let best = null;
    for (const c of candidates) {
      const s = matchScore(want, c);
      if (s >= threshold && (!best || s > best.score)) best = { score: s, candidate: c };
    }
    return best;
  }

  function fmtTime(sec) {
    sec = Math.max(0, Math.round(Number(sec) || 0));
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
  }

  return {
    LMM_AUDIO_EXTS, LMM_VIDEO_EXTS, LOCAL_EXTS,
    extOf, lmmReads, isVideo, safeName, cleanArtist, displayName, trackFileName, m3u8, norm, matchScore, bestMatch, fmtTime,
  };
});
