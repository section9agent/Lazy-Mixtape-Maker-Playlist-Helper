// The visuals a song can have in Lazy Mixtape Maker's video, the way Lazy Mixtape Maker keeps them
// (lazy_mixtape_maker/visuals.py and video.py):
//
//   - a visual from its library, by id: "builtin:plasma" (comes with it), "milk:<name>" (a featured MilkDrop
//     preset), "vlm:<bank>-<effect>" (a Jaguar CD Virtual Light Machine effect), or a 10-letter id for a visual
//     you added to it (a Shadertoy shader, a MilkDrop preset, a remix)
//   - a video clip of your own, looped while the song plays
//   - a music video's own picture (a song that is a video file shows its own video unless you pick something else)
//
// In a .lmm project these are its video settings: extra.video.mode "per_song", extra.video.assignments
// (track uid -> visual id, or "@clip:<the clip's full path>") and extra.video.clips (track uid -> clip path). The
// code of every visual you added that the mix uses travels in extra.shaders (id -> the visual, with its pictures
// and clips as base64 in "_media" and a MilkDrop preset's pictures in "_milk_files"), so the mix brings them along.
//
// Lazy Mixtape Maker's "Back up all..." (Visuals manager) saves every visual you added in one .lmmshaders file:
//   { "lmm_shader_backup": 1, "shaders": [visual...], "media": { file name: base64 } }
// The phone reads that file (or a pack from the computer, which carries the same) to know which visuals exist.
(function (root, factory) {
  const api = factory(root);
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HelperVisuals = api;
})(typeof self !== 'undefined' ? self : this, function (root) {
  const BUILTINS = typeof module === 'object' && module.exports ? require('./lmmbuiltins') : (root.LmmBuiltinVisuals || []);

  const ID = /^(builtin:[\w-]{1,60}|milk:[\w.+-]{1,160}|vlm:\d{1,2}-\d{1,2}|[A-Za-z0-9_-]{1,40})$/;
  const KINDS = ['shadertoy', 'milkdrop', 'jaguar'];
  const ENERGY = ['calm', 'mid', 'high'];
  // a picture or clip a visual reads: usually a plain file name, but Lazy Mixtape Maker also takes a full path
  const MEDIA_NAME = /^[^\u0000-\u001f]{1,400}$/;
  const MEDIA_MAX_B64 = Math.ceil((20 << 20) / 3) * 4;   // Lazy Mixtape Maker leaves files of 20 MB or more out of a mix
  const CHANNEL = /^(noise|audio|keyboard|buffer:[ABCD]|(cube|volume):[ABCD]|volnoise:(grey|rgba)|cubetex:[^\u0000-\u001f]{0,400}|(texture|video):[^\u0000-\u001f]{1,400})$/;
  const BACKUP_EXT = '.lmmshaders';
  // the video clips Lazy Mixtape Maker takes as a song's visual (its "Choose clip" box)
  const CLIP_EXTS = ['.mp4', '.mkv', '.mov', '.webm', '.avi', '.m4v'];

  function str(v, max) {
    const s = v == null ? '' : String(v);
    return max ? s.slice(0, max) : s;
  }

  function baseName(n) {
    return str(n).split(/[\\/]/).pop();
  }

  function isObj(v) {
    return v && typeof v === 'object' && !Array.isArray(v);
  }

  function validId(id) {
    return ID.test(str(id)) && !/^(\.|-)/.test(str(id));
  }

  function isBuiltinId(id) {
    return /^(builtin|milk|vlm):/.test(str(id));
  }

  function family(sh) {
    return sh && (sh.kind === 'milkdrop' || sh.kind === 'jaguar') ? sh.kind : 'shadertoy';
  }

  function cleanFiles(m) {
    const out = {};
    if (!isObj(m)) return out;
    for (const [k, v] of Object.entries(m)) {
      const name = str(k);
      const base = baseName(name);
      const b = str(v);
      if (MEDIA_NAME.test(name) && base && base !== '.' && base !== '..' && b.length <= MEDIA_MAX_B64 && /^[A-Za-z0-9+/]*={0,2}$/.test(b)) out[name] = b;
    }
    return out;
  }

  // A visual as Lazy Mixtape Maker stores it, with anything odd taken out. null if it isn't one.
  function cleanShader(d) {
    if (!isObj(d) || !validId(d.id)) return null;
    const kind = KINDS.includes(d.kind) ? d.kind : 'shadertoy';
    const out = {
      id: str(d.id),
      name: str(d.name, 80) || 'Visual',
      source: str(d.source, 2_000_000),
      author: str(d.author, 200),
      origin: str(d.origin, 40) || 'pasted',
      url: /^https:\/\//.test(str(d.url)) ? str(d.url, 400) : '',
      energy: ENERGY.includes(d.energy) ? d.energy : 'mid',
      warnings: Array.isArray(d.warnings) ? d.warnings.map((w) => str(w, 400)).slice(0, 10) : [],
      added: str(d.added, 40),
      passes: [],
      remix: isObj(d.remix) ? d.remix : {},
      kind,
      category: str(d.category, 80),
    };
    if (Array.isArray(d.passes)) {
      for (const p of d.passes.slice(0, 8)) {
        if (!isObj(p)) continue;
        const inputs = {};
        if (isObj(p.inputs)) for (const [c, k] of Object.entries(p.inputs)) if (/^[0-3]$/.test(c) && CHANNEL.test(str(k))) inputs[c] = str(k);
        const type = ['common', 'buffer', 'image', 'cubemap', 'volume'].includes(p.type) ? p.type : 'image';
        const pass = { name: str(p.name, 40) || 'Image', type, code: str(p.code, 2_000_000), inputs };
        // how each channel is read (filter, wrap, flipped), as Shadertoy set it
        if (isObj(p.samplers)) {
          const sm = {};
          for (const [c, v] of Object.entries(p.samplers)) {
            if (!/^[0-3]$/.test(c) || !isObj(v)) continue;
            sm[c] = { filter: str(v.filter, 20), wrap: str(v.wrap, 20), vflip: v.vflip !== false };
          }
          if (Object.keys(sm).length) pass.samplers = sm;
        }
        out.passes.push(pass);
      }
    }
    const media = cleanFiles(d._media);
    if (Object.keys(media).length) out._media = media;
    const milk = cleanFiles(d._milk_files);
    if (Object.keys(milk).length) out._milk_files = milk;
    if (kind === 'shadertoy' && !out.source.includes('mainImage') && !out.passes.some((p) => p.code.includes('mainImage'))) return null;
    return out;
  }

  // The pictures and clips a Shadertoy visual reads: [{ pass, channel, type: 'texture'|'video', name }]
  function mediaInputs(sh) {
    const out = [];
    for (const p of (sh && sh.passes) || []) {
      for (const [ch, k] of Object.entries(p.inputs || {})) {
        const m = /^(texture|video):(.+)$/.exec(k);
        if (m) out.push({ pass: p.name, channel: ch, type: m[1], name: m[2], base: baseName(m[2]) });
      }
    }
    return out;
  }

  // A .lmmshaders backup: { shaders: [visual], media: { name: base64 } }. Throws if it isn't one.
  function parseBackup(text) {
    let d;
    try {
      d = JSON.parse(String(text).replace(/^\uFEFF/, ''));
    } catch (e) {
      throw new Error("This isn't a Lazy Mixtape Maker visuals backup (it isn't readable JSON)");
    }
    if (!isObj(d) || !Array.isArray(d.shaders)) throw new Error("This isn't a Lazy Mixtape Maker visuals backup (.lmmshaders)");
    const shaders = [];
    const seen = new Set();
    for (const s of d.shaders) {
      const c = cleanShader(s);
      if (!c || seen.has(c.id) || isBuiltinId(c.id)) continue;
      seen.add(c.id);
      shaders.push(c);
    }
    return { shaders, media: cleanFiles(d.media) };
  }

  function makeBackup(shaders, media) {
    return JSON.stringify({ lmm_shader_backup: 1, shaders: (shaders || []).map((s) => {
      const { _media, ...rest } = s;   // pictures and clips go in "media", once each
      return rest;
    }), media: media || {} });
  }

  function builtins() {
    return BUILTINS.map((b) => ({ origin: 'builtin', passes: [], warnings: [], added: '0', ...b }));
  }

  // A visual's name as Lazy Mixtape Maker's lists show it (MilkDrop presets and Jaguar effects are marked).
  function label(sh) {
    if (!sh) return '';
    if (sh.kind === 'milkdrop') return `${sh.name}  ◈ MilkDrop`;
    if (sh.kind === 'jaguar') return `${sh.name}  ◆ Jaguar CD`;
    return sh.name;
  }

  // Can the helper show this one moving? Shadertoy visuals with its own WebGL player, MilkDrop presets with
  // Butterchurn (a close copy of Lazy Mixtape Maker's projectM). The Jaguar CD runs in an emulator inside Lazy Mixtape
  // Maker, so the helper shows a short recorded loop of each effect instead.
  function canPreview(sh) {
    return !!sh && (family(sh) === 'shadertoy' || family(sh) === 'milkdrop');
  }

  // Everything that can be picked: the built-ins, then your own (Lazy Mixtape Maker's library on the computer, or
  // what a backup or pack brought to the phone), then visuals a session brought along that neither has.
  // media(name) gives a picture or clip as base64 when it's at hand (for previews and for the mix).
  function library(own = [], extra = {}, media = {}) {
    const list = builtins();
    const byId = new Map(list.map((s) => [s.id, s]));
    const add = (s, from) => {
      const c = s && s.source !== undefined ? s : cleanShader(s);
      if (!c || byId.has(c.id)) return;
      const item = { ...c, from };
      list.push(item);
      byId.set(c.id, item);
    };
    for (const s of own || []) add(s, 'library');
    for (const s of Object.values(extra || {})) add(s, 'session');
    return {
      list,
      get: (id) => byId.get(str(id)) || null,
      groups() {
        const g = [
          { title: 'Comes with Lazy Mixtape Maker', items: list.filter((s) => s.origin === 'builtin' && family(s) === 'shadertoy') },
          { title: 'Yours', items: list.filter((s) => s.origin !== 'builtin') },
          { title: 'MilkDrop (featured)', items: list.filter((s) => s.origin === 'builtin' && family(s) === 'milkdrop') },
          { title: 'Jaguar CD Virtual Light Machine', items: list.filter((s) => s.origin === 'builtin' && family(s) === 'jaguar') },
        ];
        return g.filter((x) => x.items.length);
      },
      // a picture or clip as base64, by the name a visual uses for it (Lazy Mixtape Maker finds files by their
      // plain name too)
      media: (name) => {
        const n = str(name);
        const b = baseName(n);
        for (const s of list) {
          if (!s._media) continue;
          if (s._media[n]) return s._media[n];
          for (const k of Object.keys(s._media)) if (baseName(k) === b) return s._media[k];
        }
        if (media[n]) return media[n];
        for (const k of Object.keys(media)) if (baseName(k) === b) return media[k];
        return null;
      },
    };
  }

  // For the mix: every visual you added that these tracks use, with its pictures and clips, the way Lazy Mixtape
  // Maker embeds them (extra.shaders). lib: a library(); returns { id: visual }.
  function embedFor(tracks, lib) {
    const out = {};
    for (const t of tracks || []) {
      const id = t && t.visual;
      if (!id || id.startsWith('@') || isBuiltinId(id) || out[id]) continue;
      const sh = lib.get(id);
      if (!sh) continue;
      const { from, ...clean } = sh;
      const media = { ...(clean._media || {}) };
      for (const m of mediaInputs(sh)) {
        if (media[m.name]) continue;
        const b = lib.media(m.name);
        if (b && b.length <= MEDIA_MAX_B64) media[m.name] = b;
      }
      if (Object.keys(media).length) clean._media = media;
      else delete clean._media;
      out[id] = clean;
    }
    return out;
  }

  // ---- a YouTube video as a song's clip ----
  // It is kept as a clip ("@clip") that remembers its link. The computer downloads it as an MP4 into the mix's
  // "clips" folder when it builds the mixtape or saves the project; from then on it is a clip like any other.
  function youtubeId(url) {
    try {
      const u = new URL(str(url).trim());
      if (u.protocol !== 'https:' && u.protocol !== 'http:') return '';
      if (!/(^|\.)youtube\.com$|^youtu\.be$/.test(u.hostname)) return '';
      const id = u.hostname === 'youtu.be' ? u.pathname.slice(1) : u.searchParams.get('v') || (u.pathname.match(/^\/(shorts|embed|live)\/([\w-]{11})/) || [])[2];
      return /^[\w-]{11}$/.test(id || '') ? id : '';
    } catch (e) {
      return '';
    }
  }

  // A clip for the YouTube video at `url` (null if it isn't a YouTube video link).
  function youtubeClip(url, title) {
    const id = youtubeId(url);
    if (!id) return null;
    const name = str(title, 120).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/\s+/g, ' ').trim();
    const clip = { filename: `${name || 'YouTube video'} [${id}].mp4`, size: 0, youtube: `https://www.youtube.com/watch?v=${id}` };
    if (title) clip.ytTitle = str(title, 200);
    return clip;
  }

  // The YouTube video id of a clip that came from YouTube ('' for a file of yours).
  function clipYoutubeId(clip) {
    return clip && clip.youtube ? youtubeId(clip.youtube) : '';
  }

  // A YouTube clip the computer hasn't downloaded yet (or whose download is gone).
  function needsDownload(clip, exists = () => false) {
    return !!clipYoutubeId(clip) && !(clip.path && exists(clip.path));
  }

  // What a track's visual is, in a few words, for the tracklist.
  function describe(t, lib) {
    if (!t || !t.visual) return '';
    if (t.visual === '@clip' && t.clip && t.clip.youtube) return `YouTube: ${t.clip.ytTitle || t.clip.filename}`;
    if (t.visual === '@clip') return t.clip ? `Clip: ${t.clip.filename}` : '';
    if (t.visual === '@video') return 'Its own video';
    const sh = lib && lib.get(t.visual);
    return sh ? sh.name : 'A visual from Lazy Mixtape Maker';
  }

  // The short line under a song in the list: what its video shows.
  function rowLabel(t, lib) {
    if (!t || !t.visual) return '';
    if (t.visual === '@video') return 'Own video';
    if (t.visual === '@clip') return t.clip && t.clip.youtube ? 'YouTube clip' : 'External video';
    const sh = lib && lib.get(t.visual);
    return sh ? sh.name : t.visual;
  }

  return { ID, KINDS, BACKUP_EXT, CLIP_EXTS, MEDIA_MAX_B64, validId, isBuiltinId, family, cleanShader, cleanFiles, mediaInputs,
    parseBackup, makeBackup, builtins, baseName, label, canPreview, library, embedFor, describe, rowLabel, youtubeId, youtubeClip, clipYoutubeId, needsDownload };
});
