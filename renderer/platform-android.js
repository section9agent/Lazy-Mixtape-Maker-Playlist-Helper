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
  // The song files picked since the app opened, so "Send to desktop" can pack them (see shared/songpack.js).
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
    picked.set(Pack.key({ filename: file.name, size: file.size }), file);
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

  // Writes a big Blob to the app's cache a few MB at a time, so the phone never holds the whole pack in memory.
  async function writeBig(name, blob, onProgress) {
    const STEP = 3 * 1024 * 1024;   // a multiple of 3, so each piece is whole base64
    try {
      const old = await P.Filesystem.readdir({ path: '', directory: 'CACHE' });
      for (const f of old.files || []) {
        const n = typeof f === 'string' ? f : f.name;
        if (/\.lmmpack$/i.test(n)) await P.Filesystem.deleteFile({ path: n, directory: 'CACHE' }).catch(() => {});
      }
    } catch (e) { /* nothing to clear */ }
    let uri = '';
    for (let off = 0; off < blob.size || off === 0; off += STEP) {
      const data = await base64Of(blob.slice(off, off + STEP));
      if (off === 0) uri = (await P.Filesystem.writeFile({ path: name, data, directory: 'CACHE' })).uri;
      else await P.Filesystem.appendFile({ path: name, data, directory: 'CACHE' });
      if (onProgress) onProgress(Math.min(off + STEP, blob.size), blob.size);
      if (blob.size === 0) break;
    }
    return uri;
  }

  // "Send to desktop": with phone songs picked in this visit, offer to pack the song files in too.
  async function shareSession(session, say) {
    const devices = session.tracks.filter((t) => t.source === 'device');
    const have = devices.filter((t) => picked.has(Pack.key(t)));
    if (have.length) {
      const bytes = have.reduce((n, t) => n + picked.get(Pack.key(t)).size, 0);
      let msg = `Pack the ${have.length} song file${have.length === 1 ? '' : 's'} from this phone (${Pack.sizeText(bytes)}) with the playlist, so the computer gets the songs themselves?`;
      if (have.length < devices.length) {
        const left = devices.length - have.length;
        msg += `\n\n${left} other phone song${left === 1 ? " wasn't" : "s weren't"} picked since the app opened, so ${left === 1 ? "it can't" : "they can't"} go in. Add ${left === 1 ? 'it' : 'them'} again first if you want ${left === 1 ? 'it' : 'them'} packed.`;
      }
      msg += '\n\nCancel sends just the playlist.';
      if (confirm(msg)) return sharePack(session, say);
    }
    return sharePlain(session);
  }

  async function sharePack(session, say) {
    const log = say || (() => {});
    const name = N.safeName(session.name || 'mixtape', 60) + Pack.EXT;
    let last = -1;
    const res = await Pack.pack(session, picked, S, (done, total) => {
      const pct = Math.floor((done / Math.max(total, 1)) * 100);
      if (pct >= last + 25) {
        last = pct;
        log(`Checking the song files… ${pct}%`);
      }
    });
    if (!(P.Filesystem && P.Share)) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(res.blob);
      a.download = name;
      a.click();
      return `${name} with ${res.packed} song${res.packed === 1 ? '' : 's'}`;
    }
    last = -1;
    const uri = await writeBig(name, res.blob, (done, total) => {
      const pct = Math.floor((done / Math.max(total, 1)) * 100);
      if (pct >= last + 20) {
        last = pct;
        log(`Making the pack… ${pct}%`);
      }
    });
    await P.Share.share({ title: session.name, text: 'Lazy Mixtape Maker playlist helper song pack', files: [uri], dialogTitle: 'Send the songs and playlist to your computer' });
    if (res.missing.length) log(`${res.missing.length} phone song${res.missing.length === 1 ? " isn't" : "s aren't"} in the pack; the computer will look for ${res.missing.length === 1 ? 'it' : 'them'} in its music folders.`);
    return `${name} with ${res.packed} song${res.packed === 1 ? '' : 's'}, ${Pack.sizeText(res.blob.size)} (shared)`;
  }

  async function sharePlain(session) {
    const name = N.safeName(session.name || 'mixtape', 60) + S.EXT;
    const text = S.serialize(session);
    if (P.Filesystem && P.Share) {
      const w = await P.Filesystem.writeFile({ path: name, data: text, directory: 'CACHE', encoding: 'utf8' });
      await P.Share.share({ title: session.name, text: 'Lazy Mixtape Maker playlist helper session', files: [w.uri], dialogTitle: 'Send the session to your computer' });
      return `${name} (shared)`;
    }
    // Plain browser preview: download the file.
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    a.download = name;
    a.click();
    return name;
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
    search: async (q) => {
      let tracks = Y.parseSearch(await http('POST', Y.SEARCH_URL, Y.searchBody(q, true)));
      if (!tracks.length) tracks = Y.parseSearch(await http('POST', Y.SEARCH_URL, Y.searchBody(q, false)));
      return tracks.slice(0, 20);
    },
    resolve: async (url) => {
      const id = Y.videoIdFromUrl(url);
      if (!id) {
        if (/[?&]list=/.test(url)) throw new Error('Playlist and album links work in the desktop app. On the phone, add their songs one by one.');
        throw new Error("That doesn't look like a YouTube or YouTube Music song link");
      }
      const o = await oembed(id);
      return [{ source: 'youtube', url: `https://music.youtube.com/watch?v=${id}`, videoId: id,
        title: o.title || 'YouTube song', artist: N.cleanArtist(o.author_name || ''), thumbnail: o.thumbnail_url || '' }];
    },
    pickFiles: async () => Promise.all((await pick('audio/*', true)).map(deviceTrack)),
    pickFolder: unsupported,
    pickOneFile: unsupported,
    matchDevice: unsupported,
    pickDir: async () => null,
    pickLmm: unsupported,
    findLmm: async () => null,
    saveSession: shareSession,
    openSession: async () => {
      const [f] = await pick('.lmmhelper,application/json,application/octet-stream', false);
      return f ? S.parse(await f.text()) : null;
    },
    // The phone only reads a project; the desktop app saves the changes into it (with Lazy Mixtape Maker).
    openProject: async () => {
      const [f] = await pick('*/*', false);
      if (!f) return null;
      const doc = window.LmmProject.parse(await f.text());
      return { file: f.name, hash: '', uids: window.LmmProject.uids(doc), ...window.LmmProject.summarize(doc) };
    },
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
