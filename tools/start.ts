// Starts the game.
//   Satte Bazz.app   the normal way, a double-click
//   npm start        the same in a terminal window
//   npm run share    also opens the link for everywhere at once. Inside the game that is a button
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import qrcode from 'qrcode-generator';
import type { HomeAt } from '../server/home.ts';
import type { LinkBy } from '../shared/protocol.ts';

const root = path.resolve(import.meta.dirname, '..'), dataDir = process.env.DATA ?? path.join(root, 'data'), share = process.argv.includes('--share'), want = Number(process.env.PORT ?? 5252);
/** Started by Satte Bazz.app: nobody reads along, everything goes into data/log.txt. */
const app = process.env.SATTE_APP === '1', paint = (n: string) => (t: string) => (app ? t : `\x1b[${n}m${t}\x1b[0m`), bold = paint('1'), gold = paint('1;33'), dim = paint('2'), say = (t = '') => console.log(t);
const node = (...a: string[]) => spawnSync(process.execPath, a, { cwd: root, stdio: ['ignore', 'inherit', 'inherit'] }).status === 0;
/** Satte Bazz.app opens the page itself. */
const openPage = (url: string) => { if (app || process.env.NO_OPEN) return; const [c, ...a] = process.platform === 'darwin' ? ['open', url] : process.platform === 'win32' ? ['cmd', '/c', 'start', '', url] : ['xdg-open', url]; spawn(c, a, { stdio: 'ignore', detached: true }).on('error', () => {}).unref(); };
const newest = (p: string): number => { const s = statSync(p, { throwIfNoEntry: false }); return !s ? 0 : s.isDirectory() ? Math.max(0, ...readdirSync(p).filter((f) => f !== '.DS_Store').map((f) => newest(path.join(p, f)))) : s.mtimeMs; };
function qr(text: string): string { if (app) return ''; const q = qrcode(0, 'L'); q.addData(text); q.make(); const n = q.getModuleCount(), on = (x: number, y: number) => x >= 0 && y >= 0 && x < n && y < n && q.isDark(y, x), rows: string[] = []; for (let y = -2; y < n + 2; y += 2) { let r = ''; for (let x = -2; x < n + 2; x++) { const a = on(x, y), b = on(x, y + 1); r += a && b ? '█' : a ? '▀' : b ? '▄' : ' '; } rows.push(`  \x1b[30;107m${r}\x1b[0m`); } return `\n${rows.join('\n')}\n`; }

const [maj, min] = process.versions.node.split('.').map(Number);
if (maj < 22 || (maj === 22 && min < 18)) { say(`This needs Node.js 22.18 or newer, you have ${process.versions.node}. Get it from https://nodejs.org`); process.exit(1); }

// Already running? Then only open the page.
if (await fetch(`http://127.0.0.1:${want}/api/info`, { signal: AbortSignal.timeout(1500) }).then((r) => r.json() as Promise<{ run?: string }>).then((i) => !!i.run).catch(() => false)) { say('The game is already running. Opening it in your browser.'); openPage(`http://localhost:${want}`); process.exit(0); }

// A changed room needs new light, a changed program needs a new build. Both happen by themselves.
const { ROOM } = await import('../client/src/three/room.config.ts'), { lightKey } = await import('../client/src/three/lamp.ts'), lightFile = path.join(root, 'client/public/3d/light.json');
if (!existsSync(lightFile) || (JSON.parse(readFileSync(lightFile, 'utf8')) as { room?: string }).room !== lightKey(ROOM)) { say('The room has changed. Working out the light again, this takes about a minute…'); if (!node('tools/light.ts')) { say('That did not work. Is there a typing mistake in client/src/three/room.config.ts?'); process.exit(1); } }
const page = path.join(root, 'dist/index.html');
if (newest(page) < Math.max(...['client', 'shared', 'vite.config.ts', 'package.json'].map((p) => newest(path.join(root, p))))) { say('Preparing the game…'); if (!node('node_modules/vite/bin/vite.js', 'build', '--logLevel', 'warn')) { say('The game could not be built. The lines above say why.'); process.exit(1); } }

const { startServer } = await import('../server/index.ts'), { Link } = await import('../server/link.ts'), { Home } = await import('../server/home.ts'), { pack } = await import('../server/web.ts');
mkdirSync(dataDir, { recursive: true });
const wishes = path.join(dataDir, 'settings.json'), here = path.join(dataDir, 'running.json');
const wish = (): { link?: LinkBy | null; home?: HomeAt } => { try { return JSON.parse(readFileSync(wishes, 'utf8')) as { link?: LinkBy | null; home?: HomeAt }; } catch { return {}; } };
const link = new Link({
  remember: (by) => { try { writeFileSync(wishes, JSON.stringify({ ...wish(), link: by })); } catch (e) { console.error('Could not remember the link', e); } },
});
const at = wish().home, home = at?.url && at.key ? new Home(at) : undefined;
link.watch((s) => {
  if (s.step === 'on') void home?.tell(s.url); else if (s.step === 'off') void home?.tell(null);
  if (s.step === 'on') say(`\n  Link for everyone   ${bold(s.url!)}\n${qr(s.url!)}`);
  if (s.step === 'fail') say(s.until ? `\n  The link for everyone opens by itself at ${new Date(Math.ceil(s.until / 60_000) * 60_000).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}. ${s.why}.` : `\n  The link for everyone could not be opened: ${s.why}\n  Try again inside the game: + and then the button.`);
});
let server: Awaited<ReturnType<typeof startServer>> | null = null;
for (let port = want; !server; port++) { try { server = await startServer({ root, port, dataDir, link, home }); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EADDRINUSE' || port > want + 8) throw e; } }
const srv = server, port = srv.port;
// Satte Bazz.app looks here to find the game.
writeFileSync(here, JSON.stringify({ pid: process.pid, port }));

let ending = false;
const end = async (why = '') => { if (ending) return; ending = true; say(`\n${why}Closing. Seats and chips are saved.`); link.stop(); await home?.tell(null); rmSync(here, { force: true }); await srv.close(); process.exit(0); };
for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(s, () => void end());
// One mistake somewhere must not end the evening for everybody.
for (const e of ['uncaughtException', 'unhandledRejection'] as const) process.on(e, (why: unknown) => console.error('\n  Something went wrong, the game goes on:\n', why));

// The laptop does not fall asleep while people play, and half an hour longer. A forgotten game ends by itself.
const parent = process.ppid, HOUR = 3600_000;
let awake: ChildProcess | null = null, last = Date.now();
const look = () => {
  if (srv.online()) last = Date.now();
  const quiet = Date.now() - last;
  if (process.platform === 'darwin' && !awake && quiet < HOUR / 2) { const c = awake = spawn('caffeinate', ['-i', '-w', String(process.pid)], { stdio: 'ignore' }); c.on('error', () => {}); c.on('exit', () => { if (awake === c) awake = null; }); }
  if (awake && quiet >= HOUR / 2) { awake.kill(); awake = null; }
  if (quiet > 12 * HOUR) void end('Nobody has played for 12 hours. ');
  else if (app && process.ppid !== parent) void end();
};
look(); setInterval(look, 5000);

say(`\n  ${gold('Satte Bazz')} is running\n\n  On this laptop      ${bold(`http://localhost:${port}`)}\n`);
if (!app) say(dim('  Create a table, then press + to invite. Leave this window open while you play. Stop with Ctrl+C.'));
openPage(`http://localhost:${port}`);
setTimeout(() => void pack(path.join(root, 'dist')), 4000);
const by = share ? 'cloudflare' : wish().link;
if (by === 'cloudflare' || by === 'ssh') { say(dim('  Opening the link for everyone…')); link.on(by); }
