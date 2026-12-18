// Lets the window play and look at files on this computer (song previews, video clips, pictures a visual uses)
// through its own "helpermedia:" address instead of file:. The window can then feed the sound into the visual
// preview (a browser won't let a page analyse sound from a file: address) and show a clip in it.
// Only files the main process handed out an address for can be opened, and only for as long as the app runs.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { Readable } = require('stream');

const SCHEME = 'helpermedia';
const TYPES = {
  '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.flac': 'audio/flac', '.wav': 'audio/wav',
  '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.wma': 'audio/x-ms-wma', '.aiff': 'audio/aiff', '.aif': 'audio/aiff',
  '.mp4': 'video/mp4', '.m4v': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mkv': 'video/x-matroska',
  '.avi': 'video/x-msvideo', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.bmp': 'image/bmp',
  '.gif': 'image/gif', '.webp': 'image/webp', '.tga': 'image/x-tga', '.dds': 'image/vnd-ms.dds',
};

const tokens = new Map();   // token -> full path
const byPath = new Map();   // full path -> token

// An address the window can use for this file.
function urlFor(file) {
  const full = path.resolve(file);
  let t = byPath.get(full);
  if (!t) {
    t = crypto.randomBytes(12).toString('hex');
    tokens.set(t, full);
    byPath.set(full, t);
  }
  return `${SCHEME}://f/${t}/${encodeURIComponent(path.basename(full))}`;
}

function fileFor(url) {
  const m = /^helpermedia:\/\/f\/([0-9a-f]{24})\//.exec(String(url));
  return m ? tokens.get(m[1]) || null : null;
}

const CORS = { 'Access-Control-Allow-Origin': '*', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };

// The answer to one request, with byte ranges (a <video> seeks with them).
function respond(request) {
  const file = fileFor(request.url);
  let st = null;
  try {
    st = file && fs.statSync(file);
  } catch (e) {
    st = null;
  }
  if (!st || !st.isFile()) return new Response('Not found', { status: 404, headers: CORS });
  const type = TYPES[path.extname(file).toLowerCase()] || 'application/octet-stream';
  const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') || '');
  if (range && st.size) {
    let start = range[1] === '' ? Math.max(0, st.size - Number(range[2] || 0)) : Number(range[1]);
    let end = range[1] === '' || range[2] === '' ? st.size - 1 : Math.min(Number(range[2]), st.size - 1);
    if (start > end || start >= st.size) {
      return new Response(null, { status: 416, headers: { ...CORS, 'Content-Range': `bytes */${st.size}` } });
    }
    const body = Readable.toWeb(fs.createReadStream(file, { start, end }));
    return new Response(body, {
      status: 206,
      headers: { ...CORS, 'Content-Type': type, 'Content-Length': String(end - start + 1), 'Content-Range': `bytes ${start}-${end}/${st.size}` },
    });
  }
  return new Response(Readable.toWeb(fs.createReadStream(file)), {
    status: 200,
    headers: { ...CORS, 'Content-Type': type, 'Content-Length': String(st.size) },
  });
}

// Call before the app is ready.
function registerScheme(protocol) {
  protocol.registerSchemesAsPrivileged([{
    scheme: SCHEME,
    privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true, corsEnabled: true },
  }]);
}

// Call once the app is ready.
function serve(protocol) {
  protocol.handle(SCHEME, (request) => respond(request));
}

module.exports = { SCHEME, urlFor, fileFor, respond, registerScheme, serve, TYPES };
