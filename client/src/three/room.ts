// Builds the room out of room.config.ts. Runs in the browser and, for the light, in Node.
import * as THREE from 'three';
import type { RoomConfig } from './room.config.ts';

/** What a surface is made of. The room shader paints the detail. */
export const KIND = { plain: 0, tile: 1, laminate: 2, wood: 3, paint: 4, steel: 5, plastic: 6, cloth: 7, patch: 8, pink: 9, curtain: 10, quilt: 11, felt: 12, strings: 13, rubber: 14, leather: 15 } as const;
type Kind = (typeof KIND)[keyof typeof KIND];
export interface Block { min: [number, number, number]; max: [number, number, number]; c: [number, number, number] }
export interface Hot { id: string; box: THREE.Box3; label: string }

const lin = (c: string | number): THREE.Color => new THREE.Color(c);

/** Collects many shapes into one mesh. */
export class Mesher {
  p: number[] = []; n: number[] = []; c: number[] = []; u: number[] = []; k: number[] = []; i: number[] = [];
  vert(x: number, y: number, z: number, nx: number, ny: number, nz: number, col: THREE.Color, u: number, v: number, kind: number, rough: number): number {
    this.p.push(x, y, z); this.n.push(nx, ny, nz); this.c.push(col.r, col.g, col.b); this.u.push(u, v); this.k.push(kind, rough); return this.p.length / 3 - 1;
  }
  /** Box with softly rounded edges. g turns the grain by 90 degrees, d shifts the pattern. */
  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, colour: string | THREE.Color, kind: Kind = 0, o: { r?: number; rough?: number; g?: boolean; d?: number } = {}): void {
    const col = colour instanceof THREE.Color ? colour : lin(colour), r = Math.min(o.r ?? 0.004, (x1 - x0) / 2.1, (y1 - y0) / 2.1, (z1 - z0) / 2.1), rough = o.rough ?? 0.6, lo = [x0, y0, z0], hi = [x1, y1, z1], id: number[] = [];
    for (let c = 0; c < 8; c++) for (let a = 0; a < 3; a++) {
      const q = [0, 1, 2].map((j) => { const up = (c >> j) & 1; return j === a ? (up ? hi[j] : lo[j]) : up ? hi[j] - r : lo[j] + r; }), nn = [0, 0, 0]; nn[a] = (c >> a) & 1 ? 1 : -1;
      let u = a === 0 ? q[2] : q[0], v = a === 1 ? q[2] : q[1]; if (o.g) [u, v] = [v, u];
      id.push(this.vert(q[0], q[1], q[2], nn[0], nn[1], nn[2], col, u + (o.d ?? 0) + (a === 1 ? 0.37 : 0), v, kind, rough));
    }
    const at = (c: number, a: number) => id[c * 3 + a], quad = (a: number, b: number, c: number, d: number, nx: number, ny: number, nz: number) => {
      const P = (i: number) => new THREE.Vector3(this.p[i * 3], this.p[i * 3 + 1], this.p[i * 3 + 2]), A = P(a), flip = P(b).sub(A).cross(P(c).sub(A)).dot(new THREE.Vector3(nx, ny, nz)) < 0;
      if (flip) this.i.push(a, c, b, a, d, c); else this.i.push(a, b, c, a, c, d);
    };
    for (let a = 0; a < 3; a++) { const b = (a + 1) % 3, d = (a + 2) % 3; for (const s of [0, 1]) { const c = s << a, n = [0, 0, 0]; n[a] = s * 2 - 1; quad(at(c, a), at(c | (1 << b), a), at(c | (1 << b) | (1 << d), a), at(c | (1 << d), a), n[0], n[1], n[2]); } }
    for (let a = 0; a < 3; a++) { const b = (a + 1) % 3, d = (a + 2) % 3; for (const s of [0, 1]) for (const t of [0, 1]) { const c = (s << b) | (t << d), n = [0, 0, 0]; n[b] = s * 2 - 1; n[d] = t * 2 - 1; quad(at(c, b), at(c | (1 << a), b), at(c | (1 << a), d), at(c, d), n[0], n[1], n[2]); } }
    for (let c = 0; c < 8; c++) { const n = [0, 1, 2].map((a) => ((c >> a) & 1) * 2 - 1), [a, b, d] = [at(c, 0), at(c, 1), at(c, 2)]; if (n[0] * n[1] * n[2] > 0) this.i.push(a, b, d); else this.i.push(a, d, b); }
  }
  /** Flat rectangle: corner, two edges. It faces a × b. */
  quad(o: number[], a: number[], b: number[], colour: string, kind: Kind = 0, rough = 0.7): void {
    const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), n = A.clone().cross(B).normalize(), col = lin(colour), s = this.p.length / 3, la = A.length(), lb = B.length(), axis = Math.abs(n.y) > 0.5;
    for (const [i, j] of [[0, 0], [1, 0], [1, 1], [0, 1]]) { const x = o[0] + a[0] * i + b[0] * j, y = o[1] + a[1] * i + b[1] * j, z = o[2] + a[2] * i + b[2] * j; this.vert(x, y, z, n.x, n.y, n.z, col, axis ? x : la * i, axis ? z : lb * j, kind, rough); }
    this.i.push(s, s + 1, s + 2, s, s + 2, s + 3);
  }
  /** Any ready-made geometry. */
  add(g: THREE.BufferGeometry, m: THREE.Matrix4, colour: string, kind: Kind, rough: number): void {
    const q = g.index ? g : g.clone(), P = q.getAttribute('position'), N = q.getAttribute('normal'), U = q.getAttribute('uv'), s = this.p.length / 3, nm = new THREE.Matrix3().getNormalMatrix(m), v = new THREE.Vector3(), w = new THREE.Vector3(), col = lin(colour);
    for (let i = 0; i < P.count; i++) { v.fromBufferAttribute(P as THREE.BufferAttribute, i).applyMatrix4(m); w.fromBufferAttribute(N as THREE.BufferAttribute, i).applyMatrix3(nm).normalize(); this.vert(v.x, v.y, v.z, w.x, w.y, w.z, col, U ? U.getX(i) : v.x, U ? U.getY(i) : v.z, kind, rough); }
    if (q.index) for (let i = 0; i < q.index.count; i++) this.i.push(s + q.index.getX(i)); else for (let i = 0; i < P.count; i++) this.i.push(s + i);
  }
  cyl(x: number, y: number, z: number, r: number, len: number, axis: 'x' | 'y' | 'z', colour: string, kind: Kind, rough: number, seg = 10): void {
    const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(axis === 'z' ? Math.PI / 2 : 0, 0, axis === 'x' ? Math.PI / 2 : 0)).setPosition(x, y, z); this.add(new THREE.CylinderGeometry(r, r, len, seg), m, colour, kind, rough);
  }
  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry(), f = (a: number[], s: number) => new THREE.Float32BufferAttribute(a, s);
    g.setAttribute('position', f(this.p, 3)); g.setAttribute('normal', f(this.n, 3)); g.setAttribute('aCol', f(this.c, 3)); g.setAttribute('aUv', f(this.u, 2)); g.setAttribute('aKind', f(this.k, 2));
    g.setIndex(this.i); return g;
  }
}

/** Outline of the poker table, a rectangle with round ends. t from 0 to 1. */
export function tableEdge(c: RoomConfig, t: number, inset = 0): { x: number; z: number; nx: number; nz: number } {
  const r = c.table.width / 2 - inset, s = c.table.length / 2 - c.table.width / 2, a = Math.PI * r, L = 4 * s + 2 * a; let d = (((t % 1) + 1) % 1) * L;
  const out = (x: number, z: number, nx: number, nz: number) => ({ x: c.table.x + x, z: c.table.z + z, nx, nz });
  if (d < 2 * s) return out(r, -s + d, 1, 0); d -= 2 * s;
  if (d < a) { const q = d / r; return out(r * Math.cos(q), s + r * Math.sin(q), Math.cos(q), Math.sin(q)); } d -= a;
  if (d < 2 * s) return out(-r, s - d, -1, 0); d -= 2 * s;
  const q = d / r; return out(-r * Math.cos(q), -s - r * Math.sin(q), -Math.cos(q), -Math.sin(q));
}

export interface Built { mesh: Mesher; blocks: Block[]; hot: Hot[]; hw: number; dz: number; bath: number }
export function buildRoom(c: RoomConfig, tableTop: number): Built {
  const M = new Mesher(), K = KIND, C = c.colours, { w, d: D, h: H } = c.size, hw = w / 2, dz = D - 0.14, Z = c.study.z, xb = hw - c.study.bathroom, door = c.roomDoor, win = c.window, blocks: Block[] = [], hot: Hot[] = [];
  const block = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, col: string) => { const q = lin(col); blocks.push({ min: [x0, y0, z0], max: [x1, y1, z1], c: [q.r, q.g, q.b] }); };
  const wallL = (z0: number, z1: number, col: string) => { M.quad([-hw, 0, z1], [0, 0, z0 - z1], [0, H, 0], col, K.plain, 0.82); }, wallR = (x: number, z0: number, z1: number, y0: number, y1: number) => M.quad([x, y0, z0], [0, 0, z1 - z0], [0, y1 - y0, 0], C.wall, K.plain, 0.82);
  const wallF = (z: number, x0: number, x1: number, y0: number, y1: number) => { if (x1 > x0 && y1 > y0) M.quad([x1, y0, z], [x0 - x1, 0, 0], [0, y1 - y0, 0], C.wall, K.plain, 0.82); }, wallB = (z: number, x0: number, x1: number, y0: number, y1: number) => { if (x1 > x0 && y1 > y0) M.quad([x0, y0, z], [x1 - x0, 0, 0], [0, y1 - y0, 0], C.wall, K.plain, 0.82); };

  // shell
  M.quad([-hw, 0, D], [w, 0, 0], [0, 0, -D], C.tile, K.tile, 0.14); M.quad([-hw, H, 0], [w, 0, 0], [0, 0, D], C.ceiling, K.plain, 0.9);
  wallL(0, Z, C.wall); wallL(Z, dz, C.yellow); wallR(hw, 0, Z, 0, H);
  wallB(0.02, -hw, door.x - door.w / 2, 0, H); wallB(0.02, door.x + door.w / 2, hw, 0, H); wallB(0.02, door.x - door.w / 2, door.x + door.w / 2, door.h, H);
  const wx0 = win.x - win.w / 2, wx1 = win.x + win.w / 2; wallF(dz, -hw, wx0, 0, H); wallF(dz, wx1, xb, 0, H); wallF(dz, wx0, wx1, 0, win.y0); wallF(dz, wx0, wx1, win.y1, H);
  M.box(wx0 - 0.03, win.y0 - 0.012, dz - 0.035, wx1 + 0.03, win.y0 + 0.016, D, '#3a3a3c', K.plastic, { rough: 0.25 });
  M.quad([wx0, win.y0, D], [0, 0, -0.14], [0, win.y1 - win.y0, 0], C.wall); M.quad([wx1, win.y0, dz], [0, 0, 0.14], [0, win.y1 - win.y0, 0], C.wall); M.quad([wx0, win.y1, dz], [win.w, 0, 0], [0, 0, 0.14], C.wall);
  // bathroom block with its door
  const bd = xb + 0.62; wallF(Z, xb, bd - 0.4, 0, H); wallF(Z, bd + 0.4, hw, 0, H); wallF(Z, bd - 0.4, bd + 0.4, 2.08, H); M.quad([xb, 0, Z], [0, 0, dz - Z], [0, H, 0], C.wall, K.plain, 0.82);
  // lowered beam over the study corner
  M.box(-hw, 2.5, Z, xb, H + 0.02, Z + 0.23, C.wall, K.plain, { rough: 0.82 });
  // doors: leaf, frame, lever comes as a model
  const leaf = (x: number, z: number, wd: number, h: number, f: number) => { M.box(x - wd / 2, 0.006, z - 0.02, x + wd / 2, h, z + 0.02, C.door, K.wood, { rough: 0.45 }); for (const s of [-1, 1]) M.box(s < 0 ? x - wd / 2 - 0.055 : x + wd / 2, 0, z - 0.045, s < 0 ? x - wd / 2 : x + wd / 2 + 0.055, h + 0.055, z + 0.045 * Math.max(0, f) + 0.012, C.doorFrame, K.wood, { rough: 0.5, d: s * 0.4 }); M.box(x - wd / 2, h, z - 0.045, x + wd / 2, h + 0.055, z + 0.045, C.doorFrame, K.wood, { rough: 0.5, g: true }); };
  leaf(door.x, 0.0, door.w, door.h - 0.05, 1); leaf(bd, Z + 0.02, 0.8, 2.03, 0);
  // skirting
  const sk = (x0: number, z0: number, x1: number, z1: number) => M.box(x0, 0, z0, x1, 0.075, z1, '#ecebe6', K.plastic, { rough: 0.4, r: 0.003 }); sk(-hw, 0.02, -hw + 0.011, dz); sk(hw - 0.011, 0.02, hw, Z); sk(door.x + 0.56, 0.02, hw, 0.031); sk(xb, Z - 0.011, bd - 0.46, Z); sk(bd + 0.46, Z - 0.011, hw, Z); sk(xb - 0.011, Z, xb, dz); sk(-hw, dz - 0.011, xb, dz);

  // window: frame, two sashes, bars
  { const q = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => M.box(x0, y0, z0, x1, y1, z1, '#f3f3ef', K.paint, { rough: 0.35 }), y0 = win.y0 + 0.016, y1 = win.y1, zc = dz + 0.07, t = 0.045; q(wx0, y0, zc - 0.045, wx0 + t, y1, zc + 0.045); q(wx1 - t, y0, zc - 0.045, wx1, y1, zc + 0.045); q(wx0, y1 - t, zc - 0.045, wx1, y1, zc + 0.045); q(wx0, y0, zc - 0.045, wx1, y0 + t, zc + 0.045);
    for (const [a, b, z] of [[wx0 + t - 0.01, win.x + 0.024, zc - 0.02], [win.x - 0.024, wx1 - t + 0.01, zc + 0.02]]) { q(a, y0 + t - 0.01, z - 0.014, a + 0.042, y1 - t + 0.01, z + 0.014); q(b - 0.042, y0 + t - 0.01, z - 0.014, b, y1 - t + 0.01, z + 0.014); q(a, y0 + t - 0.01, z - 0.013, b, y0 + t + 0.036, z + 0.013); q(a, y1 - t - 0.036, z - 0.013, b, y1 - t + 0.01, z + 0.013); }
    for (let y = y0 + 0.13; y < y1 - 0.05; y += 0.13) M.cyl(win.x, y, D - 0.012, 0.0055, win.w, 'x', '#d8d8d4', K.paint, 0.4, 6);
    M.cyl(win.x, 2.46, dz - 0.085, 0.011, win.w + 0.48, 'x', '#8d9196', K.steel, 0.3); }

  // beds
  for (const b of c.beds) { const x1 = hw - 1.985, t = 0.036, z0 = b.z, st = C.steel, o = { rough: 0.36 };
    for (const x of [x1, hw - 1.0, hw - 0.075]) for (const z of [z0 + 0.006, z0 + 0.878]) { M.box(x, 0.012, z, x + t, 0.268, z + t, st, K.paint, o); M.box(x - 0.002, 0, z - 0.002, x + t + 0.002, 0.014, z + t + 0.002, '#2b2c2e', K.rubber); }
    for (const z of [z0 + 0.006, z0 + 0.878]) M.box(x1, 0.262, z, hw - 0.036, 0.302, z + t, st, K.paint, o); for (const x of [x1, hw - 1.0]) M.box(x, 0.262, z0 + 0.03, x + t, 0.302, z0 + 0.89, st, K.paint, o); M.box(x1 + 0.02, 0.284, z0 + 0.03, hw - 0.05, 0.298, z0 + 0.89, '#b9ab92', K.wood, { g: true });
    M.box(hw - 0.034, 0.2, z0 - 0.008, hw - 0.003, 0.905, z0 + 0.928, C.cream, K.paint, { rough: 0.47 }); M.box(hw - 0.041, 0.26, z0 + 0.05, hw - 0.03, 0.845, z0 + 0.87, C.laminate, K.laminate, { g: true, rough: 0.4 });
    block(hw - 1.98, 0.27, z0, hw, 0.43, z0 + 0.92, b.sheet ? '#8a6a5c' : '#d8cdb4'); block(hw - 0.04, 0.2, z0, hw, 0.9, z0 + 0.92, C.cream); }
  // wardrobe units
  c.wardrobes.forEach(({ z: z0 }, i) => { const h = hw, f = h - 0.55, a = z0 + 0.004, m = z0 + 0.45, e = z0 + 0.896, x = f - 0.019, L = C.laminate, cr = C.cream, P = { rough: 0.45, r: 0.002 }, W = { rough: 0.38, r: 0.0025, d: i * 0.37 };
    M.box(f, 0.055, m, h - 0.002, 2.2, m + 0.018, cr, K.paint, P); M.box(f, 0.055, e - 0.018, h - 0.002, 2.2, e, cr, K.paint, P); M.box(f, 2.182, a, h - 0.002, 2.2, e, cr, K.paint, P); M.box(f + 0.05, 0, a + 0.02, h - 0.02, 0.06, e - 0.01, '#2f2d2b', K.paint, P);
    M.box(f, 1.06, a, h - 0.002, 2.2, a + 0.018, cr, K.paint, P); M.box(f, 1.06, a, h - 0.002, 1.078, m, cr, K.paint, P); M.box(x, 1.064, a + 0.001, f - 0.001, 2.197, m + 0.007, L, K.laminate, W); M.box(x, 0.06, m + 0.011, f - 0.001, 2.197, e - 0.001, L, K.laminate, { ...W, d: i * 0.37 + 0.5 });
    M.box(f, 0.055, a, h - 0.002, 0.5, a + 0.018, cr, K.paint, P); M.box(f - 0.012, 0.5, a - 0.002, h - 0.002, 0.52, m, L, K.laminate, { ...W, g: true }); M.box(h - 0.016, 0.055, a, h - 0.004, 1.07, m, '#eeece6', K.paint, P); M.box(x, 0.062, a + 0.003, f - 0.001, 0.49, m - 0.002, L, K.laminate, { ...W, g: true });
    for (const z of [m - 0.028, m + 0.044]) { M.cyl(x - 0.026, 1.17, z, 0.0056, 0.14, 'y', '#c9ccd0', K.steel, 0.28); for (const y of [1.112, 1.228]) M.cyl(x - 0.013, y, z, 0.004, 0.027, 'x', '#c9ccd0', K.steel, 0.28, 6); } M.cyl(x - 0.026, 0.36, (a + m) / 2, 0.0052, 0.14, 'z', '#c9ccd0', K.steel, 0.28);
    block(x, 0.055, m, h, 2.2, e, L); block(x, 1.06, a, h, 2.2, m, L); block(x, 0.055, a, h, 0.52, m, L); });
  // desk along the yellow wall
  { const k0 = Z + 0.26, k1 = dz - 0.2, x1 = -hw + c.study.desk.depth, y = c.study.desk.height, L = C.laminate, o = { rough: 0.38 }; M.box(-hw + 0.001, y - 0.03, k0, x1, y, k1, L, K.laminate, { ...o, g: true }); for (const z of [k0 + 0.012, (k0 + k1) / 2 - 0.012, k1 - 0.036]) M.box(-hw + 0.012, 0, z, x1 - 0.03, y - 0.03, z + 0.024, L, K.laminate, o); M.box(-hw + 0.012, 0.6, k0 + 0.03, -hw + 0.03, y - 0.03, k1 - 0.03, L, K.laminate, { ...o, g: true }); block(-hw, y - 0.03, k0, x1, y, k1, L); }
  const bk = ['#20303c', '#c23b2a', '#e0b41c', '#2a5a9a']; for (const b of c.books) for (let i = 0; i < b.n; i++) { const y = b.y + i * 0.025, s = i % 2 * 0.008; M.box(b.x - 0.082 + s, y, b.z - 0.118, b.x + 0.082 + s, y + 0.0235, b.z + 0.118, bk[(i + b.n) % 4], K.plastic, { rough: 0.45, r: 0.002 }); M.box(b.x - 0.079 + s, y + 0.003, b.z - 0.1195, b.x + 0.084 + s, y + 0.0205, b.z + 0.1195, '#e9e2cf'); }
  // switch plates
  for (const s of c.switches) if (s.wall === 'left') { M.box(-hw, s.y - 0.042, s.at - 0.112, -hw + 0.01, s.y + 0.042, s.at + 0.112, '#f6f5f1', K.plastic, { rough: 0.35 }); for (let i = 0; i < 3; i++) { const z = s.at + (i - 1) * 0.066; M.box(-hw, s.y - 0.03, z - 0.027, -hw + 0.0145, s.y + 0.03, z + 0.027, '#fdfcf8', K.plastic, { rough: 0.3 }); hot.push({ id: ['tube', 'fairy', 'fan'][i], label: ['Tube light', 'Fairy lights', 'Fan'][i], box: new THREE.Box3(new THREE.Vector3(-hw, s.y - 0.06, z - 0.033), new THREE.Vector3(-hw + 0.05, s.y + 0.06, z + 0.033)) }); } }
  // tube light holder
  const T = c.tubeLight; M.box(-hw, T.y, T.z - T.length / 2, -hw + 0.03, T.y + 0.036, T.z + T.length / 2, '#f4f4f1', K.paint, { rough: 0.35 });
  hot.push({ id: 'tube', label: 'Tube light', box: new THREE.Box3(new THREE.Vector3(-hw, T.y - 0.06, T.z - T.length / 2), new THREE.Vector3(-hw + 0.12, T.y + 0.1, T.z + T.length / 2)) }, { id: 'fairy', label: 'Fairy lights', box: new THREE.Box3(new THREE.Vector3(-hw, 2.38, Z - 0.08), new THREE.Vector3(xb, 2.52, Z)) }, { id: 'fan', label: 'Fan', box: new THREE.Box3(new THREE.Vector3(c.fan.x - 0.6, H - 0.45, c.fan.z - 0.6), new THREE.Vector3(c.fan.x + 0.6, H - 0.3, c.fan.z + 0.6)) });

  // ---- poker table
  { const t = c.table, y = tableTop, N = 72, ring = (inset: number, yy: number) => Array.from({ length: N + 1 }, (_, i) => ({ ...tableEdge(c, i / N, inset), y: yy })), L = 2 * t.length + 1;
    // felt
    const col = lin(t.felt), mid = M.vert(t.x, y, t.z, 0, 1, 0, col, 0, 0, K.felt, 0.95), f = ring(0.075, y).map((q) => M.vert(q.x, y, q.z, 0, 1, 0, col, q.x - t.x, q.z - t.z, K.felt, 0.95)); for (let i = 0; i < N; i++) M.i.push(mid, f[i + 1], f[i]);
    // padded rail: half a roll swept around the edge
    const rc = lin(t.rail), prof = Array.from({ length: 11 }, (_, i) => { const a = -0.35 + (i / 10) * (Math.PI + 0.7); return { o: 0.045 * Math.cos(a), h: 0.030 * Math.sin(a), n: a }; }); let prev: number[] = [];
    for (let i = 0; i <= N; i++) { const e = tableEdge(c, i / N, 0.040), now = prof.map((q) => M.vert(e.x + e.nx * q.o, y + 0.004 + q.h, e.z + e.nz * q.o, e.nx * Math.cos(q.n), Math.sin(q.n), e.nz * Math.cos(q.n), rc, (i / N) * L, q.n * 0.045, K.leather, 0.42)); if (i) for (let k = 0; k < 10; k++) M.i.push(prev[k], now[k + 1], now[k], prev[k], prev[k + 1], now[k + 1]); prev = now; }
    // wooden side and underside
    const wc = lin(t.wood); let a0 = -1, b0 = -1; for (let i = 0; i <= N; i++) { const e = tableEdge(c, i / N, 0.012), a = M.vert(e.x, y - 0.075, e.z, e.nx, 0, e.nz, wc, 0, (i / N) * L, K.wood, 0.4), b = M.vert(e.x, y - 0.002, e.z, e.nx, 0, e.nz, wc, 0.075, (i / N) * L, K.wood, 0.4); if (i) M.i.push(a0, b, a, a0, b0, b); a0 = a; b0 = b; }
    const um = M.vert(t.x, y - 0.075, t.z, 0, -1, 0, wc, 0, 0, K.wood, 0.7), u = ring(0.012, y - 0.075).map((q) => M.vert(q.x, q.y, q.z, 0, -1, 0, wc, q.x, q.z, K.wood, 0.7)); for (let i = 0; i < N; i++) M.i.push(um, u[i], u[i + 1]);
    for (const s of [-1, 1]) { const z = t.z + s * (t.length / 2 - 0.62); M.box(t.x - 0.05, 0.05, z - 0.045, t.x + 0.05, y - 0.07, z + 0.045, t.wood, K.wood, { rough: 0.4 }); M.box(t.x - 0.33, 0, z - 0.05, t.x + 0.33, 0.055, z + 0.05, t.wood, K.wood, { rough: 0.4, g: true, r: 0.012 }); }
    const s = t.length / 2 - t.width / 2, r = t.width / 2; block(t.x - r, y - 0.075, t.z - s, t.x + r, y, t.z + s, t.felt); for (const k of [-1, 1]) { block(t.x - r * 0.8, y - 0.075, Math.min(t.z + k * s, t.z + k * (s + r * 0.6)), t.x + r * 0.8, y, Math.max(t.z + k * s, t.z + k * (s + r * 0.6)), t.felt); block(t.x - r * 0.4, y - 0.075, Math.min(t.z + k * (s + r * 0.6), t.z + k * (s + r * 0.95)), t.x + r * 0.4, y, Math.max(t.z + k * (s + r * 0.6), t.z + k * (s + r * 0.95)), t.felt); } }

  // ---- what stops the light
  const o = 0.2; block(-hw - o, -o, -o, hw + o, 0, D + o, C.tile); block(-hw - o, H, -o, hw + o, H + o, D + o, C.ceiling); block(-hw - o, 0, -o, -hw, H, Z, C.wall); block(-hw - o, 0, Z, -hw, H, D, C.yellow); block(hw, 0, -o, hw + o, H, D + o, C.wall);
  block(-hw, 0, -o, door.x - door.w / 2, H, 0.02, C.wall); block(door.x + door.w / 2, 0, -o, hw, H, 0.02, C.wall); block(door.x - door.w / 2, 0, -o, door.x + door.w / 2, door.h, 0.02, C.door); block(door.x - door.w / 2, door.h, -o, door.x + door.w / 2, H, 0.02, C.wall);
  block(xb, 0, Z, bd - 0.4, H, D, C.wall); block(bd - 0.4, 0, Z, bd + 0.4, 2.08, D, C.door); block(bd - 0.4, 2.08, Z, bd + 0.4, H, D, C.wall); block(bd + 0.4, 0, Z, hw, H, D, C.wall); block(-hw, 2.5, Z, xb, H, Z + 0.23, C.wall);
  block(-hw, 0, dz, wx0, H, D + o, C.wall); block(wx1, 0, dz, xb, H, D + o, C.wall); block(wx0, 0, dz, wx1, win.y0, D + o, C.wall); block(wx0, win.y1, dz, wx1, H, D + o, C.wall);
  for (const s of [-1, 1]) block(win.x + s * (win.w / 2 - 0.05) - 0.27, 0.13, dz - 0.12, win.x + s * (win.w / 2 - 0.05) + 0.27, 2.43, dz - 0.05, C.curtain);
  return { mesh: M, blocks, hot, hw, dz, bath: xb };
}
