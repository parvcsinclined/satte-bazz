// Packs the furniture and small things from Grand Neeladri Auto into one small file.
//   node tools/models/pack-things.mjs <folder with things.bin and things.json>
import fs from 'node:fs'; import path from 'node:path'; import { fileURLToPath } from 'node:url';
const src = process.argv[2], out = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../client/public/3d');
const { meshes } = JSON.parse(fs.readFileSync(path.join(src, 'things.json'), 'utf8')), b = fs.readFileSync(path.join(src, 'things.bin'));
const WANT = ['bag', 'bat', 'bottle', 'chair', 'chairb', 'chap', 'curt', 'fan', 'fanb', 'fold', 'guitar', 'lap', 'laps', 'lever', 'matt', 'mug', 'phones', 'pil', 'pilp', 'sheet', 'sheet2', 'shoes'];
// Old material number -> what the room shader calls it (see KIND in client/src/three/room.ts)
const K = { 15: 3, 25: 7, 38: 4, 39: 5, 40: 6, 41: 14, 42: 7, 43: 13, 48: 11, 49: 10, 52: 4, 59: 7, 65: 8 };
const head = {}, parts = []; let at = 0;
for (const w of WANT) {
  const [o, nv, ni, ib] = meshes[`t_${w}`], pos = new Int16Array(nv * 3), uv = new Int16Array(nv * 2), nor = new Int8Array(nv * 4), col = new Uint8Array(nv * 4), ext = new Uint8Array(nv * 4), idx = new Uint16Array(ni);
  for (let i = 0; i < nv; i++) {
    const q = o + i * 36, m = b[q + 32];
    for (let k = 0; k < 3; k++) { pos[i * 3 + k] = Math.round(b.readFloatLE(q + k * 4) * 15000); nor[i * 4 + k] = Math.round(b.readInt16LE(q + 12 + k * 2) / 32767 * 127); }
    for (let k = 0; k < 4; k++) col[i * 4 + k] = b[q + 20 + k];
    uv[i * 2] = Math.round(b.readFloatLE(q + 24) * 5000); uv[i * 2 + 1] = Math.round(b.readFloatLE(q + 28) * 5000);
    ext[i * 4] = w === 'pilp' ? 9 : K[m] ?? 0; ext[i * 4 + 1] = b[q + 33]; ext[i * 4 + 2] = b[q + 34];
  }
  for (let i = 0; i < ni; i++) idx[i] = ib === 2 ? b.readUInt16LE(o + nv * 36 + i * 2) : b.readUInt32LE(o + nv * 36 + i * 4);
  const list = [pos, uv, nor, col, ext, idx].map((a) => Buffer.from(a.buffer)), size = list.reduce((n, a) => n + a.length, 0), pad = (4 - size % 4) % 4;
  head[w] = [at, nv, ni]; parts.push(...list, Buffer.alloc(pad)); at += size + pad;
}
fs.writeFileSync(path.join(out, 'things.bin'), Buffer.concat(parts)); fs.writeFileSync(path.join(out, 'things.json'), JSON.stringify(head));
console.log(WANT.length, 'things,', Math.round(at / 1024), 'KB');
