// Works out how light spreads in the room: from the tube, from the fairy lights, and through the window, with everything that bounces off walls and beds.
//   npm run light       writes client/public/3d/light.bin and light.json
import fs from 'node:fs'; import path from 'node:path'; import os from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads'; import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { ROOM } from '../client/src/three/room.config.ts';
import { buildRoom } from '../client/src/three/room.ts';
import { LAMP, cone, lightKey } from '../client/src/three/lamp.ts';

const TOP = 0.76, RAYS = Number(process.env.RAYS ?? 640), STEP = 0.15, B = buildRoom(ROOM, TOP), { d: D, h: H } = ROOM.size, hw = B.hw;
const N = [Math.ceil((hw * 2) / STEP) + 1, Math.ceil(H / STEP) + 1, Math.ceil(D / STEP) + 1] as const, total = N[0] * N[1] * N[2], SETS = 3;
const FN = [100, Math.round((100 * D) / (hw * 2))] as const;
type V3 = [number, number, number];
interface Lamp { p: V3; c: V3; dir: V3 | null }
const col = (h: string, k: number): V3 => { const c = new THREE.Color(h); return [c.r * k, c.g * k, c.b * k]; };
// Set 0: tube. 1: fairy lights. 2: always there (window, screens, a trace of light so that nothing is pitch black)
const LAMPS: Lamp[][] = [[], [], []];
{ const T = ROOM.tubeLight; for (let i = 0; i < 6; i++) LAMPS[0].push({ p: [-hw + 0.075, T.y + 0.018, T.z + ((i + 0.5) / 6 - 0.5) * T.length], c: col('#f6f8ff', 1 / 6), dir: [1, -0.25, 0] });
  const a = -hw + 0.05, b = B.bath - 0.05; for (let i = 0; i < 8; i++) LAMPS[1].push({ p: [a + ((i + 0.5) / 8) * (b - a), 2.43, ROOM.study.z - 0.05], c: col('#ffb765', 0.34 / 8), dir: null });
  for (let i = 0; i < 6; i++) LAMPS[2].push({ p: [ROOM.window.x + ((i % 3) - 1) * 0.35, 1.1 + (i > 2 ? 0.8 : 0), B.dz - 0.02], c: col('#6d8fd0', 0.10 / 6), dir: [0, -0.2, -1] });
  for (const t of ROOM.things) if (t.screen === 'code') { const r = (t.ry * Math.PI) / 180; LAMPS[2].push({ p: [t.x + Math.sin(r) * 0.03, t.y + 0.14, t.z + Math.cos(r) * 0.03], c: col('#9db8ff', 0.03), dir: [Math.sin(r), 0.1, Math.cos(r)] }); } }
const nb = B.blocks.length, bx = new Float64Array(nb * 6), bc = new Float64Array(nb * 3); B.blocks.forEach((b, i) => { bx.set([...b.min, ...b.max], i * 6); bc.set(b.c.map((c) => Math.min(c, 0.86)), i * 3); });

let hitI = -1, hitA = 0, hitS = 0;
function trace(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, far: number): number {
  let best = far; hitI = -1; const ix = 1 / dx, iy = 1 / dy, iz = 1 / dz;
  for (let i = 0; i < nb; i++) { const k = i * 6; let a = (bx[k] - ox) * ix, b = (bx[k + 3] - ox) * ix, ax = 0; if (a > b) { const t = a; a = b; b = t; } let c = (bx[k + 1] - oy) * iy, d = (bx[k + 4] - oy) * iy; if (c > d) { const t = c; c = d; d = t; } if (c > a) { a = c; ax = 1; } if (d < b) b = d; c = (bx[k + 2] - oz) * iz; d = (bx[k + 5] - oz) * iz; if (c > d) { const t = c; c = d; d = t; } if (c > a) { a = c; ax = 2; } if (d < b) b = d; if (a < b && a > 1e-4 && a < best) { best = a; hitI = i; hitA = ax; } }
  if (hitI >= 0) hitS = [dx, dy, dz][hitA] > 0 ? -1 : 1; return best;
}
const inside = (x: number, y: number, z: number, e = 0.004): boolean => { for (let i = 0; i < nb; i++) { const k = i * 6; if (x > bx[k] - e && x < bx[k + 3] + e && y > bx[k + 1] - e && y < bx[k + 4] + e && z > bx[k + 2] - e && z < bx[k + 5] + e) return true; } return false; };
/** Light arriving straight from the lamps of all sets. `without`: leave out what the shadow lamp in the browser gives. */
function direct(x: number, y: number, z: number, n: V3, out: Float64Array, without = false): void {
  for (let s = 0; s < SETS; s++) for (const l of LAMPS[s]) { let dx = l.p[0] - x, dy = l.p[1] - y, dz = l.p[2] - z; const d2 = dx * dx + dy * dy + dz * dz, d = Math.sqrt(d2); dx /= d; dy /= d; dz /= d; const c = dx * n[0] + dy * n[1] + dz * n[2]; if (c <= 0) continue; let e = 1; const share = without && s === 0 ? 1 - LAMP.share * cone(-dx, -dy, -dz, ROOM, hw) : 1; if (l.dir) { e = -(dx * l.dir[0] + dy * l.dir[1] + dz * l.dir[2]); if (e <= 0) continue; } if (trace(x, y, z, dx, dy, dz, d - 0.01) < d - 0.011) continue; const k = (share * e * c) / Math.max(d2, 0.06); out[s * 3] += l.c[0] * k; out[s * 3 + 1] += l.c[1] * k; out[s * 3 + 2] += l.c[2] * k; }
}
const tmp = new Float64Array(9);
/** Light coming along a ray after bouncing around. Adds radiance per set. */
function path3(x: number, y: number, z: number, dx: number, dy: number, dz: number, out: Float64Array, rnd: () => number): void {
  let tr = 1, tg = 1, tb = 1;
  for (let b = 0; b < 5; b++) {
    const t = trace(x, y, z, dx, dy, dz, 30); if (hitI < 0) return; const i = hitI, a = hitA, s = hitS; x += dx * t; y += dy * t; z += dz * t; const n: V3 = [0, 0, 0]; n[a] = s; x += n[0] * 0.002; y += n[1] * 0.002; z += n[2] * 0.002;
    tr *= bc[i * 3]; tg *= bc[i * 3 + 1]; tb *= bc[i * 3 + 2]; tmp.fill(0); direct(x, y, z, n, tmp); for (let q = 0; q < SETS; q++) { out[q * 3] += (tmp[q * 3] * tr) / Math.PI; out[q * 3 + 1] += (tmp[q * 3 + 1] * tg) / Math.PI; out[q * 3 + 2] += (tmp[q * 3 + 2] * tb) / Math.PI; }
    const u = rnd() * Math.PI * 2, r2 = rnd(), r = Math.sqrt(r2), c = Math.sqrt(1 - r2), p = r * Math.cos(u), q = r * Math.sin(u); if (a === 0) { dx = c * s; dy = p; dz = q; } else if (a === 1) { dx = p; dy = c * s; dz = q; } else { dx = p; dy = q; dz = c * s; }
  }
}
const prng = (a: number) => () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
function probe(x: number, y: number, z: number, rnd: () => number, o: Float32Array, at: number): boolean {
  if (inside(x, y, z)) return false; const L = new Float64Array(9), A = new Float64Array(SETS * 12), S = new Float64Array(SETS * 12), G = Math.PI * (3 - Math.sqrt(5)), spin = rnd() * 6.28;
  for (let i = 0; i < RAYS; i++) { const dy = 1 - (2 * (i + rnd())) / RAYS, r = Math.sqrt(Math.max(0, 1 - dy * dy)), dx = Math.cos(G * i + spin) * r, dz = Math.sin(G * i + spin) * r; L.fill(0); path3(x, y, z, dx, dy, dz, L, rnd); for (let s = 0; s < SETS; s++) for (let c = 0; c < 3; c++) { const v = L[s * 3 + c] / RAYS, k = s * 12 + c * 4; A[k] += v * Math.PI; A[k + 1] += v * 2 * Math.PI * dx; A[k + 2] += v * 2 * Math.PI * dy; A[k + 3] += v * 2 * Math.PI * dz; } }
  // straight from the lamps
  for (let s = 0; s < SETS; s++) for (const l of LAMPS[s]) { let dx = l.p[0] - x, dy = l.p[1] - y, dz = l.p[2] - z; const d2 = dx * dx + dy * dy + dz * dz, d = Math.sqrt(d2); dx /= d; dy /= d; dz /= d; let e = s === 0 ? 1 - LAMP.share * cone(-dx, -dy, -dz, ROOM, hw) : 1; if (l.dir) { const q = -(dx * l.dir[0] + dy * l.dir[1] + dz * l.dir[2]); if (q <= 0) continue; e *= q; } if (trace(x, y, z, dx, dy, dz, d - 0.01) < d - 0.011) continue; const k = e / Math.max(d2, 0.03); for (let c = 0; c < 3; c++) { const v = l.c[c] * k, j = s * 12 + c * 4; S[j] += v / 4; S[j + 1] += (v * dx) / 2; S[j + 2] += (v * dy) / 2; S[j + 3] += (v * dz) / 2; } }
  o.set(A, at); o.set(S, at + SETS * 12); return true;
}
/** Exact light on the floor, much finer than the grid: this is what puts everything firmly on the ground. */
function floorAt(x: number, z: number, rnd: () => number, o: Float32Array, at: number): boolean {
  if (inside(x, 0.004, z, 0)) return false; const L = new Float64Array(9), n = Math.round(RAYS * 0.6); for (let i = 0; i < n; i++) { const u = rnd() * Math.PI * 2, r2 = (i + rnd()) / n, r = Math.sqrt(r2); path3(x, 0.004, z, r * Math.cos(u), Math.sqrt(1 - r2), r * Math.sin(u), L, rnd); } for (let k = 0; k < 9; k++) L[k] *= Math.PI / n;
  tmp.fill(0); direct(x, 0.004, z, [0, 1, 0], tmp, true); for (let k = 0; k < 9; k++) { o[at + k] = L[k]; o[at + 9 + k] = tmp[k]; } return true;
}

if (!isMainThread) { const { a, b, floor } = workerData as { a: number; b: number; floor: boolean }, w = floor ? 18 : SETS * 24, out = new Float32Array((b - a) * w), ok = new Uint8Array(b - a), rnd = prng(a * 7 + 1);
  for (let i = a; i < b; i++) ok[i - a] = floor ? +floorAt(-hw + ((i % FN[0]) + 0.5) * ((hw * 2) / FN[0]), ((Math.floor(i / FN[0]) + 0.5) * D) / FN[1], rnd, out, (i - a) * w) : +probe(-hw + ((i % N[0]) / (N[0] - 1)) * hw * 2 * 0.996 + hw * 0.004, 0.006 + ((Math.floor(i / N[0]) % N[1]) / (N[1] - 1)) * (H - 0.012), 0.03 + (Math.floor(i / N[0] / N[1]) / (N[2] - 1)) * (D - 0.06), rnd, out, (i - a) * w);
  parentPort!.postMessage({ a, out, ok }, [out.buffer, ok.buffer]); }
else {
  const t0 = Date.now(), run = async (count: number, w: number, floor: boolean) => { const all = new Float32Array(count * w), ok = new Uint8Array(count), size = Math.ceil(count / 64), jobs: number[] = []; for (let a = 0; a < count; a += size) jobs.push(a);
    await Promise.all(Array.from({ length: Math.max(2, os.availableParallelism() - 2) }, async () => { for (let a = jobs.shift(); a !== undefined; a = jobs.shift()) { const from = a; await new Promise<void>((done, bad) => new Worker(fileURLToPath(import.meta.url), { workerData: { a: from, b: Math.min(count, from + size), floor } }).on('message', (m: { out: Float32Array; ok: Uint8Array }) => { all.set(m.out, from * w); ok.set(m.ok, from); done(); }).on('error', bad)); } })); return { all, ok }; };
  const grid0 = await run(total, SETS * 24, false), floor0 = await run(FN[0] * FN[1], 18, true);
  // Bounced light changes slowly from point to point: averaging with the neighbours takes the grain out. Straight light stays sharp.
  const smooth = (d: Float32Array, ok: Uint8Array, w: number, dims: readonly number[], rounds: number): Float32Array => { const h = w / 2; let a = new Float32Array(ok.length * h); for (let i = 0; i < ok.length; i++) a.set(d.subarray(i * w, i * w + h), i * h);
    for (let r = 0; r < rounds; r++) { let step = 1; for (const n of dims) { const b = new Float32Array(a.length); for (let i = 0; i < ok.length; i++) { if (!ok[i]) continue; const x = Math.floor(i / step) % n, l = x > 0 && ok[i - step] ? 1 : 0, q = x < n - 1 && ok[i + step] ? 1 : 0, t = 2 + l + q; for (let k = 0; k < h; k++) b[i * h + k] = (2 * a[i * h + k] + (l ? a[(i - step) * h + k] : 0) + (q ? a[(i + step) * h + k] : 0)) / t; } a = b; step *= n; } }
    for (let i = 0; i < ok.length; i++) for (let k = 0; k < h; k++) a[i * h + k] += d[i * w + h + k]; return a; };
  const grid = { all: smooth(grid0.all, grid0.ok, SETS * 24, N, 2), ok: grid0.ok }, floor = { all: smooth(floor0.all, floor0.ok, 18, FN, 4), ok: floor0.ok };
  // Points inside furniture take over the light of their neighbours, otherwise edges would get dark seams.
  const fill = (d: Float32Array, ok: Uint8Array, w: number, near: (i: number) => number[]) => { for (let r = 0; r < 14; r++) { const add: [number, Float32Array][] = []; for (let i = 0; i < ok.length; i++) { if (ok[i]) continue; const q = near(i).filter((j) => ok[j]); if (!q.length) continue; const v = new Float32Array(w); for (const j of q) for (let k = 0; k < w; k++) v[k] += d[j * w + k] / q.length; add.push([i, v]); } for (const [i, v] of add) { d.set(v, i * w); ok[i] = 1; } } };
  fill(grid.all, grid.ok, SETS * 12, (i) => { const x = i % N[0], y = Math.floor(i / N[0]) % N[1], z = Math.floor(i / N[0] / N[1]), q: number[] = []; if (x) q.push(i - 1); if (x < N[0] - 1) q.push(i + 1); if (y) q.push(i - N[0]); if (y < N[1] - 1) q.push(i + N[0]); if (z) q.push(i - N[0] * N[1]); if (z < N[2] - 1) q.push(i + N[0] * N[1]); return q; });
  fill(floor.all, floor.ok, 9, (i) => { const x = i % FN[0], z = Math.floor(i / FN[0]), q: number[] = []; if (x) q.push(i - 1); if (x < FN[0] - 1) q.push(i + 1); if (z) q.push(i - FN[0]); if (z < FN[1] - 1) q.push(i + FN[0]); return q; });
  const half = (a: Float32Array) => Uint16Array.from(a, (v) => THREE.DataUtils.toHalfFloat(v)), dir = path.join(path.dirname(fileURLToPath(import.meta.url)), '../client/public/3d'), g = half(grid.all), f = half(floor.all);
  fs.writeFileSync(path.join(dir, 'light.bin'), Buffer.concat([Buffer.from(g.buffer), Buffer.from(f.buffer)]));
  fs.writeFileSync(path.join(dir, 'light.json'), JSON.stringify({ n: N, floor: FN, sets: SETS, hw, d: D, h: H, room: lightKey(ROOM) }));
  const mean = [0, 1, 2].map((s) => { let v = 0; for (let i = 0; i < total; i++) v += grid.all[i * 36 + s * 12]; return (v / total).toFixed(4); });
  console.log(`Light done in ${Math.round((Date.now() - t0) / 1000)} s: ${N.join('×')} points, ${nb} blocks, ${Math.round((g.byteLength + f.byteLength) / 1024)} KB, average ${mean.join(' / ')}`);
}
