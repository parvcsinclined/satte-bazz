// One person at the table: skin, hair and clothes on one skeleton, and everything that makes them look alive:
// breathing, blinking, looking around, the expression of the face, and the gestures of the game.
import * as THREE from 'three';
import { LOOK_LIST } from '../../../shared/looks.ts';
import type { Patch } from './flesh.ts';
import { dressMat, hairOn, layer, loadPerson, loadShared, Mimic, shadowMaterial, skinOf, type Body, type Nets, type SharedHead } from './people.ts';
import { BI, fist, hand, restHand, Rig, stance, TABLE_H, V, type Hand, type Stance } from './pose.ts';
export { SEAT_H, TABLE_H } from './pose.ts';

type V3 = THREE.Vector3;
const damp = (a: number, b: number, k: number, dt: number) => a + (b - a) * (1 - Math.exp(-k * dt));
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v)), mix = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const wobble = (t: number, s: number) => Math.sin(t + s * 7.1) * 0.5 + Math.sin(t * 2.17 + s * 3.3) * 0.3 + Math.sin(t * 0.41 + s) * 0.2;

export type Gesture = 'bet' | 'check' | 'fold' | 'allin' | 'win' | 'lose' | 'wave' | 'laugh' | 'thumb' | 'shock' | 'namaste';
const LENGTH: Record<Gesture, number> = { bet: 1.15, check: 0.8, fold: 0.95, allin: 1.7, win: 2.6, lose: 2.4, wave: 1.8, laugh: 2.2, thumb: 2, shock: 1.8, namaste: 2.1 };

/** Follows its goal like something with weight: it speeds up, slows down, and does not swing over. */
class Soft {
  readonly x: Float64Array; private v: Float64Array;
  constructor(from: number[]) { this.x = Float64Array.from(from); this.v = new Float64Array(from.length); }
  go(to: ArrayLike<number>, w: number, dt: number): void { const e = Math.exp(-w * dt); for (let i = 0; i < this.x.length; i++) { const d = this.x[i] - to[i], k = this.v[i] + w * d; this.x[i] = to[i] + (d + k * dt) * e; this.v[i] = (this.v[i] - k * w * dt) * e; } }
}
const nums = (h: Hand): number[] => [h.at.x, h.at.y, h.at.z, h.palm.x, h.palm.y, h.palm.z, h.fingers.x, h.fingers.y, h.fingers.z, ...h.curl, h.open, h.fan, h.fist ?? 0];
const back = (x: Float64Array, h: Hand): void => { h.at.set(x[0], x[1], x[2]); h.palm.set(x[3], x[4], x[5]); h.fingers.set(x[6], x[7], x[8]); for (let i = 0; i < 5; i++) h.curl[i] = x[9 + i]; h.open = x[14]; h.fan = x[15]; h.fist = x[16]; };
/** Mouth shapes of speech, one after the other. */
const SOUNDS: Record<string, number>[] = [{ jawOpen: 0.30, mouthLowerDown: 0.25 }, { mouthFunnel: 0.45, jawOpen: 0.16 }, { mouthPucker: 0.5, jawOpen: 0.05 }, { mouthStretch: 0.35, jawOpen: 0.13 }, { mouthPress: 0.3 }, { jawOpen: 0.18, mouthUpperUp: 0.25 }, { mouthRollLower: 0.35, jawOpen: 0.06 }];
/** Faces while making up their mind. */
const THOUGHTS: Record<string, number>[] = [{ mouthPress: 0.45, browDown: 0.35, eyeSquint: 0.2 }, { mouthLeft: 0.35, mouthPucker: 0.25, browDown: 0.2, browOuterUp_L: 0.4 }, { mouthRollLower: 0.4, browInnerUp: 0.3, eyeSquint: 0.15 }, { mouthPucker: 0.35, mouthShrugLower: 0.2, browDown: 0.3 }];
const eyes = V(), tmp = V();

export class Avatar {
  /** Lets the room add its light to the people. */
  static patch: Patch = null;
  /** Fewer hairs and no soft hair ends, for phones and small graphics chips. */
  static low = false;
  /** Shadows from the complete people instead of the lighter net: for portraits. */
  static fine = false;
  readonly root = new THREE.Group();
  readonly look: number;
  /** where this person looks, in world space. null = around */
  gaze: V3 | null = null;
  /** looking at their own cards */
  peeking = false;
  /** their turn to act */
  thinking = false;
  hasCards = false;
  asleep = false;
  /** How much further away than usual the table is, m: they lean in and reach further. */
  reach = 0;
  talk = 0;
  smile = 0.2;
  private rig: Rig; private mimic: Mimic; private layers: THREE.SkinnedMesh[]; private skeleton: THREE.Skeleton;
  private pose: Stance = stance();
  private seed: number; private t: number; private skew: number;
  private gesture: Gesture | null = null; private gt = 0;
  private body = new Soft([0.1, 0, 0, 0, 0.08, 0]); private L: Soft; private R: Soft; private sight = new Soft([0, 0]);
  /** what they look at now, in their own space, and how long until they notice something new */
  private seen: V3 | null = null; private wait = -1; private head: number; private dart = { next: 0, x: 0, y: 0 };
  private blink = { at: 1 + Math.random() * 3, t: 9, twice: false };
  private face = new Map<string, number>(); private grin = 0.2; private sound = { next: 0, k: 0, size: 1 }; private thought = 0; private tic = { next: 4 + Math.random() * 8, end: 0, k: 0 };
  /** how each hand lies on the table: 0 flat, 1 on its edge, loosely closed */
  private lie = [0, 0]; private shift = 6 + Math.random() * 9;
  private chin: V3;

  static async load(look: number): Promise<Avatar> { const [S, b] = await Promise.all([loadShared(), loadPerson(look)]); return new Avatar(look, S, b); }

  constructor(look: number, S: SharedHead, b: Body) {
    this.look = look; this.seed = look * 1.7 + Math.random() * 5; this.t = Math.random() * 20; this.skew = (Math.random() - 0.5) * 0.3; this.head = 4.6 + Math.random() * 2.2; this.thought = look % THOUGHTS.length; this.lie = [this.roll(), this.roll()];
    this.rig = new Rig(b.info.joints, LOOK_LIST[look].scale); this.mimic = new Mimic(S);
    this.skeleton = new THREE.Skeleton(this.rig.list, this.rig.bind.map((p) => new THREE.Matrix4().makeTranslation(-p.x, -p.y, -p.z)));
    const f = this.mimic.face, p = Avatar.patch, skin = layer(b.skin, skinOf(S, b, this.mimic, p), this.skeleton, shadowMaterial(S, f, false)), hair = layer(b.hair, hairOn(S, b, this.mimic, p, false, Avatar.low), this.skeleton, shadowMaterial(S, f, true)), dress = layer(b.dress, dressMat(look, b, p), this.skeleton);
    this.layers = [skin, dress, hair]; if (!Avatar.low) { const soft = layer(b.hair, hairOn(S, b, this.mimic, p, true), this.skeleton); soft.castShadow = false; soft.renderOrder = 1; this.layers.push(soft); }
    for (const m of this.layers) { m.boundingSphere = new THREE.Sphere(V(0, 0.72, 0.12), 0.98); m.frustumCulled = true; const g = m.geometry, n = g.userData as Nets, show = Avatar.low ? n.light : n.full, shade = Avatar.fine ? n.full : n.light; g.setDrawRange(...show); m.onBeforeShadow = () => g.setDrawRange(...shade); m.onAfterShadow = () => g.setDrawRange(...show); }
    this.root.add(this.rig.holder, ...this.layers);
    this.chin = b.marks.chin.clone().sub(this.rig.bind[BI.head]).multiplyScalar(this.rig.scale);
    this.L = new Soft(nums(this.rest(1))); this.R = new Soft(nums(this.rest(-1))); this.rig.pose(this.pose);
    this.update(0.001);
  }

  play(g: Gesture): void { this.gesture = g; this.gt = 0; }

  private roll(): number { const r = Math.random(); return r < 0.45 ? r * 0.3 : 0.55 + r * 0.45; }
  /** A place on the head right now, in the space of the person. */
  private onHead(p: V3, dx = 0, dy = 0, dz = 0): V3 { return V(p.x + dx, p.y + dy, p.z + dz).applyQuaternion(this.rig.Q[BI.head]).add(this.rig.P[BI.head]); }
  private rest(s: 1 | -1): Hand {
    const w = wobble(this.t * 0.35, this.seed + s) * 0.012, k = this.lie[s > 0 ? 0 : 1], h = restHand(s, w); if (k < 0.02) return h;
    const c = 0.16 + 0.05 * wobble(this.t * 0.5, this.seed + s * 2); h.at.y -= 0.005 * k; h.palm.lerp(V(-s * 0.80, -0.58, 0.06), k); h.fingers.lerp(V(-s * 0.42, -0.03, 0.90), k); h.curl = h.curl.map((v, i) => mix(v, [0.30, 0.42, 0.55, 0.66, 0.74][i] + c, k)); return h;
  }
  private cardPose(s: number): Hand { return hand(V(s * 0.092, TABLE_H + 0.052, 0.415), V(-s * 0.72, -0.68, 0), V(-s * 0.36, -0.10, 0.92), [0.30, 0.45, 0.52, 0.58, 0.62], 0.25); }

  update(dt: number): void {
    dt = Math.min(dt, 0.1); this.t += dt; const t = this.t, s = this.seed, both = (f: (q: 1 | -1) => Hand) => { L = f(1); R = f(-1); };
    let lean = 0.10 + 0.02 * wobble(t * 0.3, s) + (this.thinking ? 0.06 : 0), roll = 0.02 * wobble(t * 0.27, s + 3), twist = 0.05 * wobble(t * 0.21, s + 5), tilt = 0.03 * wobble(t * 0.2, s + 9), puff = 0;
    let L = this.rest(1), R = this.rest(-1), headDown = 0.08, smile = this.smile, brow = 0, open = 0, shake = 0, quick = 6.5, wide = 0; const want: Record<string, number> = {}, put = (n: string, v: number) => { want[n] = (want[n] ?? 0) + v; };
    if ((this.shift -= dt) < 0) { this.shift = 7 + Math.random() * 14; this.lie[Math.random() < 0.5 ? 0 : 1] = this.roll(); if (Math.random() < 0.4) this.thought = Math.floor(Math.random() * THOUGHTS.length); }

    if (this.peeking && this.hasCards) { both((q) => this.cardPose(q)); lean += 0.12; headDown = 0.42; }
    else if (this.thinking) {
      // a hand at the chin while making up their mind, or fingers that drum on the table
      const k = wobble(t * 0.25, s + 11); if (k > 0.02) { const c = this.onHead(this.chin, -0.030, -0.088, 0.030); R = hand(c, V(0.42, 0.30, -0.86), V(0.16, 0.97, -0.10), [0.35, 0.42, 1.05, 1.25, 1.35], 0.35); lean += 0.03; tilt -= 0.05; }
      else if (k < -0.25) { const h = restHand(-1); h.curl = h.curl.map((v, i) => v + 0.10 + (i ? 0.22 * Math.max(0, Math.sin(t * 9 - i * 0.9)) : 0)); R = h; }
      for (const [n, v] of Object.entries(THOUGHTS[this.thought])) put(n, v); smile *= 0.3;
    }

    const g = this.gesture;
    if (g) {
      this.gt += dt; const x = this.gt, back = smooth(LENGTH[g] - 0.45, LENGTH[g], x), k = smooth(0, 0.34, x) * (1 - back), stay = x < LENGTH[g] - 0.35; quick = 13;
      if (g === 'bet') { if (stay) R = hand(V(-0.10, TABLE_H + 0.054 + 0.06 * Math.sin(Math.min(x / 0.5, 1) * Math.PI), 0.40 + 0.20 * k), V(0, -1, 0.1), V(0.12, -0.15, 1), 0.65 - 0.45 * smooth(0.4, 0.6, x), 0.2); lean += 0.16 * k; headDown += 0.10 * k; }
      else if (g === 'check') { const knock = Math.max(0, Math.sin((x - 0.12) * 17)) * (x > 0.12 && x < 0.5 ? 1 : 0); if (stay) R = fist(V(-0.15, TABLE_H + 0.058 + 0.045 * knock, 0.46), V(0, -1, 0), V(0.25, -0.30, 0.9)); quick = 20; }
      else if (g === 'fold') { if (stay) R = hand(V(-0.02, TABLE_H + 0.046, 0.42 + 0.17 * k), V(0, -1, 0.2), V(0.2, -0.03, 1), 0.2); lean += 0.08 * k; headDown = 0.3; smile = -0.3; twist -= 0.06 * k; }
      else if (g === 'allin') { if (stay) both((q) => hand(V(q * 0.14, TABLE_H + 0.055, 0.38 + 0.24 * k), V(-q * 0.5, -0.4, 0.75), V(-q * 0.35, 0.35, 0.85), 0.25, 0.3, 0.4)); lean += 0.26 * k; brow = 0.8; smile = 0.5; put('jawForward', 0.3 * k); }
      else if (g === 'win') {
        const cheer = smooth(0, 0.35, x) * (1 - smooth(1.15, 1.5, x)), rake = smooth(1.3, 1.7, x) * (1 - back), pump = 0.05 * Math.sin(x * 13) * cheer;
        if (cheer > 0.4) both((q) => fist(V(q * 0.30, 1.22 + pump, 0.25), V(-q * 0.86, 0, 0.5), V(q * 0.12, 1, 0.06))); else if (x > 1.1 && stay) both((q) => hand(V(q * 0.20, TABLE_H + 0.055, 0.40 + 0.18 * rake), V(-q * 0.8, -0.3, -0.3), V(-q * 0.35, -0.08, 0.9), 0.35, 0.2));
        lean += 0.18 * rake - 0.12 * cheer; smile = 1; brow = 0.7; open = 0.55 * cheer; headDown = -0.05;
      }
      else if (g === 'lose') { headDown = 0.35 * k; roll += 0.05 * k; shake = 0.22 * Math.sin(x * 6) * k; smile = -0.6; brow = -0.3; lean -= 0.1 * k; put('mouthPress', 0.4 * k); put('eyeBlink', 0.35 * k); }
      else if (g === 'wave') { if (stay) R = hand(V(-0.36 + 0.05 * Math.sin(x * 11) * k, 1.30, 0.22), V(0, 0, 1), V(-0.12 + 0.25 * Math.sin(x * 11), 1, 0), 0.08, 0.35, 0.8); smile = 0.8; brow = 0.4; }
      else if (g === 'thumb') { if (stay) R = { ...fist(V(-0.17, 1.05, 0.38), V(0.97, 0, -0.2), V(0.2, -0.05, 0.97)), open: 0.85 }; R.curl[0] = -0.15; smile = 0.7; brow = 0.3; }
      else if (g === 'namaste') { if (stay) both((q) => hand(V(q * 0.016, 0.930, 0.262), V(-q, 0, 0), V(0, 0.96, 0.28), 0, 0)); headDown = 0.30 * k; lean += 0.05 * k; smile = 0.7; put('eyeBlink', 0.5 * k); }
      else if (g === 'laugh') { const ha = Math.sin(x * 24); lean += 0.02 * ha * k - 0.10 * k; puff = 0.05 * ha * k; headDown = -0.18 * k + 0.03 * ha * k; smile = 1; open = (0.45 + 0.20 * ha) * k; brow = 0.35; put('eyeSquint', 0.6 * k); }
      else if (g === 'shock') { if (stay) both((q) => hand(this.onHead(this.chin, q * 0.092, -0.098, 0.006), V(-q * 0.93, 0.05, -0.32), V(-q * 0.08, 0.98, -0.14), 0.18, 0.4, 0.4)); open = 0.75 * k; brow = 1.2; wide = k; smile = 0; lean -= 0.08 * k; }
      if (x >= LENGTH[g]) this.gesture = null;
    }
    if (this.asleep) { L = this.rest(1); R = this.rest(-1); headDown = 0.55; lean = 0.16; smile = 0; tilt = 0.12; }
    if (this.reach) { lean += this.reach; for (const h of [L, R]) h.at.z += this.reach * (1 - smooth(TABLE_H + 0.10, TABLE_H + 0.35, h.at.y)); }

    // ---- what to look at: they notice something new after a moment, first with the eyes, then with the head, a little with the shoulders
    let ly = 0.35 * wobble(t * 0.16, s + 7), lp = headDown, bold = false;
    if (this.gaze && !this.asleep && !(this.peeking && this.hasCards)) {
      const p = this.root.worldToLocal(tmp.copy(this.gaze)); if (!this.seen) this.seen = p.clone(); else if (this.seen.distanceToSquared(p) < 0.05) { this.seen.copy(p); this.wait = -1; } else { if (this.wait < 0) this.wait = 0.04 + Math.random() * 0.30; if ((this.wait -= dt) <= 0) { this.seen.copy(p); this.wait = -1; if (Math.random() < 0.6 && this.blink.t > 1) this.blink.t = 0; } }
      eyes.copy(this.rig.P[BI.eyeL]).add(this.rig.P[BI.eyeR]).multiplyScalar(0.5); const d = p.copy(this.seen).sub(eyes); ly = clamp(Math.atan2(d.x, d.z), -1.45, 1.45); lp = clamp(-Math.atan2(d.y, Math.hypot(d.x, d.z)), -0.45, 0.7); bold = true;
    } else this.seen = null;
    if (t > this.dart.next) { this.dart.next = t + 0.35 + Math.random() * (bold ? 1.6 : 1.1); const a = bold ? 0.030 : 0.10; this.dart.x = (Math.random() - 0.5) * 2 * a; this.dart.y = (Math.random() - 0.5) * 1.4 * a; }
    const hy = clamp(ly * (bold ? 0.88 : 0.75), -1.12, 1.12), hp = bold ? lp * 0.80 + headDown * 0.35 : headDown; twist += 0.15 * hy;
    this.body.go([lean, twist, roll, hy, hp, tilt + 0.05 * hy], this.head, dt); const B = this.body.x, p = this.pose;
    this.sight.go([clamp(ly - B[3] - shake + this.dart.x, -0.62, 0.62), clamp(lp - B[4] + this.dart.y, -0.38, 0.45)], 38, dt); if (this.peeking || g === 'fold') this.sight.x[1] = Math.max(this.sight.x[1], 0.12);
    p.lean = B[0]; p.twist = B[1]; p.roll = B[2]; p.yaw = B[3] + shake; p.pitch = B[4]; p.tilt = B[5]; p.eyeYaw = this.sight.x[0]; p.eyePitch = this.sight.x[1]; p.breathe = 0.011 * Math.sin(t * 1.45 + s) + puff;
    this.L.go(nums(L), quick, dt); this.R.go(nums(R), quick, dt); back(this.L.x, p.L); back(this.R.x, p.R); this.rig.pose(p);

    // ---- the face
    this.grin = damp(this.grin, smile, 5, dt); const up = Math.max(0, this.grin), dn = Math.max(0, -this.grin), big = smooth(0.6, 1, up);
    put('mouthSmile_L', 0.78 * up * (1 + this.skew)); put('mouthSmile_R', 0.78 * up * (1 - this.skew)); put('cheekSquint', 0.62 * up); put('eyeSquint', 0.34 * up); put('mouthDimple', 0.15 * up); put('mouthUpperUp', 0.28 * big); put('jawOpen', 0.05 * big);
    put('mouthFrown', 0.6 * dn); put('mouthShrugLower', 0.3 * dn); put('browInnerUp', 0.4 * dn);
    if (brow > 0) { put('browOuterUp', 0.6 * brow); put('browInnerUp', 0.5 * brow); } else put('browDown', -0.8 * brow);
    if (wide) { put('eyeWide', 0.8 * wide); put('mouthFunnel', 0.35 * wide); }
    put('jawOpen', 0.62 * open); put('mouthLowerDown', 0.25 * open);
    this.talk = Math.max(0, this.talk - dt); if (this.talk > 0) { if (t > this.sound.next) { this.sound.next = t + 0.07 + Math.random() * 0.10; this.sound.k = Math.floor(Math.random() * SOUNDS.length); this.sound.size = 0.55 + Math.random() * 0.6; } for (const [n, v] of Object.entries(SOUNDS[this.sound.k])) put(n, v * this.sound.size); put('browInnerUp', 0.12 * Math.max(0, Math.sin(t * 3))); }
    // now and then a small movement of brows, lips or nose
    if (t > this.tic.next) { this.tic.next = t + 5 + Math.random() * 11; this.tic.end = t + 0.35 + Math.random() * 0.9; this.tic.k = Math.floor(Math.random() * 5); } if (t < this.tic.end && !g) { const k = 0.5; if (this.tic.k === 0) put('browOuterUp', k * 0.7); else if (this.tic.k === 1) put('mouthPress', k); else if (this.tic.k === 2) put('noseSneer', k * 0.5); else if (this.tic.k === 3) put('mouthRollLower', k * 0.7); else put('browDown', k * 0.6); }
    for (const n of Object.keys(want)) if (!this.face.has(n)) this.face.set(n, 0); const fast = this.talk > 0 || g === 'laugh' ? 20 : 9; for (const [n, v] of this.face) { const q = damp(v, want[n] ?? 0, /^(jaw|mouth)/.test(n) ? fast : 9, dt); this.face.set(n, q); this.mimic.set(n, q); }
    // lids: they blink, and they go along when the eyes look up or down
    const b = this.blink; b.t += dt; if (!this.asleep && (b.at -= dt) < 0) { b.t = 0; b.twice = Math.random() < 0.15; b.at = b.twice ? 0.28 : 1.8 + Math.random() * 4.2; } const down = clamp(p.eyePitch / 0.5), above = clamp(-p.eyePitch / 0.4), shut = this.asleep ? 1 : b.t < 0.07 ? smooth(0, 0.07, b.t) : b.t < 0.1 ? 1 : 1 - smooth(0.1, 0.27, b.t), lid = clamp(Math.max(shut, this.face.get('eyeBlink') ?? 0) * (1 - 0.45 * down));
    const awake = this.asleep ? 0 : 0.30 * (1 - lid) * (1 - 0.5 * down); this.mimic.set('eyeWide', (this.face.get('eyeWide') ?? 0) * (1 - lid) + awake); this.mimic.set('eyeBlink', lid); this.mimic.set('eyeLookDown', down); this.mimic.set('eyeLookUp', above * 0.8); this.mimic.send(); const f = this.mimic.face; f.look.set(p.eyeYaw, p.eyePitch, 0, 0); f.lids.set(mix(0.24, -0.30, lid) - 0.42 * down * (1 - lid) + 0.24 * above + 0.12 * wide + 0.10 * awake, -0.35 + 0.10 * up, 0, 0);
  }

  set visible(v: boolean) { for (const m of this.layers) m.visible = v; }

  /** where the head is, in the room */
  headAt(out = V()): V3 { this.root.updateWorldMatrix(true, false); return this.root.localToWorld(out.copy(this.rig.P[BI.head])); }
  dispose(): void { for (const m of this.layers) { (m.material as THREE.Material).dispose(); m.customDepthMaterial?.dispose(); } this.skeleton.dispose(); this.root.removeFromParent(); }
}
