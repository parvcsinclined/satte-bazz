// The server: opens the door, checks who is knocking, and hands everything else to the right table.
import { createServer, type IncomingHttpHeaders, type Server as HttpServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import path from 'node:path';
import { Server, type Socket } from 'socket.io';
import { b64, randomBytes } from '../shared/bytes.ts';
import { secureInt } from '../shared/fair.ts';
import { newKeys, openBytes, playerIdOf, proveKey, sealBytes, sharedKey } from '../shared/seal.ts';
import { VOICE_MAX } from '../shared/voice.ts';
import type { Command, Info, Reply, Settings } from '../shared/protocol.ts';
import type { Home } from './home.ts';
import type { Link } from './link.ts';
import { GameError, Room, cleanName, type Conn, type Saved } from './room.ts';
import { edition, serve } from './web.ts';

export interface Options { root: string; port: number; host?: string; dataDir?: string | null; speed?: number; /** false only in tests, which play faster than people */ limit?: boolean; link?: Link; /** the fixed address, if there is one */ home?: Home }
export interface Running { http: HttpServer; port: number; rooms: Map<string, Room>; online: () => number; close: () => Promise<void> }

// Easy to read out loud: no 0/O, 1/I/L.
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const WEEK = 7 * 24 * 3600_000;
const LOOP = /^(::1|(::ffff:)?127\..*)$/;
interface Visit { socket: { remoteAddress?: string }; headers: IncomingHttpHeaders }
/** A long address (IPv6) without its second half: that part is up to the device, which can have as many as it likes. */
const home = (ip: string): string => {
  if (!ip.includes(':') || ip.includes('.')) return ip;
  const [a, b] = ip.toLowerCase().split('::').map((x) => x.split(':').filter(Boolean));
  return [...a, ...Array<string>(b ? Math.max(0, 8 - a.length - b.length) : 0).fill('0'), ...(b ?? [])].slice(0, 4).map((x) => x.replace(/^0+(?=.)/, '')).join(':');
};
/** The address a visitor comes from. Whoever uses the link for everywhere arrives through a program on this laptop, which passes on the real one. */
export const from = (r: Visit): string => {
  const ip = r.socket.remoteAddress ?? '', far = LOOP.test(ip) ? r.headers['cf-connecting-ip'] ?? r.headers['x-forwarded-for'] : undefined;
  return far ? `far ${home(String(far).split(',')[0].trim())}` : ip;
};
/** Open connections per address. Far more than friends in one hostel need, few enough that one device cannot fill the server up. */
const tooMany = (ip: string, open: number): boolean => open >= (LOOP.test(ip) ? 200 : 60);
const PASSED_ON = ['cf-connecting-ip', 'cf-ray', 'cdn-loop', 'x-forwarded-for', 'x-forwarded-host', 'x-forwarded-proto', 'x-real-ip', 'forwarded', 'via'];
/** Is this a page on the laptop itself, opened as localhost? Only there the link can be switched. No other website can pretend to be that page. */
export function isLaptop(r: Visit): boolean {
  const { host = '', origin } = r.headers;
  if (!LOOP.test(r.socket.remoteAddress ?? '') || !/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host) || PASSED_ON.some((k) => r.headers[k] !== undefined)) return false;
  try { return !origin || new URL(origin).host === host; } catch { return false; }
}

/** This device cannot keep up at the moment. Old voices are worth nothing, so they are left out. The game itself always gets through. */
const behind = (s: Socket): boolean => { const c = s.conn as unknown as { writeBuffer: unknown[]; transport: { name: string; socket?: { bufferedAmount?: number } } }; return c.transport.name !== 'websocket' || c.writeBuffer.length > 24 || (c.transport.socket?.bufferedAmount ?? 0) > 24_000; };

export function lanUrls(port: number): string[] {
  const list = Object.entries(networkInterfaces()).flatMap(([name, a]) => (a ?? []).filter((x) => x.family === 'IPv4' && !x.internal && !x.address.startsWith('169.254.')).map((x) => ({ name, ip: x.address })));
  return list.sort((a, b) => Number(b.name.startsWith('en')) - Number(a.name.startsWith('en'))).map((x) => `http://${x.ip}:${port}`);
}

export async function startServer(o: Options): Promise<Running> {
  const dist = path.join(o.root, 'dist'), media = path.join(o.root, 'media');
  const dataDir = o.dataDir === undefined ? path.join(o.root, 'data') : o.dataDir;
  const rooms = new Map<string, Room>();
  const run = b64(randomBytes(9)), online = () => [...rooms.values()].reduce((n, r) => n + r.humansOnline, 0);

  // ---- tables survive a restart
  const dirty = new Set<string>();
  const flush = () => {
    if (!dataDir) return;
    for (const code of dirty) {
      const r = rooms.get(code);
      if (!r) continue;
      const file = path.join(dataDir, `${code}.json`);
      try { writeFileSync(`${file}.tmp`, JSON.stringify(r.save()), { mode: 0o600 }); renameSync(`${file}.tmp`, file); } catch (e) { console.error('Could not save table', code, (e as Error).message); }
    }
    dirty.clear();
  };
  const adopt = (r: Room) => { r.speed = o.speed ?? 1; r.onChange = () => dirty.add(r.code); rooms.set(r.code, r); };
  if (dataDir) {
    mkdirSync(dataDir, { recursive: true });
    for (const f of readdirSync(dataDir)) {
      if (!/^[A-Z0-9]{6}\.json$/.test(f)) continue;
      const file = path.join(dataDir, f);
      try {
        const s = JSON.parse(readFileSync(file, 'utf8')) as Saved;
        if (Date.now() - s.at > WEEK) unlinkSync(file); else adopt(Room.load(s));
      } catch { console.error('Skipped a damaged table file:', f); }
    }
  }

  let port = o.port;
  /** The address that never changes, while it leads here. */
  const fixed = (): string | null => (o.home?.live && o.link?.state.url ? o.home.url : null);
  const info = (r: Visit): Info => ({ lan: from(r).startsWith('far') ? [] : lanUrls(port), share: fixed() ?? o.link?.state.url ?? null, fixed: !!fixed(), run, page: edition(dist), ...(isLaptop(r) ? { link: o.link ? { ...o.link.state, url: fixed() ?? o.link.state.url } : null, online: online() } : { link: null, online: null }), intro: ['intro.mp4', 'intro.webm', 'intro.mov'].find((f) => existsSync(path.join(media, f))) ?? null });

  const http = createServer((req, res) => {
    if (req.url === '/api/info') { res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...(o.home ? { 'Access-Control-Allow-Origin': o.home.url } : {}) }).end(JSON.stringify(info(req))); return; }
    serve(req, res, dist, media).catch(() => { if (!res.headersSent) res.writeHead(500); res.end(); });
  });
  const open = new Map<string, number>();
  const io = new Server(http, {
    maxHttpBufferSize: 20_000, pingInterval: 10_000, pingTimeout: 12_000, serveClient: false, cors: { origin: o.home?.url ?? false },
    allowRequest: (req, answer) => { const ip = from(req); answer(null, !tooMany(ip, open.get(ip) ?? 0)); },
  });
  io.engine.on('connection', (raw: { request: Visit; once: (ev: 'close', f: () => void) => void }) => {
    const ip = from(raw.request);
    open.set(ip, (open.get(ip) ?? 0) + 1);
    raw.once('close', () => { const n = (open.get(ip) ?? 1) - 1; if (n > 0) open.set(ip, n); else open.delete(ip); });
  });

  io.on('connection', (socket: Socket) => {
    // Prove who you are without ever sending the secret.
    const keys = newKeys(), nonce = b64(randomBytes(16));
    let id = '', conn: Conn | null = null, room: Room | null = null, tokens = 40, last = Date.now();
    socket.emit('hello', { spub: keys.pub, nonce });
    const slow = () => { const now = Date.now(); tokens = Math.min(40, tokens + (now - last) / 80); last = now; return --tokens < 0; };
    const kickOut = setTimeout(() => { if (!id) socket.disconnect(true); }, 15_000);

    const on = <M>(name: string, open: boolean, f: (m: M) => object | void) => socket.on(name, (m: M, ack?: (r: Reply) => void) => {
      const reply = typeof ack === 'function' ? ack : typeof m === 'function' ? (m as unknown as (r: Reply) => void) : () => {};
      try {
        if (o.limit !== false && slow()) throw new GameError('Slow down a little');
        if (!open && !id) throw new GameError('Please reload the page');
        reply({ ok: true, ...(f((m ?? {}) as M) ?? {}) });
      } catch (e) {
        if (!(e instanceof GameError)) console.error('Problem with', name, e);
        reply({ ok: false, error: e instanceof GameError ? e.message : 'Something went wrong' });
      }
    });

    on<{ pub: string; mac: string }>('auth', true, (m) => {
      if (id) return { id };
      let key: Uint8Array;
      try { key = sharedKey(keys.secret, m.pub, nonce); if (proveKey(key) !== m.mac) throw 0; } catch { throw new GameError('This device could not be recognised'); }
      id = playerIdOf(m.pub);
      clearTimeout(kickOut);
      conn = { id: socket.id, key, send: (ev, data) => socket.emit(ev, data), commit: null, voice: (who, data) => { if (ears && !behind(socket)) socket.emit('voice', who, sealBytes(key, data)); }, laptop: isLaptop(socket.request), from: from(socket.request) };
      return { id };
    });
    on<{ name: string; look: number; table: string; settings?: Partial<Settings> }>('create', false, (m) => {
      if (rooms.size >= 200) throw new GameError('Too many tables on this server');
      const who = cleanName(m.name);
      if (!who) throw new GameError('Please enter a name');
      let code: string;
      do code = Array.from({ length: 6 }, () => LETTERS[secureInt(LETTERS.length)]).join(''); while (rooms.has(code));
      const r = new Room(code, cleanName(m.table) || `${who}'s table`.slice(0, 24));
      adopt(r);
      room?.drop(conn!, id, true);
      room = r;
      try {
        r.join(conn!, id, who, m.look);
        if (m.settings) r.command(id, { c: 'host', cmd: { do: 'settings', settings: m.settings } });
        r.command(id, { c: 'sit' });
      } catch (e) { rooms.delete(code); room = null; throw e; }
      dirty.add(code);
      return { code };
    });
    on<{ code: string }>('peek', false, (m) => {
      const r = rooms.get(String(m.code).toUpperCase());
      if (!r) throw new GameError('There is no table with this code');
      return r.peek(id, conn!);
    });
    on<{ code: string; name: string; look: number; play?: boolean; was?: string }>('join', false, (m) => {
      const r = rooms.get(String(m.code).toUpperCase());
      if (!r) throw new GameError('There is no table with this code');
      if (room && room !== r) { room.drop(conn!, id, true); room = null; }
      const outside = r.join(conn!, id, m.name, m.look, { play: m.play === true, was: typeof m.was === 'string' ? m.was : undefined });
      room = r;
      return { code: r.code, outside };
    });
    on<object>('leave', false, () => { room?.drop(conn!, id, true); room = null; });
    on<Command>('cmd', false, (m) => {
      if (!room) throw new GameError('Join a table first');
      const out = room.command(id, m);
      dirty.add(room.code);
      return (out ?? undefined) as object | undefined;
    });
    on<{ hash: string }>('commit', false, (m) => { if (conn) { if (room) room.commitSeed(conn, m.hash); else if (typeof m.hash === 'string' && m.hash.length === 43) conn.commit = m.hash; } });
    on<{ hand: string; seed: string; next: string }>('seed', false, (m) => { room?.revealSeed(conn!, m.hand, m.seed, m.next); });
    // Voices: about 25 small packets a second while somebody talks.
    let air = 80, heard = Date.now(), ears = true;
    on<{ on: boolean }>('ears', false, (m) => { ears = m.on !== false; });
    socket.on('voice', (m: unknown) => {
      const now = Date.now(); air = Math.min(80, air + (now - heard) / 30); heard = now;
      if (--air < 0 || !conn || !room || !(m instanceof Uint8Array) || m.length !== VOICE_MAX + 40) return;
      const data = openBytes(conn.key, m);
      if (data) room.voice(conn, id, data);
    });
    on<object>('info', false, () => info(socket.request));
    on<{ by: string | null }>('link', false, (m) => {
      if (!o.link || !isLaptop(socket.request)) throw new GameError('The link can only be switched on the laptop that runs the game');
      if (m.by === 'cloudflare' || m.by === 'ssh') o.link.on(m.by); else o.link.off();
      return info(socket.request);
    });
    socket.on('disconnect', () => {
      clearTimeout(kickOut);
      if (room && conn) try { room.drop(conn, id); dirty.add(room.code); } catch (e) { console.error('Problem with a lost connection', e); }
    });
  });

  // The laptop sees every step of the link, the others only that there is a new one.
  let shown: string | null = null;
  o.link?.watch((s) => { const fresh = s.url !== shown; shown = s.url; for (const k of io.sockets.sockets.values()) if (fresh || isLaptop(k.request)) k.emit('info', info(k.request)); });

  if (o.home) o.home.onChange = () => { for (const k of io.sockets.sockets.values()) k.emit('info', info(k.request)); };

  const saver = setInterval(flush, 1500);
  const ticker = setInterval(() => {
    for (const r of rooms.values()) try { r.tick(); if (!r.humansOnline && Date.now() - r.touched > WEEK) { r.close(); rooms.delete(r.code); } } catch (e) { console.error('Problem with table', r.code, e); }
  }, 5_000);

  await new Promise<void>((ok, bad) => { http.once('error', bad); http.listen(o.port, o.host ?? '0.0.0.0', () => { http.off('error', bad); ok(); }); });
  port = (http.address() as { port: number }).port;
  o.link?.attach(port, run, () => [...io.sockets.sockets.values()].some((k) => from(k.request).startsWith('far')));

  return {
    http, port, rooms, online,
    close: async () => { clearInterval(saver); clearInterval(ticker); for (const r of rooms.values()) r.close(); flush(); const closed = io.close(); http.closeAllConnections(); await closed; },
  };
}
