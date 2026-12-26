// A lighter net over the same points, for shadows and for phones: fewer triangles, nothing moves.
import { thin } from './thin.mjs';
/** p: points, tri: triangles, points: how many of them may stay, weight(point): how much it matters there */
export function lighter(p, tri, points, weight = () => 1) {
  const id = new Map, of = new Int32Array(p.length / 3), at = [], one = []; for (let i = 0; i < of.length; i++) { const k = `${Math.round(p[i * 3] * 400)},${Math.round(p[i * 3 + 1] * 400)},${Math.round(p[i * 3 + 2] * 400)}`; if (!id.has(k)) { id.set(k, one.length); one.push(i); at.push(p[i * 3], p[i * 3 + 1], p[i * 3 + 2]); } of[i] = id.get(k); }
  const t = [], x = []; for (let i = 0; i < tri.length; i += 3) { const [a, b, c] = [of[tri[i]], of[tri[i + 1]], of[tri[i + 2]]]; if (a === b || b === c || a === c) continue; t.push(a, b, c); x.push(tri[i], tri[i + 1], tri[i + 2]); }
  return Uint16Array.from(thin({ n: one.length, tri: t, tex: x, shapes: [Float64Array.from(at)], weight: (i) => weight(one[i]), target: points })[points].tex);
}
