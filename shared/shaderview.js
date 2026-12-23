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

  // What every pass sees, as in Lazy Mixtape Maker's visuals.py (_UNIFORMS); the iChannels are declared after it,
  // each with the sampler its input needs.
  const HEADER = `#version 300 es
precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler3D;
precision highp samplerCube;
uniform vec3  iResolution;
uniform float iTime;
uniform float iTimeDelta;
uniform float iFrameRate;
uniform int   iFrame;
uniform vec4  iMouse;
uniform vec4  iDate;
uniform float iSampleRate;
uniform float iChannelTime[4];
uniform vec3  iChannelResolution[4];
`;
  const HEADER_TAIL = `out vec4 _lmm_fragColor;
#define texture2D texture
#define textureCube texture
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
  // A Volume pass fills a 3D texture and a Cube pass a cubemap (Lazy Mixtape Maker's _FOOTER_VOLUME / _FOOTER_CUBE).
  const FOOTER_VOLUME = `
uniform float _lmm_vz;
uniform float _lmm_vy;
void main(){
    vec4 c = vec4(0.0);
    mainVolume(c, vec3(gl_FragCoord.x, gl_FragCoord.y - _lmm_vy, _lmm_vz + 0.5));
    _lmm_fragColor = c;
}
`;
  const FOOTER_CUBE = `
uniform int _lmm_face;
uniform float _lmm_fy;
void main(){
    vec2 f = vec2(gl_FragCoord.x, gl_FragCoord.y - _lmm_fy);
    vec2 st = f / iResolution.xy * 2.0 - 1.0;
    float sc = st.x, tc = st.y;
    vec3 d;
    if (_lmm_face == 0) d = vec3(1.0, -tc, -sc);
    else if (_lmm_face == 1) d = vec3(-1.0, -tc, sc);
    else if (_lmm_face == 2) d = vec3(sc, 1.0, tc);
    else if (_lmm_face == 3) d = vec3(sc, -1.0, -tc);
    else if (_lmm_face == 4) d = vec3(sc, -tc, 1.0);
    else d = vec3(-sc, -tc, -1.0);
    vec4 c = vec4(0.0);
    mainCubemap(c, f, vec3(0.0), normalize(d));
    _lmm_fragColor = c;
}
`;
  const FOOTERS = { image: FOOTER, buffer: FOOTER_BUFFER, volume: FOOTER_VOLUME, cubemap: FOOTER_CUBE };
  const SAMPLE_RATE = 44100;
  const FPS = 30;

  // Lazy Mixtape Maker's song uniforms (songclock.py): a visual gets the ones it uses and doesn't declare itself.
  const SONG = { iBpm: 'float', iBeat: 'float', iBar: 'float', iSongTime: 'float', iSongLength: 'float', iSongProgress: 'float',
    iSection: 'int', iSectionProgress: 'float', iEnergy: 'float', iDrop: 'float', iSongIndex: 'int', iSongBpm: 'float',
    iFirstBeat: 'float', iDropTimes: 'float' };
  const SONG_ARRAYS = { iDropTimes: 8 };
  function songDeclarations(code) {
    let out = /\bLAZY_MIXTAPE_MAKER\b/.test(code) ? '#define LAZY_MIXTAPE_MAKER 1\n' : '';
    for (const [name, typ] of Object.entries(SONG)) {
      if (new RegExp(`\\b${name}\\b`).test(code) && !new RegExp(`\\b(float|int|uint|bool|vec\\d)\\s+${name}\\b`).test(code)) {
        out += `uniform ${typ} ${name}${SONG_ARRAYS[name] ? `[${SONG_ARRAYS[name]}]` : ''};\n`;
      }
    }
    return out;
  }

  // The sampler an input needs: cubemaps samplerCube, 3D textures sampler3D, the rest sampler2D (visuals.py).
  function samplerType(kind) {
    const k = String(kind || '');
    if (/^(cube|cubetex):/.test(k)) return 'samplerCube';
    if (/^(volume|volnoise):/.test(k)) return 'sampler3D';
    return 'sampler2D';
  }

  // Lazy Mixtape Maker's clean-up of pasted code (glsl_compat.clean): Windows line ends, characters outside plain
  // ASCII (in comments, usually) and WebGL extension lines.
  function clean(src) {
    return String(src || '').replace(/\uFEFF/g, '').replace(/\r\n?/g, '\n').replace(/[^\x00-\x7F]/g, ' ')
      .replace(/^[ \t]*#[ \t]*extension[ \t]+GL_(OES|EXT)_[A-Za-z_]+[^\n]*$/gm, '');
  }

  function stripVersion(s) {
    return String(s || '').replace(/^\s*#version[^\n]*\n?/gm, '');
  }

  // kind: image | buffer | volume | cubemap (true/false: buffer/image, as before)
  function fragment(code, kind, common, inputs) {
    if (kind === true) kind = 'buffer';
    if (!kind) kind = 'image';
    let src = stripVersion(code);
    if (common) src = stripVersion(common) + '\n' + src;
    src = clean(src);
    let chans = '';
    for (let i = 0; i < 4; i++) chans += `uniform ${samplerType((inputs || {})[String(i)])} iChannel${i};\n`;
    // "#line 1" keeps error line numbers matching the code you see
    return HEADER + songDeclarations(src) + chans + HEADER_TAIL + '#line 1\n' + src + '\n' + (FOOTERS[kind] || FOOTER);
  }

  // The passes a visual is drawn with (a plain visual is one Image pass reading the music on channel 0).
  function passList(shader) {
    return shader.passes && shader.passes.length ? shader.passes : [{ name: 'Image', type: 'image', code: shader.source, inputs: null }];
  }

  // Whether a Shadertoy visual compiles, pass by pass, as Lazy Mixtape Maker checks it before adding it:
  // '' if it does, otherwise which pass and why. MilkDrop presets aren't compiled (Lazy Mixtape Maker reads them
  // with its own engine). null when this device can't check (no WebGL 2).
  let checkGl = null;
  function check(shader) {
    if (!shader) return 'There is no shader.';
    if (shader.kind && shader.kind !== 'shadertoy') return '';
    if (!String(shader.source || '').includes('mainImage') && !(shader.passes || []).some((p) => String(p.code || '').includes('mainImage'))) {
      return "No mainImage function found - paste the Shadertoy 'Image' code.";
    }
    if (checkGl && checkGl.isContextLost()) checkGl = null;   // (a phone can take the graphics away)
    if (!checkGl) {
      try {
        const c = document.createElement('canvas');
        c.width = 4;
        c.height = 4;
        checkGl = c.getContext('webgl2');
      } catch (e) {
        checkGl = null;
      }
      if (!checkGl) return null;
    }
    const gl = checkGl;
    const raw = passList(shader);
    const common = (raw.find((p) => p.type === 'common') || {}).code || '';
    for (const p of raw) {
      if (p.type === 'common') continue;
      const type = ['buffer', 'volume', 'cubemap'].includes(p.type) ? p.type : 'image';
      const src = fragment(p.code, type, common, p.inputs || null);
      const s = gl.createShader(gl.FRAGMENT_SHADER);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      const ok = gl.getShaderParameter(s, gl.COMPILE_STATUS);
      const log = ok ? '' : gl.getShaderInfoLog(s) || 'it would not compile';
      gl.deleteShader(s);
      if (!ok) {
        const lines = log.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 3)
          .map((l) => l.replace(/^ERROR:\s*\d+:(\d+):\s*/, 'line $1: '));
        return `${raw.length > 1 ? `${p.name || 'Image'}: ` : ''}${lines.join('; ')}`;
      }
    }
    return '';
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
    // Stand-ins for cubemap and 3D inputs (a Cube or Volume pass, or a cubemap picture).
    const blankCube = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, blankCube);
    for (let f = 0; f < 6; f++) gl.texImage2D(gl.TEXTURE_CUBE_MAP_POSITIVE_X + f, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    gl.texParameteri(gl.TEXTURE_CUBE_MAP, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    const blank3d = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_3D, blank3d);
    gl.texImage3D(gl.TEXTURE_3D, 0, gl.RGBA8, 1, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.bindTexture(gl.TEXTURE_3D, null);
    gl.bindTexture(gl.TEXTURE_CUBE_MAP, null);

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
    // What the preview has drawn, to tell "it shows" from "the screen stays black" (read back from a few frames).
    let probes = 0;
    let lit = false;
    let lastProbe = null;
    let contextLost = false;
    // A phone takes the graphics away now and then (when you switch apps, say). The app makes a new preview then.
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      contextLost = true;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
    });
    function probe() {
      const w = size[0];
      const h = size[1];
      const px = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
      let max = 0;
      for (let i = 0; i < px.length; i += 4 * 7) max = Math.max(max, px[i], px[i + 1], px[i + 2]);
      probes++;
      if (max > 3) lit = true;
      lastProbe = { frame, max, error: gl.getError() };
    }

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

    function program(code, kind, common, inputs) {
      const vs = compile(gl.VERTEX_SHADER, VERTEX);
      let fs;
      try {
        fs = compile(gl.FRAGMENT_SHADER, fragment(code, kind, common, inputs));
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
      for (const n of ['iResolution', 'iTime', 'iTimeDelta', 'iFrameRate', 'iFrame', 'iMouse', 'iDate', 'iSampleRate', 'iChannelTime', 'iChannelResolution', 'iChannel0', 'iChannel1', 'iChannel2', 'iChannel3', ...Object.keys(SONG)]) {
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
        const st = samplerType(kind);
        const tx = st === 'sampler2D' ? channelTex(kind, !kind) : { t: null, w: 1, h: 1 };
        gl.activeTexture(gl.TEXTURE0 + ch);
        if (st === 'samplerCube') gl.bindTexture(gl.TEXTURE_CUBE_MAP, blankCube);
        else if (st === 'sampler3D') gl.bindTexture(gl.TEXTURE_3D, blank3d);
        else gl.bindTexture(gl.TEXTURE_2D, tx.t);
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
      if (u.iFrameRate) gl.uniform1f(u.iFrameRate, FPS);
      // the song uniforms: a steady 120 BPM song for the preview
      const beat = t * 2;
      if (u.iBpm) gl.uniform1f(u.iBpm, 120);
      if (u.iSongBpm) gl.uniform1f(u.iSongBpm, 120);
      if (u.iBeat) gl.uniform1f(u.iBeat, beat);
      if (u.iBar) gl.uniform1f(u.iBar, beat / 4);
      if (u.iSongTime) gl.uniform1f(u.iSongTime, t);
      if (u.iSongLength) gl.uniform1f(u.iSongLength, 180);
      if (u.iSongProgress) gl.uniform1f(u.iSongProgress, Math.min(1, t / 180));
      if (u.iSection) gl.uniform1i(u.iSection, Math.floor(beat / 32) % 2 ? 2 : 1);
      if (u.iSectionProgress) gl.uniform1f(u.iSectionProgress, (beat % 32) / 32);
      if (u.iEnergy) gl.uniform1f(u.iEnergy, 0.6);
      if (u.iDrop) gl.uniform1f(u.iDrop, 0);
      if (u.iSongIndex) gl.uniform1i(u.iSongIndex, 0);
      if (u.iFirstBeat) gl.uniform1f(u.iFirstBeat, 0);
      if (u.iDropTimes) gl.uniform1fv(u.iDropTimes, [-1, -1, -1, -1, -1, -1, -1, -1]);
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

    // One frame of every pass at time t; returns the Image pass (or undefined).
    function renderOnce(t, dt) {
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
      return img;
    }

    function draw(now) {
      if (gl.isContextLost()) {
        raf = 0;
        return;
      }
      raf = requestAnimationFrame(draw);
      if (now - lastDraw < 1000 / FPS - 2) return;
      if (!passes.length) return;
      fitSize();
      const t = (now - started) / 1000;
      const dt = lastDraw ? Math.min(0.25, (now - lastDraw) / 1000) : 1 / FPS;
      lastDraw = now;
      lastT = t;
      updateAudio(t);
      const img = renderOnce(t, dt);
      if (img && (frame < 2 || (frame % 30 === 0 && frame <= 300))) {
        try {
          probe();
        } catch (e) {
          // reading back is only a check
        }
      }
      frame++;
    }

    return {
      // Show a visual (a Lazy Mixtape Maker visual, see visuals.js). mediaUrl(name) gives the address of a picture
      // or clip it uses. Returns '' when it's showing, otherwise why it can't.
      load(shader, mediaUrl) {
        freeShader();
        failed = '';
        frame = 0;
        probes = 0;
        lit = false;
        lastProbe = null;
        started = performance.now();
        if (!shader || (shader.kind && shader.kind !== 'shadertoy')) {
          failed = "Lazy Mixtape Maker draws this one with its own engine, so it can't be previewed here.";
          return failed;
        }
        const raw = shader.passes && shader.passes.length ? shader.passes : [{ name: 'Image', type: 'image', code: shader.source, inputs: null }];
        const common = (raw.find((p) => p.type === 'common') || {}).code || '';
        try {
          for (const p of raw) {
            // Cube and Volume passes aren't drawn in the preview (what reads them gets a blank one)
            if (p.type === 'common' || p.type === 'cubemap' || p.type === 'volume') continue;
            const type = p.type === 'buffer' ? 'buffer' : 'image';
            passes.push({ name: p.name || 'Image', type, inputs: p.inputs || null, prog: program(p.code, type, common, p.inputs || null) });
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
      // A small still picture of the loaded visual, as Lazy Mixtape Maker makes its own (thumbs.py: the frame `at`
      // seconds in, with buffers built up frame by frame and the stand-in music). Returns a JPEG data: URL, or ''.
      // Stops early (with the frame it reached) if the visual is too slow to draw on this device.
      async snapshot({ at = 4, w = 160, h = 90, maxMs = 2500, mediaWaitMs = 1500 } = {}) {
        if (!passes.length || gl.isContextLost()) return '';
        this.stop();
        // wait a moment for its pictures to load (missing ones are noise, as in Lazy Mixtape Maker)
        const until = performance.now() + mediaWaitMs;
        while (Object.values(media).some((m) => !m.tex && !m.missing && !m.video) && performance.now() < until) {
          await new Promise((r) => setTimeout(r, 50));
        }
        canvas.width = w;
        canvas.height = h;
        size = [w, h];
        makeBuffers();
        const n = Math.max(1, Math.round(at * FPS));
        let img;
        let busy = 0;
        for (frame = 0; frame < n; frame++) {
          const t1 = performance.now();
          const t = frame / FPS;
          updateAudio(t);
          img = renderOnce(t, 1 / FPS);
          if (frame % 10 === 9 && frame < n - 1) {
            gl.finish();
            busy += performance.now() - t1;
            if (busy > maxMs) break;
            await new Promise((r) => setTimeout(r, 0));   // (the app stays usable while it draws)
            if (gl.isContextLost()) return '';
          } else busy += performance.now() - t1;
        }
        if (!img || gl.isContextLost()) return '';
        return canvas.toDataURL('image/jpeg', 0.82);
      },
      // The graphics were taken away: this preview can't draw any more (make a new one on a fresh canvas).
      get lost() {
        return contextLost || gl.isContextLost();
      },
      // How the drawing is going, for a message when the screen stays black.
      diagnostics() {
        let renderer = '';
        try {
          const ext = gl.getExtension('WEBGL_debug_renderer_info');
          renderer = String(gl.getParameter(ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER) || '');
        } catch (e) {
          renderer = '';
        }
        return { frames: frame, probes, lit, last: lastProbe, renderer, size: [...size], floatBuffers, error: gl.getError(), lost: this.lost };
      },
      get frames() {
        return frame;
      },
      destroy() {
        this.stop();
        freeShader();
        for (const x of [noise, audio, keyboard, blank]) gl.deleteTexture(x.t);
        gl.deleteTexture(blankCube);
        gl.deleteTexture(blank3d);
        gl.deleteBuffer(vbo);
        const lose = gl.getExtension('WEBGL_lose_context');
        if (lose) lose.loseContext();
      },
    };
  }

  return { create, supported, fragment, fakeAudio, check, samplerType };
});
