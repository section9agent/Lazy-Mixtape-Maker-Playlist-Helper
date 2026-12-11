// Finds the helper programs the app runs: yt-dlp (downloads from YouTube), Deno (a small JavaScript engine
// yt-dlp needs for YouTube) and ffmpeg (turns the audio into MP3 and adds the cover art).
//
// yt-dlp and Deno ship inside the app (resources/bin). YouTube changes often and breaks yt-dlp, so the app can
// fetch the newest yt-dlp into its own data folder; a copy there wins over the bundled one.
const fs = require('fs');
const path = require('path');

const isWin = process.platform === 'win32';
const EXE = isWin ? '.exe' : '';

function ytdlpAssetName(platform = process.platform, arch = process.arch) {
  if (platform === 'win32') return 'yt-dlp.exe';
  if (platform === 'darwin') return 'yt-dlp_macos';
  return arch === 'arm64' ? 'yt-dlp_linux_aarch64' : 'yt-dlp_linux';
}

function denoAssetName(platform = process.platform, arch = process.arch) {
  const a = arch === 'arm64' ? 'aarch64' : 'x86_64';
  if (platform === 'win32') return `deno-${a}-pc-windows-msvc.zip`;
  if (platform === 'darwin') return `deno-${a}-apple-darwin.zip`;
  return `deno-${a}-unknown-linux-gnu.zip`;
}

class Binaries {
  constructor({ bundledDir, userDir }) {
    this.bundledDir = bundledDir;   // read-only (inside the app)
    this.userDir = userDir;         // writable (the app's data folder)
  }

  _first(...cands) {
    for (const c of cands) if (c && fs.existsSync(c)) return c;
    return null;
  }

  ytdlp() {
    return this._first(path.join(this.userDir, 'yt-dlp' + EXE), path.join(this.bundledDir, 'yt-dlp' + EXE));
  }

  deno() {
    return this._first(path.join(this.userDir, 'deno' + EXE), path.join(this.bundledDir, 'deno' + EXE));
  }

  ffmpeg() {
    let p = null;
    try {
      p = require('ffmpeg-static');
    } catch (e) {
      p = null;
    }
    // Inside a packaged app the binary is unpacked next to app.asar, not inside it.
    if (p) p = p.replace(`app.asar${path.sep}`, `app.asar.unpacked${path.sep}`);
    return this._first(p, path.join(this.bundledDir, 'ffmpeg' + EXE));
  }

  // Environment for running yt-dlp: Deno and ffmpeg's folders go first on PATH so yt-dlp finds them.
  env() {
    const dirs = [this.deno(), this.ffmpeg()].filter(Boolean).map((p) => path.dirname(p));
    const sep = isWin ? ';' : ':';
    return { ...process.env, PATH: [...new Set(dirs), process.env.PATH || ''].join(sep), PYTHONIOENCODING: 'utf-8' };
  }

  status() {
    return { ytdlp: this.ytdlp(), deno: this.deno(), ffmpeg: this.ffmpeg() };
  }

  // Download the newest yt-dlp from its GitHub releases into the data folder.
  async updateYtdlp(fetchImpl = fetch) {
    const url = `https://github.com/yt-dlp/yt-dlp/releases/latest/download/${ytdlpAssetName()}`;
    const res = await fetchImpl(url, { redirect: 'follow' });
    if (!res.ok) throw new Error(`GitHub answered ${res.status} while fetching yt-dlp`);
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 1_000_000) throw new Error('The yt-dlp download came back too small; try again later');
    fs.mkdirSync(this.userDir, { recursive: true });
    const dest = path.join(this.userDir, 'yt-dlp' + EXE);
    const tmp = dest + '.part';
    fs.writeFileSync(tmp, buf);
    fs.chmodSync(tmp, 0o755);
    fs.renameSync(tmp, dest);
    return dest;
  }
}

module.exports = { Binaries, ytdlpAssetName, denoAssetName, EXE };
