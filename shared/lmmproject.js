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
    };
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

  return { FORMAT, VERSION, parse, serialize, summarize, applySongInfo, uids, withOrder, restoreLost };
});
