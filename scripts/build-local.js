// Builds the apps on your own computer: the desktop app for this system and the Android APK.
// It checks for each tool first and says what to install when one is missing.
//
//   node scripts/build-local.js            both apps
//   node scripts/build-local.js desktop    only the desktop app
//   node scripts/build-local.js android    only the Android app
//
// On Windows, double-click build-windows.bat in the main folder, which runs this.
// What it makes goes in the "dist" folder.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const DIST = path.join(ROOT, 'dist');
const ANDROID = path.join(ROOT, 'android-app');
const WIN = process.platform === 'win32';
const VERSION = require('../package.json').version;

const want = process.argv.slice(2).map((a) => a.toLowerCase());
const doDesktop = !want.length || want.includes('desktop');
const doAndroid = !want.length || want.includes('android');

const say = (m = '') => console.log(m);
const head = (m) => say(`\n=== ${m} ===`);

// Runs a program and shows its output. npm, npx and gradlew are batch files on Windows, so they go through the shell.
function run(cmd, args, opts = {}) {
  say(`> ${cmd} ${args.join(' ')}`);
  const r = spawnSync(cmd, args, { stdio: 'inherit', shell: WIN, ...opts });
  if (r.error) throw new Error(`Couldn't start ${cmd}: ${r.error.message}`);
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(' ')} stopped with an error (code ${r.status}). The lines above say why.`);
}

// Runs a program quietly and gives back what it printed, or null when it isn't there.
function ask(cmd, args, env) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', shell: WIN, env: env || process.env });
  if (r.error || r.status !== 0) return null;
  return `${r.stdout || ''}${r.stderr || ''}`;
}

function nodeMajor() {
  return Number(process.versions.node.split('.')[0]);
}

// ---------- Java (JDK 21 or newer) ----------
// Android Studio brings its own Java ("jbr"), so that is used when no other is set up.
function javaMajor(javaHome) {
  const bin = javaHome ? path.join(javaHome, 'bin', WIN ? 'java.exe' : 'java') : 'java';
  if (javaHome && !fs.existsSync(bin)) return 0;
  const out = ask(WIN && javaHome ? `"${bin}"` : bin, ['-version']);
  const m = out && /version "(\d+)(?:\.(\d+))?/.exec(out);
  if (!m) return 0;
  return m[1] === '1' ? Number(m[2]) : Number(m[1]);
}

function findJava() {
  const tries = [];
  if (process.env.JAVA_HOME) tries.push(process.env.JAVA_HOME);
  if (WIN) {
    const pf = process.env.ProgramFiles || 'C:\\Program Files';
    tries.push(path.join(pf, 'Android', 'Android Studio', 'jbr'));
    if (process.env.LOCALAPPDATA) tries.push(path.join(process.env.LOCALAPPDATA, 'Programs', 'Android Studio', 'jbr'));
  } else if (process.platform === 'darwin') {
    tries.push('/Applications/Android Studio.app/Contents/jbr/Contents/Home');
  } else {
    tries.push(path.join(os.homedir(), 'android-studio', 'jbr'), '/opt/android-studio/jbr');
  }
  for (const home of tries) {
    const v = javaMajor(home);
    if (v) return { home, version: v };
  }
  const v = javaMajor(null);   // whatever "java" is on the PATH
  return v ? { home: '', version: v } : null;
}

// ---------- Android SDK ----------
function findSdk() {
  const tries = [process.env.ANDROID_HOME, process.env.ANDROID_SDK_ROOT];
  if (WIN && process.env.LOCALAPPDATA) tries.push(path.join(process.env.LOCALAPPDATA, 'Android', 'Sdk'));
  else if (process.platform === 'darwin') tries.push(path.join(os.homedir(), 'Library', 'Android', 'sdk'));
  else tries.push(path.join(os.homedir(), 'Android', 'Sdk'));
  return tries.find((d) => d && fs.existsSync(path.join(d, 'platform-tools'))) ||
    tries.find((d) => d && fs.existsSync(d)) || '';
}

// ---------- the builds ----------
function buildDesktop() {
  head('Desktop app');
  run('npm', ['ci', '--no-audit', '--no-fund'], { cwd: ROOT });   // exactly the versions the GitHub builds use
  const bin = path.join(ROOT, 'bin');
  const have = fs.existsSync(bin) && fs.readdirSync(bin).some((n) => /^yt-dlp/.test(n));
  if (have) say('yt-dlp and Deno are already in bin/ (delete the bin folder to download the newest again).');
  else run('node', ['scripts/fetch-bin.js'], { cwd: ROOT });
  const target = WIN ? ['--win'] : process.platform === 'darwin' ? ['--mac'] : ['--linux'];
  run('npx', ['electron-builder', ...target, '--publish', 'never'], {
    cwd: ROOT, env: { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: 'false' },   // unsigned, like the GitHub builds
  });
  const made = fs.readdirSync(DIST).filter((n) => n.includes(VERSION) && /\.(zip|AppImage|tar\.gz|exe|dmg)$/.test(n));
  return made.map((n) => path.join(DIST, n));
}

function androidProblems() {
  const problems = [];
  if (nodeMajor() < 24) {
    problems.push(`Node.js 24 or newer (this computer has ${process.versions.node}). The Android tools need it; ` +
      'install the "LTS" version from https://nodejs.org (it replaces the old one).');
  }
  const java = findJava();
  if (!java || java.version < 21) {
    problems.push(`Java 21 or newer${java ? ` (found Java ${java.version})` : ''}. Installing Android Studio from ` +
      'https://developer.android.com/studio brings it; this script finds it there.');
  }
  const sdk = findSdk();
  if (!sdk) {
    problems.push('The Android SDK. Install Android Studio from https://developer.android.com/studio, open it once and ' +
      'let its setup download the SDK (the "Standard" setup is fine).');
  }
  return { problems, java, sdk };
}

function buildAndroid() {
  head('Android app');
  const { problems, java, sdk } = androidProblems();
  if (problems.length) {
    say('The Android app can\'t be built yet. This computer needs:');
    for (const p of problems) say(`  - ${p}`);
    throw new Error('Android tools missing');
  }
  say(`Using Java ${java.version}${java.home ? ` from ${java.home}` : ''} and the Android SDK in ${sdk}`);
  const env = { ...process.env, ANDROID_HOME: sdk, ANDROID_SDK_ROOT: sdk };
  if (java.home) {
    env.JAVA_HOME = java.home;
    env.PATH = path.join(java.home, 'bin') + path.delimiter + (process.env.PATH || process.env.Path || '');
    if (WIN) env.Path = env.PATH;
  }
  // Gradle also reads the SDK's place from local.properties (backslashes doubled, as the file format wants).
  fs.writeFileSync(path.join(ANDROID, 'android', 'local.properties'), `sdk.dir=${sdk.replace(/\\/g, '\\\\').replace(/:/g, '\\:')}\n`);
  run('npm', ['ci', '--no-audit', '--no-fund'], { cwd: ANDROID, env });
  run('node', [path.join('..', 'scripts', 'android-www.js')], { cwd: ANDROID, env });
  run('npx', ['cap', 'sync', 'android'], { cwd: ANDROID, env });
  const gradleDir = path.join(ANDROID, 'android');
  if (!WIN) fs.chmodSync(path.join(gradleDir, 'gradlew'), 0o755);
  run(WIN ? 'gradlew.bat' : './gradlew', ['assembleDebug'], { cwd: gradleDir, env });
  const apk = path.join(gradleDir, 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk');
  if (!fs.existsSync(apk)) throw new Error('Gradle finished but no APK was made.');
  const out = path.join(DIST, `LMM-Playlist-Helper-${VERSION}-android.apk`);
  fs.copyFileSync(apk, out);
  return [out];
}

(() => {
  say(`Lazy Mixtape Maker Playlist Helper ${VERSION}: building on this computer`);
  if (nodeMajor() < 22) {
    say(`\nNode.js 22 or newer is needed (this computer has ${process.versions.node}). Install the "LTS" version from https://nodejs.org and run this again.`);
    process.exit(1);
  }
  fs.mkdirSync(DIST, { recursive: true });
  const made = [];
  const failed = [];
  for (const [name, fn, on] of [['desktop app', buildDesktop, doDesktop], ['Android app', buildAndroid, doAndroid]]) {
    if (!on) continue;
    try {
      made.push(...fn());
    } catch (e) {
      if (e.message !== 'Android tools missing') say(`\n${e.message}`);
      failed.push(name);
    }
  }
  head('Done');
  if (made.length) {
    say('Made:');
    for (const f of made) say(`  ${f}`);
  }
  if (failed.length) say(`Not built: the ${failed.join(' and the ')}. See above for why.`);
  process.exit(failed.length ? 1 : 0);
})();
