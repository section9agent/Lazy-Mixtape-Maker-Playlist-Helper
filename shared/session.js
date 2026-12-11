// Helper session files (.lmmhelper): the mixtape's song list, in order, with where each song comes from.
// The Android app saves these; the desktop app opens them and does the downloading and copying.
// Plain JSON so it's easy to read, share and fix by hand.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HelperSession = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const FORMAT = 'lmm-playlist-helper-session';
  const VERSION = 1;
  const EXT = '.lmmhelper';

  // Where a song comes from:
  //   youtube - a YouTube / YouTube Music song; `url` is enough for the desktop app to download it
  //   local   - a file on the desktop computer; `path` points to it
  //   device  - a song on the phone. The phone's path means nothing on the PC, so the desktop app looks for
  //             the same song (by artist, title and length) in your music folders.
  const SOURCES = ['youtube', 'local', 'device'];

  const DEFAULT_SETTINGS = { audioFormat: 'mp3', bitrate: 320, numbered: true };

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
    if (source === 'youtube') {
      out.url = str(t.url);
      out.videoId = str(t.videoId);
      out.thumbnail = str(t.thumbnail);
      if (!/^https:\/\/(music\.|www\.|m\.)?youtube\.com\/|^https:\/\/youtu\.be\//.test(out.url)) {
        if (/^[\w-]{11}$/.test(out.videoId)) out.url = `https://music.youtube.com/watch?v=${out.videoId}`;
        else throw new Error(`"${out.title || 'A song'}" has no YouTube link`);
      }
    } else if (source === 'local') {
      out.path = str(t.path);
      out.filename = str(t.filename) || out.path.split(/[\\/]/).pop();
      out.size = num(t.size);
    } else {
      out.filename = str(t.filename);
      out.size = num(t.size);
    }
    return out;
  }

  function create(name, tracks = [], settings = {}, app = {}) {
    return {
      format: FORMAT,
      version: VERSION,
      name: str(name) || 'Untitled mixtape',
      created: new Date().toISOString(),
      app: { name: 'Lazy Mixtape Maker Playlist Helper', ...app },
      settings: { ...DEFAULT_SETTINGS, ...settings },
      tracks: tracks.map(cleanTrack),
    };
  }

  function serialize(session) {
    const s = create(session.name, session.tracks, session.settings, session.app);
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
    const s = create(doc.name, Array.isArray(doc.tracks) ? doc.tracks : [], doc.settings || {}, doc.app || {});
    s.created = doc.created || s.created;
    if (doc.saved) s.saved = doc.saved;
    return s;
  }

  return { FORMAT, VERSION, EXT, SOURCES, DEFAULT_SETTINGS, newId, cleanTrack, create, serialize, parse };
});
