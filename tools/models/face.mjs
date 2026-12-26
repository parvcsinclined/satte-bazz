// The head that everybody shares: which spot of the picture lies where on the face, and the regions (lips, brows, beard, hair).
// The surface comes from the USC ICT FaceKit (MIT licence, see source/LICENCES.md); all lengths here are centimetres, x is the person's left.
import fs from 'node:fs'; import { clamp, fbm, mix, noise, step } from './pixels.mjs';
const S = new URL('./source/', import.meta.url), b = fs.readFileSync(new URL('heads.bin', S)); export const H = JSON.parse(fs.readFileSync(new URL('heads.json', S), 'utf8'));
const read = (k) => { const [t, at, n] = H.arrays[k]; return new globalThis[t](b.buffer.slice(b.byteOffset + at, b.byteOffset + at + n * globalThis[t].BYTES_PER_ELEMENT)); };
/** People whose neck is made longer than in the source, cm: the head goes up (see body.mjs), the foot of the neck stays. */
export const LONGER = { 4: 2.2 };
/** People whose hair covers the ears: there the ears lie flat on the head, otherwise they stick out between the locks. */
export const TUCKED = new Set([6, 8]);
function flatEars(a, m) { let s = 0, t = 0; const n = a.length / 3, out = (i) => Math.abs(m[i * 3]) - skullWide(m[i * 3 + 1], m[i * 3 + 2]), box = (i) => m[i * 3 + 1] > -3.4 && m[i * 3 + 1] < 4.1 && m[i * 3 + 2] > -3 && m[i * 3 + 2] < 2.1; for (let i = 0; i < n; i++) if (!box(i) && Math.abs(m[i * 3]) > 6 && Math.abs(m[i * 3 + 1]) < 4 && Math.abs(m[i * 3 + 2]) < 3.4) { s += Math.abs(a[i * 3]); t += Math.abs(m[i * 3]); } for (let i = 0; i < n; i++) if (box(i) && out(i) > .05) { const o = out(i), k = step(.05, .5, o), flat = Math.sign(m[i * 3]) * (s / t) * (skullWide(m[i * 3 + 1], m[i * 3 + 2]) + .10 + .10 * o); a[i * 3] += (flat - a[i * 3]) * k; } }
export const A = (k) => { const a = read(k), q = /^(p|full)(\d+)$/.exec(k), up = q && LONGER[q[2]]; if (q && TUCKED.has(+q[2])) flatEars(a, read(q[1] === 'p' ? 'mean' : 'fullP')); else if (/^n(6|8)$/.test(k)) { const m = read('mean'); for (let i = 0; i < a.length; i += 3) if (isEar(m[i], m[i + 1], m[i + 2])) { a[i] = Math.sign(m[i]); a[i + 1] = a[i + 2] = 0; } } if (up) { const m = read(q[1] === 'p' ? 'mean' : 'fullP'); for (let i = 1; i < a.length; i += 3) a[i] -= up * step(-7.5, -16, m[i]); } return a; };
export const W = 1024, HT = 1280, FACE = 1024; // the picture: the face on top, below it a strip of 256 for the back of the head, the hands and the mouth
/** corner of the old layout -> place in our picture (0..1, y up) */
export const place = (u, v) => { const t = Math.min(6, Math.floor(u + 1e-6)), x = u - t; return t === 0 ? [x, .2 + .8 * v] : t === 1 ? [.25 * x, .2 * v] : t === 2 ? [.75 + .124 * x, .2 * v] : t === 3 ? [.876 + .124 * x, .2 * v] : [x, v]; };

let ras = null;
/** For every spot of the picture: position and direction on the average head. tile: 0 none, 1 face, 2 back of the head. */
export function raster() {
  if (ras) return ras; const I = A('fullI'), U = A('fullUv'), P = A('fullP'), N = A('fullN'), V = A('fullV'), p = new Float32Array(W * HT * 3), n = new Float32Array(W * HT * 3), tile = new Uint8Array(W * HT), tri = new Int32Array(W * HT).fill(-1), bar = new Float32Array(W * HT * 2);
  for (let i = 0; i < I.length; i += 3) { const q = [I[i], I[i + 1], I[i + 2]], t = U[q[0] * 2] >= 1 || U[q[1] * 2] > 1 ? 2 : 1, c = q.map((k) => { const [x, y] = place(Math.min(U[k * 2], t === 1 ? .99999 : 9), U[k * 2 + 1]); return [x * W, (1 - y) * HT]; }), [a, d, e] = c, D = (d[0] - a[0]) * (e[1] - a[1]) - (d[1] - a[1]) * (e[0] - a[0]); if (Math.abs(D) < 1e-9) continue;
    for (let y = Math.max(0, Math.floor(Math.min(a[1], d[1], e[1]) - .5)); y <= Math.min(HT - 1, Math.ceil(Math.max(a[1], d[1], e[1]))); y++) for (let x = Math.max(0, Math.floor(Math.min(a[0], d[0], e[0]) - .5)); x <= Math.min(W - 1, Math.ceil(Math.max(a[0], d[0], e[0]))); x++) { const px = x + .5 - a[0], py = y + .5 - a[1], s = (px * (e[1] - a[1]) - py * (e[0] - a[0])) / D, r = ((d[0] - a[0]) * py - (d[1] - a[1]) * px) / D; if (s < -1e-4 || r < -1e-4 || s + r > 1.0001) continue; const o = y * W + x, w = 1 - s - r; tile[o] = V[q[0]] > 11247 ? 3 : t; tri[o] = i; bar[o * 2] = s; bar[o * 2 + 1] = r; for (let k = 0; k < 3; k++) { p[o * 3 + k] = P[q[0] * 3 + k] * w + P[q[1] * 3 + k] * s + P[q[2] * 3 + k] * r; n[o * 3 + k] = N[q[0] * 3 + k] * w + N[q[1] * 3 + k] * s + N[q[2] * 3 + k] * r; } } }
  // paint a little over the edges, so no gaps show
  const grown = Uint8Array.from(tile); for (let r = 0; r < 7; r++) { const add = []; for (let y = 0; y < HT; y++) for (let x = 0; x < W; x++) { const o = y * W + x; if (grown[o]) continue; for (const [i, j] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const X = x + i, Y = y + j; if (X < 0 || Y < 0 || X >= W || Y >= HT) continue; const q = Y * W + X; if (grown[q]) { add.push(o, q); break; } } } for (let i = 0; i < add.length; i += 2) { grown[add[i]] = grown[add[i + 1]]; p.copyWithin(add[i] * 3, add[i + 1] * 3, add[i + 1] * 3 + 3); n.copyWithin(add[i] * 3, add[i + 1] * 3, add[i + 1] * 3 + 3); } }
  return (ras = { p, n, tile, grown, tri, bar, I });
}
/** Position on one person's own head for a spot of the picture (pixels). */
export function onPerson(who) { const R = raster(), Q = A('full' + who), get = (x, y) => { const o = clamp(Math.floor(y), 0, HT - 1) * W + clamp(Math.floor(x), 0, W - 1), i = R.tri[o]; if (i < 0) return null; const s = R.bar[o * 2], r = R.bar[o * 2 + 1], w = 1 - s - r, a = R.I[i] * 3, c = R.I[i + 1] * 3, d = R.I[i + 2] * 3; return [0, 1, 2].map((k) => Q[a + k] * w + Q[c + k] * s + Q[d + k] * r); }; return get; }

// ---- shapes in the picture. The drawing I measured them on was 930 pixels wide with a margin of 10.
const px = ([x, y]) => [((x - 10) / 930) * W, ((y - 20) / 930) * FACE], both = (l) => [...l, ...l.slice().reverse().filter((q) => q[0] !== 475).map(([x, y]) => [950 - x, y])];
export function curve(l, closed = false, per = 12) { const o = [], n = l.length, g = (i) => l[closed ? (i + n) % n : clamp(i, 0, n - 1)]; for (let i = 0; i < (closed ? n : n - 1); i++) for (let j = 0; j < per; j++) { const t = j / per, [a, c, d, e] = [g(i - 1), g(i), g(i + 1), g(i + 2)]; o.push([0, 1].map((k) => .5 * (2 * c[k] + (d[k] - a[k]) * t + (2 * a[k] - 5 * c[k] + 4 * d[k] - e[k]) * t * t + (3 * c[k] - a[k] - 3 * d[k] + e[k]) * t * t * t))); } if (!closed) o.push(l[n - 1]); return o; }
/** signed distance to a closed line in pixels: positive inside */
export function inside(poly) { const n = poly.length, xs = poly.map((q) => q[0]), ys = poly.map((q) => q[1]), box = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]; return (x, y, far = 60) => { if (x < box[0] - far || x > box[1] + far || y < box[2] - far || y > box[3] + far) return -far; let d = 1e9, c = false; for (let i = 0, j = n - 1; i < n; j = i++) { const [ax, ay] = poly[i], [bx, by] = poly[j], dx = bx - ax, dy = by - ay, t = clamp(((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy || 1)), ex = x - ax - dx * t, ey = y - ay - dy * t; d = Math.min(d, ex * ex + ey * ey); if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) c = !c; } return Math.sqrt(d) * (c ? 1 : -1); }; }
export const LM = H.lmUv.map(([u, v]) => { const [x, y] = place(u, v); return [x * W, (1 - y) * HT]; });
export const lips = inside(curve(LM.slice(48, 60), true, 8)), mouthLine = LM.slice(60, 65);
/** upper edge of a beard, from the ear over the cheek to the nose, and its lower edge at the neck (pixels, left half) */
const cheekLine = [[123, 347], [143, 387], [167, 440], [205, 502], [256, 548], [312, 570], [352, 562], [374, 538], [390, 512], [412, 490], [440, 477], [476, 473], [512, 476]], mirror = (l) => l.slice().reverse().filter((q) => q[0] !== 512).map(([x, y]) => [1024 - x, y]), jawLine = [[930, 683], [869, 740], [796, 795], [704, 839], [605, 859], [512, 865], [419, 859], [320, 839], [228, 795], [155, 740], [94, 683]];
export const beard = inside([...curve([...cheekLine, ...mirror(cheekLine)], false, 6), ...curve(jawLine, false, 6)]), isMoustache = (x, y) => y < 566 && Math.abs(x - 512) < 150;
/** How thick a beard grows at a spot, 0..1: uneven at the edges, thin beside the middle of the lower lip and at the corners of the mouth. */
export function whisker(x, y, seed = 0) {
  const rough = 9 * fbm(x * .021 + seed, y * .021, seed) + 5 * noise(x * .11, y * .11 + seed, seed + 3), d = beard(x, y) + rough; if (d < -20) return 0; const c = Math.abs(x - 512), lip = -lips(x, y), soft = (cx, cy, rx, ry) => Math.exp(-(((c - cx) / rx) ** 2 + ((y - cy) / ry) ** 2));
  let k = isMoustache(x, y) ? step(-7, 11, d) * mix(.5, 1, step(2, 26, c)) * mix(1, .8, step(96, 150, c)) : step(-16, 40, d); k *= step(-1, 7, lip + rough * .25); k *= 1 - .72 * soft(50, 678, 27, 21); k *= 1 - .45 * soft(112, 632, 24, 36); return clamp(k);
}
/** Edge of the hair seen from above: angle from the front (degrees) -> height. */
const HAIR = { man: [[0, 10.9], [18, 10.9], [28, 10.7], [34, 10.0], [38, 8.9], [41, 7.4], [44, 6.2], [49, 5.5], [54, 4.6], [58, 3.6], [61, 2.3], [64, 1.7], [69, 1.7], [73, 2.3], [77, 4.2], [84, 4.9], [91, 4.6], [97, 2.8], [104, .4], [113, -1.9], [128, -4.2], [148, -5.6], [180, -5.8]], woman: [[0, 10.6], [18, 10.5], [28, 9.9], [34, 9.0], [39, 7.8], [43, 6.6], [48, 5.6], [54, 4.6], [58, 3.8], [62, 2.9], [67, 2.6], [72, 3.0], [77, 4.2], [84, 4.9], [91, 4.6], [97, 2.8], [104, .4], [113, -1.9], [128, -4.4], [148, -6.4], [180, -7.0]] };
export const angle = (x, z) => (Math.atan2(Math.abs(x), z + .5) * 180) / Math.PI;
/** how far (cm) a spot of the average head is inside the hair */
export function hairline(x, y, z, sex = 'man', lift = 0) { const a = angle(x, z), T = HAIR[sex]; let i = 1; while (i < T.length - 1 && T[i][0] < a) i++; const t = step(T[i - 1][0], T[i][0], a), front = step(70, 40, a), h = T[i - 1][1] + (T[i][1] - T[i - 1][1]) * t + lift * front; return y - h; }
/** half the width of the skull beside the ear, without the ear */
const skullWide = (y, z) => 7.8 - .045 * (z - .3) ** 2 * (z < 0 ? 1 : .35) - .22 * Math.max(0, 4 - y);
export { skullWide };
export const isEar = (x, y, z) => y > -3.2 && y < 3.95 && z > -2.7 && z < 1.9 && Math.abs(x) > skullWide(y, z) + .3;
/** brows: middle line from the nose outwards in pixels, for the left (+1) and right (-1) of the person */
export function browLine(side, { lift = 0, arch = 0, long = 0, inner = 0 } = {}) { const l = side > 0 ? [22, 23, 24, 25, 26] : [21, 20, 19, 18, 17]; const q = l.map((i) => LM[i].slice()), out = side; q[0][0] += out * -inner * 32; q[4][0] += out * long * 32; q[4][1] += long * 14; q.forEach((p, i) => { p[1] += 9 - lift * 32 - arch * 32 * [0, .35, .9, 1, .3][i]; }); return curve(q, false, 10); }
export { px };
