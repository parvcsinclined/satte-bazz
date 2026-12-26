// Takes points out of a surface that has several shapes at once (people, expressions), so that all of them keep their form.
// tri: point numbers, tex: numbers of the picture corners, shapes: list of Float32Array(n*3), weight(point) => importance.
export function thin({ n, tri, tex, shapes, weight, target, stops = [] }) {
  const K = shapes.length, S = K * 10, Q = new Float64Array(n * S), T = tri.length / 3, dead = new Uint8Array(T), gone = new Uint8Array(n), F = Array.from({ length: n }, () => []);
  const t = Int32Array.from(tri), x = Int32Array.from(tex); for (let f = 0; f < T; f++) for (let k = 0; k < 3; k++) F[t[f * 3 + k]].push(f);
  const w0 = Float64Array.from({ length: n }, (_, i) => weight(i));
  for (let f = 0; f < T; f++) for (let s = 0; s < K; s++) { const P = shapes[s], [a, b, c] = [t[f * 3] * 3, t[f * 3 + 1] * 3, t[f * 3 + 2] * 3]; const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2]; let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz) || 1e-12, ar = l / 2; nx /= l; ny /= l; nz /= l; const d = -(nx * P[a] + ny * P[a + 1] + nz * P[a + 2]), q = [nx * nx, nx * ny, nx * nz, nx * d, ny * ny, ny * nz, ny * d, nz * nz, nz * d, d * d]; for (let k = 0; k < 3; k++) { const v = t[f * 3 + k]; for (let i = 0; i < 10; i++) Q[v * S + s * 10 + i] += q[i] * ar * w0[v]; } }
  const ek = (a, b) => a < b ? a * n + b : b * n + a, E = new Map; const edges = () => { E.clear(); for (let f = 0; f < T; f++) if (!dead[f]) for (let k = 0; k < 3; k++) { const a = t[f * 3 + k], b = t[f * 3 + (k + 1) % 3], e = ek(a, b); if (!E.has(e)) E.set(e, []); E.get(e).push(f); } };
  edges();
  // points on a border or on a seam of the picture may only slide along it
  const texOf = (f, v) => { for (let k = 0; k < 3; k++) if (t[f * 3 + k] === v) return x[f * 3 + k]; return -1; }, seamEdge = (a, b, fs) => fs.length === 1 || texOf(fs[0], a) !== texOf(fs[1], a) || texOf(fs[0], b) !== texOf(fs[1], b), special = new Uint8Array(n), cnt = new Uint8Array(n);
  for (const [e, fs] of E) { const a = Math.floor(e / n), b = e % n; if (fs.length > 2) { special[a] = special[b] = 2; continue; } if (seamEdge(a, b, fs)) { special[a] ||= 1; special[b] ||= 1; cnt[a]++; cnt[b]++; } } for (let i = 0; i < n; i++) if (special[i] === 1 && cnt[i] !== 2) special[i] = 2;
  const cost = (u, v) => { let c = 0; for (let s = 0; s < K; s++) { const P = shapes[s], X = P[v * 3], Y = P[v * 3 + 1], Z = P[v * 3 + 2], o = u * S + s * 10; c += Q[o] * X * X + 2 * Q[o + 1] * X * Y + 2 * Q[o + 2] * X * Z + 2 * Q[o + 3] * X + Q[o + 4] * Y * Y + 2 * Q[o + 5] * Y * Z + 2 * Q[o + 6] * Y + Q[o + 7] * Z * Z + 2 * Q[o + 8] * Z + Q[o + 9]; } const P = shapes[0]; return Math.max(0, c) + 2e-5 * w0[u] * Math.hypot(P[u * 3] - P[v * 3], P[u * 3 + 1] - P[v * 3 + 1], P[u * 3 + 2] - P[v * 3 + 2]) ** 3; };
  const stamp = new Uint32Array(n), heap = []; const less = (a, b) => heap[a][0] < heap[b][0], swap = (a, b) => { [heap[a], heap[b]] = [heap[b], heap[a]]; }, push = (h) => { let i = heap.push(h) - 1; while (i && less(i, (i - 1) >> 1)) { swap(i, (i - 1) >> 1); i = (i - 1) >> 1; } }, pop = () => { const r = heap[0], l = heap.pop(); if (heap.length) { heap[0] = l; let i = 0; for (;;) { let c = 2 * i + 1; if (c >= heap.length) break; if (c + 1 < heap.length && less(c + 1, c)) c++; if (!less(c, i)) break; swap(i, c); i = c; } } return r; };
  const ring = (v) => { const s = new Set; for (const f of F[v]) if (!dead[f]) for (let k = 0; k < 3; k++) if (t[f * 3 + k] !== v) s.add(t[f * 3 + k]); return s; }, around = (a, b) => F[a].filter((f) => !dead[f] && (t[f * 3] === b || t[f * 3 + 1] === b || t[f * 3 + 2] === b));
  const offer = (u) => { if (special[u] === 2) return; let best = null; for (const v of ring(u)) { if (special[u] === 1) { const fs = around(u, v); if (fs.length > 2 || !special[v] || !seamEdge(u, v, fs)) continue; } const c = cost(u, v); if (!best || c < best[0]) best = [c, u, v, 0]; } if (best) { best[3] = ++stamp[u]; push(best); } };
  for (let i = 0; i < n; i++) if (F[i].length) offer(i);
  let left = F.filter((f) => f.length).length; const out = {}; const snap = () => { const a = [], b = []; for (let f = 0; f < T; f++) if (!dead[f]) { a.push(t[f * 3], t[f * 3 + 1], t[f * 3 + 2]); b.push(x[f * 3], x[f * 3 + 1], x[f * 3 + 2]); } return { tri: a, tex: b }; };
  const flips = (u, v, fs) => { for (const f of F[u]) { if (dead[f] || fs.includes(f)) continue; const o = [0, 1, 2].map((k) => t[f * 3 + k]), m = o.map((q) => (q === u ? v : q)); for (let s = 0; s < K; s++) { const P = shapes[s], N = (l) => { const [a, b, c] = l.map((q) => q * 3), ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2]; return [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx]; }, A = N(o), B = N(m), la = Math.hypot(...A), lb = Math.hypot(...B); if (lb < 1e-9 || (A[0] * B[0] + A[1] * B[1] + A[2] * B[2]) < .35 * la * lb) return true; } } return false; };
  const wait = [];
  while (left > target && heap.length) {
    const [, u, v, st] = pop(); if (gone[u] || gone[v] || st !== stamp[u]) continue;
    const fs = around(u, v); if (!fs.length) { offer(u); continue; }
    const ru = ring(u), rv = ring(v); let common = 0; for (const q of ru) if (rv.has(q)) common++; if (common !== fs.length || flips(u, v, fs)) { // try the other neighbours in order of cost
      let done = false; for (const [, w] of [...ru].filter((q) => q !== v).map((q) => [cost(u, q), q]).sort((a, b) => a[0] - b[0]).slice(0, 5)) { const g = around(u, w); if (special[u] === 1 && (!special[w] || g.length > 2 || !seamEdge(u, w, g))) continue; const rw = ring(w); let c = 0; for (const q of ru) if (rw.has(q)) c++; if (c !== g.length || flips(u, w, g)) continue; join(u, w, g); done = true; break; } if (!done) wait.push(u); continue; }
    join(u, v, fs);
  }
  function join(u, v, fs) {
    const map = new Map; for (const f of fs) map.set(texOf(f, u), texOf(f, v)); const other = [...map.values()][0];
    for (const f of F[u]) { if (dead[f]) continue; if (fs.includes(f)) { dead[f] = 1; continue; } for (let k = 0; k < 3; k++) if (t[f * 3 + k] === u) { t[f * 3 + k] = v; x[f * 3 + k] = map.get(x[f * 3 + k]) ?? other; } F[v].push(f); }
    for (let i = 0; i < S; i++) Q[v * S + i] += Q[u * S + i]; gone[u] = 1; F[u] = []; F[v] = F[v].filter((f) => !dead[f]); left--; offer(v); for (const q of ring(v)) offer(q); while (stops.length && left <= stops[0]) out[stops.shift()] = snap();
  }
  out[target] = snap(); return out;
}
