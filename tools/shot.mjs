// Takes pictures of pages with the installed Chrome.   node tools/shot.mjs out.png url [width height scale]
import { chromium } from 'playwright-core';
const [out, url, w = 1400, h = 800, s = 1] = process.argv.slice(2);
const b = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: +w, height: +h }, deviceScaleFactor: +s });
p.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log(m.type(), m.text().slice(0, 900)); }); p.on('pageerror', (e) => console.log('ERROR', e.message));
await p.goto(url); await p.waitForFunction(() => document.title === 'ready', null, { timeout: 25000 }).catch(() => console.log('not ready')); await p.screenshot({ path: out, omitBackground: true }); await b.close();
