// Everything that talks to YouTube goes through yt-dlp, run as a separate program.
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { cleanArtist } = require('../shared/names');

function run(bin, args, { env, onLine, signal } = {}) {
  return new Promise((resolve, reject) => {
    if (!bin) return reject(new Error('yt-dlp is missing. Open Settings and press "Update YouTube downloader".'));
    const p = spawn(bin, args, { env, windowsHide: true });
    let out = '', err = '', buf = '';
    p.stdout.setEncoding('utf8');
    p.stderr.setEncoding('utf8');
    p.stdout.on('data', (d) => {
      out += d;
      if (onLine) {
        buf += d;
        let i;
        while ((i = buf.search(/[\r\n]/)) >= 0) {
          const line = buf.slice(0, i).trim();
          buf = buf.slice(i + 1);
          if (line) onLine(line);
        }
      }
    });
    p.stderr.on('data', (d) => { err += d; });
    if (signal) signal.addEventListener('abort', () => p.kill(), { once: true });
    p.on('error', reject);
    p.on('close', (code) => {
      if (code === 0) resolve(out);
      else reject(new Error(lastError(err) || `yt-dlp stopped (code ${code})`));
    });
  });
}

function lastError(stderr) {
  const lines = String(stderr).split(/\r?\n/).filter((l) => /ERROR/.test(l));
  return (lines.pop() || '').replace(/^ERROR:\s*/, '').trim();
}

function bestThumb(e) {
  if (e.thumbnail) return e.thumbnail;
  const t = Array.isArray(e.thumbnails) ? e.thumbnails : [];
  return t.length ? t[t.length - 1].url || '' : '';
}

function entryArtist(e) {
  const list = Array.isArray(e.artists) ? e.artists : null;
  return cleanArtist((list && list.join(', ')) || e.artist || e.creator || e.channel || e.uploader || '');
}

// One yt-dlp JSON entry -> one song for the mixtape.
function toTrack(e) {
  const id = e.id || '';
  const isVideoId = /^[\w-]{11}$/.test(id);
  const url = isVideoId ? `https://music.youtube.com/watch?v=${id}` : e.webpage_url || e.url || '';
  return {
    source: 'youtube',
    url,
    videoId: isVideoId ? id : '',
    title: e.track || e.title || '',
    artist: entryArtist(e),
    album: e.album || '',
    duration: Number(e.duration) || 0,
    thumbnail: bestThumb(e),
  };
}

// The songs in a yt-dlp -J answer: a single song, or every entry of a playlist / album / search.
function tracksFromJson(text) {
  const doc = JSON.parse(text);
  const entries = Array.isArray(doc.entries) ? doc.entries : [doc];
  return entries
    .filter((e) => e && (e.id || e.url) && e.ie_key !== 'YoutubeTab' && !/\/(channel|playlist)\b/.test(e.url || ''))
    .map(toTrack)
    .filter((t) => t.url);
}

function searchUrl(query) {
  // YouTube Music's own search, "Songs" section: official tracks rather than music videos.
  return `https://music.youtube.com/search?q=${encodeURIComponent(query)}#songs`;
}

function isYoutubeUrl(s) {
  return /^https?:\/\/((www|m|music)\.)?(youtube\.com|youtu\.be)\//i.test(String(s).trim());
}

class YtDlp {
  constructor(binaries) {
    this.bins = binaries;
  }

  _run(args, opts = {}) {
    // Point yt-dlp straight at the bundled Deno (it also finds it on PATH; this just removes any doubt).
    const deno = this.bins.deno();
    const js = deno ? ['--js-runtimes', `deno:${deno}`] : [];
    return run(this.bins.ytdlp(), [...js, ...args], { env: this.bins.env(), ...opts });
  }

  async version() {
    return (await this._run(['--version'])).trim();
  }

  async search(query, limit = 15) {
    const base = ['--flat-playlist', '-J', '--no-warnings', '--playlist-end', String(limit)];
    try {
      const tracks = tracksFromJson(await this._run([...base, searchUrl(query)]));
      if (tracks.length) return tracks;
    } catch (e) {
      // fall through to a plain YouTube search
    }
    return tracksFromJson(await this._run(['--flat-playlist', '-J', '--no-warnings', `ytsearch${limit}:${query}`]));
  }

  // A pasted link: one song, an album or a playlist (YouTube Music or plain YouTube).
  async resolve(url) {
    if (!isYoutubeUrl(url)) throw new Error("That doesn't look like a YouTube or YouTube Music link");
    return tracksFromJson(await this._run(['--flat-playlist', '-J', '--no-warnings', url.trim()]));
  }

  downloadArgs(url, workDir, { bitrate = 320 } = {}) {
    return [
      '--no-playlist', '--no-warnings', '--newline', '--progress', '--no-simulate',
      '-f', 'bestaudio/best',
      '-x', '--audio-format', 'mp3', '--audio-quality', `${bitrate}K`,
      '--embed-metadata', '--embed-thumbnail', '--convert-thumbnails', 'jpg',
      '--ffmpeg-location', this.bins.ffmpeg() || 'ffmpeg',
      '-o', path.join(workDir, '%(id)s.%(ext)s'),
      '--progress-template', 'download:[progress] %(progress._percent_str)s',
      '--print', 'after_move:[file] %(filepath)s',
      url,
    ];
  }

  // Download one song as MP3 into workDir. Returns the finished file's path.
  async download(url, workDir, { bitrate = 320, onProgress, signal } = {}) {
    fs.mkdirSync(workDir, { recursive: true });
    let file = null;
    await this._run(this.downloadArgs(url, workDir, { bitrate }), {
      signal,
      onLine: (line) => {
        const m = /^\[progress\]\s*([\d.]+)%/.exec(line);
        if (m && onProgress) onProgress(Math.min(100, parseFloat(m[1])));
        const f = /^\[file\]\s*(.+)$/.exec(line);
        if (f) file = f[1].trim();
      },
    });
    if (!file || !fs.existsSync(file)) throw new Error('yt-dlp finished but the MP3 file is missing');
    return file;
  }
}

module.exports = { YtDlp, run, tracksFromJson, toTrack, searchUrl, isYoutubeUrl, lastError };
