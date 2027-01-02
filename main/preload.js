// The only doorway between the window and the rest of the computer. The Android app provides the same
// `window.helper` calls (renderer/platform-android.js), so the screens are shared.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const call = async (ch, ...args) => {
  const r = await ipcRenderer.invoke(ch, ...args);
  if (!r.ok) throw new Error(r.error);
  return r.value;
};

const on = (ch, fn) => {
  const h = (_e, data) => fn(data);
  ipcRenderer.on(ch, h);
  return () => ipcRenderer.removeListener(ch, h);
};

contextBridge.exposeInMainWorld('helper', {
  platform: 'desktop',
  info: () => call('app:info'),
  getSettings: () => call('settings:get'),
  setSettings: (s) => call('settings:set', s),
  toolsStatus: () => call('tools:status'),
  updateYtdlp: () => call('tools:updateYtdlp'),
  search: (q) => call('yt:search', q),
  searchVideos: (q) => call('yt:videoSearch', q),
  resolve: (url) => call('yt:resolve', url),
  pickFiles: () => call('local:pickFiles'),
  pickFolder: () => call('local:pickFolder'),
  pickOneFile: () => call('local:pickOneFile'),
  fromDropped: (files) => call('local:fromPaths', Array.from(files).map((f) => webUtils.getPathForFile(f))),
  matchDevice: (tracks) => call('local:matchDevice', tracks),
  pickDir: (title) => call('dialog:pickDir', title),
  pickLmm: () => call('dialog:pickLmm'),
  saveSession: (s) => call('session:save', s),
  savePack: (s) => call('pack:save', s),
  openSession: () => call('session:open'),
  openSessionFile: (file) => call('session:open', file),
  shadersReadFiles: (files) => call('shaders:readFiles', files),
  pendingOpens: () => call('os:pending'),
  onOpenFile: (fn) => on('os:openFile', fn),
  askBeforeOpening: (file, mixName) => call('dialog:beforeOpen', file, mixName),
  fileTypes: () => call('filetypes:get'),
  setFileTypes: (chosen) => call('filetypes:set', chosen),
  build: (s) => call('build:start', s),
  stopBuild: () => call('build:stop'),
  openFolder: (d) => call('shell:openFolder', d),
  findLmm: () => call('lmm:find'),
  openInLmm: (playlist) => call('lmm:open', playlist),
  openProject: (opts) => call('project:open', opts),
  extractPackSong: (o) => call('pack:extractSong', o),
  // the Shaders tab
  shadersList: () => call('shaders:list'),
  shadersRead: () => call('shaders:read'),
  shadersAdd: (list) => call('shaders:add', list),
  shadersForget: (id) => call('shaders:forget', id),
  thumbGet: (key) => call('thumbs:get', key),
  thumbFromLmm: (id) => call('thumbs:fromLmm', id),
  autosave: (text) => call('autosave:write', text),
  autoload: () => call('autosave:read'),
  thumbPut: (key, url) => call('thumbs:put', key, url),
  saveProject: (p) => call('project:save', p),
  openProjectInLmm: (file) => call('lmm:openProject', file),
  applyInfoToMix: (session, dir) => call('mix:applyInfo', { session, dir }),
  checkUpdates: () => call('updates:check'),
  openUrl: (u) => call('shell:openUrl', u),
  preview: (track, projectFile) => call('preview:get', { track, projectFile }),
  fileCover: (track, projectFile) => call('info:fileCover', { track, projectFile }),
  findSongInfo: (track) => call('info:search', track),
  coverImage: (url) => call('info:image', url),
  visualsLibrary: () => call('visuals:library'),
  visualMedia: (name) => call('visuals:mediaUrl', name),
  vlmThumb: (id) => call('visuals:vlmThumb', id),
  pickClip: () => call('visuals:pickClip'),
  shrinkVideo: (o) => call('video:shrink', o),
  clipUrl: (clip) => call('visuals:clipUrl', clip && clip.path),
  onBuildEvent: (fn) => on('build:event', fn),
  onMatchProgress: (fn) => on('match:progress', fn),
});
