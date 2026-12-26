// The fixed address on Vercel: the laptop says there where it is, and only then the address is handed out.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Home } from '../server/home.ts';
import { startServer } from '../server/index.ts';
import { root, until } from './players.ts';

test('the fixed address is only handed out while it leads to this laptop', async () => {
  const got: { key: string; url: string | null }[] = []; let fine = true;
  const there = createServer((q, r) => { let b = ''; q.on('data', (d) => { b += d; }).on('end', () => { if (fine) got.push(JSON.parse(b)); r.writeHead(fine ? 200 : 500).end('{}'); }); }); await new Promise<void>((ok) => there.listen(0, '127.0.0.1', ok));
  const url = `http://127.0.0.1:${(there.address() as AddressInfo).port}`, home = new Home({ url: `${url}/`, key: 'k' }), tunnel = 'https://some-words.trycloudflare.com';
  const srv = await startServer({ root, port: 0, host: '127.0.0.1', dataDir: null, home, link: { state: { step: 'on', by: 'cloudflare', url: tunnel, part: 0, why: null, until: null }, watch: () => {}, attach: () => {}, stop: () => {} } as never });
  const ask = async () => { const r = await fetch(`http://localhost:${srv.port}/api/info`); return { allow: r.headers.get('access-control-allow-origin'), ...(await r.json()) as { share: string; fixed: boolean; link: { url: string } } }; };
  let i = await ask(); assert.deepEqual([i.share, i.fixed, i.allow], [tunnel, false, url]);
  await home.tell(tunnel); assert.deepEqual(got, [{ key: 'k', url: tunnel }]); i = await ask(); assert.deepEqual([i.share, i.fixed, i.link.url], [url, true, url]);
  await home.tell(null); assert.equal(got.at(-1)!.url, null); assert.equal((await ask()).fixed, false);
  fine = false; await home.tell(tunnel); assert.equal(home.live, false); assert.equal((await ask()).share, tunnel, 'the other link still works'); await until(() => true, ''); await srv.close(); there.close();
});
