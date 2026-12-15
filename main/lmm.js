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

// Lazy Mixtape Maker's own command line ("edit" etc., lazy_mixtape_maker/cli.py) is the same program: any
// first argument that isn't a file or --gui goes to the command line. On a Mac that's the program inside the app.
function cliCommand(lmmPath, platform = process.platform) {
  if (/\.py$/i.test(lmmPath)) return { cmd: platform === 'win32' ? 'python' : 'python3', args: [lmmPath] };
  if (lmmPath.endsWith('.app')) {
    const dir = path.join(lmmPath, 'Contents', 'MacOS');
    let exe = path.join(dir, 'LazyMixtapeMaker');
    if (!fs.existsSync(exe) && fs.existsSync(dir)) {
      const any = fs.readdirSync(dir).find((f) => !f.startsWith('.'));
      if (any) exe = path.join(dir, any);
    }
    return { cmd: exe, args: [] };
  }
  return { cmd: lmmPath, args: [] };
}

// Runs Lazy Mixtape Maker's command line and waits. Resolves { code, out, err }; never rejects for a bad exit.
// (The Windows app has no console, so its messages may be empty: the caller checks the result file too.)
function runCli(lmmPath, args, { signal, cwd } = {}) {
  return new Promise((resolve, reject) => {
    const { cmd, args: pre } = cliCommand(lmmPath);
    const p = spawn(cmd, [...pre, ...args], { windowsHide: true, cwd, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
    let out = '';
    let err = '';
    p.stdout.on('data', (d) => { out += d; });
    p.stderr.on('data', (d) => { err += d; });
    if (signal) signal.addEventListener('abort', () => p.kill(), { once: true });
    p.on('error', (e) => reject(new Error(`Couldn't start Lazy Mixtape Maker (${e.message}). Check where it is in Settings.`)));
    p.on('close', (code) => resolve({ code, out, err }));
  });
}

// Opens a project (.lmm) in Lazy Mixtape Maker: its start-up opens a .lmm given after --gui as a session.
function openProject(lmmPath, file) {
  openInLmm(lmmPath, file);
}

module.exports = { guessPaths, findLmm, launchCommand, openInLmm, cliCommand, runCli, openProject };
