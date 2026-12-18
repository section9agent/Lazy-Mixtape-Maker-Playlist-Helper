// Reading and rewriting project files (.lmm) made by Lazy Mixtape Maker itself.
//
// A .lmm is JSON (lazy_mixtape_maker/session.py):
//   { format: "lazy-mixtape-maker-session", version: 1, app_version, saved, name,
//     songs: [ SongAnalysis + filename / relpath / size ],      every song LMM has analysed for this mix
//     plan:  { settings, master_bpm, tracks: [TrackPlan], transitions: [Transition] },   the mix itself
//     export: {...}, extra: {...} }                            export settings, video settings, covers...
// A track in the plan points at a song by its id and has its own uid; transitions, video settings and effects
// hang off those uids, so moving a track keeps everything that belongs to it.
//
// Python writes NaN / Infinity into JSON where a number isn't finite. Plain JSON.parse refuses those, so they
// are read as markers here and written back exactly as they were.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.LmmProject = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const FORMAT = 'lazy-mixtape-maker-session';
  const VERSION = 1;
  const MARK = '\u0000py:';
  const COVER_KEY = /^[0-9a-f]{16}$/;

  // Swap Python's bare NaN / Infinity / -Infinity (outside strings) for marker strings.
  function protect(text) {
    let out = '';
    let i = 0;
    const n = text.length;
    while (i < n) {
      const c = text[i];
      if (c === '"') {
        let j = i + 1;
        while (j < n && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
        out += text.slice(i, j + 1);
        i = j + 1;
      } else if (text.startsWith('NaN', i)) {
        out += JSON.stringify(MARK + 'NaN');
        i += 3;
      } else if (text.startsWith('-Infinity', i)) {
        out += JSON.stringify(MARK + '-Infinity');
        i += 9;
      } else if (text.startsWith('Infinity', i)) {
        out += JSON.stringify(MARK + 'Infinity');
        i += 8;
      } else {
        out += c;
        i++;
      }
    }
    return out;
  }

  function parse(text) {
    let doc;
    try {
      doc = JSON.parse(protect(String(text).replace(/^﻿/, '')));
    } catch (e) {
      throw new Error("This isn't a Lazy Mixtape Maker project (it isn't readable JSON)");
    }
    if (!doc || doc.format !== FORMAT) throw new Error("This isn't a Lazy Mixtape Maker project (.lmm)");
    if ((doc.version || 0) > VERSION) throw new Error('This project was saved by a newer Lazy Mixtape Maker than the helper knows. Update the helper first.');
    if (!doc.plan || !Array.isArray(doc.plan.tracks) || !Array.isArray(doc.songs)) throw new Error('This Lazy Mixtape Maker project has no mix in it');
    return doc;
  }

  // The same layout Python's json.dumps(indent=1) uses, with NaN / Infinity put back.
  function serialize(doc) {
    const esc = JSON.stringify(MARK).slice(1, -1);
    return JSON.stringify(doc, null, 1).replace(new RegExp(`"${esc.replace(/\\/g, '\\\\')}(NaN|-Infinity|Infinity)"`, 'g'), '$1');
  }

  // What the helper shows of a project: its tracks in mix order, named from LMM's own analysis.
  // Song info (LMM's "Song info" box, lazy_mixtape_maker/songinfo.py) comes along too: a changed cover sits
  // in extra.song_info[song id].cover ("" = no cover, a key = a picture kept in extra.covers, no entry = the
  // cover inside the file) and "Remove vocals" is no_vocals on the track.
  function summarize(doc) {
    const songs = new Map(doc.songs.map((s) => [s.id, s]));
    const extra = isObj(doc.extra) ? doc.extra : {};
    const info = isObj(extra.song_info) ? extra.song_info : {};
    const stored = isObj(extra.covers) ? extra.covers : {};
    const covers = {};
    const video = isObj(extra.video) ? extra.video : {};
    return {
      name: String(doc.name || ''),
      appVersion: String(doc.app_version || ''),
      covers,
      tracks: doc.plan.tracks.map((t) => {
        const s = songs.get(t.song_id) || {};
        const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
        const out = {
          source: 'lmm',
          uid: String(t.uid),
          songId: String(t.song_id),
          title: String(s.title || ''),
          artist: String(s.artist || ''),
          album: String(s.album || ''),
          filename: String(s.filename || ''),
          duration: Math.round(num(t.src_end) - num(t.src_start)) || Math.round(num(s.duration)),
        };
        if (t.no_vocals) out.noVocals = true;
        const v = visualOf(video, t.uid);
        if (v) Object.assign(out, v);
        const d = info[t.song_id];
        if (isObj(d) && typeof d.cover === 'string') {
          if (d.cover === '') out.cover = '';
          else if (COVER_KEY.test(d.cover) && typeof stored[d.cover] === 'string') {
            out.cover = d.cover;
            covers[d.cover] = stored[d.cover];
          }
        }
        return out;
      }),
      shaders: isObj(extra.shaders) ? extra.shaders : {},
    };
  }

  // The visual a song was given in LMM's Video settings (only "Per song" mode keeps one per song):
  // a shader id, or "@clip:<full path>" for a video clip of the user's own.
  function visualOf(video, uid) {
    if (!isObj(video) || video.mode !== 'per_song' || !isObj(video.assignments)) return null;
    const a = video.assignments[String(uid)];
    if (typeof a !== 'string' || !a) return null;
    if (a.startsWith('@clip:')) {
      const path = a.slice(6);
      if (!path) return null;
      return { visual: '@clip', clip: { filename: path.split(/[\\/]/).pop(), path } };
    }
    if (a.startsWith('@')) return null;
    return { visual: a };
  }

  // Put the visuals chosen in the helper into the project, the way LMM's Video settings keep them
  // (lazy_mixtape_maker/video.py VideoSettings and the GUI's per-song picker):
  //   extra.video.mode 'per_song', assignments[track uid] = shader id or "@clip:<full path>",
  //   clips[track uid] = that path, and the code of any shader of the user's own in extra.shaders.
  // entries: [{ uid, visual, clipPath? }]  visual: '' let LMM choose, '@video' the song's own video,
  //   '@clip' a clip (clipPath is where it now is), or a shader id.
  // shaders: { id: shader dict (+ _media / _milk_files) } for the user's own shaders that are used.
  // clearUnset: '' takes a song's earlier choice away (when the helper shows every song's choice, as when
  //   editing a project); otherwise '' leaves whatever the mix already had.
  // Changes `doc`; returns how many things changed.
  function applyVisuals(doc, entries, shaders = {}, { clearUnset = false } = {}) {
    if (!isObj(doc.extra)) doc.extra = {};
    const extra = doc.extra;
    const have = new Set(doc.plan.tracks.map((t) => String(t.uid)));
    const list = (entries || []).filter((e) => e && have.has(String(e.uid)));
    const wanted = list.filter((e) => e.visual && (e.visual !== '@clip' || e.clipPath));
    const video = isObj(extra.video) ? extra.video : null;
    if (!video && !wanted.length) return 0;
    const v = video || (extra.video = {});
    let n = 0;
    if (!isObj(v.assignments)) v.assignments = {};
    if (!isObj(v.clips)) v.clips = {};
    if (v.mode !== 'per_song') {
      if (!wanted.length) return 0;
      // LMM's own picker does the same when it switches to "Per song": a mix that showed one visual all the
      // way through keeps showing it on the songs nobody chose for.
      if (v.mode === 'single') {
        const one = typeof v.single_shader === 'string' && v.single_shader ? v.single_shader : 'builtin:plasma';
        for (const u of have) if (!v.assignments[u]) v.assignments[u] = one;
      }
      v.mode = 'per_song';
      n++;
    }
    for (const e of list) {
      const u = String(e.uid);
      const before = v.assignments[u];
      // LMM offers a song's last clip again in its list ("remembered"); a clip the song no longer uses is
      // forgotten too, since the helper may delete its own copy of it.
      const leavingClip = () => {
        if (typeof before === 'string' && before.startsWith('@clip:') && v.clips[u] === before.slice(6)) delete v.clips[u];
      };
      if (e.visual === '@video') {
        leavingClip();
        if (u in v.assignments) { delete v.assignments[u]; n++; }
        if (v.use_video === false) { v.use_video = true; n++; }
      } else if (e.visual === '@clip' && e.clipPath) {
        const val = '@clip:' + e.clipPath;
        if (before !== val) { v.assignments[u] = val; n++; }
        if (v.clips[u] !== e.clipPath) v.clips[u] = e.clipPath;
      } else if (e.visual && e.visual !== '@clip') {
        if (before !== e.visual) { leavingClip(); v.assignments[u] = e.visual; n++; }
      } else if (clearUnset && u in v.assignments) {
        leavingClip();
        delete v.assignments[u];
        n++;
      }
    }
    // Tracks that left the mix take their choices with them.
    for (const u of Object.keys(v.assignments)) if (!have.has(u)) delete v.assignments[u];
    for (const u of Object.keys(v.clips)) if (!have.has(u)) delete v.clips[u];
    // The code of every shader of the user's own that the mix now uses, so the mix opens with its visuals
    // on any computer (LMM's attach_to_session / import_embedded).
    const used = new Set(Object.values(v.assignments).filter((a) => typeof a === 'string' && !a.startsWith('@')));
    if (typeof v.single_shader === 'string') used.add(v.single_shader);
    const store = isObj(extra.shaders) ? extra.shaders : {};
    const next = {};
    for (const id of used) {
      if (isObj(shaders[id])) next[id] = shaders[id];
      else if (isObj(store[id])) next[id] = store[id];
    }
    if (Object.keys(next).length || isObj(extra.shaders)) {
      if (JSON.stringify(next) !== JSON.stringify(store)) n++;
      extra.shaders = next;
    }
    return n;
  }

  // Put song info chosen in the helper into the project, the way LMM's own Song info box keeps it.
  // entries: [{ songId, uid?, title?, artist?, cover?, noVocals? }]
  //   title / artist: replace the song's (an empty title is ignored, as in LMM)
  //   cover: '' no cover, a key into `covers` for a picture, null / undefined to go back to the file's own
  //   noVocals: on the track with that uid, or on every track of that song when there is no uid
  // Only entries that say what they change are applied (infoEdited for title/artist/cover, noVocals for vocals).
  // Changes `doc`; returns how many things changed.
  function applySongInfo(doc, entries, covers = {}) {
    const songs = new Map(doc.songs.map((s) => [String(s.id), s]));
    if (!isObj(doc.extra)) doc.extra = {};
    const extra = doc.extra;
    let n = 0;
    for (const e of entries || []) {
      const sid = String(e.songId || '');
      const song = songs.get(sid);
      if (!song) continue;
      if (e.infoEdited) {
        const title = String(e.title || '').trim();
        const artist = String(e.artist == null ? '' : e.artist).trim();
        if (title && title !== song.title) { song.title = title; n++; }
        if (e.artist != null && artist !== String(song.artist || '')) { song.artist = artist; n++; }
        const info = isObj(extra.song_info) ? extra.song_info : (extra.song_info = {});
        const had = isObj(info[sid]) ? info[sid].cover : undefined;
        const store0 = isObj(extra.covers) ? extra.covers : {};
        const picture = (k) => (typeof covers[k] === 'string' ? covers[k] : typeof store0[k] === 'string' ? store0[k] : null);
        let want = e.cover;
        if (typeof want === 'string' && want !== '' && !(COVER_KEY.test(want) && picture(want))) want = undefined;
        if (want === undefined || want === null) {
          if (isObj(info[sid]) && 'cover' in info[sid]) {
            delete info[sid].cover;
            if (!Object.keys(info[sid]).length) delete info[sid];
            n++;
          }
        } else if (had !== want) {
          info[sid] = { ...(isObj(info[sid]) ? info[sid] : {}), cover: want };
          n++;
        }
        if (want) {
          const store = isObj(extra.covers) ? extra.covers : (extra.covers = {});
          if (store[want] !== picture(want)) store[want] = picture(want);
        }
      }
      if (e.noVocals !== undefined) {
        const on = !!e.noVocals;
        for (const t of doc.plan.tracks) {
          if (String(t.song_id) !== sid) continue;
          if (e.uid && String(t.uid) !== String(e.uid)) continue;
          if (!!t.no_vocals !== on) { t.no_vocals = on; n++; }
        }
      }
    }
    // Drop pictures nothing uses any more (LMM's prune()).
    if (isObj(extra.covers) && isObj(extra.song_info)) {
      const used = new Set(Object.values(extra.song_info).map((v) => (isObj(v) ? v.cover : undefined)));
      for (const k of Object.keys(extra.covers)) if (!used.has(k)) delete extra.covers[k];
    }
    return n;
  }

  function uids(doc) {
    return doc.plan.tracks.map((t) => String(t.uid));
  }

  // A copy of `doc` whose plan has exactly these tracks, in this order (by uid). Transitions are left alone:
  // Lazy Mixtape Maker's re-plan keeps the ones between tracks that are still neighbours and redoes the rest.
  function withOrder(doc, order) {
    const byUid = new Map(doc.plan.tracks.map((t) => [String(t.uid), t]));
    const missing = order.filter((u) => !byUid.has(u));
    if (missing.length) throw new Error(`The project has no track ${missing[0]}`);
    if (new Set(order).size !== order.length) throw new Error('A track is in the new order twice');
    return { ...doc, plan: { ...doc.plan, tracks: order.map((u) => byUid.get(u)) } };
  }

  function isObj(v) {
    return v && typeof v === 'object' && !Array.isArray(v);
  }

  // Copy across keys that `from` has and `to` lacks. Returns how many were copied.
  function fillMissing(from, to) {
    if (!isObj(from) || !isObj(to)) return 0;
    let n = 0;
    for (const k of Object.keys(from)) {
      if (!(k in to)) {
        to[k] = from[k];
        n++;
      }
    }
    return n;
  }

  // After Lazy Mixtape Maker has rewritten the project, put back what it could have dropped:
  //  - fields it doesn't know (a project saved by a newer LMM than the one installed), wherever they were
  //  - where each song's file is (LMM writes an empty location for songs it couldn't find on this computer)
  // Only things that still exist are touched; nothing LMM changed on purpose is reverted. Changes `result`.
  function restoreLost(original, result) {
    let n = fillMissing(original, result);
    const songs = new Map((result.songs || []).map((s) => [s.id, s]));
    for (const o of original.songs || []) {
      const r = songs.get(o.id);
      if (!r) continue;
      n += fillMissing(o, r);
      if (!r.relpath && o.relpath) {
        r.relpath = o.relpath;
        r.filename = r.filename || o.filename;
        if (!r.size && o.size) r.size = o.size;
        n++;
      }
    }
    if (isObj(original.plan) && isObj(result.plan)) {
      n += fillMissing(original.plan, result.plan);
      n += fillMissing(original.plan.settings, result.plan.settings);
      const tracks = new Map((result.plan.tracks || []).map((t) => [t.uid, t]));
      for (const o of original.plan.tracks || []) {
        const r = tracks.get(o.uid);
        if (!r) continue;
        n += fillMissing(o, r);
        const fx = new Map((r.effects || []).map((e) => [e.id, e]));
        for (const oe of o.effects || []) if (fx.has(oe.id)) n += fillMissing(oe, fx.get(oe.id));
      }
      const trans = new Map((result.plan.transitions || []).map((t) => [`${t.from_uid}>${t.to_uid}`, t]));
      for (const o of original.plan.transitions || []) {
        const r = trans.get(`${o.from_uid}>${o.to_uid}`);
        if (r) n += fillMissing(o, r);
      }
    }
    return n;
  }

  return { FORMAT, VERSION, parse, serialize, summarize, applySongInfo, applyVisuals, visualOf, uids, withOrder, restoreLost };
});
