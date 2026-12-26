// Loads a person and puts skin, eyes, hair and clothes together. The motion is in avatar.ts, the look of the surfaces in flesh.ts.
import * as THREE from 'three';
import { bytes, picture } from './bytes.ts';
import { hairMaterial, newFace, shadowMaterial, skinMaterial, type Face, type Patch, type Shared, SLOTS } from './flesh.ts';
import { unpack, type Pack } from './pack.ts';
import { BI, BONES } from './pose.ts';
import { clothMaterial, KINDS } from './cloth.ts';
import { LOOK_LIST } from '../../../shared/looks.ts';

interface SharedInfo { n: number; ex: string[]; at: [number, number][]; step: number; meanStep: number }
export interface PersonInfo { joints: Record<string, [number, number, number]>; tips: Record<string, number[]>; eyes: [number, number, number, number][]; age: number; iris: [string, string]; tone: number[]; sex: string; hair: { colour: string; parts: number[] }; dress: { kind: string; colours: Record<string, string>; weave: number; hat?: string; pocket?: number[]; placket?: number } }
export interface SharedHead extends Shared { info: SharedInfo; a: Pack<SharedInfo>['a']; hands: THREE.Texture | null }
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v)), smooth = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };

function texture(im: ImageBitmap | HTMLImageElement, colour = true): THREE.Texture { const t = new THREE.Texture(im as HTMLImageElement); t.colorSpace = colour ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.anisotropy = 4; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.needsUpdate = true; return t; }
const grey = (im: ImageBitmap): THREE.Texture => { const t = texture(im, false); t.format = THREE.RedFormat; t.anisotropy = 2; return t; };
/** Everything that lies on the graphics card. The data stay here for the next visit; a renderer that is thrown away has to let go of its copies. */
const onCard = new Set<THREE.Texture | THREE.BufferGeometry>(), keep = <T extends THREE.Texture | THREE.BufferGeometry | null>(x: T): T => { if (x) onCard.add(x); return x; };
export const releasePeople = (): void => { for (const x of onCard) x.dispose(); };
let sharedP: Promise<SharedHead> | null = null;
export const loadShared = (): Promise<SharedHead> => (sharedP ??= (async () => {
  const [buf, relief, hands, strands] = await Promise.all([bytes('/3d/cast/shared.bin'), picture('/3d/cast/relief.webp'), picture('/3d/cast/hands.webp'), picture('/3d/cast/strands.webp')]), { info, a } = unpack<SharedInfo>(buf), n = info.n, W = 1024, rows = Math.ceil(n / W), shapes = info.ex.length;
  // Expressions as a picture of numbers: for every shape the way of every point, and how its direction turns.
  const data = new Uint16Array(W * rows * 2 * shapes * 4), half = THREE.DataUtils.toHalfFloat, mean = Float32Array.from(a.mean, (v) => v / info.meanStep), tri = [a.i_skin, a.i_gums, a.i_teeth, a.i_lash], turn = (p: Float32Array): Float32Array => { const o = new Float32Array(n * 3); for (const t of tri) for (let i = 0; i < t.length; i += 3) { const x = t[i] * 3, y = t[i + 1] * 3, z = t[i + 2] * 3, ux = p[y] - p[x], uy = p[y + 1] - p[x + 1], uz = p[y + 2] - p[x + 2], vx = p[z] - p[x], vy = p[z + 1] - p[x + 1], vz = p[z + 2] - p[x + 2], X = uy * vz - uz * vy, Y = uz * vx - ux * vz, Z = ux * vy - uy * vx; for (const q of [x, y, z]) { o[q] += X; o[q + 1] += Y; o[q + 2] += Z; } } for (let i = 0; i < o.length; i += 3) { const l = Math.hypot(o[i], o[i + 1], o[i + 2]) || 1; o[i] /= l; o[i + 1] /= l; o[i + 2] /= l; } return o; }, flat = turn(mean), p = new Float32Array(n * 3);
  info.at.forEach(([s, c], k) => { p.set(mean); const ids: number[] = []; let id = 0; for (let i = 0; i < c; i++) { id = i ? id + a.exI[s + i] : a.exI[s]; ids.push(id); const o = (k * rows * 2 * W + id) * 4; for (const [j, src] of [a.exX, a.exY, a.exZ].entries()) { const v = src[s + i] / info.step; p[id * 3 + j] += v; data[o + j] = half(v); } } const t = turn(p); for (let i = 0; i < n; i++) { const o = ((k * 2 + 1) * rows * W + i) * 4; for (let j = 0; j < 3; j++) { const d = t[i * 3 + j] - flat[i * 3 + j]; if (Math.abs(d) > 0.004) data[o + j] = half(d); } } });
  const ex = new THREE.DataTexture(data, W, rows * 2 * shapes, THREE.RGBAFormat, THREE.HalfFloatType); ex.needsUpdate = true;
  return { info, a, ex: keep(ex), rows, head: n, relief: keep(grey(relief)), hands: keep(hands ? texture(hands) : null), strands: keep(grey(strands)) };
})().catch((e) => { sharedP = null; throw e; }));

/** How much a point of the head follows skull, neck and chest (centimetres on the average head). */
export function headBones(x: number, y: number, z: number): [number, number, number] { const f = y + 0.10 * z, h = smooth(-13.2, -6.6, f + (z < 0 ? 0.8 : 0)), c = (1 - h) * smooth(-10.6, -14.8, y + 0.06 * z - 0.05 * Math.abs(x)); return [h, 1 - h - c, c]; }

/** marks: places on the face that hands reach for, on the standing body. */
export interface Body { info: PersonInfo; marks: { chin: THREE.Vector3; brow: THREE.Vector3 }; skin: THREE.BufferGeometry; hair: THREE.BufferGeometry; dress: THREE.BufferGeometry; map: THREE.Texture }
/** Every net exists twice in one list: complete, and lighter for shadows and phones. */
export interface Nets { full: [number, number]; light: [number, number] }
const nets = (g: THREE.BufferGeometry, full: ArrayLike<number>, light: ArrayLike<number>, wide: boolean): void => { const all = new (wide ? Uint32Array : Uint16Array)(full.length + light.length); all.set(full); all.set(light, full.length); g.setIndex(new THREE.BufferAttribute(all, 1)); g.userData = { full: [0, full.length], light: [full.length, light.length] } satisfies Nets; g.setDrawRange(0, full.length); };
const bytesOf = (a: Int8Array | Uint8Array, n: number, size: number): THREE.BufferAttribute => new THREE.BufferAttribute(a, size, true);
const people = new Map<number, Promise<Body>>();
export function loadPerson(k: number): Promise<Body> {
  let q = people.get(k); if (q) return q;
  q = (async () => {
    const [S, buf, im] = await Promise.all([loadShared(), bytes(`/3d/cast/${k}.bin`), picture(`/3d/cast/${k}.webp`)]), { info, a } = unpack<PersonInfo>(buf), n = S.head, na = a.ap.length / 3, RINGS = 11, SEG = 22, ne = 2 * (1 + RINGS * SEG), all = n + na + ne;
    const pos = new Float32Array(all * 3), nor = new Int8Array(all * 4), inf = new Uint8Array(all * 4), uv = new Uint16Array(all * 2), bi = new Uint8Array(all * 4), bw = new Uint8Array(all * 4), idx: number[] = [];
    for (let i = 0; i < n * 3; i++) pos[i] = a.hp[i] / 16000; for (let i = 0; i < na * 3; i++) pos[n * 3 + i] = a.ap[i] / 16000;
    for (let i = 0; i < n; i++) { for (let j = 0; j < 3; j++) nor[i * 4 + j] = a.hn[i * 3 + j]; const [h, ne2, c] = S.a.kind[i] === 0 || S.a.kind[i] === 3 ? headBones(S.a.mean[i * 3] / S.info.meanStep * 100, S.a.mean[i * 3 + 1] / S.info.meanStep * 100, S.a.mean[i * 3 + 2] / S.info.meanStep * 100) : [1, 0, 0], w = [h, ne2, c].map((v) => Math.round(v * 255)); w[0] += 255 - w[0] - w[1] - w[2]; bi.set([BI.head, BI.neck, BI.chest, 0], i * 4); bw.set([w[0], w[1], w[2], 0], i * 4); }
    for (let i = 0; i < na; i++) for (let j = 0; j < 3; j++) nor[(n + i) * 4 + j] = a.an[i * 3 + j];
    inf.set(a.hi as Uint8Array); inf.set(a.ai as Uint8Array, n * 4); uv.set(S.a.uv as Uint16Array); uv.set(a.auv as Uint16Array, n * 2); bi.set(a.ab as Uint8Array, n * 4); bw.set(a.aw as Uint8Array, n * 4);
    // skin that lies under the clothes for good is left out
    const few: number[] = [], tall = (v: number) => (S.a.mean[v * 3 + 1] / S.info.meanStep) * 100, /** above, below: only triangles that reach over / stay under this height of the average head */ show = (t: ArrayLike<number>, o: number, to: number[], above = NaN, below = NaN) => { for (let i = 0; i < t.length; i += 3) { const [x, y, z] = [t[i] + o, t[i + 1] + o, t[i + 2] + o]; if (inf[x * 4 + 3] & inf[y * 4 + 3] & inf[z * 4 + 3]) continue; if (!Number.isNaN(above) && Math.max(tall(x), tall(y), tall(z)) < above) continue; if (!Number.isNaN(below) && Math.max(tall(x), tall(y), tall(z)) > below) continue; to.push(x, y, z); } }; for (const k of ['skin', 'gums', 'teeth']) { show(S.a[`i_${k}`], 0, idx); show(S.a[`l_${k}`], 0, few, -9.4); } /* neck and shoulders stay complete in the lighter net too: coarse ones would come through the collar */ show(S.a.i_skin, 0, few, NaN, -8.2); show(a.aidx, n, idx); show(a.al, n, few); const upTo = idx.length;
    // the front of the two eyeballs
    let at = n + na; info.eyes.forEach(([x, y, z, r], e) => { const s = at, put = (d: number[]) => { pos.set([x + d[0] * r, y + d[1] * r, z + d[2] * r], at * 3); nor.set(d.map((v) => Math.round(v * 127)), at * 4); inf.set([4, 255, 0, 0], at * 4); bi[at * 4] = BI[e ? 'eyeR' : 'eyeL']; bw[at * 4] = 255; at++; }; put([0, 0, 1]); for (let i = 1; i <= RINGS; i++) for (let j = 0; j < SEG; j++) { const t = (i / RINGS) ** 1.1 * 1.75, f = (j / SEG) * Math.PI * 2; put([Math.sin(t) * Math.cos(f), Math.sin(t) * Math.sin(f), Math.cos(t)]); } for (let j = 0; j < SEG; j++) { idx.push(s, s + 1 + j, s + 1 + ((j + 1) % SEG)); for (let i = 1; i < RINGS; i++) { const c = s + 1 + (i - 1) * SEG, d = c + SEG, k2 = (j + 1) % SEG; idx.push(c + j, d + j, d + k2, c + j, d + k2, c + k2); } } });
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(nor, 4), 3, 0, true)); g.setAttribute('aInfo', new THREE.BufferAttribute(inf, 4, true)); g.setAttribute('aUv', new THREE.BufferAttribute(uv, 2, true)); g.setAttribute('skinIndex', new THREE.BufferAttribute(bi, 4)); g.setAttribute('skinWeight', new THREE.BufferAttribute(bw, 4, true)); for (let i = upTo; i < idx.length; i++) few.push(idx[i]); nets(g, idx, few, all > 65535); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 1.4);
    return { info, marks: marksOf(S, pos), skin: keep(g), hair: keep(hairOf(S, info, a, pos, nor)), dress: keep(dressOf(a)), map: keep(texture(im)) };
  })(); q.catch(() => people.delete(k)); people.set(k, q); return q;
}
function marksOf(S: SharedHead, pos: Float32Array): Body['marks'] {
  const m = S.a.mean, k = 100 / S.info.meanStep, at = (i: number) => new THREE.Vector3(pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]); let chin = 0, brow = 0, low = 1e9, out = -1e9;
  for (let i = 0; i < S.head; i++) { if (S.a.kind[i]) continue; const x = m[i * 3] * k, y = m[i * 3 + 1] * k, z = m[i * 3 + 2] * k; if (Math.abs(x) > 0.6 || z < 6) continue; if (y > -9 && y < -4 && y < low) { low = y; chin = i; } if (y > 5 && y < 6.5 && z > out) { out = z; brow = i; } }
  return { chin: at(chin), brow: at(brow) };
}
/** The same locks with half as many bends. Every bend is two triangles between two pairs of points; a lock ends where the next pair does not follow. */
function fewer(k: ArrayLike<number>): number[] {
  const o: number[] = []; for (let s = 0, e = 0; s < k.length; s = e) { e = s + 6; while (e < k.length && k[e] === k[e - 5]) e += 6; const first = k[s], last = (e - s) / 6; for (let a = 0; a < last;) { const b = Math.min(last, last - a === 3 ? a + 1 : a + 2), p = first + a * 2, q = first + b * 2; o.push(p, q, p + 1, p + 1, q, q + 1); a = b; } } return o;
}
/** Hair, beard and brows as flat locks, and the lashes, which are part of the head. */
function hairOf(S: SharedHead, info: PersonInfo, a: Pack<PersonInfo>['a'], headPos: Float32Array, headNor: Int8Array): THREE.BufferGeometry {
  const lash = S.a.i_lash, less = S.a.l_lash, at = new Map<number, number>(); for (const v of lash) if (!at.has(v)) at.set(v, at.size); const nk = a.kp.length / 3, nl = at.size, n = nk + nl, pos = new Float32Array(n * 3), nor = new Int8Array(n * 4), tan = new Int8Array(n * 4), f = new Uint8Array(n * 4), uv = new Uint16Array(n * 2), bind = new Uint16Array(n), bi = new Uint8Array(n * 4), bw = new Uint8Array(n * 4), idx = new Uint32Array(a.ki.length + lash.length);
  for (let i = 0; i < nk; i++) { for (let j = 0; j < 3; j++) { pos[i * 3 + j] = a.kp[i * 3 + j] / 16000; nor[i * 4 + j] = a.kn[i * 3 + j]; tan[i * 4 + j] = a.kt[i * 3 + j]; } }
  f.set(a.kf as Uint8Array); uv.set(a.kuv as Uint16Array); bind.set(a.kb as Uint16Array); idx.set(a.ki as Uint16Array);
  const h = info.joints.head, cm = (i: number, j: number) => (pos[i * 3 + j] - h[j]) * 100, k = S.info.meanStep;
  for (let i = 0; i < nk; i++) { const b = bind[i], w = b < 65000 ? headBones((S.a.mean[b * 3] / k) * 100, (S.a.mean[b * 3 + 1] / k) * 100, (S.a.mean[b * 3 + 2] / k) * 100) : headBones(cm(i, 0), cm(i, 1), cm(i, 2)), q = w.map((v) => Math.round(v * 255)); q[0] += 255 - q[0] - q[1] - q[2]; bi.set([BI.head, BI.neck, BI.chest, 0], i * 4); bw.set([q[0], q[1], q[2], 0], i * 4); }
  // lashes: their direction comes from the way the picture lies on them
  for (const [v, k2] of at) { const i = nk + k2; for (let j = 0; j < 3; j++) { pos[i * 3 + j] = headPos[v * 3 + j]; nor[i * 4 + j] = headNor[v * 4 + j]; } uv[i * 2] = S.a.uv[v * 2]; uv[i * 2 + 1] = S.a.uv[v * 2 + 1]; f.set([150, 60, 128, 0], i * 4); bind[i] = v; bi[i * 4] = BI.head; bw[i * 4] = 255; }
  const T = new Float32Array(nl * 3); for (let t = 0; t < lash.length; t += 3) { const [x, y, z] = [0, 1, 2].map((j) => nk + at.get(lash[t + j])!), u1 = uv[y * 2] - uv[x * 2], u2 = uv[z * 2] - uv[x * 2], v1 = uv[y * 2 + 1] - uv[x * 2 + 1], v2 = uv[z * 2 + 1] - uv[x * 2 + 1], D = u1 * v2 - u2 * v1, s = D < 0 ? -1 : 1; idx.set([x, y, z], a.ki.length + t); for (let j = 0; j < 3; j++) { const d = (u1 * (pos[z * 3 + j] - pos[x * 3 + j]) - u2 * (pos[y * 3 + j] - pos[x * 3 + j])) * s; for (const q of [x, y, z]) T[(q - nk) * 3 + j] += d; } }
  for (let i = 0; i < nl; i++) { const l = Math.hypot(T[i * 3], T[i * 3 + 1], T[i * 3 + 2]) || 1; for (let j = 0; j < 3; j++) tan[(nk + i) * 4 + j] = Math.round((T[i * 3 + j] / l) * 127); }
  const g = new THREE.BufferGeometry(), put = (name: string, d: Int8Array | Uint8Array, size: number, step: number) => g.setAttribute(name, step === size ? bytesOf(d, n, size) : new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(d, step), size, 0, true));
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); put('normal', nor, 3, 4); put('aT', tan, 3, 4); put('aF', f, 4, 4); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2, true)); g.setAttribute('aBind', new THREE.BufferAttribute(bind, 1)); g.setAttribute('skinIndex', new THREE.BufferAttribute(bi, 4)); put('skinWeight', bw, 4, 4); nets(g, idx, [...fewer(a.ki), ...Array.from(less, (v) => nk + at.get(v)!)], n > 65535); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 1.4, 0), 1); return g;
}
/** Everything the person wears. */
function dressOf(a: Pack<PersonInfo>['a']): THREE.BufferGeometry { const n = a.cp.length / 3, g = new THREE.BufferGeometry(), nor = new Int8Array(n * 4); for (let i = 0; i < n; i++) for (let j = 0; j < 3; j++) nor[i * 4 + j] = a.cn[i * 3 + j]; g.setAttribute('position', new THREE.BufferAttribute(Float32Array.from(a.cp, (v) => v / 16000), 3)); g.setAttribute('normal', new THREE.InterleavedBufferAttribute(new THREE.InterleavedBuffer(nor, 4), 3, 0, true)); g.setAttribute('aU', new THREE.BufferAttribute(Float32Array.from(a.cu, (v) => v / 100), 2)); g.setAttribute('aE', new THREE.BufferAttribute(a.ce as Uint8Array, 4, true)); g.setAttribute('skinIndex', new THREE.BufferAttribute(a.cb as Uint8Array, 4)); g.setAttribute('skinWeight', new THREE.BufferAttribute(a.cw as Uint8Array, 4, true)); nets(g, a.ci, a.cl, n > 65535); g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.9, 0), 1.4); return g; }
export function skeleton(info: PersonInfo): { bones: Record<string, THREE.Bone>; list: THREE.Bone[]; bind: Record<string, THREE.Vector3> } {
  const bones: Record<string, THREE.Bone> = {}, bind: Record<string, THREE.Vector3> = {}, list = BONES.map(([name, parent]) => { const b = new THREE.Bone(); b.name = name; bind[name] = new THREE.Vector3(...info.joints[name]); b.position.copy(bind[name]); if (parent) { b.position.sub(bind[parent]); bones[parent].add(b); } bones[name] = b; return b; }); return { bones, list, bind };
}
/** The expression of one face: names and amounts go in, the strongest ones reach the graphics card. */
export class Mimic {
  readonly face: Face = newFace(); private names: Map<string, number>; private now = new Map<number, number>();
  constructor(S: SharedHead) { this.names = new Map(S.info.ex.map((e, i) => [e, i])); }
  set(name: string, v: number): void { const both = !this.names.has(name); for (const n of both ? [name + '_L', name + '_R'] : [name]) { const i = this.names.get(n); if (i === undefined) throw new Error(`No expression ${name}`); this.now.set(i, v); } }
  send(): void { const l = [...this.now].filter(([, v]) => Math.abs(v) > 0.004).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])).slice(0, SLOTS); this.face.amounts.fill(0); l.forEach(([i, v], k) => { this.face.ids[k] = i; this.face.amounts[k] = v; }); }
}
export const skinOf = (S: SharedHead, b: Body, m: Mimic, patch: Patch): THREE.MeshStandardMaterial => skinMaterial(S, m.face, { map: b.map, age: b.info.age, iris: b.info.iris.map((c) => new THREE.Color(c)) as [THREE.Color, THREE.Color], hands: S.hands, tone: new THREE.Color().setRGB(b.info.tone[0] / 255, b.info.tone[1] / 255, b.info.tone[2] / 255, THREE.SRGBColorSpace) }, patch);
export const hairOn = (S: SharedHead, b: Body, m: Mimic, patch: Patch, soft: boolean, alone = false): THREE.MeshStandardMaterial => hairMaterial(S, m.face, { colour: new THREE.Color(b.info.hair.colour) }, patch, soft, alone);
export function dressMat(look: number, b: Body, patch: Patch): THREE.MeshStandardMaterial { const L = LOOK_LIST[look], own = b.info.dress.colours, top = new THREE.Color(L.shirt); return clothMaterial({ colours: KINDS.map((k) => (own[k] ? new THREE.Color(own[k]) : k === 'cloth' || k === 'rib' || k === 'lining' ? top.clone().multiplyScalar(k === 'rib' ? 0.9 : 1) : new THREE.Color('#444'))), second: new THREE.Color(L.second), pattern: L.pattern, weave: b.info.dress.weave, kind: b.info.dress.kind, hat: b.info.dress.hat ?? '', pocket: b.info.dress.pocket ?? [0, 0, 0, 0], placket: b.info.dress.placket ?? 0 }, patch); }
/** Puts one more layer (skin, hair, clothes) on the same bones. */
export function layer(g: THREE.BufferGeometry, m: THREE.Material, sk: THREE.Skeleton, shade?: THREE.Material): THREE.SkinnedMesh { const q = new THREE.SkinnedMesh(g, m); q.bind(sk, new THREE.Matrix4()); q.castShadow = q.receiveShadow = true; q.frustumCulled = false; if (shade) q.customDepthMaterial = shade; return q; }
export { shadowMaterial };
