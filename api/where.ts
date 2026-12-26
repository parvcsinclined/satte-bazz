// Runs on Vercel. Remembers one thing: the address under which the laptop that deals the cards can be reached right now.
import { timingSafeEqual } from 'node:crypto';
import { list, put } from '@vercel/blob';

const FILE = 'where.json', LINK = /^https:\/\/[a-z0-9-]+\.(trycloudflare\.com|lhr\.life)$/;
const say = (body: object, status = 200, keep = 'no-store'): Response => Response.json(body, { status, headers: { 'Cache-Control': keep } });
let at: string | null = null;

export async function GET(): Promise<Response> {
  try {
    at ??= (await list({ prefix: FILE, limit: 1 })).blobs[0]?.url ?? null;
    const r = at ? await fetch(at, { cache: 'no-store' }) : null, { url = null } = r?.ok ? ((await r.json()) as { url?: string | null }) : {};
    return say({ url }, 200, 'public, max-age=0, s-maxage=5');
  } catch (e) { console.error(e); return say({ url: null }); }
}

export async function POST(req: Request): Promise<Response> {
  const { key, url } = (await req.json().catch(() => ({}))) as { key?: unknown; url?: unknown }, mine = Buffer.from(process.env.DEALER_KEY ?? ''), given = Buffer.from(typeof key === 'string' ? key : '');
  if (mine.length < 32 || mine.length !== given.length || !timingSafeEqual(mine, given)) return say({ ok: false }, 403);
  if (url !== null && !(typeof url === 'string' && LINK.test(url))) return say({ ok: false }, 400);
  at = (await put(FILE, JSON.stringify({ url }), { access: 'public', addRandomSuffix: false, allowOverwrite: true, contentType: 'application/json', cacheControlMaxAge: 60 })).url;
  return say({ ok: true });
}
