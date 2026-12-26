// Where the bones of a sitting person go: back, head, arms that reach for a point, every finger, legs.
// Nothing is drawn here. The workshop for the clothes (tools/models/clothes.mjs) uses the same file, so that folds fit the way people sit.
import * as THREE from 'three';

/** Height of the seat and of the table top, metres. */
export const SEAT_H = 0.46, TABLE_H = 0.76;
const SIDES = ['L', 'R'] as const;
export const BONES: [string, string | null][] = [['pelvis', null], ['spine', 'pelvis'], ['chest', 'spine'], ['neck', 'chest'], ['head', 'neck'], ['eyeL', 'head'], ['eyeR', 'head'], ...SIDES.flatMap((s) => [['clav' + s, 'chest'], ['uarm' + s, 'clav' + s], ['farm' + s, 'uarm' + s], ['wrist' + s, 'farm' + s], ['hand' + s, 'farm' + s], ...[1, 2, 3, 4, 5].flatMap((d) => [1, 2, 3].map((k) => [`f${d}${k}${s}`, k === 1 ? 'hand' + s : `f${d}${k - 1}${s}`]))] as [string, string][]), ...SIDES.flatMap((s) => [['thigh' + s, 'pelvis'], ['shin' + s, 'thigh' + s], ['foot' + s, 'shin' + s], ['toe' + s, 'foot' + s]] as [string, string][])];
export const BI: Record<string, number> = Object.fromEntries(BONES.map((b, i) => [b[0], i]));

type V3 = THREE.Vector3; type Q = THREE.Quaternion;
export const V = (x = 0, y = 0, z = 0): V3 => new THREE.Vector3(x, y, z);
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v)), mix = (a: number, b: number, t: number) => a + (b - a) * t, smooth = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };

/** One hand: where the wrist is, where palm and fingers point (in the space of the person: x their left, z forward), and how far
 *  the fingers are bent: one number for all, or thumb to little finger. `open`: thumb spread away, `fan`: fingers spread. */
export interface Hand { at: V3; palm: V3; fingers: V3; curl: number[]; open: number; fan: number; fist?: number }
export interface Stance { lean: number; slouch: number; twist: number; roll: number; breathe: number; yaw: number; pitch: number; tilt: number; eyeYaw: number; eyePitch: number; L: Hand; R: Hand; feet: number }
export const curls = (all: number, thumb = all): number[] => [thumb, all * 0.86, all * 0.95, all * 1.04, all * 1.14];
export const hand = (at: V3, palm: V3, fingers: V3, curl: number | number[], open = 0, fan = 0): Hand => ({ at, palm, fingers, curl: typeof curl === 'number' ? curls(curl) : curl, open, fan });
/** A closed hand: the fingers rolled in, the thumb over them. */
export const fist = (at: V3, palm: V3, fingers: V3): Hand => ({ at, palm, fingers, curl: [0, 1.55, 1.55, 1.6, 1.6], open: -1, fan: 0, fist: 1 });
/** Both hands on the table, relaxed. */
export const restHand = (s: number, drift = 0): Hand => hand(V(s * (0.175 + drift), TABLE_H + 0.041, 0.395 + drift), V(-s * 0.16, -1, 0.05), V(-s * 0.55, 0.035, 0.83), [0.20, 0.13, 0.15, 0.18, 0.22], 0.1);
export const stance = (): Stance => ({ lean: 0.1, slouch: 1, twist: 0, roll: 0, breathe: 0, yaw: 0, pitch: 0.08, tilt: 0, eyeYaw: 0, eyePitch: 0, L: restHand(1), R: restHand(-1), feet: 0.05 });

/** How a finger bends for 1, joint by joint, and the angles of a closed fist. */
const BEND = [0.80, 1.05, 0.62], FIST = [1.24, 1.34, 0.42];
/** The thumb over a fist, joint by joint: in front of the palm, inside its plane, bent, turned around itself. Worked out so that it lies across the first two fingers. */
const OVER = [[0.19, 0.75, 0, -0.16], [0, -0.24, 0.47, -0.41], [0, 0, 1.06, 0]];
const X = V(), Y = V(), Z = V(), m4 = new THREE.Matrix4(), t1 = V(), t2 = V(), t3 = V(), t4 = V(), t5 = V(), q1 = new THREE.Quaternion(), q2 = new THREE.Quaternion(), e1 = new THREE.Euler();
/** The turn that brings x to a, with b in the plane of y. */
const basis = (out: Q, a: V3, b: V3): Q => { X.copy(a).normalize(); Z.crossVectors(X, b).normalize(); Y.crossVectors(Z, X); return out.setFromRotationMatrix(m4.makeBasis(X, Y, Z)); };
interface Arm { l1: number; l2: number; up: Q; fore: Q; foreAxis: V3; hand: Q; fingers: { bone: number; axis: V3; fan: V3; tight: V3; shut: number }[]; thumb: { bone: number; bend: V3; out: V3; wide: V3; own: V3; roll: V3 }[]; dir: V3; palm: V3 }
interface Leg { l1: number; l2: number; th: Q; sh: Q; ft: Q }

export class Rig {
  /** holds the bones; its size is the size of the person */
  readonly holder = new THREE.Group(); readonly bones: Record<string, THREE.Bone> = {}; readonly list: THREE.Bone[]; readonly bind: V3[];
  /** place and turn of every bone in the space of the person, after pose() */
  readonly P: V3[]; readonly Q: Q[]; readonly scale: number; readonly sit: number;
  private off: V3[]; private parent: number[]; private arms: Arm[]; private legs: Leg[];
  constructor(joints: Record<string, [number, number, number]>, scale = 1, sit = SEAT_H + 0.095) {
    this.scale = scale; this.sit = sit; this.bind = BONES.map(([n]) => V(...joints[n])); this.parent = BONES.map(([, p]) => (p ? BI[p] : -1)); this.off = this.bind.map((b, i) => (this.parent[i] < 0 ? V() : b.clone().sub(this.bind[this.parent[i]]).multiplyScalar(scale)));
    this.P = BONES.map(() => V()); this.Q = BONES.map(() => new THREE.Quaternion());
    this.list = BONES.map(([name, p], i) => { const b = new THREE.Bone(); b.name = name; b.position.copy(this.bind[i]); if (p) { b.position.sub(this.bind[BI[p]]); this.bones[p].add(b); } this.bones[name] = b; return b; }); this.holder.add(this.list[0]); this.holder.scale.setScalar(scale);
    const at = (n: string) => this.bind[BI[n]], d = (a: string, b: string) => at(b).clone().sub(at(a));
    this.arms = SIDES.map((k, i) => {
      const s = i ? -1 : 1, up = d('uarm' + k, 'farm' + k), fo = d('farm' + k, 'hand' + k), hinge = up.clone().cross(fo).normalize(), dir = d('hand' + k, 'f31' + k), palm = d('hand' + k, 'f21' + k).cross(d('hand' + k, 'f51' + k)).normalize(); if (palm.dot(V(-s * 0.79, -0.61, 0)) < 0) palm.negate(); dir.normalize();
      const across = d('f21' + k, 'f51' + k).normalize(), pad = dir.clone().multiplyScalar(0.10).addScaledVector(palm, 0.22).addScaledVector(across, 0.97), // where the soft side of the thumb looks
        fingers: Arm['fingers'] = [], thumb: Arm['thumb'] = [];
      for (let f = 2; f <= 5; f++) for (let j = 1; j <= 3; j++) { const a = j < 3 ? d(`f${f}${j}${k}`, `f${f}${j + 1}${k}`) : d(`f${f}2${k}`, `f${f}3${k}`); { const fan = palm.clone().multiplyScalar(s), flat = a.clone().addScaledVector(palm, -a.dot(palm)).normalize(), first = j === 1; fingers.push({ bone: BI[`f${f}${j}${k}`], axis: a.clone().cross(palm).normalize(), fan, tight: (first ? dir.clone().cross(palm) : a.clone().cross(palm)).normalize(), shut: first ? Math.atan2(flat.clone().cross(dir).dot(fan), flat.dot(dir)) : 0 }); const g = fingers[fingers.length - 1]; g.shut += Math.sign(g.shut) * [0.26, 0, 0.10, 0.28][f - 2] * (first ? 1 : 0); } }
      for (let j = 1; j <= 3; j++) { const a = (j < 3 ? d(`f1${j}${k}`, `f1${j + 1}${k}`) : d('f12' + k, 'f13' + k)).normalize(), to = across.clone().multiplyScalar(0.8).addScaledVector(palm, 0.6); to.addScaledVector(a, -to.dot(a)).normalize(); thumb.push({ bone: BI[`f1${j}${k}`], bend: a.clone().cross(to).normalize(), out: a.clone().cross(palm).normalize(), wide: across.clone().cross(a).normalize(), own: a.clone(), roll: a.clone().cross(pad).normalize() }); }
      return { l1: up.length() * scale, l2: fo.length() * scale, up: basis(new THREE.Quaternion(), up, hinge).invert(), fore: basis(new THREE.Quaternion(), fo, hinge).invert(), foreAxis: fo.clone().normalize(), hand: basis(new THREE.Quaternion(), dir, palm).invert(), fingers, thumb, dir, palm };
    });
    this.legs = SIDES.map((k) => { const th = d('thigh' + k, 'shin' + k), sh = d('shin' + k, 'foot' + k), z = V(0, 0, 1); return { l1: th.length() * scale, l2: sh.length() * scale, th: basis(new THREE.Quaternion(), th, z).invert(), sh: basis(new THREE.Quaternion(), sh, z).invert(), ft: basis(new THREE.Quaternion(), V(0, -1, 0), z).invert() }; });
  }
  /** sets the turn of one bone relative to its parent, and works out where it then is */
  private set(i: number, local?: Q): void { const p = this.parent[i], b = this.list[i]; if (local) b.quaternion.copy(local); if (p < 0) { this.Q[i].copy(b.quaternion); return; } this.P[i].copy(this.off[i]).applyQuaternion(this.Q[p]).add(this.P[p]); this.Q[i].copy(this.Q[p]).multiply(b.quaternion); }
  /** the same for a turn in the space of the person */
  private turn(i: number, want: Q): void { const p = this.parent[i]; this.list[i].quaternion.copy(q2.copy(this.Q[p]).invert().multiply(want)); this.set(i); }
  private euler(i: number, x: number, y: number, z: number): void { this.set(i, q1.setFromEuler(e1.set(x, y, z, 'YXZ'))); }

  pose(p: Stance): void {
    const pel = this.list[0], k = p.slouch; this.P[0].set(0, this.sit, -0.012 * k); pel.position.set(0, this.bind[0].y, 0); this.holder.position.set(0, this.sit - this.bind[0].y * this.scale, -0.012 * k);
    this.euler(0, p.lean * 0.35 - 0.05 - 0.13 * k, 0, 0); this.euler(BI.spine, p.lean * 0.45 + 0.05 + 0.13 * k, p.twist * 0.5, p.roll * 0.5); this.euler(BI.chest, p.lean * 0.35 + 0.10 * k + p.breathe * 0.35, p.twist * 0.5, p.roll * 0.5);
    const down = p.pitch - p.lean * 1.15 - 0.10 * k; this.euler(BI.neck, down * 0.45, (p.yaw - p.twist) * 0.42, p.tilt * 0.4 - p.roll * 0.4); this.euler(BI.head, down * 0.55, (p.yaw - p.twist) * 0.58, p.tilt * 0.6 - p.roll * 0.4);
    for (const e of [BI.eyeL, BI.eyeR]) this.euler(e, p.eyePitch, p.eyeYaw, 0);
    this.arm(0, p.L, p.breathe); this.arm(1, p.R, p.breathe); this.leg(0, p.feet); this.leg(1, -p.feet);
  }
  private arm(i: 0 | 1, h: Hand, breathe: number): void {
    const k = SIDES[i], s = i ? -1 : 1, A = this.arms[i], cl = BI['clav' + k], ua = BI['uarm' + k], fa = BI['farm' + k], wr = BI['wrist' + k], ha = BI['hand' + k];
    // the shoulder follows when the hand goes up or far away; close to the face the elbow points forward and down (near)
    this.set(cl, q1.identity()); this.set(ua, q1.identity()); const far = t1.copy(h.at).sub(this.P[ua]).length() / (A.l1 + A.l2), rise = smooth(1.02, 1.45, h.at.y), ahead = smooth(0.80, 1.05, far) * smooth(0, 0.3, h.at.z - this.P[ua].z);
    this.euler(cl, 0, -s * 0.24 * ahead, s * (0.30 * rise + 0.05 * ahead - 0.07 + breathe * 0.5)); this.set(ua, q1.identity());
    const from = this.P[ua], d = t1.copy(h.at).sub(from), l = clamp(d.length(), 0.1, (A.l1 + A.l2) * 0.997); d.normalize(); const near = smooth(0.80, 0.52, far) * smooth(0.93, 1.06, h.at.y), px = s * (0.62 - 0.25 * rise) * (1 - 0.35 * near), pz = -0.42 + 1.25 * near, pole = t2.set(px, -0.85, pz).addScaledVector(d, -(px * d.x - 0.85 * d.y + pz * d.z)).normalize(), x = (A.l1 * A.l1 - A.l2 * A.l2 + l * l) / (2 * l), y = Math.sqrt(Math.max(0, A.l1 * A.l1 - x * x));
    const up = t3.copy(d).multiplyScalar(x).addScaledVector(pole, y), fo = t4.copy(d).multiplyScalar(l - x).addScaledVector(pole, -y), hinge = t5.crossVectors(pole, d);
    this.turn(ua, basis(q1, up, hinge).multiply(A.up)); this.turn(fa, basis(q1, fo, hinge).multiply(A.fore)); this.turn(ha, basis(q1, h.fingers, h.palm).multiply(A.hand));
    // the forearm twists along its length instead of all at the wrist
    const q = this.list[ha].quaternion, a = A.foreAxis, w = q.x * a.x + q.y * a.y + q.z * a.z, ang = 2 * Math.atan2(w, q.w), tw = ang > Math.PI ? ang - 2 * Math.PI : ang < -Math.PI ? ang + 2 * Math.PI : ang; this.set(wr, q1.setFromAxisAngle(a, tw * 0.62));
    // fingers: bent by one number each. A fist is more than that: they come together, stand in front of the palm, go back, and the tips lie on it.
    const shut = clamp(h.fist ?? 0);
    for (let f = 0; f < 4; f++) for (let j = 0; j < 3; j++) { const g = A.fingers[f * 3 + j], c = h.curl[f + 1]; if (shut < 0.001) q1.setFromAxisAngle(g.axis, c * BEND[j]); else q1.setFromAxisAngle(t5.copy(g.axis).lerp(g.tight, shut).normalize(), mix(c * BEND[j], FIST[j], shut)); if (!j) { if (shut) q1.multiply(q2.setFromAxisAngle(g.fan, g.shut * shut)); q1.premultiply(q2.setFromAxisAngle(g.fan, (f - 1.35) * (0.10 * h.fan - 0.045 * Math.max(0, c)) * (1 - shut))); } this.set(g.bone, q1); }
    // the thumb: bent over the palm; spread away from the fingers (open > 0, shared by its two lower joints, so that the skin between stays smooth); or laid over the fist (open < 0)
    const wide = Math.max(0, h.open), over = Math.max(0, -h.open);
    for (let j = 0; j < 3; j++) {
      const g = A.thumb[j]; q1.setFromAxisAngle(g.bend, h.curl[0] * [0.42, 0.55, 0.75][j]); if (wide && j < 2) q1.premultiply(q2.setFromAxisAngle(g.wide, wide * [0.55, 0.40][j])).premultiply(q2.setFromAxisAngle(g.out, wide * [-0.18, 0][j]));
      if (over) { const o = OVER[j]; q1.premultiply(q2.setFromAxisAngle(g.own, -s * over * o[3])).premultiply(q2.setFromAxisAngle(A.palm, -s * over * o[1])).premultiply(j ? q2.setFromAxisAngle(g.roll, over * o[2]) : q2.setFromAxisAngle(A.dir, -s * over * o[0])); } this.set(g.bone, q1);
    }
  }
  private leg(i: 0 | 1, step: number): void {
    const k = SIDES[i], s = i ? -1 : 1, L = this.legs[i], th = BI['thigh' + k], sh = BI['shin' + k], ft = BI['foot' + k]; this.set(th, q1.identity());
    const from = this.P[th], d = t1.set(s * 0.145, this.bind[ft].y * this.scale + 0.014, 0.40 + step).sub(from), l = clamp(d.length(), 0.1, (L.l1 + L.l2) * 0.998); d.normalize(); const pole = t2.set(s * 0.20, 1, 0.35); pole.addScaledVector(d, -pole.dot(d)).normalize(); const x = (L.l1 * L.l1 - L.l2 * L.l2 + l * l) / (2 * l), y = Math.sqrt(Math.max(0, L.l1 * L.l1 - x * x));
    this.turn(th, basis(q1, t3.copy(d).multiplyScalar(x).addScaledVector(pole, y), t5.set(0, 1, 0.6)).multiply(L.th)); this.turn(sh, basis(q1, t4.copy(d).multiplyScalar(l - x).addScaledVector(pole, -y), t5.set(0, 0.2, 1)).multiply(L.sh)); this.turn(ft, basis(q1, t3.set(0, -1, 0), t5.set(s * 0.22, 0, 1)).multiply(L.ft)); this.set(BI['toe' + k], q1.identity());
  }
  /** Matrix that moves points of the unposed body (metres) into the pose, for the workshop. */
  matrix(i: number, out = new THREE.Matrix4()): THREE.Matrix4 { return out.compose(this.P[i], this.Q[i], t1.setScalar(this.scale)).multiply(new THREE.Matrix4().makeTranslation(-this.bind[i].x, -this.bind[i].y, -this.bind[i].z)); }
}
