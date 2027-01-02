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
  const V = window.HelperVisuals;
  const Pr = window.HelperProblems;
  // A progress reporter that does nothing, for callers that don't show one.
  const NO_PROGRESS = { step() {}, set() {}, done() {} };

  // ---------- keeping going in the background ----------
  // While a job runs (adding songs, copying them, saving or opening a pack, reading a playlist) the app tells
  // Android it's busy, so it keeps going when you switch apps or the screen goes off, with a progress notification.
  // When the job ends while you're away, or after more than a few seconds, a notification says how it went.
  const Bg = (() => {
    const N = P.BackgroundWork || null;
    const ASKED = 'lmmh-notify-asked';
    const LONG = 8000;
    const jobs = new Set();
    const waiters = [];
    let running = 0;
    let visible = true;
    if (P.App && P.App.addListener) {
      try {
        P.App.addListener('appStateChange', (st) => {
          visible = !!(st && st.isActive);
          if (visible) waiters.splice(0).forEach((r) => r());
          else for (const j of jobs) j.away = true;
        });
      } catch (e) { /* no app events: notifications go by time only */ }
    }
    const quiet = (p) => (p && p.catch ? p.catch(() => {}) : p);
    // Android 13 and later ask before an app can show notifications: asked once, the first time a job starts.
    function askOnce() {
      if (!N || localStorage.getItem(ASKED)) return;
      localStorage.setItem(ASKED, '1');
      quiet((async () => {
        const r = await N.checkNotify();
        if (!r || !r.granted) await N.askNotify();
      })());
    }
    function hold() {
      if (running++ === 0) return true;
      return false;
    }
    function letGo() {
      running = Math.max(0, running - 1);
      if (!running && N) quiet(N.stop());
    }
    return {
      available: !!N,
      isVisible: () => visible,
      whenVisible: () => (visible ? Promise.resolve() : new Promise((r) => waiters.push(r))),
      others: (job) => [...jobs].filter((j) => j !== job).length,
      begin(title, text = '') {
        const job = { title, started: Date.now(), away: false, told: false, held: true, last: 0 };
        jobs.add(job);
        hold();
        if (N) {
          askOnce();
          quiet(N.start({ title, text }));
        }
        return job;
      },
      // pct 0 to 100 (or null while there's no count yet)
      progress(job, pct, text) {
        if (!N || !job || !job.held) return;
        const now = Date.now();
        if (now - job.last < 700 && pct !== 100) return;
        job.last = now;
        quiet(N.update({ title: job.title, text: text || '', progress: pct == null ? 0 : Math.round(pct), max: pct == null ? 0 : 100 }));
      },
      // Says how it went now (the job carries on, or waits for you, without the "working" notification).
      tell(job, title, text, problem = false) {
        if (!job) return;
        job.told = true;
        if (N) quiet(N.finished({ title, text, problem }));
      },
      pause(job) {
        if (!job || !job.held) return;
        job.held = false;
        letGo();
      },
      end(job, title, text, problem = false, force = false) {
        if (!job || !jobs.has(job)) return;
        jobs.delete(job);
        const away = job.away || !visible;
        if (N && !job.told && (force || away || Date.now() - job.started > LONG)) quiet(N.finished({ title, text, problem }));
        if (job.held) {
          job.held = false;
          letGo();
        }
      },
    };
  })();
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
    const site = new URL(url).origin;   // music.youtube.com, or www.youtube.com for the music video search
    const who = /music\./.test(site) ? 'YouTube Music' : 'YouTube';
    if (P.CapacitorHttp) {
      const r = await P.CapacitorHttp.request({
        method, url, data,
        headers: { 'Content-Type': 'application/json', Origin: site, Referer: `${site}/` },
        responseType: 'json',
      });
      if (r.status < 200 || r.status >= 300) throw new Error(`${who} answered ${r.status}`);
      return typeof r.data === 'string' ? JSON.parse(r.data) : r.data;
    }
    const r = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: data ? JSON.stringify(data) : undefined });
    if (!r.ok) throw new Error(`${who} answered ${r.status}`);
    return r.json();
  }

  // A song's music video, for its visual: youtube.com's own search, then YouTube Music's videos.
  async function searchVideos(q) {
    q = String(q || '').trim();
    if (!q) return [];
    const why = [];
    try {
      const found = Y.parseVideoSearch(await http('POST', Y.VIDEO_SEARCH_URL, Y.videoSearchBody(q)));
      if (found.length) return found.slice(0, 12);
    } catch (e) {
      why.push(e.message);
    }
    try {
      const found = Y.parseMusicVideoSearch(await http('POST', Y.SEARCH_URL, Y.musicVideoSearchBody(q)));
      if (found.length || !why.length) return found.slice(0, 12);
    } catch (e) {
      why.push(e.message);
    }
    throw new Error(`YouTube didn't answer the search (${why.join('; ')}). Check the internet connection, or paste the video's link instead.`);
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
  async function resolveLink(url, say, progress) {
    const log = say || (() => {});
    const prog = progress || NO_PROGRESS;
    if (Sp.parseUrl(url)) {
      log('Reading the Spotify list…');
      let shown = 0;
      const res = await Sp.resolve(url, {
        getText,
        search: async (q) => (await searchSongs(q)).slice(0, 8),
        onProgress: (done, total) => {
          prog.step(1);
          prog.set(done, total, `${done} of ${total} songs`);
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
        onProgress: (n) => {
          prog.set(0, 0, `${n} songs so far`);
          log(`Reading the playlist… ${n} songs so far`);
        },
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
    await keptReady;
    const t = track || {};
    const mine = t.source === 'device' || t.source === 'lmm';
    // A private copy first: the file the phone picked can stop being readable (moved, edited, a cloud app).
    const copy = mine && keptIndex()[Pack.key(t)];
    if (copy && copy.path && copy.uri && Cap && Cap.convertFileSrc) return { url: Cap.convertFileSrc(copy.uri), video: N.isVideo(t.filename || '') };
    const f = mine && picked.get(Pack.key(t));
    if (f) return { url: fileUrl(f), video: N.isVideo(t.filename || f.name || '') };
    if (mine && !keptIndex()[Pack.key(t)]) await relinkFromPacks([t]).catch(() => 0);
    const kept = mine && await keptPlayable(Pack.key(t)).catch((e) => { throw new Error(`"${Pr.songName(t)}" (${Pr.where(t, 'phone')}): ${e.message}`); });
    if (kept) return { url: kept, video: N.isVideo(t.filename || '') };
    const vid = t.source === 'youtube' ? t.videoId : t.ytUrl && Y.videoIdFromUrl(t.ytUrl);
    if (/^[\w-]{11}$/.test(vid || '')) {
      return { embed: `https://www.youtube-nocookie.com/embed/${vid}?autoplay=1&playsinline=1&rel=0` };
    }
    if (t.source === 'device') {
      throw new Error(`This phone doesn't have "${Pr.songName(t)}" (a local file on the phone: ${t.filename || 'no file name'}) any more. ${whyNoFile(t)} Open the pack with this song again (Open session), or add it again from the phone, to hear it.`);
    }
    if (t.source === 'lmm') {
      if (!t.packed) throw new Error("The pack from the computer had no file for this song (the computer couldn't find it when it saved the pack), so it only plays in the mix on the computer.");
      throw new Error(`Can't play this song on the phone. ${whyNoFile(t)} Open the pack with this song again (Open session) to hear it here.`);
    }
    throw new Error('This song is on the computer, so the phone can\'t play it.');
  }

  // The phone's file picker: Android's own, so the files picked still reach the app if Android closes it while the
  // picker is open (the WebView's picker loses them: the app came back at the start with nothing picked).
  // purpose and ctx come back with the files in that case, so the app can finish what the pick was for.
  async function pick(accept, multiple, purpose, ctx) {
    if (hasNative('pickFile')) {
      let r = null;
      try {
        r = await BW.pickFile({ multiple: !!multiple, types: mimeTypes(accept), purpose: purpose || '', ctx: ctx || {} });
      } catch (e) {
        if (!notThere(e)) throw Pr.fileError('the file', 'pick', e, 'phone');
        r = undefined;
      }
      if (r !== undefined) return pickedFiles(r);
    }
    return pickInput(accept, multiple);
  }
  function pickedFiles(r) {
    if (!r || r.cancelled) return [];
    const list = Array.isArray(r.files) && r.files.length ? r.files : [r];
    return list.filter((x) => x && x.uri && Number(x.size) >= 0).map((x) => uriFile(x));
  }
  // what the picker shows: the accept list's MIME types (a file name ending alone can't be asked for)
  function mimeTypes(accept) {
    const out = new Set();
    for (const a of String(accept || '').split(',').map((x) => x.trim()).filter(Boolean)) {
      if (a === '*/*') return ['*/*'];
      if (a.includes('/')) out.add(a);
      else if (a === '.zip') out.add('application/zip');
      else if (a === '.json') out.add('application/json');
      else if (/^\.(png|jpe?g|gif|webp|bmp)$/.test(a)) out.add('image/*');
      else if (/^\.(mp4|m4v|mov|mkv|webm|avi|ogv)$/.test(a)) out.add('video/*');
      else out.add('application/octet-stream');
    }
    return out.size ? [...out] : ['*/*'];
  }
  // A picked file to play: a file Android's picker gave is played straight from the phone.
  const fileUrl = (f) => (f && f.uri && typeof f.bytes === 'function' && Cap && Cap.convertFileSrc ? Cap.convertFileSrc(f.uri) : URL.createObjectURL(f));
  // A small picked file read in full, as an ordinary file (pictures and clips picked in the app's own boxes).
  async function pickOne(accept, purpose, ctx) {
    const [f] = await pick(accept, false, purpose, ctx);
    return f && f.size <= 64 * 1024 * 1024 ? asFile(f) : f;   // (a big one stays unread, to be turned away by its size)
  }
  async function asFile(f) {
    if (!f || !f.uri || typeof f.bytes !== 'function') return f;
    return new File([await f.bytes()], f.name || 'file', { type: f.type || '' });
  }
  // Files picked just before Android closed the app, handed over when it starts again: { purpose, ctx, files }.
  function onRestoredPick(cb) {
    if (!(P.App && typeof P.App.addListener === 'function')) return;
    P.App.addListener('appRestoredResult', (ev) => {
      if (!ev || ev.pluginId !== 'BackgroundWork' || ev.methodName !== 'pickFile' || !ev.success || !ev.data) return;
      const files = pickedFiles(ev.data);
      if (files.length) cb({ purpose: ev.data.purpose || '', ctx: ev.data.ctx || {}, files });
    });
  }

  // The WebView's own file picker (when Android's isn't there).
  // Backing out of it picks nothing ([]): the WebView says so with a "cancel" event; an
  // older one that doesn't is caught when the app comes back without a pick.
  function pickInput(accept, multiple) {
    return new Promise((resolve) => {
      const inp = document.createElement('input');
      inp.type = 'file';
      inp.accept = accept;
      inp.multiple = !!multiple;
      let done = false;
      let timer = null;
      const finish = (files) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        window.removeEventListener('focus', back);
        document.removeEventListener('visibilitychange', back);
        resolve(files);
      };
      const hasCancel = 'oncancel' in inp && !inp.__noCancel;   // (__noCancel: to test the older way)
      // Only for a WebView without the "cancel" event: a pick from a cloud app can take a while to arrive, so wait.
      const back = () => {
        if (hasCancel || document.visibilityState === 'hidden') return;
        clearTimeout(timer);
        timer = setTimeout(() => {
          if (!inp.files || !inp.files.length) finish([]);
        }, 4000);
      };
      inp.addEventListener('change', () => finish(Array.from(inp.files || [])));
      inp.addEventListener('cancel', () => finish([]));
      setTimeout(() => {
        window.addEventListener('focus', back);
        document.addEventListener('visibilitychange', back);
      }, 300);
      inp.click();
    });
  }

  function audioDuration(file) {
    return new Promise((resolve) => {
      const a = new Audio();
      const url = fileUrl(file);
      const done = (v) => {
        if (url.startsWith('blob:')) URL.revokeObjectURL(url);
        resolve(v);
      };
      a.preload = 'metadata';
      a.addEventListener('loadedmetadata', () => done(Number.isFinite(a.duration) ? a.duration : 0));
      a.addEventListener('error', () => done(0));
      setTimeout(() => done(0), 4000);
      a.src = url;
    });
  }

  // Songs picked from the phone, read one by one so the progress can show which one.
  async function pickFiles(progress, given) {
    const files = given || await pick('audio/*,video/*', true, 'songs');
    if (!files.length) return [];
    const prog = progress || NO_PROGRESS;
    prog.step(0);
    const out = [];
    const bad = [];
    for (let i = 0; i < files.length; i++) {
      prog.set(i, files.length, files[i].name);
      try {
        out.push(await deviceTrack(files[i]));
      } catch (e) {
        bad.push(`${files[i].name}: ${Pr.plain(e, 'phone')}`);
      }
    }
    prog.set(files.length, files.length, '');
    if (bad.length) note(`Couldn't add ${bad.length} file${bad.length === 1 ? '' : 's'} from the phone (local files): ${bad.slice(0, 5).join('; ')}${bad.length > 5 ? '; …' : ''}.`, 'err');
    if (keepQueue.length || keeping) {
      prog.step(1);
      await waitForCopies(prog);
    }
    return out;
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
  async function base64Of(blob) {
    if (blob && typeof blob.bytes === 'function' && !(blob instanceof Blob)) blob = new Blob([await blob.bytes()]);   // (a file from Android's picker)
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).replace(/^data:[^,]*,/, ''));
      r.onerror = () => reject(r.error || new Error('Could not read a song file'));
      r.readAsDataURL(blob);
    });
  }

  // Where packs are kept on the phone: Documents/LMM Playlist Helper, so they can be sent again or opened later.
  const KEEP_DIR = 'LMM Playlist Helper';

  // Writes a big Blob (or lazy source) a few MB at a time, so the phone never holds the whole pack in memory.
  async function writeBig(where, name, blob, onProgress) {
    const STEP = 3 * 1024 * 1024;   // a multiple of 3, so each piece is whole base64
    let uri = '';
    for (let off = 0; off === 0 || off < blob.size; off += STEP) {
      const piece = blob.lazy ? new Blob([await blob.read(off, Math.min(off + STEP, blob.size))]) : blob.slice(off, off + STEP);
      const data = await base64Of(piece);
      if (off === 0) uri = (await P.Filesystem.writeFile({ path: name, data, directory: where, recursive: true })).uri;
      else await P.Filesystem.appendFile({ path: name, data, directory: where });
      if (onProgress) onProgress(Math.min(off + STEP, blob.size), blob.size);
      if (blob.size <= STEP) break;
    }
    return uri;
  }

  // Text files written and read a piece at a time (0.9.0). Everything this page hands the phone goes through one
  // bridge as a single message; a save of a long list with every cover in it was one message of 17 MB or more, and
  // reading a big file back came the same way. Pieces of half a megabyte keep the page's memory low.
  const TEXT_STEP = 512 * 1024;
  async function writeTextPieces(directory, path, pieces) {
    let buf = '';
    let started = false;
    let uri = '';
    const flush = async () => {
      const data = buf;
      buf = '';
      if (!started) {
        started = true;
        uri = (await P.Filesystem.writeFile({ path, data, directory, encoding: 'utf8', recursive: true })).uri;
      } else if (data) {
        await P.Filesystem.appendFile({ path, data, directory, encoding: 'utf8' });
      }
    };
    for (const piece of pieces) {
      const str = String(piece);
      for (let i = 0; i < str.length;) {
        let j = Math.min(str.length, i + TEXT_STEP - buf.length);
        // never split a character that takes two code units (an emoji in a song title)
        if (j < str.length && j > i) {
          const c = str.charCodeAt(j - 1);
          if (c >= 0xd800 && c <= 0xdbff) j--;
        }
        if (j <= i) j = Math.min(str.length, i + 2);
        buf += str.slice(i, j);
        i = j;
        if (buf.length >= TEXT_STEP - 1) await flush();
      }
    }
    if (buf || !started) await flush();
    return uri;
  }
  async function readTextFile(directory, path) {
    let size = -1;
    try {
      size = Number((await P.Filesystem.stat({ path, directory })).size);
    } catch (e) {
      size = -1;
    }
    if (!(size > TEXT_STEP)) return String((await P.Filesystem.readFile({ path, directory, encoding: 'utf8' })).data || '');
    const bytes = new Uint8Array(size);
    const STEP = 768 * 1024;   // a multiple of 3, so each piece is whole base64
    for (let off = 0; off < size; off += STEP) {
      const part = await readBytes(directory, path, off, Math.min(STEP, size - off));
      bytes.set(part, off);
    }
    return new TextDecoder('utf-8').decode(bytes);
  }
  // A finished file takes the old one's place without a moment when neither is whole: the old one is kept as
  // "<name>.old" until the new one is in place (the app puts an .old file back at start if it was cut off there).
  async function swapIn(directory, tmp, final) {
    const old = `${final}.old`;
    let had = false;
    try {
      await P.Filesystem.stat({ path: final, directory });
      had = true;
    } catch (e) {
      had = false;
    }
    if (had) {
      await P.Filesystem.deleteFile({ path: old, directory }).catch(() => {});
      await P.Filesystem.rename({ from: final, to: old, directory, toDirectory: directory });
    }
    try {
      await P.Filesystem.rename({ from: tmp, to: final, directory, toDirectory: directory });
    } catch (e) {
      if (had) await P.Filesystem.rename({ from: old, to: final, directory, toDirectory: directory }).catch(() => {});
      throw e;
    }
    if (had) await P.Filesystem.deleteFile({ path: old, directory }).catch(() => {});
  }

  // ---------- big file work done by the app itself, not this page (0.7.5) ----------
  // Android slows this page right down, or stops it, while the screen is off or another app is in front, and
  // everything the page writes has to pass through as text. So saving a pack, and copying songs out of a pack,
  // are handed to the app's own code (BackgroundWorkPlugin.java), which keeps going on its own and moves the
  // progress notification itself. The page only plans the work and tidies up after it.
  const BW = P.BackgroundWork || null;
  const hasNative = (m) => !!(BW && P.Filesystem && typeof BW[m] === 'function');
  const notThere = (e) => !!e && (e.code === 'UNIMPLEMENTED' || /not implemented/i.test(String(e.message || e)));
  const fileWatch = new Set();
  if (BW && typeof BW.addListener === 'function') {
    try {
      const h = BW.addListener('fileProgress', (e) => { for (const w of fileWatch) w(Number(e.done) || 0, Number(e.total) || 0); });
      if (h && h.catch) h.catch(() => {});
    } catch (e) { /* no progress from the app's own code: the popup just waits */ }
  }
  async function nativeJob(method, args, onProgress) {
    if (onProgress) fileWatch.add(onProgress);
    try {
      return await BW[method](args);
    } finally {
      if (onProgress) fileWatch.delete(onProgress);
    }
  }
  // What the app's own code says went wrong, in words for the person.
  function nativeError(e, what) {
    const m = String((e && e.message) || e || '');
    if (e && e.code === 'NOSPACE') {
      // (the app's own code says how much it needed and how much was free, when it checked before starting)
      const need = /needs (\d+) bytes, (\d+) free/.exec(m);
      if (need) return new Error(`There isn't enough space on the phone for ${what}: it needs ${Pack.sizeText(Number(need[1]))} and ${Pack.sizeText(Number(need[2]))} is free. Free some space, then try again. Nothing you saved before was changed.`);
      return new Error(`The phone ran out of space while ${what}. Free some space, then try again.`);
    }
    if (e && e.code === 'STOPPED') return new Error(`It stopped before ${what} was finished. Nothing you saved before was changed, so try again.`);
    return new Error(m.replace(/^READ:[^:]*:/, '') || `Something went wrong while ${what}`);
  }

  // A file the phone's own picker gave (a content:// address), read through the app's own code. It behaves like
  // a Blob for what the pack reader needs (size, slice, arrayBuffer, text); nothing is read until asked.
  // Small reads (a pack's table of contents, its covers) come from one bigger read kept for a moment.
  const uriWindow = { uri: '', start: 0, bytes: null };
  async function readUri(info, at, n) {
    const WIN = 2 * 1024 * 1024;
    const w = uriWindow;
    if (n <= 256 * 1024) {
      if (!(w.uri === info.uri && w.bytes && at >= w.start && at + n <= w.start + w.bytes.length)) {
        const len = Math.min(WIN, Number(info.size) - at);
        const r = await BW.readPart({ uri: info.uri, offset: at, length: len });
        Object.assign(w, { uri: info.uri, start: at, bytes: Pack.b64ToBytes(r.data || '') });
      }
      return w.bytes.subarray(at - w.start, at - w.start + n);
    }
    const r = await BW.readPart({ uri: info.uri, offset: at, length: n });
    return Pack.b64ToBytes(r.data || '');
  }

  function uriFile(info, from = 0, to = Number(info.size)) {
    const size = Math.max(0, to - from);
    return {
      uri: info.uri, name: info.name || '', type: info.type || '', size, start: from,
      slice(a = 0, b = size) {
        const at = (v) => Math.min(size, Math.max(0, v < 0 ? size + v : v));
        const aa = at(a);
        return uriFile(info, from + aa, from + Math.max(aa, at(b)));
      },
      async bytes() {
        const out = new Uint8Array(size);
        const STEP = 6 * 1024 * 1024;
        for (let off = 0; off < size; off += STEP) {
          const n = Math.min(STEP, size - off);
          const b = await readUri(info, from + off, n);
          if (b.length !== n) throw new Error('The file is shorter than the phone said');
          out.set(b, off);
        }
        return out;
      },
      async arrayBuffer() {
        return (await this.bytes()).buffer;
      },
      async text() {
        return new TextDecoder('utf-8').decode(await this.bytes());
      },
    };
  }


  // ---------- songs kept on the phone ----------
  // Android may close the app in the background (say, while you look something up in another app) and reload it
  // when you come back. A picked song is only a link the phone gave the app for this run, so after a reload it
  // would be gone. So every song the phone has for the mixtape lives in one of two places:
  //   - a copy in the app's private storage, while you work (songs you add, songs from a pack saved elsewhere);
  //   - inside the pack you saved with "Save pack", in Documents/LMM Playlist Helper. Once a pack is saved, its
  //     songs are played and packed again straight from it, and the private copies are deleted, so the app
  //     keeps nothing beyond the pack you saved.
  // A pack the app saved itself opens with no copies at all. Copies that no song on the list uses any more are
  // deleted when a pack is saved and when the app starts.
  const KEPT_KEY = 'lmmh-kept-songs';
  const KEPT_DIR = 'songs';
  const keepQueue = [];
  let keeping = false;
  let keepTotal = 0;
  let keepDone = 0;
  let keepSkipped = false;
  let keepClips = false;   // a video clip is among the files being kept
  let keepPaused = false;  // Save pack reads the same files: copies wait until it's done
  let keepWatch = null;    // the popup following the copies, if any
  let keepNow = '';        // the file being copied right now

  // Where each song's file is (the "kept index"). Since 0.7.8 it's kept in a file in the app's own storage, written
  // straight away, and in the browser's storage only as a second copy. The browser's storage can lose its latest
  // changes when Android closes the app in the background (it writes them out later, and slower still when it's
  // busy), so songs could go back to having no file after switching apps.
  const KEPT_FILE = 'kept-songs.json';
  let keptCache = null;
  let keptSaved = 0;   // when the file was last written (for the message when a song can't play)
  function readLocalIndex() {
    try {
      const v = JSON.parse(localStorage.getItem(KEPT_KEY) || '{}');
      return v && typeof v === 'object' ? v : {};
    } catch (e) {
      return {};
    }
  }
  function keptIndex() {
    if (!keptCache) keptCache = readLocalIndex();
    return JSON.parse(JSON.stringify(keptCache));
  }
  let keptWrite = null;
  let keptWriteTimer = 0;
  function setKeptIndex(v) {
    keptCache = JSON.parse(JSON.stringify(v || {}));
    try {
      localStorage.setItem(KEPT_KEY, JSON.stringify(keptCache));
    } catch (e) { /* the file has it */ }
    clearTimeout(keptWriteTimer);
    keptWriteTimer = setTimeout(() => { flushKept().catch(() => {}); }, 150);
  }
  async function flushKept() {
    clearTimeout(keptWriteTimer);
    if (!P.Filesystem || !keptCache) return;
    while (keptWrite) await keptWrite.catch(() => {});
    const text = JSON.stringify({ saved: Date.now(), index: keptCache });
    keptWrite = (async () => {
      await P.Filesystem.writeFile({ path: `${KEPT_FILE}.saving`, data: text, directory: 'DATA', encoding: 'utf8', recursive: true });
      await P.Filesystem.deleteFile({ path: KEPT_FILE, directory: 'DATA' }).catch(() => {});
      await P.Filesystem.rename({ from: `${KEPT_FILE}.saving`, to: KEPT_FILE, directory: 'DATA', toDirectory: 'DATA' });
      keptSaved = Date.now();
    })();
    try {
      await keptWrite;
    } finally {
      keptWrite = null;
    }
  }
  // At start: the file and the browser's copy together (a song either one knows about is kept).
  const keptReady = (async () => {
    if (!P.Filesystem) return;
    const local = readLocalIndex();
    let fromFile = {};
    for (const f of [KEPT_FILE, `${KEPT_FILE}.saving`]) {
      try {
        const r = await P.Filesystem.readFile({ path: f, directory: 'DATA', encoding: 'utf8' });
        const v = JSON.parse(String(r.data));
        if (v && v.index && typeof v.index === 'object') {
          fromFile = v.index;
          keptSaved = Number(v.saved) || 0;
          break;
        }
      } catch (e) { /* not there yet */ }
    }
    const merged = { ...local, ...fromFile };
    keptCache = merged;
    if (Object.keys(merged).length !== Object.keys(fromFile).length) await flushKept().catch(() => {});
  })().catch(() => {});
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushKept().catch(() => {});
  });

  // Packs opened with Android's own picker, remembered (with the phone's lasting permission to read them), so
  // songs can be found again in them wherever they are kept, not only in Documents/LMM Playlist Helper.
  const OPENED_FILE = 'packs-opened.json';
  let openedCache = null;
  async function openedPacks() {
    if (openedCache) return openedCache;
    openedCache = [];
    try {
      const r = await P.Filesystem.readFile({ path: OPENED_FILE, directory: 'DATA', encoding: 'utf8' });
      const v = JSON.parse(String(r.data));
      if (Array.isArray(v)) openedCache = v.filter((x) => x && x.uri);
    } catch (e) { /* none yet */ }
    return openedCache;
  }
  async function rememberOpened(f) {
    if (!f || !f.uri || !P.Filesystem) return;
    const list = (await openedPacks()).filter((x) => x.uri !== f.uri);
    list.unshift({ uri: f.uri, name: f.name || '', size: f.size, at: Date.now() });
    openedCache = list.slice(0, 20);
    await P.Filesystem.writeFile({ path: OPENED_FILE, data: JSON.stringify(openedCache), directory: 'DATA', encoding: 'utf8', recursive: true }).catch(() => {});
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

  // Part of a file in the phone's storage, as bytes.
  async function readBytes(directory, path, offset, length) {
    const r = await P.Filesystem.readFile({ path, directory, offset, length });
    const data = typeof r.data === 'string' ? r.data : await base64Of(r.data);
    const bytes = Pack.b64ToBytes(data);
    if (bytes.length !== length) throw new Error('A song file on this phone is shorter than expected');
    return bytes;
  }

  const delCopy = (path) => P.Filesystem.deleteFile({ path, directory: 'DATA' }).catch(() => {});

  function keepSong(key, file, name) {
    if (!(P.Filesystem && Cap && Cap.convertFileSrc)) return;
    const have = keptIndex()[key];
    if (have && have.size === file.size) return;   // a copy, or the saved pack, has it already
    if (keepQueue.some((q) => q.key === key)) return;
    keepQueue.push({ key, file, name: name || file.name || '' });
    keepTotal++;
    if (String(key).startsWith('clip')) keepClips = true;
    if (!keeping) runKeepQueue();
  }

  async function runKeepQueue() {
    keeping = true;
    let lastNote = 0;
    const job = Bg.begin('Copying songs into the app', 'So they keep playing after you switch apps');
    const failedNames = [];
    while (keepQueue.length) {
      while (keepPaused) await new Promise((r) => setTimeout(r, 300));
      if (!keepQueue.length) break;
      keepNow = keepQueue[0].name;
      if (keepWatch) keepWatch(keepDone, keepTotal, keepNow);
      if (!Bg.others(job)) Bg.progress(job, (keepDone / Math.max(keepTotal, 1)) * 100, `Copying song ${keepDone + 1} of ${keepTotal}: ${keepNow}`);
      const { key, file, name } = keepQueue.shift();
      const path = keptName(key, name);
      try {
        if (!(keptIndex()[key] && keptIndex()[key].pack)) {
          let uri = '';
          if (file && file.uri && typeof file.bytes === 'function' && hasNative('copyParts')) {
            // a file Android's picker gave: copied by the app's own code, straight from the phone
            const r = await nativeJob('copyParts', { uri: file.uri, items: [{ offset: 0, length: file.size, directory: 'DATA', path }], note: 'Copying songs into the app' });
            uri = (r && r.uris && r.uris[0]) || '';
          } else uri = await writeBig('DATA', path, file);
          const idx = keptIndex();
          if (idx[key] && idx[key].pack) await delCopy(path);   // saved into a pack meanwhile: no copy needed
          else {
            idx[key] = { path, uri, name, size: file.size, type: file.type || '' };
            setKeptIndex(idx);
          }
        }
      } catch (e) {
        await delCopy(path);
        const kind = String(key).startsWith('clip') ? 'video clip' : 'song';
        note(`Couldn't keep a copy of the ${kind} "${name || 'with no name'}" (a local file on the phone): ${String(Pr.plain(e, 'phone')).replace(/\.$/, '')}. It plays only until the app is closed, and may be left out of the pack. ${/space/.test(Pr.plain(e, 'phone')) ? 'Free some space, then add it again.' : 'Add it again from the phone, or take it off the list.'}`, 'err');
        keepSkipped = true;
        failedNames.push(name || 'a file with no name');
      }
      keepDone++;
      if (keepTotal > 3 && (Date.now() - lastNote > 4000 || !keepQueue.length)) {
        lastNote = Date.now();
        note(keepQueue.length
          ? `Keeping the song files on this phone so they still play after you switch apps: ${keepDone} of ${keepTotal}`
          : `Kept ${keepDone} file${keepDone === 1 ? '' : 's'} on this phone until you save a pack, so the songs${keepClips ? ' and clips' : ''} play even after the app is closed.`, keepQueue.length ? '' : 'good');
      }
    }
    keepNow = '';
    const copied = keepDone - failedNames.length;
    if (keepWatch) keepWatch(keepDone, keepTotal, '');
    // Its own notification only when the copying went on by itself ("Keep working", or after adding songs).
    if (Bg.others(job)) job.told = true;   // the job that's waiting on the copies says how it went
    Bg.end(job, failedNames.length ? `${failedNames.length} song file${failedNames.length === 1 ? " couldn't" : "s couldn't"} be copied` : 'Songs copied into the app',
      failedNames.length
        ? `Couldn't copy ${failedNames.slice(0, 3).map((n) => `"${n}" (a local file on the phone)`).join(', ')}${failedNames.length > 3 ? ` and ${failedNames.length - 3} more` : ''}. Open the app to see why and what to do.${copied ? ` ${copied} other${copied === 1 ? '' : 's'} copied fine.` : ''}`
        : `${copied} song file${copied === 1 ? ' is' : 's are'} copied, so ${copied === 1 ? 'it keeps' : 'they keep'} playing after you switch apps.`,
      failedNames.length > 0);
    keepTotal = 0;
    keepDone = 0;
    keepSkipped = false;
    keepClips = false;
    keeping = false;
  }

  // Waits for the copies being made, showing them in the popup. Closing the popup ("Keep working") lets them go
  // on in the background.
  function waitForCopies(prog) {
    return new Promise((resolve) => {
      if (!keeping && !keepQueue.length) return resolve();
      keepWatch = (done, total, name) => {
        prog.set(done, total, name ? `Copying song ${Math.min(done + 1, total)} of ${total}: ${name}` : '');
        if (!name && done >= total) {
          keepWatch = null;
          resolve();
        }
      };
      if (keepNow) keepWatch(keepDone, keepTotal, keepNow);
      prog.onHide = () => {
        keepWatch = null;
        resolve();
      };
    });
  }

  // Remembers a song file for this run and keeps a copy for later runs.
  function remember(key, file, name) {
    picked.set(key, file);
    keepSong(key, file, name);
  }

  // A kept song as a lazy source (see shared/songpack.js), read a few MB at a time when it's used.
  function keptSource(key) {
    const k = keptIndex()[key];
    if (!k || !P.Filesystem) return null;
    const base = { lazy: true, size: k.size, type: k.type || '', name: k.name || '' };
    // (where: the file and the place in it, for the app's own code to read it directly)
    if (k.spans) {
      const spans = keptSpans(k);
      return { ...base, where: { spans }, read: (a, b) => readSpans(spans, a, Math.min(b, k.size)) };
    }
    if (k.pack) return { ...base, where: { directory: 'DOCUMENTS', path: k.pack, offset: k.start }, read: (a, b) => readBytes('DOCUMENTS', k.pack, k.start + a, Math.min(b, k.size) - a) };
    return { ...base, where: { directory: 'DATA', path: k.path, offset: 0 }, read: (a, b) => readBytes('DATA', k.path, a, Math.min(b, k.size) - a) };
  }

  // Something the player can play for a kept song. A private copy streams from the app's storage. A song or clip
  // inside a saved pack is copied out of the pack by the app's own code into a playing file (a few seconds for a
  // big music video; it used to be read through this page into memory, which took far longer and could fail on a
  // big video), and that file plays and seeks like any other. The last few stay, so a song and its video, or the
  // box and the list's preview, don't take each other's file away.
  const PLAY_DIR = 'playing';
  const playFiles = new Map();   // key -> { url, path, at }
  const packPreviewUrl = {};   // (only without the app's own copying: read through the page, one per slot)
  async function keptPlayable(key, slot = 'song') {
    const k = keptIndex()[key];
    if (!k) return null;
    if (!k.pack) return k.uri && Cap && Cap.convertFileSrc ? Cap.convertFileSrc(k.uri) : null;
    const have = playFiles.get(key);
    if (have) {
      have.at = Date.now();
      return have.url;
    }
    const gone = () => new Error(`This song was in the pack ${k.pack.split('/').pop()}, but the pack isn't there any more (or was changed). Open a pack with this song, or add the song again from the phone.`);
    if (hasNative('copyParts') && Cap && Cap.convertFileSrc) {
      let packUri = '';
      try {
        packUri = (await P.Filesystem.getUri({ path: k.pack, directory: 'DOCUMENTS' })).uri;
      } catch (e) {
        throw gone();
      }
      const ext = (/\.[A-Za-z0-9]{1,5}$/.exec(k.name || '') || [''])[0].toLowerCase();
      const path = `${PLAY_DIR}/${String(key).replace(/[^\w.-]/g, '_').slice(0, 60)}${ext}`;
      let r;
      try {
        if (k.spans && hasNative('joinParts')) {
          // in pieces, in several parts of the pack: joined into one playing file
          const j = await nativeJob('joinParts', { items: keptSpans(k), out: { directory: 'CACHE', path }, note: 'Getting the song ready to play' });
          r = { uris: [j.uri] };
        } else r = await nativeJob('copyParts', { uri: packUri, items: [{ offset: k.start, length: k.size, directory: 'CACHE', path }], note: 'Getting the song ready to play' });
      } catch (e) {
        if (e && e.code === 'NOSPACE') throw new Error(`There isn't space on the phone to play this from its pack (it needs ${Pack.sizeText ? Pack.sizeText(k.size) : `${Math.round(k.size / 1e6)} MB`}). Free some space and try again.`);
        throw gone();
      }
      const uri = r && r.uris && r.uris[0];
      if (uri) {
        playFiles.set(key, { url: Cap.convertFileSrc(uri), path, at: Date.now() });
        // keep the 3 most recent: anything older is deleted
        const old = [...playFiles.entries()].sort((a, b) => b[1].at - a[1].at).slice(3);
        for (const [ok, ov] of old) {
          playFiles.delete(ok);
          P.Filesystem.deleteFile({ path: ov.path, directory: 'CACHE' }).catch(() => {});
        }
        return playFiles.get(key).url;
      }
    }
    const src = keptSource(key);
    const parts = [];
    const STEP = 3 * 1024 * 1024;
    try {
      for (let off = 0; off < src.size; off += STEP) parts.push(await src.read(off, Math.min(off + STEP, src.size)));
    } catch (e) {
      throw gone();
    }
    // (not taken away while something may still be playing it: replaced only by another file for the same slot)
    if (packPreviewUrl[slot] && packPreviewUrl[slot].key !== key) URL.revokeObjectURL(packPreviewUrl[slot].url);
    packPreviewUrl[slot] = { key, url: URL.createObjectURL(new Blob(parts, { type: k.type || '' })) };
    return packPreviewUrl[slot].url;
  }
  // what a kept file is, for a message when it won't play
  function fileFacts(key) {
    const k = keptIndex()[key] || {};
    return { name: k.name || '', size: Number(k.size) || 0, type: k.type || '', fromPack: !!k.pack };
  }
  // playing files left from last time
  async function clearPlayFiles() {
    try {
      await P.Filesystem.rmdir({ path: PLAY_DIR, directory: 'CACHE', recursive: true });
    } catch (e) { /* none */ }
  }

  // Every song file the phone has: picked this run, or kept (read only when the pack is built).
  // A kept copy (or the saved pack) comes first: it was readable when it was made, while the file the phone
  // picked can stop being readable later (moved, edited, or in a cloud app that took back access). The picked
  // file is used when no copy is ready yet.
  function allFiles(tracks) {
    const out = new Map();
    for (const k of usedKeys(tracks)) {
      const src = keptSource(k);
      if (src) out.set(k, src);
      else if (picked.has(k)) out.set(k, picked.get(k));
    }
    return out;
  }

  // The keys of every file the list needs on the phone: its own songs, and the video clips picked for songs.
  function usedKeys(tracks) {
    const keys = new Set();
    for (const t of tracks || []) {
      if (t.source === 'device' || t.source === 'lmm') keys.add(Pack.key(t));
      if (t.visual === '@clip' && t.clip && t.clip.filename) keys.add(Pack.clipKey(t));
    }
    return keys;
  }

  // After a pack is saved in Documents: its songs are played from it from now on, and their copies are deleted.
  // rels, sizes: the pack's file (or each of its parts) in Documents and its size.
  async function adoptPack(rels, sizes, places) {
    if (!Array.isArray(rels)) rels = [rels];
    if (!Array.isArray(sizes)) sizes = [sizes];
    const idx = keptIndex();
    const drop = [];
    for (const [key, at] of places) {
      const was = idx[key];
      if (was && was.path) drop.push(was.path);
      idx[key] = keptFromPlace(at, rels, sizes, (was && was.name) || '', (was && was.type) || '');
      picked.delete(key);   // a picked file may be a slice of a pack that was just replaced
      const q = keepQueue.findIndex((x) => x.key === key);
      if (q >= 0) keepQueue.splice(q, 1);
    }
    setKeptIndex(idx);
    for (const p of drop) await delCopy(p);
    return drop.length;
  }

  // ---------- packs in parts (0.9.1) ----------
  // A pack over 4 GB comes in parts ("Mix.lmmpack", "Mix.part2.lmmpack"…, see shared/songpack.js). A song can sit in
  // any part, and a file too big for one part sits in pieces in several: the app then notes each piece's place
  // ("spans") and reads them one after another.
  // A pack file in Documents/LMM Playlist Helper, read like a file Android's picker gave.
  function docFile(rel, size, from = 0, to = size) {
    const n = to - from;
    return {
      rel, name: rel.split('/').pop(), size: n, start: from,
      slice(a = 0, b = n) {
        const at = (v) => Math.min(n, Math.max(0, v < 0 ? n + v : v));
        const aa = at(a);
        return docFile(rel, size, from + aa, from + Math.max(aa, at(b)));
      },
      async bytes() {
        return n ? readBytes('DOCUMENTS', rel, from, n) : new Uint8Array(0);
      },
      async arrayBuffer() {
        return (await this.bytes()).buffer;
      },
      async text() {
        return new TextDecoder('utf-8').decode(await this.bytes());
      },
    };
  }
  // A pack file's table of contents and what its pack-parts.json says (null for an ordinary one-file pack).
  async function readPackPart(file) {
    const entries = await Pack.readZip(file);
    const m = entries.find((e) => e.name === Pack.PARTS_ENTRY);
    let manifest = null;
    if (m && m.size <= 64 * 1024) {
      const b = new Uint8Array(await m.blob.arrayBuffer());
      if (Pack.crcUpdate(0, b) === m.crc) manifest = Pack.readPartsText(new TextDecoder('utf-8').decode(b));
    }
    return { file, entries, manifest, label: file.name || 'a file' };
  }
  // Every part of the pack `first` belongs to: from the files picked with it, then the app's own packs in Documents,
  // then packs opened before. Throws an error that names a part that's missing or from another pack.
  async function packSet(first, others = []) {
    const m = first.manifest;
    if (!m || m.parts === 1) return { ...Pack.joinParts([first]), parts: [first] };
    const base = Pack.partOfName(first.file.name).base || m.base;
    const nameOf = (k) => Pack.partFileName(base, k);
    const have = new Map([[m.part, first]]);
    const strangers = [];
    for (const o of others) {
      if (o.manifest && o.manifest.id === m.id) {
        if (!have.has(o.manifest.part)) have.set(o.manifest.part, o);
      } else strangers.push(o);
    }
    const lost = () => { const l = []; for (let k = 1; k <= m.parts; k++) if (!have.has(k)) l.push(k); return l; };
    // the app's own packs
    if (lost().length && P.Filesystem) {
      for (const k of lost()) {
        for (const b of [...new Set([base, m.base])]) {
          if (have.has(k)) break;
          const rel = `${KEEP_DIR}/${Pack.partFileName(b, k)}`;
          try {
            const st = await P.Filesystem.stat({ path: rel, directory: 'DOCUMENTS' });
            const info = await readPackPart(docFile(rel, Number(st.size)));
            if (info.manifest && info.manifest.id === m.id && info.manifest.part === k) have.set(k, info);
          } catch (e) { /* not there */ }
        }
      }
    }
    // packs opened before with Android's picker (if Android still lets the app read them)
    if (lost().length && hasNative('readPart')) {
      for (const o of await openedPacks()) {
        if (!lost().length) break;
        if (have.has(Pack.partOfName(o.name).part) || [...have.values()].some((x) => x.file.uri === o.uri)) continue;
        try {
          const info = await readPackPart(uriFile({ uri: o.uri, name: o.name, size: Number(o.size) }));
          if (info.manifest && info.manifest.id === m.id && !have.has(info.manifest.part)) have.set(info.manifest.part, info);
        } catch (e) { /* gone, or no longer readable */ }
      }
    }
    const missing = lost();
    if (missing.length) {
      const e = new Error(`This pack comes in ${m.parts} parts, and ${missing.length === 1 ? 'part' : 'parts'} ${missing.join(', ')} (${missing.map(nameOf).join(', ')}) ${missing.length === 1 ? "wasn't" : "weren't"} picked.`
        + (strangers.length ? ` ${strangers.map((x) => `${x.label} is from another pack (or another save of this one), so it doesn't go with it.`).join(' ')}` : '')
        + ` Press "Open session" again and pick ${m.parts === 2 ? 'both parts' : `all ${m.parts} parts`} together: in the file picker, touch and hold one part, then tap the others.`);
      e.plain = true;
      e.missingParts = missing.map(nameOf);
      throw e;
    }
    const parts = [...have.entries()].sort((a, b) => a[0] - b[0]).map(([, x]) => x);
    return { ...Pack.joinParts(parts, nameOf), parts };
  }
  // Where a file sits in a pack in parts, as the app notes it: { part, start, size } or { size, spans }.
  function placeOf(pf) {
    if (pf.pieces.length === 1) return { part: pf.pieces[0].part - 1, start: pf.pieces[0].entry.start, size: pf.size };
    return { size: pf.size, spans: pf.pieces.map((p) => ({ part: p.part - 1, start: p.entry.start, size: p.entry.size })) };
  }
  // The note for a song that plays from a saved pack (its part, or its pieces in several parts).
  function keptFromPlace(at, rels, sizes, name, type) {
    if (at.spans) {
      const spans = at.spans.map((x) => ({ pack: rels[x.part], packSize: sizes[x.part], start: x.start, size: x.size }));
      return { pack: spans[0].pack, packSize: spans[0].packSize, start: spans[0].start, size: at.size, spans, name: name || '', type: type || '' };
    }
    const k = at.part || 0;
    return { pack: rels[k], packSize: sizes[k], start: at.start, size: at.size, name: name || '', type: type || '' };
  }
  // A kept song's places in the app's storage: [{ directory, path, offset, length }].
  function keptSpans(k) {
    if (k.spans) return k.spans.map((x) => ({ directory: 'DOCUMENTS', path: x.pack, offset: x.start, length: x.size }));
    if (k.pack) return [{ directory: 'DOCUMENTS', path: k.pack, offset: k.start, length: k.size }];
    return [{ directory: 'DATA', path: k.path, offset: 0, length: k.size }];
  }
  async function readSpans(spans, a, b) {
    const parts = [];
    for (const x of Pack.cutSpans(spans, a, b)) parts.push(await readBytes(x.directory, x.path, x.offset, x.length));
    if (parts.length === 1) return parts[0];
    const out = new Uint8Array(parts.reduce((n, x) => n + x.length, 0));
    let at = 0;
    for (const x of parts) {
      out.set(x, at);
      at += x.length;
    }
    return out;
  }

  // The app's own song list, once it has loaded it (see useList).
  let listNow = null;

  // ---------- finding songs again in the packs saved here ----------
  // A song the app has no file for, though a pack in Documents/LMM Playlist Helper holds it (say the app forgot it,
  // as 0.7.4 to 0.7.6 could after switching apps): its place in that pack is looked up and it plays from there again.
  // Only each pack's table of contents and playlist are read.
  // read(at, n) gives n bytes from `at` of the pack (a pack in Documents, or one Android's picker gave).
  async function packContents(read, size) {
    const tail = await read(size - 22, 22);
    const ev = new DataView(tail.buffer, tail.byteOffset, 22);
    if (ev.getUint32(0, true) !== 0x06054b50) return null;
    const count = ev.getUint16(10, true);
    const cdSize = ev.getUint32(12, true);
    const cdOff = ev.getUint32(16, true);
    if (cdOff + cdSize + 22 !== size) return null;
    const cd = await read(cdOff, cdSize);
    const v = new DataView(cd.buffer, cd.byteOffset, cd.length);
    const dec = new TextDecoder('utf-8');
    const entries = new Map();
    let p = 0;
    for (let i = 0; i < count && p + 46 <= cd.length; i++) {
      if (v.getUint32(p, true) !== 0x02014b50) return null;
      const method = v.getUint16(p + 10, true);
      const crc = v.getUint32(p + 16, true);
      const len = v.getUint32(p + 24, true);
      const nlen = v.getUint16(p + 28, true);
      const xlen = v.getUint16(p + 30, true);
      const clen = v.getUint16(p + 32, true);
      const at = v.getUint32(p + 42, true);
      const name = dec.decode(cd.subarray(p + 46, p + 46 + nlen));
      if (method === 0) entries.set(name, { at, len, crc });
      p += 46 + nlen + xlen + clen;
    }
    // where an entry's bytes start: past its own header, whose name and extra lengths can differ from the table's
    const start = async (e) => {
      const h = await read(e.at, 30);
      const hv = new DataView(h.buffer, h.byteOffset, 30);
      if (hv.getUint32(0, true) !== 0x04034b50) throw new Error('not a pack entry');
      return e.at + 30 + hv.getUint16(26, true) + hv.getUint16(28, true);
    };
    // a part of a pack in parts says which (0.9.1); only its part 1 has the playlist
    let manifest = null;
    const me = entries.get(Pack.PARTS_ENTRY);
    if (me && me.len <= 64 * 1024) {
      const b = await read(await start(me), me.len);
      if (Pack.crcUpdate(0, b) === me.crc) manifest = Pack.readPartsText(dec.decode(b));
    }
    const sess = [...entries.keys()].find((n) => n === Pack.SESSION_ENTRY || /(^|\/)[^/]+\.lmmhelper$/i.test(n));
    const se = sess && entries.get(sess);
    if (!se && manifest && manifest.part > 1) return { session: null, entries, start, prefix: '', manifest };
    if (!se || se.len > 64 * 1024 * 1024) return null;
    const bytes = await read(await start(se), se.len);
    if (Pack.crcUpdate(0, bytes) !== se.crc) return null;
    const prefix = sess.includes('/') ? sess.slice(0, sess.lastIndexOf('/') + 1) : '';
    return { session: S.parse(dec.decode(bytes)), entries, start, prefix, manifest };
  }

  // What the last search for lost songs found, for the message when a song still can't play.
  let lastSearch = { at: 0, looked: [] };

  let relinking = null;
  function relinkFromPacks(tracks) {
    if (relinking) return relinking.then(() => relinkFromPacks(tracks));
    relinking = (async () => {
      try {
        return await relinkNow(tracks);
      } finally {
        relinking = null;
      }
    })();
    return relinking;
  }
  const shortWhy = (e) => String((e && e.message) || e || 'unknown').replace(/^READ:[^:]*:/, '').slice(0, 90);
  async function relinkNow(tracks) {
    if (!P.Filesystem || !tracks) return 0;
    await keptReady;
    const idx = keptIndex();
    const want = new Set([...usedKeys(tracks)].filter((k) => !idx[k] && !picked.has(k) && !keepQueue.some((q) => q.key === k)));
    if (!want.size) return 0;
    const looked = [];
    // 1. packs saved in Documents/LMM Playlist Helper (songs play from them in place)
    let docs = [];
    try {
      const r = await P.Filesystem.readdir({ path: KEEP_DIR, directory: 'DOCUMENTS' });
      for (const f of r.files || []) {
        const name = typeof f === 'string' ? f : f.name;
        if (!/\.lmmpack$/i.test(name)) continue;
        const rel = `${KEEP_DIR}/${name}`;
        const st = await P.Filesystem.stat({ path: rel, directory: 'DOCUMENTS' }).catch((e) => ({ error: e }));
        if (st.error) looked.push({ name, where: 'docs', result: `Android wouldn't let the app read it (${shortWhy(st.error)})` });
        else docs.push({ rel, name, size: Number(st.size), mtime: Number(st.mtime) || 0 });
      }
    } catch (e) {
      looked.push({ name: 'Documents/LMM Playlist Helper', where: 'docs', result: `couldn't list it (${shortWhy(e)})` });
    }
    docs = docs.sort((a, b) => b.mtime - a.mtime).slice(0, 25);   // newest first
    // 2. packs opened before with Android's picker, wherever they are (their songs are copied into the app)
    const opened = hasNative('readPart') ? await openedPacks() : [];
    const sources = [
      ...docs.map((d) => ({ name: d.name, where: 'docs', size: d.size, rel: d.rel, read: (at, n) => readBytes('DOCUMENTS', d.rel, at, n) })),
      ...opened.map((o) => ({ name: o.name, where: 'opened', size: Number(o.size), uri: o.uri, read: (at, n) => readUri(o, at, n) })),
    ];
    let found = 0;
    const contents = new Map();   // src -> its table of contents (read once)
    const contentsOf = async (src) => {
      if (!contents.has(src)) contents.set(src, packContents(src.read, src.size).catch(() => null));
      return contents.get(src);
    };
    for (const src of sources) {
      if (!want.size) break;
      let c;
      try {
        c = await contentsOf(src);
        if (!c) throw new Error("it isn't a whole song pack");
      } catch (e) {
        looked.push({ name: src.name, where: src.where, result: src.where === 'opened' ? `couldn't read it (${shortWhy(e)})` : `couldn't read it (${shortWhy(e)})` });
        continue;
      }
      if (!c.session) {
        looked.push({ name: src.name, where: src.where, result: `part ${c.manifest.part} of a pack (looked in with its part 1)` });
        continue;
      }
      // a pack in parts: the others are found among the packs here by what they say they are
      const parts = [{ src, c }];
      if (c.manifest && c.manifest.parts > 1) {
        for (const other of sources) {
          if (other === src || parts.length >= c.manifest.parts) continue;
          if (other.where === 'docs' && !Pack.PART_FILE.test(other.name)) continue;
          const oc = await contentsOf(other);
          if (oc && oc.manifest && oc.manifest.id === c.manifest.id && !parts.some((x) => x.c.manifest.part === oc.manifest.part)) parts.push({ src: other, c: oc });
        }
        parts.sort((a, b) => a.c.manifest.part - b.c.manifest.part);
      }
      let files;
      try {
        files = Pack.joinParts(parts.map((x) => ({ manifest: x.c.manifest, label: x.src.name, entries: [...x.c.entries].map(([name, e]) => ({ name, size: e.len, e, x })) }))).files;
      } catch (e) {
        looked.push({ name: src.name, where: src.where, result: shortWhy(e) });
        continue;
      }
      const hits = [];
      for (const t of c.session.tracks || []) {
        const pairs = [];
        if (t.packed) pairs.push([Pack.key(t), t.packed, t.filename || '']);
        if (t.clip && t.clip.packed) pairs.push([Pack.clipKey(t), t.clip.packed, t.clip.filename || '']);
        for (const [k, entry, name] of pairs) {
          const pf = files.get(c.prefix + entry);
          if (!want.has(k) || !pf || hits.some((h) => h.k === k)) continue;
          try {
            const pieces = [];
            for (const p of pf.pieces) pieces.push({ src: p.entry.x.src, start: await p.entry.x.c.start(p.entry.e), size: p.entry.size });
            hits.push({ k, name, size: pf.size, pieces });
          } catch (err) { /* not readable here: look in the next pack */ }
        }
      }
      if (!hits.length) {
        looked.push({ name: src.name, where: src.where, result: 'not in it' });
        continue;
      }
      const fresh = keptIndex();
      const copies = [];
      for (const h of hits) {
        if (h.pieces.every((p) => p.src.rel)) {
          // in the app's own pack(s) in Documents: played from there
          const spans = h.pieces.map((p) => ({ pack: p.src.rel, packSize: p.src.size, start: p.start, size: p.size }));
          fresh[h.k] = { pack: spans[0].pack, packSize: spans[0].packSize, start: spans[0].start, size: h.size, name: h.name, type: '' };
          if (spans.length > 1) fresh[h.k].spans = spans;
        } else copies.push(h);
      }
      setKeptIndex(fresh);
      // a pack somewhere else: the songs are copied into the app, as when it was opened
      let failedCopy = '';
      for (const h of copies) {
        const path = keptName(h.k, h.name);
        try {
          let uri = '';
          if (h.pieces.length === 1 && h.pieces[0].src.uri) {
            const r = await nativeJob('copyParts', { uri: h.pieces[0].src.uri, items: [{ offset: h.pieces[0].start, length: h.size, directory: 'DATA', path }], note: 'Copying songs from a pack you opened before' });
            uri = (r.uris || [])[0] || '';
          } else {
            const items = h.pieces.map((p) => (p.src.uri ? { uri: p.src.uri, offset: p.start, length: p.size } : { directory: 'DOCUMENTS', path: p.src.rel, offset: p.start, length: p.size }));
            uri = (await nativeJob('joinParts', { items, out: { directory: 'DATA', path }, note: 'Copying songs from a pack you opened before' })).uri || '';
          }
          const f2 = keptIndex();
          f2[h.k] = { path, uri, name: h.name, size: h.size, type: '' };
          setKeptIndex(f2);
        } catch (e) {
          failedCopy = shortWhy(e);
          hits.splice(hits.indexOf(h), 1);
        }
      }
      if (failedCopy && !hits.length) {
        looked.push({ name: src.name, where: src.where, result: `has them, but copying failed (${failedCopy})` });
        continue;
      }
      for (const h of hits) want.delete(h.k);
      found += hits.length;
      looked.push({ name: src.name, where: src.where, result: `found ${hits.length}` });
    }
    await flushKept().catch(() => {});
    lastSearch = { at: Date.now(), looked };
    if (found) note(`Found ${found} file${found === 1 ? '' : 's'} (songs and clips) again in the packs on this phone, so ${found === 1 ? 'it plays' : 'they play'} again.`, 'good');
    return found;
  }

  // Why a song of the phone's own can't play, in a few plain words: what the app looked for, where, what it found.
  function whyNoFile(t) {
    const idx = keptCache || {};
    const n = Object.keys(idx).length;
    const saved = keptSaved ? new Date(keptSaved).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : 'never';
    const parts = [`The app has no note of where its file is (its list of song files has ${n} entr${n === 1 ? 'y' : 'ies'}, last saved ${saved}).`];
    const docs = lastSearch.looked.filter((l) => l.where === 'docs');
    const opened = lastSearch.looked.filter((l) => l.where === 'opened');
    const say = (l) => `${l.name}: ${l.result}`;
    parts.push(docs.length ? `In Documents/LMM Playlist Helper: ${docs.slice(0, 3).map(say).join('; ')}${docs.length > 3 ? `; and ${docs.length - 3} more` : ''}.` : 'No packs in Documents/LMM Playlist Helper.');
    parts.push(opened.length ? `Packs opened before: ${opened.slice(0, 3).map(say).join('; ')}${opened.length > 3 ? `; and ${opened.length - 3} more` : ''}.` : 'No packs opened before that the app remembers.');
    return parts.join(' ');
  }

  // The app hands over its song list once it has loaded it: the clean-up goes by it from then on, and songs the app
  // has no file for are looked for in the packs saved here.
  function useList(fn) {
    listNow = fn;
    if (P.Filesystem) relinkFromPacks(fn()).catch(() => {});
  }

  // Deletes copies (and forgets songs) that no song on the list uses. tracks: the list now, or the saved draft.
  async function pruneKept(tracks) {
    if (!P.Filesystem) return 0;
    await keptReady;
    if (keeping) {   // a copy is being made: look again later
      setTimeout(() => { pruneKept().catch(() => {}); }, 15000);
      return 0;
    }
    let used;
    try {
      // The list as the app has it now; before it has loaded, the auto-saved list (since 0.7.4 a long list with
      // covers is only in the auto save file, not the browser's storage: reading only the browser's storage found
      // no list there and forgot every song, which is what made songs stop playing after switching apps).
      if (!tracks && listNow) tracks = listNow();
      if (!tracks) {
        const txt = (await autoload().catch(() => '')) || localStorage.getItem('lmmh-draft');
        if (!txt) return 0;   // no list found anywhere: keep everything
        tracks = S.parse(txt).tracks;
      }
      used = usedKeys(tracks);
    } catch (e) {
      return 0;   // a draft that can't be read: keep everything
    }
    const idx = keptIndex();
    const keepPaths = new Set();
    for (const k of Object.keys(idx)) {
      if (used.has(k)) {
        if (idx[k].path) keepPaths.add(idx[k].path);
      } else delete idx[k];
    }
    setKeptIndex(idx);
    let n = 0;
    try {
      const list = await P.Filesystem.readdir({ path: KEPT_DIR, directory: 'DATA' });
      for (const f of list.files || []) {
        const name = typeof f === 'string' ? f : f.name;
        if (!keepPaths.has(`${KEPT_DIR}/${name}`)) {
          await delCopy(`${KEPT_DIR}/${name}`);
          n++;
        }
      }
    } catch (e) {
      // no songs folder yet
    }
    return n;
  }

  // A save of a pack in progress: noted before the new pack takes the old one's place, so that if the app is
  // closed at just that moment, the next start can still tell whether the songs now sit in the new pack.
  const PENDING_KEY = 'lmmh-pack-pending';
  let packWriting = false;   // a pack is being written right now (start-up tidying leaves it alone)

  async function finishCutShortSave() {
    let p = null;
    try {
      p = JSON.parse(localStorage.getItem(PENDING_KEY) || 'null');
    } catch (e) { /* unreadable: nothing to finish */ }
    if (!p || !p.rel || !Array.isArray(p.places)) {
      localStorage.removeItem(PENDING_KEY);
      return;
    }
    const rels = Array.isArray(p.rels) ? p.rels : [p.rel];
    const sizes = Array.isArray(p.sizes) ? p.sizes : [p.packSize];
    try {
      // Is each pack file in Documents the new one (its size, and the date stamp written into it), or still the old?
      let all = true;
      for (let i = 0; i < rels.length && all; i++) {
        const st = await P.Filesystem.stat({ path: rels[i], directory: 'DOCUMENTS' });
        if (Number(st.size) !== sizes[i]) {
          all = false;
          break;
        }
        const end = await readBytes('DOCUMENTS', rels[i], sizes[i] - 22, 22);
        const ev = new DataView(end.buffer, end.byteOffset, 22);
        const first = await readBytes('DOCUMENTS', rels[i], ev.getUint32(16, true) + 12, 4);
        const fv = new DataView(first.buffer, first.byteOffset, 4);
        all = ev.getUint32(0, true) === 0x06054b50 && fv.getUint16(0, true) === p.time && fv.getUint16(2, true) === p.date;
      }
      if (all) await adoptPack(rels, sizes, new Map(p.places));
    } catch (e) {
      // the old pack is still there as it was, and the songs still point into it
    }
    localStorage.removeItem(PENDING_KEY);
  }

  // At start-up: copies nothing uses, a pack shared from the app's cache last time, a save that was cut short.
  async function tidyUp() {
    if (packWriting || progressWriting) return;
    if (hasNative('tidyPacks')) await BW.tidyPacks({ directory: 'DOCUMENTS', path: KEEP_DIR }).catch(() => {});
    await finishCutShortSave();
    await pruneKept();
    await clearOldCachePacks();
    if (!playFiles.size) await clearPlayFiles();
    try {
      const list = await P.Filesystem.readdir({ path: KEEP_DIR, directory: 'DOCUMENTS' });
      for (const f of list.files || []) {
        const name = typeof f === 'string' ? f : f.name;
        if (/\.saving$/.test(name) && !packWriting) await P.Filesystem.deleteFile({ path: `${KEEP_DIR}/${name}`, directory: 'DOCUMENTS' }).catch(() => {});
      }
    } catch (e) {
      // no packs saved yet
    }
  }
  if (P.Filesystem) setTimeout(() => { tidyUp().catch(() => {}); }, 4000);

  // Is this picked pack one the app saved itself in Documents/LMM Playlist Helper? Then its songs can be played
  // from there, with no copies. Checked by name, size and the pack's last few KB.
  async function ownPack(f) {
    if (!P.Filesystem || !f.name) return '';
    const rel = `${KEEP_DIR}/${f.name}`;
    try {
      const st = await P.Filesystem.stat({ path: rel, directory: 'DOCUMENTS' });
      if (Number(st.size) !== f.size) return '';
      const n = Math.min(4096, f.size);
      const mine = await readBytes('DOCUMENTS', rel, f.size - n, n);
      const theirs = new Uint8Array(await f.slice(f.size - n).arrayBuffer());
      for (let i = 0; i < n; i++) if (mine[i] !== theirs[i]) return '';
      return rel;
    } catch (e) {
      return '';
    }
  }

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
      // Written beside the old pack first, then put in its place: the old pack may hold songs this one is
      // made from, and a save cut short never leaves a broken pack behind.
      const rel = `${KEEP_DIR}/${name}`;
      await writeBig('DOCUMENTS', `${rel}.saving`, blob, progress);
      await P.Filesystem.deleteFile({ path: rel, directory: 'DOCUMENTS' }).catch(() => {});
      await P.Filesystem.rename({ from: `${rel}.saving`, to: rel, directory: 'DOCUMENTS', toDirectory: 'DOCUMENTS' });
      const { uri } = await P.Filesystem.getUri({ path: rel, directory: 'DOCUMENTS' });
      return { uri, kept: `Documents/${rel}`, rel };
    } catch (e) {
      await P.Filesystem.deleteFile({ path: `${KEEP_DIR}/${name}.saving`, directory: 'DOCUMENTS' }).catch(() => {});
      if (e && e.plain) throw e;   // a song file couldn't be read: say which, rather than try elsewhere
      await clearOldCachePacks();
      const uri = await writeBig('CACHE', name, blob, progress);
      return { uri, kept: '' };
    }
  }

  // Is each song file the app keeps still there? (One look by the app's own code, instead of reading every file.)
  async function nativeMissing(files) {
    const srcs = [...files.values()].filter((f) => f && f.where);
    if (!srcs.length) return new Set();
    const checks = [];
    srcs.forEach((f, i) => {
      for (const x of f.where.spans || [{ directory: f.where.directory, path: f.where.path, offset: f.where.offset, length: f.size }]) {
        checks.push({ i, directory: x.directory, path: x.path, size: x.offset + x.length });
      }
    });
    const r = await BW.checkFiles({ files: checks.map(({ i, ...c }) => c) });
    return new Set((r.bad || []).map((j) => srcs[checks[Number(j)].i]));
  }
  function nativeCheck(src, bad) {
    if (!src.where) return Pack.probe(src);
    if (bad.has(src)) {
      const w = src.where.spans ? src.where.spans[0] : src.where;
      throw new Error(w.directory === 'DOCUMENTS'
        ? `The pack it was saved in (${src.where.spans ? `${src.where.spans.length} parts, starting with ` : ''}${w.path.split('/').pop()}) isn't on the phone any more, or was changed`
        : "The app's own copy of it is gone");
    }
    return Promise.resolve();
  }

  // Saves the planned pack with the app's own code. The few small parts (the playlist, covers, visuals) and any
  // song the app has no copy of yet go into one temporary file first; everything else is read where it is.
  // A pack in parts (0.9.1): every part is written first ("<part>.saving"), then all of them take the old ones'
  // place in one step, so a save cut short never leaves a mix of old and new parts.
  // Returns { uris, kept, rels, sizes, names } (rels only when it went into Documents).
  async function keepPackNative(name, res, onSave, onParts) {
    const plans = res.parts;
    const base = name.replace(/\.lmmpack$/i, '');
    const names = plans.map((p, i) => Pack.partFileName(base, i + 1));
    const TMP = 'pack-parts.tmp';
    const all = plans.flatMap((p) => p.entries);
    const loose = all.filter((e) => !e.blob.where);
    const at = new Map();
    let off = 0;
    const pieces = [];
    for (const e of loose) {
      at.set(e, off);
      off += e.blob.size;
      if (e.blob.lazy) pieces.push(new Blob([await e.blob.read(0, e.blob.size)]));
      else if (typeof e.blob.bytes === 'function' && !(e.blob instanceof Blob)) {
        // a file the picker gave that has no copy in the app yet
        if (e.blob.size > 64 * 1024 * 1024) {
          const err = e.track ? Pr.songError(e.track, e.clip ? 'read the video clip picked for' : 'read', new Error('it is still being copied into the app; wait a moment and save the pack again'), 'phone') : new Error(`${e.name} is still being copied into the app; wait a moment and save the pack again`);
          throw err;
        }
        pieces.push(new Blob([await e.blob.bytes()]));
      } else pieces.push(e.blob);
    }
    const listOf = (plan) => plan.entries.map((e) => {
      const w = e.blob.where;
      if (w && w.spans) return { name: e.name, segments: w.spans.map((x) => ({ directory: x.directory, path: x.path, offset: x.offset, length: x.length })) };
      if (w) return { name: e.name, directory: w.directory, path: w.path, offset: w.offset, length: e.blob.size };
      return { name: e.name, directory: 'CACHE', path: TMP, offset: at.get(e), length: e.blob.size };
    });
    const songOf = (entry) => {
      const e = all.find((x) => x.name === entry);
      return e && e.track ? e : null;
    };
    const readFailed = (err) => {
      const e = err && err.code === 'READ' && songOf(err.data && err.data.entry);
      if (!e) return null;
      const why = new Error(String(err.message || 'it could not be read'));
      return e.clip ? Pr.songError(e.track, 'read the video clip picked for', why, 'phone') : Pr.songError(e.track, 'read', why, 'phone');
    };
    // progress across every part
    const total = plans.reduce((n, p) => n + p.entries.reduce((m, e) => m + e.blob.size, 0), 0);
    let before = 0;
    const partProgress = onSave ? (done) => onSave(before + done, total) : null;
    const writeAll = async (directory, rels, stage) => {
      const out = [];
      before = 0;
      for (let i = 0; i < plans.length; i++) {
        const plan = plans[i];
        const note = plans.length > 1 ? `Saving "${names[i]}" (part ${i + 1} of ${plans.length})` : `Saving "${name}"`;
        // (need: this part and the ones after it, so a pack that won't fit is turned away before a byte is written)
        const need = plans.slice(i).reduce((n, p) => n + p.size, 0);
        const r = await nativeJob('writePack', { entries: listOf(plan), time: plan.time, date: plan.date, size: plan.size, need, out: { directory, path: rels[i] }, note, stage }, partProgress);
        out.push({ uri: r.uri, size: Number(r.size) });
        before += plan.entries.reduce((m, e) => m + e.blob.size, 0);
      }
      return out;
    };
    packWriting = true;
    try {
      try {
        await writeBig('CACHE', TMP, new Blob(pieces), onParts);
      } catch (e) {
        throw e && e.plain ? e : Pr.fileError(name, 'make the pack', e, 'phone');
      }
      const rels = names.map((n) => `${KEEP_DIR}/${n}`);
      let documents = true;
      try {
        const perm = await P.Filesystem.checkPermissions().catch(() => null);
        if (perm && perm.publicStorage && perm.publicStorage !== 'granted') {
          const asked = await P.Filesystem.requestPermissions().catch(() => null);
          if (!asked || asked.publicStorage !== 'granted') documents = false;
        }
      } catch (e) {
        documents = false;
      }
      if (documents) {
        const multi = plans.length > 1;
        localStorage.setItem(PENDING_KEY, JSON.stringify({ rel: rels[0], rels, packSize: plans[0].size, sizes: plans.map((p) => p.size), time: plans[0].time, date: plans[0].date, places: [...res.places] }));
        try {
          const got = await writeAll('DOCUMENTS', rels, multi);
          if (multi) await nativeJob('commitParts', { directory: 'DOCUMENTS', paths: rels });
          return { uris: got.map((g) => g.uri), kept: multi ? `Documents/${KEEP_DIR}` : `Documents/${rels[0]}`, rels, sizes: got.map((g) => g.size), names };
        } catch (e) {
          localStorage.removeItem(PENDING_KEY);   // the old pack (if any) is untouched
          for (const r of rels) P.Filesystem.deleteFile({ path: `${r}.saving`, directory: 'DOCUMENTS' }).catch(() => {});
          const song = readFailed(e);
          if (song) throw song;
          if (e && (e.code === 'NOSPACE' || e.code === 'STOPPED')) throw nativeError(e, 'saving the pack');
          // Documents wouldn't take it: the pack goes in the app's cache and is only shared
        }
      }
      await clearOldCachePacks();
      try {
        const got = await writeAll('CACHE', names, false);
        return { uris: got.map((g) => g.uri), kept: '', sizes: got.map((g) => g.size), names };
      } catch (e) {
        throw readFailed(e) || Pr.fileError(name, 'save', nativeError(e, 'saving the pack'), 'phone');
      }
    } finally {
      packWriting = false;
      P.Filesystem.deleteFile({ path: TMP, directory: 'CACHE' }).catch(() => {});
    }
  }

  // Free space: Android's own check happens as the pack is written (and says "out of space"); before that the app
  // asks for nothing, as the Filesystem plugin can't tell free space. Parts of an earlier, bigger save of the same
  // pack that this save doesn't have are removed once the new pack is in place.
  async function removeStaleParts(base, parts, id) {
    let n = 0;
    for (let k = Math.max(2, parts + 1); k <= 999; k++) {
      const rel = `${KEEP_DIR}/${Pack.partFileName(base, k)}`;
      let st;
      try {
        st = await P.Filesystem.stat({ path: rel, directory: 'DOCUMENTS' });
      } catch (e) {
        break;
      }
      try {
        const info = await readPackPart(docFile(rel, Number(st.size)));
        if (info.manifest && info.manifest.id !== id) {
          await P.Filesystem.deleteFile({ path: rel, directory: 'DOCUMENTS' });
          n++;
        }
      } catch (e) { /* not a part of a pack: left alone */ }
    }
    return n;
  }

  // "Save pack": the playlist and the phone's own song files, packed into one file, saved on the phone,
  // then handed to Android's share menu.
  async function sendToDesktop(session, say, progress) {
    keepPaused = true;
    try {
      const fresh = await newShadersForPack().catch(() => []);
      if (fresh.length && say) say(`The pack carries ${fresh.length} visual${fresh.length === 1 ? '' : 's'} you imported on this phone. The computer adds ${fresh.length === 1 ? 'it' : 'them'} to Lazy Mixtape Maker's library when it opens the pack.`);
      return await savePackNow({ ...session, newShaders: fresh }, say, progress);
    } finally {
      keepPaused = false;
    }
  }

  async function savePackNow(session, say, progress) {
    const log = say || (() => {});
    const prog = progress || NO_PROGRESS;
    const name = N.safeName(session.name || 'mixtape', 60) + Pack.EXT;
    const devices = session.tracks.filter((t) => t.source === 'device');
    let last = -1;
    const lib = await visualStore();
    const mb = (n) => (n / 1048576).toFixed(n < 1048576 * 10 ? 1 : 0);
    let res;
    // The app's own code writes the pack (see "big file work" above); the page only plans it.
    const native = !!(P.Filesystem && P.Share && hasNative('writePack'));
    // songs the app lost track of but a saved pack still holds go in too (and nothing is left out by mistake)
    if (P.Filesystem) await relinkFromPacks(session.tracks).catch(() => 0);
    // songs just added may still be being copied into the app: the pack waits for them (the app's own code reads
    // its copies; a file the picker gave can't be handed to it)
    if (native && (keeping || keepQueue.length)) {
      prog.step(0);
      const was = keepPaused;
      keepPaused = false;
      try {
        await waitForCopies(prog);
      } finally {
        keepPaused = was;
      }
    }
    const files = allFiles(session.tracks);
    let bad = new Set();
    if (native) {
      prog.step(0);
      bad = await nativeMissing(files).catch(() => new Set());
    }
    try {
      res = await Pack.pack(session, files, S, (done, total) => {
        prog.step(1);
        prog.set(done, total, `${mb(done)} of ${mb(total)} MB`);
        const pct = Math.floor((done / Math.max(total, 1)) * 100);
        if (pct >= last + 25) {
          last = pct;
          log(`Packing the song files… ${pct}%`);
        }
      }, {
        visuals: lib.shaders.length ? V.makeBackup(lib.shaders, lib.media) : '',
        labelReads: !native,
        build: !native,
        check: native ? (src) => nativeCheck(src, bad) : undefined,
        onCheck: (done, total, t) => {
          prog.step(0);
          prog.set(done, total, t ? Pr.songName(t) : '');
        },
      });
    } catch (e) {
      throw e && e.plain ? e : Pr.fileError(name, 'make the pack', e, 'phone');
    }
    for (const u of res.unreadable || []) {
      log(u.clip
        ? `Left out of the pack: ${Pr.clipText(u.track)}. ${Pr.plain(u.error, 'phone').replace(/\.?$/, '.')} Pick the clip again in the song's ✎ box.`
        : `Left out of the pack: ${Pr.songText(u.track, 'phone')}. ${String(Pr.plain(u.error, 'phone')).replace(/^./, (c) => c.toUpperCase()).replace(/\.?$/, '.')} Add the song again from the phone and save the pack again.`, 'err');
    }
    const planned = res.size;
    const nParts = res.parts.length;
    if (nParts > 1) log(`The pack is over 4 GB, so it's saved in ${nParts} parts (${Pack.partFileName(name.replace(/\.lmmpack$/i, ''), 1)}, ${Pack.partFileName(name.replace(/\.lmmpack$/i, ''), 2)}${nParts > 2 ? '…' : ''}). Keep them together: the computer opens them from any one of them when they're in the same folder.`);
    if (devices.length) log(`Packing ${res.packed} song file${res.packed === 1 ? '' : 's'} from this phone (${Pack.sizeText(planned)}).`);
    if (res.clips) log(`Packing ${res.clips} video clip${res.clips === 1 ? '' : 's'} picked for songs.`);
    const lostClips = res.missing.filter((t) => t.missingClip);
    res.missing = res.missing.filter((t) => !t.missingClip);
    if (lostClips.length) log(`${lostClips.length} video clip${lostClips.length === 1 ? " isn't" : "s aren't"} on this phone any more, so not in the pack: ${lostClips.map((t) => t.clip.filename).join(', ')}. Pick ${lostClips.length === 1 ? 'it' : 'them'} again in the song's ✎ box to include ${lostClips.length === 1 ? 'it' : 'them'}.`, 'err');
    if (res.missing.length) {
      log(`${res.missing.length} phone song${res.missing.length === 1 ? " isn't" : "s aren't"} on this phone any more, so ${res.missing.length === 1 ? "it isn't" : "they aren't"} in the pack. Add ${res.missing.length === 1 ? 'it' : 'them'} again to include ${res.missing.length === 1 ? 'it' : 'them'}; otherwise the computer looks in its music folders.`, 'err');
    }
    if (!(P.Filesystem && P.Share)) {
      // Plain browser preview: download the file (each part).
      res.parts.forEach((p, i) => {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(p.blob);
        a.download = Pack.partFileName(name.replace(/\.lmmpack$/i, ''), i + 1);
        a.click();
      });
      return name;
    }
    if (!native && nParts > 1) throw new Error('This pack is over 4 GB, so it has to be saved in parts, which this version of the app can only do with its own pack writer. Update the app.');
    last = -1;
    const onSave = (done, total) => {
      prog.step(2);
      prog.set(done, total, `${mb(done)} of ${mb(total)} MB`);
      const pct = Math.floor((done / Math.max(total, 1)) * 100);
      if (planned > 8e6 && pct >= last + 20) {
        last = pct;
        log(`Saving the pack… ${pct}%`);
      }
    };
    prog.step(native ? 1 : 2);
    let saved;
    if (native) saved = await keepPackNative(name, res, onSave, (done, total) => prog.set(done, total, `${mb(done)} of ${mb(total)} MB`));
    else {
      const k = await keepPack(name, res.blob, onSave);
      saved = { uris: [k.uri], kept: k.kept, rels: k.rel ? [k.rel] : null, sizes: [k.size || planned], names: [name] };
    }
    const { uris, kept, rels } = saved;
    log(kept ? (nParts > 1 ? `Saved on this phone in ${kept}: ${saved.names.join(', ')}.` : `Saved on this phone in ${kept}.`) : "This phone didn't allow saving to Documents, so the pack is only shared.", kept ? 'good' : 'err');
    prog.step(3);
    if (rels) {
      // The pack is the one place the songs need to be now: play them from it, and delete the app's own copies.
      const freed = await adoptPack(rels, saved.sizes, res.places);
      const stale = await removeStaleParts(name.replace(/\.lmmpack$/i, ''), nParts, res.id).catch(() => 0);
      if (stale) log(`Removed ${stale} part${stale === 1 ? '' : 's'} left in Documents/${KEEP_DIR} from an earlier, bigger save of this pack.`);
      localStorage.removeItem(PENDING_KEY);
      const pruned = await pruneKept(session.tracks);
      if (freed + pruned) log(`Cleared ${freed + pruned} song cop${freed + pruned === 1 ? 'y' : 'ies'} the app was keeping while you worked. The songs now play from the pack you saved.`);
    }
    prog.step(4);
    prog.done();
    if (!Bg.isVisible()) {
      // Android only opens the share menu over the app itself, so it waits until you come back.
      Bg.tell(prog.bg, 'Pack saved', `"${name}"${nParts > 1 ? ` (in ${nParts} parts)` : ''} is saved in Documents/LMM Playlist Helper with ${res.packed} song file${res.packed === 1 ? '' : 's'}.${(res.unreadable || []).length ? ` ${res.unreadable.length} song${res.unreadable.length === 1 ? " couldn't be read and was" : "s couldn't be read and were"} left out: open the app to see which.` : ''} Tap to open the app and send it on.`, (res.unreadable || []).length > 0);
      Bg.pause(prog.bg);
      await Bg.whenVisible();
    }
    try {
      await P.Share.share({ title: session.name, text: nParts > 1 ? `Lazy Mixtape Maker playlist helper song pack, in ${nParts} parts (keep them together)` : 'Lazy Mixtape Maker playlist helper song pack', files: uris, dialogTitle: nParts > 1 ? `Send all ${nParts} parts of the pack to your computer` : 'Send the songs and playlist to your computer' });
    } catch (e) {
      if (!/cancel/i.test(e.message || '')) throw e;   // closing the share menu is fine: the pack is saved
    }
    return `${name}${nParts > 1 ? ` (in ${nParts} parts)` : ''} with ${res.packed} song file${res.packed === 1 ? '' : 's'}`;
  }

  // Opens anything the phone was given: a song pack, a session, or a Lazy Mixtape Maker project.
  async function openAnything(progress, given) {
    // Android's own picker gives the app a file it can read directly (fast, and on its own when the screen is off).
    // Several can be picked at once: the parts of a pack over 4 GB.
    const list = given || await pick('*/*', true, 'open');
    const [f] = list || [];
    if (!f) return null;
    try {
      return await openPicked(f, progress || NO_PROGRESS, list.slice(1));
    } catch (e) {
      throw e && e.plain ? e : Pr.fileError(f.name, 'open', e, 'phone', /could not be read|NotReadable/i.test(`${e && e.name} ${e && e.message}`) ? 'Pick it again from where it is now.' : '');
    }
  }

  async function openPicked(f, prog, others = []) {
    if (await Pack.isZip(f)) {
      prog.step(0);
      prog.set(0, 1, f.name);
      // the file picked first, then any others picked with it (the other parts of a pack in parts)
      let first = await readPackPart(f);
      const rest = [];
      for (const o of others) {
        try {
          if (await Pack.isZip(o)) rest.push(await readPackPart(o));
        } catch (e) { /* not a pack: ignored */ }
      }
      // the part with the playlist leads (any part can be the one picked first)
      const one = [first, ...rest].find((x) => x.manifest && x.manifest.part === 1 && (!first.manifest || x.manifest.id === first.manifest.id));
      if (one && one !== first) {
        rest.splice(rest.indexOf(one), 1, first);
        first = one;
      }
      const set = await packSet(first, rest);
      const names = [...set.files.keys()];
      const sessName = names.find((n) => n === Pack.SESSION_ENTRY) || names.find((n) => /(^|\/)[^/]+\.lmmhelper$/i.test(n));
      if (!sessName) throw new Error("This zip file has no playlist helper session in it, so it isn't a song pack");
      const sessPf = set.files.get(sessName);
      const sessBytes = new Uint8Array(await sessPf.pieces[0].entry.blob.arrayBuffer());
      if (sessPf.pieces.length !== 1 || sessBytes.length !== sessPf.size || Pack.crcUpdate(0, sessBytes) !== sessPf.pieces[0].entry.crc) {
        throw new Error('The playlist inside this pack is damaged. The pack may not have finished copying.');
      }
      const prefix = sessName.includes('/') ? sessName.slice(0, sessName.lastIndexOf('/') + 1) : '';
      const songs = new Map();
      const covers = new Map();
      let visuals = '';
      for (const [name, pf] of set.files) {
        const n = name.startsWith(prefix) ? name.slice(prefix.length) : name;
        if ((Pack.safeSongEntry(n) || Pack.safeClipEntry(n)) && pf.pieces.every((x) => x.entry.start >= 0 && x.entry.blob.size === x.entry.size)) songs.set(n, pf);
        const one1 = pf.pieces.length === 1 && pf.pieces[0].entry;
        if (n === Pack.VISUALS_ENTRY && one1 && one1.size <= 64 * 1024 * 1024) {
          const b = new Uint8Array(await one1.blob.arrayBuffer());
          if (Pack.crcUpdate(0, b) === one1.crc) visuals = new TextDecoder('utf-8').decode(b);
        }
        const c = Pack.COVER_ENTRY.exec(n);
        if (c && one1 && one1.size <= 2 * 1024 * 1024) {
          const b = new Uint8Array(await one1.blob.arrayBuffer());
          if (Pack.crcUpdate(0, b) === one1.crc) covers.set(c[1], b);
        }
      }
      const text = Pack.mergeCovers(new TextDecoder('utf-8').decode(sessBytes), covers);
      prog.set(1, 1, f.name);
      const session = S.parse(text);
      // the pack's list of visuals (the computer's Lazy Mixtape Maker library) joins the phone's
      if (visuals) await addVisuals(visuals).catch(() => 0);
      // A pack this app saved: its songs stay in it. Any other pack (one from the computer, say): copies are kept
      // until you save a pack here.
      await keptReady;
      for (const part of set.parts) if (part.file.uri) await rememberOpened(part.file);
      // every part must be the app's own (in Documents) for the songs to play from it in place
      const rels = [];
      for (const part of set.parts) {
        const r = part.file.rel || await ownPack(part.file);
        if (!r) {
          rels.length = 0;
          break;
        }
        rels.push(r);
      }
      const own = rels.length === set.parts.length;
      const sizes = set.parts.map((x) => Number(x.file.size));
      const inPack = new Map();
      // A file from Android's own picker: its songs are copied by the app's own code, all in one go.
      const viaApp = set.parts.every((x) => x.file.uri || x.file.rel) && hasNative('copyParts');
      const toCopy = [];
      const joinedBlob = (pf) => (pf.pieces.length === 1 ? pf.pieces[0].entry.blob : Pack.lazyJoin(pf.pieces.map((x) => ({
        lazy: true, size: x.entry.size, read: async (a, b) => new Uint8Array(await x.entry.blob.slice(a, b).arrayBuffer()),
      }))));
      const take = (k, pf, name) => {
        if (viaApp) {
          if (!toCopy.some((c) => c.key === k)) toCopy.push({ key: k, pf, name });
        } else remember(k, joinedBlob(pf), name);
      };
      for (const t of session.tracks) {
        if ((t.source !== 'device' && t.source !== 'lmm') || !t.packed || !songs.has(t.packed)) continue;
        const pf = songs.get(t.packed);
        if (own) inPack.set(Pack.key(t), placeOf(pf));
        else take(Pack.key(t), pf, t.filename || t.packed);
      }
      // the video clips picked for songs, the same way
      for (const t of session.tracks) {
        if (t.visual !== '@clip' || !t.clip || !t.clip.packed || !songs.has(t.clip.packed)) continue;
        const k = Pack.clipKey(t);
        if (inPack.has(k) || picked.has(k) || toCopy.some((c) => c.key === k)) continue;
        const pf = songs.get(t.clip.packed);
        if (own) inPack.set(k, placeOf(pf));
        else take(k, pf, t.clip.filename || t.clip.packed);
      }
      if (toCopy.length) {
        prog.step(1);
        const have = keptIndex();
        const need = toCopy.filter((c) => !(have[c.key] && have[c.key].size === c.pf.size));
        const total = need.reduce((n, c) => n + c.pf.size, 0);
        if (need.length) {
          prog.set(0, total, `${need.length} song file${need.length === 1 ? '' : 's'}`);
          const uriOf = async (file) => file.uri || (await P.Filesystem.getUri({ path: file.rel, directory: 'DOCUMENTS' })).uri;
          let before = 0;
          const idx = keptIndex();
          let copied = 0;
          try {
            // songs in one piece: one copy job for each part of the pack
            for (let p = 0; p < set.parts.length; p++) {
              const mine = need.filter((c) => c.pf.pieces.length === 1 && c.pf.pieces[0].part === p + 1);
              if (!mine.length) continue;
              const items = mine.map((c) => ({ offset: c.pf.pieces[0].entry.start, length: c.pf.size, directory: 'DATA', path: keptName(c.key, c.name) }));
              const from = before;
              const r = await nativeJob('copyParts', { uri: await uriOf(set.parts[p].file), items, note: set.parts.length > 1 ? `Copying the songs from part ${p + 1} of ${set.parts.length} of the pack` : 'Copying the songs from the pack' }, (done, all) => {
                let at = 0;
                let n = 0;
                while (n < mine.length && at + mine[n].pf.size <= done) at += mine[n++].pf.size;
                prog.set(from + done, total, mine[Math.min(n, mine.length - 1)].name);
              });
              mine.forEach((c, i) => {
                idx[c.key] = { path: items[i].path, uri: (r.uris || [])[i] || '', name: c.name, size: c.pf.size, type: '' };
              });
              setKeptIndex(idx);
              copied += mine.length;
              before += mine.reduce((n, c) => n + c.pf.size, 0);
            }
            // a file in pieces in several parts: joined into one copy
            for (const c of need.filter((x) => x.pf.pieces.length > 1)) {
              const items = [];
              for (const x of c.pf.pieces) items.push({ uri: await uriOf(set.parts[x.part - 1].file), offset: x.entry.start, length: x.entry.size });
              const path = keptName(c.key, c.name);
              const from = before;
              const r = await nativeJob('joinParts', { items, out: { directory: 'DATA', path }, note: `Copying ${c.name} from the pack's parts` }, (done) => prog.set(from + done, total, c.name));
              idx[c.key] = { path, uri: r.uri || '', name: c.name, size: c.pf.size, type: '' };
              setKeptIndex(idx);
              copied++;
              before += c.pf.size;
            }
            note(`Kept ${copied} file${copied === 1 ? '' : 's'} from the pack on this phone until you save a pack, so the songs play even after the app is closed.`, 'good');
          } catch (e) {
            note(`Couldn't copy ${copied ? 'all ' : ''}the songs out of "${f.name}"${set.parts.length > 1 ? ` and its other parts` : ''} (a file on the phone): ${nativeError(e, 'copying the songs').message.replace(/\.$/, '')}. The playlist is open, but ${copied ? `${need.length - copied} of its songs` : 'its songs'} can't play on this phone until you open the pack again.`, 'err');
          }
        }
        prog.set(total, total, '');
      }
      if (inPack.size) {
        const idx = keptIndex();
        const drop = [];
        for (const [key, at] of inPack) {
          if (idx[key] && idx[key].path) drop.push(idx[key].path);
          const song = session.tracks.find((t) => Pack.key(t) === key);
          const clipOf = !song && session.tracks.find((t) => t.clip && Pack.clipKey(t) === key);
          idx[key] = keptFromPlace(at, rels, sizes, song ? song.filename || '' : clipOf ? clipOf.clip.filename || '' : '', '');
        }
        setKeptIndex(idx);
        for (const p of drop) await delCopy(p);
      }
      if (keepQueue.length || keeping) {
        prog.step(1);
        await waitForCopies(prog);
      }
      if (set.parts.length > 1) note(`Opened a pack in ${set.parts.length} parts: ${set.parts.map((x) => x.file.name).join(', ')}.`, 'good');
      return { type: 'session', session };
    }
    const text = await f.text();
    // A visuals backup exported from Lazy Mixtape Maker: the visuals you added there, for the song picker.
    if (/\.lmmshaders$/i.test(f.name || '') || /^\s*\{\s*"lmm_shader_backup"/.test(text.slice(0, 200))) {
      const n = await addVisuals(text);
      return { type: 'visuals', count: n.added, total: n.total };
    }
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

  // ---------- visuals for the video ----------
  // The phone has no Lazy Mixtape Maker, so its list of visuals is the built-in ones plus whatever it was given:
  // a visuals backup exported from Lazy Mixtape Maker (opened with "Open session"), or the list a pack from the
  // computer carries. It's kept in the app's private storage as one .lmmshaders file.
  const VIS_FILE = 'visuals/library.lmmshaders';
  let visCache = null;

  async function visualStore() {
    if (visCache) return visCache;
    let text = '';
    try {
      if (P.Filesystem) text = await readTextFile('DATA', VIS_FILE).catch(() => readTextFile('DATA', `${VIS_FILE}.old`));
      else text = localStorage.getItem('lmmh-visuals') || '';
    } catch (e) {
      text = '';   // none yet
    }
    try {
      visCache = text ? V.parseBackup(text) : { shaders: [], media: {} };
    } catch (e) {
      visCache = { shaders: [], media: {} };
    }
    return visCache;
  }

  // ---------- visuals imported on the phone (the Shaders tab) ----------
  // Kept in the app's own storage until the computer has them: every pack the phone saves carries them, and the
  // computer adds them to Lazy Mixtape Maker's library when it opens the pack.
  const ShaderImp = window.HelperShaderImport;
  const NEW_FILE = 'visuals/imported.json';
  let newCache = null;
  async function newStore() {
    if (newCache) return newCache;
    let txt = '';
    try {
      if (P.Filesystem) txt = await readTextFile('DATA', NEW_FILE);
      else txt = localStorage.getItem('lmmh-imported-visuals') || '';
    } catch (e) {
      txt = '';
    }
    try {
      newCache = txt ? S.cleanNewShaders(JSON.parse(txt).shaders) : [];
    } catch (e) {
      newCache = [];
    }
    return newCache;
  }
  async function saveNewStore(list) {
    newCache = S.cleanNewShaders(list);
    const out = JSON.stringify({ shaders: newCache });
    if (P.Filesystem) await P.Filesystem.writeFile({ path: NEW_FILE, data: out, directory: 'DATA', encoding: 'utf8', recursive: true });
    else localStorage.setItem('lmmh-imported-visuals', out);
  }
  // Auto save: the mixtape as it is, in the app's own storage (a file, so a long list with covers always fits).
  const AUTO_FILE = 'autosave.lmmhelper';
  async function autosave(text) {
    if (!P.Filesystem) return false;
    await writeTextPieces('DATA', `${AUTO_FILE}.saving`, [String(text)]);
    await P.Filesystem.deleteFile({ path: AUTO_FILE, directory: 'DATA' }).catch(() => {});
    await P.Filesystem.rename({ from: `${AUTO_FILE}.saving`, to: AUTO_FILE, directory: 'DATA', toDirectory: 'DATA' });
    return true;
  }
  // The auto save's cover pictures, a file each (written once; the auto save itself only names them).
  const AUTO_COVERS = 'autosave-covers';
  async function autosaveCovers(map) {
    const done = [];
    if (!P.Filesystem) return done;
    for (const [key, b64] of Object.entries(map || {})) {
      if (!/^[0-9a-f]{16}$/.test(key)) continue;
      try {
        // (written under another name first, so a cut-short write never passes for a whole picture)
        await P.Filesystem.writeFile({ path: `${AUTO_COVERS}/${key}.part`, data: String(b64), directory: 'DATA', recursive: true });
        await P.Filesystem.deleteFile({ path: `${AUTO_COVERS}/${key}.jpg`, directory: 'DATA' }).catch(() => {});
        await P.Filesystem.rename({ from: `${AUTO_COVERS}/${key}.part`, to: `${AUTO_COVERS}/${key}.jpg`, directory: 'DATA', toDirectory: 'DATA' });
        done.push(key);
      } catch (e) {
        // left out: the next auto save tries it again
      }
    }
    return done;
  }
  async function autoloadCovers(keys) {
    const out = {};
    if (!P.Filesystem) return out;
    const list = (keys || []).filter((k) => /^[0-9a-f]{16}$/.test(k));
    // a dozen at a time (one after another made starting the app about a second slower with 300 covers)
    for (let i = 0; i < list.length; i += 12) {
      await Promise.all(list.slice(i, i + 12).map(async (key) => {
        try {
          const r = await P.Filesystem.readFile({ path: `${AUTO_COVERS}/${key}.jpg`, directory: 'DATA' });
          if (r && typeof r.data === 'string' && r.data) out[key] = r.data;
        } catch (e) {
          // gone: that song shows no cover of its own
        }
      }));
    }
    return out;
  }
  async function listAutosaveCovers() {
    if (!P.Filesystem) return [];
    try {
      const files = (await P.Filesystem.readdir({ path: AUTO_COVERS, directory: 'DATA' })).files || [];
      return files.map((f) => /^([0-9a-f]{16})\.jpg$/.exec(typeof f === 'string' ? f : f.name || '')).filter(Boolean).map((m) => m[1]);
    } catch (e) {
      return [];
    }
  }
  // cover files no song uses any more
  async function tidyAutosaveCovers(keep) {
    if (!P.Filesystem) return;
    const want = keep && typeof keep.has === 'function' ? keep : new Set(keep || []);
    let files = [];
    try {
      files = (await P.Filesystem.readdir({ path: AUTO_COVERS, directory: 'DATA' })).files || [];
    } catch (e) {
      return;
    }
    for (const f of files) {
      const name = typeof f === 'string' ? f : f.name;
      const m = /^([0-9a-f]{16})\.jpg$/.exec(name || '');
      if (m && !want.has(m[1])) await P.Filesystem.deleteFile({ path: `${AUTO_COVERS}/${name}`, directory: 'DATA' }).catch(() => {});
    }
  }
  // Where you were in the app (the open box, tab, searches, scrolling), put back if Android closes the app while
  // it's in the background. A file, as the browser's own storage can lose its last writes when Android closes the app.
  const UI_FILE = 'where-you-were.json';
  async function keepUi(text) {
    if (!P.Filesystem) {
      localStorage.setItem('lmmh-ui', String(text));
      return;
    }
    await P.Filesystem.writeFile({ path: UI_FILE, data: String(text), directory: 'DATA', encoding: 'utf8', recursive: true });
  }
  async function readUi() {
    if (!P.Filesystem) return localStorage.getItem('lmmh-ui') || '';
    try {
      const r = await P.Filesystem.readFile({ path: UI_FILE, directory: 'DATA', encoding: 'utf8' });
      return (r && r.data) ? String(r.data) : '';
    } catch (e) {
      return '';
    }
  }
  // The song list's undo history, kept when the app is put away (see app.js).
  const UNDO_FILE = 'undo-history.json';
  async function keepUndo(text) {
    if (!P.Filesystem) return;
    await P.Filesystem.writeFile({ path: `${UNDO_FILE}.saving`, data: String(text), directory: 'DATA', encoding: 'utf8', recursive: true });
    await P.Filesystem.deleteFile({ path: UNDO_FILE, directory: 'DATA' }).catch(() => {});
    await P.Filesystem.rename({ from: `${UNDO_FILE}.saving`, to: UNDO_FILE, directory: 'DATA', toDirectory: 'DATA' });
  }
  async function readUndo() {
    if (!P.Filesystem) return '';
    try {
      const r = await P.Filesystem.readFile({ path: UNDO_FILE, directory: 'DATA', encoding: 'utf8' });
      return r && r.data ? String(r.data) : '';
    } catch (e) {
      return '';
    }
  }
  async function autoload() {
    if (!P.Filesystem) return '';
    for (const f of [AUTO_FILE, `${AUTO_FILE}.saving`]) {
      try {
        const text = await readTextFile('DATA', f);
        if (text) return text;
      } catch (e) {
        // not there
      }
    }
    return '';
  }

  // Save progress: the session as it is, saved in Documents/LMM Playlist Helper without packing any songs (they
  // stay in the app, so they keep playing). Open session opens it again. It carries the visuals imported here too.
  let progressWriting = false;
  async function saveProgress(session) {
    // written a piece at a time (every cover on its own), never as one huge text: one text of 17 MB or more for a long
    // list with covers went through the phone's bridge in one go, and the page could run out of memory and close
    const fresh = await newShadersForPack().catch(() => []);
    const pieces = () => S.serializePieces({ ...session, newShaders: fresh });
    const name = `${N.safeName(session.name || 'mixtape', 60)} (progress).lmmhelper`;
    const rel = `${KEEP_DIR}/${name}`;
    progressWriting = true;
    try {
      try {
        const perm = await P.Filesystem.checkPermissions().catch(() => null);
        if (perm && perm.publicStorage && perm.publicStorage !== 'granted') {
          const asked = await P.Filesystem.requestPermissions().catch(() => null);
          if (!asked || asked.publicStorage !== 'granted') throw new Error('no storage permission');
        }
        // written under another name first, then put in the old one's place: a save cut short (the app closed, the
        // phone out of space) leaves the last saved progress as it was
        await writeTextPieces('DOCUMENTS', `${rel}.saving`, pieces());
        await swapIn('DOCUMENTS', `${rel}.saving`, rel);
        // (an empty add to the finished file has the phone list it again, so a computer on a cable sees it at once)
        await P.Filesystem.appendFile({ path: rel, data: '', directory: 'DOCUMENTS', encoding: 'utf8' }).catch(() => {});
        return `Documents/${rel}`;
      } catch (e) {
        await P.Filesystem.deleteFile({ path: `${rel}.saving`, directory: 'DOCUMENTS' }).catch(() => {});
        // the phone won't let the app write in Documents: the auto save still keeps it in the app, and it's offered to share
        const uri = await writeTextPieces('CACHE', name, pieces());
        if (P.Share) await P.Share.share({ title: name, files: [uri] }).catch(() => {});
        return `${name} (kept in the app; this phone wouldn't let it into Documents, so it was offered to share)`;
      }
    } finally {
      progressWriting = false;
    }
  }

  // Small pictures of visuals, drawn by the app and kept in its own storage (named by what decides their look).
  async function thumbGet(key) {
    if (!/^[0-9a-f]{8,40}$/.test(String(key))) return '';
    try {
      if (P.Filesystem) {
        const r = await P.Filesystem.readFile({ path: `thumbs/${key}.jpg`, directory: 'DATA' });
        return r && r.data ? `data:image/jpeg;base64,${String(r.data)}` : '';
      }
      return localStorage.getItem(`lmmh-thumb-${key}`) || '';
    } catch (e) {
      return '';
    }
  }
  async function thumbPut(key, url) {
    const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(url || ''));
    if (!/^[0-9a-f]{8,40}$/.test(String(key)) || !m) return false;
    try {
      if (P.Filesystem) await P.Filesystem.writeFile({ path: `thumbs/${key}.jpg`, data: m[1], directory: 'DATA', recursive: true });
      else localStorage.setItem(`lmmh-thumb-${key}`, url);
      return true;
    } catch (e) {
      return false;
    }
  }
  // Picks files and reads the visuals in them, as Lazy Mixtape Maker would: { shaders, problems, missing }
  async function shadersRead(progress, given) {
    const files = given || await pick('.zip,.json,.milk,.glsl,.frag,.fs,.txt,application/zip,application/json,text/plain,*/*', true, 'shaders');
    if (!files.length) return null;
    const prog = progress || NO_PROGRESS;
    prog.step(0);
    const out = { shaders: [], problems: [], missing: [] };
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      prog.set(i, files.length, f.name);
      try {
        let got;
        if (await Pack.isZip(f)) {
          const entries = await Pack.readZip(f);
          if (entries.reduce((n, e) => n + e.size, 0) > 512 * 1024 * 1024) throw new Error("it's too big to be a shader download (over 512 MB unpacked)");
          const list = [];
          for (const e of entries) list.push({ name: e.name, bytes: new Uint8Array(await e.blob.arrayBuffer()) });
          got = ShaderImp.fromZip(f.name, list);
        } else {
          if (f.size > 64 * 1024 * 1024) throw new Error("it's too big to be a shader");
          got = ShaderImp.fromFile(f.name, new Uint8Array(await f.arrayBuffer()));
        }
        out.shaders.push(...got.shaders);
        out.problems.push(...got.problems);
        out.missing.push(...(got.missing || []));
      } catch (e) {
        out.problems.push(`${f.name} (a file on this phone): ${Pr.plain(e, 'phone')}`);
      }
    }
    prog.set(files.length, files.length, '');
    return out;
  }
  // Keeps imported visuals; one Lazy Mixtape Maker (or this phone) already has isn't kept twice.
  async function shadersAdd(list) {
    const lmm = (await visualStore()).shaders;
    const have = await newStore();
    const out = [];
    const keep = [...have];
    for (const raw of list || []) {
      const sh = V.cleanShader(raw);
      if (!sh) continue;
      const info = { id: sh.id, name: sh.name, kind: sh.kind };
      const twin = [...lmm, ...keep].find((x) => x.id === sh.id || ShaderImp.sameCode(x, sh));
      if (twin) {
        out.push({ ...info, status: lmm.includes(twin) ? 'same' : 'there', as: twin.id });
        continue;
      }
      keep.push(sh);
      out.push({ ...info, status: 'added' });
    }
    await saveNewStore(keep);
    return out;
  }
  async function shadersList() {
    const lmm = new Set((await visualStore()).shaders.map((x) => x.id));
    return { found: true, items: (await newStore()).map((x) => ({ id: x.id, name: x.name, kind: x.kind, from: 'phone', at: x.added, inLmm: lmm.has(x.id) })) };
  }
  async function shadersForget(id) {
    await saveNewStore((await newStore()).filter((x) => x.id !== String(id || '')));
    return true;
  }
  // The imported visuals a pack carries to the computer: the ones Lazy Mixtape Maker doesn't have yet.
  async function newShadersForPack() {
    const lmm = new Set((await visualStore()).shaders.map((x) => x.id));
    return (await newStore()).filter((x) => !lmm.has(x.id));
  }

  // Adds the visuals in a backup to the phone's list (a visual with the same id is replaced by the newer one).
  async function addVisuals(text) {
    const got = V.parseBackup(text);
    const have = await visualStore();
    const byId = new Map(have.shaders.map((x) => [x.id, x]));
    let added = 0;
    for (const sh of got.shaders) {
      if (!byId.has(sh.id)) added++;
      byId.set(sh.id, sh);
    }
    const next = { shaders: [...byId.values()], media: { ...have.media, ...got.media } };
    const out = V.makeBackup(next.shaders, next.media);
    if (P.Filesystem) {
      await writeTextPieces('DATA', `${VIS_FILE}.saving`, [out]);
      await swapIn('DATA', `${VIS_FILE}.saving`, VIS_FILE);
    } else localStorage.setItem('lmmh-visuals', out);
    visCache = next;
    return { added, total: next.shaders.length };
  }

  // A video clip of your own for a song. Kept on the phone like a song, and packed with the songs.
  async function pickClip(given, ctx) {
    const exts = V.CLIP_EXTS;
    const [f] = given || await pick(exts.join(',') + ',video/*', false, 'clip', ctx);
    if (!f) return null;
    const ext = (/\.[^.]+$/.exec(f.name || '') || [''])[0].toLowerCase();
    if (!exts.includes(ext)) throw new Error(`Lazy Mixtape Maker uses clips in these kinds of video file: ${exts.join(', ')}`);
    const clip = { filename: f.name, size: f.size };
    remember(Pack.clipKey({ clip }), f, f.name);
    return { ...clip, url: fileUrl(f) };
  }

  async function clipUrl(clip) {
    if (!clip) return '';
    const k = Pack.clipKey({ clip });
    const f = picked.get(k);
    if (f) return fileUrl(f);
    if (!keptIndex()[k]) await relinkFromPacks([{ source: 'clip', visual: '@clip', clip }]).catch(() => 0);
    return (await keptPlayable(k, 'clip')) || '';
  }

  // ---------- "Make smaller" (0.9.2) ----------
  // A re-encoded copy of a song's own video or a clip, made by Android's own video encoder (BackgroundWorkPlugin
  // shrinkVideo). The copy is one of the app's own files, like a song it keeps; the original (a file on the phone,
  // the app's copy, or the song inside a saved pack) isn't touched. A copy made before for the same file and the
  // same settings is used again at once (say the box was closed, or Android closed the app, before it was saved).
  const SHRUNK_KEY = 'lmmh-shrunk';
  const SHRINK_PENDING = 'lmmh-shrink-pending';
  const shrunkList = () => { try { return JSON.parse(localStorage.getItem(SHRUNK_KEY) || '{}'); } catch (e) { return {}; } };
  const shrinkKey = (key, codec, side) => `${key}|${codec}|${side}`;
  const shrinkStem = (name) => String(name || 'video').replace(/\.[^.]+$/, '').replace(/ \(smaller\)$/, '');
  const codecOf = (encoder, asked) => (/hevc|h265|265/i.test(encoder || '') ? 'H.265' : /avc|h264|264/i.test(encoder || '') ? 'H.264' : asked === 'h264' ? 'H.264' : 'H.265');
  // where a kept video can be read as a whole file
  async function videoSource(key, track, prog) {
    if (keeping || keepQueue.length) await waitForCopies(prog);   // (a video just picked is still being copied in)
    let k = keptIndex()[key];
    if (!k && !picked.has(key)) {
      await relinkFromPacks([track]).catch(() => 0);
      k = keptIndex()[key];
    }
    if (k && !k.pack && k.path) return { directory: 'DATA', path: k.path };
    if (k && k.pack) {
      await keptPlayable(key, 'shrink');   // copied out of the pack into a playing file first
      const pf = playFiles.get(key);
      if (pf) return { directory: 'CACHE', path: pf.path };
    }
    const f = picked.get(key);
    if (f && f.uri) return { uri: f.uri };
    throw new Error("The video isn't on this phone any more (or the app lost track of it). Open the pack it's in again, or pick it again");
  }
  async function shrinkVideo(arg, prog) {
    if (!hasNative('shrinkVideo')) throw new Error("This version of the app can't make videos smaller. Update the app.");
    const p = prog || NO_PROGRESS;
    const s = settings();
    const codec = s.shrinkCodec === 'h264' ? 'h264' : 'h265';
    const side = s.shrinkMaxSide === undefined ? 1080 : Number(s.shrinkMaxSide) || 0;
    const clip = arg.kind === 'clip';
    const src = clip ? arg.clip : arg.track;
    const key = clip ? Pack.clipKey({ clip: arg.clip }) : Pack.key(arg.track);
    const name = `${shrinkStem(src.filename)} (smaller).mp4`;
    const size = Number(src.size) || 0;
    const newKeyFor = (n) => (clip ? Pack.clipKey({ clip: { filename: name, size: n } }) : Pack.key({ ...arg.track, filename: name, size: n }));
    const result = (n, uri, codecName, width, height) => ({ kept: 'copy', filename: name, size: n, before: size, codec: codecName, width, height, url: Cap.convertFileSrc(uri) });
    // made before?
    const had = shrunkList()[shrinkKey(key, codec, side)];
    if (had) {
      const k = keptIndex()[newKeyFor(had.size)];
      if (k && k.path === had.path) {
        try {
          await P.Filesystem.stat({ path: had.path, directory: 'DATA' });
          return result(had.size, k.uri, had.codec, had.width, had.height);
        } catch (e) { /* gone: made again */ }
      }
    }
    p.step(0);
    p.set(0, 0, src.filename || '');
    const from = await videoSource(key, clip ? { visual: '@clip', clip: arg.clip } : arg.track, p);
    let h = 0x811c9dc5;
    for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 0x01000193) >>> 0;
    const out = `${KEPT_DIR}/smaller-${h.toString(16)}-${Date.now().toString(36)}.mp4`;
    p.step(1);
    localStorage.setItem(SHRINK_PENDING, JSON.stringify({ key, out, name, size, codec, side, clip, track: clip ? null : arg.track, at: Date.now() }));
    let r;
    try {
      r = await nativeJob('shrinkVideo', { ...from, size, out: { directory: 'DATA', path: out }, codec, maxSide: side, removeAudio: clip, note: `Making ${src.filename || 'the video'} smaller` },
        (done, total) => p.set(done, total, src.filename || ''));
    } catch (e) {
      if (e && e.code === 'STOPPED') throw new Error('Stopped. The video is as it was.');
      if (e && e.code === 'SMALL') return { kept: 'original', before: size, after: 0 };
      throw nativeError(e, 'making the video smaller');
    } finally {
      localStorage.removeItem(SHRINK_PENDING);
    }
    return adoptShrunk({ key, out, name, size, codec, side, clip, track: arg.track }, Number(r.size), r.uri, codecOf(r.encoder, codec), Number(r.width) || 0, Number(r.height) || 0);
  }
  // a finished copy becomes one of the app's own files (or is deleted if it isn't smaller)
  async function adoptShrunk(job, n, uri, codecName, width, height) {
    if (!(n > 0) || n >= job.size * 0.95) {
      await P.Filesystem.deleteFile({ path: job.out, directory: 'DATA' }).catch(() => {});
      return { kept: 'original', before: job.size, after: n };
    }
    const newKey = job.clip ? Pack.clipKey({ clip: { filename: job.name, size: n } }) : Pack.key({ ...(job.track || {}), filename: job.name, size: n });
    const idx = keptIndex();
    idx[newKey] = { path: job.out, uri, name: job.name, size: n, type: 'video/mp4' };
    setKeptIndex(idx);
    await flushKept().catch(() => {});
    const list = shrunkList();
    list[shrinkKey(job.key, job.codec, job.side)] = { path: job.out, size: n, codec: codecName, width, height };
    localStorage.setItem(SHRUNK_KEY, JSON.stringify(list));
    return { kept: 'copy', filename: job.name, size: n, before: job.size, codec: codecName, width, height, url: Cap.convertFileSrc(uri) };
  }
  // At start: a "Make smaller" that was going when Android closed the app. If the app's own code finished it
  // (or is still at it), its copy is kept for the next "Make smaller" of that video; otherwise nothing changed.
  async function finishCutShortShrink() {
    let job = null;
    try {
      job = JSON.parse(localStorage.getItem(SHRINK_PENDING) || 'null');
    } catch (e) { /* unreadable */ }
    if (!job || !hasNative('shrinkStatus')) return;
    let st = await BW.shrinkStatus().catch(() => null);
    const mine = () => st && st.out && String(st.out).endsWith(job.out);
    while (mine() && st.running) {
      await new Promise((r) => setTimeout(r, 2000));
      st = await BW.shrinkStatus().catch(() => null);
    }
    localStorage.removeItem(SHRINK_PENDING);
    const ok = mine() && /^OK\t/.test(st.result || '');
    if (ok) {
      const [, n, enc, w, h] = st.result.split('\t');
      const uri = (await P.Filesystem.getUri({ path: job.out, directory: 'DATA' }).catch(() => ({}))).uri || '';
      const r = await adoptShrunk(job, Number(n), uri, codecOf(enc, job.codec), Number(w) || 0, Number(h) || 0);
      if (r.kept === 'copy') note(`The smaller copy of ${job.name.replace(/ \(smaller\)\.mp4$/, '')} (${Pack.sizeText(job.size)} to ${Pack.sizeText(r.size)}) was finished while the app was away. Open its ✎ box and press "Make smaller" again to use it: it's ready, nothing to wait for.`, 'good');
      return;
    }
    await P.Filesystem.deleteFile({ path: `${job.out}.part`, directory: 'DATA' }).catch(() => {});
    note(`Making ${job.name.replace(/ \(smaller\)\.mp4$/, '')} smaller was cut short when Android closed the app, so nothing changed: the video is as it was. Press "Make smaller" in its ✎ box to try again.`);
  }
  if (P.Filesystem) setTimeout(() => { finishCutShortShrink().catch(() => {}); }, 3000);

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
    searchVideos,
    resolve: resolveLink,
    preview,
    findSongInfo: (track) => SI.search(track || {}, getJson),
    coverImage,
    fileCover: async () => null,   // the phone can't look inside song files; the box says the file's own cover is used
    applyInfoToMix: unsupported,
    visualsLibrary: async () => {
      const lib = await visualStore();
      // the visuals imported on this phone can be picked for songs straight away
      const fresh = (await newStore()).filter((x) => !lib.shaders.some((y) => y.id === x.id));
      const media = { ...lib.media };
      for (const x of fresh) Object.assign(media, x._media || {});
      return { shaders: [...lib.shaders, ...fresh], media, found: lib.shaders.length + fresh.length > 0, from: 'phone' };
    },
    shadersRead,
    pickOne,
    asFile,
    onRestoredPick,
    shadersAdd,
    shadersList,
    shadersForget,
    thumbGet,
    thumbPut,
    autosave,
    autosaveCovers,
    listAutosaveCovers,
    keepUi,
    readUi,
    keepUndo,
    readUndo,
    autoloadCovers,
    tidyAutosaveCovers,
    autoload,
    saveProgress,
    pickClip,
    shrinkVideo,
    stopShrink: async () => { if (hasNative('stopShrink')) await BW.stopShrink(); },
    clipUrl,
    // Songs and music videos (Lazy Mixtape Maker reads MP4, MKV, MOV, WEBM, AVI and M4V too).
    pickFiles,
    background: Bg,
    pickFolder: unsupported,
    pickOneFile: unsupported,
    matchDevice: unsupported,
    pickDir: async () => null,
    pickLmm: unsupported,
    findLmm: async () => null,
    useList,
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
