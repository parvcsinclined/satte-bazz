// Takes the portraits for the 2D table and the lobby of the 3D people: node tools/portraits.mjs [numbers...]
// Needs the developer server (npx vite; another port: PORT=1234). ROUNDS=8 is quick and rough, OUT=folder puts the pictures elsewhere.
import { chromium } from 'playwright-core'; import fs from 'node:fs'; import { fileURLToPath } from 'node:url';
const list = process.argv.slice(2).filter((v) => /^\d+$/.test(v)).map(Number), all = list.length ? list : Array.from({ length: 12 }, (_, i) => i), out = process.env.OUT ?? fileURLToPath(new URL('../client/public/faces', import.meta.url)), rounds = Number(process.env.ROUNDS ?? 64); fs.mkdirSync(out, { recursive: true });
const b = await chromium.launch({ channel: 'chrome', args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] }), p = await b.newPage({ viewport: { width: 1300, height: 700 } }); p.on('pageerror', (e) => console.error('ERROR', e.message)); p.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('404')) console.error(m.text().slice(0, 600)); });
await p.goto(`http://127.0.0.1:${process.env.PORT ?? 5199}/dev/portraits.html`); await p.waitForFunction(() => document.title === 'ready', null, { timeout: 60000 });
for (const k of all) for (const kind of ['face', 'big']) { const d = await p.evaluate(([q, w, n]) => window.portrait(q, w, n), [k, kind, rounds]); fs.writeFileSync(`${out}/${kind === 'big' ? 'big-' : ''}${k}.webp`, Buffer.from(d.split(',')[1], 'base64')); }
await b.close();
