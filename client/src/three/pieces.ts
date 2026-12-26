// Cards, chips and the small movement engine.
import * as THREE from 'three';
import { rankLabel, suitOf } from '../../../shared/cards.ts';
import { SUITS } from '../ui/Card.tsx';
import { lit, litShader } from './lit.ts';

// ------------------------------------------------------------------ movement
interface Tween { t: number; dur: number; step: (k: number) => void; done?: () => void; key: object }
const tweens = new Set<Tween>();
export const ease = { out: (k: number) => 1 - (1 - k) ** 3, inOut: (k: number) => k * k * (3 - 2 * k), lin: (k: number) => k };
export function tween(key: object, dur: number, delay: number, step: (k: number) => void, done?: () => void): void { for (const t of tweens) if (t.key === key) tweens.delete(t); tweens.add({ t: -delay, dur, step, done, key }); }
export function runTweens(dt: number): void { for (const t of tweens) { t.t += dt; if (t.t < 0) continue; const k = Math.min(1, t.t / t.dur); t.step(k); if (k >= 1) { tweens.delete(t); t.done?.(); } } }
export const clearTweens = (): void => tweens.clear();

// ------------------------------------------------------------------ cards
export const CARD_W = 0.078, CARD_H = 0.109;
const COLS = 9, ROWS = 6, CW = 226, CH = 316;
let atlas: THREE.CanvasTexture | null = null, atlasFour = false;
const shapes = new Map<number, THREE.BufferGeometry>();
function drawAtlas(four: boolean): HTMLCanvasElement {
  const cv = document.createElement('canvas'); cv.width = COLS * CW; cv.height = ROWS * CH; const g = cv.getContext('2d')!;
  for (let c = 0; c <= 52; c++) {
    g.save(); g.translate((c % COLS) * CW, Math.floor(c / COLS) * CH);
    if (c === 52) { g.fillStyle = '#fbfaf6'; g.fillRect(0, 0, CW, CH); g.fillStyle = '#9c3325'; g.fillRect(13, 13, CW - 26, CH - 26); g.beginPath(); g.rect(13, 13, CW - 26, CH - 26); g.clip(); g.strokeStyle = '#ffffff45'; g.lineWidth = 3; for (let i = -CH; i < CW + CH; i += 19) { g.beginPath(); g.moveTo(i, 0); g.lineTo(i + CH, CH); g.moveTo(i + CH, 0); g.lineTo(i, CH); g.stroke(); } g.fillStyle = '#e9b949'; g.translate(CW / 2 - 36, CH / 2 - 38); g.scale(3, 3); g.fill(new Path2D(SUITS[0])); }
    else { const s = suitOf(c); g.fillStyle = '#fbfaf6'; g.fillRect(0, 0, CW, CH); g.fillStyle = s === 1 ? '#c92525' : s === 2 ? (four ? '#1f6fd6' : '#c92525') : s === 3 && four ? '#1d8a4b' : '#15171b'; g.font = "700 116px 'Geist Variable', system-ui"; g.textBaseline = 'top'; g.letterSpacing = '-8px'; g.fillText(rankLabel(c), 17, 11); const p = new Path2D(SUITS[s]); g.save(); g.translate(20, 124); g.scale(2.5, 2.5); g.fill(p); g.restore(); g.translate(82, 170); g.scale(5.5, 5.5); g.fill(p); }
    g.restore();
  }
  return cv;
}
let cardMat: THREE.MeshStandardMaterial | null = null;
export function cardMaterial(four: boolean, aniso: number): THREE.MeshStandardMaterial {
  if (!atlas || atlasFour !== four) { const t = new THREE.CanvasTexture(drawAtlas(four)); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = aniso; atlas?.dispose(); atlas = t; atlasFour = four; if (cardMat) { cardMat.map = t; } }
  return (cardMat ??= lit(new THREE.MeshStandardMaterial({ map: atlas, roughness: 0.42 }), 'card'));
}
/** Lies flat, face up, its top towards -z. */
function cardShape(id: number): THREE.BufferGeometry {
  let g = shapes.get(id); if (g) return g;
  const pts: [number, number][] = [], r = 0.0065, w = CARD_W / 2, h = CARD_H / 2; for (let c = 0; c < 4; c++) for (let i = 0; i <= 4; i++) { const a = (c + i / 4) * (Math.PI / 2); pts.push([(c === 0 || c === 3 ? w - r : r - w) + r * Math.cos(a), (c < 2 ? h - r : r - h) + r * Math.sin(a)]); }
  const p: number[] = [], n: number[] = [], u: number[] = [], ix: number[] = [], N = pts.length, uv = (c: number, x: number, y: number) => u.push(((c % COLS) + 0.5 + (x / CARD_W) * 0.985) / COLS, 1 - (Math.floor(c / COLS) + 0.5 - (y / CARD_H) * 0.985) / ROWS);
  for (const s of [1, -1]) { const b = p.length / 3, cell = s > 0 ? (id < 0 ? 52 : id) : 52; p.push(0, s * 0.0005, 0); n.push(0, s, 0); uv(cell, 0, 0); for (const [x, y] of pts) { p.push(x, s * 0.0005, -y); n.push(0, s, 0); uv(cell, x * s, y); } for (let i = 0; i < N; i++) { const a = b + 1 + i, c = b + 1 + ((i + 1) % N); if (s > 0) ix.push(b, a, c); else ix.push(b, c, a); } }
  g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(n, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(u, 2)); g.setIndex(ix); shapes.set(id, g); return g;
}
const UP = new THREE.Vector3(0, 1, 0), LONG = new THREE.Vector3(0, 0, 1);
export class Card3 {
  readonly mesh: THREE.Mesh; id: number; private key = '';
  constructor(id: number, m: THREE.Material) { this.id = id; this.mesh = new THREE.Mesh(cardShape(id), m); this.mesh.castShadow = this.mesh.receiveShadow = true; }
  set(id: number): void { if (id !== this.id) { this.id = id; this.mesh.geometry = cardShape(id); } }
  place(p: THREE.Vector3, yaw: number, open: boolean, scale = 1): void { this.key = ''; this.mesh.position.copy(p); this.mesh.quaternion.copy(this.turn(yaw, open)); this.mesh.scale.setScalar(scale); }
  private turn(yaw: number, open: boolean): THREE.Quaternion { const q = new THREE.Quaternion().setFromAxisAngle(UP, yaw); if (!open) q.multiply(new THREE.Quaternion().setFromAxisAngle(LONG, Math.PI)); return q; }
  go(p: THREE.Vector3, yaw: number, open: boolean, o: { dur?: number; delay?: number; arc?: number; scale?: number; spin?: number; done?: () => void } = {}): void {
    const key = `${p.x.toFixed(3)},${p.y.toFixed(3)},${p.z.toFixed(3)},${yaw.toFixed(2)},${open},${o.scale ?? 1}`; if (key === this.key) return; this.key = key;
    let a: THREE.Vector3 | null = null; const qa = new THREE.Quaternion(), qb = this.turn(yaw, open), b = p.clone(), m = this.mesh, s1 = o.scale ?? 1; let s0 = 1;
    tween(this, o.dur ?? 0.42, o.delay ?? 0, (k) => { if (!a) { a = m.position.clone(); qa.copy(m.quaternion); s0 = m.scale.x; } const e = ease.out(k); m.position.lerpVectors(a, b, e); m.position.y += Math.sin(Math.PI * Math.min(1, e)) * (o.arc ?? 0.05); m.quaternion.slerpQuaternions(qa, qb, ease.inOut(k)); if (o.spin) m.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(UP, (1 - e) * o.spin)); m.scale.setScalar(s0 + (s1 - s0) * e); }, o.done);
  }
}

/** The white disc that shows who deals. */
export function dealerButton(): THREE.Mesh {
  const cv = document.createElement('canvas'); cv.width = cv.height = 128; const g = cv.getContext('2d')!; g.fillStyle = '#fbfaf6'; g.fillRect(0, 0, 128, 128); g.strokeStyle = '#c9c4b4'; g.lineWidth = 5; g.beginPath(); g.arc(64, 64, 55, 0, 7); g.stroke(); g.fillStyle = '#16181c'; g.font = "700 78px 'Geist Variable', system-ui"; g.textAlign = 'center'; g.textBaseline = 'middle'; g.translate(64, 68); g.fillText('D', 0, 0);
  const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; const side = lit(new THREE.MeshStandardMaterial({ color: 0xf4f1e8, roughness: 0.4 })), top = lit(new THREE.MeshStandardMaterial({ map: t, roughness: 0.4 })), m = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.007, 32), [side, top, side]); m.castShadow = m.receiveShadow = true; return m;
}

// ------------------------------------------------------------------ chips
const DENOM: [number, number][] = [[25000, 0xd96a1f], [5000, 0x2f6db3], [1000, 0xe0a92e], [500, 0x6b3fa0], [100, 0x1d1f24], [25, 0x1f7a4a], [5, 0xb5302a], [1, 0xe8e4d8]];
const R = 0.0212, T = 0.0042, MAX = 48;
let chipGeo: THREE.BufferGeometry | null = null, chipMat: THREE.MeshStandardMaterial | null = null;
function chipParts(): [THREE.BufferGeometry, THREE.MeshStandardMaterial] {
  if (chipGeo && chipMat) return [chipGeo, chipMat];
  chipGeo = new THREE.CylinderGeometry(R, R, T * 0.94, 28, 1);
  chipMat = new THREE.MeshStandardMaterial({ roughness: 0.5 });
  chipMat.onBeforeCompile = (s) => { s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vO;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvO = position;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vO;').replace('#include <color_fragment>', `#include <color_fragment>
      { float r = length(vO.xz) / ${R.toFixed(4)}, an = atan(vO.z, vO.x) / 6.28318 * 6., f = abs(fract(an) - .5), w = fwidth(r) + .01, spot = smoothstep(.17, .14, f) * smoothstep(.72 - w, .72 + w, r); vec3 cream = vec3(.86, .82, .72); diffuseColor.rgb = mix(diffuseColor.rgb, cream, spot); float ring = smoothstep(.60 + w, .60, r) * smoothstep(.55 - w, .55, r); diffuseColor.rgb = mix(diffuseColor.rgb, cream, ring * .8); diffuseColor.rgb *= 1. - .35 * smoothstep(.93, 1., r) * step(abs(vO.y), ${(T * 0.44).toFixed(5)}); }`); litShader(s as never); };
  chipMat.customProgramCacheKey = () => 'chip'; return [chipGeo, chipMat];
}
/** Colours and how many of each. `rich` = many small chips, for the stack in front of a player. */
function split(n: number, rich: boolean): number[] {
  const out: number[] = [], start = Math.max(0, DENOM.findIndex(([d]) => d <= n / (rich ? 7 : 2.2))); let rest = Math.round(n);
  for (let i = start < 0 ? DENOM.length - 1 : start; i < DENOM.length; i++) { const [d, c] = DENOM[i], k = Math.floor(rest / d); rest -= k * d; for (let j = 0; j < k && out.length < MAX; j++) out.push(c); }
  return out;
}
export class Pile {
  readonly mesh: THREE.InstancedMesh; amount = -1; private rich: boolean; private wide: number;
  constructor(rich: boolean, wide = 3) { const [g, m] = chipParts(); this.rich = rich; this.wide = wide; this.mesh = new THREE.InstancedMesh(g, m, MAX); this.mesh.count = 0; this.mesh.castShadow = this.mesh.receiveShadow = true; this.mesh.frustumCulled = false; }
  show(n: number): void {
    if (n === this.amount) return; this.amount = n; const list = n > 0 ? split(n, this.rich) : [], m = new THREE.Matrix4(), c = new THREE.Color(), per = this.rich ? 9 : 7, cols: number[][] = []; for (const q of list) { let last = cols.at(-1); if (!last || last.length >= per || (this.rich && last[0] !== q && cols.length < 6)) { last = []; cols.push(last); } last.push(q); }
    let i = 0; cols.forEach((col, k) => { const x = ((k % this.wide) - (Math.min(this.wide, cols.length) - 1) / 2) * R * 2.08, z = Math.floor(k / this.wide) * -R * 1.86; col.forEach((q, y) => { const j = (h: number) => (Math.sin((i + 1) * h) * 0.5) * 0.0016; m.makeRotationY(i * 1.7).setPosition(x + j(12.9), T * (y + 0.5), z + j(78.2)); this.mesh.setMatrixAt(i, m); this.mesh.setColorAt(i, c.set(q)); i++; }); });
    this.mesh.count = i; this.mesh.instanceMatrix.needsUpdate = true; if (this.mesh.instanceColor) this.mesh.instanceColor.needsUpdate = true;
  }
  move(to: THREE.Vector3, dur = 0.45, delay = 0, done?: () => void): void { const a = this.mesh.position.clone(), b = to.clone(); tween(this, dur, delay, (k) => { this.mesh.position.lerpVectors(a, b, ease.inOut(k)); this.mesh.position.y += Math.sin(Math.PI * k) * 0.02; }, done); }
  /** Takes it off the table and gives its graphics memory back. */
  dispose(): void { this.mesh.removeFromParent(); this.mesh.dispose(); }
}

/** Frees the graphics memory of cards and chips. They are uploaded again when they are needed. */
export function releasePieces(): void { atlas?.dispose(); cardMat?.dispose(); for (const g of shapes.values()) g.dispose(); chipGeo?.dispose(); chipMat?.dispose(); }
