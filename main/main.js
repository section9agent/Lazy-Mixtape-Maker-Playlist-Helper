// Lazy Mixtape Maker Playlist Helper: the desktop app's main process.
const { app, BrowserWindow, ipcMain, dialog, shell, Menu } = require('electron');
const fs = require('fs');
const path = require('path');
const { Binaries } = require('./binaries');
const { YtDlp } = require('./ytdlp');
const { Library, readTags, localTrack, listMusic } = require('./library');
const exporter = require('./exporter');
const lmm = require('./lmm');
const projectEdit = require('./projectedit');
const songPack = require('./songpack');
const LP = require('../shared/lmmproject');
const Session = require('../shared/session');
const { LOCAL_EXTS } = require('../shared/names');
const updates = require('./updates');

const pkg = require('../package.json');

let win = null;
let building = null; // AbortController of the build that's running

const dataDir = () => app.getPath('userData');
const settingsFile = () => path.join(dataDir(), 'settings.json');
const DEFAULTS = {
  outputDir: '',
  lmmPath: '',
  musicDirs: [],
  numbered: true,
  bitrate: 320,
  checkUpdates: true,
};

function loadSettings() {
  try {
    return { ...DEFAULTS, ...JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) };
  } catch (e) {
    return { ...DEFAULTS, outputDir: app.getPath('music'), musicDirs: [app.getPath('music')] };
  }
}

function saveSettings(s) {
  fs.mkdirSync(dataDir(), { recursive: true });
  fs.writeFileSync(settingsFile(), JSON.stringify(s, null, 2));
}

const bundledBin = () => (app.isPackaged ? path.join(process.resourcesPath, 'bin') : path.join(__dirname, '..', 'bin'));
let bins, ytdlp, library;

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#0a0620',
    title: 'Lazy Mixtape Maker Playlist Helper',
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  Menu.setApplicationMenu(null);
  win.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));
  // Links (About box, help) open in the normal browser, never inside the app.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
}

const send = (ch, data) => win && !win.isDestroyed() && win.webContents.send(ch, data);

function handle(name, fn) {
  ipcMain.handle(name, async (_e, ...args) => {
    try {
      return { ok: true, value: await fn(...args) };
    } catch (e) {
      return { ok: false, error: e.message || String(e) };
    }
  });
}

app.whenReady().then(() => {
  bins = new Binaries({ bundledDir: bundledBin(), userDir: path.join(dataDir(), 'bin') });
  ytdlp = new YtDlp(bins);
  library = new Library(path.join(dataDir(), 'library-cache.json'));

  handle('app:info', () => ({ name: 'Lazy Mixtape Maker Playlist Helper', version: pkg.version, platform: 'desktop', os: process.platform }));
  handle('settings:get', () => loadSettings());
  handle('settings:set', (s) => {
    const next = { ...loadSettings(), ...s };
    saveSettings(next);
    return next;
  });
  handle('tools:status', async () => {
    const st = bins.status();
    let version = '';
    try {
      if (st.ytdlp) version = await ytdlp.version();
    } catch (e) {
      version = '';
    }
    return { ...st, ytdlpVersion: version };
  });
  handle('tools:updateYtdlp', async () => {
    await bins.updateYtdlp();
    return ytdlp.version();
  });

  handle('yt:search', (q) => ytdlp.search(String(q || '').trim()));
  handle('yt:resolve', (url) => ytdlp.resolve(String(url || '')));

  handle('local:pickFiles', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Add songs',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Music', extensions: LOCAL_EXTS.map((e) => e.slice(1)) }],
    });
    if (r.canceled) return [];
    return Promise.all(r.filePaths.map(async (f) => localTrack(await readTags(f))));
  });
  handle('local:pickFolder', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Add a folder of songs', properties: ['openDirectory'] });
    if (r.canceled) return [];
    const files = listMusic(r.filePaths, 2000);
    return Promise.all(files.map(async (f) => localTrack(await library.info(f))));
  });
  handle('local:fromPaths', async (paths) => {
    const files = [];
    for (const p of paths || []) {
      if (fs.existsSync(p) && fs.statSync(p).isDirectory()) files.push(...listMusic([p], 2000));
      else if (fs.existsSync(p) && LOCAL_EXTS.includes(path.extname(p).toLowerCase())) files.push(p);
    }
    return Promise.all(files.map(async (f) => localTrack(await library.info(f))));
  });
  handle('local:pickOneFile', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Pick the file for this song',
      properties: ['openFile'],
      filters: [{ name: 'Music', extensions: LOCAL_EXTS.map((e) => e.slice(1)) }],
    });
    return r.canceled ? null : localTrack(await readTags(r.filePaths[0]));
  });
  handle('local:matchDevice', (tracks) => {
    const s = loadSettings();
    return library.matchDevice(tracks, s.musicDirs, (f) => send('match:progress', f));
  });

  handle('dialog:pickDir', async (title) => {
    const r = await dialog.showOpenDialog(win, { title: title || 'Pick a folder', properties: ['openDirectory', 'createDirectory'] });
    return r.canceled ? null : r.filePaths[0];
  });
  handle('dialog:pickLmm', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Where is Lazy Mixtape Maker?',
      properties: process.platform === 'darwin' ? ['openFile', 'treatPackageAsDirectory'] : ['openFile'],
    });
    if (r.canceled) return null;
    let p = r.filePaths[0];
    const app_ = p.match(/^(.*?\.app)(\/|$)/);
    if (app_) p = app_[1];
    return p;
  });

  handle('session:save', async (session) => {
    const r = await dialog.showSaveDialog(win, {
      title: 'Save session',
      defaultPath: path.join(loadSettings().outputDir || app.getPath('documents'), `${session.name || 'mixtape'}${Session.EXT}`),
      filters: [{ name: 'Playlist helper session', extensions: [Session.EXT.slice(1)] }],
    });
    if (r.canceled) return null;
    fs.writeFileSync(r.filePath, Session.serialize(session), 'utf8');
    return r.filePath;
  });
  const looksLikeProject = (text) => text.slice(0, 400).includes(`"${LP.FORMAT}"`);
  handle('session:open', async (file) => {
    if (!file) {
      const r = await dialog.showOpenDialog(win, {
        title: 'Open a session, a song pack from the phone, or a Lazy Mixtape Maker project',
        properties: ['openFile'],
        filters: [
          { name: 'Session, song pack or Lazy Mixtape Maker project', extensions: [Session.EXT.slice(1), 'lmmpack', 'lmm', 'zip', 'json'] },
          { name: 'All files', extensions: ['*'] },
        ],
      });
      if (r.canceled) return null;
      file = r.filePaths[0];
    }
    if (!songPack.isPack(file)) {
      const text = fs.readFileSync(file, 'utf8');
      if (/\.lmm$/i.test(file) || looksLikeProject(text)) {
        const { doc, hash } = projectEdit.readProject(file);
        return { type: 'project', project: { file, hash, uids: LP.uids(doc), ...LP.summarize(doc) } };
      }
      return { type: 'session', session: Session.parse(text) };
    }
    // A song pack: the session plus the phone's own song files. Unpack the songs beside the pack.
    const stage = (text) => send('build:event', { type: 'stage', text });
    stage(`Opening the song pack ${path.basename(file)}…`);
    const res = await songPack.open(file, {
      onEvent: (ev) => stage(`Unpacking ${ev.done + 1} of ${ev.total}: ${ev.title}`),
    });
    const n = res.unpacked + res.reused;
    if (n) stage(`The pack's ${n} phone song${n === 1 ? ' is' : 's are'} in ${res.dir}${res.reused && !res.unpacked ? ' (already unpacked earlier)' : ''}.`);
    if (res.missing.length) stage(`${res.missing.length} phone song${res.missing.length === 1 ? " wasn't" : "s weren't"} in the pack. Use "Find phone songs" for ${res.missing.length === 1 ? 'it' : 'them'}.`);
    return { type: 'session', session: res.session };
  });

  handle('build:start', async (session) => {
    if (building) throw new Error('A mixtape is already being built');
    const s = loadSettings();
    if (!s.outputDir) throw new Error('Pick where mixtape folders go first');
    building = new AbortController();
    try {
      const res = await exporter.build({
        session: { ...session, settings: { ...session.settings, numbered: s.numbered, bitrate: s.bitrate } },
        parentDir: s.outputDir,
        ytdlp,
        ffmpeg: bins.ffmpeg(),
        signal: building.signal,
        onEvent: (ev) => send('build:event', ev),
      });
      return res;
    } finally {
      building = null;
    }
  });
  handle('build:stop', () => {
    if (building) building.abort();
    return true;
  });
  handle('shell:openFolder', (dir) => shell.openPath(dir));
  handle('lmm:find', () => lmm.findLmm(loadSettings().lmmPath));
  handle('lmm:open', (playlist) => {
    const p = lmm.findLmm(loadSettings().lmmPath);
    if (!p) throw new Error('Lazy Mixtape Maker wasn\'t found. Open Settings and point to it.');
    lmm.openInLmm(p, playlist);
    return p;
  });
  // ---- editing a project made by Lazy Mixtape Maker ----
  function needLmm() {
    const p = lmm.findLmm(loadSettings().lmmPath);
    if (!p) throw new Error('Lazy Mixtape Maker wasn\'t found. Open Settings and point to it: the helper needs it to analyse new songs and re-plan the mix.');
    return p;
  }
  handle('project:open', async (opts = {}) => {
    let file = opts.file;
    if (!file) {
      const r = await dialog.showOpenDialog(win, {
        title: opts.name ? `Where is the project "${opts.name}"?` : 'Open a Lazy Mixtape Maker project',
        defaultPath: opts.name ? path.join(loadSettings().outputDir || app.getPath('music'), opts.name) : undefined,
        properties: ['openFile'],
        filters: [{ name: 'Lazy Mixtape Maker project', extensions: ['lmm'] }],
      });
      if (r.canceled) return null;
      file = r.filePaths[0];
    }
    const { doc, hash } = projectEdit.readProject(file);
    return { file, hash, uids: LP.uids(doc), ...LP.summarize(doc) };
  });
  handle('project:save', async ({ file, hash, items }) => {
    if (building) throw new Error('The helper is busy with another job');
    const lmmPath = needLmm();
    const s = loadSettings();
    building = new AbortController();
    try {
      return await projectEdit.save({
        file,
        expectHash: hash,
        items: items.map((t) => Session.cleanTrack(t)),
        runLmm: (args, o) => lmm.runCli(lmmPath, args, o),
        ytdlp,
        ffmpeg: bins.ffmpeg(),
        bitrate: s.bitrate,
        signal: building.signal,
        onEvent: (ev) => send('build:event', ev),
      });
    } finally {
      building = null;
    }
  });
  handle('lmm:openProject', (file) => {
    const p = needLmm();
    lmm.openProject(p, file);
    return p;
  });

  handle('updates:check', () => updates.check(pkg.version));
  handle('shell:openUrl', (url) => {
    if (/^https:\/\//.test(url)) shell.openExternal(url);
    return true;
  });

  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
