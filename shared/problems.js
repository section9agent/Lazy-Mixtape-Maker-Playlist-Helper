// Plain-English problem messages that say which song or file is the trouble, whether it's a local file or a
// YouTube link, what went wrong and what to do about it. Used by both apps.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HelperProblems = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const short = (s, n) => {
    s = String(s || '').replace(/\s+/g, ' ').trim();
    return s.length > n ? s.slice(0, n - 1) + '…' : s;
  };
  const baseName = (p) => String(p || '').split(/[\\/]/).pop();

  function songName(t) {
    if (!t) return 'a song';
    const artist = String(t.artist || '').trim();
    const title = String(t.title || '').trim() || baseName(t.filename || t.path) || 'Untitled';
    return artist ? `${artist} - ${title}` : title;
  }

  // What kind of song it is and where it lives, for the person to find it.
  // device: 'phone' or 'computer' (which app is talking).
  function where(t, device = 'computer') {
    if (!t) return '';
    const yt = t.url || (t.videoId ? `https://music.youtube.com/watch?v=${t.videoId}` : '');
    if (t.source === 'youtube') {
      const from = t.spotifyId ? 'a Spotify song matched to a YouTube link' : 'a YouTube link';
      return yt ? `${from}: ${yt}` : from;
    }
    if (t.source === 'device') return `a local file on the phone: ${t.filename || 'no file name'}`;
    if (t.source === 'local') return `a local file on the computer: ${t.path || t.filename || 'no file name'}`;
    if (t.source === 'lmm') return `a song in the Lazy Mixtape Maker project: ${t.path || t.filename || 'no file name'}`;
    return device === 'phone' ? 'a song on this list' : 'a song on the list';
  }

  // "Neon Harbor - Chrome Sunset" (a YouTube link: https://...)
  function songText(t, device) {
    const w = where(t, device);
    return `"${short(songName(t), 120)}"${w ? ` (${w})` : ''}`;
  }

  // The same for a song's video clip, or a YouTube video picked as its visual.
  function clipText(t) {
    const c = (t && t.clip) || {};
    if (c.youtube) return `the YouTube video picked as the visual for "${short(songName(t), 100)}" (a YouTube link: ${c.youtube})`;
    return `the video clip picked for "${short(songName(t), 100)}" (a local file: ${c.path || c.filename || 'no file name'})`;
  }

  // An error from the browser, Node, yt-dlp or ffmpeg, said plainly. `device` is 'phone' or 'computer'.
  function plain(err, device = 'computer') {
    if (!err) return 'something went wrong';
    const name = err.name || '';
    const code = err.code || '';
    let m = String(err.message || err || '').trim();
    if (name === 'NotReadableError' || /could not be read, typically due to permission/i.test(m)) {
      return device === 'phone'
        ? "the phone won't let the app read this file any more. That happens when the file was moved, renamed, edited or deleted after you added it, or when it lives in a cloud app (Drive, Photos and so on) that took back access"
        : "the file can't be read any more; it may have been moved, edited or deleted";
    }
    if (name === 'NotFoundError' || code === 'ENOENT' || /no such file|doesn't exist|does not exist|not found/i.test(m) && /file|director/i.test(m)) return "the file isn't there any more (moved, renamed or deleted)";
    if (name === 'NotAllowedError' || name === 'SecurityError' || code === 'EACCES' || code === 'EPERM') return 'permission to read or write the file was refused';
    if (name === 'QuotaExceededError' || code === 'ENOSPC' || /no space|quota|disk full/i.test(m)) return `the ${device === 'phone' ? 'phone' : 'disk'} is out of space`;
    if (code === 'EBUSY') return 'another program is using the file';
    if (name === 'AbortError' || /^stopped$/i.test(m)) return 'it was stopped';
    // yt-dlp
    m = m.replace(/^[\s\S]*?ERROR:\s*/, '').replace(/\s*;?\s*please report this issue[\s\S]*$/i, '').replace(/\s*\(caused by[\s\S]*$/i, '');
    if (/proxy|Unable to connect|getaddrinfo|ENOTFOUND|ECONNREFUSED|ECONNRESET|timed out|Network is unreachable|Failed to fetch|NetworkError/i.test(m)) return "YouTube (or the internet) couldn't be reached. Check the connection and try again";
    if (/Sign in to confirm (your age|you.re not a bot)/i.test(m)) return 'YouTube wants a signed-in account for this one (age check or bot check), so it can\'t be downloaded here';
    if (/Video unavailable|This video is private|has been removed|not available in your country|members-only/i.test(m)) return `YouTube says the video isn't available (${short(m.replace(/^\[youtube\]\s*[\w-]{11}:\s*/, ''), 120)})`;
    if (/HTTP Error 403/i.test(m)) return 'YouTube refused the download (HTTP 403). Updating yt-dlp in Settings usually fixes this';
    if (/HTTP Error 429/i.test(m)) return 'YouTube says too many downloads too fast (HTTP 429). Wait a while and try again';
    if (/Invalid data found when processing input|moov atom not found|could not find codec/i.test(m)) return "the file is damaged or isn't a song or video ffmpeg can read";
    m = m.replace(/^\[youtube\]\s*[\w-]{11}:\s*/, '').replace(/^Error:\s*/, '');
    return short(m, 220) || 'something went wrong';
  }

  const tidy = (s) => String(s || '').replace(/\s*\.+\s*$/, '');

  // One line about a song: what we were doing, which song, why, and what to do.
  function songLine(t, doing, err, device = 'computer', todo = '') {
    const why = typeof err === 'string' ? err : plain(err, device);
    const fix = todo || fixFor(t, err, device);
    return `Couldn't ${doing} ${songText(t, device)}: ${tidy(why)}.${fix ? ' ' + fix : ''}`;
  }

  // What usually helps, by kind of song.
  function fixFor(t, err, device) {
    const why = typeof err === 'string' ? err : plain(err, device);
    if (/space/.test(why)) return 'Free some space and try again.';
    if (/couldn't be reached/.test(why)) return '';
    if (!t) return '';
    if (t.source === 'device') return 'Add the song again from the phone, or take it off the list, then try again.';
    if (t.source === 'local' || t.source === 'lmm') return /isn't there|can't be read|damaged/.test(why) ? 'Find the file, then remove the song and add it again from its new place.' : '';
    if (t.source === 'youtube') return /isn't available|signed-in/.test(why) ? 'Pick another YouTube version of the song, or use a local file of it.' : '';
    return '';
  }

  // An Error carrying its song, so callers further up can still tell which one it was.
  function songError(t, doing, err, device = 'computer', todo = '') {
    const e = new Error(songLine(t, doing, err, device, todo));
    e.track = t;
    e.cause = err;
    e.plain = true;
    return e;
  }

  // A file that isn't a song: a pack, a session, a project. kind: 'pack', 'session', ...
  function fileError(fileName, doing, err, device = 'computer', todo = '') {
    const e = new Error(`Couldn't ${doing} "${short(baseName(fileName) || 'the file', 120)}" (a file on this ${device}): ${tidy(plain(err, device))}.${todo ? ' ' + todo : ''}`);
    e.cause = err;
    e.plain = true;
    return e;
  }

  // For anything else that reaches the log: an error already written for people passes as it is; a raw one from
  // the browser or Node is put plainly, with what the app was doing.
  function forLog(err, doing, device = 'computer') {
    if (err && err.plain) return err.message;
    const raw = String((err && err.message) || err || '');
    const isRaw = (err && (err.name && /Error$/.test(err.name) && err.name !== 'Error' || err.code)) || /could not be read, typically due to permission/i.test(raw);
    if (!isRaw) return raw || 'Something went wrong';
    return `${doing ? `Couldn't ${doing}: ` : ''}${tidy(plain(err, device))}.`;
  }

  return { songName, where, songText, clipText, plain, songLine, songError, fileError, forLog, fixFor };
});
