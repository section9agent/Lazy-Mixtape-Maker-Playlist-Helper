// YouTube videos picked as songs' visuals: the computer downloads each one (an MP4, picture only) into the mix's
// "clips" folder when it builds the mixtape folder or saves the project, and from then on it is a clip like any
// other. A video already downloaded there (its name ends in "[<video id>].mp4") is used again.
const fs = require('fs');
const path = require('path');
const Visuals = require('../shared/visuals');
const Names = require('../shared/names');

const exists = (f) => {
  try {
    return fs.statSync(f).isFile() && fs.statSync(f).size > 0;
  } catch (e) {
    return false;
  }
};

// The tracks whose YouTube clip still has to be downloaded.
function waiting(tracks) {
  return (tracks || []).filter((t) => t && t.visual === '@clip' && t.clip && Visuals.needsDownload(t.clip, exists));
}

function already(dir, id) {
  try {
    const f = fs.readdirSync(dir).find((n) => n.endsWith(`[${id}].mp4`) && exists(path.join(dir, n)));
    return f ? path.join(dir, f) : null;
  } catch (e) {
    return null;
  }
}

// Downloads the YouTube clips these tracks need into clipsDir, and points each track's clip at its file (marked as
// the helper's own, so saving the mix may move it and tidy it away later). Changes the tracks it's given.
// Returns { got, failed: [{ track, error }] }. A song whose video can't be had keeps its link; the caller decides
// what that means (the build lets Lazy Mixtape Maker choose that song's visual).
async function fetchAll(tracks, clipsDir, { ytdlp, onEvent = () => {}, signal } = {}) {
  const need = waiting(tracks);
  const failed = [];
  let got = 0;
  const byId = new Map();   // one download for a video picked for two songs
  for (const t of need) {
    const id = Visuals.clipYoutubeId(t.clip);
    let file = byId.get(id) || already(clipsDir, id);
    if (!file) {
      const label = t.clip.ytTitle || id;
      try {
        if (!ytdlp) throw new Error("yt-dlp isn't set up, so YouTube videos can't be downloaded");
        if (signal && signal.aborted) throw new Error('Stopped');
        onEvent({ type: 'stage', text: `Downloading the YouTube video "${label}" for ${Names.displayName(t)}'s visual…` });
        const stem = Names.safeName(t.clip.ytTitle || 'YouTube video', 120);
        file = await ytdlp.downloadClip(t.clip.youtube, path.join(clipsDir, `${stem} [${id}].mp4`), { signal });
        got++;
      } catch (e) {
        if (signal && signal.aborted) throw e;
        failed.push({ track: t, error: shortError(e) });
        continue;
      }
    }
    byId.set(id, file);
    t.clip = { ...t.clip, filename: path.basename(file), size: fs.statSync(file).size, path: file, fromPack: true };
  }
  if (failed.length) {
    onEvent({ type: 'stage', text: `${failed.length} YouTube video${failed.length === 1 ? '' : 's'} for songs' visuals couldn't be downloaded (${failed.map((f) => `${f.track.clip.ytTitle || f.track.clip.filename}: ${f.error}`).join('; ')}).` });
  }
  return { got, failed };
}

// yt-dlp's errors are long; keep the part a person can read.
function shortError(e) {
  let m = String((e && e.message) || e || 'unknown error');
  m = m.replace(/^[\s\S]*?ERROR:\s*/, '').replace(/\s*;?\s*please report this issue[\s\S]*$/i, '').replace(/\s*\(caused by[\s\S]*$/i, '');
  if (/proxy|Unable to connect|getaddrinfo|timed out|Network is unreachable/i.test(m)) return 'YouTube couldn\'t be reached';
  m = m.replace(/^\[youtube\]\s*[\w-]{11}:\s*/, '');
  return m.length > 160 ? m.slice(0, 157) + '…' : m;
}

module.exports = { fetchAll, waiting };
