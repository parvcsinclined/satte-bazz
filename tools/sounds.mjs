// Packs the recordings of cards and chips into one small file:  node tools/sounds.mjs <folder with the .ogg files>
// Recordings: "Casino Audio" by Kenney (www.kenney.nl), Creative Commons Zero. Chrome is only used to read the files.
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
const from = process.argv[2], out = path.resolve(import.meta.dirname, '../client/public/sound'), n = (k, c) => Array.from({ length: c }, (_, i) => `${k}-${i + 1}`);
const KINDS = { shuffle: ['card-shuffle'], slide: n('card-slide', 8), place: n('card-place', 4), shove: n('card-shove', 4), lay: n('chip-lay', 3), stack: n('chips-stack', 6), hit: n('chips-collide', 4), handle: n('chips-handle', 6) };
const RATE = 32000, b = await chromium.launch({ channel: 'chrome' }), p = await b.newPage(), index = {}, parts = []; let at = 0;
for (const [kind, files] of Object.entries(KINDS)) { index[kind] = []; for (const f of files) {
  const pcm = await p.evaluate(async ([s, rate]) => { const raw = Uint8Array.from(atob(s), (c) => c.charCodeAt(0)), a = await new OfflineAudioContext(1, rate, rate).decodeAudioData(raw.buffer), o = new OfflineAudioContext(1, a.length, rate), q = o.createBufferSource(); q.buffer = a; q.connect(o.destination); q.start(); return [...(await o.startRendering()).getChannelData(0)]; }, [readFileSync(path.join(from, `${f}.ogg`)).toString('base64'), RATE]);
  const top = pcm.reduce((m, v) => Math.max(m, Math.abs(v)), 0), quiet = top * 0.012; let i = pcm.findIndex((v) => Math.abs(v) > top * 0.03), j = pcm.length - 1; while (Math.abs(pcm[j]) < quiet) j--; i = Math.max(0, i - 48);
  const cut = pcm.slice(i, j + 1), fade = Math.min(480, cut.length >> 2), u8 = new Uint8Array(cut.length);
  cut.forEach((v, k) => { const x = (v / top) * 0.97 * Math.min(1, k / 32, (cut.length - 1 - k) / fade); u8[k] = Math.round((Math.sign(x) * Math.log1p(255 * Math.abs(x)) / Math.log(256)) * 127) + 128; });
  index[kind].push([at, u8.length]); at += u8.length; parts.push(u8); console.log(f, `${(u8.length / RATE * 1000).toFixed(0)} ms`, `peak was ${top.toFixed(2)}`);
} }
await b.close(); writeFileSync(path.join(out, 'table.bin'), Buffer.concat(parts)); writeFileSync(path.join(out, 'table.json'), JSON.stringify({ rate: RATE, ...index })); console.log('bytes', at);
