// The link for everyone, with pretended tunnels: nothing in here goes to the internet.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chmodSync, existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { io } from 'socket.io-client';
import { Link, known, type Way } from '../server/link.ts';
import { Later, restOf } from '../server/tunnel.ts';
import { isLaptop, startServer } from '../server/index.ts';
import { newKeys, proveKey, sharedKey } from '../shared/seal.ts';
import type { Hello, Info, LinkBy, LinkState } from '../shared/protocol.ts';
import { Player, root, sleep, until } from './players.ts';

const boot = (link: Link) => startServer({ root, port: 0, host: '127.0.0.1', dataDir: null, limit: false, link });
/** Leads to the right place, and can be cut like a real one. */
function pretend() { const t = { opened: 0, stopped: 0, cut: () => {} }; const way: Way = async (port, down) => { t.opened++; t.cut = down; return { url: `http://127.0.0.1:${port}`, by: 'Pretend', stop: () => { t.stopped++; } }; }; return { t, way }; }

test('the link is switched on in the game, remembered, and the laptop sees every step', async () => {
  const { t, way } = pretend(), wishes: (LinkBy | null)[] = [], link = new Link({ ways: { cloudflare: way }, remember: (by) => wishes.push(by) }), steps: string[] = []; link.watch((s) => steps.push(s.step));
  const srv = await boot(link), p = new Player(srv, 'A'), infos: Info[] = []; p.net.socket.on('info', (i: Info) => infos.push(i));
  let i = await p.net.info(); assert.ok(i.ok); assert.equal(i.link!.step, 'off'); assert.equal(i.share, null); assert.equal(i.online, 0);
  assert.ok((await p.net.link('cloudflare')).ok); await until(() => link.state.step === 'on', 'link'); i = await p.net.info(); assert.ok(i.ok); assert.equal(i.share, `http://127.0.0.1:${srv.port}`); assert.deepEqual(steps, ['open', 'on']); assert.deepEqual(wishes, ['cloudflare']);
  await until(() => infos.at(-1)?.share, 'the page is told without asking');
  // twice on is still one link
  assert.ok((await p.net.link('cloudflare')).ok); assert.equal(t.opened, 1);
  // cut from outside: a new one comes by itself
  t.cut(); assert.equal(link.state.url, null); await until(() => link.state.step === 'on', 'new link'); assert.equal(t.opened, 2);
  assert.ok((await p.net.link(null)).ok); assert.equal(link.state.step, 'off'); assert.equal(t.stopped, 1); assert.deepEqual(wishes, ['cloudflare', null]);
  // the end of the program closes the link, but keeps the wish
  link.on(); await until(() => link.state.step === 'on', 'on again'); link.stop(); assert.equal(link.state.step, 'off'); assert.deepEqual(wishes, ['cloudflare', null, 'cloudflare']);
  p.net.close(); await srv.close();
});

test('a link that leads somewhere else is never shown', async () => {
  const other = createServer((_, r) => { r.writeHead(200, { 'Content-Type': 'application/json' }).end('{"run":"somebody else"}'); }); await new Promise<void>((r) => other.listen(0, '127.0.0.1', r)); const port = (other.address() as { port: number }).port;
  let stopped = 0; const link = new Link({ ways: { cloudflare: async () => ({ url: `http://127.0.0.1:${port}`, by: 'Pretend', stop: () => { stopped++; } }) }, patience: 60, pause: 5 }), seen: LinkState[] = []; link.watch((s) => seen.push(s)); const srv = await boot(link);
  link.on(); await until(() => link.state.step === 'fail', 'gives up'); assert.ok(seen.every((s) => s.url === null)); assert.equal(stopped, 4); assert.match(link.state.why!, /does not lead here/);
  link.off(); await srv.close(); other.close();
});

test('a service that does not answer: the reason is shown, trying again works, switching off in between ends it', async () => {
  let n = 0; const { way } = pretend(), link = new Link({ ways: { cloudflare: async (...a) => { if (++n <= 4) throw new Error('No internet'); return way(...a); } }, pause: 5 }), srv = await boot(link);
  link.on(); await until(() => link.state.step === 'fail', 'fail'); assert.equal(link.state.why, 'No internet'); link.on(); await until(() => link.state.step === 'on', 'second try'); link.off();
  let stopped = 0; const slow = new Link({ ways: { cloudflare: async () => { await sleep(60); return { url: 'http://127.0.0.1:1', by: 'Slow', stop: () => { stopped++; } }; } } }); slow.on(); slow.off(); await sleep(120); assert.equal(slow.state.step, 'off'); assert.equal(stopped, 1, 'a link that comes too late is closed again');
  await srv.close();
});

test('when the service gives out no more links for a while, the game says so, waits, and goes on by itself', async () => {
  let n = 0; const { way } = pretend(), steps: string[] = [], link = new Link({ ways: { cloudflare: async (...a) => { a[2]({ step: 'open' }); if (++n <= 3) throw new Later('Only a few'); return way(...a); } }, pause: 2 }); link.watch((s) => { if (steps.at(-1) !== s.step) steps.push(s.step); }); const srv = await boot(link);
  link.on(); await until(() => link.state.step === 'fail', 'fail'); assert.equal(n, 1, 'no hurry'); assert.equal(link.state.why, 'Only a few'); await until(() => link.state.step === 'on', 'by itself'); assert.equal(n, 4); assert.deepEqual(steps, ['open', 'fail', 'on'], 'quietly'); assert.equal(link.state.why, null);
  // Switched off while it waits: then it stays off.
  n = 0; link.off(); link.on(); await until(() => link.state.step === 'fail', 'fail again'); link.off(); await sleep(250); assert.equal(n, 1); assert.equal(link.state.step, 'off'); await srv.close();
});

test('when the service says how long it gives out no links, the game tells the time, waits exactly that long, and then opens the link', async () => {
  let n = 0, asked = 0, end = 0; const { t, way } = pretend(), wishes: (LinkBy | null)[] = [], steps: string[] = [], link = new Link({ ways: { cloudflare: async (...a) => { asked = Date.now(); if (++n === 1) throw new Later('Only a few', end = Date.now() + 400); return way(...a); }, ssh: way }, pause: 5, remember: (by) => wishes.push(by) }); link.watch((s) => { if (steps.at(-1) !== s.step) steps.push(s.step); }); const srv = await boot(link);
  link.on(); await until(() => link.state.step === 'fail', 'fail'); assert.equal(link.state.until, end); await until(() => link.state.step === 'on', 'on time', 3000); assert.equal(n, 2, 'asked only once more'); assert.ok(asked >= end && asked < end + 250, `${asked - end} ms after the time`); assert.equal(link.state.until, null); assert.deepEqual(steps, ['open', 'fail', 'open', 'on']);
  // Whoever does not want to wait takes the other service, but only for this time.
  link.off(); n = 0; wishes.length = 0; link.on(); await until(() => link.state.until, 'waits'); link.on('ssh'); await until(() => link.state.step === 'on', 'the other way'); assert.equal(link.state.by, 'ssh'); assert.deepEqual(wishes, ['cloudflare']); const { opened } = t; await sleep(550); assert.equal(t.opened, opened, 'the old wait is over'); link.off(); await srv.close();
});

test('the waiting time is read without asking for a link', async () => {
  const seen: string[] = [], answer = { status: 429, head: { 'retry-after': '1164' } as Record<string, string> }, web = createServer((q, r) => { seen.push(q.method!); r.writeHead(answer.status, answer.head).end(); }); await new Promise<void>((ok) => web.listen(0, '127.0.0.1', ok)); const url = `http://127.0.0.1:${(web.address() as AddressInfo).port}`;
  assert.equal(await restOf(url), 1_164_000); answer.head = {}; assert.equal(await restOf(url), 0); answer.head = { 'retry-after': 'soon' }; assert.equal(await restOf(url), 0); answer.head = { 'retry-after': '99999999' }; assert.equal(await restOf(url), 86_400_000, 'never longer than a day'); answer.status = 200; assert.equal(await restOf(url), 0); assert.deepEqual([...new Set(seen)], ['HEAD']); web.closeAllConnections(); web.close(); assert.equal(await restOf(url), 0, 'no internet');
});

test('only the laptop itself can switch the link, and only it sees who is online', async () => {
  const { t, way } = pretend(), link = new Link({ ways: { cloudflare: way } }), srv = await boot(link), url = `http://127.0.0.1:${srv.port}`;
  const far = await (await fetch(`${url}/api/info`, { headers: { 'cf-connecting-ip': '203.0.113.9' } })).json() as Info; assert.deepEqual([far.lan, far.link, far.online], [[], null, null], 'somebody far away learns nothing about the Wi-Fi');
  const visits: Record<string, string>[] = [{ 'cf-connecting-ip': '203.0.113.9' }, { 'x-forwarded-for': '203.0.113.9' }, { host: `192.168.1.5:${srv.port}` }, { host: 'evil.example' }];
  for (const extraHeaders of visits) {
    const s = io(url, { extraHeaders, forceNew: true, transports: ['websocket'] }), keys = newKeys(), h = await new Promise<Hello>((r) => s.once('hello', r));
    assert.ok((await s.emitWithAck('auth', { pub: keys.pub, mac: proveKey(sharedKey(keys.secret, h.spub, h.nonce)) })).ok); const r = await s.emitWithAck('link', { by: 'cloudflare' }); assert.equal(r.ok, false, JSON.stringify(extraHeaders)); const i = await s.emitWithAck('info', {}); assert.equal(i.link, null); s.close();
  }
  assert.equal(t.opened, 0); await srv.close();
  const v = (remoteAddress: string, headers = {}) => isLaptop({ socket: { remoteAddress }, headers: { host: 'localhost:5252', ...headers } });
  assert.ok(v('127.0.0.1')); assert.ok(v('::1')); assert.ok(v('::ffff:127.0.0.1', { origin: 'http://localhost:5252' })); assert.ok(!v('127.0.0.1', { origin: 'https://evil.example' }), 'another website open in the same browser'); assert.ok(!v('192.168.1.7')); assert.ok(!v('127.0.0.1', { origin: 'null' }));
});

test('a link that dies quietly is replaced, but not while there is no internet at all', async () => {
  let dead = false, net = true, opened = 0, stopped = 0; const door = createServer((_, r) => { if (dead) r.destroy(); else void fetch(`http://127.0.0.1:${srv.port}/api/info`).then((x) => x.text()).then((t) => r.end(t)); }); await new Promise<void>((r) => door.listen(0, '127.0.0.1', r)); const url = `http://127.0.0.1:${(door.address() as { port: number }).port}`;
  const link = new Link({ beat: 60, internet: async () => net, ways: { cloudflare: async () => { opened++; if (opened > 1) dead = false; return { url, by: 'Pretend', stop: () => { stopped++; } }; } } }), srv = await boot(link);
  link.on(); await until(() => link.state.step === 'on', 'on'); await sleep(250); assert.equal(opened, 1, 'a healthy link stays');
  net = false; dead = true; await sleep(400); assert.equal(opened, 1, 'no internet: the link is kept'); dead = false; net = true; await sleep(200); assert.equal(opened, 1);
  const friend = io(`http://127.0.0.1:${srv.port}`, { transports: ['websocket'], extraHeaders: { 'cf-connecting-ip': '203.0.113.9' } }); await until(() => friend.connected, 'a friend from far away'); dead = true; await sleep(400); assert.equal(opened, 1, 'never taken away from somebody who plays through it'); friend.close();
  await until(() => opened === 2 && link.state.step === 'on', 'a new link', 5000); assert.equal(stopped, 1); link.off(); await srv.close(); door.close();
});

test('the tunnel program never outlives the game, not even when the game is killed', { skip: process.platform === 'win32' }, async () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'sb-link-')), fake = path.join(dir, 'fake'), pidFile = path.join(dir, 'pid');
  writeFileSync(fake, `#!/bin/sh\necho $$ > "${pidFile}"\necho "https://one-two-three.trycloudflare.com" >&2\necho "Registered tunnel connection" >&2\nexec sleep 60\n`); chmodSync(fake, 0o755);
  const code = `import { viaCloudflare } from ${JSON.stringify(path.join(root, 'server/tunnel.ts'))}; const t = await viaCloudflare(${JSON.stringify(fake)}, 1, () => {}); console.log(t.url); setInterval(() => {}, 1000); process.on('SIGTERM', () => { t.stop(); setTimeout(() => process.exit(0), 50); });`;
  const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  for (const signal of ['SIGTERM', 'SIGKILL'] as const) {
    const p = spawn(process.execPath, ['--input-type=module', '-e', code], { stdio: ['ignore', 'pipe', 'inherit'] }); let said = ''; p.stdout.on('data', (b) => { said += b; });
    await until(() => said.includes('one-two-three') && existsSync(pidFile), 'tunnel is open'); const pid = Number(readFileSync(pidFile, 'utf8')); assert.ok(alive(pid)); p.kill(signal); await until(() => !alive(pid), `gone after ${signal}`, 6000);
  }
});

test('a new address counts as known when two name services say so, and an old wrong answer holds nobody up', async () => {
  const asked: number[] = [];
  // The first service was asked too early and stays with its "no". The others know the name from the fifth question on.
  await known(async (n) => { asked.push(n); return n % 3 !== 0 && n >= 4; }, () => true, 1); assert.deepEqual(asked, [0, 1, 2, 3, 4, 5]);
  asked.length = 0; await known(async (n) => { asked.push(n); return null; }, () => true, 1); assert.equal(asked.length, 3, 'a network that lets nobody ask');
  let n = 0; await known(async () => { n++; return false; }, () => n < 5, 1); assert.equal(n, 5, 'switched off in between');
});
