// Helper session files (.lmmhelper): the mixtape's song list, in order, with where each song comes from.
// The Android app saves these; the desktop app opens them and does the downloading and copying.
// Plain JSON so it's easy to read, share and fix by hand.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HelperSession = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const FORMAT = 'lmm-playlist-helper-session';
  const VERSION = 3;    // 2 added edits to a Lazy Mixtape Maker project (`project` and "lmm" songs);
                        // 3 added song info: your own title / artist, cover pictures and "remove vocals"
  const EXT = '.lmmhelper';

  // Where a song comes from:
  //   youtube - a YouTube / YouTube Music song; `url` is enough for the desktop app to download it
  //   local   - a file on the desktop computer; `path` points to it
  //   device  - a song on the phone. The phone's path means nothing on the PC, so either the phone sends the
  //             file itself in a song pack (`packed`, see songpack.js), or the desktop app looks for the same
  //             song (by artist, title and length) in your music folders.
  //   lmm     - a track already in the Lazy Mixtape Maker project being edited (`project`); `uid` is its track id
  const SOURCES = ['youtube', 'local', 'device', 'lmm'];

  // audioFormat: what YouTube songs are saved as (mp3 or flac); videos: 'video' keeps music videos as MP4 video,
  // 'audio' saves just their sound.
  const DEFAULT_SETTINGS = { audioFormat: 'mp3', bitrate: 320, numbered: true, videos: 'video' };
  const KINDS = ['song', 'video'];

  // Song info, the way Lazy Mixtape Maker keeps it (its songinfo.py): a track's `title` / `artist` are yours when
  // `infoEdited` is set; `cover` is "" for "no cover at all" or the key of a picture in the session's `covers`
  // (a small JPEG, base64), and no `cover` means "the cover inside the song's file". `noVocals` asks Lazy Mixtape
  // Maker to play the song without its singer (it needs the song split into stems for that).
  const COVER_KEY = /^[0-9a-f]{16}$/;
  const COVER_MAX_B64 = 2 * 1024 * 1024;

  let counter = 0;
  function newId() {
    counter = (counter + 1) % 1e6;
    return Date.now().toString(36) + '-' + counter.toString(36) + '-' + Math.random().toString(36).slice(2, 7);
  }

  function num(v) {
    const n = Number(v);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }

  function str(v) {
    return v == null ? '' : String(v);
  }

  const YT_URL = /^https:\/\/(music\.|www\.|m\.)?youtube\.com\/|^https:\/\/youtu\.be\//;

  // In a song pack (.lmmpack), where a song's file is: always a plain file in songs/.
  function cleanPacked(p) {
    p = str(p);
    return /^songs\/[^\\/\u0000-\u001f]+$/.test(p) && !/^songs\/\.\.?$/.test(p) ? p : '';
  }

  function cleanTrack(t) {
    if (!t || typeof t !== 'object') throw new Error('A song in the session is empty');
    const source = SOURCES.includes(t.source) ? t.source : null;
    if (!source) throw new Error(`Unknown song source "${t.source}"`);
    const out = {
      id: str(t.id) || newId(),
      source,
      title: str(t.title),
      artist: str(t.artist),
      album: str(t.album),
      duration: num(t.duration),
    };
    if (t.file) out.file = str(t.file);   // the song's file name in a built mixtape folder
    if (t.infoEdited) out.infoEdited = true;
    if (t.cover === '' || COVER_KEY.test(str(t.cover))) out.cover = str(t.cover);
    if (t.noVocals) out.noVocals = true;
    if (/^[0-9a-f]{12}$/.test(str(t.tagged))) out.tagged = str(t.tagged);   // the song info written into `file` (main/tagger.js)
    // A YouTube song the desktop downloaded and packed as a file: where it came from, so it keeps its picture,
    // the phone can still play it from YouTube without the file, and it stays the same song for the duplicate check.
    if (source !== 'youtube' && source !== 'lmm' && YT_URL.test(str(t.ytUrl))) {
      out.ytUrl = str(t.ytUrl);
      if (/^https:\/\//.test(str(t.thumbnail))) out.thumbnail = str(t.thumbnail);
      if (KINDS.includes(t.kind)) out.kind = t.kind;
    }
    if (source === 'youtube') {
      out.url = str(t.url);
      out.videoId = str(t.videoId);
      out.thumbnail = str(t.thumbnail);
      // 'song' (YouTube Music's audio track) or 'video' (a music video); unknown until YouTube says.
      if (KINDS.includes(t.kind)) out.kind = t.kind;
      if (/^[A-Za-z0-9]{22}$/.test(str(t.spotifyId))) out.spotifyId = str(t.spotifyId);   // matched from a Spotify playlist
      if (!YT_URL.test(out.url)) {
        if (/^[\w-]{11}$/.test(out.videoId)) out.url = `https://music.youtube.com/watch?v=${out.videoId}`;
        else throw new Error(`"${out.title || 'A song'}" has no YouTube link`);
      }
    } else if (source === 'lmm') {
      out.uid = str(t.uid);
      out.songId = str(t.songId);
      out.filename = str(t.filename);
      if (!out.uid) throw new Error(`"${out.title || 'A song'}" has no track id from the project`);
      // A pack from the desktop carries a copy of the project's file for this song, so the phone can play it.
      if (cleanPacked(t.packed)) out.packed = cleanPacked(t.packed);
    } else if (source === 'local') {
      out.path = str(t.path);
      out.filename = str(t.filename) || out.path.split(/[\\/]/).pop();
      out.size = num(t.size);
      if (t.fromPack) out.fromPack = true;   // unpacked from a phone's song pack (main/songpack.js)
    } else {
      out.filename = str(t.filename);
      out.size = num(t.size);
      // In a song pack (.lmmpack), where this song's file is.
      if (cleanPacked(t.packed)) out.packed = cleanPacked(t.packed);
      // A song the desktop packed for the phone: where it was on that computer, so opening the pack there again
      // uses the file where it is instead of a second copy.
      if (t.computerPath) out.computerPath = str(t.computerPath);
    }
    return out;
  }

  // The Lazy Mixtape Maker project a session edits: its file (a full path on the desktop, just the name on a
  // phone), its name, and the track uids it had when it was opened (to spot tracks added to it since).
  function cleanProject(p) {
    if (!p || typeof p !== 'object' || !p.file) return null;
    return {
      file: str(p.file),
      name: str(p.name),
      uids: Array.isArray(p.uids) ? p.uids.map(str) : [],
      hash: str(p.hash),
    };
  }

  function hasInfo(t) {
    return !!(t.infoEdited || t.noVocals || t.cover !== undefined);
  }

  // Only well-formed pictures that a song uses are kept.
  function cleanCovers(covers, tracks) {
    const used = new Set(tracks.map((t) => t.cover).filter(Boolean));
    const out = {};
    if (covers && typeof covers === 'object') {
      for (const k of Object.keys(covers)) {
        const v = str(covers[k]);
        if (used.has(k) && COVER_KEY.test(k) && v.length <= COVER_MAX_B64 && /^[A-Za-z0-9+/]+={0,2}$/.test(v)) out[k] = v;
      }
    }
    return out;
  }

  function create(name, tracks = [], settings = {}, app = {}, project = null, covers = null) {
    const s = {
      format: FORMAT,
      version: 1,
      name: str(name) || 'Untitled mixtape',
      created: new Date().toISOString(),
      app: { name: 'Lazy Mixtape Maker Playlist Helper', ...app },
      settings: { ...DEFAULT_SETTINGS, ...settings },
      tracks: tracks.map(cleanTrack),
    };
    const p = cleanProject(project);
    if (p) {
      // older helpers can't do project edits (version 2) or keep each song's vocals setting (version 3),
      // so they say "update the app" instead
      s.version = VERSION;
      s.project = p;
    } else if (s.tracks.some((t) => t.source === 'lmm')) {
      throw new Error('Songs from a Lazy Mixtape Maker project need the project they came from');
    }
    if (s.tracks.some(hasInfo)) {
      s.version = VERSION;   // an older helper would quietly lose the song info, so it says "update the app" instead
      s.covers = cleanCovers(covers, s.tracks);
      // a picture that didn't come along means "the file's own cover" rather than a broken link
      for (const t of s.tracks) if (t.cover && !s.covers[t.cover]) delete t.cover;
    }
    return s;
  }

  function serialize(session) {
    const s = create(session.name, session.tracks, session.settings, session.app, session.project, session.covers);
    s.created = session.created || s.created;
    s.saved = new Date().toISOString();
    return JSON.stringify(s, null, 2);
  }

  function parse(text) {
    let doc;
    try {
      doc = JSON.parse(String(text).replace(/^﻿/, ''));
    } catch (e) {
      throw new Error("This isn't a playlist helper session (it isn't readable JSON)");
    }
    if (!doc || doc.format !== FORMAT) throw new Error("This isn't a playlist helper session");
    if ((doc.version || 0) > VERSION) throw new Error('This session was saved by a newer version of the helper. Update the app to open it.');
    const s = create(doc.name, Array.isArray(doc.tracks) ? doc.tracks : [], doc.settings || {}, doc.app || {}, doc.project, doc.covers);
    s.created = doc.created || s.created;
    if (doc.saved) s.saved = doc.saved;
    // A project edit from before the vocals setting existed says nothing about vocals, so the project's own
    // setting stays. (Not saved with the session: it only matters while this one is open.)
    if (s.project && (doc.version || 0) < 3) Object.defineProperty(s, 'keepProjectVocals', { value: true });
    return s;
  }

  return { FORMAT, VERSION, EXT, SOURCES, DEFAULT_SETTINGS, COVER_KEY, newId, cleanTrack, cleanProject, hasInfo, cleanCovers, create, serialize, parse };
});
