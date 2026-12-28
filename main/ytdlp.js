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

// Is this YouTube item an audio track ("song") or a music video? YouTube Music's audio tracks come from
// auto-made "Artist - Topic" channels and start their description with "Provided to YouTube by". Everything
// else (official videos, live clips, fan uploads) is a video. '' when there isn't enough to tell.
function kindOf(e) {
  const ch = String(e.channel || e.uploader || '');
  if (/\s-\sTopic$/i.test(ch) || /^Provided to YouTube by/i.test(String(e.description || ''))) return 'song';
  if (e.description != null || e.width || e.height || e.formats) return 'video';
  return '';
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
    ...(/\s-\sTopic$/i.test(String(e.channel || e.uploader || '')) ? { kind: 'song' } : {}),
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

  // Plain YouTube videos for a search (a song's music video): [{ videoId, title, channel, length, duration, url }].
  async searchVideos(query, limit = 12) {
    const doc = JSON.parse(await this._run(['--flat-playlist', '-J', '--no-warnings', `ytsearch${limit}:${query}`]));
    return (doc.entries || []).filter((e) => /^[\w-]{11}$/.test(e.id || '') && Number(e.duration) > 0).map((e) => {
      const d = Math.round(Number(e.duration));
      return {
        videoId: e.id, title: e.title || '', channel: e.channel || e.uploader || '',
        length: `${Math.floor(d / 60)}:${String(d % 60).padStart(2, '0')}`, duration: d, views: '',
        thumb: `https://i.ytimg.com/vi/${e.id}/mqdefault.jpg`, thumbs: [], url: `https://www.youtube.com/watch?v=${e.id}`,
      };
    });
  }

  // A pasted link: one song, an album or a playlist (YouTube Music or plain YouTube).
  async resolve(url) {
    if (!isYoutubeUrl(url)) throw new Error("That doesn't look like a YouTube or YouTube Music link");
    return tracksFromJson(await this._run(['--flat-playlist', '-J', '--no-warnings', url.trim()]));
  }

  // How to fetch one song. A music video (when videos are kept) comes as an MP4: H.264 picture up to 1080p
  // where YouTube has it (the most widely readable kind) with AAC sound. Everything else becomes MP3 at the
  // chosen quality, or FLAC. YouTube's own sound is already compressed (Opus or AAC), so FLAC can't add detail;
  // it only skips a second round of MP3 compression, at about three times the size.
  downloadArgs(url, workDir, { bitrate = 320, format = 'mp3', asVideo = false } = {}) {
    const media = asVideo
      ? ['-f', 'bv*[height<=1080][vcodec^=avc1]+ba[ext=m4a]/bv*[height<=1080]+ba/b[height<=1080]/b', '--merge-output-format', 'mp4', '--embed-metadata']
      : ['-f', 'bestaudio/best', '-x', '--audio-format', format === 'flac' ? 'flac' : 'mp3',
        ...(format === 'flac' ? [] : ['--audio-quality', `${bitrate}K`]),
        '--embed-metadata', '--embed-thumbnail', '--convert-thumbnails', 'jpg'];
    return [
      '--no-playlist', '--no-warnings', '--newline', '--progress', '--no-simulate',
      ...media,
      '--ffmpeg-location', this.bins.ffmpeg() || 'ffmpeg',
      '-o', path.join(workDir, '%(id)s.%(ext)s'),
      '--progress-template', 'download:[progress] %(progress._percent_str)s',
      '--print', 'after_move:[file] %(filepath)s',
      url,
    ];
  }

  // Asks YouTube what the item is (see kindOf).
  async probeKind(url, signal) {
    try {
      return kindOf(JSON.parse(await this._run(['-J', '--no-playlist', '--no-warnings', url], { signal })));
    } catch (e) {
      if (signal && signal.aborted) throw e;
      return '';
    }
  }

  // Download one song into workDir: a music video as MP4 when `videos` is 'video', otherwise MP3 or FLAC.
  // `kind` is what's already known about it ('song' / 'video' / ''); unknown ones are asked about first.
  // Returns the finished file's path; its extension says what it became.
  async download(url, workDir, { bitrate = 320, format = 'mp3', videos = 'video', kind = '', onProgress, signal } = {}) {
    fs.mkdirSync(workDir, { recursive: true });
    if (videos === 'video' && !kind) kind = await this.probeKind(url, signal);
    let file = null;
    await this._run(this.downloadArgs(url, workDir, { bitrate, format, asVideo: videos === 'video' && kind === 'video' }), {
      signal,
      onLine: (line) => {
        const m = /^\[progress\]\s*([\d.]+)%/.exec(line);
        if (m && onProgress) onProgress(Math.min(100, parseFloat(m[1])));
        const f = /^\[file\]\s*(.+)$/.exec(line);
        if (f) file = f[1].trim();
      },
    });
    if (!file || !fs.existsSync(file)) throw new Error('yt-dlp finished but the downloaded file is missing');
    return file;
  }

  // A YouTube video to loop as a song's visual: the picture only (the clip plays silent), as an MP4 that Lazy
  // Mixtape Maker reads (H.264 up to 1080p where YouTube has it). Saved as `file`; returns its path.
  async downloadClip(url, file, { onProgress, signal } = {}) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const stem = file.replace(/\.mp4$/i, '');
    let got = null;
    await this._run([
      '--no-playlist', '--no-warnings', '--newline', '--progress', '--no-simulate', '--no-part',
      '-f', 'bv*[height<=1080][vcodec^=avc1][ext=mp4]/bv*[height<=1080][ext=mp4]/bv*[height<=1080]/b[height<=1080]/b',
      '--remux-video', 'mp4',
      '--ffmpeg-location', this.bins.ffmpeg() || 'ffmpeg',
      '-o', `${stem}.%(ext)s`,
      '--progress-template', 'download:[progress] %(progress._percent_str)s',
      '--print', 'after_move:[file] %(filepath)s',
      url,
    ], {
      signal,
      onLine: (line) => {
        const m = /^\[progress\]\s*([\d.]+)%/.exec(line);
        if (m && onProgress) onProgress(Math.min(100, parseFloat(m[1])));
        const f = /^\[file\]\s*(.+)$/.exec(line);
        if (f) got = f[1].trim();
      },
    });
    if (!got || !fs.existsSync(got)) throw new Error('yt-dlp finished but the downloaded video is missing');
    if (path.resolve(got) !== path.resolve(file)) fs.renameSync(got, file);
    return file;
  }

  // A short-lived copy to listen to before adding: the sound only (small and quick), or YouTube's small
  // 360p MP4 for a music video. Saved into `dir`; returns the file's path.
  async preview(url, dir, { kind = '', signal } = {}) {
    fs.mkdirSync(dir, { recursive: true });
    const f = kind === 'video' ? '18/b[height<=480][ext=mp4]/bestaudio[ext=m4a]/bestaudio/b' : 'bestaudio[ext=m4a]/bestaudio/18/b';
    const out = await this._run(['--no-playlist', '--no-warnings', '--no-simulate', '--no-part', '-f', f,
      '-o', path.join(dir, 'preview-%(id)s-%(format_id)s.%(ext)s'), '--print', 'after_move:%(filepath)s', url], { signal });
    const file = out.trim().split(/\r?\n/).pop();
    if (!file || !fs.existsSync(file)) throw new Error('The preview could not be fetched from YouTube');
    return file;
  }
}

module.exports = { YtDlp, run, tracksFromJson, toTrack, kindOf, searchUrl, isYoutubeUrl, lastError };
