// Plain web requests from the desktop app: YouTube Music's web API (for matching Spotify songs quickly, without
// starting yt-dlp for each one) and Spotify's public player page.
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36';

async function getText(url, { timeoutMs = 20000 } = {}) {
  const r = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'en' }, signal: AbortSignal.timeout(timeoutMs) });
  if (!r.ok) throw new Error(`${new URL(url).hostname} answered ${r.status}`);
  return r.text();
}

async function postJson(url, body, { timeoutMs = 20000 } = {}) {
  const r = await fetch(url, {
    method: 'POST',
    headers: { 'User-Agent': UA, 'Content-Type': 'application/json', Origin: 'https://music.youtube.com', Referer: 'https://music.youtube.com/' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!r.ok) throw new Error(`YouTube Music answered ${r.status}`);
  return r.json();
}

module.exports = { getText, postJson, UA };
