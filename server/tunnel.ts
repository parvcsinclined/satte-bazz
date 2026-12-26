// The programs that carry the link for everywhere to this laptop.
//   1. cloudflared (Cloudflare). Best quality. Used if it is installed, or fetched into tools/bin when the link is switched on.
//   2. ssh to localhost.run. Nothing to fetch, every Mac has ssh. Used if the first one does not work.
// Cards travel sealed for one player's device, so neither of them can read anybody's hand.
// Nothing in here may hold up the game, so every program runs beside it.
import { spawn, type ChildProcess } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

export interface Tunnel { url: string; by: string; stop: () => void }
const BIN = path.join(import.meta.dirname, '..', 'tools', 'bin'), OWN = path.join(BIN, 'cloudflared');
/** Runs a small program to its end and says whether it was happy. */
const fine = (cmd: string, args: string[], ms = 20_000): Promise<boolean> => new Promise((ok) => {
  const p = spawn(cmd, args, { stdio: 'ignore', timeout: ms }); p.on('error', () => ok(false)); p.on('exit', (code) => ok(code === 0));
});
export const findCloudflared = async (): Promise<string | null> => (existsSync(OWN) && (await fine(OWN, ['--version'])) ? OWN : (await fine('cloudflared', ['--version'])) ? 'cloudflared' : null);

/** Fetches the official program from Cloudflare's GitHub page and checks on a Mac that Cloudflare really signed it. */
export async function fetchCloudflared(part: (done: number) => void = () => {}, into = BIN): Promise<string> {
  const cpu = process.arch === 'arm64' ? 'arm64' : 'amd64', file = process.platform === 'darwin' ? `cloudflared-darwin-${cpu}.tgz` : process.platform === 'linux' ? `cloudflared-linux-${cpu}` : null;
  if (!file) throw new Error('On Windows please install it once with:  winget install Cloudflare.cloudflared');
  const r = await fetch(`https://github.com/cloudflare/cloudflared/releases/latest/download/${file}`, { signal: AbortSignal.timeout(300_000) });
  if (!r.ok || !r.body) throw new Error(`The download did not work (${r.status})`);
  const all = Number(r.headers.get('content-length')) || 0, pieces: Uint8Array[] = [];
  let have = 0;
  for await (const c of r.body as unknown as AsyncIterable<Uint8Array>) { pieces.push(c); have += c.length; if (all) part(Math.min(1, have / all)); }
  mkdirSync(into, { recursive: true });
  const tmp = mkdtempSync(path.join(into, 'new-')), got = path.join(tmp, file), bin = path.join(tmp, 'cloudflared');
  try {
    writeFileSync(got, Buffer.concat(pieces));
    if (file.endsWith('.tgz')) { if (!(await fine('/usr/bin/tar', ['-xzf', got, '-C', tmp, 'cloudflared']))) throw new Error('The download is damaged'); } else renameSync(got, bin);
    if (process.platform === 'darwin' && !(await fine('/usr/bin/codesign', ['--verify', '--strict', '-R=anchor apple generic and certificate leaf[subject.O] = "Cloudflare Inc."', bin]))) throw new Error('The downloaded program is not signed by Cloudflare, so it was thrown away');
    chmodSync(bin, 0o755); const to = path.join(into, 'cloudflared'); renameSync(bin, to); return to;
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

/** If the game is ever killed without a chance to tidy up, its door to the internet closes a moment later as well. */
const GUARD = '"$@" & c=$!; (while kill -0 "$0" 2>/dev/null; do sleep 2; done; kill $c 2>/dev/null) & w=$!; trap "kill $c $w 2>/dev/null" TERM INT HUP; wait $c; kill $w 2>/dev/null';
function run(cmd: string, args: string[], find: RegExp, ready: RegExp | null, by: string, wait: number, down: () => void): Promise<Tunnel> {
  return new Promise((ok, bad) => {
    const io = { stdio: ['ignore', 'pipe', 'pipe'] as ['ignore', 'pipe', 'pipe'] };
    const p: ChildProcess = process.platform === 'win32' ? spawn(cmd, args, io) : spawn('/bin/sh', ['-c', GUARD, String(process.pid), cmd, ...args], io);
    let url = '', open = false, said = '', stopped = false;
    const stop = () => { stopped = true; p.kill(); }, late = setTimeout(() => { stop(); bad(new Error(`${by} did not answer`)); }, wait);
    const read = (b: Buffer) => { if (open) return; said = (said + b.toString()).slice(-20_000); url ||= said.match(find)?.[0] ?? ''; if (url && (!ready || ready.test(said))) { open = true; clearTimeout(late); ok({ url, by, stop }); } };
    p.stdout!.on('data', read); p.stderr!.on('data', read);
    p.on('error', (e) => { clearTimeout(late); if (!open) bad(e); });
    p.on('exit', () => { clearTimeout(late); if (!open) bad(new Error(`${by} stopped. ${said.trim().split('\n').at(-1) ?? ''}`)); else if (!stopped) down(); });
  });
}
/** Trying again at once would be useless. `until`: from then on it works again, if the service says so. */
export class Later extends Error { readonly until: number; constructor(why: string, until = 0) { super(why); this.until = until; } }
/** Cloudflare says how long it gives out no new links. To ask that way makes no link. */
export const restOf = (url = 'https://api.trycloudflare.com/tunnel'): Promise<number> => fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(6000) }).then((r) => (r.status === 429 ? Math.min(86_400, Math.max(0, Number(r.headers.get('retry-after')) || 0)) * 1000 : 0)).catch(() => 0);
// Without anybody's own Cloudflare settings: with them this kind of link does not work.
export const viaCloudflare = (bin: string, port: number, down: () => void): Promise<Tunnel> => run(bin, ['tunnel', '--config', '/dev/null', '--no-autoupdate', '--url', `http://127.0.0.1:${port}`], /https:\/\/(?!api\.)[a-z0-9-]+\.trycloudflare\.com/, /Registered tunnel connection/i, 'Cloudflare', 45_000, down).catch(async (e: Error) => {
  if (/\b429\b/.test(e.message)) { const rest = await restOf(); throw new Later('Cloudflare gives out only a few new links in an hour', rest && Date.now() + rest); }
  throw /no such host|unreachable|dial |timeout|connection refused/i.test(e.message) ? new Error('The laptop has no internet, or this network blocks Cloudflare') : e;
});
// Without your ssh settings and without offering your ssh keys: the other side does not need to know who you are.
export const viaSsh = (port: number, down: () => void): Promise<Tunnel> => { mkdirSync(BIN, { recursive: true }); return run('ssh', ['-F', '/dev/null', '-T', '-o', 'StrictHostKeyChecking=accept-new', '-o', `UserKnownHostsFile=${path.join(BIN, 'known_hosts')}`, '-o', 'IdentityAgent=none', '-o', 'IdentityFile=/dev/null', '-o', 'PubkeyAuthentication=no', '-o', 'ServerAliveInterval=25', '-o', 'ExitOnForwardFailure=yes', '-R', `80:127.0.0.1:${port}`, 'nokey@localhost.run'], /https:\/\/[a-z0-9-]+\.lhr\.[a-z]+/, null, 'localhost.run', 30_000, down); };
