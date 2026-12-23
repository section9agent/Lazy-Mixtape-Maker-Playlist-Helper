// Makes the small pictures of Lazy Mixtape Maker's built-in Shadertoy visuals and Jaguar CD effects that the visual
// picker shows (renderer/thumbs), drawn the way the helper draws a picture of any visual: the frame 4 seconds in, to
// the stand-in beat; a Jaguar CD effect is the first frame of its GIF loop. MilkDrop presets aren't made here: the
// apps draw those on the device itself (a computer without a graphics card draws some of them wrongly). Run it with Electron when Lazy Mixtape Maker gets new built-ins:
//   npx electron scripts/make-visual-thumbs.js
const { app, BrowserWindow } = require('electron');
const fs = require('fs');
const path = require('path');

const R = path.join(__dirname, '..', 'renderer');
const OUT = path.join(R, 'thumbs');

app.whenReady().then(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const page = path.join(R, '.thumbs-maker.html');
  fs.writeFileSync(page, `<!doctype html><meta charset="utf-8"><body>
<script src="../shared/lmmbuiltins.js"></script><script src="../shared/visuals.js"></script>
<script src="../shared/shaderview.js"></script></body>`);
  const w = new BrowserWindow({ show: true, width: 400, height: 300, webPreferences: { contextIsolation: true, backgroundThrottling: false } });
  await w.loadFile(page);
  try {
    const got = await w.webContents.executeJavaScript(`(async () => {
      const V = window.HelperVisuals || window.Visuals;
      const lib = V.library([], [], {});
      const out = {};
      const canvas = document.createElement('canvas');
      const view = ShaderView.create(canvas);
      for (const g of lib.groups()) for (const sh of g.items) {
        if (sh.kind === 'milkdrop') continue;
        let url = '';
        if (sh.kind === 'shadertoy') {
          if (!view.load(sh, () => '')) url = await view.snapshot({ at: 4, w: 160, h: 90, maxMs: 20000 });
        } else if (sh.kind === 'jaguar') {
          const m = /^vlm:(\\d+)-(\\d+)$/.exec(sh.id);
          if (m) {
            const img = new Image();
            await new Promise((r) => { img.onload = r; img.onerror = r; img.src = 'jaguar/' + m[1] + '-' + m[2] + '.gif'; });
            if (img.naturalWidth) {
              const c = document.createElement('canvas');
              c.width = 160; c.height = 90;
              const x = c.getContext('2d');
              x.fillStyle = '#000'; x.fillRect(0, 0, 160, 90);
              const s = Math.min(160 / img.naturalWidth, 90 / img.naturalHeight);
              x.drawImage(img, (160 - img.naturalWidth * s) / 2, (90 - img.naturalHeight * s) / 2, img.naturalWidth * s, img.naturalHeight * s);
              url = c.toDataURL('image/jpeg', 0.82);
            }
          }
        }
        out[sh.id] = url;
      }
      return out;
    })()`);
    let n = 0;
    const missing = [];
    for (const [id, url] of Object.entries(got)) {
      if (!url) { missing.push(id); continue; }
      fs.writeFileSync(path.join(OUT, `${id.replace(/[^A-Za-z0-9-]/g, '_')}.jpg`), Buffer.from(url.split(',')[1], 'base64'));
      n++;
    }
    console.log(`Made ${n} pictures in ${OUT}.${missing.length ? ` None for: ${missing.join(', ')}` : ''}`);
  } catch (e) {
    console.error(e);
    process.exitCode = 1;
  } finally {
    fs.rmSync(page, { force: true });
    app.quit();
  }
});
