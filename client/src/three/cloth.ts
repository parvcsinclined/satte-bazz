// Fabric, knit, denim, leather, buttons and hats: one material for everything a person wears.
// aE: distance to a seam and to a hem (0..5 cm), what it is made of, how much light arrives. aU: place on the flat cloth, cm.
import * as THREE from 'three';
import type { Patch, Shader } from './flesh.ts';

/** What a point is made of; the same numbers as in tools/models/clothes.mjs */
export const KINDS = ['cloth', 'rib', 'trousers', 'shoe', 'sole', 'button', 'metal', 'glass', 'hat', 'lining', 'strap', 'skin'] as const;
export interface ClothLook { colours: THREE.Color[]; second: THREE.Color; pattern: number; weave: number; kind: string; hat: string; pocket: number[]; placket: number }

export function clothMaterial(k: ClothLook, patch: Patch): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0, side: THREE.DoubleSide }); m.forceSinglePass = true; m.shadowSide = THREE.DoubleSide;
  const u = { uCols: { value: k.colours }, uSecond: { value: k.second }, uPat: { value: new THREE.Vector2(k.pattern, k.weave) }, uSewn: { value: new THREE.Vector4(k.kind === 'shirt' || k.kind === 'polo' ? 1 : 0, k.kind === 'shirt' ? 0 : 1, k.placket, ['cap', 'beanie', 'pagri'].indexOf(k.hat)) }, uPocket: { value: new THREE.Vector4(...(k.pocket as [number, number, number, number])) } };
  m.onBeforeCompile = (q) => {
    const s = q as unknown as Shader; Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 aE; attribute vec2 aU; varying vec2 vU; varying vec3 vD; flat varying int vK;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvU = aU; vD = vec3(aE.xy * 5., aE.w); vK = int(aE.z * 255. + .5);');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      varying vec2 vU; varying vec3 vD; flat varying int vK; uniform vec3 uCols[${KINDS.length}], uSecond; uniform vec2 uPat; uniform vec4 uSewn, uPocket; float gFuzz, gAo, gHigh, gShine;
      float ha(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
      float no(vec2 p){ vec2 i = floor(p), f = p - i; f = f * f * (3. - 2. * f); return mix(mix(ha(i), ha(i + vec2(1, 0)), f.x), mix(ha(i + vec2(0, 1)), ha(i + 1.), f.x), f.y); }
      float line(float d, float at, float w) { float f = fwidth(d) * .8 + .004; return smoothstep(w + f, w - f, abs(d - at)); }
      float bars(float x, float w) { float f = fwidth(x) + .0001, d = abs(fract(x) - .5); return smoothstep(w * .5 + f, w * .5 - f, d); }
      float spade(vec2 p) { p.x = abs(p.x); float r = length(p - vec2(.42, -.12)) - .44; vec2 t = p - vec2(0., 1.); float a = max(dot(t, normalize(vec2(1., .82))), -p.y - .12); float s = max(p.x - .08 - .22 * smoothstep(-.55, -.98, p.y), max(p.y + .3, -p.y - .98)); return min(min(r, a), s); }`)
      .replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>
        // Fibres stand up a little: light wraps around the edge, and seen from the side the cloth looks lighter.
        void RE_Direct_Cloth(const in IncidentLight L, const in vec3 P, const in vec3 N, const in vec3 Vd, const in vec3 cc, const in PhysicalMaterial M, inout ReflectedLight o) {
          float nl = dot(N, L.direction), nv = saturate(dot(N, Vd)), w = .16 * gFuzz, d = saturate((nl + w) / (1. + w)); d *= mix(1., d, .25 * gFuzz);
          o.directDiffuse += L.color * (d + gFuzz * .30 * pow(1. - nv, 3.) * saturate(nl * .7 + .3)) * M.diffuseColor * RECIPROCAL_PI;
          o.directSpecular += L.color * saturate(nl) * gShine * BRDF_GGX(L.direction, Vd, N, M);
        }
        #undef RE_Direct
        #define RE_Direct RE_Direct_Cloth`)
      .replace('#include <color_fragment>', `
        /* on the outline of a thin triangle the values run far out of their range, and exp() of that is no number any more */ vec2 q = vU; float sd = clamp(vD.x, 0., 5.), hd = clamp(vD.y, 0., 5.), close = saturate(1.15 - max(fwidth(q.x), fwidth(q.y)) * 9.), rough = .92, metal = 0.; gAo = saturate(vD.z); gFuzz = 1.; gHigh = 0.; gShine = .35; vec3 base = uCols[vK];
        if (vK == 0 || vK == 1 || vK == 8 || vK == 9) {
          float mottle = no(q * .55) * .6 + no(q * 1.7) * .4; base *= .93 + .14 * mottle;
          if (vK == 0) {
            if (uPat.x > .5 && uPat.x < 1.5) { // woven check: where both threads are dark it is dark, elsewhere the two mix
              vec2 c = vec2(bars(q.x / uPat.y + .5, .5), bars(q.y / uPat.y, .5)); float tw = mix(.5, step(.5, fract((q.x + q.y) * 5.)), close * .8); vec3 a = base, b = uSecond; vec3 warp = mix(a, b, c.x), weft = mix(a, b, c.y); base = mix(warp, weft, tw);
              float ln = max(bars(q.x / uPat.y, .055), bars(q.y / uPat.y + .5, .055)); base = mix(base, a * 1.7 + .03, ln * .45);
            } else if (uPat.x > 1.5) { float st = bars(q.x / uPat.y, .20), s2 = bars(q.x / uPat.y + .5, .05); base = mix(base, uSecond, max(st * .85, s2 * .5)); }
          }
          // threads
          if (uSewn.y > .5 || vK > 0) { float rows = sin(q.x * 52.) * (.6 + .4 * sin(q.y * 70. + 2. * sin(q.x * 52.))); base *= 1. + .05 * close * rows; gHigh += rows * .0022 * close; } else { float t = sin(q.x * 90.) * sin(q.y * 90.); base *= 1. + .06 * close * t; gHigh += t * .0015 * close; }
          gHigh += (no(q * 14.) - .5) * .007 * close;
          if (vK == 1) { float r = sin(q.x * 6.2832 / .30); base *= .94 + .10 * r * close; gHigh += r * .028; }
          // seams pull the cloth together a little; hems are sewn with two rows of thread
          float pull = exp(-sd * 1.6); gHigh += (no(q * 2.2 + 7.) - .5) * .16 * pull + (no(q * 5.) - .5) * .05 * pull; gHigh -= .035 * line(sd, 0., .10); base *= 1. - .17 * line(sd, 0., .07); gAo *= 1. - .13 * exp(-sd * 3.2);
          float he = vK == 0 ? 1. - uSewn.x : 0.; gHigh += he * (.05 * smoothstep(2.25, 2.05, hd) + (no(vec2(q.x * 1.5, 3.)) - .5) * .10 * smoothstep(2.6, 1.9, hd)); float dash = mix(.6, smoothstep(.30, .42, abs(fract(q.x / .34) - .5) * 2.), close), sew = max(line(hd, 1.95, .035), line(hd, 1.55, .035)) * dash * he; base *= 1. - .30 * line(hd, 2.12, .05) * he; base = mix(base, base * 1.25 + .012, sew * .7); gHigh += sew * .03;
          // the button strip of a shirt, and the pocket
          if (vK == 0 && uSewn.x > .5) { if (abs(q.x) < 60. && q.y > max(40., uSewn.z)) { float ov = q.x - 1.65; gHigh += .07 * smoothstep(.10, -.06, ov) * step(-3., q.x) * smoothstep(-1.75, -1.5, q.x); base *= 1. - .38 * line(ov, .06, .07); float dv = mix(.6, smoothstep(.30, .42, abs(fract(q.y / .34) - .5) * 2.), close), ps = line(abs(q.x), 1.15, .03) * dv; base = mix(base, base * 1.22 + .012, ps * .55); gHigh -= ps * .02; } float sw = line(hd, .55, .03) * dash; gHigh -= line(hd, .55, .10) * .02; gHigh += .035 * smoothstep(.0, .25, hd); base = mix(base, base * 1.22 + .012, sw * .55); }
          if (vK == 0 && uPocket.z > 0. && abs(q.x) < 60.) { vec2 p = q - uPocket.xy; float d = uSewn.x > .5 ? max(max(abs(p.x) - uPocket.z, p.y - uPocket.w), -p.y - uPocket.w + .22 * abs(p.x)) : max(abs(p.x) - uPocket.z * mix(1., .58, smoothstep(-.2, .95, p.y / uPocket.w)), abs(p.y) - uPocket.w), dd = mix(.6, smoothstep(.30, .42, abs(fract((q.x + q.y) / .34) - .5) * 2.), close), st = max(line(d, -.32, .03), uSewn.x > .5 && d < 0. ? line(p.y, uPocket.w - 2.1, .03) : 0.) * dd; gHigh += .06 * smoothstep(.06, -.10, d); base *= 1. - .32 * line(d, .05, .06); base = mix(base, base * 1.22 + .012, st * .55); }
          if (vK == 8) {
            if (uSewn.w < .5) { float rows = hd < 4.9 ? line(abs(fract(hd / .62) - .5) * .62, 0., .03) : 0.; base *= 1. + .25 * rows - .30 * line(sd, 0., .08); gHigh -= rows * .03 + .05 * line(sd, 0., .12); float th = sin((q.x + q.y) * 60.); base *= 1. + .05 * th * close; float s = q.y < 12. ? spade((q - vec2(0., 5.0)) / 1.9) : 1.; float in1 = smoothstep(.02 + fwidth(s), -.02 - fwidth(s), s); base = mix(base, vec3(.80, .77, .70) * (.86 + .14 * sin(q.y * 60.)), in1); gHigh += in1 * .07; }
            else if (uSewn.w < 1.5) { float r = cos(q.x * 6.2832 / .60), v = sin(q.y * 6.2832 / .42 + abs(sin(q.x * 6.2832 / .60)) * 2.); base *= .80 + .24 * smoothstep(-.9, .7, r) + .06 * v * close; gHigh += r * .085 + v * .012 * close; gAo *= .82 + .18 * smoothstep(-1., .2, r); }
            else { float cr = exp(-sd * 2.6); base *= 1. - .30 * line(sd, 0., .10) - .10 * cr; gHigh += (no(vec2(q.x * .35, q.y * 2.6)) - .5) * .13 + (no(vec2(q.x * .9, q.y * 5.5 + 4.)) - .5) * .05; base *= 1. + .03 * sin(q.x * 80.) * sin(q.y * 80.) * close; }
          }
        }
        else if (vK == 2) { float tw = sin((q.x + q.y) * 44.), fade = no(q * .16 + 3.); base *= (.80 + .45 * fade) * (1. + .10 * tw * close) * (.92 + .16 * no(vec2(q.x * 9., q.y * 1.4))); gHigh += tw * .003 * close + (no(q * 9.) - .5) * .010; float pull = exp(-sd * 1.3); base *= 1. + .30 * pull * (no(q * 3.) - .2) - .4 * line(sd, 0., .10); gHigh += (no(q * 2.6) - .5) * .14 * pull; }
        else if (vK == 3) { base *= .92 + .16 * no(q * 3.); gHigh += (no(q * 22.) - .5) * .004; rough = .55; gFuzz = .2; gShine = .8; }
        else if (vK == 4) { base *= .93 + .10 * no(q * 2.); rough = .6; gFuzz = 0.; gShine = 1.; }
        else if (vK == 5) { rough = .28; gFuzz = 0.; gShine = 1.; }
        else if (vK == 6) { rough = .26; metal = 1.; gFuzz = 0.; gShine = 1.; }
        else if (vK == 7) { rough = .12; gFuzz = 0.; gShine = 1.; }
        else { rough = .7; gFuzz = .3; }
        if (!gl_FrontFacing && (vK < 3 || vK > 7)) { base *= .72; gAo *= .5; gHigh = 0.; }
        diffuseColor.rgb = base;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = rough;').replace('#include <metalnessmap_fragment>', 'float metalnessFactor = metal;')
      .replace('#include <normal_fragment_maps>', `{ vec3 sx = dFdx(vViewPosition), sy = dFdy(vViewPosition), a = cross(sy, normal), b = cross(normal, sx); float d = dot(sx, a), h = gHigh * .01; normal = normalize(abs(d) * normal - sign(d) * (dFdx(h) * a + dFdy(h) * b)); }`)
      .replace('#include <aomap_fragment>', `
        { vec3 many = vec3(gAo) / max(vec3(.05), 1. - diffuseColor.rgb * .7 * (1. - gAo)); float nv = saturate(dot(normal, normalize(vViewPosition))); reflectedLight.indirectDiffuse *= many * (1. + gFuzz * .22 * pow(1. - nv, 3.)); reflectedLight.directDiffuse *= mix(1., gAo, .40); reflectedLight.indirectSpecular *= gAo * gShine; }`);
    patch?.(s);
  };
  m.customProgramCacheKey = () => 'cloth'; return m;
}
