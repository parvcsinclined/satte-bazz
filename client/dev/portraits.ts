// Developer page: the portraits for the 2D table and the lobby, taken of the 3D people in a small photo studio.
//   window.portrait(look, 'face' | 'big', rounds) -> picture (webp, see-through background).   tools/portraits.mjs saves them.
// Every picture is the sum of many: the lamps move over soft boxes and the camera by parts of a dot, so shadows and hair come out soft.
import * as THREE from 'three'; import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Avatar } from '../src/three/avatar.ts';
Avatar.fine = true;

const r = new THREE.WebGLRenderer({ antialias: false, alpha: true }); r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap; r.setPixelRatio(1); r.setClearColor(0, 0);
const env = new THREE.PMREMGenerator(r).fromScene(new RoomEnvironment(), 0.04).texture, V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
/** How each of them looks at you: smile, turn of the shoulders and of the head (degrees), more of the face. tall: a hairdo that needs more room above.
    In the 2D table the name plate covers the lowest quarter of a face picture, so the chin stays above it. */
const MOOD: { smile: number; turn: number; tall?: boolean; more?: Record<string, number> }[] = [
  { smile: 0.42, turn: 24 }, { smile: 0.5, turn: -22 }, { smile: 0.3, turn: 24 }, { smile: 0.36, turn: -26, more: { mouthSmile_L: 0.2, browOuterUp_L: 0.25 } }, { smile: 0.42, turn: 22 }, { smile: 0.34, turn: -24 },
  { smile: 0.5, turn: 24 }, { smile: 0.44, turn: -24, tall: true }, { smile: 0.56, turn: 22 }, { smile: 0.32, turn: 26 }, { smile: 0.4, turn: -22 }, { smile: 0.5, turn: 22 }];
const half = (w: number, h: number, samples = 0) => new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples, depthBuffer: samples > 0, colorSpace: THREE.LinearSRGBColorSpace, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
const quad = (frag: string, u: Record<string, THREE.IUniform>, add = false) => { const s = new THREE.Scene(), m = new THREE.ShaderMaterial({ uniforms: u, vertexShader: 'varying vec2 v; void main() { v = uv; gl_Position = vec4(position.xy, 0., 1.); }', fragmentShader: `varying vec2 v; ${frag}`, depthTest: false, depthWrite: false, toneMapped: false }); if (add) { m.blending = THREE.CustomBlending; m.blendSrc = m.blendDst = m.blendSrcAlpha = m.blendDstAlpha = THREE.OneFactor; } s.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), m)); return s; }, flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

export async function portrait(look: number, kind: 'face' | 'big', rounds = 48): Promise<string> {
  const size = kind === 'face' ? 384 : 900, av = await Avatar.load(look), a = av as any, mood = MOOD[look], sc = new THREE.Scene(); sc.environment = env; sc.environmentIntensity = 0.31; av.root.rotation.y = (mood.turn * Math.PI) / 180; sc.add(av.root); av.visible = true; av.smile = mood.smile;
  const cam = new THREE.PerspectiveCamera(kind === 'face' ? (mood.tall ? 14.8 : 13.4) : 25, 1, 0.1, 12), at = av.headAt(), aim = kind === 'face' ? V(at.x, at.y + (mood.tall ? 0.03 : 0.018), at.z) : V(at.x, at.y - 0.105, at.z + 0.02); cam.position.set(aim.x, aim.y + 0.05, aim.z + 1.62); cam.lookAt(aim); cam.updateMatrixWorld();
  a.seed = 3; a.t = 5; a.shift = 99; a.tic.next = 99; av.gaze = cam.position.clone(); for (let i = 0; i < 140; i++) { a.blink.at = 2; a.blink.t = 9; av.update(0.02); }
  if (mood.more) { for (const [k, v] of Object.entries(mood.more)) a.mimic.set(k, v + (a.face.get(k) ?? a.face.get(k.slice(0, -2)) ?? 0)); a.mimic.send(); }
  const h = av.headAt(); h.y += 0.03; const lamp = (colour: number, power: number, angle = 0.42) => { const l = new THREE.SpotLight(colour, power, 0, angle, 0.7, 2); l.castShadow = true; l.shadow.mapSize.set(1536, 1536); l.shadow.camera.near = 0.4; l.shadow.camera.far = 4.5; l.shadow.bias = -0.0004; l.shadow.normalBias = 0.004; l.target.position.copy(h).add(V(0, -0.06, 0)); sc.add(l, l.target); return l; };
  // a big soft box from the left, a wide weak one near the camera, and two strips behind that draw the outline
  const key = lamp(0xfff0e0, 8.4), fill = lamp(0xdfe8ff, 0.8), rimR = lamp(0xdfe6ff, 5.6), rimL = lamp(0xffe0c4, 3.0), one = half(size, size, 4), sum = new THREE.WebGLRenderTarget(size, size, { type: THREE.FloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter }), last = new THREE.WebGLRenderTarget(size, size, { depthBuffer: false });
  const put = quad(`uniform sampler2D t; uniform float k; void main() { gl_FragColor = min(texture2D(t, v), vec4(3.)) * k; }`, { t: { value: one.texture }, k: { value: 1 / rounds } }, true), done = quad(`uniform sampler2D t; uniform float e;
    vec3 fit(vec3 v) { vec3 a = v * (v + .0245786) - .000090537, b = v * (.983729 * v + .4329510) + .238081; return a / b; }
    void main() { vec4 c = texture2D(t, v); float a = clamp(c.a, 0., 1.); vec3 q = c.rgb / max(a, 1e-4) * e / .6; q = mat3(.59719, .07600, .02840, .35458, .90834, .13383, .04823, .01566, .83777) * q; q = clamp(mat3(1.60475, -.10208, -.00327, -.53108, 1.10813, -.07276, -.07367, -.00605, 1.07602) * fit(q), 0., 1.);
      q = mix(q * 12.92, 1.055 * pow(q, vec3(1. / 2.4)) - .055, step(.0031308, q)); gl_FragColor = vec4(q, a); }`, { t: { value: sum.texture }, e: { value: 1.06 } });
  r.setRenderTarget(sum); r.setClearColor(0, 0); r.clear(); r.autoClear = false; const g = 0.7548776662, g2 = 0.5698402910;
  for (let i = 0; i < rounds; i++) {
    const u = (0.5 + i * g) % 1, w = (0.5 + i * g2) % 1, d = Math.sqrt(u) , f = w * Math.PI * 2, x = Math.cos(f) * d, y = Math.sin(f) * d;
    key.position.copy(h).add(V(-1.05 + 0.30 * x, 0.72 + 0.34 * y, 1.30)); fill.position.copy(h).add(V(0.75 + 0.55 * x, 0.12 + 0.5 * y, 1.6)); rimR.position.copy(h).add(V(1.15 + 0.10 * x, 0.42 + 0.45 * y, -0.95)); rimL.position.copy(h).add(V(-1.2 + 0.10 * y, 0.35 + 0.4 * x, -0.8));
    cam.setViewOffset(size, size, ((i * 0.61803) % 1) - 0.5, ((i * 0.41421) % 1) - 0.5, size, size); r.setRenderTarget(one); r.setClearColor(0, 0); r.clear(); r.render(sc, cam); r.setRenderTarget(sum); r.render(put, flat);
  }
  r.setRenderTarget(last); r.clear(); r.render(done, flat); const px = new Uint8Array(size * size * 4); r.readRenderTargetPixels(last, 0, 0, size, size, px); r.setRenderTarget(null); r.autoClear = true;
  const c = document.createElement('canvas'); c.width = c.height = size; const im = new ImageData(size, size); for (let y = 0; y < size; y++) im.data.set(px.subarray((size - 1 - y) * size * 4, (size - y) * size * 4), y * size * 4); c.getContext('2d')!.putImageData(im, 0, 0);
  av.dispose(); for (const t of [one, sum, last]) t.dispose(); const url = c.toDataURL('image/webp', kind === 'face' ? 0.9 : 0.88), show = new Image(); show.src = url; document.body.append(show); return url;
}
Object.assign(window, { portrait }); document.title = 'ready';
