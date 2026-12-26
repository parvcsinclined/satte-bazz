// Serves the built app from dist/ and the user's own files (intro video, pictures) from media/.
import { createHash } from 'node:crypto';
import { createReadStream, promises as fs, readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import path from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants, gzip } from 'node:zlib';

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2',
  '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.webm': 'video/webm', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.wav': 'audio/wav', '.bin': 'application/octet-stream', '.glb': 'model/gltf-binary',
};
const SQUEEZE = new Set(['.html', '.js', '.css', '.json', '.svg', '.bin', '.glb', '.webmanifest']);
const br = promisify(brotliCompress), gz = promisify(gzip);
const packed = new Map<string, { at: number; br?: Promise<Buffer>; gz?: Promise<Buffer> }>();
/** Works once per file and kind, also when ten phones ask at the same time. */
function squeeze(file: string, at: number, kind: 'br' | 'gz'): Promise<Buffer> {
  let p = packed.get(file); if (!p || p.at !== at) packed.set(file, p = { at });
  return p[kind] ??= fs.readFile(file).then((raw) => (kind === 'gz' ? gz(raw) : br(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: raw.length > 1e6 ? 6 : 9 } }))).catch((e) => { packed.delete(file); throw e; });
}
/**
 * What friends load comes out of this laptop's Wi-Fi, so every bit less helps. The smallest version takes seconds to make.
 * That happens in the background after a build and is kept next to the file.
 */
export async function pack(dist: string): Promise<void> {
  const root = await fs.realpath(dist).catch(() => dist);
  for (const name of await fs.readdir(root, { recursive: true }).catch(() => [] as string[])) {
    const file = path.join(root, name), small = `${file}.br`; if (!SQUEEZE.has(path.extname(name)) || name.endsWith('.html')) continue;
    try {
      const { mtimeMs: at } = await fs.stat(file), old = await fs.stat(small).catch(() => null); let b: Buffer;
      if (old && old.mtimeMs > at) b = await fs.readFile(small);
      else { const raw = await fs.readFile(file); b = await br(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: raw.length } }); await fs.writeFile(small, b); }
      const p = packed.get(file); packed.set(file, { ...(p?.at === at ? p : {}), at, br: Promise.resolve(b) });
    } catch { /* then the quicker version stays */ }
  }
}

export const HEADERS = {
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data: blob:; media-src 'self' blob:; style-src 'self' 'unsafe-inline'; connect-src 'self' ws: wss:; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
};

/** Changes with every build, because the page names all its files. */
const mark = (html: string): string => createHash('sha256').update(html).digest('base64url').slice(0, 12);
/** Which version of the page is handed out right now. */
export const edition = (dist: string): string => { try { return mark(readFileSync(path.join(dist, 'index.html'), 'utf8')); } catch { return ''; } };

/** Finds a file inside `root`, never outside of it. */
async function inside(root: string, url: string): Promise<string | null> {
  let rel: string;
  try { rel = decodeURIComponent(url); } catch { return null; }
  if (rel.includes('\0') || rel.split(/[\\/]/).some((part) => part.startsWith('.'))) return null;
  const file = path.join(root, rel);
  if (!file.startsWith(root + path.sep)) return null;
  try { const real = await fs.realpath(file); return real.startsWith(await fs.realpath(root) + path.sep) && (await fs.stat(real)).isFile() ? real : null; } catch { return null; }
}

export async function serve(req: IncomingMessage, res: ServerResponse, dist: string, media: string): Promise<void> {
  const url = (req.url ?? '/').split('?')[0];
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405).end(); return; }
  const isMedia = url.startsWith('/media/');
  let file = isMedia ? await inside(media, url.slice(7)) : url === '/' ? null : await inside(dist, url.slice(1));
  if (!file) {
    // Every table link (/t/ABC) opens the app itself.
    if (isMedia || path.extname(url)) { res.writeHead(404, HEADERS).end('Not found'); return; }
    file = path.join(dist, 'index.html');
  }
  const ext = path.extname(file).toLowerCase();
  let stat;
  try { stat = await fs.stat(file); } catch { res.writeHead(503, { 'Content-Type': 'text/plain' }).end('The app is not built yet. Run: npm run build'); return; }
  if (ext === '.html') {
    // A chat needs the full address of the preview picture, and the link is a new one at every start.
    const host = String(req.headers.host ?? ''), at = /^[\w.:[\]-]{1,120}$/.test(host) ? `${req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'}://${host}` : '';
    const html = await fs.readFile(file, 'utf8'), page = html.replaceAll('%ADDRESS%', at).replace('%EDITION%', mark(html));
    res.writeHead(200, { ...HEADERS, 'Content-Type': TYPES[ext], 'Cache-Control': 'no-cache', 'Content-Length': Buffer.byteLength(page) }).end(req.method === 'HEAD' ? undefined : page); return;
  }
  const head: Record<string, string | number> = {
    ...HEADERS, 'Content-Type': TYPES[ext] ?? 'application/octet-stream',
    'X-Size': stat.size, 'Cache-Control': url.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache', ETag: `"${stat.size}-${Math.round(stat.mtimeMs)}"`,
  };
  if (req.headers['if-none-match'] === head.ETag) { res.writeHead(304, head).end(); return; }
  if (SQUEEZE.has(ext)) {
    const accept = String(req.headers['accept-encoding'] ?? '');
    const kind = accept.includes('br') ? 'br' : accept.includes('gzip') ? 'gz' : null;
    if (kind) {
      const body = await squeeze(file, stat.mtimeMs, kind);
      res.writeHead(200, { ...head, Vary: 'Accept-Encoding', 'Content-Encoding': kind === 'br' ? 'br' : 'gzip', 'Content-Length': body.length });
      res.end(req.method === 'HEAD' ? undefined : body);
      return;
    }
  }
  // Safari only plays video when it can ask for parts of the file.
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
  if (range && (range[1] || range[2])) {
    const start = range[1] ? Number(range[1]) : Math.max(0, stat.size - Number(range[2]));
    const end = range[1] && range[2] ? Math.min(Number(range[2]), stat.size - 1) : stat.size - 1;
    if (start > end) { res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` }).end(); return; }
    res.writeHead(206, { ...head, 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Content-Length': end - start + 1 });
    if (req.method === 'HEAD') res.end(); else createReadStream(file, { start, end }).on('error', () => res.destroy()).pipe(res);
    return;
  }
  res.writeHead(200, { ...head, 'Accept-Ranges': 'bytes', 'Content-Length': stat.size });
  if (req.method === 'HEAD') res.end(); else createReadStream(file).on('error', () => res.destroy()).pipe(res);
}
