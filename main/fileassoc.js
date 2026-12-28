// File types the desktop app opens on a double-click, and their icons (build/fileicons, made by
// scripts/make-file-icons.py).
//
// The downloads have no installer (a zip on Windows and Mac, an AppImage or tar.gz on Linux), so nothing registers
// the file types when the app is unpacked. So the app does it itself, for the person using it only (no admin
// rights needed), and again whenever it's started from a new place:
//   - Windows: keys under HKEY_CURRENT_USER\Software\Classes;
//   - Linux: a .desktop file, file types and icons under ~/.local/share (the freedesktop way, which the Steam Deck's
//     desktop mode, KDE and GNOME all read);
//   - Mac: the app's Info.plist lists them (package.json "fileAssociations"), and macOS picks that up when the app is
//     in Applications and has been opened once. Nothing to do at run time.
// The helper's own two types (.lmmhelper, .lmmpack) are registered straight away and made to open in the helper. The
// others belong to other apps (.lmm is Lazy Mixtape Maker's), so they're only added to "Open with" when ticked in
// Settings, and never made the default.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('child_process');

const PROG = 'LMMPlaylistHelper';
const TYPES = [
  { ext: 'lmmhelper', id: 'Session', name: 'Playlist helper session', mime: 'application/x-lmm-helper-session', own: true },
  { ext: 'lmmpack', id: 'SongPack', name: 'Playlist helper song pack', mime: 'application/x-lmm-helper-pack', own: true },
  { ext: 'lmm', id: 'LmmProject', name: 'Lazy Mixtape Maker project', mime: 'application/x-lazy-mixtape-maker-project', own: false, owner: 'Lazy Mixtape Maker' },
  { ext: 'milk', id: 'MilkPreset', name: 'MilkDrop preset', mime: 'application/x-milkdrop-preset', own: false, owner: 'a MilkDrop player' },
  { ext: 'glsl', id: 'Glsl', name: 'Shader code (GLSL)', mime: 'text/x-glsl', own: false, owner: 'a code editor' },
  { ext: 'frag', id: 'Frag', name: 'Shader code (fragment shader)', mime: 'text/x-glsl', own: false, owner: 'a code editor' },
];
const byExt = (ext) => TYPES.find((t) => t.ext === String(ext || '').replace(/^\./, '').toLowerCase());

// The file a double-click (or "Open with") handed the app, out of its command line.
function fileFromArgv(argv, cwd = process.cwd()) {
  for (const a of (argv || []).slice(1).reverse()) {
    if (!a || a.startsWith('-')) continue;
    const ext = path.extname(a).slice(1);
    if (!byExt(ext)) continue;
    const p = path.resolve(cwd, a);
    try {
      if (fs.statSync(p).isFile()) return p;
    } catch (e) { /* not a file */ }
  }
  return '';
}

function run(cmd, args) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { windowsHide: true, timeout: 20000 }, (err, stdout, stderr) => {
      if (err) reject(new Error(`${path.basename(cmd)} ${args[0] || ''}: ${(stderr || err.message || '').toString().trim()}`));
      else resolve(String(stdout || ''));
    });
  });
}

// ---------- Windows ----------
// The registry changes for the chosen types: [[key, valueName|'' (default), data]], plus keys to delete for the
// types no longer chosen. exe: the app's .exe; icons: the folder holding the .ico files.
function windowsPlan(exe, icons, chosen) {
  const set = [];
  const del = [];
  const C = 'HKCU\\Software\\Classes';
  for (const t of TYPES) {
    const prog = `${PROG}.${t.id}`;
    if (!chosen.includes(t.ext)) {
      del.push(`${C}\\${prog}`);
      del.push(`${C}\\.${t.ext}\\OpenWithProgids|${prog}`);
      continue;
    }
    set.push([`${C}\\${prog}`, '', t.name]);
    set.push([`${C}\\${prog}\\DefaultIcon`, '', `"${path.win32.join(icons, `${t.ext}.ico`)}",0`]);
    set.push([`${C}\\${prog}\\shell\\open`, 'FriendlyAppName', 'Lazy Mixtape Maker Playlist Helper']);
    set.push([`${C}\\${prog}\\shell\\open\\command`, '', `"${exe}" "%1"`]);
    set.push([`${C}\\.${t.ext}\\OpenWithProgids`, prog, '']);
    // only the helper's own types are made to open in it; the rest are just offered in "Open with"
    if (t.own) set.push([`${C}\\.${t.ext}`, '', prog]);
  }
  set.push([`${C}\\Applications\\${path.win32.basename(exe)}\\shell\\open\\command`, '', `"${exe}" "%1"`]);
  return { set, del };
}

async function applyWindows(plan, reg = 'reg') {
  for (const [key, name, data] of plan.set) {
    const args = ['add', key, '/f'];
    if (name) args.push('/v', name);
    else args.push('/ve');
    args.push('/t', 'REG_SZ', '/d', data);
    await run(reg, args);
  }
  for (const d of plan.del) {
    const [key, value] = d.split('|');
    // only the helper's own keys and values: a missing one is fine
    await run(reg, value ? ['delete', key, '/v', value, '/f'] : ['delete', key, '/f']).catch(() => {});
  }
  // Explorer redraws file icons when told the associations changed (Windows 10 and later)
  await run('ie4uinit.exe', ['-show']).catch(() => {});
}

// ---------- Linux (freedesktop) ----------
const DESKTOP_ID = 'lmm-playlist-helper.desktop';
// launcher: how to start the app ("/path/to/App.AppImage" or the unpacked binary)
function linuxFiles(home, launcher, iconsSrc, chosen, existingMime = {}) {
  const share = path.join(home, '.local', 'share');
  const types = TYPES.filter((t) => chosen.includes(t.ext));
  // a type another app already describes keeps that app's name for it; only new ones are described here
  const mimeOf = (t) => existingMime[t.ext] || t.mime;
  const ours = types.filter((t) => !existingMime[t.ext]);
  const xml = ['<?xml version="1.0" encoding="UTF-8"?>', '<mime-info xmlns="http://www.freedesktop.org/standards/shared-mime-info">'];
  const groups = new Map();
  for (const t of ours) {
    if (!groups.has(t.mime)) groups.set(t.mime, []);
    groups.get(t.mime).push(t);
  }
  for (const [mime, ts] of groups) {
    xml.push(`  <mime-type type="${mime}">`, `    <comment>${ts[0].name}</comment>`, `    <icon name="${mime.replace('/', '-')}"/>`);
    for (const t of ts) xml.push(`    <glob pattern="*.${t.ext}"/>`);
    xml.push('  </mime-type>');
  }
  xml.push('</mime-info>', '');
  const q = (s) => (/[\s"'\\$`]/.test(s) ? `"${s.replace(/(["\\$`])/g, '\\$1')}"` : s);
  const desktop = [
    '[Desktop Entry]',
    'Type=Application',
    'Name=Lazy Mixtape Maker Playlist Helper',
    'Comment=Gathers songs into a mixtape for Lazy Mixtape Maker',
    `Exec=${q(launcher)} %f`,
    `Icon=${path.join(share, 'icons', 'hicolor', '512x512', 'apps', 'lmm-playlist-helper.png')}`,
    'Terminal=false',
    'Categories=AudioVideo;Audio;',
    `MimeType=${[...new Set(types.map(mimeOf))].join(';')};`,
    '',
  ].join('\n');
  const files = [
    [path.join(share, 'applications', DESKTOP_ID), desktop],
    [path.join(share, 'mime', 'packages', 'lmm-playlist-helper.xml'), xml.join('\n')],
  ];
  const copies = [[path.join(iconsSrc, '..', 'icon.png'), path.join(share, 'icons', 'hicolor', '512x512', 'apps', 'lmm-playlist-helper.png')]];
  for (const t of ours) copies.push([path.join(iconsSrc, `${t.ext}.png`), path.join(share, 'icons', 'hicolor', '512x512', 'mimetypes', `${t.mime.replace('/', '-')}.png`)]);
  const defaults = types.filter((t) => t.own).map(mimeOf);
  return { share, config: path.join(home, '.config'), files, copies, defaults };
}

// What the system already calls a file type (another app's description), or '' when it's new to the system.
async function linuxExistingMime(ext) {
  const tmp = path.join(os.tmpdir(), `lmmh-probe-${process.pid}.${ext}`);
  try {
    fs.writeFileSync(tmp, ext === 'lmmpack' ? Buffer.from([0x50, 0x4b, 3, 4]) : '{}');
    const got = (await run('xdg-mime', ['query', 'filetype', tmp])).trim().split(';')[0];
    if (!got || /^(application\/(octet-stream|zip|json)|text\/plain|inode\/)/.test(got)) return '';
    return got;
  } catch (e) {
    return '';
  } finally {
    try { fs.unlinkSync(tmp); } catch (e) { /* gone */ }
  }
}

async function applyLinux(plan) {
  for (const [file, text] of plan.files) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }
  for (const [from, to] of plan.copies) {
    if (!fs.existsSync(from)) continue;
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.copyFileSync(from, to);
  }
  await run('update-mime-database', [path.join(plan.share, 'mime')]).catch(() => {});
  await run('update-desktop-database', [path.join(plan.share, 'applications')]).catch(() => {});
  for (const m of plan.defaults) {
    // xdg-mime does it the system's way; where it's missing, the same line goes in mimeapps.list by hand
    await run('xdg-mime', ['default', DESKTOP_ID, m]).catch(() => setDefaultByHand(plan.config, m));
  }
  await run('gtk-update-icon-cache', ['-f', '-t', path.join(plan.share, 'icons', 'hicolor')]).catch(() => {});
}

// Adds "type=lmm-playlist-helper.desktop" under [Default Applications] in ~/.config/mimeapps.list, unless the type
// already has a default there (never replaces another app's).
function setDefaultByHand(configDir, mime) {
  const f = path.join(configDir, 'mimeapps.list');
  let text = '';
  try { text = fs.readFileSync(f, 'utf8'); } catch (e) { /* none yet */ }
  const lines = text ? text.split(/\r?\n/) : [];
  let start = lines.findIndex((l) => l.trim() === '[Default Applications]');
  if (start < 0) {
    if (lines.length && lines[lines.length - 1] !== '') lines.push('');
    lines.push('[Default Applications]');
    start = lines.length - 1;
  }
  let end = lines.findIndex((l, i) => i > start && /^\[.*\]\s*$/.test(l.trim()));
  if (end < 0) end = lines.length;
  if (lines.slice(start + 1, end).some((l) => l.startsWith(`${mime}=`))) return;
  let at = end;
  while (at > start + 1 && lines[at - 1] === '') at--;
  lines.splice(at, 0, `${mime}=${DESKTOP_ID}`);
  fs.mkdirSync(configDir, { recursive: true });
  fs.writeFileSync(f, lines.join('\n').replace(/\n*$/, '\n'));
}

function removeLinux(home) {
  const share = path.join(home, '.local', 'share');
  for (const f of [path.join(share, 'applications', DESKTOP_ID), path.join(share, 'mime', 'packages', 'lmm-playlist-helper.xml')]) {
    try { fs.unlinkSync(f); } catch (e) { /* not there */ }
  }
  return Promise.all([
    run('update-mime-database', [path.join(share, 'mime')]).catch(() => {}),
    run('update-desktop-database', [path.join(share, 'applications')]).catch(() => {}),
  ]);
}

module.exports = { setDefaultByHand, TYPES, byExt, fileFromArgv, windowsPlan, applyWindows, linuxFiles, linuxExistingMime, applyLinux, removeLinux, DESKTOP_ID };
