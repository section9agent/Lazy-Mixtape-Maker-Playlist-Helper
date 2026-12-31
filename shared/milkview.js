// The live MilkDrop preview, from the app's side. Butterchurn (a WebGL MilkDrop player) draws the preset inside its
// own sandboxed frame (milkdrop.html), because a preset's equations run as code there; the app only sends it
// Butterchurn, the preset and the sound (postMessage), and hears back whether it loaded.
// It looks close to Lazy Mixtape Maker's MilkDrop (projectM), not identical: the two engines differ in places.
(function (root) {
  const loaded = {};   // vendor scripts already added to the page
  function script(src) {
    if (!loaded[src]) {
      loaded[src] = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = src;
        s.onload = resolve;
        s.onerror = () => reject(new Error(`Couldn't load ${src}`));
        document.head.appendChild(s);
      });
    }
    return loaded[src];
  }

  function b64Image(name, b64) {
    const ext = String(name).toLowerCase().split('.').pop();
    const type = ext === 'png' ? 'png' : ext === 'gif' ? 'gif' : ext === 'bmp' ? 'bmp' : 'jpeg';
    return `data:image/${type};base64,${b64}`;
  }

  function create(frame) {
    let ready = null;
    let token = 0;
    let codeSent = { bc: false, conv: false };
    const waiters = new Map();
    let analyser = null;
    let pump = 0;
    let running = false;
    const buf = new Uint8Array(1024);

    window.addEventListener('message', (e) => {
      if (e.source !== frame.contentWindow) return;
      const m = e.data || {};
      if (m.type === 'ready' && ready) ready.resolve();
      const w = waiters.get(m.token);
      if (w && (m.type === 'loaded' || m.type === 'error' || m.type === 'snapshot')) {
        waiters.delete(m.token);
        if (m.type === 'snapshot') w({ url: String(m.url || '') });
        else w(m.type === 'loaded' ? '' : String(m.message || 'The preset could not be shown'));
      } else if (m.type === 'error' && m.token === undefined && running) {
        api.lastError = String(m.message || '');
      }
    });

    function boot() {
      if (ready) return ready.promise;
      let resolve;
      const promise = new Promise((r) => { resolve = r; });
      ready = { promise, resolve };
      codeSent = { bc: false, conv: false };
      frame.src = 'milkdrop.html';
      return promise;
    }

    async function send(key, file, global) {
      if (codeSent[key]) return;
      await script(file);
      frame.contentWindow.postMessage({ type: 'code', code: [window[global]] }, '*');
      codeSent[key] = true;
    }

    function feed() {
      pump = requestAnimationFrame(feed);
      if (!analyser || !running || !frame.contentWindow) return;
      analyser.getByteTimeDomainData(buf);
      const l = buf.slice(0, 1024);
      frame.contentWindow.postMessage({ type: 'audio', l, r: l.slice() }, '*');
    }

    // Shows a visual of kind "milkdrop": one of Lazy Mixtape Maker's featured presets (id "milk:…") or one of yours
    // (its .milk text in `source`, its pictures in `_milk_files`). Resolves '' when it's showing, otherwise why not.
    // The message that carries a preset to the frame; a string when it can't be shown.
    async function presetMessage(sh, type) {
      await boot();
      await send('bc', 'vendor/butterchurn.src.js', 'LmmButterchurnSrc');
      const msg = { type, token: ++token, images: {} };
      if (String(sh.id).startsWith('milk:')) {
        await script('vendor/milkpresets.js');
        const all = window.LmmMilkPresets || { presets: {}, images: {} };
        msg.preset = all.presets[sh.id];
        if (!msg.preset) return `${sh.name} couldn't be turned into a live preview here, but the mix will use it.`;
        msg.images = all.images;
      } else {
        if (!sh.source) return `${sh.name} has no preset text here, so it can't be previewed, but the mix will use it.`;
        await send('conv', 'vendor/milkconvert.src.js', 'LmmMilkConvertSrc');
        msg.milk = sh.source;
        for (const [name, b64] of Object.entries(sh._milk_files || {})) {
          const base = String(name).split(/[\\/]/).pop().replace(/\.[^.]+$/, '');
          if (/\.(jpe?g|png|gif|bmp)$/i.test(name)) msg.images[base] = { data: b64Image(name, b64) };
        }
      }
      return msg;
    }

    // A small still picture of a preset (a JPEG data: URL), or '' when it can't be drawn.
    // One at a time: a picture that takes too long is given up on here, but the frame is still drawing it, so the next
    // one waits until the frame has finished (or a minute has gone by). Sent straight away, they piled up in the
    // frame and kept the graphics chip busy long after (on a slow one, until the graphics gave up).
    let frameFree = Promise.resolve();
    async function snapshot(sh, opts = {}) {
      const msg = await presetMessage(sh, 'snapshot');
      if (typeof msg === 'string') return '';
      Object.assign(msg, { at: opts.at || 4, w: opts.w || 160, h: opts.h || 90, maxMs: opts.maxMs || 1000 });
      const before = frameFree;
      let free;
      frameFree = new Promise((r) => { free = r; });
      await Promise.race([before, new Promise((r) => setTimeout(r, 60000))]);
      const tok = msg.token;
      const finished = new Promise((resolve) => {
        waiters.set(tok, resolve);
        setTimeout(() => {
          if (waiters.has(tok)) {
            waiters.delete(tok);
            resolve('');
          }
        }, 60000);
      });
      finished.then(free);
      frame.contentWindow.postMessage(msg, '*');
      const got = await Promise.race([finished, new Promise((r) => setTimeout(() => r(''), opts.giveUpMs || 20000))]);
      return got && got.url ? got.url : '';
    }

    async function load(sh) {
      const msg = await presetMessage(sh, 'preset');
      if (typeof msg === 'string') return msg;
      const tok = msg.token;
      const answer = new Promise((resolve) => {
        waiters.set(tok, resolve);
        setTimeout(() => {
          if (waiters.has(tok)) {
            waiters.delete(tok);
            resolve('The MilkDrop preview took too long to start.');
          }
        }, 20000);
      });
      frame.contentWindow.postMessage(msg, '*');
      const err = await answer;
      if (!err) start();
      return err;
    }

    function start() {
      running = true;
      if (frame.contentWindow) frame.contentWindow.postMessage({ type: 'start' }, '*');
      if (!pump) pump = requestAnimationFrame(feed);
    }

    function stop() {
      running = false;
      if (frame.contentWindow) frame.contentWindow.postMessage({ type: 'stop' }, '*');
      if (pump) cancelAnimationFrame(pump);
      pump = 0;
    }

    const api = {
      load,
      snapshot,
      start,
      stop,
      setAnalyser(a) { analyser = a; },
      get running() { return running; },
      lastError: '',
    };
    return api;
  }

  root.MilkView = { create };
})(typeof self !== 'undefined' ? self : this);
