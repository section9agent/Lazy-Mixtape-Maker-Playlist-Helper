// The Android app's side of `window.helper`. The phone plans the mixtape and sends the session to the desktop;
// it never downloads. On the desktop this file does nothing (main/preload.js already set `window.helper`).
(function () {
  'use strict';
  if (window.helper) return;
  const Cap = window.Capacitor;
  const P = (Cap && Cap.Plugins) || {};
  const S = window.HelperSession;
  const Y = window.HelperYtMusic;
  const N = window.HelperNames;
  const Pack = window.HelperSongPack;
  const Sp = window.HelperSpotify;
  const SI = window.HelperSongInfo;
  // The song files picked (or opened in a pack) in this run of the app. Each also gets a kept copy; see
  // "songs kept on the phone" below.
  const picked = new Map();
  const SETTINGS_KEY = 'lmmh-settings';

  function settings() {
    try {
      return { numbered: true, bitrate: 320, checkUpdates: true, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') };
    } catch (e) {
      return { numbered: true, bitrate: 320, checkUpdates: true };
    }
  }

  // Requests go through Capacitor's native HTTP so YouTube Music answers (a web page alone isn't allowed to ask it).
  async function http(method, url, data) {
    if (P.CapacitorHttp) {
      const r = await P.CapacitorHttp.request({
        method, url, data,
        headers: { 'Content-Type': 'application/json', Origin: 'https://music.youtube.com', Referer: 'https://music.youtube.com/' },
        responseType: 'json',
      });
      if (r.status < 200 || r.status >= 300) throw new Error(`YouTube Music answered ${r.status}`);
      return typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
    }
    const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: data ? JSON.stringify(data) : undefined });
    if (!r.ok) throw new Error(`YouTube Music answered ${r.status}`);
    return r.json();
  }

  // A plain web page (Spotify's player page), as text.
  async function getText(url) {
    if (P.CapacitorHttp) {
      const r = await P.CapacitorHttp.get({ url, headers: { 'Accept-Language': 'en' }, responseType: 'text' });
      if (r.status < 200 || r.status >= 300) throw new Error(`${new URL(url).hostname} answered ${r.status}`);
      return typeof r.data === 'string' ? r.data : JSON.stringify(r.data);
    }
    const r = await fetch(url);
    if (!r.ok) throw new Error(`${new URL(url).hostname} answered ${r.status}`);
    return r.text();
  }

  async function searchSongs(q) {
    let tracks = Y.parseSearch(await http('POST', Y.SEARCH_URL, Y.searchBody(q, true)));
    if (!tracks.length) tracks = Y.parseSearch(await http('POST', Y.SEARCH_URL, Y.searchBody(q, false)));
    return tracks.slice(0, 20);
  }

  // A pasted link: a Spotify playlist / album / song (each song found on YouTube Music), a YouTube playlist or
  // album, or one YouTube song. The same links the desktop app takes.
  async function resolveLink(url, say) {
    const log = say || (() => {});
    if (Sp.parseUrl(url)) {
      log('Reading the Spotify list…');
      let shown = 0;
      const res = await Sp.resolve(url, {
        getText,
        search: async (q) => (await searchSongs(q)).slice(0, 8),
        onProgress: (done, total) => {
          if (done === total || done - shown >= 10) {
            shown = done;
            log(`Finding the Spotify songs on YouTube Music: ${done} of ${total}`);
          }
        },
      });
      if (res.missing.length) {
        log(`Not found on YouTube Music (${res.missing.length}): ${res.missing.slice(0, 8).map((t) => `${t.artist} - ${t.title}`).join('; ')}${res.missing.length > 8 ? '; …' : ''}`, 'err');
      }
      return res.tracks;
    }
    const list = Y.listFromUrl(url);
    const id = Y.videoIdFromUrl(url);
    if (list && !(list.unsupported && id)) {
      log('Reading the playlist…');
      const res = await Y.browseAll(url, (u, body) => http('POST', u, body), {
        onProgress: (n) => log(`Reading the playlist… ${n} songs so far`),
      });
      return res.tracks;
    }
    if (!id) throw new Error("That doesn't look like a YouTube, YouTube Music or Spotify link");
    const o = await oembed(id);
    return [{ source: 'youtube', url: `https://music.youtube.com/watch?v=${id}`, videoId: id,
      title: o.title || 'YouTube song', artist: N.cleanArtist(o.author_name || ''), thumbnail: o.thumbnail_url || '' }];
  }

  // Previews: a song file the phone has (picked, or in an opened pack) plays from the phone; a YouTube song plays
  // in YouTube's own embedded player (so does a downloaded YouTube song whose file the phone doesn't have now).
  async function preview(track) {
    const t = track || {};
    const mine = t.source === 'device' || t.source === 'lmm';
    const f = mine && picked.get(Pack.key(t));
    if (f) return { url: URL.createObjectURL(f), video: N.isVideo(t.filename || f.name || '') };
    const kept = mine && keptUrl(Pack.key(t));
    if (kept) return { url: kept, video: N.isVideo(t.filename || '') };
    const vid = t.source === 'youtube' ? t.videoId : t.ytUrl && Y.videoIdFromUrl(t.ytUrl);
    if (/^[\w-]{11}$/.test(vid || '')) {
      return { embed: `https://www.youtube-nocookie.com/embed/${vid}?autoplay=1&playsinline=1&rel=0` };
    }
    if (t.source === 'device') {
      throw new Error("This phone doesn't have a copy of this song any more. Add it again from the phone, or open its song pack again, to hear it.");
    }
    if (t.source === 'lmm') throw new Error('This song is in the mix on the computer. Open the song pack from the desktop again to hear it here.');
    throw new Error('This song is on the computer, so the phone can\'t play it.');
  }

  // A file picker that resolves with the files the person chose.
  function pick(accept, multiple) {
    return new Promise((resolve) => {
      const inp = document.createElement('input');
      inp.type = 'file';
      inp.accept = accept;
      inp.multiple = !!multiple;
      inp.addEventListener('change', () => resolve(Array.from(inp.files || [])));
      inp.click();
    });
  }

  function audioDuration(file) {
    return new Promise((resolve) => {
      const a = new Audio();
      const url = URL.createObjectURL(file);
      const done = (v) => {
        URL.revokeObjectURL(url);
        resolve(v);
      };
      a.preload = 'metadata';
      a.addEventListener('loadedmetadata', () => done(Number.isFinite(a.duration) ? a.duration : 0));
      a.addEventListener('error', () => done(0));
      setTimeout(() => done(0), 4000);
      a.src = url;
    });
  }

  // A phone song is saved by artist, title, file name, size and length: enough for the desktop to find its twin.
  async function deviceTrack(file) {
    const base = file.name.replace(/\.[^.]+$/, '').replace(/^\d{1,3}\s*[-._)]\s*/, '');
    const m = /^(.+?)\s+-\s+(.+)$/.exec(base);
    remember(Pack.key({ filename: file.name, size: file.size }), file);
    return {
      source: 'device',
      filename: file.name,
      size: file.size,
      artist: m ? m[1].trim() : '',
      title: m ? m[2].trim() : base,
      duration: await audioDuration(file),
    };
  }

  async function oembed(videoId) {
    try {
      const u = `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent('https://www.youtube.com/watch?v=' + videoId)}`;
      const r = P.CapacitorHttp ? (await P.CapacitorHttp.get({ url: u, responseType: 'json' })).data : await (await fetch(u)).json();
      return typeof r === 'string' ? JSON.parse(r) : r;
    } catch (e) {
      return {};
    }
  }

  // Reads a Blob as base64 (what Capacitor's Filesystem takes on a phone), without loading anything else.
  function base64Of(blob) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''));
      r.onerror = () => reject(r.error || new Error('Could not read a song file'));
      r.readAsDataURL(blob);
    });
  }

  // Where packs are kept on the phone: Documents/LMM Playlist Helper, so they can be sent again or opened later.
  const KEEP_DIR = 'LMM Playlist Helper';

  // Writes a big Blob a few MB at a time, so the phone never holds the whole pack in memory.
  async function writeBig(where, name, blob, onProgress) {
    const STEP = 3 * 1024 * 1024;   // a multiple of 3, so each piece is whole base64
    let uri = '';
    for (let off = 0; off === 0 || off < blob.size; off += STEP) {
      const data = await base64Of(blob.slice(off, off + STEP));
      if (off === 0) uri = (await P.Filesystem.writeFile({ path: name, data, directory: where, recursive: true })).uri;
      else await P.Filesystem.appendFile({ path: name, data, directory: where });
      if (onProgress) onProgress(Math.min(off + STEP, blob.size), blob.size);
      if (blob.size <= STEP) break;
    }
    return uri;
  }


  // ---------- songs kept on the phone ----------
  // Android may close the app in the background (say, while you look something up in another app) and reload it
  // when you come back. A picked song is only a link the phone gave the app for this run, so after a reload it
  // would be gone. So the app keeps its own copy of each phone song (and each song from an opened pack) in its
  // private storage, and remembers which copy belongs to which song. Copies no song in the mixtape uses any more
  // are removed the next time the app starts.
  const KEPT_KEY = 'lmmh-kept-songs';
  const KEPT_DIR = 'songs';
  const keepQueue = [];
  let keeping = false;
  let keepTotal = 0;
  let keepDone = 0;
  let keepSkipped = false;

  function keptIndex() {
    try {
      const v = JSON.parse(localStorage.getItem(KEPT_KEY) || '{}');
      return v && typeof v === 'object' ? v : {};
    } catch (e) {
      return {};
    }
  }

  function setKeptIndex(v) {
    localStorage.setItem(KEPT_KEY, JSON.stringify(v));
  }

  // A short, steady file name for a song's key (FNV-1a), plus its own extension.
  function keptName(key, filename) {
    let h = 0x811c9dc5;
    for (let i = 0; i < key.length; i++) {
      h ^= key.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    const ext = (/\.([a-z0-9]{1,5})$/i.exec(filename || '') || [, 'bin'])[1].toLowerCase();
    return `${KEPT_DIR}/${h.toString(16).padStart(8, '0')}-${String(key.length)}.${ext}`;
  }

  // Tells the app's log what's happening, without making it wait.
  function note(msg, kind) {
    try {
      window.dispatchEvent(new CustomEvent('helper-note', { detail: { msg, kind } }));
    } catch (e) {
      // no log to tell
    }
  }

  function keepSong(key, file, name) {
    if (!(P.Filesystem && Cap && Cap.convertFileSrc)) return;
    const have = keptIndex()[key];
    if (have && have.size === file.size) return;
    if (keepQueue.some((q) => q.key === key)) return;
    keepQueue.push({ key, file, name: name || file.name || '' });
    keepTotal++;
    if (!keeping) runKeepQueue();
  }

  async function runKeepQueue() {
    keeping = true;
    let lastNote = 0;
    while (keepQueue.length) {
      const { key, file, name } = keepQueue.shift();
      const path = keptName(key, name);
      try {
        const uri = await writeBig('DATA', path, file);
        const idx = keptIndex();
        idx[key] = { path, uri, name, size: file.size, type: file.type || '' };
        setKeptIndex(idx);
      } catch (e) {
        await P.Filesystem.deleteFile({ path, directory: 'DATA' }).catch(() => {});
        if (!keepSkipped) {
          note(`Couldn't keep a copy of "${name || 'a song'}" on this phone (${e.message || e}), so it plays only until the app is closed. Is the phone short of space?`, 'err');
          keepSkipped = true;
        }
      }
      keepDone++;
      if (keepTotal > 3 && (Date.now() - lastNote > 4000 || !keepQueue.length)) {
        lastNote = Date.now();
        note(keepQueue.length
          ? `Keeping the songs on this phone so they still play after you switch apps: ${keepDone} of ${keepTotal}`
          : `Kept ${keepDone} song${keepDone === 1 ? '' : 's'} on this phone, so they play even after the app is closed.`, keepQueue.length ? '' : 'good');
      }
    }
    keepTotal = 0;
    keepDone = 0;
    keepSkipped = false;
    keeping = false;
  }

  // Remembers a song file for this run and keeps a copy for later runs.
  function remember(key, file, name) {
    picked.set(key, file);
    keepSong(key, file, name);
  }

  // The address the WebView can play a kept copy from, or null.
  function keptUrl(key) {
    const k = keptIndex()[key];
    return k && k.uri && Cap && Cap.convertFileSrc ? Cap.convertFileSrc(k.uri) : null;
  }

  // Every song file the phone has: picked this run, or kept from before. Kept copies are read only when needed.
  async function allFiles(tracks) {
    const out = new Map(picked);
    const idx = keptIndex();
    for (const t of tracks) {
      if (t.source !== 'device' && t.source !== 'lmm') continue;
      const k = Pack.key(t);
      if (out.has(k) || !idx[k]) continue;
      try {
        const r = await fetch(keptUrl(k));
        if (!r.ok) continue;
        const b = await r.blob();
        out.set(k, new File([b], idx[k].name || 'song', { type: idx[k].type || b.type }));
      } catch (e) {
        // a copy that can't be read is like no copy
      }
    }
    return out;
  }

  // Removes kept copies that no song in the saved mixtape uses (run at start-up, so nothing is mid-copy).
  async function pruneKept() {
    if (!P.Filesystem) return;
    if (keeping) {   // a copy is being made: look again later
      setTimeout(() => { pruneKept().catch(() => {}); }, 15000);
      return;
    }
    let used;
    try {
      const txt = localStorage.getItem('lmmh-draft');
      used = new Set(txt ? S.parse(txt).tracks.filter((t) => t.source === 'device' || t.source === 'lmm').map((t) => Pack.key(t)) : []);
    } catch (e) {
      return;   // a draft that can't be read: keep everything
    }
    const idx = keptIndex();
    const keepPaths = new Set();
    for (const k of Object.keys(idx)) {
      if (used.has(k)) keepPaths.add(idx[k].path);
      else delete idx[k];
    }
    setKeptIndex(idx);
    try {
      const list = await P.Filesystem.readdir({ path: KEPT_DIR, directory: 'DATA' });
      for (const f of list.files || []) {
        const n = typeof f === 'string' ? f : f.name;
        if (!keepPaths.has(`${KEPT_DIR}/${n}`)) await P.Filesystem.deleteFile({ path: `${KEPT_DIR}/${n}`, directory: 'DATA' }).catch(() => {});
      }
    } catch (e) {
      // no songs folder yet
    }
  }
  setTimeout(() => { pruneKept().catch(() => {}); }, 4000);

  async function clearOldCachePacks() {
    try {
      const old = await P.Filesystem.readdir({ path: '', directory: 'CACHE' });
      for (const f of old.files || []) {
        const n = typeof f === 'string' ? f : f.name;
        if (/\.lmmpack$/i.test(n)) await P.Filesystem.deleteFile({ path: n, directory: 'CACHE' }).catch(() => {});
      }
    } catch (e) { /* nothing to clear */ }
  }

  // Saves the pack in Documents/LMM Playlist Helper. Android 10 and older ask for storage permission first.
  // If the phone won't allow it, the pack goes in the app's own cache and is only shared.
  async function keepPack(name, blob, progress) {
    try {
      const perm = await P.Filesystem.checkPermissions().catch(() => null);
      if (perm && perm.publicStorage && perm.publicStorage !== 'granted') {
        const asked = await P.Filesystem.requestPermissions().catch(() => null);
        if (!asked || asked.publicStorage !== 'granted') throw new Error('no storage permission');
      }
      const uri = await writeBig('DOCUMENTS', `${KEEP_DIR}/${name}`, blob, progress);
      return { uri, kept: `Documents/${KEEP_DIR}/${name}` };
    } catch (e) {
      await clearOldCachePacks();
      const uri = await writeBig('CACHE', name, blob, progress);
      return { uri, kept: '' };
    }
  }

  // "Save pack": the playlist and the phone's own song files, packed into one file, saved on the phone,
  // then handed to Android's share menu.
  async function sendToDesktop(session, say) {
    const log = say || (() => {});
    const name = N.safeName(session.name || 'mixtape', 60) + Pack.EXT;
    const devices = session.tracks.filter((t) => t.source === 'device');
    let last = -1;
    const res = await Pack.pack(session, await allFiles(session.tracks), S, (done, total) => {
      const pct = Math.floor((done / Math.max(total, 1)) * 100);
      if (pct >= last + 25) {
        last = pct;
        log(`Checking the song files… ${pct}%`);
      }
    });
    if (devices.length) log(`Packing ${res.packed} song file${res.packed === 1 ? '' : 's'} from this phone (${Pack.sizeText(res.blob.size)}).`);
    if (res.missing.length) {
      log(`${res.missing.length} phone song${res.missing.length === 1 ? " isn't" : "s aren't"} on this phone any more, so ${res.missing.length === 1 ? "it isn't" : "they aren't"} in the pack. Add ${res.missing.length === 1 ? 'it' : 'them'} again to include ${res.missing.length === 1 ? 'it' : 'them'}; otherwise the computer looks in its music folders.`, 'err');
    }
    if (!(P.Filesystem && P.Share)) {
      // Plain browser preview: download the file.
      const a = document.createElement('a');
      a.href = URL.createObjectURL(res.blob);
      a.download = name;
      a.click();
      return name;
    }
    last = -1;
    const { uri, kept } = await keepPack(name, res.blob, (done, total) => {
      const pct = Math.floor((done / Math.max(total, 1)) * 100);
      if (res.blob.size > 8e6 && pct >= last + 20) {
        last = pct;
        log(`Saving the pack… ${pct}%`);
      }
    });
    log(kept ? `Saved on this phone in ${kept}.` : "This phone didn't allow saving to Documents, so the pack is only shared.", kept ? 'good' : 'err');
    try {
      await P.Share.share({ title: session.name, text: 'Lazy Mixtape Maker playlist helper song pack', files: [uri], dialogTitle: 'Send the songs and playlist to your computer' });
    } catch (e) {
      if (!/cancel/i.test(e.message || '')) throw e;   // closing the share menu is fine: the pack is saved
    }
    return `${name} with ${res.packed} song file${res.packed === 1 ? '' : 's'}`;
  }

  // Opens anything the phone was given: a song pack, a session, or a Lazy Mixtape Maker project.
  async function openAnything() {
    const [f] = await pick('*/*', false);
    if (!f) return null;
    if (await Pack.isZip(f)) {
      const { text, songs } = await Pack.unpackLazy(f);
      const session = S.parse(text);
      for (const t of session.tracks) {
        if ((t.source === 'device' || t.source === 'lmm') && t.packed && songs.has(t.packed)) remember(Pack.key(t), songs.get(t.packed), t.filename || t.packed);
      }
      return { type: 'session', session };
    }
    const text = await f.text();
    // Lazy Mixtape Maker writes NaN into its projects, which plain JSON.parse refuses, so look for its format
    // marker near the start (as the desktop does) and let LmmProject.parse read it.
    if (text.slice(0, 400).includes('"' + window.LmmProject.FORMAT + '"')) {
      const d = window.LmmProject.parse(text);
      return { type: 'project', project: { file: f.name, hash: '', uids: window.LmmProject.uids(d), ...window.LmmProject.summarize(d) } };
    }
    return { type: 'session', session: S.parse(text) };
  }

  // Song info: the music catalogues' answers, and a found cover picture (only from their picture servers).
  async function getJson(url) {
    if (P.CapacitorHttp) {
      const r = await P.CapacitorHttp.get({ url, responseType: 'json' });
      if (r.status < 200 || r.status >= 300) throw new Error(`${new URL(url).hostname} answered ${r.status}`);
      return typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
    }
    const r = await fetch(url);
    if (!r.ok) throw new Error(`${new URL(url).hostname} answered ${r.status}`);
    return r.json();
  }

  async function coverImage(url) {
    if (!SI.imageAllowed(url)) throw new Error('The helper only downloads cover pictures from the music catalogues it searches');
    if (P.CapacitorHttp) {
      const r = await P.CapacitorHttp.get({ url, responseType: 'blob' });
      if (r.status < 200 || r.status >= 300) throw new Error(`${new URL(url).hostname} answered ${r.status}`);
      if (r.url && !SI.imageAllowed(r.url)) throw new Error('The cover picture moved somewhere the helper doesn\'t download from');
      const type = String((r.headers && (r.headers['Content-Type'] || r.headers['content-type'])) || 'image/jpeg').split(';')[0];
      return { b64: String(r.data || '').replace(/^data:[^,]*,/, ''), type };
    }
    const r = await fetch(url);
    if (!r.ok) throw new Error(`${new URL(url).hostname} answered ${r.status}`);
    const blob = await r.blob();
    return { b64: await base64Of(blob), type: blob.type || 'image/jpeg' };
  }

  const unsupported = () => Promise.reject(new Error('This happens in the desktop app'));

  window.helper = {
    platform: 'android',
    info: async () => {
      let version = '';
      try {
        version = P.App ? (await P.App.getInfo()).version : '';
      } catch (e) {
        version = '';
      }
      return { name: 'Lazy Mixtape Maker Playlist Helper', version: version || 'dev', platform: 'android' };
    },
    getSettings: async () => settings(),
    setSettings: async (s) => {
      const next = { ...settings(), ...s };
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
      return next;
    },
    search: searchSongs,
    resolve: resolveLink,
    preview,
    findSongInfo: (track) => SI.search(track || {}, getJson),
    coverImage,
    fileCover: async () => null,   // the phone can't look inside song files; the box says the file's own cover is used
    applyInfoToMix: unsupported,
    // Songs and music videos (Lazy Mixtape Maker reads MP4, MKV, MOV, WEBM, AVI and M4V too).
    pickFiles: async () => Promise.all((await pick('audio/*,video/*', true)).map(deviceTrack)),
    pickFolder: unsupported,
    pickOneFile: unsupported,
    matchDevice: unsupported,
    pickDir: async () => null,
    pickLmm: unsupported,
    findLmm: async () => null,
    saveSession: sendToDesktop,
    openSession: openAnything,
    openProject: unsupported,
    saveProject: unsupported,
    openProjectInLmm: unsupported,
    build: unsupported,
    stopBuild: async () => true,
    openFolder: unsupported,
    openInLmm: unsupported,
    checkUpdates: async () => null,
    openUrl: async (url) => {
      if (!/^https:\/\//.test(url)) return;
      if (P.Browser) await P.Browser.open({ url });
      else window.open(url, '_blank', 'noopener');
    },
    onBuildEvent: () => () => {},
    onMatchProgress: () => () => {},
  };
})();
