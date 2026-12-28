// The file types the desktop app registers so a double-click opens them in the helper.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const FA = require('../main/fileassoc.js');

test('every file type has its icon in all three formats', () => {
  for (const t of FA.TYPES) {
    for (const ext of ['png', 'ico', 'icns']) {
      const f = path.join(__dirname, '..', 'build', 'fileicons', `${t.ext}.${ext}`);
      assert.ok(fs.statSync(f).size > 1000, f);
    }
  }
  // the helper's own two are the only ones it makes itself the default for
  assert.deepStrictEqual(FA.TYPES.filter((t) => t.own).map((t) => t.ext), ['lmmhelper', 'lmmpack']);
  // and the Mac build lists the same ones, with the same ranks
  const mac = require('../package.json').build.mac.fileAssociations;
  assert.deepStrictEqual(mac.map((a) => [a.ext, a.rank]), FA.TYPES.map((t) => [t.ext, t.own ? 'Owner' : 'Alternate']));
});

test('the file a double-click hands over is found in the command line', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fa-'));
  const pack = path.join(dir, 'My mix.lmmpack');
  fs.writeFileSync(pack, 'x');
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'x');
  assert.strictEqual(FA.fileFromArgv(['/opt/helper', pack]), pack);
  // Windows and Chromium add switches; a second start passes its own folder
  assert.strictEqual(FA.fileFromArgv(['helper.exe', '--allow-file-access-from-files', 'My mix.lmmpack'], dir), pack);
  assert.strictEqual(FA.fileFromArgv(['electron', '.', path.join(dir, 'notes.txt')]), '');
  assert.strictEqual(FA.fileFromArgv(['electron', '.', path.join(dir, 'gone.lmmhelper')]), '');
  assert.strictEqual(FA.fileFromArgv(['helper']), '');
});

test("Windows: the helper's own types open in it, the others only join \"Open with\"", () => {
  const exe = 'C:\\Users\\Em\\Apps\\Helper\\Lazy Mixtape Maker Playlist Helper.exe';
  const icons = 'C:\\Users\\Em\\AppData\\Roaming\\helper\\fileicons';
  const plan = FA.windowsPlan(exe, icons, ['lmmhelper', 'lmmpack', 'milk']);
  const get = (k, v = '') => plan.set.filter(([key, name]) => key === k && name === v).map((x) => x[2]);
  const C = 'HKCU\\Software\\Classes';
  assert.deepStrictEqual(get(`${C}\\.lmmpack`), ['LMMPlaylistHelper.SongPack']);
  assert.deepStrictEqual(get(`${C}\\LMMPlaylistHelper.SongPack\\shell\\open\\command`), [`"${exe}" "%1"`]);
  assert.deepStrictEqual(get(`${C}\\LMMPlaylistHelper.SongPack\\DefaultIcon`), [`"${icons}\\lmmpack.ico",0`]);
  assert.deepStrictEqual(get(`${C}\\Applications\\Lazy Mixtape Maker Playlist Helper.exe\\shell\\open\\command`), [`"${exe}" "%1"`]);
  // .milk: listed in Open with, its default left alone
  assert.deepStrictEqual(get(`${C}\\.milk\\OpenWithProgids`, 'LMMPlaylistHelper.MilkPreset'), ['']);
  assert.deepStrictEqual(get(`${C}\\.milk`), []);
  // nothing ever touches .lmm's own default, and a type not chosen is taken back out
  assert.ok(!plan.set.some(([k, n]) => k === `${C}\\.lmm` && !n));
  assert.ok(plan.del.includes(`${C}\\.lmm\\OpenWithProgids|LMMPlaylistHelper.LmmProject`));
  assert.ok(plan.del.includes(`${C}\\LMMPlaylistHelper.LmmProject`));
});

test('Windows: the registry is written with reg.exe, as given', async () => {
  // a stand-in reg.exe that writes down what it's asked
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fa-reg-'));
  const log = path.join(dir, 'calls.json');
  const reg = path.join(dir, 'reg');
  fs.writeFileSync(reg, `#!/usr/bin/env node\nconst fs=require('fs');const f=${JSON.stringify(log)};const a=fs.existsSync(f)?JSON.parse(fs.readFileSync(f)):[];a.push(process.argv.slice(2));fs.writeFileSync(f,JSON.stringify(a));if(process.argv[2]==='delete')process.exit(1);\n`);
  fs.chmodSync(reg, 0o755);
  const plan = FA.windowsPlan('C:\\H\\helper.exe', 'C:\\icons', ['lmmhelper']);
  await FA.applyWindows(plan, reg);
  const calls = JSON.parse(fs.readFileSync(log, 'utf8'));
  assert.deepStrictEqual(calls[0], ['add', 'HKCU\\Software\\Classes\\LMMPlaylistHelper.Session', '/f', '/ve', '/t', 'REG_SZ', '/d', 'Playlist helper session']);
  assert.ok(calls.some((c) => c.join(' ') === 'add HKCU\\Software\\Classes\\.lmmhelper\\OpenWithProgids /f /v LMMPlaylistHelper.Session /t REG_SZ /d '));
  assert.strictEqual(calls.filter((c) => c[0] === 'add').length, plan.set.length);
  assert.strictEqual(calls.filter((c) => c[0] === 'delete').length, plan.del.length);   // failures to delete are fine
});

test('Linux: a launcher, file types and icons under ~/.local/share, defaults only for the helper\'s own', () => {
  const plan = FA.linuxFiles('/home/deck', '/home/deck/Apps/LMM Playlist Helper.AppImage', '/data/fileicons', ['lmmhelper', 'lmmpack', 'lmm', 'glsl'], { glsl: 'text/x-glsl' });
  const [desktopFile, desktop] = plan.files[0];
  assert.strictEqual(desktopFile, '/home/deck/.local/share/applications/lmm-playlist-helper.desktop');
  assert.match(desktop, /^Exec="\/home\/deck\/Apps\/LMM Playlist Helper\.AppImage" %f$/m);
  assert.match(desktop, /^MimeType=application\/x-lmm-helper-session;application\/x-lmm-helper-pack;application\/x-lazy-mixtape-maker-project;text\/x-glsl;$/m);
  const xml = plan.files[1][1];
  assert.match(xml, /<glob pattern="\*\.lmmpack"\/>/);
  assert.match(xml, /<glob pattern="\*\.lmm"\/>/);
  // a type the system already knows (another app described it) isn't described again
  assert.doesNotMatch(xml, /glsl/);
  assert.deepStrictEqual(plan.defaults, ['application/x-lmm-helper-session', 'application/x-lmm-helper-pack']);
  assert.ok(plan.copies.some(([from, to]) => from === '/data/fileicons/lmmpack.png' && to.endsWith('/icons/hicolor/512x512/mimetypes/application-x-lmm-helper-pack.png')));
});

test("Linux without xdg-mime: the default goes in mimeapps.list, never over another app's", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fa-cfg-'));
  const f = path.join(dir, 'mimeapps.list');
  fs.writeFileSync(f, '[Added Associations]\ntext/plain=kate.desktop;\n\n[Default Applications]\napplication/x-lmm-helper-session=other.desktop\n');
  FA.setDefaultByHand(dir, 'application/x-lmm-helper-session');
  FA.setDefaultByHand(dir, 'application/x-lmm-helper-pack');
  FA.setDefaultByHand(dir, 'application/x-lmm-helper-pack');
  assert.strictEqual(fs.readFileSync(f, 'utf8'), '[Added Associations]\ntext/plain=kate.desktop;\n\n[Default Applications]\napplication/x-lmm-helper-session=other.desktop\napplication/x-lmm-helper-pack=lmm-playlist-helper.desktop\n');
  const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'fa-cfg-'));
  FA.setDefaultByHand(path.join(empty, 'new'), 'application/x-lmm-helper-pack');
  assert.strictEqual(fs.readFileSync(path.join(empty, 'new', 'mimeapps.list'), 'utf8'), '[Default Applications]\napplication/x-lmm-helper-pack=lmm-playlist-helper.desktop\n');
});
