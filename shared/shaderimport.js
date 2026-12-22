// Imports visuals the way Lazy Mixtape Maker does (lazy_mixtape_maker/visuals.py ShaderLibrary.import_files,
// _import_one, add_milk, parse_shadertoy_json): Shadertoy ZIPs (the browser extension's "Export ZIP", any number
// of shaders with the pictures and clips they use), Shadertoy JSON (one shader, or a whole profile), Shadertoy
// code pasted or in a .glsl / .frag / .fs / .txt file, and MilkDrop presets (.milk, with the pictures they read).
//
// Each visual comes out exactly as Lazy Mixtape Maker embeds one in a mix (extra.shaders): its fields, plus
// `_media` (pictures and clips a Shadertoy visual reads, base64) and `_milk_files` (pictures a preset reads), so
// Lazy Mixtape Maker's own import_embedded can add it to its library with the same id.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.HelperShaderImport = factory();
}(typeof self !== 'undefined' ? self : this, () => {
  const MEDIA_EXT = ['.jpg', '.jpeg', '.png', '.bmp', '.gif', '.webp', '.tga', '.dds', '.mp4', '.webm', '.ogv', '.mov', '.mkv', '.avi'];
  const CODE_EXT = ['.json', '.milk', '.glsl', '.frag', '.fs', '.txt'];
  const MILK_TEX = ['.jpg', '.jpeg', '.png', '.bmp', '.tga', '.dds'];
  const NOTES = ['readme.txt', 'license.txt', 'licence.txt'];
  const FILE_MAX = 20 * 1024 * 1024;   // Lazy Mixtape Maker leaves bigger files out of a mix too
  const ZIP_MAX = 512 * 1024 * 1024;
  const MILK_KEYS = new Set(['zoom', 'rot', 'warp', 'fdecay', 'nwavemode', 'wave_r', 'wave_g', 'wave_b', 'wave_a', 'ob_size', 'ib_size',
    'frating', 'fgammaadj', 'fvideoechozoom', 'milkdrop_preset_version', 'psversion', 'decay', 'cx', 'cy', 'dx',
    'dy', 'sx', 'sy', 'fwavescale', 'badditivewaves', 'bwavedots', 'echo_zoom', 'mv_x', 'mv_y']);
  const BUILTIN_TEX = /^(main|blur\d|noise_(lq|mq|hq)(_lite)?|noisevol_(lq|hq)|rand\d+(_.*)?)$/;
  const BUFFER_FILES = { buffer00: 'A', buffer01: 'B', buffer02: 'C', buffer03: 'D' };
  const PASS_KIND = { buffer: 'buffer', cubemap: 'cube', volume: 'volume' };

  const ext = (n) => {
    const m = /\.[^./\\]+$/.exec(String(n));
    return m ? m[0].toLowerCase() : '';
  };
  const base = (n) => String(n).split(/[\\/]/).pop();
  const stemOf = (n) => base(n).replace(/\.[^.]+$/, '');

  function newId() {
    const b = new Uint8Array(5);
    (globalThis.crypto || require('crypto').webcrypto).getRandomValues(b);
    return Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  }
  function stamp(d = new Date()) {
    const p = (x) => String(x).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
  }
  function b64(bytes) {
    if (typeof Buffer !== 'undefined' && Buffer.from) return Buffer.from(bytes).toString('base64');
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }
  const text = (bytes) => new TextDecoder('utf-8').decode(bytes);

  // ---------------------------------------------------------------- MilkDrop (lazy_mixtape_maker/milkdrop.py)
  function looksLikePreset(t) {
    if (!t || t.includes('mainImage')) return false;
    if (/^\s*\[preset\d*\]\s*$/im.test(t)) return true;
    const keys = new Set([...t.matchAll(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=/gm)].map((m) => m[1].toLowerCase()));
    const known = [...keys].filter((k) => MILK_KEYS.has(k)).length;
    const code = [...keys].some((k) => /^(per_frame_|per_pixel_|warp_|comp_|wavecode_|shapecode_)/.test(k));
    return known >= 2 || (code && known >= 1);
  }
  function presetName(fileName) {
    let name = stemOf(fileName).split(/\s+---\s+|\s+nz\+/)[0].replace(/_/g, ' ');
    name = name.replace(/\s+/g, ' ').replace(/^[\s-]+|[\s-]+$/g, '');
    return name.length > 60 ? `${name.slice(0, 57).replace(/[\s,-]+$/, '')}…` : (name || 'MilkDrop preset');
  }
  function referencedTextures(t) {
    const out = new Set();
    for (const m of String(t || '').matchAll(/sampler_([A-Za-z0-9_]+)/g)) {
      const n = m[1].toLowerCase().replace(/^(fw|fc|pw|pc)_/, '');
      if (!BUILTIN_TEX.test(n)) out.add(n);
    }
    return out;
  }

  // ---------------------------------------------------------------- Shadertoy JSON
  function previzKind(fname) {
    const n = String(fname).toLowerCase().replace(/\.[^.]*$/, '');
    if (BUFFER_FILES[n]) return `buffer:${BUFFER_FILES[n]}`;
    const m = /^(cubemap|volume)0([0-3])$/.exec(n);
    if (m) return `${m[1] === 'cubemap' ? 'cube' : 'volume'}:${'ABCD'[Number(m[2])]}`;
    if (n === 'keyboard') return 'keyboard';
    if (n === 'webcam') return 'noise';
    return null;
  }

  function shadertoyEntries(t) {
    let data;
    try {
      data = JSON.parse(t);
    } catch (e) {
      return [];
    }
    const items = Array.isArray(data) ? data : data && typeof data === 'object' ? (Array.isArray(data.Shaders) ? data.Shaders : [data]) : [];
    const out = [];
    for (let d of items) {
      if (d && typeof d === 'object' && d.Shader) d = d.Shader;
      if (d && typeof d === 'object' && Array.isArray(d.renderpass)) out.push(d);
    }
    return out;
  }

  // One Shadertoy shader object -> { name, author, code, warnings, passes } (as parse_shadertoy_json)
  function parseShadertoy(data) {
    if (data && data.error) throw new Error(`Shadertoy said: ${data.error}`);
    const info = data.info || {};
    const rps = Array.isArray(data.renderpass) ? data.renderpass : [];
    const image = rps.find((p) => p.type === 'image');
    if (!image) throw new Error("That JSON has no Image pass (sound / cubemap-only shaders can't be used).");
    const warnings = [];
    if (rps.some((p) => p.type === 'sound')) warnings.push("This shader makes its own sound. That sound is muted and not used; the video uses your mix's audio.");
    const common = rps.filter((p) => p.type === 'common').map((p) => p.code || '').join('\n');
    const outIds = {};
    for (const p of rps) {
      if (['buffer', 'cubemap', 'volume'].includes(p.type)) {
        const letter = (String(p.name || '').slice(-1) || 'A').toUpperCase();
        for (const o of p.outputs || []) outIds[String(o.id)] = `${PASS_KIND[p.type]}:${letter}`;
      }
    }
    const unsupported = new Set();
    const kindOf = (inp) => {
      const ct = inp.ctype || inp.type;
      const fp = String(inp.filepath || inp.src || '').replace(/\\/g, '/');
      const fname = fp.split('/').pop();
      if (outIds[String(inp.id)]) return outIds[String(inp.id)];
      const k = fp.includes('/previz/') || ct === 'buffer' || ct === 'keyboard' ? previzKind(fname) : null;
      if (k) return k;
      if (ct === 'buffer') return 'buffer:A';
      if (['music', 'musicstream', 'mic'].includes(ct)) return 'audio';
      if (ct === 'keyboard') return 'keyboard';
      if (ct === 'volume') return fname.includes('27012b4e') ? 'volnoise:grey' : 'volnoise:rgba';
      if (ct === 'cubemap') return fname ? `cubetex:${fname}` : 'cubetex:';
      if (ct === 'texture' || ct === 'video') {
        if (fname && MEDIA_EXT.includes(ext(fname))) return `${ct === 'video' ? 'video' : 'texture'}:${fname}`;
        if (ct === 'video') unsupported.add(ct);
        return 'noise';
      }
      if (ct === 'webcam') unsupported.add(ct);
      return 'noise';
    };
    const samplersOf = (p) => {
      const out = {};
      for (const i of p.inputs || []) {
        const s = i.sampler || {};
        out[String(i.channel || 0)] = { filter: String(s.filter || ''), wrap: String(s.wrap || ''), vflip: String(s.vflip ?? 'true').toLowerCase() !== 'false' };
      }
      return out;
    };
    const inputsOf = (p) => Object.fromEntries((p.inputs || []).map((i) => [String(i.channel || 0), kindOf(i)]));
    const passes = [];
    if (rps.some((p) => ['buffer', 'cubemap', 'volume'].includes(p.type))) {
      const order = { 'Volume A': -2, 'Cube A': -1, 'Buffer A': 0, 'Buffer B': 1, 'Buffer C': 2, 'Buffer D': 3 };
      const list = rps.filter((p) => ['buffer', 'cubemap', 'volume', 'image'].includes(p.type))
        .map((p, i) => ({ p, i })).sort((a, b) => ((order[a.p.name] ?? 9) - (order[b.p.name] ?? 9)) || a.i - b.i).map((x) => x.p);
      for (const p of list) passes.push({ name: p.name || 'Image', type: p.type, code: p.code || '', inputs: inputsOf(p), samplers: samplersOf(p) });
      if (common.trim()) passes.unshift({ name: 'Common', type: 'common', code: common, inputs: {} });
    } else {
      const ins = inputsOf(image);
      if (Object.keys(ins).length) {
        if (common.trim()) passes.push({ name: 'Common', type: 'common', code: common, inputs: {} });
        passes.push({ name: 'Image', type: 'image', code: image.code || '', inputs: ins, samplers: samplersOf(image) });
      }
    }
    if (unsupported.size) warnings.push(`Uses inputs (${[...unsupported].sort().join(', ')}) that aren't available offline; they're replaced with noise.`);
    const code = (common ? `${common}\n` : '') + (image.code || '');
    return { name: info.name || 'Imported shader', author: info.username || '', code, warnings, passes, id: String(info.id || '') };
  }

  function mediaNames(passes) {
    const out = new Set();
    for (const p of passes || []) for (const k of Object.values(p.inputs || {})) {
      const m = /^(texture|video):(.+)$/.exec(String(k));
      if (m) out.add(base(m[2]));
    }
    return out;
  }

  // ---------------------------------------------------------------- one visual, as Lazy Mixtape Maker keeps it
  function visual(fields) {
    return {
      id: newId(), name: String(fields.name || 'Imported shader').trim().slice(0, 80), source: fields.source,
      author: fields.author || '', origin: fields.origin || 'pasted', url: fields.url || '', energy: fields.energy || 'mid',
      warnings: fields.warnings || [], added: stamp(), passes: fields.passes || [], remix: {}, kind: fields.kind || 'shadertoy',
      category: fields.category || '',
    };
  }

  function milkVisual(t, name, origin, media) {
    const sh = visual({ name, source: t.endsWith('\n') ? t : `${t}\n`, origin, kind: 'milkdrop' });
    const want = referencedTextures(t);
    const files = {};
    for (const [n, bytes] of Object.entries(media || {})) {
      if (MILK_TEX.includes(ext(n)) && want.has(stemOf(n).toLowerCase()) && bytes.length < FILE_MAX) files[base(n)] = b64(bytes);
    }
    if (Object.keys(files).length) sh._milk_files = files;
    return sh;
  }

  // The visuals in one file's contents (as _import_one). media: files that came with it, by name -> bytes.
  function fromFile(name, bytes, media = {}, zipName = '') {
    const low = String(name).toLowerCase();
    const t = text(bytes);
    const stem = stemOf(name);
    if (low.endsWith('.milk') || looksLikePreset(t)) {
      return { shaders: [milkVisual(t, stem, 'pasted', media)], problems: [], missing: [] };
    }
    const s = t.trim().replace(/^\uFEFF/, '');
    if (!s || !'{['.includes(s[0])) {
      if (!['.glsl', '.frag', '.fs', '.txt'].some((e) => low.endsWith(e))) throw new Error('not a shader');
      if (!s.includes('mainImage')) throw new Error("there's no mainImage() in it, so it isn't Shadertoy code");
      const nm = zipName && ['image', 'shader', 'main'].includes(stem.toLowerCase()) ? zipName : stem;
      return { shaders: [visual({ name: nm, source: s, origin: 'file' })], problems: [], missing: [] };
    }
    const entries = shadertoyEntries(s);
    if (!entries.length) throw new Error("that JSON isn't a Shadertoy shader");
    const shaders = [];
    const problems = [];
    const lacking = [];
    for (const e of entries) {
      const title = (e.info && e.info.name) || '';
      try {
        const r = parseShadertoy(e);
        const url = /^[A-Za-z0-9]{6}$/.test(r.id) ? `https://www.shadertoy.com/view/${r.id}` : '';
        const sh = visual({ name: r.name !== 'Imported shader' ? r.name : (zipName || stem), source: r.code, author: r.author,
          origin: zipName ? 'shadertoy-zip' : 'shadertoy-json', url, warnings: r.warnings, passes: r.passes });
        const need = mediaNames(r.passes);
        const files = {};
        const missing = [];
        for (const n of need) {
          const hit = Object.keys(media).find((k) => base(k) === n);
          if (hit && media[hit].length < FILE_MAX) files[n] = b64(media[hit]);
          else missing.push(n);
        }
        if (Object.keys(files).length) sh._media = files;
        if (missing.length) lacking.push({ id: sh.id, name: sh.name, files: missing });
        shaders.push(sh);
      } catch (ex) {
        problems.push(title ? `"${title}" (${name}): ${ex.message}` : `${name}: ${ex.message}`);
      }
    }
    return { shaders, problems, missing: lacking };
  }

  // A ZIP's files: [{ name, bytes }] (as _import_zip)
  function fromZip(zipName, files) {
    const keep = files.filter((f) => !f.name.endsWith('/') && !f.name.includes('__MACOSX') && !base(f.name).startsWith('.'));
    if (keep.reduce((n, f) => n + f.bytes.length, 0) > ZIP_MAX) throw new Error("it's too big to be a shader download (over 512 MB unpacked)");
    const media = {};
    for (const f of keep) if (MEDIA_EXT.includes(ext(f.name))) media[base(f.name)] = f.bytes;
    const stem = stemOf(zipName);
    const shaders = [];
    const problems = [];
    const missing = [];
    for (const f of keep) {
      if (!CODE_EXT.includes(ext(f.name)) || NOTES.includes(base(f.name).toLowerCase())) continue;
      try {
        const r = fromFile(base(f.name), f.bytes, media, stem);
        shaders.push(...r.shaders);
        missing.push(...(r.missing || []));
        problems.push(...r.problems.map((p) => `${base(zipName)} › ${p}`));
      } catch (e) {
        if (ext(f.name) === '.txt') continue;   // a .txt that isn't shader code is just a note
        problems.push(`${base(zipName)} › ${base(f.name)}: ${e.message}`);
      }
    }
    if (!shaders.length && !problems.length) problems.push(`${base(zipName)}: there's no shader in it (no Shadertoy .json, .milk or .glsl file).`);
    return { shaders, problems, missing };
  }

  // Code pasted in: Shadertoy code, Shadertoy JSON or a MilkDrop preset (as add_from_text).
  function fromText(t, name = '') {
    const s = String(t || '').trim();
    if (!s) throw new Error('Nothing to import: paste Shadertoy code, Shadertoy JSON or a MilkDrop preset first.');
    if (looksLikePreset(s)) {
      const sh = visual({ name: name || 'MilkDrop preset', source: `${s}\n`, origin: 'pasted', kind: 'milkdrop' });
      return { shaders: [sh], problems: [], missing: [] };
    }
    if ('{['.includes(s[0])) {
      const entries = shadertoyEntries(s);
      if (!entries.length) throw new Error("That JSON isn't a Shadertoy shader.");
      const r = fromFile(`${name || 'Pasted shader'}.json`, new TextEncoder().encode(s));
      if (name && r.shaders.length === 1) r.shaders[0].name = name.slice(0, 80);
      return r;
    }
    if (!s.includes('mainImage')) throw new Error("That isn't Shadertoy code (there's no mainImage() in it), Shadertoy JSON or a MilkDrop preset.");
    return { shaders: [visual({ name: name || 'Imported shader', source: s, origin: 'pasted' })], problems: [], missing: [] };
  }

  // A multi-pass shader from the code of each Shadertoy tab, as Lazy Mixtape Maker's "Multi-pass" paste does
  // (visuals.build_passes). buffers: { A: [code, { channel: kind }], ... }; image: [code, { channel: kind }];
  // media: { name: bytes } for the pictures and clips picked for "texture:<name>" / "video:<name>" inputs.
  const PASS_KINDS = /^(noise|audio|keyboard|buffer:[ABCD]|(cube|volume):[ABCD]|volnoise:(grey|rgba))$|^(texture|video):./;
  function fromPasses(name, common = '', buffers = {}, image = ['', {}], media = {}) {
    if (!image || !String(image[0] || '').trim()) throw new Error('The Image tab is empty - every shader needs an Image pass.');
    const keep = (ins) => {
      const out = {};
      for (const [c, k] of Object.entries(ins || {})) if (PASS_KINDS.test(String(k))) out[String(c)] = String(k);
      return out;
    };
    let passes = [];
    if (String(common || '').trim()) passes.push({ name: 'Common', type: 'common', code: common, inputs: {} });
    for (const L of 'ABCD') {
      const [code, ins] = buffers[L] || ['', {}];
      if (String(code || '').trim()) passes.push({ name: `Buffer ${L}`, type: 'buffer', code, inputs: keep(ins) });
    }
    const imgIns = keep(image[1]);
    passes.push({ name: 'Image', type: 'image', code: image[0], inputs: imgIns });
    if (passes.length === 1 && !Object.keys(imgIns).length) passes = [];   // a bare Image pass: a plain shader
    const source = (String(common || '').trim() ? `${common}\n` : '') + image[0];
    const sh = visual({ name: name || 'Imported shader', source, origin: 'pasted', passes });
    const files = {};
    const missing = [];
    for (const n of mediaNames(passes)) {
      const hit = Object.keys(media || {}).find((k) => base(k) === n);
      if (hit) files[n] = b64(media[hit]);
      else missing.push(n);
    }
    if (Object.keys(files).length) sh._media = files;
    return { shaders: [sh], problems: [], missing: missing.length ? [{ id: sh.id, name: sh.name, files: missing }] : [] };
  }

  // Two visuals with the same code (Lazy Mixtape Maker keeps one of them).
  function sameCode(a, b) {
    return !!a && !!b && (a.kind || 'shadertoy') === (b.kind || 'shadertoy') && String(a.source || '').trim() === String(b.source || '').trim()
      && JSON.stringify((a.passes || []).map((p) => [p.name, p.type, p.code, p.inputs])) === JSON.stringify((b.passes || []).map((p) => [p.name, p.type, p.code, p.inputs]));
  }

  const ACCEPT = '.zip,.json,.milk,.glsl,.frag,.fs,.txt';
  return { fromFile, fromZip, fromText, fromPasses, sameCode, looksLikePreset, presetName, referencedTextures, shadertoyEntries, parseShadertoy, ACCEPT, newId };
}));
