// Plain web requests from the desktop app: YouTube Music's web API (for matching Spotify songs quickly, without
// starting yt-dlp for each one) and Spotify's public player page.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

async function getText(url, { timeoutMs = 20000 } = {}) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'en' }, signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok) throw new Error(`${new URL(url).hostname} answered ${r.status}`);
  return r.text();
}

async function postJson(url, body, { timeoutMs = 20000 } = {}) {
  const site = new URL(url).origin;   // music.youtube.com, or www.youtube.com for the music video search
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'User-Agent': UA, 'Content-Type': 'application/json', Origin: site, Referer: `${site}/` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!r.ok) throw new Error(`${/music\./.test(site) ? 'YouTube Music' : 'YouTube'} answered ${r.status}`);
  return r.json();
}

async function getJson(url, opts) {
  return JSON.parse(await getText(url, opts));
}

// A cover picture from one of the music catalogues' picture servers (only those; see shared/songinfo.js),
// as base64. The window turns it into the small JPEG the song info keeps.
async function getImage(url, { allowed, timeoutMs = 20000, maxBytes = 8 * 1024 * 1024 } = {}) {
  if (!allowed || !allowed(url)) throw new Error('The helper only downloads cover pictures from the music catalogues it searches');
  const r = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(timeoutMs), redirect: 'follow' });
  if (!r.ok) throw new Error(`${new URL(url).hostname} answered ${r.status}`);
  if (r.url && !allowed(r.url)) throw new Error('The cover picture moved somewhere the helper doesn\'t download from');
  const type = String(r.headers.get('content-type') || '');
  if (!/^image\//i.test(type)) throw new Error('That wasn\'t a picture');
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length > maxBytes) throw new Error('That picture is too big');
  return { b64: buf.toString('base64'), type: type.split(';')[0] };
}

module.exports = { getText, getJson, getImage, postJson, UA };
