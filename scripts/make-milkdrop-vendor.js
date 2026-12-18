// Makes the files the live MilkDrop preview needs (renderer/vendor/):
//   butterchurn.src.js   Butterchurn (MIT), the WebGL MilkDrop player, as text for the preview's sandboxed frame
//   milkconvert.src.js   milkdrop-preset-converter (MIT), turns a .milk preset into Butterchurn's form (only loaded
//                        for MilkDrop presets of your own)
//   milkpresets.js       Lazy Mixtape Maker's 60 featured presets, already converted, and the pictures they use
// The first two come from node_modules (npm ci). The presets need Lazy Mixtape Maker's source:
//   LMM_SRC=/path/to/lazy-mixtape-maker node scripts/make-milkdrop-vendor.js
const fs = require('fs');
const path = require('path');

// A JPEG's or PNG's width and height (Butterchurn wants them with each picture).
function imageSize(buf) {
  if (buf.slice(1, 4).toString() === 'PNG') return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  let i = 2;
  while (i < buf.length) {
    if (buf[i] !== 0xff) { i++; continue; }
    const m = buf[i + 1];
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { height: buf.readUInt16BE(i + 5), width: buf.readUInt16BE(i + 7) };
    i += 2 + buf.readUInt16BE(i + 2);
  }
  return { width: 256, height: 256 };
}

const root = path.join(__dirname, '..');
const out = path.join(root, 'renderer', 'vendor');
fs.mkdirSync(out, { recursive: true });

function asText(name, file, globalName) {
  const code = fs.readFileSync(require.resolve(file), 'utf8');
  fs.writeFileSync(path.join(out, name), `// ${path.basename(file)}, as text for the MilkDrop preview frame (made by scripts/make-milkdrop-vendor.js)\nwindow.${globalName} = ${JSON.stringify(code)};\n`);
  console.log(`${name}: ${(code.length / 1024).toFixed(0)} KB`);
}
asText('butterchurn.src.js', 'butterchurn/lib/butterchurn.min.js', 'LmmButterchurnSrc');
asText('milkconvert.src.js', 'milkdrop-preset-converter/dist/milkdrop-preset-converter.min.js', 'LmmMilkConvertSrc');
const lic = ['butterchurn', 'milkdrop-preset-converter'].map((m) => `${m}\n${'-'.repeat(m.length)}\n${fs.readFileSync(require.resolve(`${m}/LICENSE`), 'utf8')}`).join('\n\n');
fs.writeFileSync(path.join(out, 'LICENSES.txt'), `The live MilkDrop preview uses these (both MIT):\n\n${lic}`);

(async () => {
  const lmm = process.env.LMM_SRC;
  if (!lmm) {
    console.log('LMM_SRC not set: milkpresets.js left as it is');
    return;
  }
  const conv = require('milkdrop-preset-converter');
  const base = path.join(lmm, 'lazy_mixtape_maker', 'assets', 'milkdrop', 'featured');
  const list = JSON.parse(fs.readFileSync(path.join(base, 'featured.json'), 'utf8'));
  const presets = {};
  const failed = [];
  for (const p of list) {
    try {
      presets[p.id] = await conv.convertPreset(fs.readFileSync(path.join(base, p.file), 'utf8'));
    } catch (e) {
      failed.push(p.id);
    }
  }
  const images = {};
  const tex = path.join(base, 'textures');
  for (const f of fs.existsSync(tex) ? fs.readdirSync(tex) : []) {
    const ext = path.extname(f).toLowerCase();
    if (!['.jpg', '.jpeg', '.png'].includes(ext)) continue;
    const buf = fs.readFileSync(path.join(tex, f));
    images[path.basename(f, ext)] = { data: `data:image/${ext === '.png' ? 'png' : 'jpeg'};base64,${buf.toString('base64')}`, ...imageSize(buf) };
  }
  fs.writeFileSync(path.join(out, 'milkpresets.js'), `// Lazy Mixtape Maker's featured MilkDrop presets, converted for Butterchurn (made by scripts/make-milkdrop-vendor.js)\nwindow.LmmMilkPresets = ${JSON.stringify({ presets, images, failed })};\n`);
  console.log(`milkpresets.js: ${Object.keys(presets).length} presets, ${Object.keys(images).length} pictures${failed.length ? `, couldn't convert: ${failed.join(', ')}` : ''}`);
})();
