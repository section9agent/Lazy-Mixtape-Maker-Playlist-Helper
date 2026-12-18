// A live preview of a Shadertoy visual, drawn the way Lazy Mixtape Maker draws it (lazy_mixtape_maker/video.py and
// visuals.py): the same inputs (iTime, iResolution, iFrame, iChannel0-3 ...), the same channel defaults (with no
// passes, channel 0 is the music and 1-3 are noise), Buffer A-D passes that feed back into themselves, a 512x2
// music texture (row 0 the spectrum, row 1 the waveform) and a 256x256 noise texture.
//
// Lazy Mixtape Maker renders with desktop OpenGL (GLSL 3.30); a browser has WebGL 2 (GLSL ES 3.00), which is a
// little stricter, so now and then a visual that works in Lazy Mixtape Maker won't compile here. load() says so
// instead of showing nothing. MilkDrop presets and Jaguar CD effects need Lazy Mixtape Maker's own engines.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ShaderView = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const VERTEX = `#version 300 es
in vec2 p;
void main(){ gl_Position = vec4(p, 0.0, 1.0); }
`;

  const HEADER = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
uniform vec3  iResolution;
uniform float iTime;
uniform float iTimeDelta;
uniform int   iFrame;
uniform vec4  iMouse;
uniform vec4  iDate;
uniform float iSampleRate;
uniform float iChannelTime[4];
uniform vec3  iChannelResolution[4];
uniform sampler2D iChannel0;
uniform sampler2D iChannel1;
uniform sampler2D iChannel2;
uniform sampler2D iChannel3;
out vec4 _lmm_fragColor;
#define texture2D texture
#define HW_PERFORMANCE 1
`;
  const FOOTER = `
void main(){
    vec4 c = vec4(0.0, 0.0, 0.0, 1.0);
    mainImage(c, gl_FragCoord.xy);
    _lmm_fragColor = vec4(c.rgb, 1.0);
}
`;
  const FOOTER_BUFFER = `
void main(){
    vec4 c = vec4(0.0, 0.0, 0.0, 1.0);
    mainImage(c, gl_FragCoord.xy);
    _lmm_fragColor = c;
}
`;
  const SAMPLE_RATE = 44100;
  const FPS = 30;

  function stripVersion(s) {
    return String(s || '').replace(/^\s*#version[^\n]*\n?/gm, '');
  }

  function fragment(code, buffer, common) {
    let src = stripVersion(code);
    if (common) src = stripVersion(common) + '\n' + src;
    // "#line 1" keeps error line numbers matching the code you see
    return HEADER + '#line 1\n' + src + '\n' + (buffer ? FOOTER_BUFFER : FOOTER);
  }

  function supported() {
    try {
      const c = document.createElement('canvas');
      return !!c.getContext('webgl2');
    } catch (e) {
      return false;
    }
  }

  // Lazy Mixtape Maker's stand-in music when nothing is playing (video.py's preview pattern).
  function fakeAudio(t, out) {
    for (let i = 0; i < 512; i++) {
      const x = i / 511;
      const spec = (0.55 + 0.35 * Math.sin(t * 3.1 + x * 9)) * Math.exp(-x * 6);
      const wave = 0.5 + 0.3 * Math.sin(x * 40 + t * 12) * 0.5;
      out[i] = Math.max(0, Math.min(255, Math.round(spec * 255)));
      out[512 + i] = Math.max(0, Math.min(255, Math.round(wave * 255)));
    }
  }

  function create(canvas) {
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: false, premultipliedAlpha: false });
    if (!gl) throw new Error("This device can't draw shader previews (no WebGL 2)");
    const floatBuffers = !!gl.getExtension('EXT_color_buffer_float');

    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);

    function tex(w, h, internal, format, type, data, wrap, filter) {
      const t = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, t);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, internal, w, h, 0, format, type, data);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter || gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter || gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap || gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap || gl.CLAMP_TO_EDGE);
      return { t, w, h };
    }

    const noiseData = new Uint8Array(256 * 256 * 4);
    for (let i = 0; i < noiseData.length; i++) noiseData[i] = Math.floor(Math.random() * 256);
    const noise = tex(256, 256, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, noiseData, gl.REPEAT);
    const audioData = new Uint8Array(512 * 2);
    const audio = tex(512, 2, gl.R8, gl.RED, gl.UNSIGNED_BYTE, audioData);
    const keyboard = tex(256, 3, gl.R8, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array(256 * 3), null, gl.NEAREST);
    const blank = tex(1, 1, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));

    let analyser = null;
    let freq = null;
    let wave = null;
    let passes = [];
    let buffers = {};
    let media = {};
    let frame = 0;
    let started = 0;
    let lastT = 0;
    let raf = 0;
    let lastDraw = 0;
    let size = [0, 0];
    let failed = '';

    function compile(type, src) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
        const log = gl.getShaderInfoLog(s) || 'it would not compile';
        gl.deleteShader(s);
        throw new Error(log);
      }
      return s;
    }

    function program(code, buffer, common) {
      const vs = compile(gl.VERTEX_SHADER, VERTEX);
      let fs;
      try {
        fs = compile(gl.FRAGMENT_SHADER, fragment(code, buffer, common));
      } catch (e) {
        gl.deleteShader(vs);
        throw e;
      }
      const p = gl.createProgram();
      gl.attachShader(p, vs);
      gl.attachShader(p, fs);
      gl.bindAttribLocation(p, 0, 'p');
      gl.linkProgram(p);
      gl.deleteShader(vs);
      gl.deleteShader(fs);
      if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
        const log = gl.getProgramInfoLog(p) || 'it would not link';
        gl.deleteProgram(p);
        throw new Error(log);
      }
      const u = {};
      for (const n of ['iResolution', 'iTime', 'iTimeDelta', 'iFrame', 'iMouse', 'iDate', 'iSampleRate', 'iChannelTime', 'iChannelResolution', 'iChannel0', 'iChannel1', 'iChannel2', 'iChannel3']) {
        u[n] = gl.getUniformLocation(p, n) || gl.getUniformLocation(p, n + '[0]');
      }
      return { p, u };
    }

    function freeShader() {
      for (const ps of passes) gl.deleteProgram(ps.prog.p);
      passes = [];
      for (const b of Object.values(buffers)) for (const x of b.t) {
        gl.deleteTexture(x.tex.t);
        gl.deleteFramebuffer(x.fbo);
      }
      buffers = {};
      for (const m of Object.values(media)) {
        if (m.tex) gl.deleteTexture(m.tex.t);
        if (m.video) {
          m.video.pause();
          m.video.removeAttribute('src');
          m.video.load();
        }
      }
      media = {};
    }

    function bufferTex(w, h) {
      const t = floatBuffers ? tex(w, h, gl.RGBA16F, gl.RGBA, gl.HALF_FLOAT, null) : tex(w, h, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, null);
      const fbo = gl.createFramebuffer();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t.t, 0);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      return { tex: t, fbo };
    }

    function makeBuffers() {
      for (const b of Object.values(buffers)) for (const x of b.t) {
        gl.deleteTexture(x.tex.t);
        gl.deleteFramebuffer(x.fbo);
      }
      buffers = {};
      for (const ps of passes) {
        if (ps.type !== 'buffer') continue;
        const letter = ps.name.slice(-1).toUpperCase();
        buffers[letter] = { t: [bufferTex(size[0], size[1]), bufferTex(size[0], size[1])], cur: 0 };
      }
    }

    // A picture or a clip a visual reads ("texture:<file>" / "video:<file>"). url(name) says where to get it.
    function loadMedia(kind, url) {
      const m = /^(texture|video):(.+)$/.exec(kind);
      if (!m || media[kind]) return;
      const name = m[2].split(/[\\/]/).pop();
      const src = url && url(name);
      const entry = { tex: null, video: null, missing: !src };
      media[kind] = entry;
      if (!src) return;
      if (m[1] === 'texture') {
        const img = new Image();
        img.crossOrigin = 'anonymous';
        img.onload = () => {
          if (media[kind] !== entry) return;
          const t = gl.createTexture();
          gl.bindTexture(gl.TEXTURE_2D, t);
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);   // GL textures start at the bottom row, as in Lazy Mixtape Maker
          try {
            gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
          } catch (e) {
            gl.deleteTexture(t);
            entry.missing = true;
            return;
          } finally {
            gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
          }
          gl.generateMipmap(gl.TEXTURE_2D);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT);
          entry.tex = { t, w: img.naturalWidth, h: img.naturalHeight };
        };
        img.onerror = () => {
          entry.missing = true;
        };
        img.src = src;
      } else {
        const v = document.createElement('video');
        v.crossOrigin = 'anonymous';
        v.muted = true;
        v.loop = true;
        v.playsInline = true;
        v.preload = 'auto';
        v.src = src;
        v.onerror = () => {
          entry.missing = true;
        };
        entry.video = v;
        const p = v.play();
        if (p && p.catch) p.catch(() => {});
      }
    }

    function videoFrame(entry) {
      const v = entry.video;
      if (!v || v.readyState < 2 || !v.videoWidth) return;
      if (!entry.tex) {
        entry.tex = tex(v.videoWidth, v.videoHeight, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, null, gl.REPEAT);
      }
      gl.bindTexture(gl.TEXTURE_2D, entry.tex.t);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
      try {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, v);
        entry.tex.w = v.videoWidth;
        entry.tex.h = v.videoHeight;
      } catch (e) {
        entry.missing = true;
      }
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    }

    function channelTex(kind, isNone) {
      if (kind && kind.startsWith('buffer:')) {
        const b = buffers[kind.slice(7)];
        return b ? b.t[b.cur].tex : noise;
      }
      if (kind === 'audio') return audio;
      if (kind === 'keyboard') return keyboard;
      if (kind && /^(texture|video):/.test(kind)) {
        const e = media[kind];
        if (e && e.video) videoFrame(e);
        return e && e.tex ? e.tex : noise;
      }
      return isNone ? blank : noise;
    }

    function drawPass(ps, t, dt) {
      gl.useProgram(ps.prog.p);
      const u = ps.prog.u;
      const sizes = [];
      for (let ch = 0; ch < 4; ch++) {
        let kind = ps.inputs ? ps.inputs[String(ch)] : ch === 0 ? 'audio' : 'noise';
        const tx = channelTex(kind, !kind);
        gl.activeTexture(gl.TEXTURE0 + ch);
        gl.bindTexture(gl.TEXTURE_2D, tx.t);
        if (u['iChannel' + ch]) gl.uniform1i(u['iChannel' + ch], ch);
        sizes.push(tx.w, tx.h, 1);
      }
      if (u.iResolution) gl.uniform3f(u.iResolution, size[0], size[1], 1);
      if (u.iTime) gl.uniform1f(u.iTime, t);
      if (u.iTimeDelta) gl.uniform1f(u.iTimeDelta, dt);
      if (u.iFrame) gl.uniform1i(u.iFrame, frame);
      if (u.iMouse) gl.uniform4f(u.iMouse, 0, 0, 0, 0);
      if (u.iDate) gl.uniform4f(u.iDate, 2026, 1, 1, t);
      if (u.iSampleRate) gl.uniform1f(u.iSampleRate, SAMPLE_RATE);
      if (u.iChannelTime) gl.uniform1fv(u.iChannelTime, [t, t, t, t]);
      if (u.iChannelResolution) gl.uniform3fv(u.iChannelResolution, sizes);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    }

    function fitSize() {
      const dpr = Math.min(2, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);
      const w = Math.max(16, Math.round((canvas.clientWidth || canvas.width || 320) * dpr));
      const h = Math.max(9, Math.round((canvas.clientHeight || canvas.height || 180) * dpr));
      if (w !== size[0] || h !== size[1]) {
        canvas.width = w;
        canvas.height = h;
        size = [w, h];
        makeBuffers();
        frame = 0;
      }
    }

    function updateAudio(t) {
      if (analyser) {
        analyser.getByteFrequencyData(freq);
        analyser.getByteTimeDomainData(wave);
        audioData.set(freq.subarray(0, 512), 0);
        audioData.set(wave.subarray(0, 512), 512);
      } else fakeAudio(t, audioData);
      gl.bindTexture(gl.TEXTURE_2D, audio.t);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, 512, 2, gl.RED, gl.UNSIGNED_BYTE, audioData);
    }

    function draw(now) {
      raf = requestAnimationFrame(draw);
      if (now - lastDraw < 1000 / FPS - 2) return;
      if (!passes.length) return;
      fitSize();
      const t = (now - started) / 1000;
      const dt = lastDraw ? Math.min(0.25, (now - lastDraw) / 1000) : 1 / FPS;
      lastDraw = now;
      lastT = t;
      updateAudio(t);
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      gl.viewport(0, 0, size[0], size[1]);
      for (const ps of passes) {
        if (ps.type !== 'buffer') continue;
        const b = buffers[ps.name.slice(-1).toUpperCase()];
        const w = 1 - b.cur;
        gl.bindFramebuffer(gl.FRAMEBUFFER, b.t[w].fbo);
        drawPass(ps, t, dt);
        b.cur = w;
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      const img = passes.filter((p) => p.type === 'image').pop();
      if (img) drawPass(img, t, dt);
      frame++;
    }

    return {
      // Show a visual (a Lazy Mixtape Maker visual, see visuals.js). mediaUrl(name) gives the address of a picture
      // or clip it uses. Returns '' when it's showing, otherwise why it can't.
      load(shader, mediaUrl) {
        freeShader();
        failed = '';
        frame = 0;
        started = performance.now();
        if (!shader || (shader.kind && shader.kind !== 'shadertoy')) {
          failed = "Lazy Mixtape Maker draws this one with its own engine, so it can't be previewed here.";
          return failed;
        }
        const raw = shader.passes && shader.passes.length ? shader.passes : [{ name: 'Image', type: 'image', code: shader.source, inputs: null }];
        const common = (raw.find((p) => p.type === 'common') || {}).code || '';
        try {
          for (const p of raw) {
            if (p.type === 'common') continue;
            passes.push({ name: p.name || 'Image', type: p.type === 'buffer' ? 'buffer' : 'image', inputs: p.inputs || null,
              prog: program(p.code, p.type === 'buffer', common) });
          }
          if (!passes.some((p) => p.type === 'image')) throw new Error('it has no Image pass');
        } catch (e) {
          freeShader();
          const first = String(e.message || e).split('\n').find((l) => l.trim()) || '';
          failed = `The preview couldn't draw this visual (${first.slice(0, 160)}). Lazy Mixtape Maker's renderer is a bit more forgiving, so it may still work there.`;
          return failed;
        }
        size = [0, 0];
        fitSize();
        for (const ps of passes) for (const k of Object.values(ps.inputs || {})) loadMedia(k, mediaUrl);
        return '';
      },
      // Pictures or clips the visual wanted that couldn't be found.
      missingMedia() {
        return Object.entries(media).filter(([, e]) => e.missing).map(([k]) => k.replace(/^(texture|video):/, ''));
      },
      // An AnalyserNode on the song that's playing, so the visual moves to the music; null for the stand-in pattern.
      setAnalyser(a) {
        analyser = a || null;
        if (analyser) {
          analyser.fftSize = 1024;
          analyser.smoothingTimeConstant = 0.7;
          analyser.minDecibels = -100;
          analyser.maxDecibels = -30;
          freq = new Uint8Array(analyser.frequencyBinCount);
          wave = new Uint8Array(analyser.fftSize);
        }
      },
      start() {
        if (!raf && passes.length) {
          started = performance.now() - lastT * 1000;
          lastDraw = 0;
          raf = requestAnimationFrame(draw);
        }
        for (const m of Object.values(media)) if (m.video) m.video.play().catch(() => {});
      },
      stop() {
        if (raf) cancelAnimationFrame(raf);
        raf = 0;
        for (const m of Object.values(media)) if (m.video) m.video.pause();
      },
      get running() {
        return !!raf;
      },
      get error() {
        return failed;
      },
      get frames() {
        return frame;
      },
      destroy() {
        this.stop();
        freeShader();
        for (const x of [noise, audio, keyboard, blank]) gl.deleteTexture(x.t);
        gl.deleteBuffer(vbo);
        const lose = gl.getExtension('WEBGL_lose_context');
        if (lose) lose.loseContext();
      },
    };
  }

  return { create, supported, fragment, fakeAudio };
});
