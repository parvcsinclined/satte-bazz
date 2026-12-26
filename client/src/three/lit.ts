// Gives any standard material the pre-computed light of the room, and paints the surfaces of the furniture.
import * as THREE from 'three';

type Shader = { uniforms: Record<string, THREE.IUniform>; vertexShader: string; fragmentShader: string };
const blank3 = () => { const t = new THREE.Data3DTexture(new Uint16Array(32), 2, 2, 2); t.format = THREE.RGBAFormat; t.type = THREE.HalfFloatType; t.needsUpdate = true; return t; };
export const light = {
  uL0: { value: blank3() as THREE.Texture }, uL1: { value: blank3() as THREE.Texture }, uL2: { value: blank3() as THREE.Texture }, uFloor: { value: null as THREE.Texture | null },
  uLo: { value: new THREE.Vector3() }, uSize: { value: new THREE.Vector3(1, 1, 1) }, uGain: { value: 1 }, uSpec: { value: 1 }, uTable: { value: new THREE.Vector2(0.6, 0.58) }, uFill: { value: 0.78 },
};

/** Call this last inside onBeforeCompile. */
export function litShader(s: Shader): void {
  Object.assign(s.uniforms, light);
  s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vWP;').replace('#include <project_vertex>', `#include <project_vertex>
    { vec4 wp = vec4(transformed, 1.);
    #ifdef USE_INSTANCING
      wp = instanceMatrix * wp;
    #endif
    vWP = (modelMatrix * wp).xyz; }`);
  s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
    varying vec3 vWP; uniform highp sampler3D uL0, uL1, uL2; uniform vec3 uLo, uSize; uniform float uGain, uSpec;
    vec3 roomLight(vec3 p, vec3 n) {
      vec3 g = clamp((p + n * .085 - uLo) / uSize, 0., 1.), d = vec3(textureSize(uL0, 0)); g = (g * (d - 1.) + .5) / d;
      vec4 a = texture(uL0, g), b = texture(uL1, g), c = texture(uL2, g);
      vec3 E = a.rgb, X = vec3(a.a, b.xy), Y = vec3(b.zw, c.x), Z = c.yzw;
      return max(E + X * n.x + Y * n.y + Z * n.z, E * .12) * uGain;
    }`).replace('#include <lights_fragment_maps>', `#include <lights_fragment_maps>
    { vec3 wn = inverseTransformDirection(geometryNormal, viewMatrix); vec3 Er = roomLight(vWP, wn);
    #ifdef ROOM
      if (vK.x > .5 && vK.x < 1.5) Er = texture2D(uFloor, vec2((vWP.x - uLo.x) / uSize.x, vWP.z / uSize.z)).rgb * uGain;
    #endif
    irradiance = Er;
    // Reflections cannot be brighter than the light at this spot.
    radiance *= uSpec * clamp(dot(roomLight(vWP, vec3(0., 1., 0.)), vec3(.4)) * 2.2, .06, 1.); }`);
}
/** People: the same light, and a soft extra share from where one looks, so that faces turned away from the tube stay readable. It follows the light of the room, so at night it is nearly nothing. */
export function litPerson(s: Shader): void {
  litShader(s); s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nuniform float uFill;').replace('irradiance = Er;', '{ vec3 to = normalize(cameraPosition - vWP), si = normalize(vec3(to.z, 0., -to.x)); float f = saturate(.42 + .58 * dot(wn, normalize(to + vec3(0., .75, 0.) - si * .75))); irradiance = Er + roomLight(vWP, vec3(0.)) * uFill * f * f; }');
}
export function lit<T extends THREE.MeshStandardMaterial>(m: T, key = 'lit'): T { m.onBeforeCompile = (s) => litShader(s as unknown as Shader); m.customProgramCacheKey = () => key; return m; }

const PAINT = /* glsl */`
  float h1(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
  float ns(vec2 p){ vec2 i = floor(p), f = p - i; f = f * f * (3. - 2. * f); return mix(mix(h1(i), h1(i + vec2(1, 0)), f.x), mix(h1(i + vec2(0, 1)), h1(i + 1.), f.x), f.y); }
  float fb(vec2 p){ float s = 0., a = .5; for (int i = 0; i < 4; i++) { s += a * ns(p); p = p * 2.03 + 7.1; a *= .5; } return s; }
  float bump; `;
const SURFACE = /* glsl */`
  int K = int(vK.x + .5); float rg = vK.y; vec3 a = vCol3; vec2 q = vUv2, fw = fwidth(q); float close = clamp(1. - max(fw.x, fw.y) * 260., 0., 1.); bump = 0.; float metal = 0.;
  if (K == 0) { float n = fb(q * 1.6); a *= .95 + .1 * n; bump = ns(q * 90.) * .00035 * close + ns(q * 7.) * .0006; }
  else if (K == 1) { vec2 t = q / .6, f = abs(fract(t) - .5); vec2 w = fw / .6; float j = max(smoothstep(.4965 - w.x, .4965 + w.x * .3, f.x), smoothstep(.4965 - w.y, .4965 + w.y * .3, f.y)); a *= (.93 + .09 * h1(floor(t))) * (.96 + .08 * fb(q * 2.3 + h1(floor(t)) * 9.)); a = mix(a, vec3(.30, .29, .28), j * .75); rg = mix(.13 + .05 * fb(q * 5.), .6, j); }
  else if (K == 2) { float n = fb(vec2(q.x * 3., q.y * 1.2)), l = fb(vec2(q.x * 38. + n * 2.0, q.y * .7)), g = ns(vec2(q.x * 260. + n * 4., q.y * 7.)); float s = smoothstep(.34, .60, l); a *= mix(vec3(.31, .255, .230), vec3(.63, .54, .485), s * .75 + .25 * l) * (.88 + .24 * mix(.5, g, close)); rg += .06 * (1. - s); }
  else if (K == 3) { float n = fb(vec2(q.x * 5., q.y * 1.5)), l = fb(vec2(q.x * 16. + n * 1.6, q.y * .8)), g = ns(vec2(q.x * 190., q.y * 6.)); a *= mix(.62, 1.22, l) * (.86 + .28 * mix(.5, g, close)); }
  else if (K == 5) { metal = 1.; }
  else if (K == 7) { vec2 w = q * 900.; float t = sin(w.x) * sin(w.y); a *= .94 + .12 * fb(q * 9.) - .10 * close * (t * .5 + .5); bump = fb(q * 14.) * .0016; rg = .92; }
  else if (K == 9) { vec2 p = q; float e = min(min(p.x, .65 - p.x), min(p.y, .43 - p.y)), n = ns(p * 17. + 3.) * .65 + ns(p * 31.) * .35, n2 = ns(p * 13. + 40.); vec3 pk = vec3(.62, .23, .25), bl = vec3(.022, .012, .016); a = mix(pk, bl, smoothstep(.47, .50, n)); a = mix(a, vec3(.72, .56, .52), smoothstep(.035, .02, abs(n - .485))); a = mix(a, vec3(.60, .03, .09), smoothstep(.60, .62, n2) * step(.5, n)); a = mix(a, mix(pk * 1.1, bl, step(.5, fract((p.x + p.y) / .035)) * step(.028, e) * step(e, .044)), smoothstep(.055, .05, e)); rg = .9; bump = fb(q * 12.) * .0014; }
  else if (K == 8) { vec2 p = q / .225; p += .05 * vec2(sin(p.y * 9.), sin(p.x * 9. + 1.)) + .05 * (vec2(ns(p * 5.), ns(p * 5. + 9.)) - .5); vec2 i = floor(p), f = fract(p) - .5; float h = h1(i * 1.7 + 3.), n = ns(p * 4. + h * 30.), n2 = ns(p * 9. + h * 17.), l = smoothstep(.055, .025, abs(n - .5)), l2 = smoothstep(.09, .04, abs(n2 - .5)); vec2 g = fract(p * 2.7 + vec2(n, n2) * .35) - .5; float rr = smoothstep(.07, .03, abs(length(g) - .29));
    if (h < .2) a = mix(vec3(.105, .008, .022), vec3(.50, .20, .05), rr * .85); else if (h < .36) a = mix(vec3(.012, .155, .19), vec3(.52, .17, .035), smoothstep(.56, .62, n * .6 + n2 * .4)); else if (h < .50) a = vec3(.012, .045, .21) * (.65 + .8 * n); else if (h < .68) a = mix(vec3(.66, .63, .60), vec3(.10, .085, .075), max(l, l2 * .55) * .85); else if (h < .85) a = mix(vec3(.47, .185, .03), vec3(.78, .58, .31), smoothstep(.52, .6, n * .5 + n2 * .5)); else a = mix(vec3(.39, .018, .03), vec3(.72, .55, .50), l2 * .8);
    float b = .5 - max(abs(f.x), abs(f.y)); a = mix(a, vec3(.70, .42, .07), smoothstep(.045, .03, b + .02 * (n2 - .5))); rg = .92; bump = fb(q * 14.) * .002; }
  else if (K == 10) { vec3 or = a, be = vec3(.72, .55, .33); float s = fract(q.x / .46), i = floor(q.x / .46); bool fl = s < .55; a = fl ? or : be; vec2 c = fl ? vec2(q.x, q.y + .11 * mod(floor(q.x / .15), 2.)) / .15 : q / .042, g = fract(c) - .5; float r = length(g), an = atan(g.y, g.x); if (fl) { float pt = .27 + .10 * cos(an * 5. + h1(floor(c)) * 6.); a = mix(a, be, smoothstep(pt + .02, pt - .02, r)); a = mix(a, vec3(.36, .055, .015), smoothstep(.10, .07, r)); a = mix(a, or * .55, smoothstep(.05, .02, abs(fract(q.x * 3. + .18 * sin(q.y * 14.)) - .5)) * .5); } else a = mix(a, or * .8, smoothstep(.24, .16, r)); a *= .92 + .1 * sin(q.y * 700.) * close; rg = .9; }
  else if (K == 11) { vec2 p = vec2(q.x + q.y, q.x - q.y) / .13, f = abs(fract(p) - .5) * 2.; float e = min(1. - f.x, 1. - f.y); a *= .80 + .24 * sqrt(clamp(e * 1.5, 0., 1.)); bump = sqrt(clamp(e * 1.4, 0., 1.)) * .011; rg = .9; }
  else if (K == 12) { a *= .84 + .30 * mix(.5, ns(q * 900.), close) + .10 * (fb(q * 40.) - .5); vec2 p = abs(q.yx); p.x = max(p.x - uTable.x, 0.); float d = length(p) - uTable.y; float ln1 = smoothstep(.0035, .0015, abs(d + .205)); a = mix(a, vec3(.62, .50, .22), ln1 * .75); rg = .97; }
  else if (K == 13) { a *= .8 + .4 * fb(vec2(q.x * 60., q.y * 4.)); rg = .22; }
  else if (K == 15) { float v = ns(q * 420.) * .6 + ns(q * 900.) * .4; bump = v * .0007 * close; a *= .82 + .3 * v; }
  diffuseColor.rgb = a;`;

/** The material of the whole room: one draw call for walls, furniture and things. */
export function roomMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 }); m.defines = { ...m.defines, ROOM: '' };
  m.onBeforeCompile = (q) => { const s = q as unknown as Shader;
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec3 aCol; attribute vec2 aUv; attribute vec2 aKind; varying vec3 vCol3; varying vec2 vUv2; varying vec2 vK;').replace('#include <begin_vertex>', `#include <begin_vertex>
      vCol3 = aCol; vUv2 = aUv; vK = aKind;
      #ifdef USE_INSTANCING_COLOR
        vCol3 *= instanceColor;
      #endif`).replace('#include <color_vertex>', '');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec3 vCol3; varying vec2 vUv2; varying vec2 vK; uniform sampler2D uFloor; uniform vec2 uTable;\n${PAINT}`).replace('#include <color_fragment>', SURFACE)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = rg;').replace('#include <metalnessmap_fragment>', 'float metalnessFactor = metal;')
      .replace('#include <normal_fragment_maps>', `if (K != 5) { vec3 sx = dFdx(vViewPosition), sy = dFdy(vViewPosition); vec3 r1 = cross(sy, normal), r2 = cross(normal, sx); float dt = dot(sx, r1); vec3 gr = sign(dt) * (dFdx(bump) * r1 + dFdy(bump) * r2); normal = normalize(abs(dt) * normal + gr); }`);
    litShader(s); };
  m.customProgramCacheKey = () => 'room'; return m;
}
