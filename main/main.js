// Lazy Mixtape Maker Playlist Helper: the desktop app's main process.
const { app, BrowserWindow, ipcMain, dialog, shell, Menu, protocol } = require('electron');
const fs = require('fs');
const path = require('path');
const { Binaries } = require('./binaries');
const { YtDlp } = require('./ytdlp');
const { Library, readTags, localTrack, listMusic, setFfmpeg } = require('./library');
const web = require('./web');
const coverFile = require('./coverfile');
const SongInfo = require('../shared/songinfo');
const preview = require('./preview');
const Spotify = require('../shared/spotify');
const YtMusic = require('../shared/ytmusic');
const exporter = require('./exporter');
const lmm = require('./lmm');
const projectEdit = require('./projectedit');
const YtClips = require('./ytclips');
const songPack = require('./songpack');
const videoShrink = require('./videoshrink');
const LP = require('../shared/lmmproject');
const Session = require('../shared/session');
const { LOCAL_EXTS } = require('../shared/names');
const Names = require('../shared/names');
const Pack = require('../shared/songpack');
const updates = require('./updates');
const media = require('./media');
const VisualsLib = require('./visuals');
const Visuals = require('../shared/visuals');
const ShaderImport = require('../shared/shaderimport');
const FileAssoc = require('./fileassoc');

media.registerScheme(protocol);   // must happen before the app is ready

// ---------- files opened from the system (a double-click, "Open with", or dropped on the app's icon) ----------
// One copy of the app: a second start (a double-click while the app is open) hands its file to the first and ends.
// Files are queued until the window asks for them, then sent as they come.
const openQueue = [];
let openReady = false;
function openFromSystem(file) {
  if (!file) return;
  if (openReady && win && !win.isDestroyed()) {
    win.webContents.send('os:openFile', file);
  } else openQueue.push(file);
  if (win && !win.isDestroyed()) {
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
  }
}
if (!process.env.LMMH_MULTI && !app.requestSingleInstanceLock()) {
  app.exit(0);
} else {
  app.on('second-instance', (_e, argv, cwd) => {
    const f = FileAssoc.fileFromArgv(argv, cwd);
    if (f) openFromSystem(f);
    else if (win && !win.isDestroyed()) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
  });
}
// macOS hands files over with an event, also before the app is ready
app.on('open-file', (e, file) => {
  e.preventDefault();
  openFromSystem(file);
});
{
  const first = FileAssoc.fileFromArgv(process.argv);
  if (first) openQueue.push(first);
}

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
  audioFormat: 'mp3',   // YouTube songs as 'mp3' or 'flac'
  videos: 'video',      // music videos as 'video' (MP4) or 'audio' (their sound only)
  checkUpdates: true,
};

function loadSettings() {
  try {
    return { ...DEFAULTS, ...JSON.parse(fs.readFileSync(settingsFile(), 'utf8')) };
  } catch (e) {
    return { ...DEFAULTS, outputDir: app.getPath('music'), musicDirs: [app.getPath('music')] };
  }
}

// Song packs saved on this computer, newest first: Build takes YouTube songs out of them instead of downloading
// them again (the downloads are cleared once they're in a pack).
const packsFile = () => path.join(dataDir(), 'saved-packs.json');
function savedPacks() {
  try {
    const v = JSON.parse(fs.readFileSync(packsFile(), 'utf8'));
    return Array.isArray(v) ? v.filter((f) => typeof f === 'string' && path.isAbsolute(f) && fs.existsSync(f)) : [];
  } catch (e) {
    return [];
  }
}
function rememberPack(file) {
  try {
    fs.mkdirSync(dataDir(), { recursive: true });
    fs.writeFileSync(packsFile(), JSON.stringify([file, ...savedPacks().filter((f) => f !== file)].slice(0, 30)));
  } catch (e) {
    // only means Build may download again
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

// The visuals you added to Lazy Mixtape Maker yourself, read from where it keeps them.
let visualsLib = null;
const visuals = () => visualsLib || (visualsLib = new VisualsLib.Library());
// The code (and pictures, clips) of the visuals of your own that these songs use, for the mix file.
// `known`: ones a session brought along, used when this computer's Lazy Mixtape Maker doesn't have them.
function shadersFor(tracks, known) {
  const ids = (tracks || []).map((t) => t && t.visual).filter((v) => v && !String(v).startsWith('@'));
  if (!ids.length) return {};
  const lib = visuals();
  lib.reload();
  return lib.embed(ids, known && typeof known === 'object' ? known : {});
}
// Visuals you imported with the helper (here, or on the phone and brought in a pack): the list the Shaders tab shows.
const importsFile = () => path.join(dataDir(), 'imported-shaders.json');
function readImports() {
  try {
    const v = JSON.parse(fs.readFileSync(importsFile(), 'utf8'));
    return Array.isArray(v) ? v : [];
  } catch (e) {
    return [];
  }
}
function writeImports(list) {
  fs.mkdirSync(dataDir(), { recursive: true });
  fs.writeFileSync(importsFile(), JSON.stringify(list.slice(-500), null, 1), 'utf8');
}
// Adds visuals to Lazy Mixtape Maker's own library and to the helper's list. from: 'computer' | 'phone'
function addToLmm(list, from) {
  if (!list || !list.length) return [];
  const lib = visuals();
  const res = lib.addShaders(list);
  const had = readImports();
  const ids = new Set(had.map((x) => x.id));
  for (const r of res) {
    const id = r.as || r.id;
    if (ids.has(id)) continue;
    ids.add(id);
    had.push({ id, name: r.name, kind: r.kind, from, at: new Date().toISOString(), status: r.status });
  }
  writeImports(had);
  return res;
}
// The phone's imported visuals that came with a session or pack, into Lazy Mixtape Maker. Opening the songs never
// fails because of them: a problem is said and the rest goes on.
function phoneShadersNote(list) {
  if (!list || !list.length) return '';
  try {
    return newShadersNote(addToLmm(list, 'phone'));
  } catch (e) {
    return `Couldn't add the ${list.length} visual${list.length === 1 ? '' : 's'} imported on the phone to Lazy Mixtape Maker's library (${e.message}). Open the pack again to try once more.`;
  }
}
// What to say once visuals that came with a session or pack have gone into Lazy Mixtape Maker.
function newShadersNote(res) {
  if (!res || !res.length) return '';
  const added = res.filter((r) => r.status === 'added');
  const name = (r) => `"${r.name}" (${r.kind === 'milkdrop' ? 'MilkDrop' : 'Shadertoy'})`;
  const parts = [];
  if (added.length) parts.push(`Added ${added.length} visual${added.length === 1 ? '' : 's'} imported on the phone to Lazy Mixtape Maker's library: ${added.slice(0, 8).map(name).join(', ')}${added.length > 8 ? ', …' : ''}. If Lazy Mixtape Maker is open, close and open it again to see ${added.length === 1 ? 'it' : 'them'}.`);
  const there = res.length - added.length;
  if (there) parts.push(`${there} ${there === 1 ? 'was' : 'were'} already in Lazy Mixtape Maker.`);
  return parts.join(' ');
}

// Your whole visuals library for a pack, so the phone knows what there is to choose from.
function packVisuals() {
  try {
    const lib = visuals();
    lib.reload();
    return lib.found ? lib.packBackup() : '';
  } catch (e) {
    return '';
  }
}

// ---------- file types (see fileassoc.js) ----------
const OWN_TYPES = FileAssoc.TYPES.filter((t) => t.own).map((t) => t.ext);
function chosenFileTypes() {
  const s = loadSettings();
  return Array.isArray(s.fileTypes) ? s.fileTypes : OWN_TYPES;
}
// Where the system should start the app from: the AppImage file itself (not its mounted inside), or the app.
function launcher() {
  return process.env.APPIMAGE || process.execPath;
}
let fileTypesNote = '';
function fileTypesState() {
  return {
    platform: process.platform,
    packaged: app.isPackaged,
    chosen: chosenFileTypes(),
    types: FileAssoc.TYPES.map((t) => ({ ext: t.ext, name: t.name, own: t.own, owner: t.owner || '' })),
    note: fileTypesNote,
  };
}
// Registers the chosen file types for this user. At start-up only when something changed (a new place, a new
// version, other types ticked); `force` from Settings.
async function registerFileTypes(force) {
  const plat = process.env.LMMH_FILETYPES_PLATFORM || process.platform;
  if (plat === 'darwin') {
    fileTypesNote = "On a Mac the file types come with the app: move it to Applications and open it once, and macOS knows them.";
    return;
  }
  if (!app.isPackaged && !process.env.LMMH_FILETYPES_TEST) {
    fileTypesNote = 'File types are registered by the downloaded app, not this development copy.';
    return;
  }
  const chosen = chosenFileTypes();
  const stamp = JSON.stringify({ at: launcher(), v: pkg.version, chosen });
  const stampFile = path.join(dataDir(), 'filetypes.json');
  let was = '';
  try { was = fs.readFileSync(stampFile, 'utf8'); } catch (e) { /* first time */ }
  if (!force && was === stamp) return;
  // icons go somewhere the system can read them (not inside the app's archive)
  const src = path.join(__dirname, '..', 'build', 'fileicons');
  const icons = path.join(dataDir(), 'fileicons');
  fs.mkdirSync(icons, { recursive: true });
  for (const f of fs.readdirSync(src)) if (/\.(ico|png)$/.test(f)) fs.copyFileSync(path.join(src, f), path.join(icons, f));
  fs.copyFileSync(path.join(__dirname, '..', 'build', 'icon.png'), path.join(icons, '..', 'fileicons-app.png'));
  if (plat === 'win32') {
    await FileAssoc.applyWindows(FileAssoc.windowsPlan(launcher(), icons, chosen), process.env.LMMH_REG || 'reg');
  } else {
    const home = process.env.LMMH_HOME || require('os').homedir();
    const existing = {};
    for (const t of FileAssoc.TYPES) if (!t.own && chosen.includes(t.ext)) existing[t.ext] = await FileAssoc.linuxExistingMime(t.ext);
    const plan = FileAssoc.linuxFiles(home, launcher(), icons, chosen, existing);
    plan.copies[0][0] = path.join(icons, '..', 'fileicons-app.png');
    await FileAssoc.applyLinux(plan);
  }
  fs.writeFileSync(stampFile, stamp);
  fileTypesNote = '';
}

app.whenReady().then(() => {
  bins = new Binaries({ bundledDir: bundledBin(), userDir: path.join(dataDir(), 'bin') });
  ytdlp = new YtDlp(bins);
  library = new Library(path.join(dataDir(), 'library-cache.json'));
  setFfmpeg(bins.ffmpeg());
  media.serve(protocol);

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
  // A song's music video, for its visual: youtube.com's own search, then YouTube Music's videos, then yt-dlp.
  handle('yt:videoSearch', async (q) => {
    q = String(q || '').trim();
    if (!q) return [];
    const why = [];
    try {
      const found = YtMusic.parseVideoSearch(await web.postJson(YtMusic.VIDEO_SEARCH_URL, YtMusic.videoSearchBody(q)));
      if (found.length) return found.slice(0, 12);
    } catch (e) {
      why.push(e.message);
    }
    try {
      const found = YtMusic.parseMusicVideoSearch(await web.postJson(YtMusic.SEARCH_URL, YtMusic.musicVideoSearchBody(q)));
      if (found.length) return found.slice(0, 12);
    } catch (e) {
      why.push(e.message);
    }
    try {
      return await ytdlp.searchVideos(q, 12);
    } catch (e) {
      why.push(e.message);
      // (the first answer says most; the downloader's own message is long and technical)
      throw new Error(`YouTube didn't answer the search (${String(why[0]).replace(/\.$/, '').slice(0, 120)}). Check the internet connection, or paste the video's link instead.`);
    }
  });
  // A pasted link: YouTube (one song, an album or a playlist, through yt-dlp) or a Spotify playlist / album /
  // song, whose songs are then found on YouTube Music.
  handle('yt:resolve', async (url) => {
    url = String(url || '').trim();
    if (Spotify.parseUrl(url)) {
      const stage = (text) => send('build:event', { type: 'stage', text });
      stage('Reading the Spotify list…');
      const search = async (q) => {
        try {
          const found = YtMusic.parseSearch(await web.postJson(YtMusic.SEARCH_URL, YtMusic.searchBody(q, true)));
          if (found.length) return found.slice(0, 8);
        } catch (e) {
          // YouTube Music's web API didn't answer: ask yt-dlp instead (slower)
        }
        return ytdlp.search(q, 8);
      };
      let shown = 0;
      const res = await Spotify.resolve(url, {
        getText: (u) => web.getText(u),
        search,
        onProgress: (done, total) => {
          send('build:event', { type: 'job', step: 'Finding the Spotify songs on YouTube Music', done, total });
          if (done === total || done - shown >= 10) {
            shown = done;
            stage(`Finding the Spotify songs on YouTube Music: ${done} of ${total}`);
          }
        },
      });
      const notes = [];
      if (res.missing.length) {
        notes.push(`Not found on YouTube Music (${res.missing.length}): ${res.missing.slice(0, 8).map((t) => `${t.artist} - ${t.title}`).join('; ')}${res.missing.length > 8 ? '; …' : ''}`);
      }
      // the notes come back with the songs, so they show in the log after the progress lines, not before
      return { tracks: res.tracks, notes };
    }
    return ytdlp.resolve(url);
  });

  // ---- previews ----
  let previewing = null;
  // Song info: the cover inside a song's own file, a search of the music catalogues, and a found cover picture.
  handle('info:fileCover', async ({ track, projectFile } = {}) => coverFile.get(track, { ffmpeg: bins.ffmpeg(), projectFile }));
  handle('info:search', async (track) => SongInfo.search(track || {}, (u) => web.getJson(u)));
  handle('info:image', async (url) => web.getImage(String(url || ''), { allowed: SongInfo.imageAllowed }));
  handle('preview:get', async ({ track, projectFile } = {}) => {
    if (previewing) previewing.abort();
    const ctl = new AbortController();
    previewing = ctl;
    try {
      const r = await preview.get(track, { ytdlp, ffmpeg: bins.ffmpeg(), projectFile, signal: ctl.signal });
      // the same file through the helper's own address, so the visual preview can listen to it
      if (r && r.file) r.mediaUrl = media.urlFor(r.file);
      return r;
    } finally {
      if (previewing === ctl) previewing = null;
    }
  });

  // ---- visuals: Lazy Mixtape Maker's shaders, video clips and their previews ----
  handle('visuals:library', () => {
    const lib = visuals();
    lib.reload();
    const s = loadSettings();
    const thumbs = VisualsLib.findVlmThumbs(lmm.findLmm(s.lmmPath) || s.lmmPath || '');
    return { shaders: lib.shaders, found: lib.found, dataDir: lib.dir, vlmThumbs: !!thumbs };
  });
  handle('visuals:mediaUrl', (name) => {
    const f = visuals().mediaPath(String(name || ''));
    return f ? media.urlFor(f) : '';
  });
  handle('visuals:vlmThumb', (id) => {
    const s = loadSettings();
    const dir = VisualsLib.findVlmThumbs(lmm.findLmm(s.lmmPath) || s.lmmPath || '');
    const f = dir && VisualsLib.vlmThumb(dir, String(id || ''));
    return f ? media.urlFor(f) : '';
  });
  handle('visuals:pickClip', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Video clip for this song',
      properties: ['openFile'],
      filters: [{ name: 'Video clips', extensions: Visuals.CLIP_EXTS.map((e) => e.slice(1)) }],
    });
    if (r.canceled) return null;
    const f = r.filePaths[0];
    return { filename: path.basename(f), size: fs.statSync(f).size, path: f, url: media.urlFor(f) };
  });
  // "Make smaller": a re-encoded copy of a song's own video or a clip (main/videoshrink.js). The copy goes in
  // "Smaller videos (playlist helper)" in the mixtapes folder (or beside the original if that isn't set); Build
  // moves it into the mixtape like any other file. Stop stops it.
  handle('video:shrink', async ({ file, kind } = {}) => {
    file = String(file || '');
    if (!path.isAbsolute(file) || !fs.existsSync(file)) throw new Error("That video isn't on this computer any more, so it can't be made smaller");
    if (building) throw new Error('Something else is being worked on. Wait for it to finish, then try again.');
    const s = loadSettings();
    const outDir = s.outputDir ? path.join(s.outputDir, 'Smaller videos (playlist helper)') : path.join(path.dirname(file), 'Smaller videos');
    building = new AbortController();
    const step = `Making ${path.basename(file)} smaller`;
    send('build:event', { type: 'job', step, done: 0, total: 100 });
    try {
      const r = await videoShrink.shrink(bins.ffmpeg(), file, outDir, {
        codec: s.shrinkCodec === 'h264' ? 'h264' : 'h265',
        maxSide: s.shrinkMaxSide === undefined ? 1080 : Number(s.shrinkMaxSide) || 0,
        sound: kind !== 'clip',
        signal: building.signal,
        onProgress: (f) => send('build:event', { type: 'job', step, done: Math.round(f * 100), total: 100 }),
      });
      if (r.kept === 'copy') Object.assign(r, { filename: path.basename(r.file), path: r.file, url: media.urlFor(r.file) });
      return r;
    } finally {
      building = null;
    }
  });
  handle('visuals:clipUrl', (file) => {
    file = String(file || '');
    if (!path.isAbsolute(file) || !Visuals.CLIP_EXTS.includes(path.extname(file).toLowerCase()) || !fs.existsSync(file)) return '';
    return media.urlFor(file);
  });

  handle('local:pickFiles', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Add songs',
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Music and music videos', extensions: LOCAL_EXTS.map((e) => e.slice(1)) }],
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
      filters: [{ name: 'Music and music videos', extensions: LOCAL_EXTS.map((e) => e.slice(1)) }],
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
  handle('pack:save', async (session) => {
    const r = await dialog.showSaveDialog(win, {
      title: 'Save a song pack for the phone',
      defaultPath: path.join(loadSettings().outputDir || app.getPath('documents'), `${Names.safeName(session.name || 'mixtape', 60)}${Pack.EXT}`),
      filters: [{ name: 'Song pack', extensions: [Pack.EXT.slice(1)] }],
    });
    if (r.canceled) return null;
    if (building) throw new Error('A mixtape is being built. Wait for it to finish, then save the pack.');
    const s = loadSettings();
    const stage = (text) => send('build:event', { type: 'stage', text });
    let last = -1;
      let jobPct = -1;
    building = new AbortController();   // the Stop button stops this too (downloading can take a while)
    try {
      const res = await songPack.save(r.filePath, session, {
        ytdlp,
        settings: { bitrate: s.bitrate, audioFormat: s.audioFormat, videos: s.videos },
        outputDir: s.outputDir,
        packs: savedPacks(),
        visuals: packVisuals(),
        signal: building.signal,
        onEvent: (ev) => send('build:event', ev),
        onProgress: (done, total) => {
          const pct = Math.floor((done / Math.max(total, 1)) * 100);
          // (for the progress window: every percent; the log gets every quarter)
          if (pct !== jobPct) {
            jobPct = pct;
            send('build:event', { type: 'job', step: 'Packing the song files', done: pct, total: 100 });
          }
          if (pct >= last + 25) {
            last = pct;
            stage(`Packing the song files… ${pct}%`);
          }
        },
      });
      rememberPack(res.file);
      return res;
    } finally {
      building = null;
    }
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
      const sess = Session.parse(text);
      const note = phoneShadersNote(sess.newShaders);
      if (note) send('build:event', { type: 'stage', text: note });
      return { type: 'session', session: sess };
    }
    // A song pack: the session plus the phone's own song files. Unpack the songs beside the pack.
    const stage = (text) => send('build:event', { type: 'stage', text });
    stage(`Opening the song pack ${path.basename(file)}…`);
    // The songs go straight into the place they'll live: the mixtape's own folder (Build then moves them into
    // place there, so there's never a second copy), or for a Lazy Mixtape Maker project, its "songs" folder.
    const outDir = loadSettings().outputDir;
    const res = await songPack.open(file, {
      dirFor: (sess) => {
        const proj = sess.project && sess.project.file;
        if (proj && path.isAbsolute(proj) && fs.existsSync(proj)) return path.join(path.dirname(proj), 'songs');
        return outDir ? path.join(outDir, Names.safeName(sess.name, 80)) : null;
      },
      clipsDirFor: (sess) => {
        const proj = sess.project && sess.project.file;
        if (proj && path.isAbsolute(proj) && fs.existsSync(proj)) return path.join(path.dirname(proj), 'clips');
        return outDir ? path.join(outDir, Names.safeName(sess.name, 80), 'clips') : null;
      },
      onEvent: (ev) => {
        stage(`Unpacking ${ev.done + 1} of ${ev.total}: ${ev.title}`);
        if (ev.total) send('build:event', { type: 'job', step: `Unpacking the songs: ${ev.title}`, done: ev.done, total: ev.total });
      },
    });
    if ((res.parts || []).length > 1) stage(`The pack came in ${res.parts.length} parts, all found: ${res.parts.map((f) => path.basename(f)).join(', ')}.`);
    const n = res.unpacked + res.reused;
    if (n) stage(`The pack's ${n} song${n === 1 ? ' is' : 's are'} in ${res.dir}${res.reused && !res.unpacked ? ' (already unpacked earlier)' : ''}. That's the mixtape's own folder: Build or Save moves ${n === 1 ? 'it' : 'them'} into place there, so there's only ever one copy. The pack itself is yours to keep or delete.`);
    if (res.clipsUnpacked) stage(`${res.clipsUnpacked} video clip${res.clipsUnpacked === 1 ? '' : 's'} for the songs' visuals unpacked into ${res.clipsDir}.`);
    if (res.missingClips.length) stage(`${res.missingClips.length} song${res.missingClips.length === 1 ? "'s video clip wasn't" : "s' video clips weren't"} in the pack, so Lazy Mixtape Maker will choose ${res.missingClips.length === 1 ? 'its' : 'their'} visual unless you pick the clip again.`);
    if (res.missing.length) stage(`${res.missing.length} phone song${res.missing.length === 1 ? " wasn't" : "s weren't"} in the pack. Use "Find phone songs" for ${res.missing.length === 1 ? 'it' : 'them'}.`);
    const shaderNote = phoneShadersNote(res.newShaders);
    if (shaderNote) stage(shaderNote);
    return { type: 'session', session: res.session };
  });

  // One song from a pack, into the project's songs folder (a song the project file on this computer lacks).
  handle('pack:extractSong', async ({ packFile, entry, projectFile, filename } = {}) => {
    if (!packFile || !songPack.isPack(packFile)) throw new Error("That isn't a song pack");
    if (!projectFile || !path.isAbsolute(projectFile) || !/\.lmm$/i.test(projectFile) || !fs.existsSync(projectFile)) throw new Error('The project file was not found');
    return songPack.extractSong(packFile, String(entry || ''), path.join(path.dirname(projectFile), 'songs'), String(filename || ''));
  });

  // ---- the Shaders tab: importing visuals the way Lazy Mixtape Maker does, straight into its library ----
  handle('shaders:list', () => {
    const lib = visuals();
    lib.reload();
    return { found: lib.found, folder: lib.folder, items: readImports().map((x) => ({ ...x, inLmm: !!lib.get(x.id) })) };
  });
  handle('shaders:read', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Import Shadertoy shaders or MilkDrop presets',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'Shadertoy ZIP or JSON, shader code, MilkDrop presets', extensions: ['zip', 'json', 'milk', 'glsl', 'frag', 'fs', 'txt'] },
        { name: 'All files', extensions: ['*'] },
      ],
    });
    if (r.canceled || !r.filePaths.length) return null;
    return readShaderFiles(r.filePaths);
  });
  // (a shader file double-clicked, or opened with the helper)
  handle('shaders:readFiles', (files) => readShaderFiles((Array.isArray(files) ? files : []).filter((f) => typeof f === 'string' && path.isAbsolute(f))));
  async function readShaderFiles(files) {
    const out = { shaders: [], problems: [], missing: [] };
    for (const f of files) {
      const name = path.basename(f);
      try {
        let got;
        if (/\.zip$/i.test(f)) got = ShaderImport.fromZip(name, await songPack.readAll(f));
        else {
          if (fs.statSync(f).size > 64 * 1024 * 1024) throw new Error("it's too big to be a shader");
          got = ShaderImport.fromFile(name, new Uint8Array(fs.readFileSync(f)));
        }
        out.shaders.push(...got.shaders);
        out.problems.push(...got.problems);
        out.missing.push(...(got.missing || []));
      } catch (e) {
        out.problems.push(`${name}: ${e.message}`);
      }
    }
    return out;
  }
  handle('shaders:add', (list) => addToLmm(Array.isArray(list) ? list : [], 'computer'));
  handle('shaders:forget', (id) => {
    writeImports(readImports().filter((x) => x.id !== String(id || '')));
    return true;
  });

  // Auto save: the mixtape as it is, so the app carries on where it was when it's opened again.
  const autoFile = () => path.join(app.getPath('userData'), 'autosave.lmmhelper');
  handle('autosave:write', (text) => {
    const f = autoFile();
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(`${f}.saving`, String(text || ''), 'utf8');
    fs.renameSync(`${f}.saving`, f);
    return true;
  });
  handle('autosave:read', () => {
    for (const f of [autoFile(), `${autoFile()}.saving`]) {
      try {
        if (fs.existsSync(f)) return fs.readFileSync(f, 'utf8');
      } catch (e) {
        // not readable
      }
    }
    return '';
  });

  // Small pictures of visuals, drawn by the app and kept here so each is drawn once (named by what decides its look).
  const thumbsDir = () => path.join(app.getPath('userData'), 'visual-thumbs');
  const thumbFile = (key) => (/^[0-9a-f]{8,40}$/.test(String(key)) ? path.join(thumbsDir(), `${key}.jpg`) : null);
  handle('thumbs:get', (key) => {
    const f = thumbFile(key);
    try {
      return f && fs.existsSync(f) ? `data:image/jpeg;base64,${fs.readFileSync(f).toString('base64')}` : '';
    } catch (e) {
      return '';
    }
  });
  handle('thumbs:fromLmm', (id) => visuals().lmmPicture(String(id || '')));
  handle('thumbs:put', (key, url) => {
    const f = thumbFile(key);
    const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(url || ''));
    if (!f || !m || m[1].length > 400000) return false;
    fs.mkdirSync(thumbsDir(), { recursive: true });
    fs.writeFileSync(f, Buffer.from(m[1], 'base64'));
    // only so many are kept, as in Lazy Mixtape Maker (they're drawn again if they're wanted)
    try {
      const all = fs.readdirSync(thumbsDir()).filter((n) => n.endsWith('.jpg'));
      if (all.length > 2000) {
        all.map((n) => ({ n, t: fs.statSync(path.join(thumbsDir(), n)).mtimeMs })).sort((a, b) => a.t - b.t)
          .slice(0, all.length - 2000).forEach((x) => fs.rmSync(path.join(thumbsDir(), x.n), { force: true }));
      }
    } catch (e) {
      // tidying is only housekeeping
    }
    return true;
  });

  handle('build:start', async (session) => {
    if (building) throw new Error('A mixtape is already being built');
    const s = loadSettings();
    if (!s.outputDir) throw new Error('Pick where mixtape folders go first');
    building = new AbortController();
    try {
      const res = await exporter.build({
        session: { ...session, settings: { ...session.settings, numbered: s.numbered, bitrate: s.bitrate, audioFormat: s.audioFormat, videos: s.videos } },
        parentDir: s.outputDir,
        packs: savedPacks(),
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
  handle('project:save', async ({ file, hash, items, covers, shaders }) => {
    if (building) throw new Error('The helper is busy with another job');
    // (only needed when songs are added, removed or moved; song info alone is written by the helper)
    let lmmPath = null;
    const s = loadSettings();
    building = new AbortController();
    try {
      const clean = items.map((t) => Session.cleanTrack(t));
      // YouTube videos picked as visuals go straight into the project's clips folder
      await YtClips.fetchAll(clean, path.join(path.dirname(file), 'clips'), {
        ytdlp, signal: building.signal, onEvent: (ev) => send('build:event', ev),
      });
      return await projectEdit.save({
        file,
        expectHash: hash,
        // (a video that couldn't be downloaded: Lazy Mixtape Maker chooses that song's visual)
        items: clean.map((t) => (YtClips.waiting([t]).length ? { ...t, visual: undefined, clip: undefined } : t)),
        covers: Session.cleanCovers(covers, items),
        shaders: shadersFor(items, shaders),
        runLmm: (args, o) => lmm.runCli(lmmPath || (lmmPath = needLmm()), args, o),
        ytdlp,
        ffmpeg: bins.ffmpeg(),
        bitrate: s.bitrate,
        audioFormat: s.audioFormat,
        videos: s.videos,
        signal: building.signal,
        onEvent: (ev) => send('build:event', ev),
      });
    } finally {
      building = null;
    }
  });
  // Song info into a mix saved in Lazy Mixtape Maker from a built mixtape folder.
  handle('mix:applyInfo', async ({ session, dir }) => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Pick the mix you saved in Lazy Mixtape Maker',
      defaultPath: dir || loadSettings().outputDir || app.getPath('music'),
      properties: ['openFile'],
      filters: [{ name: 'Lazy Mixtape Maker project', extensions: ['lmm'] }],
    });
    if (r.canceled) return null;
    const file = r.filePaths[0];
    // the file names come from the mixtape folder's own session (written by the last build)
    // (the mix may be saved somewhere else, so the folders its songs are in are tried too)
    const { doc } = projectEdit.readProject(file);
    const songDirs = doc.songs.map((x) => x.relpath && path.dirname(path.resolve(path.dirname(file), String(x.relpath)))).filter(Boolean);
    let built = null;
    for (const folder of [...new Set([dir, path.dirname(file), ...songDirs].filter(Boolean))]) {
      const own = fs.existsSync(folder) ? fs.readdirSync(folder).find((f) => f.toLowerCase().endsWith(Session.EXT)) : null;
      if (!own) continue;
      try { built = Session.parse(fs.readFileSync(path.join(folder, own), 'utf8')); break; } catch (e) { /* try the next */ }
    }
    const fileOf = new Map((built ? built.tracks : []).map((t) => [t.id, t.file]));
    // a clip the build copied into the mixtape folder is the one the mix should use
    const clipOf = new Map((built ? built.tracks : []).filter((t) => t.clip && t.clip.path).map((t) => [t.id, t.clip]));
    const tracks = session.tracks.map((t) => {
      const c = Session.cleanTrack(t);
      const b = clipOf.get(t.id);
      if (c.visual === '@clip' && c.clip && b && b.size === c.clip.size && fs.existsSync(b.path)) c.clip = { ...b };
      return { ...c, file: fileOf.get(t.id) || t.file || '' };
    });
    if (!tracks.some((t) => t.file)) throw new Error('Build the mixtape folder first, open it in Lazy Mixtape Maker and save the mix there; then pick that saved mix.');
    await YtClips.fetchAll(tracks, path.join(path.dirname(file), 'clips'), { ytdlp, onEvent: (ev) => send('build:event', ev) });
    for (const t of YtClips.waiting(tracks)) delete t.visual;   // couldn't be downloaded: Lazy Mixtape Maker chooses
    return { file, ...projectEdit.applyToMix({ file, tracks, covers: Session.cleanCovers(session.covers, tracks), shaders: shadersFor(tracks, session.shaders) }) };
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

  // The window is ready for files from the system: the ones that came before it, then each one as it comes.
  handle('os:pending', () => {
    openReady = true;
    return openQueue.splice(0);
  });
  // A file from the system while this mixtape isn't saved to a file: save it first, open without saving, or not.
  handle('dialog:beforeOpen', async (file, mixName) => {
    const r = await dialog.showMessageBox(win, {
      type: 'question',
      buttons: ['Save this mixtape first', 'Open without saving', 'Cancel'],
      defaultId: 0,
      cancelId: 2,
      noLink: true,
      title: 'Open another file?',
      message: `Open "${path.basename(String(file || ''))}"?`,
      detail: `"${mixName || 'Untitled mixtape'}" has changes that aren't saved to a file. Opening another file puts it in this one's place.`,
    });
    return ['save', 'open', 'cancel'][r.response] || 'cancel';
  });
  handle('filetypes:get', () => fileTypesState());
  handle('filetypes:set', async (chosen) => {
    const s = loadSettings();
    s.fileTypes = (Array.isArray(chosen) ? chosen : []).filter((e) => FileAssoc.byExt(e)).map(String);
    saveSettings(s);
    await registerFileTypes(true);
    return fileTypesState();
  });

  createWindow();
  registerFileTypes(false).catch((e) => console.error('file types:', e.message));
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
