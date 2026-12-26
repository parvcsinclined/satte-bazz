// How people look close up: skin with blood under it, wet eyes, hair in strands, cloth. All of it is one set of materials,
// lit by the same lamp and the same pre-computed room light as everything else.
import * as THREE from 'three';

export type Shader = { uniforms: Record<string, THREE.IUniform>; vertexShader: string; fragmentShader: string };
export type Patch = ((s: Shader) => void) | null;
/** Faces have this many expressions at the same time at most. */
export const SLOTS = 20;
export interface Shared { ex: THREE.DataTexture; relief: THREE.Texture; strands: THREE.Texture | null; rows: number; head: number }
export interface Face { ids: Float32Array; amounts: Float32Array; look: THREE.Vector4; lids: THREE.Vector4 }
export const newFace = (): Face => ({ ids: new Float32Array(SLOTS), amounts: new Float32Array(SLOTS), look: new THREE.Vector4(), lids: new THREE.Vector4(0.24, -0.35, 0, 0) });

/** Moves the points of the face with the expression. Needs gl_VertexID to be the number of the point on the shared head. */
const EXPRESS = (n: number) => /* glsl */`
  uniform highp sampler2D uEx; uniform float uEi[${n}], uEa[${n}]; uniform int uRows;
  void express(int v, inout vec3 p, inout vec3 q) { ivec2 at = ivec2(v & 1023, v >> 10); for (int i = 0; i < ${n}; i++) { float a = uEa[i]; if (a == 0.) break; int r = int(uEi[i]) * uRows * 2; p += a * texelFetch(uEx, at + ivec2(0, r), 0).xyz; q += a * texelFetch(uEx, at + ivec2(0, r + uRows), 0).xyz; } }`;
const COMMON = /* glsl */`
  float ha(vec2 p){ vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
  float no(vec2 p){ vec2 i = floor(p), f = p - i; f = f * f * (3. - 2. * f); return mix(mix(ha(i), ha(i + vec2(1, 0)), f.x), mix(ha(i + vec2(0, 1)), ha(i + 1.), f.x), f.y); }
  vec3 tilt(vec3 n, float h, float k) { vec3 sx = dFdx(vViewPosition), sy = dFdy(vViewPosition), a = cross(sy, n), b = cross(n, sx); float d = dot(sx, a); return normalize(abs(d) * n - sign(d) * k * (dFdx(h) * a + dFdy(h) * b)); }`;

export interface SkinLook { map: THREE.Texture; age: number; iris: [THREE.Color, THREE.Color]; hands: THREE.Texture | null; tone: THREE.Color; gloss?: number }
/** Skin, mouth, teeth and eyes of one person. aInfo: kind (0 skin, 1 mouth, 2 teeth, 4 eye), openness to light, thinness, free. */
export function skinMaterial(S: Shared, face: Face, k: SkinLook, patch: Patch): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({ roughness: 0.5, metalness: 0 });
  const u = { uEx: { value: S.ex }, uEi: { value: face.ids }, uEa: { value: face.amounts }, uRows: { value: S.rows }, uSkin: { value: k.map }, uRelief: { value: S.relief }, uAge: { value: k.age }, uIris1: { value: k.iris[0] }, uIris2: { value: k.iris[1] }, uLook: { value: face.look }, uLids: { value: face.lids }, uGloss: { value: k.gloss ?? 1 }, uHands: { value: k.hands }, uTone: { value: k.tone } };
  m.onBeforeCompile = (q) => {
    const s = q as unknown as Shader; Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
      attribute vec4 aInfo; attribute vec2 aUv; varying vec2 vU; varying vec4 vI; varying vec3 vE, vEx, vEy; ${EXPRESS(SLOTS)}`)
      .replace('#include <beginnormal_vertex>', `vec3 objectNormal = normal, moved = position; vI = vec4(aInfo.x * 255., aInfo.yzw); vU = aUv; vE = normal;
        if (gl_VertexID < ${S.head}) { express(gl_VertexID, moved, objectNormal); objectNormal = normalize(objectNormal); }`)
      .replace('#include <skinnormal_vertex>', `#include <skinnormal_vertex>
        { mat3 em = mat3(1.);
        #ifdef USE_SKINNING
          em = mat3(skinMatrix);
        #endif
        vEx = normalMatrix * (em * vec3(1., 0., 0.)); vEy = normalMatrix * (em * vec3(0., 1., 0.)); }`)
      .replace('#include <begin_vertex>', 'vec3 transformed = moved;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      varying vec2 vU; varying vec4 vI; varying vec3 vE, vEx, vEy; uniform sampler2D uSkin, uRelief, uHands; uniform vec3 uTone; uniform float uAge, uGloss; uniform vec3 uIris1, uIris2; uniform vec4 uLook, uLids; float gK, gAo, gWet, gThin, gDull; vec3 gSoft; ${''}`)
      .replace('#include <bumpmap_pars_fragment>', `#include <bumpmap_pars_fragment>\n${COMMON}`)
      .replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>
        // Light sinks into skin and comes out again a little further on, red the furthest.
        vec3 sink(float c, float w) { vec3 k = vec3(.42, .16, .09) * w; vec3 d = clamp((c + k) / ((1. + k) * (1. + k)), 0., 1.); return d; }
        void RE_Direct_Flesh(const in IncidentLight L, const in vec3 P, const in vec3 N, const in vec3 Vd, const in vec3 cc, const in PhysicalMaterial M, inout ReflectedLight o) {
          float nl = dot(N, L.direction), sl = dot(gSoft, L.direction); vec3 E = L.color;
          if (gK < 1.5) { vec3 d = mix(sink(nl, 1.), sink(sl, 1.), vec3(.75, .4, .25)); o.directDiffuse += E * d * M.diffuseColor * RECIPROCAL_PI;
            // thin places (ears) glow when the light is behind them
            float back = pow(saturate(dot(-L.direction, Vd) * .5 + .5), 3.) * saturate(.35 - sl * .8) * gThin; o.directDiffuse += E * back * vec3(1.1, .22, .10) * M.diffuseColor * RECIPROCAL_PI; }
          else o.directDiffuse += E * saturate(nl * .8 + .2) * M.diffuseColor * RECIPROCAL_PI;
          PhysicalMaterial A = M; float s = saturate(nl); vec3 F = normalize(mix(N, gSoft, smoothstep(.25, -.55, dot(L.direction, Vd)))); // light from behind glides over the pores
          if (gK < .5) { A.roughness = min(1., M.roughness * 1.28); vec3 a = BRDF_GGX(L.direction, Vd, F, A); A.roughness = M.roughness * .62; vec3 b = BRDF_GGX(L.direction, Vd, F, A); o.directSpecular += E * s * mix(a, b, .32) * gAo * gDull; }
          else o.directSpecular += E * s * BRDF_GGX(L.direction, Vd, N, A) * gAo;
        }
        #undef RE_Direct
        #define RE_Direct RE_Direct_Flesh`)
      .replace('#include <color_fragment>', `
        gK = floor(vI.x + .5); gAo = saturate(vI.y); gThin = saturate(vI.z); gWet = 0.; gDull = 1.; float rough = .5, high = 0.; vec3 base, eyeN = vec3(0.);
        if (gK < 3.5) { base = texture2D(uSkin, vU).rgb; vec2 ru = vec2(clamp(vU.x, .003, .997) * .5, vU.y / 3.); vec3 rl = vec3(texture2D(uRelief, vec2(vU.x, (vU.y * 2. + 1.) / 3.)).r, texture2D(uRelief, ru).r, texture2D(uRelief, ru + vec2(.5, 0.)).r); high = (rl.r - .5) * .00060 - (.5 - min(rl.g, .5)) * .0021 * uAge; rough = mix(.68, .33, rl.b) / uGloss; if (gK < .5) gDull = smoothstep(.08, .36, rl.b); if (gK > .5) rough = gK > 1.5 ? .30 : .26;
          if (gK > 1.5) { // teeth: warm at the gum, a little see-through at the edge; light runs about between them, so the gaps are never black
            base *= mix(vec3(1.), vec3(.97, .86, .70), smoothstep(.35, 1.05, gThin)); base = mix(base * vec3(.90, .92, .96), base, smoothstep(.0, .20, gThin)); base *= mix(vec3(.62, .46, .38), vec3(1.), smoothstep(.02, .50, gAo)); gAo = mix(.26, 1., gAo); gThin = 0.; } }
        else if (gK > 4.5) { vec3 h = texture2D(uHands, vU).rgb; base = uTone * h * 2.; float l = dot(h, vec3(.4)); high = l * .0011; rough = .5; gK = 0.; }
        else {
          // the eye: vE is the direction from its middle, before it turns
          vec3 d = normalize(vE), vw = normalize(vViewPosition), ez = normalize(cross(vEx, vEy)); vec3 vl = vec3(dot(vw, normalize(vEx)), dot(vw, normalize(vEy)), dot(vw, ez)); float R = .405, rr = length(d.xy) / R; vec2 q = d.xy;
          // the iris lies behind the clear front of the eye
          float deep = smoothstep(1.05, .2, rr); q -= vl.xy / max(vl.z, .35) * .085 * deep; float ri = length(q) / R, an = atan(q.y, q.x), px = fwidth(ri);
          float f1 = no(vec2(an * 13. + 40., ri * 2.6)), f2 = no(vec2(an * 31. + 9., ri * 4. + 3.)), fib = f1 * .6 + f2 * .4;
          vec3 ir = mix(uIris1, uIris2, smoothstep(.36, .60, ri + (f1 - .5) * .28)); ir *= .55 + .95 * fib; ir *= mix(1., .20, smoothstep(.76, .99, ri)); 
          float pu = .40 + uLook.z; ir *= smoothstep(pu - .03 - px, pu + .035 + px, ri);
          // light gathers on the side away from the lamp
          ir *= 1. + .9 * smoothstep(.3, .9, ri) * smoothstep(.25, -.75, q.y / R);
          float ve = no(vec2(d.x * 26., d.y * 9.)) * no(vec2(d.x * 60. + 9., d.y * 24.)); vec3 sc = vec3(.60, .55, .50); sc = mix(sc, vec3(.62, .34, .27), smoothstep(.42, .95, abs(d.x)) * .45); sc = mix(sc, vec3(.55, .16, .12), smoothstep(.40, .62, ve) * .28 * smoothstep(.35, .8, abs(d.x)));
          base = mix(ir, sc, smoothstep(.93 - px, 1.045 + px, rr)); base *= mix(1., .86, smoothstep(1.30, 1.02, rr) * step(1., rr));
          // shade of the lids and lashes
          float cy = cos(uLook.y), sy = sin(uLook.y); vec3 w = vec3(d.x, d.y * cy - d.z * sy, d.y * sy + d.z * cy); float up = uLids.x - w.y, dn = w.y - uLids.y; float sh = mix(.16, 1., smoothstep(-.06, .46, up)) * mix(.55, 1., smoothstep(-.02, .16, dn)) * mix(1., .35, smoothstep(.50, .92, abs(d.x))); gAo *= sh; rough = .09; gWet = 1.;
          eyeN = normalize(d + vec3(d.xy * (.55 * smoothstep(1.18, .80, rr)), 0.)); eyeN = normalize(normalize(vEx) * eyeN.x + normalize(vEy) * eyeN.y + ez * eyeN.z);
          base *= mix(.42, 1., sh);
        }
        if (gK < .5) base = mix(vec3(dot(base, vec3(.30, .59, .11))), base, .90);
        diffuseColor.rgb = base;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = rough;')
      .replace('#include <normal_fragment_maps>', 'gSoft = normal; if (gK < 1.5) normal = tilt(normal, high, smoothstep(.05, .62, abs(dot(normal, normalize(vViewPosition))))); else if (gK > 3.5) { normal = eyeN; }')
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.specularColor = material.specularColorBlended = vec3(gK > 1.5 ? .04 : .026);')
      .replace('#include <aomap_fragment>', `
        { vec3 many = gK < 1.5 ? mix(vec3(gAo), pow(vec3(gAo), vec3(.70, .93, 1.)), .8) : vec3(gAo); reflectedLight.indirectDiffuse *= many; reflectedLight.directDiffuse *= mix(vec3(1.), many, .45); float so = saturate(pow(dotNVms + gAo, exp2(-16. * material.roughness - 1.)) - 1. + gAo); reflectedLight.indirectSpecular *= so * (gK > 3.5 ? 1. : .85) * gDull;
          // the lamp mirrored in the wet eye: without this small light eyes look dead
          if (gWet > .5) { vec3 r = reflect(-normalize(vViewPosition), normal); vec3 l = vec3(-.4205, .5507, .7210), sx = vec3(.8637, 0., .5040), sy = cross(l, sx); vec2 q = vec2(dot(r, sx), dot(r, sy)); float a = step(0., dot(r, l)) * smoothstep(.27, .19, abs(q.x)) * smoothstep(.155, .095, abs(q.y)); reflectedLight.directSpecular += a * saturate(gAo * 2.2) * irradiance * .95; } }`);
    patch?.(s);
  };
  m.customProgramCacheKey = () => 'flesh-skin'; return m;
}

export interface HairLook { colour: THREE.Color; gloss?: number }
const TILES = /* glsl */`
  // The picture is grey and twice as high: above where hair is, below how light each strand is.
  float cover(sampler2D s, vec2 u) { vec2 d = fwidth(u) * 1024.; float lod = max(0., log2(max(d.x, d.y))), k = u.y > .31 || (u.x > .625 && u.x < .75) ? .16 : 0.; return texture2D(s, vec2(u.x, .5 + .5 * clamp(u.y, .002, .998))).r * (1. + k * lod); }`;
/** From this much hair on, a spot is solid. Everything thinner is laid over it softly in a second go. */
const SOLID = 0.5;
/** Hair, beard, brows and lashes. soft: only the fine ends and edges, blended over the solid part. aF: light that arrives, place along the strand, number of the lock, grey. aBind: point of the head it moves with. */
/** alone: without the soft second go (phones), then thinner hair counts as solid too. */
export function hairMaterial(S: Shared, face: Face, k: HairLook, patch: Patch, soft: boolean, alone = false): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial(soft ? { roughness: 0.46, metalness: 0, side: THREE.DoubleSide, transparent: true, depthWrite: false } : { roughness: 0.46, metalness: 0, side: THREE.DoubleSide, alphaTest: alone ? 0.3 : SOLID, alphaToCoverage: true }); m.forceSinglePass = true;
  const u = { uEx: { value: S.ex }, uEi: { value: face.ids }, uEa: { value: face.amounts }, uRows: { value: S.rows }, uStrands: { value: S.strands }, uHair: { value: k.colour }, uGloss: { value: k.gloss ?? 1 } };
  m.onBeforeCompile = (q) => {
    const s = q as unknown as Shader; Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>
      attribute vec3 aT; attribute vec4 aF; attribute float aBind; varying vec2 vU; varying vec4 vF; varying vec3 vT; ${EXPRESS(SLOTS)}`)
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = normal, moved = position, nix; vU = uv; vF = aF; if (aBind < 65000.) express(int(aBind + .5), moved, nix);')
      .replace('#include <skinnormal_vertex>', `#include <skinnormal_vertex>
        { vec3 tt = aT;
        #ifdef USE_SKINNING
          tt = (skinMatrix * vec4(tt, 0.)).xyz;
        #endif
        vT = normalMatrix * tt; }`)
      .replace('#include <begin_vertex>', 'vec3 transformed = moved;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
      varying vec2 vU; varying vec4 vF; varying vec3 vT; uniform sampler2D uStrands; uniform vec3 uHair; uniform float uGloss; vec3 hT, hN, hC; float hS, hI, hA; ${TILES}`)
      .replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>
        // Two bands of shine: a clear one from the surface of the strands, and a broad one that went through them and took their colour.
        void RE_Direct_Hair(const in IncidentLight L, const in vec3 P, const in vec3 N, const in vec3 Vd, const in vec3 cc, const in PhysicalMaterial M, inout ReflectedLight o) {
          vec3 h = normalize(L.direction + Vd); float tl = dot(hT, L.direction), nl = dot(hN, L.direction), open = smoothstep(-.45, .65, nl), side = sqrt(max(0., 1. - tl * tl));
          o.directDiffuse += L.color * mix(open, side, .3) * smoothstep(-.8, .0, nl) * M.diffuseColor * RECIPROCAL_PI;
          float a = dot(normalize(hT + hN * (hS - .10)), h), b = dot(normalize(hT + hN * (hS + .13)), h), s1 = pow(max(0., 1. - a * a), 70.), s2 = pow(max(0., 1. - b * b), 11.), far = pow(saturate(dot(-L.direction, Vd)), 5.);
          o.directSpecular += L.color * hA * open * uGloss * (s1 * .030 * (.35 + 1.3 * hI) + s2 * (hC * .55 + .0035));
          o.directSpecular += L.color * far * side * (hC * 1.2 + vec3(.012, .006, .003)) * hA;
        }
        #undef RE_Direct
        #define RE_Direct RE_Direct_Hair`)
      .replace('#include <color_fragment>', `
        hI = texture2D(uStrands, vec2(vU.x, .5 * vU.y)).r; diffuseColor.a = cover(uStrands, vU); if (vU.y > .3126) diffuseColor.a *= smoothstep(0., .035 + .11 * hI, vF.y + .015); ${soft ? `if (diffuseColor.a < .035 || diffuseColor.a > ${SOLID + 0.1}) discard; { vec2 d = fwidth(vU) * 1024.; float far = smoothstep(.4, 2.4, log2(max(1., max(d.x, d.y)))); diffuseColor.a = min(1., diffuseColor.a * mix(${(1 / SOLID).toFixed(2)}, 1.3, far)); }` : ''} float num = fract(sin(floor(vU.x * 300.) * 12.9898 + vF.z * 78.2) * 43758.5), old = vF.w > .02 ? mix(smoothstep(1. - vF.w - .3, 1. - vF.w + .3, num), vF.w, smoothstep(.25, .9, fwidth(vU.x) * 300.)) : 0.;
        hC = (uHair + .0025) * (.45 + 1.5 * hI * hI) * (.8 + .4 * vF.z); hC = mix(hC, hC * vec3(1.55, 1.2, 1.), vF.y * .35); hC = mix(hC, vec3(.15, .145, .138) * (.35 + .9 * hI), old); hA = saturate(vF.x) * mix(.35, 1., smoothstep(.15, .65, hI)); diffuseColor.rgb = hC;`)
      .replace('#include <normal_fragment_maps>', `hN = normalize(vNormal); hT = normalize(vT); hS = (hI - .55) * .34 + (vF.z - .5) * .16;
        { vec3 vw = normalize(vViewPosition), over = vw - hT * dot(vw, hT); normal = normalize(mix(hN, normalize(over + hN * .35), .55)); }`)
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.specularColor = material.specularColorBlended = vec3(.046) * uGloss + hC * .5;')
      .replace('#include <aomap_fragment>', 'reflectedLight.indirectDiffuse *= hA; reflectedLight.directDiffuse *= mix(.35, 1., hA); reflectedLight.indirectSpecular *= hA * (.45 + 1.4 * hI);');
    patch?.(s);
  };
  m.customProgramCacheKey = () => (soft ? 'flesh-hair-soft' : 'flesh-hair'); return m;
}
/** For shadows: the same movement of the face, and light goes through between the hairs. */
export function shadowMaterial(S: Shared, face: Face, hair: boolean): THREE.MeshDepthMaterial {
  const m = new THREE.MeshDepthMaterial({ side: hair ? THREE.DoubleSide : THREE.FrontSide }), u = { uEx: { value: S.ex }, uEi: { value: face.ids }, uEa: { value: face.amounts }, uRows: { value: S.rows }, uStrands: { value: S.strands } };
  m.onBeforeCompile = (q) => {
    const s = q as unknown as Shader; Object.assign(s.uniforms, u);
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\n${hair ? 'attribute float aBind; varying vec2 vU;' : ''} ${EXPRESS(SLOTS)}`).replace('#include <begin_vertex>', `vec3 transformed = position, nix; ${hair ? 'vU = uv; if (aBind < 65000.) express(int(aBind + .5), transformed, nix);' : `if (gl_VertexID < ${S.head}) express(gl_VertexID, transformed, nix);`}`);
    if (hair) s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nvarying vec2 vU; uniform sampler2D uStrands;`).replace('#include <map_fragment>', 'if (texture2D(uStrands, vec2(vU.x, .5 + .5 * clamp(vU.y, .002, .998))).r < .42) discard;');
  };
  m.customProgramCacheKey = () => (hair ? 'flesh-shade-hair' : 'flesh-shade'); return m;
}
