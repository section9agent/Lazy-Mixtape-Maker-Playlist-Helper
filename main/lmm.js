// Opening the finished mixtape in Lazy Mixtape Maker.
//
// Lazy Mixtape Maker's start-up (lazy_mixtape_maker/__main__.py) opens its window for "--gui <file>" and adds the
// file the same way its "Add playlist" button does, so the songs arrive in playlist order. No change to it is needed.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');

// Where Lazy Mixtape Maker usually ends up after unzipping a release (LazyMixtapeMaker-<OS>.zip).
function guessPaths(platform = process.platform, home = os.homedir()) {
  const places = [path.join(home, 'Downloads'), path.join(home, 'Desktop'), path.join(home, 'Applications'), home];
  if (platform === 'win32') {
    const pf = [process.env.ProgramFiles, process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs')].filter(Boolean);
    return [...places, ...pf].flatMap((p) => [
      path.join(p, 'LazyMixtapeMaker', 'LazyMixtapeMaker.exe'),
      path.join(p, 'LazyMixtapeMaker-Windows', 'LazyMixtapeMaker', 'LazyMixtapeMaker.exe'),
    ]);
  }
  if (platform === 'darwin') {
    return ['/Applications', ...places].map((p) => path.join(p, 'Lazy Mixtape Maker.app'));
  }
  return places.flatMap((p) => [
    path.join(p, 'LazyMixtapeMaker', 'LazyMixtapeMaker'),
    path.join(p, 'LazyMixtapeMaker-Linux', 'LazyMixtapeMaker', 'LazyMixtapeMaker'),
  ]);
}

function findLmm(saved) {
  if (saved && fs.existsSync(saved)) return saved;
  return guessPaths().find((p) => fs.existsSync(p)) || null;
}

// The program and arguments that open `playlist` in Lazy Mixtape Maker.
function launchCommand(lmmPath, playlist, platform = process.platform) {
  if (platform === 'darwin' && lmmPath.endsWith('.app')) {
    return { cmd: 'open', args: ['-n', '-a', lmmPath, '--args', '--gui', playlist] };
  }
  if (/\.py$/i.test(lmmPath)) return { cmd: platform === 'win32' ? 'python' : 'python3', args: [lmmPath, '--gui', playlist] };
  return { cmd: lmmPath, args: ['--gui', playlist] };
}

function openInLmm(lmmPath, playlist) {
  const { cmd, args } = launchCommand(lmmPath, playlist);
  const child = spawn(cmd, args, { detached: true, stdio: 'ignore', cwd: path.dirname(playlist), windowsHide: false });
  child.on('error', () => {});
  child.unref();
}

module.exports = { guessPaths, findLmm, launchCommand, openInLmm };
