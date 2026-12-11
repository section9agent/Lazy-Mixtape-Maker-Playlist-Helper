// Update check: compares this version with the newest GitHub release and, if there's a newer one, the app offers
// to open its download page. Turned off in Settings. Quietly does nothing when offline (or the repo is private).
const REPO = 'section9agent/Lazy-Mixtape-Maker-Playlist-Helper';

function parse(v) {
  return String(v || '').replace(/^v/i, '').split(/[.-]/).map((x) => parseInt(x, 10) || 0);
}

function newer(a, b) {
  const x = parse(a), y = parse(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  }
  return false;
}

async function check(current, fetchImpl = fetch) {
  try {
    const res = await fetchImpl(`https://api.github.com/repos/${REPO}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'lmm-playlist-helper' },
    });
    if (!res.ok) return null;
    const r = await res.json();
    if (!r.tag_name || !/^https:\/\/github\.com\//.test(r.html_url || '')) return null;
    return { latest: r.tag_name, url: r.html_url, newer: newer(r.tag_name, current), notes: String(r.body || '').slice(0, 2000) };
  } catch (e) {
    return null;
  }
}

module.exports = { check, newer, REPO };
