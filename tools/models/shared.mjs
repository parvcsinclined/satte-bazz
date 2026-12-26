// The part of the heads that is the same for everybody: which points form the surface, where they lie in the picture, and the expressions.
import { A, H, W, HT, place } from './face.mjs'; import { save } from './store.mjs'; import { AH, AW, LASH_LOW, LASH_UP } from './strands.mjs';
export const N = H.n, KIND = A('kind'), CM = 100;
/** Expressions the game uses, in this order. The browser asks for them by name. */
export const EX = H.ex;
export function sharedHead(file) {
  const uv0 = A('uv'), uv = new Uint16Array(N * 2), arrays = {}, STEP = 400; // a quarter of a tenth of a millimetre
  for (let i = 0; i < N; i++) { const [x, y] = KIND[i] === 3 ? [uv0[i * 2], uv0[i * 2 + 1]] : place(fix(uv0, i), uv0[i * 2 + 1]); uv[i * 2] = Math.round(Math.min(1, Math.max(0, KIND[i] === 3 ? x - 6 : x)) * 65535); uv[i * 2 + 1] = Math.round(Math.min(1, Math.max(0, y)) * 65535); }
  const mean = A('mean'); lashes(uv0, mean, uv); arrays.uv = uv; arrays.kind = KIND; arrays.mean = Int16Array.from(mean, (v) => Math.round(v * STEP * 2));
  for (const k of ['skin', 'gums', 'teeth', 'lash']) { arrays['i_' + k] = A('i_' + k); arrays['l_' + k] = A('l_' + k); }
  const at = [], ids = [], dv = []; for (const e of EX) { const d = A('x_' + e), s = ids.length; for (let i = 0; i < N; i++) { const q = [0, 1, 2].map((k) => Math.round(d[i * 3 + k] * STEP)); if (q[0] || q[1] || q[2]) { ids.push(i); dv.push(...q); } } at.push([s, ids.length - s]); }
  // written as steps from the one before: small numbers pack well
  const gaps = new Uint16Array(ids.length); for (const [s, n] of at) for (let i = 0; i < n; i++) gaps[s + i] = i ? ids[s + i] - ids[s + i - 1] : ids[s]; arrays.exI = gaps; for (let k = 0; k < 3; k++) arrays['ex' + 'XYZ'[k]] = Int16Array.from({ length: ids.length }, (_, i) => dv[i * 3 + k]);
  const size = save(file, { n: N, ex: EX, at, step: STEP * CM, meanStep: STEP * 2 * CM, w: W, h: HT }, arrays); return { size, ids: ids.length };
}
const fix = (uv0, i) => uv0[i * 2];
/** The four strips of lashes: root and tip, inner and outer corner, laid on the picture with the hairs. */
function lashes(uv0, mean, uv) {
  const strips = [[], [], [], []]; for (let i = 0; i < N; i++) if (KIND[i] === 3) strips[(uv0[i * 2] - 6 > .5 ? 0 : 2) + (uv0[i * 2 + 1] > .7 ? 0 : 1)].push(i);
  strips.forEach((l, s) => { const u = l.map((i) => uv0[i * 2] - 6), v = l.map((i) => uv0[i * 2 + 1]), U = [Math.min(...u), Math.max(...u)], V = [Math.min(...v), Math.max(...v)], corr = (a, b) => { const ma = a.reduce((x, y) => x + y) / a.length, mb = b.reduce((x, y) => x + y) / b.length; return a.reduce((q, x, i) => q + (x - ma) * (b[i] - mb), 0); };
    // the tips stand out from the eye, the inner corner lies towards the nose
    const z = l.map((i) => Math.hypot(Math.abs(mean[i * 3]) - 3.136, mean[i * 3 + 1] - 3.607, mean[i * 3 + 2] - 8.018)), x = l.map((i) => Math.abs(mean[i * 3])), tipUp = corr(v, z) > 0, outUp = corr(u, x) > 0, [a, b, c, d] = s % 2 ? LASH_LOW : LASH_UP;
    l.forEach((i, k) => { let q = (u[k] - U[0]) / (U[1] - U[0]), t = (v[k] - V[0]) / (V[1] - V[0]); if (!outUp) q = 1 - q; if (!tipUp) t = 1 - t; uv[i * 2] = Math.round(((a + q * (b - a)) / AW) * 65535); uv[i * 2 + 1] = Math.round((1 - (d + t * (c - d)) / AH) * 65535); }); if (process.env.TALK) console.log('lashes', s, l.length, { tipUp, outUp }); });
}
