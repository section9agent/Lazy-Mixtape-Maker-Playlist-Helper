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

  async function shareSession(session) {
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
