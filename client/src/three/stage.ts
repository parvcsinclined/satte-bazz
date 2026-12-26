// The 3D view. It only reads the state of the game and shows it, so it can come and go at any moment.
import * as THREE from 'three';
import type { ChatMsg, GameEvent, RoomState, SeatView, View } from '../../../shared/protocol.ts';
import { onChat, onEvent, state } from '../store.ts';
import { Avatar, TABLE_H, type Gesture } from './avatar.ts';
import { releasePeople } from './people.ts';
import { bytes, json } from './bytes.ts';
import { ACTIONS, note, type StageApi } from './interactions.ts';
import { light, lit, roomMaterial, litPerson } from './lit.ts';
import { DRAWINGS, glowPicture, nightPicture, screenPicture } from './pictures.ts';
import { CARD_W, Card3, Pile, cardMaterial, clearTweens, dealerButton, ease, releasePieces, runTweens, tween } from './pieces.ts';
import { LAMP, lampAt, lampTo } from './lamp.ts';
import { ROOM as C } from './room.config.ts';
import { winOf } from '../ui/winner.ts';
import { buildRoom, type Hot, Mesher } from './room.ts';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z), RAD = Math.PI / 180, /** How far the eyes open: tube on, only fairy lights, everything off (moonlight from the window). */ BRIGHT = 15.5, DIM = 11.5, NIGHT = 260;
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v)), damp = (a: number, b: number, k: number, dt: number) => a + (b - a) * (1 - Math.exp(-k * dt));
Avatar.patch = litPerson as never;

interface LightFile { n: [number, number, number]; floor: [number, number]; sets: number; hw: number; d: number; h: number }
type ThingHead = Record<string, [number, number, number]>;
let files: Promise<{ head: ThingHead; things: ArrayBuffer; info: LightFile; light: ArrayBuffer }> | null = null;
const load = () => (files ??= (async () => { const [head, things, info, li] = await Promise.all([json<ThingHead>('/3d/things.json'), bytes('/3d/things.bin'), json<LightFile>('/3d/light.json'), bytes('/3d/light.bin')]); return { head, things, info, light: li }; })().catch((e) => { files = null; throw e; }));

class Things {
  private head: ThingHead; private buf: ArrayBuffer; private cache = new Map<string, THREE.BufferGeometry>();
  constructor(head: ThingHead, buf: ArrayBuffer) { this.head = head; this.buf = buf; }
  get(name: string, tint = '#ffffff'): THREE.BufferGeometry {
    const key = name + tint, old = this.cache.get(key); if (old) return old; const h = this.head[name]; if (!h) throw new Error(`There is no model called "${name}"`);
    let [at, nv, ni] = h; const take = <T>(K: new (b: ArrayBuffer, o: number, l: number) => T, n: number, s: number): T => { const a = new K(this.buf, at, n); at += n * s; return a; };
    const pos = take(Int16Array, nv * 3, 2), uv = take(Int16Array, nv * 2, 2), nor = take(Int8Array, nv * 4, 1), col = take(Uint8Array, nv * 4, 1), ext = take(Uint8Array, nv * 4, 1), idx = take(Uint16Array, ni, 2), g = new THREE.BufferGeometry(), t = new THREE.Color(tint), c = new THREE.Color(), cc = new Float32Array(nv * 3), kk = new Float32Array(nv * 2), n3 = new Float32Array(nv * 3);
    for (let i = 0; i < nv; i++) { c.setRGB(col[i * 4] / 255, col[i * 4 + 1] / 255, col[i * 4 + 2] / 255, THREE.SRGBColorSpace); if (ext[i * 4 + 1]) c.multiply(t); const ao = col[i * 4 + 3] / 255; cc.set([c.r * ao, c.g * ao, c.b * ao], i * 3); const k = ext[i * 4]; kk[i * 2] = k; kk[i * 2 + 1] = ext[i * 4 + 2] ? ext[i * 4 + 2] / 255 : [0.7, 0.3, 0.4, 0.45, 0.4, 0.3, 0.38][k] ?? 0.8; for (let j = 0; j < 3; j++) n3[i * 3 + j] = nor[i * 4 + j] / 127; }
    g.setAttribute('position', new THREE.BufferAttribute(Float32Array.from(pos, (v) => v / 15000), 3)); g.setAttribute('normal', new THREE.BufferAttribute(n3, 3)); g.setAttribute('aCol', new THREE.BufferAttribute(cc, 3)); g.setAttribute('aUv', new THREE.BufferAttribute(Float32Array.from(uv, (v) => v / 5000), 2)); g.setAttribute('aKind', new THREE.BufferAttribute(kk, 2)); g.setIndex(new THREE.BufferAttribute(idx, 1)); this.cache.set(key, g); return g;
  }
  /** Adds a model to the one big mesh of the room. */
  into(M: Mesher, name: string, m: THREE.Matrix4, tint?: string): void { const g = this.get(name, tint), P = g.getAttribute('position'), N = g.getAttribute('normal'), A = g.getAttribute('aCol'), U = g.getAttribute('aUv'), K = g.getAttribute('aKind'), s = M.p.length / 3, nm = new THREE.Matrix3().getNormalMatrix(m), v = V(), w = V(); for (let i = 0; i < P.count; i++) { v.fromBufferAttribute(P as THREE.BufferAttribute, i).applyMatrix4(m); w.fromBufferAttribute(N as THREE.BufferAttribute, i).applyMatrix3(nm).normalize(); M.p.push(v.x, v.y, v.z); M.n.push(w.x, w.y, w.z); M.c.push(A.getX(i), A.getY(i), A.getZ(i)); M.u.push(U.getX(i), U.getY(i)); M.k.push(K.getX(i), K.getY(i)); } for (let i = 0; i < g.index!.count; i++) M.i.push(s + g.index!.getX(i)); }
}

interface Player { id: string; look: number; seat: number; av: Avatar | null; cards: Card3[]; stack: Pile; bet: Pile; peekAt: number }
interface Place { root: THREE.Vector3; yaw: number; /** How much further away than usual the edge of the table is, m. */ reach: number; f: THREE.Vector3; r: THREE.Vector3; at: (fwd: number, right?: number, up?: number) => THREE.Vector3 }
const onTable = (x: number, z: number): boolean => { const t = C.table, r = t.width / 2; return Math.hypot(x - t.x, Math.max(0, Math.abs(z - t.z) - (t.length / 2 - r))) < r; };
const PLACES: Place[] = C.seats.map((s) => { const yaw = s.ry * RAD, root = V(s.x, 0, s.z), f = V(Math.sin(yaw), 0, Math.cos(yaw)), r = V(-f.z, 0, f.x); let edge = 0; while (edge < 0.4 && !onTable(s.x + f.x * edge, s.z + f.z * edge)) edge += 0.004; const reach = clamp(edge - 0.262, 0, 0.09); return { root, yaw, f, r, reach, at: (a, b = 0, y = 0) => root.clone().addScaledVector(f, a + reach).addScaledVector(r, b).setY(TABLE_H + y) }; });

export type CameraMode = 'seat' | 'room';
export class Stage implements StageApi {
  readonly el: HTMLElement; readonly canvas: HTMLCanvasElement;
  private gl: THREE.WebGLRenderer; private scene = new THREE.Scene(); private cam = new THREE.PerspectiveCamera(60, 1, 0.03, 40); private lamp = new THREE.SpotLight(0xf6f8ff, 0, 0, LAMP.angle, LAMP.penumbra, 2);
  private hot: Hot[] = []; private sets: Uint16Array[] = []; private info!: LightFile; private vol: THREE.Data3DTexture[] = []; private floorTex!: THREE.DataTexture; private floorSets!: Uint16Array;
  private mix = [0, 0, 1]; private gain = BRIGHT; private eye = 1; private exposure = 1.12; private room: RoomState = { tube: true, fairy: true, fan: true }; private flick = 0; private fan = new THREE.Group(); private fanSpeed = 6; private tube!: THREE.Mesh; private tubeGlow!: THREE.Sprite; private bulbs!: THREE.InstancedMesh; private bulbGlow!: THREE.Points; private staticMesh!: THREE.Mesh; private pm!: THREE.PMREMGenerator; private env: THREE.WebGLRenderTarget | null = null; private envDirty = 0;
  private players = new Map<string, Player>(); private board: Card3[] = []; private pot = new Pile(false, 5); private button = dealerButton(); private buttonAt = -1; private cardMat!: THREE.MeshStandardMaterial; private handNo = -1; private first = true;
  private view: View | null = null; private own: number[] | null = null; private off: (() => void)[] = []; private raf = 0; private last = 0; private dead = false; private ro: ResizeObserver;
  private yaw = 0; private pitch = 0; private ty = 0; private tp = 0; private zoom = 1; private touched = 0; private at = V(-0.5, 1.6, 4.4); private look = V(-0.5, 0.9, 1.8); private orbit = { a: 2.7, h: 0.62, d: 2.9 }; private pointers = new Map<number, { x: number; y: number }>(); private moved = 0; private camReady = false;
  mode: CameraMode = 'seat'; private ratio = 1; private slow = 0; private fast = 0; private low: boolean; private phone: boolean; private boardYaw = 0;
  onFrame: ((s: Stage) => void) | null = null; onHover: ((label: string | null) => void) | null = null; onLost: (() => void) | null = null;

  constructor(el: HTMLElement) {
    this.el = el; const q = state().prefs.quality, phone = matchMedia('(pointer: coarse)').matches; this.phone = phone; this.low = q === 'low' || (q === 'auto' && phone && (navigator.hardwareConcurrency ?? 4) <= 4); Avatar.low = this.low || phone;
    this.gl = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' }); this.canvas = this.gl.domElement; this.canvas.className = 'gl'; el.append(this.canvas);
    this.ratio = Math.min(devicePixelRatio, this.low ? 1.25 : q === 'high' ? 2 : phone ? 1.75 : 2); this.gl.toneMapping = THREE.ACESFilmicToneMapping; this.gl.toneMappingExposure = this.exposure; this.gl.shadowMap.enabled = true; this.gl.shadowMap.type = THREE.PCFShadowMap; this.scene.background = new THREE.Color(0x05070b);
    this.ro = new ResizeObserver(() => this.resize()); this.ro.observe(el); this.input();
  }

  async init(): Promise<void> {
    const v = state().view; await Promise.all([document.fonts.load("700 40px 'Geist Variable'"), document.fonts.load("600 40px 'Geist Mono Variable'")]).catch(() => {});
    const [f] = await Promise.all([load(), ...(v?.seats ?? []).map((s) => Avatar.load(s.look))]); if (this.dead) return;
    this.lights(f.info, f.light); this.furnish(new Things(f.head, f.things));
    if (v) { this.sync(v, state().cards); this.apply(v.room, true); }
    // People have to sit down before the first picture.
    await Promise.all([...this.players.values()].map((p) => this.person(p))); if (this.dead) return;
    this.resize(); this.camera(0, true); this.reflections(); await this.gl.compileAsync(this.scene, this.cam); if (this.dead) return;
    this.off.push(onEvent((e, w) => this.event(e, w)), onChat((m) => this.chat(m)));
    this.last = performance.now(); this.frame(this.last);
  }

  // ------------------------------------------------------------------ light
  private lights(i: LightFile, buf: ArrayBuffer): void {
    this.info = i; const n = i.n[0] * i.n[1] * i.n[2], all = new Uint16Array(buf), per = 12;
    // stored per point: set, colour, (base, x, y, z). Rearranged into three textures of four numbers.
    for (let s = 0; s < i.sets; s++) { const o = new Uint16Array(n * per); for (let p = 0; p < n; p++) { const q = p * 36 + s * 12, w = p * per; for (let c = 0; c < 3; c++) { o[w + c] = all[q + c * 4]; o[w + 3 + c] = all[q + c * 4 + 1]; o[w + 6 + c] = all[q + c * 4 + 2]; o[w + 9 + c] = all[q + c * 4 + 3]; } } this.sets.push(o); }
    this.floorSets = all.subarray(n * 36); this.vol = [0, 1, 2].map(() => { const t = new THREE.Data3DTexture(new Uint16Array(n * 4), i.n[0], i.n[1], i.n[2]); t.format = THREE.RGBAFormat; t.type = THREE.HalfFloatType; t.minFilter = t.magFilter = THREE.LinearFilter; return t; });
    this.floorTex = new THREE.DataTexture(new Uint16Array(i.floor[0] * i.floor[1] * 4), i.floor[0], i.floor[1], THREE.RGBAFormat, THREE.HalfFloatType); this.floorTex.minFilter = this.floorTex.magFilter = THREE.LinearFilter;
    light.uL0.value = this.vol[0]; light.uL1.value = this.vol[1]; light.uL2.value = this.vol[2]; light.uFloor.value = this.floorTex; light.uLo.value.set(-i.hw, 0, 0); light.uSize.value.set(i.hw * 2, i.h, i.d); light.uTable.value.set((C.table.length - C.table.width) / 2, C.table.width / 2);
    const m = this.lamp; m.castShadow = true; m.shadow.mapSize.set(this.low ? 1024 : 2048, this.low ? 1024 : 2048); m.shadow.camera.near = 0.25; m.shadow.camera.far = 7; m.shadow.bias = -0.0006; m.shadow.normalBias = 0.018; m.shadow.radius = 3.5; this.scene.add(m, m.target);
  }
  /** Adds up the light sets that are switched on. */
  private blend(): void {
    const from = THREE.DataUtils.fromHalfFloat, to = THREE.DataUtils.toHalfFloat, [a, b, c] = this.mix, dark = a < 0.02, night = dark && b < 0.02, fb = dark ? b : b * 0.10, /* the eye gets used to warm light */ wb = dark ? [0.80, 1.02, 1.55] : [1, 1, 1], T = this.vol.map((t) => t.image.data as unknown as Uint16Array), n = T[0].length / 4;
    for (let p = 0; p < n; p++) for (let k = 0; k < 12; k++) { const i = p * 12 + k; T[k >> 2][p * 4 + (k & 3)] = to(from(this.sets[0][i]) * a + from(this.sets[1][i]) * fb * wb[k % 3] + from(this.sets[2][i]) * c); }
    const F = this.floorTex.image.data as unknown as Uint16Array, S = this.floorSets; for (let p = 0; p < F.length / 4; p++) for (let k = 0; k < 3; k++) F[p * 4 + k] = to(from(S[p * 9 + k]) * a + from(S[p * 9 + 3 + k]) * fb * wb[k] + from(S[p * 9 + 6 + k]) * c);
    for (const t of this.vol) t.needsUpdate = true; this.floorTex.needsUpdate = true;
    // With the tube off, the fairy lights take over the shadows and the eyes get used to the dark.
    const m = this.lamp, gain = night ? NIGHT : dark ? DIM : BRIGHT; this.eye = clamp((this.gain * this.eye) / gain, 0.22, 1.35); this.gain = gain; if (night) { m.color.set('#86a6ea'); m.position.set(C.window.x + 0.25, 2.1, C.size.d - 0.12); m.target.position.set(C.table.x + 0.1, 0.7, C.table.z); m.intensity = 16; } else if (dark) { m.color.set('#ffcf96'); m.position.set(-0.6, 2.42, C.study.z - 0.1); m.target.position.set(-0.55, 0.7, 1.6); m.intensity = 0.13 * gain * b; } else { m.color.set('#f6f8ff'); m.position.set(...lampAt(C, this.info.hw)); m.target.position.set(...lampTo(C)); m.intensity = LAMP.share * gain * a; }
    light.uGain.value = gain; light.uSpec.value = 1;
    (this.tube.material as THREE.MeshBasicMaterial).color.setRGB(0.10 + 2.6 * a, 0.11 + 2.65 * a, 0.12 + 2.75 * a); this.tubeGlow.visible = a > 0.05; (this.tubeGlow.material as THREE.SpriteMaterial).opacity = 0.20 * a;
    (this.bulbs.material as THREE.MeshBasicMaterial).color.setRGB(0.25 + 2.6 * b, 0.18 + 1.7 * b, 0.10 + 0.7 * b); this.bulbGlow.visible = b > 0; this.envDirty = 2;
  }
  private apply(r: RoomState, now = false): void { const was = this.room; this.room = r; if (now || was.tube !== r.tube || was.fairy !== r.fairy) { this.mix[1] = +r.fairy; if (now || !r.tube) { this.mix[0] = +r.tube; this.flick = 0; } else if (!was.tube) this.flick = 0.9; this.blend(); if (now) { this.eye = 1; this.gl.toneMappingExposure = this.exposure; } } }
  private reflections(): void {
    const seen: THREE.Object3D[] = []; this.scene.traverse((o) => { if (o.visible && o.userData.moving) { seen.push(o); o.visible = false; } }); this.scene.environment = null;
    const rt = new THREE.WebGLCubeRenderTarget(128, { type: THREE.HalfFloatType }), cc = new THREE.CubeCamera(0.05, 20, rt); cc.position.set(-0.5, 1.35, 2.0); this.scene.add(cc); const tm = this.gl.toneMapping; this.gl.toneMapping = THREE.NoToneMapping; cc.update(this.gl, this.scene); this.gl.toneMapping = tm; this.scene.remove(cc);
    const e = this.pm.fromCubemap(rt.texture); this.env?.dispose(); this.env = e; this.scene.environment = e.texture; this.scene.environmentIntensity = 0.85; rt.dispose(); for (const o of seen) o.visible = true;
  }

  // ------------------------------------------------------------------ the room
  private furnish(T: Things): void {
    const B = buildRoom(C, TABLE_H), M = B.mesh, hw = B.hw, mat = roomMaterial(), put = (n: string, x: number, y: number, z: number, ry: number, c?: string, s?: THREE.Vector3) => T.into(M, n, new THREE.Matrix4().compose(V(x, y, z), new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), ry), s ?? V(1, 1, 1)), c); this.pm = new THREE.PMREMGenerator(this.gl); this.hot = B.hot;
    for (const b of C.beds) { const y = 0.302, c = b.z + 0.46; put('matt', hw - 0.045, y, c, -Math.PI / 2); if (b.sheet === 'patchwork') put('sheet', hw - 0.043, y, c, -Math.PI / 2); else if (b.sheet) put('sheet2', hw - 0.043, y, c, -Math.PI / 2, b.sheet); put(b.sheet === 'patchwork' ? 'pilp' : 'pil', hw - 0.285, y + 0.115, c, -Math.PI / 2 + 0.08, b.pillow); if (b.folded) put('fold', hw - 0.78, y + 0.128, c + 0.10, -Math.PI / 2 + 0.05, b.folded); }
    for (const s of [-1, 1]) put('curt', C.window.x + s * (C.window.w / 2 - 0.05), 0.13, B.dz - 0.085, 0, C.colours.curtain, V(1, 2.32, 1));
    put('lever', C.roomDoor.x + 0.40, 1.02, 0.022, 0); put('lever', B.bath + 0.62 - 0.33, 1.02, C.study.z - 0.002, Math.PI);
    for (const t of C.things) { put(t.m, t.x, t.y, t.z, t.ry * RAD, t.m === 'chair' ? C.colours.chair : t.c); if (t.act) { const g = T.get(t.m, t.c); g.computeBoundingBox(); const b = g.boundingBox!.clone().applyMatrix4(new THREE.Matrix4().makeRotationY(t.ry * RAD).setPosition(t.x, t.y, t.z)); this.hot.push({ id: t.act, label: ACTIONS[t.act]?.label ?? t.act, box: b }); }
      if (t.screen) { const g = new THREE.BufferGeometry(), p = (u: number, v: number) => [u, 0.014 + v * 0.9492 + 0.0045 * 0.3146, -0.112 - v * 0.3146 + 0.0045 * 0.9492]; g.setAttribute('position', new THREE.Float32BufferAttribute([...p(-0.155, 0.012), ...p(0.155, 0.012), ...p(0.155, 0.206), ...p(-0.155, 0.206)], 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2)); g.setIndex([0, 1, 2, 0, 2, 3]); const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: screenPicture(t.screen), color: 0xc8c8c8 })); m.position.set(t.x, t.y, t.z); m.rotation.y = t.ry * RAD; this.scene.add(m); } }
    // chairs around the table: one model, drawn many times
    const chairs = PLACES.filter((_, i) => C.seats[i].chair), ch = new THREE.InstancedMesh(T.get(this.low || this.phone ? 'chairb' : 'chair', C.colours.chair), mat, chairs.length); chairs.forEach((p, i) => ch.setMatrixAt(i, new THREE.Matrix4().makeRotationY(p.yaw + Math.sin(i * 5) * 0.05).setPosition(p.root.x - p.f.x * 0.02, 0, p.root.z - p.f.z * 0.02))); ch.castShadow = ch.receiveShadow = true; ch.frustumCulled = false; this.scene.add(ch);
    this.staticMesh = new THREE.Mesh(M.geometry(), mat); this.staticMesh.castShadow = this.staticMesh.receiveShadow = true; this.staticMesh.frustumCulled = false; this.scene.add(this.staticMesh);
    // lamps
    const L = C.tubeLight; this.tube = new THREE.Mesh(new THREE.CapsuleGeometry(0.013, L.length - 0.07, 4, 10), new THREE.MeshBasicMaterial()); this.tube.rotation.x = Math.PI / 2; this.tube.position.set(-hw + 0.05, L.y + 0.018, L.z); this.scene.add(this.tube);
    const glow = glowPicture(); this.tubeGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color: 0xdfe8ff, transparent: true, blending: THREE.AdditiveBlending, depthWrite: false })); this.tubeGlow.position.set(-hw + 0.09, L.y + 0.018, L.z); this.tubeGlow.scale.set(1.9, 0.75, 1); this.scene.add(this.tubeGlow);
    { const n = C.fairyLights.count, a = -hw + 0.03, b = B.bath - 0.03, pts: number[] = []; this.bulbs = new THREE.InstancedMesh(new THREE.SphereGeometry(0.011, 8, 6), new THREE.MeshBasicMaterial(), n); const wire = new THREE.CatmullRomCurve3(Array.from({ length: 81 }, (_, i) => V(a + ((b - a) * i) / 80, C.fairyLights.y - 0.05 * Math.abs(Math.sin((i / 80) * Math.PI * 5)), C.study.z - 0.012))); for (let i = 0; i < n; i++) { const p = wire.getPoint(i / (n - 1)); p.y -= 0.016; pts.push(p.x, p.y, p.z - 0.004); this.bulbs.setMatrixAt(i, new THREE.Matrix4().makeScale(1, 1.5, 1).setPosition(p)); } this.scene.add(this.bulbs, new THREE.Mesh(new THREE.TubeGeometry(wire, 120, 0.0016, 4), new THREE.MeshBasicMaterial({ color: 0x1b241c })));
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3)); this.bulbGlow = new THREE.Points(g, new THREE.PointsMaterial({ map: glow, size: 0.17, color: 0xffa94d, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false })); this.scene.add(this.bulbGlow); }
    // ceiling fan
    { const F = C.fan, body = new THREE.Mesh(T.get('fanb'), mat), blades = new THREE.Mesh(T.get('fan'), mat); body.position.set(F.x, C.size.h - 0.362, F.z); this.fan.position.copy(body.position); this.fan.add(blades); this.scene.add(body, this.fan); }
    // pictures
    for (const p of C.posters) { const make = DRAWINGS[p.draw] ?? DRAWINGS.ship, map = p.image ? new THREE.TextureLoader().load(`/media/room/${encodeURIComponent(p.image)}`, undefined, undefined, () => { m.map = make(); m.needsUpdate = true; }) : make(); map.colorSpace = THREE.SRGBColorSpace; const m = lit(new THREE.MeshStandardMaterial({ map, roughness: 0.55 })), q = new THREE.Mesh(new THREE.PlaneGeometry(p.w, p.h), m); if (p.wall === 'left') { q.position.set(-hw + 0.004, p.y, p.at); q.rotation.y = Math.PI / 2; } else if (p.wall === 'right') { q.position.set(hw - 0.004, p.y, p.at); q.rotation.y = -Math.PI / 2; } else if (p.wall === 'door') { q.position.set(p.at, p.y, 0.025); } else { q.position.set(p.at, p.y, B.dz - 0.004); q.rotation.y = Math.PI; } q.receiveShadow = true; this.scene.add(q); }
    const night = new THREE.Mesh(new THREE.PlaneGeometry(5, 5), new THREE.MeshBasicMaterial({ map: nightPicture(), color: 0x8c8c8c })); night.rotation.y = Math.PI; night.position.set(C.window.x, 1.9, C.size.d + 2.2); this.scene.add(night);
    const glass = new THREE.Mesh(new THREE.PlaneGeometry(C.window.w - 0.09, C.window.y1 - C.window.y0 - 0.09), new THREE.MeshStandardMaterial({ color: 0x0a0d12, roughness: 0.04, transparent: true, opacity: 0.22 })); glass.rotation.y = Math.PI; glass.position.set(C.window.x, (C.window.y0 + C.window.y1) / 2, B.dz + 0.07); this.scene.add(glass);
    this.cardMat = cardMaterial(state().prefs.four, Math.min(8, this.gl.capabilities.getMaxAnisotropy())); this.pot.mesh.userData.moving = true; this.button.userData.moving = true; this.button.visible = false; this.scene.add(this.pot.mesh, this.button);
  }

  // ------------------------------------------------------------------ people, cards, chips
  /** Direction in which the cards in the middle can be read: from where this viewer looks. */
  private get readYaw(): number { const s = this.view?.me.seat ?? -1; return s >= 0 && this.mode === 'seat' ? PLACES[s].yaw : Math.round(Math.atan2(this.look.x - this.at.x, this.look.z - this.at.z) / (Math.PI / 2)) * (Math.PI / 2); }
  private spot(i: number, lift = 0): THREE.Vector3 { const y = this.boardYaw, r = V(-Math.cos(y), 0, Math.sin(y)), f = V(Math.sin(y), 0, Math.cos(y)); return V(C.table.x, TABLE_H + 0.0025 + lift, C.table.z).addScaledVector(r, (i - 2) * (CARD_W + 0.010)).addScaledVector(f, 0.03); }
  private get deck(): THREE.Vector3 { return V(C.table.x, TABLE_H + 0.012, C.table.z).addScaledVector(V(Math.sin(this.boardYaw), 0, Math.cos(this.boardYaw)), 0.19); }
  private get potSpot(): THREE.Vector3 { return V(C.table.x, TABLE_H, C.table.z).addScaledVector(V(Math.sin(this.boardYaw), 0, Math.cos(this.boardYaw)), 0.155); }
  private card(id: number): Card3 { const c = new Card3(id, this.cardMat); c.mesh.userData.moving = true; this.scene.add(c.mesh); return c; }

  private async person(p: Player): Promise<void> {
    if (p.av && p.av.look === p.look) return; const look = p.look, av = await Avatar.load(look); if (this.dead || this.players.get(p.id) !== p || p.look !== look || p.av?.look === look) { av.dispose(); return; }
    p.av?.dispose(); p.av = av; const q = PLACES[p.seat]; av.root.position.copy(q.root); av.root.rotation.y = q.yaw; av.reach = q.reach; av.root.traverse((o) => { o.userData.moving = true; }); this.scene.add(av.root); this.scene.updateMatrixWorld(true); av.update(0.05);
  }
  /** Somebody sits down while the room is already there. If the figure does not arrive, it is asked for again. */
  private bring(p: Player): void { this.person(p).catch(() => setTimeout(() => { if (!this.dead && this.players.get(p.id) === p) this.bring(p); }, 5000)); }
  private remove(p: Player): void { p.av?.dispose(); for (const c of p.cards) c.mesh.removeFromParent(); p.stack.dispose(); p.bet.dispose(); this.players.delete(p.id); }

  /** Brings the table in line with the state of the game. Works from any moment, also in the middle of a hand. */
  sync(v: View, own: number[] | null): void {
    this.view = v; this.own = own; if (!this.cardMat) return; // Not furnished yet: init() does this itself as soon as the room stands.
    const win = winOf(v), h = v.hand, now = this.first, by = this.readYaw, turned = by !== this.boardYaw; this.boardYaw = by; const side = V(-Math.cos(by), 0, Math.sin(by));
    for (const p of [...this.players.values()]) { const s = v.seats.find((q) => q.id === p.id); if (!s || s.seat !== p.seat) this.remove(p); }
    if (h && h.no !== this.handNo) { this.handNo = h.no; for (const c of this.board) this.drop(c); this.board = []; for (const p of this.players.values()) { for (const c of p.cards) this.drop(c); p.cards = []; } }
    const holders = v.seats.filter((s) => s.cards), first = holders.findIndex((s) => s.seat > (h?.button ?? -1)), order = (s: SeatView) => { const i = holders.indexOf(s); return (i - Math.max(0, first) + holders.length) % holders.length; };
    for (const s of v.seats) {
      let p = this.players.get(s.id); const q = PLACES[s.seat];
      if (!p) { p = { id: s.id, look: s.look, seat: s.seat, av: null, cards: [], stack: new Pile(true), bet: new Pile(false), peekAt: 0 }; this.players.set(s.id, p); for (const m of [p.stack.mesh, p.bet.mesh]) { m.userData.moving = true; m.rotation.y = q.yaw + Math.PI; this.scene.add(m); } p.stack.mesh.position.copy(q.at(0.475, -0.19)); this.bring(p); }
      else if (p.look !== s.look) { p.look = s.look; this.bring(p); }
      p.stack.show(s.stack);
      if (s.bet > 0) { if (p.bet.amount <= 0) p.bet.mesh.position.copy(now ? q.at(0.665, 0.03) : q.at(0.475, -0.17, 0.02)); p.bet.show(s.bet); p.bet.move(q.at(0.665, 0.03), 0.38, now ? 0 : 0.28); }
      else if (p.bet.amount > 0) { const b = p.bet; b.amount = 0; b.move(this.potSpot, 0.42, 0, () => { if (b.amount === 0) b.show(-0); b.mesh.count = b.amount > 0 ? b.mesh.count : 0; }); }
      // two cards
      const show = s.cards;
      if (!show) { for (const c of p.cards) c.go(this.deck.setY(TABLE_H + 0.004), q.yaw + 2.4, false, { dur: 0.5, delay: 0.25, arc: 0.03, done: () => c.mesh.removeFromParent() }); p.cards = []; }
      else show.forEach((id, i) => {
        const mine = s.seat === v.me.seat, open = id >= 0, face = mine && own ? own[i] : id; let c = p!.cards[i], delay = 0; const fresh = !c;
        if (!c) { c = p!.cards[i] = this.card(face); if (!now) { c.place(this.deck, this.boardYaw + Math.PI, false); delay = v.phase === 'deal' ? (order(s) + i * holders.length) * 0.085 : 0; } } if (face >= 0) c.set(face);
        const big = open && s.seat !== v.me.seat, best = open && win?.of(s.seat)?.has(id), at = open ? q.at(0.585, 0, 0.003 + i * 0.0012 + (best ? 0.012 : 0)).addScaledVector(side, (i - 0.5) * (big ? 0.112 : 0.09)) : q.at(0.455, 0.07 + (i - 0.5) * 0.042, 0.002 + i * 0.0014), yaw = open ? this.boardYaw + Math.PI : q.yaw + Math.PI + (i - 0.5) * 0.20; const held = mine && this.mode === 'seat'; if (!held) c.mesh.visible = true; if (held && now) c.mesh.visible = false; if (now && fresh) c.place(at, yaw, open, big ? 1.25 : 1); else c.go(at, yaw, open, { delay, scale: big ? 1.25 : 1, arc: open ? 0.10 : 0.05, dur: open ? 0.5 : 0.4, spin: fresh ? 3 : 0, done: () => { if (s.seat === this.view?.me.seat && this.mode === 'seat') c.mesh.visible = false; } });
      });
    }
    // board
    (h?.board ?? []).forEach((id, i) => { let c = this.board[i]; const best = win?.board.has(id), at = this.spot(i, best ? 0.014 : 0); if (!c) { c = this.board[i] = this.card(id); if (now) { c.place(at, this.boardYaw + Math.PI, true); return; } c.place(this.deck, this.boardYaw + Math.PI, false); c.go(at, this.boardYaw + Math.PI, true, { dur: 0.55, delay: i < 3 ? i * 0.13 : 0, arc: 0.07 }); } else c.go(at, this.boardYaw + Math.PI, true, { dur: turned ? 0.6 : 0.3, arc: 0.01 }); });
    // It can also lie in front of an empty chair.
    const btn = h?.button ?? -1; this.button.visible = btn >= 0; if (btn >= 0 && this.buttonAt !== btn) { const to = PLACES[btn].at(0.615, 0.20, 0.004), m = this.button, from = m.position.clone(); if (now || this.buttonAt < 0) m.position.copy(to); else tween(m, 0.7, 0, (k) => m.position.lerpVectors(from, to, ease.inOut(k))); this.buttonAt = btn; } this.button.rotation.y = this.boardYaw + Math.PI;
    const pot = h ? h.pots.reduce((a, b) => a + b, 0) : 0; if (turned || now) this.pot.mesh.position.copy(this.potSpot); this.pot.mesh.rotation.y = this.boardYaw + Math.PI; if (pot !== this.pot.amount) { if (now || pot === 0 || pot < this.pot.amount) this.pot.show(pot); else setTimeout(() => { if (!this.dead && (this.view?.hand?.pots.reduce((a, b) => a + b, 0) ?? 0) === pot) this.pot.show(pot); }, 380); }
    this.apply(v.room); this.first = false;
  }
  private drop(c: Card3): void { c.go(this.deck.setY(TABLE_H + 0.003), this.boardYaw + 1.2, false, { dur: 0.4, arc: 0.02, done: () => c.mesh.removeFromParent() }); }

  private event(e: GameEvent, v: View): void {
    const who = (seat: number) => [...this.players.values()].find((p) => p.seat === seat)?.av;
    if (e.t === 'act') who(e.seat)?.play(e.allIn ? 'allin' : e.kind === 'fold' ? 'fold' : e.kind === 'check' ? 'check' : 'bet');
    else if (e.t === 'deal') for (const p of this.players.values()) p.peekAt = performance.now() + e.seats.length * 170 + 500 + Math.random() * 900;
    else if (e.t === 'win') { for (const w of e.pot.winners) { const p = new Pile(false, 4), q = PLACES[w.seat]; p.mesh.userData.moving = true; p.mesh.rotation.y = q.yaw + Math.PI; p.mesh.position.copy(this.potSpot); p.show(w.amount); this.scene.add(p.mesh); p.move(q.at(0.60, -0.10), 0.85, 0.55, () => setTimeout(() => p.dispose(), 900)); who(w.seat)?.play('win'); } if (e.pot.hand) for (const s of v.seats) if (s.cards && !e.pot.winners.some((w) => w.seat === s.seat) && Math.random() < 0.7) who(s.seat)?.play('lose'); }
  }
  private chat(m: ChatMsg): void { const a = this.players.get(m.from)?.av; if (!a) return; if (m.kind === 'msg') a.talk = Math.min(4, 0.7 + m.text.length * 0.05); else { const g: Record<string, Gesture> = { '👍': 'thumb', '😂': 'laugh', '😮': 'shock', '😭': 'lose', '🔥': 'wave', '🙏': 'namaste', '🤡': 'laugh', '💀': 'lose' }; if (g[m.text]) a.play(g[m.text]); } }
  say(text: string): void { note(text); }
  gesture(g: Gesture): void { this.players.get(this.view?.me.id ?? '')?.av?.play(g); }

  // ------------------------------------------------------------------ looking around
  private input(): void {
    const c = this.canvas, down = (e: PointerEvent) => { this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY }); this.moved = 0; c.setPointerCapture(e.pointerId); }, up = (e: PointerEvent) => { if (this.pointers.delete(e.pointerId) && this.moved < 8 && e.type === 'pointerup' && !this.pointers.size) this.pick(e, true); };
    c.addEventListener('pointerdown', down); c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up);
    c.addEventListener('pointermove', (e) => { const p = this.pointers.get(e.pointerId); if (!p) { if (e.pointerType === 'mouse') this.pick(e, false); return; } const dx = e.clientX - p.x, dy = e.clientY - p.y; if (this.pointers.size === 2) { const o = [...this.pointers].find(([id]) => id !== e.pointerId)![1], d0 = Math.hypot(p.x - o.x, p.y - o.y), d1 = Math.hypot(e.clientX - o.x, e.clientY - o.y); this.zoomBy(d1 / Math.max(20, d0)); } else { const k = (this.cam.fov / 60) * 0.0038; if (this.mode === 'seat' && this.seated) { this.ty = clamp(this.ty + dx * k, -1.9, 1.9); this.tp = clamp(this.tp + dy * k, -0.75, 0.75); } else { this.orbit.a -= dx * 0.005; this.orbit.h = clamp(this.orbit.h + dy * 0.0035, 0.12, 1.25); } } this.moved += Math.abs(dx) + Math.abs(dy); this.touched = performance.now(); p.x = e.clientX; p.y = e.clientY; });
    c.addEventListener('wheel', (e) => { e.preventDefault(); this.zoomBy(Math.exp(-e.deltaY * 0.0012)); }, { passive: false }); c.addEventListener('dblclick', () => { this.ty = this.tp = 0; this.zoom = 1; });
    c.addEventListener('webglcontextlost', (e) => { e.preventDefault(); if (this.dead) return; c.style.visibility = 'hidden'; this.onLost?.(); });
  }
  private zoomBy(k: number): void { this.zoom = clamp(this.zoom * k, 0.75, 2.4); this.touched = performance.now(); }
  private get seated(): boolean { return (this.view?.me.seat ?? -1) >= 0; }
  private pick(e: PointerEvent, tap: boolean): void {
    const r = this.canvas.getBoundingClientRect(), ray = new THREE.Raycaster(); ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, 1 - ((e.clientY - r.top) / r.height) * 2), this.cam); let best = 99, hit: Hot | null = null; const p = V(); for (const h of this.hot) if (ray.ray.intersectBox(h.box.clone().expandByScalar(0.015), p)) { const d = p.distanceTo(this.cam.position); if (d < best) { best = d; hit = h; } }
    this.canvas.style.cursor = hit ? 'pointer' : 'grab'; this.onHover?.(hit?.label ?? null); if (tap && hit) ACTIONS[hit.id]?.run(this);
  }
  setMode(m: CameraMode): void {
    this.mode = m; this.ty = this.tp = 0; this.zoom = 1; if (!this.view) return; this.sync(this.view, this.own);
    // From your own chair you hold your cards, so they are not on the table as well.
    if (m === 'seat') for (const c of this.players.get(this.view.me.id)?.cards ?? []) c.mesh.visible = false;
  }
  private camera(dt: number, jump = false): void {
    const s = this.view?.me.seat ?? -1, tall = this.cam.aspect < 0.85, now = performance.now(), at = V(), to = V(); let fov = tall ? 82 : 62;
    if (s >= 0 && this.mode === 'seat') {
      const q = PLACES[s]; if (now - this.touched > 7000 && !this.pointers.size) { this.ty = damp(this.ty, 0, 1.6, dt); this.tp = damp(this.tp, 0, 1.6, dt); }
      this.yaw = damp(this.yaw, this.ty, 14, dt); this.pitch = damp(this.pitch, this.tp, 14, dt); const hw = this.info?.hw ?? 2.2;
      // Leaning back a little, so that everybody at the table is in the picture.
      at.copy(q.root).addScaledVector(q.f, tall ? -0.50 : -0.40).setY(tall ? 1.90 : 1.60); at.x = clamp(at.x, -hw + 0.12, hw - 0.12); at.z = Math.max(0.12, at.z);
      const c = Math.atan2(C.table.x - at.x, C.table.z - at.z), turn = Math.atan2(Math.sin(c - q.yaw), Math.cos(c - q.yaw)), y = q.yaw + turn * 0.75 + this.yaw, p = (tall ? -0.55 : -0.43) + this.pitch; to.set(at.x + Math.sin(y) * Math.cos(p), at.y + Math.sin(p), at.z + Math.cos(y) * Math.cos(p));
    } else { const o = this.orbit, d = (tall ? 1.35 : 1) * o.d / Math.max(1, this.zoom * 0.8), hw = this.info?.hw ?? 2.2; at.set(C.table.x + Math.sin(o.a) * Math.cos(o.h) * d, 0.8 + Math.sin(o.h) * d, C.table.z + Math.cos(o.a) * Math.cos(o.h) * d); at.set(clamp(at.x, -hw + 0.15, hw - 0.6), Math.min(at.y, 2.42), clamp(at.z, 0.12, C.study.z + 1.5)); to.set(C.table.x, 0.80, C.table.z); fov = tall ? 72 : 58; }
    if (jump || !this.camReady) { this.at.copy(at); this.look.copy(to); this.camReady = true; } else { const k = 1 - Math.exp(-9 * dt); this.at.lerp(at, k); if (this.mode === 'seat' && s >= 0 && this.at.distanceTo(at) < 0.02) this.look.copy(to).sub(at).add(this.at); else this.look.lerp(to, k); }
    this.cam.position.copy(this.at); this.cam.lookAt(this.look); const f = clamp(fov / this.zoom, 24, 82); if (Math.abs(f - this.cam.fov) > 0.01) { this.cam.fov = jump ? f : damp(this.cam.fov, f, 12, dt); this.cam.updateProjectionMatrix(); }
  }
  private resize(): void { const w = this.el.clientWidth, h = this.el.clientHeight; if (!w || !h) return; this.gl.setPixelRatio(this.ratio); this.gl.setSize(w, h, false); this.cam.aspect = w / h; this.cam.updateProjectionMatrix(); }
  /** Where the name of a person belongs on the screen. Somebody outside the picture gets a place at its edge. */
  /** Where a name belongs on the screen: just above the head. `m` is how many pixels a metre has there. */
  project(id: string): { x: number; y: number; d: number; m: number } | null { const p = this.players.get(id); if (!p?.av) return null; const v = p.av.headAt(); v.y += 0.27; const d = v.distanceTo(this.cam.position), w = this.el.clientWidth, h = this.el.clientHeight; v.applyMatrix4(this.cam.matrixWorldInverse); if (v.z > -0.15) return { x: v.x > 0 ? 1e5 : -1e5, y: h * 0.45, d, m: 0 }; const m = this.cam.projectionMatrix.elements[5] * h * 0.5 / -v.z; v.applyMatrix4(this.cam.projectionMatrix); return { x: (v.x * 0.5 + 0.5) * w, y: (0.5 - v.y * 0.5) * h, d, m }; }

  // ------------------------------------------------------------------ every picture
  private frame = (t: number): void => {
    if (this.dead) return; this.raf = requestAnimationFrame(this.frame); const raw = (t - this.last) / 1000, dt = Math.min(raw, 0.08); this.last = t; const v = this.view, h = v?.hand;
    // Too slow for a while: a little less sharp, but smooth. Fast again: sharper.
    if (raw < 0.5) { if (raw > 0.024) this.slow++; else if (raw < 0.0185) this.fast++; if (this.slow + this.fast > 90) { if (this.slow > 45 && this.ratio > 0.8) { this.ratio = Math.max(0.8, this.ratio * 0.85); this.resize(); } this.slow = this.fast = 0; } }
    runTweens(dt);
    // After a change of light the eyes need a moment: slowly when it gets dark, quickly when it gets bright.
    if (this.eye !== 1) { this.eye = Math.abs(this.eye - 1) < 0.004 ? 1 : damp(this.eye, 1, this.eye < 1 ? 1.7 : 5, dt); this.gl.toneMappingExposure = this.exposure * this.eye; }
    if (this.flick > 0) { const f = this.flick, was = this.mix[0]; this.flick -= dt; const k = this.flick <= 0 ? 1 : f > 0.80 ? 0.35 : f > 0.62 ? 0 : f > 0.55 ? 0.6 : f > 0.30 ? 0 : f > 0.22 ? 0.5 : f > 0.14 ? 0.1 : 1; if (k !== was) { this.mix[0] = k; this.blend(); } }
    if (this.envDirty && --this.envDirty === 0 && this.flick <= 0) this.reflections();
    this.fanSpeed = damp(this.fanSpeed, this.room.fan ? 13 : 0, 0.7, dt); this.fan.rotation.y += this.fanSpeed * dt;
    const acting = h && h.toAct >= 0 ? h.toAct : -1, mySeat = v?.me.seat ?? -1, mid = V(C.table.x, TABLE_H, C.table.z);
    for (const p of this.players.values()) { const a = p.av; if (!a) continue; const s = v?.seats.find((q) => q.id === p.id), me = p.seat === mySeat && this.mode === 'seat'; a.visible = !me; a.hasCards = !!s?.cards && s.cards.every((c) => c < 0); a.thinking = acting === p.seat; a.asleep = s?.status === 'away'; a.smile = s && s.net > 0 ? 0.6 : 0.32;
      const since = t - p.peekAt; a.peeking = a.hasCards && ((since > 0 && since < 1900) || (a.thinking && Math.sin(t * 0.0009 + p.seat * 2) > 0.80));
      const star = v?.phase === 'win' && h?.paying ? h.paying.winners[0].seat : acting, cards = v?.phase === 'street' || v?.phase === 'collect'; if (cards || star === p.seat || star < 0) a.gaze = cards || a.thinking ? mid : Math.sin(t * 0.0004 + p.seat * 4) > 0.3 ? mid : null; else a.gaze = star === mySeat && this.mode === 'seat' ? this.cam.position.clone() : PLACES[star].root.clone().setY(1.25);
      if (!me) a.update(dt); }
    this.camera(dt); this.gl.render(this.scene, this.cam); this.onFrame?.(this);
  };
  setFour(four: boolean): void { if (this.cardMat) this.cardMat = cardMaterial(four, 8); }
  stats(): object { const i = this.gl.info.render; return { calls: i.calls, triangles: i.triangles, ratio: this.ratio }; }
  dispose(): void {
    this.dead = true; cancelAnimationFrame(this.raf); this.ro.disconnect(); for (const f of this.off) f(); clearTweens();
    // Models and pictures are kept for the next visit, but this renderer must let go of all of them, otherwise it stays in memory.
    const free = (x: unknown): void => { if (x instanceof THREE.Texture || x instanceof THREE.Material || x instanceof THREE.BufferGeometry || x instanceof THREE.Skeleton || x instanceof THREE.RenderTarget) x.dispose(); };
    const material = (m: THREE.Material): void => { for (const v of Object.values(m)) free(v); free(m); };
    this.scene.traverse((o) => { const m = o as THREE.Mesh & { skeleton?: THREE.Skeleton; customDepthMaterial?: THREE.Material }; free(m.geometry); if (m.material) for (const q of [m.material].flat()) material(q); if (m.customDepthMaterial) material(m.customDepthMaterial); free(m.skeleton); if (o instanceof THREE.InstancedMesh) o.dispose(); });
    for (const p of [...this.players.values()]) this.remove(p); for (const t of this.vol) t.dispose(); this.floorTex?.dispose(); releasePieces(); releasePeople(); this.lamp.dispose(); this.env?.dispose(); this.pm?.dispose(); this.scene.environment = null; this.scene.clear();
    this.gl.setAnimationLoop(null); this.gl.dispose(); this.gl.forceContextLoss(); this.canvas.remove(); this.onFrame = this.onHover = this.onLost = null;
  }
}
