// Downloads the programs the app ships with into bin/: yt-dlp and Deno for this computer's system.
// Run by the GitHub build workflow before packaging (and by "npm run fetch-bin" for a local build).
// ffmpeg comes from the ffmpeg-static package instead.
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const { ytdlpAssetName, denoAssetName, EXE } = require('../main/binaries');

const BIN = path.join(__dirname, '..', 'bin');

async function download(url, dest) {
  const res = await fetch(url, { redirect: 'follow' });
  if (!res.ok) throw new Error(`${url} -> HTTP ${res.status}`);
  fs.writeFileSync(dest, Buffer.from(await res.arrayBuffer()));
  console.log(`fetched ${path.basename(dest)} (${(fs.statSync(dest).size / 1e6).toFixed(1)} MB)`);
}

(async () => {
  fs.mkdirSync(BIN, { recursive: true });
  const yt = path.join(BIN, 'yt-dlp' + EXE);
  await download(`https://github.com/yt-dlp/yt-dlp/releases/latest/download/${ytdlpAssetName()}`, yt);
  fs.chmodSync(yt, 0o755);

  const zip = path.join(BIN, 'deno.zip');
  await download(`https://github.com/denoland/deno/releases/latest/download/${denoAssetName()}`, zip);
  if (process.platform === 'win32') {
    // Windows 10 and later ship bsdtar, which unpacks zip files. Use it by full path so Git's tar isn't picked.
    const tar = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
    execFileSync(tar, ['-xf', zip, '-C', BIN]);
  }
  else execFileSync('unzip', ['-o', '-q', zip, '-d', BIN]);

  fs.unlinkSync(zip);
  fs.chmodSync(path.join(BIN, 'deno' + EXE), 0o755);
  console.log('bin/ is ready:', fs.readdirSync(BIN).join(', '));
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
