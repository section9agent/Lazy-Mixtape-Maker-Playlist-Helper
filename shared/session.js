// Helper session files (.lmmhelper): the mixtape's song list, in order, with where each song comes from.
// The Android app saves these; the desktop app opens them and does the downloading and copying.
// Plain JSON so it's easy to read, share and fix by hand.
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HelperSession = api;
})(typeof self !== 'undefined' ? self : this, function (root) {
  const Visuals = typeof module === 'object' && module.exports ? require('./visuals') : root.HelperVisuals;
  const FORMAT = 'lmm-playlist-helper-session';
  const VERSION = 4;    // 2 added edits to a Lazy Mixtape Maker project (`project` and "lmm" songs);
                        // 3 added song info: your own title / artist, cover pictures and "remove vocals";
                        // 4 added each song's visual in the video: a shader, or a video clip of your own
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

  // A song's picture in Lazy Mixtape Maker's video (see visuals.js): no `visual` lets Lazy Mixtape Maker choose,
  // "@video" is a music video's own picture, "@clip" loops `clip` (a video file of yours), anything else is the id
  // of a visual in Lazy Mixtape Maker's library. The visuals you added yourself that songs use travel in the
  // session's `shaders`, so the other app and Lazy Mixtape Maker have their code.
  function cleanClip(c) {
    if (!c || typeof c !== 'object') return null;
    const out = { filename: str(c.filename).split(/[\\/]/).pop(), size: num(c.size) };
    if (!out.filename) return null;
    if (c.path) out.path = str(c.path);                       // where it is on this computer (or the phone's own copy)
    if (cleanPacked(c.packed, 'clips')) out.packed = cleanPacked(c.packed, 'clips');   // in a song pack: where its file is
    if (c.computerPath) out.computerPath = str(c.computerPath);      // where it was on the computer that packed it
    if (c.device) out.device = true;                          // picked on a phone
    if (c.fromPack) out.fromPack = true;                      // unpacked from a song pack by this helper (can be moved)
    // a YouTube video as the clip: the computer downloads it (as an MP4) when it makes the mix; until then only
    // the link travels (the phone and the preview play it in YouTube's own player)
    if (YT_URL.test(str(c.youtube))) {
      out.youtube = str(c.youtube).slice(0, 300);
      if (c.ytTitle) out.ytTitle = str(c.ytTitle).slice(0, 200);
    }
    return out;
  }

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

  // In a song pack (.lmmpack), where a song's file is: always a plain file in songs/ (a video clip's, in clips/).
  function cleanPacked(p, dir = 'songs') {
    p = str(p);
    const re = new RegExp(`^${dir}/[^\\\\/\\u0000-\\u001f]+$`);
    return re.test(p) && !new RegExp(`^${dir}/\\.\\.?$`).test(p) ? p : '';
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
    const visual = str(t.visual);
    if (visual === '@clip') {
      const clip = cleanClip(t.clip);
      if (clip) {
        out.visual = '@clip';
        out.clip = clip;
      }
    } else if (visual === '@video' || (visual && Visuals.validId(visual))) out.visual = visual;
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
      // Opened from a pack on the computer: where that copy is, in case the project here lacks the song.
      if (t.packRef && typeof t.packRef === 'object' && str(t.packRef.packFile) && /(^|\/)songs\/[^/]+$/.test(str(t.packRef.entry))) {
        out.packRef = { packFile: str(t.packRef.packFile), entry: str(t.packRef.entry) };
      }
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

  // Only the visuals songs use, and only ones that are whole.
  function cleanShaders(shaders, tracks) {
    const used = new Set(tracks.map((t) => t.visual).filter((v) => v && !v.startsWith('@') && !Visuals.isBuiltinId(v)));
    const out = {};
    if (shaders && typeof shaders === 'object') {
      for (const k of Object.keys(shaders)) {
        if (!used.has(k)) continue;
        const c = Visuals.cleanShader({ ...shaders[k], id: k });
        if (c) out[k] = c;
      }
    }
    return out;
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

  function create(name, tracks = [], settings = {}, app = {}, project = null, covers = null, shaders = null) {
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
      s.version = Math.max(s.version, 3);
      s.project = p;
    } else if (s.tracks.some((t) => t.source === 'lmm')) {
      throw new Error('Songs from a Lazy Mixtape Maker project need the project they came from');
    }
    if (s.tracks.some(hasInfo)) {
      s.version = Math.max(s.version, 3);   // an older helper would quietly lose the song info, so it says "update the app" instead
      s.covers = cleanCovers(covers, s.tracks);
      // a picture that didn't come along means "the file's own cover" rather than a broken link
      for (const t of s.tracks) if (t.cover && !s.covers[t.cover]) delete t.cover;
    }
    if (s.tracks.some((t) => t.visual)) {
      s.version = 4;   // an older helper would quietly lose the visuals
      s.shaders = cleanShaders(shaders, s.tracks);
    }
    return s;
  }

  // Visuals imported in the helper (on the phone) that Lazy Mixtape Maker doesn't have yet: the computer adds them
  // to its library when it opens the session or pack. Kept whole, with their pictures, as a mix embeds them.
  function cleanNewShaders(list) {
    const out = [];
    const seen = new Set();
    for (const d of Array.isArray(list) ? list : Object.values(list || {})) {
      const c = Visuals.cleanShader(d);
      if (!c || Visuals.isBuiltinId(c.id) || seen.has(c.id)) continue;
      seen.add(c.id);
      out.push(c);
      if (out.length >= 300) break;
    }
    return out;
  }

  function serialize(session) {
    const s = create(session.name, session.tracks, session.settings, session.app, session.project, session.covers, session.shaders);
    const fresh = cleanNewShaders(session.newShaders);
    if (fresh.length) s.newShaders = fresh;
    s.created = session.created || s.created;
    s.saved = new Date().toISOString();
    return JSON.stringify(s, null, 2);
  }

  // The same session as serialize, as a list of pieces of text to write one after another (without the spacing).
  // Each cover picture and each visual is a piece of its own, so a long list with every cover in it never has to be
  // one huge text: the phone writes it a piece at a time (one huge text through the phone's bridge could take the
  // app's page down). No piece is bigger than the biggest single cover or visual.
  function serializePieces(session) {
    const s = create(session.name, session.tracks, session.settings, session.app, session.project, session.covers, session.shaders);
    const fresh = cleanNewShaders(session.newShaders);
    if (fresh.length) s.newShaders = fresh;
    s.created = session.created || s.created;
    s.saved = new Date().toISOString();
    const big = Object.keys(s).filter((k) => ['covers', 'shaders', 'newShaders'].includes(k) && s[k] && typeof s[k] === 'object');
    const mark = `\u0000lmmh-${Math.random().toString(36).slice(2)}-`;
    const shell = {};
    for (const [k, v] of Object.entries(s)) shell[k] = big.includes(k) ? mark + k : v;
    const head = JSON.stringify(shell);
    // made one piece at a time as they're written (all of them at once would be the one huge text again)
    return (function* pieces() {
      let rest = head;
      for (const k of big) {
        const m = JSON.stringify(mark + k);
        const at = rest.indexOf(m);
        yield rest.slice(0, at);
        rest = rest.slice(at + m.length);
        const v = s[k];
        if (Array.isArray(v)) {
          yield '[';
          for (let i = 0; i < v.length; i++) yield (i ? ',' : '') + (JSON.stringify(v[i]) ?? 'null');
          yield ']';
        } else {
          yield '{';
          let first = true;
          for (const [kk, vv] of Object.entries(v)) {
            const j = JSON.stringify(vv);
            if (j === undefined) continue;
            yield (first ? '' : ',') + JSON.stringify(kk) + ':' + j;
            first = false;
          }
          yield '}';
        }
      }
      yield rest;
    }());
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
    const s = create(doc.name, Array.isArray(doc.tracks) ? doc.tracks : [], doc.settings || {}, doc.app || {}, doc.project, doc.covers, doc.shaders);
    s.created = doc.created || s.created;
    if (doc.saved) s.saved = doc.saved;
    const fresh = cleanNewShaders(doc.newShaders);
    if (fresh.length) s.newShaders = fresh;
    // A project edit from before the vocals setting existed says nothing about vocals, so the project's own
    // setting stays. (Not saved with the session: it only matters while this one is open.)
    if (s.project && (doc.version || 0) < 3) Object.defineProperty(s, 'keepProjectVocals', { value: true });
    if (s.project && (doc.version || 0) < 4) Object.defineProperty(s, 'keepProjectVisuals', { value: true });   // made before visuals: the project's stay
    return s;
  }

  return { FORMAT, VERSION, EXT, SOURCES, DEFAULT_SETTINGS, COVER_KEY, newId, cleanTrack, cleanProject, hasInfo, cleanCovers, cleanClip, cleanShaders, cleanNewShaders, create, serialize, serializePieces, parse };
});
