/**
 * GLSL ES 1.00 sources for the world: terrain, roads, buildings, plants,
 * water, the sky and the shadow-map depth pass.
 *
 * Every lit fragment shader ends the same way, through the shared chunks
 * below: light (sun or moon with its shadow, hemisphere ambient, the
 * player's headlamps), then fog that fades to exactly the sky colour in that
 * direction, then exposure, an ACES-style tone curve and gamma. There is no
 * post-processing pass, so what a shader writes is what the player sees.
 *
 * Positions arrive relative to the camera (tile corner minus eye, added in
 * the vertex shader), so nothing here ever sees a large coordinate. Texture
 * coordinates that must line up across tiles get a per-tile phase that the
 * CPU wraps into 0..1.
 *
 * Precision: fragment shaders default to mediump. Values that need more
 * (eye-relative positions, road and wall coordinates in metres, shadow-map
 * coordinates) are declared with HP, which is highp wherever the device
 * offers it in fragment shaders. Uniforms that both stages declare carry the
 * same explicit precision, as GLSL ES requires.
 */

export interface ShaderOptions {
  /** OES_standard_derivatives is on. */
  deriv: boolean
  /** 0 none, 1 one bilinear tap, 2 four bilinear taps. */
  shadow: number
  /** 0 Low, 1 Medium, 2 High: extra detail where it is cheap to drop. */
  quality: number
  /**
   * The real ground, road and wall textures (render/worldtex.ts): 0 not loaded or
   * off, 1 one scale per material, 2 two scales and bump lighting, 3 that with the
   * detail kept out to a longer distance. World shaders only.
   */
  tex?: number
  /** The tree and bush impostors are drawn (their atlas is loaded). World shaders only. */
  imp?: boolean
}

function defines(o: ShaderOptions, frag: boolean): string {
  let s = ''
  if (frag && o.deriv) s += '#extension GL_OES_standard_derivatives : enable\n#define DERIV 1\n'
  if (o.shadow > 0) s += `#define SHADOWS ${o.shadow}\n`
  s += `#define QUALITY ${o.quality}\n`
  s += '#ifdef GL_FRAGMENT_PRECISION_HIGH\n#define HP highp\n#else\n#define HP mediump\n#endif\n'
  s += frag ? 'precision mediump float;\n' : 'precision highp float;\n'
  return s
}

/* ---------------------------------------------------------------------- */
/* Shared chunks                                                          */
/* ---------------------------------------------------------------------- */

/** Uniforms and helpers every world vertex shader uses. */
const VERT_COMMON = `
uniform HP mat4 uViewProj;
uniform HP vec3 uOff;
uniform HP mat4 uShadowMat;
uniform HP vec2 uShadowNrm;
vec3 srgbToLinear(vec3 c) { return pow(c, vec3(2.2)); }
// Shadow-map coordinates, nudged along the normal so a surface does not shadow itself.
vec3 shadowCoord(vec3 rel, vec3 n) {
  vec3 p = rel + n * (uShadowNrm.x + uShadowNrm.y * (1.0 - abs(n.y)));
  return (uShadowMat * vec4(p, 1.0)).xyz;
}
`

/** Sky gradient, fog, tone mapping and light — the end of every lit fragment shader. */
const FRAG_COMMON = `
uniform vec3 uSunDir;
uniform vec3 uSunCol;
uniform vec3 uAmbSky;
uniform vec3 uAmbGround;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uFogCol;
uniform vec3 uGlowDir;
uniform vec3 uGlowCol;
// x: fog per metre, y: cubic fog per metre, z: night, w: exposure
uniform vec4 uFogP;
// x: high contrast, y: share of windows lit, z: pixel angle (radians), w: time of day 0..1
uniform vec4 uMisc;
uniform HP vec3 uHeadPos;
uniform vec3 uHeadDir;
uniform vec3 uHeadCol;
// x: how wet the ground is, y: how hard it is raining, z: lightning, w: unused
uniform vec4 uWeather;

// The sky in direction d (unit), sun or moon glow included, no clouds.
// Fog uses this too, so fully fogged land is exactly the sky behind it.
vec3 skyGrad(vec3 d) {
  float y = d.y;
  float t = sqrt(clamp(y, 0.0, 1.0));
  vec3 c = mix(uHorizon, uZenith, t);
  c = mix(c, uFogCol, smoothstep(0.0, -0.22, y));
  float s = max(dot(d, uGlowDir), 0.0);
  float s2 = s * s;
  float s8 = s2 * s2;
  s8 *= s8;
  c += uGlowCol * (0.45 * s8 + 0.9 * pow(s, 48.0)) * (1.0 - 0.7 * t);
  return c;
}

// How much of the view is fogged after dist metres.
float fogAmount(float dist) {
  float x = dist * uFogP.y;
  return 1.0 - exp(-(dist * uFogP.x + x * x * x));
}

vec3 applyFog(vec3 c, vec3 rel, float dist) {
  vec3 dir = rel / max(dist, 0.001);
  return mix(c, skyGrad(dir), fogAmount(dist));
}

// Exposure, ACES-style filmic curve, gamma, and a little dither against banding.
vec3 finish(vec3 c) {
  c *= uFogP.w;
  c = (c * (2.51 * c + 0.03)) / (c * (2.43 * c + 0.59) + 0.14);
  c = pow(clamp(c, 0.0, 1.0), vec3(0.4545));
  // The grade: fuller colour and a little more contrast than the bare curve gives.
  float lum = dot(c, vec3(0.299, 0.587, 0.114));
  c = clamp(mix(vec3(lum), c, 1.2), 0.0, 1.0);
  c = mix(c, c * c * (3.0 - 2.0 * c), 0.34);
  vec2 q = fract(gl_FragCoord.xy * vec2(0.1031, 0.1030));
  q += dot(q, q.yx + 33.33);
  return c + (fract((q.x + q.y) * q.x) - 0.5) / 255.0;
}

vec3 ambient(vec3 n) {
  return mix(uAmbGround, uAmbSky, n.y * 0.5 + 0.5);
}

// The player's headlamps: one cone of light, aimed a little down the road.
vec3 headlamp(vec3 rel, vec3 n) {
  vec3 L = (uHeadPos - rel) * 0.1;
  float d2 = dot(L, L);
  if (d2 > 81.0) return vec3(0.0);
  float d = sqrt(d2);
  L /= max(d, 0.0001);
  float c = dot(-L, uHeadDir);
  float cone = smoothstep(0.78, 0.93, c) * 0.55 + smoothstep(0.93, 0.985, c) * 0.6;
  float lam = max(dot(n, L), 0.0);
  return uHeadCol * cone * lam / (0.25 + d2 * 2.0) * (1.0 - smoothstep(5.0, 9.0, d));
}

// Hash in 0..1 that behaves in mediump (no sine).
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

// Average of a unit-period pulse that is 1 on [a, b], over a window w wide
// centred on x: a box filter, so thin lines and small windows fade to their
// average instead of shimmering once they shrink below a pixel.
float pulseF(float x, float a, float b, float w) {
  w = max(w, 0.0001);
  float c = floor(x);
  float x0 = x - c - 0.5 * w;
  float x1 = x - c + 0.5 * w;
  float r = b - a;
  float i1 = floor(x1) * r + clamp(fract(x1) - a, 0.0, r);
  float i0 = floor(x0) * r + clamp(fract(x0) - a, 0.0, r);
  return (i1 - i0) / w;
}

// A single line of half width h at centre c, box-filtered over a footprint w.
float lineF(float x, float c, float h, float w) {
  w = max(w, 0.0001);
  float d = x - c;
  return (clamp(d + h, -0.5 * w, 0.5 * w) - clamp(d - h, -0.5 * w, 0.5 * w)) / w;
}
`

/** Shadow lookup: bilinear-weighted comparisons of the depth map, faded out at its limit. */
const SHADOW_CHUNK = `
#ifdef SHADOWS
uniform sampler2D uShadowTex;
// x: size in texels, y: 1 / size, z: fade start, w: fade end (metres from the eye)
uniform vec4 uShadowP;
uniform float uShadowBias;
varying HP vec3 vShadow;
float shadowTap(HP vec2 uv, HP float z) {
  return step(z, texture2D(uShadowTex, uv).r);
}
float shadowPCF(HP vec2 uv, HP float z) {
  HP vec2 t = uv * uShadowP.x - 0.5;
  vec2 f = fract(t);
  HP vec2 b = (floor(t) + 0.5) * uShadowP.y;
  HP float o = uShadowP.y;
  float a = shadowTap(b, z);
  float c = shadowTap(b + vec2(o, 0.0), z);
  float d = shadowTap(b + vec2(0.0, o), z);
  float e = shadowTap(b + vec2(o, o), z);
  return mix(mix(a, c, f.x), mix(d, e, f.x), f.y);
}
float shadowAt(float dist, float ndl) {
  HP vec3 s = vShadow;
  // Past where shadows have faded out, none of the filtering is needed.
  if (ndl <= 0.0 || dist >= uShadowP.w) return 1.0;
  if (s.x < 0.002 || s.x > 0.998 || s.y < 0.002 || s.y > 0.998 || s.z > 1.0) return 1.0;
  HP float z = s.z - uShadowBias * (1.0 + 2.0 * (1.0 - ndl));
  float v;
#if SHADOWS >= 2
  HP float o = uShadowP.y * 1.1;
  v = 0.25 * (shadowPCF(s.xy + vec2(-o, -o * 0.4), z) + shadowPCF(s.xy + vec2(o, o * 0.4), z)
    + shadowPCF(s.xy + vec2(-o * 0.4, o), z) + shadowPCF(s.xy + vec2(o * 0.4, -o), z));
#else
  v = shadowPCF(s.xy, z);
#endif
  return mix(v, 1.0, smoothstep(uShadowP.z, uShadowP.w, dist));
}
#else
float shadowAt(float dist, float ndl) { return 1.0; }
#endif
`

/**
 * The real textures (render/worldtex.ts). Each holds a material's colour over its
 * own mean, stored as sqrt(ratio / 4): D3/D1 give the ratio back, 1 on average.
 */
const WTEX_CHUNK = `
#ifdef WTEX
vec3 D3(vec3 t) { return 4.0 * t * t; }
float D1(float t) { return 4.0 * t * t; }
#define WFAR 1.0
// Keeps a colour detail's light and dark, and only k of its own hue.
vec3 chroma(vec3 d, float k) { return mix(vec3(dot(d, vec3(0.2126, 0.7152, 0.0722))), d, k); }
#if defined(DERIV) && defined(GL_FRAGMENT_PRECISION_HIGH) && WTEX >= 2
#define WBUMP 1
// Bump lighting from a height in metres, by its screen-space slopes (Mikkelsen's surface gradient).
// Positions are scaled to about a pixel so nothing underflows in half floats.
vec3 bumpN(vec3 n, HP vec3 rel, float h, float dist) {
  HP float s = 1.0 / max(dist * uMisc.z, 0.0001);
  HP vec3 dpx = dFdx(rel) * s;
  HP vec3 dpy = dFdy(rel) * s;
  HP float hx = dFdx(h) * s;
  HP float hy = dFdy(h) * s;
  HP vec3 r1 = cross(dpy, n);
  HP vec3 r2 = cross(n, dpx);
  HP float det = dot(dpx, r1);
  HP vec3 g = (det < 0.0 ? -1.0 : 1.0) * (hx * r1 + hy * r2);
  HP vec3 o = abs(det) * n - g;
  return dot(o, o) > 1e-8 ? normalize(o) : n;
}
#endif
#endif
`

/** The pixel footprint of a coordinate, with a distance-based estimate when derivatives are missing. */
const FOOTPRINT = `
#ifdef DERIV
#define FW(x, est) fwidth(x)
#else
#define FW(x, est) (est)
#endif
`

/* ---------------------------------------------------------------------- */
/* Terrain                                                                */
/* ---------------------------------------------------------------------- */

/** Interleaved gradient noise: a screen-space threshold for dithered fades. */
const IGN = `
float ign(vec2 f) { return fract(52.9829189 * fract(dot(f, vec2(0.06711056, 0.00583715)))); }
`

/**
 * A tile swapping detail levels: for a moment both builds are drawn, the old one dissolving pixel by pixel as the
 * new one fills in. x: how far through (negative: no swap under way), y: 1 for the old build, 0 for the new.
 */
const XFADE_CHUNK = `
uniform vec2 uXFade;
${IGN}
void lodFade() {
  if (uXFade.x < 0.0) return;
  bool lo = ign(gl_FragCoord.xy + vec2(3.0, 13.0)) < uXFade.x;
  if (uXFade.y > 0.5 ? lo : !lo) discard;
}
`

/**
 * Where a tile blends into the next coarser level: the Chebyshev distance of a point from the car, against the
 * level's band (x: where blending starts, y: 1 / the band's width). uCar is the car from the eye (x, z).
 */
/** Fades a tile's contents out (dithered) between uEdge.x and uEdge.x + 1 / uEdge.y metres from the eye. */
const EDGE_CHUNK = `
uniform vec2 uEdge;
void edgeFade(float dist) {
  if (dist <= uEdge.x) return;
  float g = fract(52.9829189 * fract(dot(gl_FragCoord.xy + vec2(11.0, 5.0), vec2(0.06711056, 0.00583715))));
  if (g < (dist - uEdge.x) * uEdge.y) discard;
}
`

const MORPH_CHUNK = `
uniform vec2 uMorph;
uniform vec2 uCar;
float lodMorph(vec3 rel) {
  float dv = max(abs(rel.x - uCar.x), abs(rel.z - uCar.y));
  return clamp((dv - uMorph.x) * uMorph.y, 0.0, 1.0);
}
`

const TERRAIN_VS = `
attribute vec3 aPos;
attribute vec4 aNK;
attribute vec4 aCol;
// What the next coarser level shows here: height difference, normal and woodland weight x 100, ground kind weights, colour.
attribute float aDH;
attribute vec4 aNK2;
attribute vec4 aW2;
attribute vec4 aCol2;
${MORPH_CHUNK}
// Phases of the detail scales for this tile: macro.xy, mid.xy, fine.xy, unused.
uniform HP vec4 uTexA;
uniform HP vec4 uTexB;
varying HP vec4 vRel;
varying vec3 vNrm;
varying vec3 vCol;
varying vec4 vW;
varying float vF;
varying HP vec4 vUV1;
varying HP vec4 vUV2;
#ifdef SHADOWS
varying HP vec3 vShadow;
#endif
void main() {
  vec3 rel = aPos + uOff;
  // Toward the edge of this level's range the ground becomes, smoothly, what the coarser level will show.
  float m = lodMorph(rel);
  rel.y += aDH * m;
  vec3 n = normalize(mix(aNK.xyz, aNK2.xyz, m));
  float k = aNK.w;
  // One weight per kind of ground so neighbouring kinds blend smoothly; dirt is what is left.
  vW = mix(vec4(step(abs(k), 0.5), step(abs(k - 1.0), 0.5), step(abs(k - 2.0), 0.5), step(abs(k - 3.0), 0.5)), aW2, m);
  // the woods' floor (5): grass to the procedural look, leaf litter to the textured one
  vF = mix(step(abs(k - 5.0), 0.5), aNK2.w * 0.01, m);
  vUV1 = vec4(uTexA.xy + aPos.xz * (1.0 / 173.0), uTexA.zw + aPos.xz * (1.0 / 23.7));
  // zw: the tile in tile units; every texture period divides the tile, so it needs no phase.
  vUV2 = vec4(uTexB.xy + aPos.xz * (1.0 / 4.9), aPos.xz * (1.0 / 128.0));
  vCol = srgbToLinear(mix(aCol.rgb, aCol2.rgb, m));
  vNrm = n;
  vRel = vec4(rel, aPos.y + aDH * m);
#ifdef SHADOWS
  vShadow = shadowCoord(rel, n);
#endif
  gl_Position = uViewProj * vec4(rel, 1.0);
}
`

const TERRAIN_FS = `
uniform sampler2D uNoise;
#ifdef WTEX
uniform sampler2D uTxForest;
uniform sampler2D uTxMeadow;
uniform sampler2D uTxRS;
uniform sampler2D uTxSG;
#endif
varying HP vec4 vRel;
varying vec3 vNrm;
varying vec3 vCol;
varying vec4 vW;
varying float vF;
varying HP vec4 vUV1;
varying HP vec4 vUV2;
void main() {
  HP vec3 rel = vRel.xyz;
  float dist = length(rel * 0.01) * 100.0;
  vec3 n = normalize(vNrm);
  vec4 mac = texture2D(uNoise, vUV1.xy);
  vec4 mid = texture2D(uNoise, vUV1.zw);
  vec4 fin = texture2D(uNoise, vUV2.xy);
  float wg = vW.x;
  float ws = vW.y;
  float wr = vW.z;
  float wn = vW.w;
  float wf = vF;
  float wd = max(0.0, 1.0 - wg - wf - ws - wr - wn);
  float patchy = mac.g - 0.5;

#ifndef WTEX
  wg += wf;
  wf = 0.0;
  // Detail brightness for each kind of ground.
  float grass = (0.8 + 0.34 * mid.r) * (0.88 + 0.26 * fin.a) * (0.92 + 0.16 * fin.r);
  HP float strata = sin(vRel.w * 3.1 + mid.r * 5.0 + fin.r * 1.5);
  float rock = (0.7 + 0.5 * mid.r * fin.r + 0.08 * strata) * (0.9 + 0.2 * fin.a);
  HP float rip = sin(dot(vUV2.xy, vec2(20.0, 8.0)) + mid.r * 9.0);
  float sand = 1.0 + 0.045 * rip + 0.07 * (fin.a - 0.5) + 0.05 * (mid.r - 0.5);
  float snow = 1.0 + 0.04 * (mid.r - 0.5) + 0.03 * (fin.r - 0.5);
  float stones = smoothstep(0.32, 0.12, fin.b);
  float dirt = (0.78 + 0.32 * mid.r) * (0.9 + 0.18 * fin.a) + 0.18 * stones;
  float det = wg * grass + ws * sand + wr * rock + wn * snow + wd * dirt;
  vec3 col = vCol * det;
#else
  // Real ground (Poly Haven photographs), each at a fine and a coarse scale that fade out with
  // distance into the colour the land already has, so the far world looks as it always did.
  HP vec2 tw = vUV2.zw;
  float nearF = 1.0 - smoothstep(20.0 * WFAR, 80.0 * WFAR, dist);
  float midF = 1.0 - smoothstep(50.0 * WFAR, 220.0 * WFAR, dist);
  float farF = 1.0 - smoothstep(180.0 * WFAR, 650.0 * WFAR, dist);
  vec3 det = vec3(0.0);
  float hgt = 0.0;
  if (wg > 0.003) {
    // Grass: the meadow seen from above at 16 m, with grass and litter close up at 3.2 m.
    vec4 a = texture2D(uTxForest, tw * 40.0);
    vec4 b = texture2D(uTxMeadow, vec2(tw.y, -tw.x) * 8.0);
    det += wg * vCol * mix(vec3(1.0), chroma(D3(a.rgb), 0.5), nearF * 0.8) * mix(vec3(1.0), chroma(D3(b.rgb), 0.3), midF * 0.75);
    hgt += wg * (a.a - 0.5) * 0.04 * nearF;
  }
  if (wf > 0.003) {
    // The woods' floor: leaf litter at 3.2 m and again at 12.8 m, in the litter's own colour near by.
    vec4 a = texture2D(uTxForest, tw * 40.0);
#if WTEX >= 2
    vec3 b = D3(texture2D(uTxForest, vec2(-tw.y, tw.x) * 10.0).rgb);
#else
    vec3 b = vec3(1.0);
#endif
    vec3 litter = vec3(0.29, 0.246, 0.12);
    vec3 tint = mix(vCol, litter * (dot(vCol, vec3(0.3, 0.6, 0.1)) / 0.2445), 0.55 * farF);
    det += wf * tint * mix(vec3(1.0), chroma(D3(a.rgb), 0.85), midF * 0.95) * mix(vec3(1.0), chroma(b, 0.6), farF * 0.6);
    hgt += wf * (a.a - 0.5) * 0.05 * nearF;
  }
  if (wr > 0.003) {
    // Rock at 8 m and 25.6 m.
    vec4 a = texture2D(uTxRS, tw * 16.0);
#if WTEX >= 2
    float b = D1(texture2D(uTxRS, vec2(-tw.y, tw.x) * 5.0).r);
#else
    float b = 1.0;
#endif
    det += wr * vCol * mix(1.0, D1(a.r), midF) * mix(1.0, b, farF * 0.8);
    hgt += wr * (a.g - 0.5) * 0.4 * midF;
  }
  if (ws > 0.003) {
    // Sand: rippled beach at 21 m, pebbles and grit at 2.56 m.
    vec4 a = texture2D(uTxSG, tw * 50.0);
#if WTEX >= 2
    float b = D1(texture2D(uTxRS, vec2(tw.y, -tw.x) * 6.0).b);
#else
    float b = 1.0;
#endif
    det += ws * vCol * mix(1.0, D1(a.b), nearF * 0.55) * mix(1.0, b * b, farF * 0.8);
    hgt += ws * (a.a - 0.5) * 0.02 * nearF;
  }
  if (wn > 0.003) {
    // Snow at 8 m and 25.6 m.
    vec4 a = texture2D(uTxSG, tw * 16.0);
#if WTEX >= 2
    float b = D1(texture2D(uTxSG, vec2(-tw.y, tw.x) * 5.0).r);
#else
    float b = 1.0;
#endif
    det += wn * vCol * mix(1.0, D1(a.r), midF * 0.45) * mix(1.0, b, farF * 0.35);
    hgt += wn * (a.g - 0.5) * 0.08 * midF;
  }
  if (wd > 0.003) {
    // Packed earth and gravel at 2.56 m and 10.7 m.
    vec4 a = texture2D(uTxSG, tw * 50.0);
#if WTEX >= 2
    float b = D1(texture2D(uTxSG, vec2(tw.y, -tw.x) * 12.0).b);
#else
    float b = 1.0;
#endif
    det += wd * vCol * mix(1.0, D1(a.b), nearF * 0.9) * mix(1.0, b, midF * 0.6);
    hgt += wd * (a.a - 0.5) * 0.03 * nearF;
  }
  vec3 col = det * (0.9 + 0.2 * mid.r);
#ifdef WBUMP
  n = bumpN(n, rel, hgt, dist);
#endif
#endif
  // Large, soft patches: grass dries to straw in places, sand and rock shift in tone.
  col *= 1.0 + patchy * (0.28 * wg + 0.12 * (ws + wr + wd + wf) + 0.03 * wn);
  col = mix(col, col * vec3(1.16, 1.06, 0.72), wg * smoothstep(0.1, 0.35, patchy) * 0.6);
  // Snow and sand are smoother and a touch brighter.
  col *= 1.0 + 0.06 * (ws + wn);

#if QUALITY > 0 && !defined(WTEX)
  // Bumps from the noise: strongest on rock, slight on grass.
  float e = 0.012;
  float hx = texture2D(uNoise, vUV1.zw + vec2(e, 0.0)).r;
  float hz = texture2D(uNoise, vUV1.zw + vec2(0.0, e)).r;
  float bump = 0.9 * wr + 0.3 * wd + 0.22 * wg + 0.12 * ws + 0.05 * wn;
  n = normalize(n + vec3(mid.r - hx, 0.0, mid.r - hz) * bump * 4.0);
#endif

  float ndl = dot(n, uSunDir);
  float sh = shadowAt(dist, ndl);
  vec3 light = uSunCol * max(ndl, 0.0) * sh + ambient(n) + headlamp(rel, n);
  // Wet ground is darker.
  vec3 c = col * light * (1.0 - 0.2 * uWeather.x);
  // A glint on snow and fine sand toward the sun.
  vec3 v = -rel / max(dist, 0.001);
  vec3 h = normalize(uSunDir + v);
  float sp = pow(max(dot(n, h), 0.0), 40.0) * (0.12 * wn + 0.05 * ws) + pow(fin.a, 14.0) * 0.8 * wn * max(ndl, 0.0);
  c += uSunCol * sp * sh;
  c = applyFog(c, rel, dist);
  gl_FragColor = vec4(finish(c), 1.0);
}
`

/* ---------------------------------------------------------------------- */
/* Roads                                                                  */
/* ---------------------------------------------------------------------- */

const ROAD_VS = `
attribute vec3 aPos;
attribute vec2 aUV;
attribute vec2 aStreet;
attribute vec4 aNC;
attribute vec4 aCF;
varying HP vec3 vRel;
varying HP vec4 vUV;
varying vec4 vNC;
varying vec4 vCF;
#ifdef SHADOWS
varying HP vec3 vShadow;
#endif
void main() {
  vec3 rel = aPos + uOff;
  vec3 n = normalize(aNC.xyz + vec3(0.0, 0.001, 0.0));
  float along = aUV.y;
#ifndef GL_FRAGMENT_PRECISION_HIGH
  // Without highp in the fragment stage, keep "metres along" small: open
  // roads are a few hundred metres per tile, so one wrap per period is rare.
  along = mod(along, 240.0);
#endif
  vUV = vec4(aUV.x, along, aStreet);
  vNC = vec4(n, aNC.w);
  vCF = vec4(srgbToLinear(aCF.rgb / 255.0), aCF.a);
  vRel = rel;
#ifdef SHADOWS
  vShadow = shadowCoord(rel, n);
#endif
  gl_Position = uViewProj * vec4(rel, 1.0);
}
`

const ROAD_FS = `
${EDGE_CHUNK}
uniform sampler2D uNoise;
#ifdef WTEX
uniform sampler2D uTxAP;
uniform sampler2D uTxSG;
uniform sampler2D uTxForest;
#endif
varying HP vec3 vRel;
varying HP vec4 vUV;
varying vec4 vNC;
varying vec4 vCF;

float bit(float f, float b) { return mod(floor(f / b), 2.0); }

void main() {
  HP vec3 rel = vRel;
  float dist = length(rel * 0.01) * 100.0;
  // Near the edge of the loaded world a tile's contents thin away, so tiles arriving out there never pop in.
  edgeFade(dist);
  vec3 n = normalize(vNC.xyz);
  vec3 v = -rel / max(dist, 0.001);
  HP float u = vUV.x;
  HP float al = vUV.y;
  float slen = vUV.z;
  float jf = vUV.w;
  float cls = vNC.w;
  float flags = vCF.w;
  float au = abs(u);
  // Pixel footprint across and along, for filtering the paint.
  float est = dist * uMisc.z / max(abs(dot(n, v)), 0.08);
  float fu = FW(u, est);
  float fv = FW(al, est);

  float hw = cls < 0.5 ? 8.4 : cls < 1.5 ? 4.4 : cls < 2.5 ? 3.1 : cls < 3.5 ? 5.4 : 1000.0;
  float laneW = cls < 0.5 ? 3.7 : cls < 1.5 ? 3.6 : cls < 2.5 ? 2.7 : 3.4;
  bool jverge = bit(flags, 4.0) > 0.5;
  // A super highway: how far it has widened (0..1) into three lanes each way either side of a median, told as minus
  // that (a street's slot holds its length, never negative); a turning gap opens the median. Measured from the
  // median's edge (cu) the lanes are laid out as on any highway.
  float sw = cls < 0.5 ? clamp(-slen, 0.0, 1.0) : 0.0;
  float med = 3.2 * sw;
  float cu = au - med;
  hw += 6.9 * sw;
  bool medTop = sw > 0.005 && au < med && jf < 0.5;

  // Tarmac: grain, repairs, and wheel tracks a shade darker down each lane.
  vec4 g1 = texture2D(uNoise, vec2(u, al) * 0.31);
  vec4 g2 = texture2D(uNoise, vec2(u, al) * 0.023 + 0.37);
#ifndef WTEX
  vec3 tar = vec3(0.052, 0.053, 0.058) * (0.86 + 0.28 * g1.a) * (0.9 + 0.2 * g1.r) * (0.88 + 0.24 * g2.g);
#else
  // Real asphalt (Poly Haven) laid along the road at 3.2 m, again at 12.8 m across it, cracks and all.
  float nearF = 1.0 - smoothstep(25.0 * WFAR, 90.0 * WFAR, dist);
  float midF = 1.0 - smoothstep(60.0 * WFAR, 300.0 * WFAR, dist);
  vec4 as1 = texture2D(uTxAP, vec2(u, al) * 0.3125);
#if WTEX >= 2
  float as2 = D1(texture2D(uTxAP, vec2(al, -u) * 0.078125).r);
#else
  float as2 = 1.0;
#endif
  vec3 tar = vec3(0.058, 0.059, 0.062) * mix(1.0, D1(as1.r), midF * 0.9) * mix(1.0, as2, midF * 0.5) * (0.9 + 0.2 * g2.g);
  float hgt = (as1.g - 0.5) * 0.008 * nearF;
  vec4 gr = vec4(0.5);
  if (cls > 1.5 && cls < 2.5 || au > hw - 0.3 || jverge) gr = texture2D(uTxSG, vec2(u, al) * 0.39);
#endif
  float lp = mod(cls < 0.5 ? max(cu, 0.0) : au, laneW) - laneW * 0.5;
  float track = smoothstep(0.42, 0.12, abs(abs(lp) - 0.82)) * step(cls, 3.5);
  tar *= 1.0 - 0.14 * track;
  vec3 col = tar;
  float rough = 1.0;

  if (cls > 1.5 && cls < 2.5) {
    // Dirt track: packed earth, two ruts, a grassy hump down the middle.
    vec3 earth = mix(vec3(0.25, 0.17, 0.095), vCF.rgb, 0.3);
    float rut = smoothstep(0.55, 0.15, abs(au - 0.85));
#ifndef WTEX
    earth *= (0.8 + 0.35 * g1.r) * (0.9 + 0.2 * g1.a) * (1.0 - 0.22 * rut);
    earth += 0.05 * smoothstep(0.3, 0.1, g1.b) * vec3(0.9, 0.85, 0.75);
#else
    // Gravel and packed sand (Poly Haven) at 2.56 m.
    earth *= mix(1.0, D1(gr.b), midF) * (0.9 + 0.15 * g1.r) * (1.0 - 0.22 * rut);
    hgt = (gr.a - 0.5) * 0.03 * nearF * (1.0 - 0.6 * rut);
#endif
    col = mix(earth, vCF.rgb * (0.85 + 0.3 * g2.g), smoothstep(0.45, 0.15, au) * 0.55);
  }

  // Paint, by class.
  vec3 white = vec3(0.68, 0.68, 0.64);
  vec3 yellow = vec3(0.7, 0.44, 0.045);
  float hc = uMisc.x;
  float wear = 0.82 + 0.18 * g1.r;
#ifdef WTEX
  // Paint wears off where the surface is rough and low.
  wear *= mix(1.0, smoothstep(0.15, 0.55, as1.g) * 0.6 + 0.4, nearF);
#endif
  float pw = 0.0;
  float py = 0.0;
  if (cls < 0.5) {
    // (the line along the median breaks where it opens for turning)
    float dash = pulseF(al / 12.0, 0.0, 0.25, fv / 12.0);
    py = lineF(cu, 0.2, 0.065, fu) * (sw > 0.005 && jf > 0.5 ? 0.0 : 1.0);
    pw = lineF(cu, 3.7, 0.07, fu) * dash;
    pw += lineF(cu, 7.4, 0.07, fu) * dash * smoothstep(0.55, 0.7, sw);
    pw += lineF(cu, 7.95 + 3.7 * sw, 0.09, fu);
  } else if (cls < 1.5) {
    py = lineF(u, 0.0, 0.07, fu) * pulseF(al / 12.0, 0.0, 0.3, fv / 12.0);
    pw = lineF(au, 4.08, 0.08, fu);
  } else if (cls > 2.5 && cls < 3.5) {
    // Streets: dashed centre line that stops short of each junction,
    // parking bays along the kerbs, and stop lines and crossings at the ends.
    float ja = bit(jf, 1.0);
    float jb = bit(jf, 2.0);
    float s0 = ja > 0.5 ? 7.0 : 0.0;
    float s1 = jb > 0.5 ? slen - 7.0 : slen;
    float inside = step(s0, al) * step(al, s1);
    pw = lineF(u, 0.0, 0.06, fu) * pulseF(al / 6.0, 0.0, 0.5, fv / 6.0) * inside;
    float bays = step(8.8, al) * step(al, slen - 9.0);
    float bay = lineF(au, hw - 2.2, 0.05, fu) + lineF(au, hw - 1.1, 1.1, fu) * pulseF((al - 8.8) / 6.4 + 0.004, 0.0, 0.012, fv / 6.4);
    pw += clamp(bay, 0.0, 1.0) * bays * 0.45;
    // stop line across the lanes heading into the junction (right-hand traffic)
    float stopB = jb * step(0.0, u) * lineF(al, slen - 5.35, 0.25, fv) * step(au, hw - 0.2);
    float stopA = ja * step(u, 0.0) * lineF(al, 5.35, 0.25, fv) * step(au, hw - 0.2);
    // zebra: stripes running with the traffic, across the full width
    float zebra = pulseF(u / 1.1 + 0.25, 0.0, 0.5, fu / 1.1) * step(au, hw - 0.35);
    float zB = jb * step(slen - 4.6, al) * step(al, slen - 1.4);
    float zA = ja * step(1.4, al) * step(al, 4.6);
    pw += stopA + stopB + zebra * (zA + zB);
  }
  pw = clamp(pw, 0.0, 1.0) * wear * mix(0.88, 1.0, hc);
  py = clamp(py, 0.0, 1.0) * wear * mix(0.88, 1.0, hc);
  col = mix(col, white * (1.0 + 0.35 * hc), pw);
  col = mix(col, yellow * (1.0 + 0.3 * hc), py);
  rough = 1.0 - 0.5 * max(pw, py);

  // Bridge decks: a concrete kerb along each edge.
#ifndef WTEX
  if (bit(flags, 2.0) > 0.5) col = mix(col, vec3(0.26, 0.255, 0.24) * (0.85 + 0.3 * g1.r), smoothstep(hw - 0.55, hw - 0.45, au));

  // The verge: gravel at the edge, giving way to the ground beside the road.
  vec3 gravel = vec3(0.16, 0.145, 0.12) * (0.75 + 0.45 * g1.a) * (0.85 + 0.3 * g1.b);
  if (jverge) col = mix(gravel, vCF.rgb, 0.55);
  else if (au > hw) col = mix(gravel, vCF.rgb * (0.9 + 0.2 * g2.g), smoothstep(0.1, 1.5, au - hw));
#else
  if (bit(flags, 2.0) > 0.5) col = mix(col, vec3(0.26, 0.255, 0.24) * mix(1.0, D1(as1.b), midF) * (0.9 + 0.2 * g1.r), smoothstep(hw - 0.55, hw - 0.45, au));
  // The verge: real gravel at the edge, giving way to the grass and earth beside the road.
  vec3 gravel = vec3(0.17, 0.152, 0.125) * mix(1.0, D1(gr.b), midF) * (0.85 + 0.3 * g1.b);
  vec3 side = vCF.rgb * (0.9 + 0.2 * g2.g);
  if (jverge || au > hw) {
    vec3 lit = D3(texture2D(uTxForest, vec2(u, al) * 0.3125).rgb);
    side *= mix(vec3(1.0), lit, nearF * 0.7);
    hgt = (gr.a - 0.5) * 0.03 * nearF;
  }
  if (jverge) col = mix(gravel, side, 0.55);
  else if (au > hw) col = mix(gravel, side, smoothstep(0.1, 1.5, au - hw));
#ifdef WBUMP
  n = bumpN(n, rel, hgt, dist);
#endif
#endif

  // A super highway's median, painted for the tiles too far off to build it: a pale kerb round the land's own colour.
  if (medTop) col = mix(vCF.rgb * (0.85 + 0.3 * g2.g), vec3(0.42, 0.41, 0.38) * (0.85 + 0.3 * g1.r), smoothstep(med - 0.38, med - 0.3, au));

  float ndl = dot(n, uSunDir);
  float sh = shadowAt(dist, ndl);
  vec3 light = uSunCol * max(ndl, 0.0) * sh + ambient(n) + headlamp(rel, n);

  // A super highway's lamps: one on the median every 40 m where the road is at full width, with a head out over each
  // carriageway 0.8 m past the kerb, 10 m up. Their pools overlap, so the whole road is lit.
  if (uFogP.z > 0.01 && sw > 0.8) {
    HP float sa0 = al - 40.0 * floor(al / 40.0);
    HP float sa1 = sa0 - 40.0;
    float du = au - med - 0.8;
    float q0 = 150.0 / (du * du + sa0 * sa0 + 150.0);
    float q1 = 150.0 / (du * du + sa1 * sa1 + 150.0);
    light += vec3(1.0, 0.8, 0.55) * (q0 * sqrt(q0) + q1 * sqrt(q1)) * 1.8 * uFogP.z * smoothstep(0.8, 0.9, sw);
  }

  // Street lamps: a warm pool under each bulb (every 30 m from 14 m in,
  // alternate sides, 0.7 m inside the kerb, 6 m up).
  float night = uFogP.z;
  if (night > 0.01 && bit(flags, 1.0) > 0.5) {
    float last = ceil((slen - 22.0) / 30.0) - 1.0;
    if (last >= 0.0) {
      float m0 = clamp(floor((al - 14.0) / 30.0), 0.0, last);
      float m1 = min(m0 + 1.0, last);
      float lu0 = (mod(m0, 2.0) < 0.5 ? 1.0 : -1.0) * (hw - 0.7);
      float lu1 = (mod(m1, 2.0) < 0.5 ? 1.0 : -1.0) * (hw - 0.7);
      HP float a0 = al - (14.0 + 30.0 * m0);
      HP float a1 = al - (14.0 + 30.0 * m1);
      float d0 = (u - lu0) * (u - lu0) + a0 * a0;
      float d1 = (u - lu1) * (u - lu1) + a1 * a1;
      float p0 = 36.0 / (d0 + 36.0);
      float p1 = 36.0 / (d1 + 36.0);
      float pool = p0 * sqrt(p0) + (m1 > m0 ? p1 * sqrt(p1) : 0.0);
      light += vec3(1.0, 0.74, 0.44) * pool * 1.15 * night;
    } else if (cls > 3.5 && !jverge) {
      // A crossing: the first lamp up each of its streets stands 14 m from it; their spill meets in the middle.
      float e = max(abs(u), abs(al));
      light += vec3(1.0, 0.74, 0.44) * (0.13 + 0.05 * smoothstep(2.0, 6.0, e)) * night;
    }
  }

  // Rain darkens the tarmac and leaves puddles that mirror the sky; dirt only darkens.
  float wet = uWeather.x * (cls > 1.5 && cls < 2.5 ? 0.5 : 1.0);
#ifndef WTEX
  float puddle = smoothstep(0.66, 0.72, g2.b) * smoothstep(0.35, 0.8, wet) * (jverge ? 0.0 : 1.0);
#else
  // Puddles gather in the low spots of the asphalt (the crossings' too, not their gravel verges).
  float puddle = smoothstep(0.6, 0.7, g2.b + 0.25 * (0.5 - as1.g)) * smoothstep(0.35, 0.8, wet) * (jverge ? 0.0 : 1.0);
#endif
  col *= 1.0 - 0.45 * wet - 0.3 * puddle;
  vec3 c = col * light;
  // Sheen: tarmac catches a low sun and the bright sky at a grazing angle; far more when wet.
  float cv = max(dot(n, v), 0.0);
  float fres = pow(1.0 - cv, 5.0);
  vec3 hv = normalize(uSunDir + v);
  float spec = pow(max(dot(n, hv), 0.0), mix(18.0, 90.0, wet)) * (0.06 + 0.5 * fres + 0.8 * wet) * rough;
  c += uSunCol * spec * sh;
  vec3 r = reflect(-v, n);
  float sheen = fres * (0.32 + 0.4 * wet) + 0.06 * wet + 0.3 * puddle;
  // Every road surface, the crossings included: without it a crossing is a dark square in a road that shines.
  c = mix(c, skyGrad(r) * mix(0.8, 0.55, wet), min(0.8, sheen) * rough);
  c = applyFog(c, rel, dist);
  gl_FragColor = vec4(finish(c), 1.0);
}
`

/* ---------------------------------------------------------------------- */
/* Structures                                                             */
/* ---------------------------------------------------------------------- */

const STRUCT_VS = `
attribute vec3 aPos;
attribute vec2 aUV;
attribute vec4 aNM;
attribute vec4 aCol;
varying HP vec3 vRel;
varying vec3 vNrm;
varying vec4 vCol;
varying HP vec3 vUVM;
#ifdef SHADOWS
varying HP vec3 vShadow;
#endif
void main() {
  vec3 rel = aPos + uOff;
  vec3 n = normalize(aNM.xyz + vec3(0.0, 0.0001, 0.0));
  vNrm = n;
  vCol = vec4(srgbToLinear(aCol.rgb), aCol.a);
  vUVM = vec3(aUV, aNM.w);
  vRel = rel;
#ifdef SHADOWS
  vShadow = shadowCoord(rel, n);
#endif
  gl_Position = uViewProj * vec4(rel, 1.0);
}
`

const STRUCT_FS = `
${EDGE_CHUNK}
${XFADE_CHUNK}
uniform sampler2D uNoise;
uniform vec3 uAccent;
// Where the falling water has got to, 0..1, wrapping.
uniform HP float uFallT;
varying HP vec3 vRel;
varying vec3 vNrm;
varying vec4 vCol;
varying HP vec3 vUVM;

#ifdef WTEX
uniform sampler2D uTxBrick;
uniform sampler2D uTxPC;
uniform sampler2D uTxTI;
uniform sampler2D uTxAP;
uniform sampler2D uTxForest;
// The plain part of a wall (uv in metres): brick for brick-red walls and a few others, plaster or
// stained cast concrete for the rest; f fades the detail out with distance. Sets the relief in metres.
vec3 wallTex(HP vec2 uv, vec3 base, float seed, float f, inout float hgt) {
  float red = step(1.6 * base.g, base.r) * step(1.8 * base.b, base.r);
  float pick = hash12(vec2(seed * 1.37, 17.0));
  if (red > 0.5 || pick < 0.16) {
    vec4 b = texture2D(uTxBrick, uv * vec2(1.0, 0.8333));
    hgt = (b.a - 0.5) * 0.02;
    vec3 tint = red > 0.5 ? base : mix(base, vec3(0.24, 0.13, 0.1), 0.75);
    return tint * mix(vec3(1.0), D3(b.rgb), f);
  }
  if (pick < 0.52) {
    vec4 c = texture2D(uTxPC, uv * 0.25);
    hgt = (c.a - 0.5) * 0.01;
    return base * mix(1.0, D1(c.b), f * 0.65);
  }
  vec4 p = texture2D(uTxPC, uv * 0.3333);
  hgt = (p.g - 0.5) * 0.006;
  return base * mix(1.0, D1(p.r), f);
}
#endif

// Reflection of the surroundings: the sky above the horizon, dark ground below.
vec3 envRefl(vec3 r) {
  vec3 sky = skyGrad(vec3(r.x, max(r.y, 0.0), r.z));
  vec3 gnd = uAmbGround * 0.6 + uFogCol * 0.15;
  return mix(gnd, sky, smoothstep(-0.08, 0.04, r.y));
}

void main() {
  lodFade();
  HP vec3 rel = vRel;
  float dist = length(rel * 0.01) * 100.0;
  // Near the edge of the loaded world a tile's contents thin away, so tiles arriving out there never pop in.
  edgeFade(dist);
  vec3 n = normalize(vNrm);
  vec3 v = -rel / max(dist, 0.001);
  HP vec2 uv = vUVM.xy;
  float m = vUVM.z;
  vec3 base = vCol.rgb;
  float seed = vCol.a * 255.0;
  float night = uFogP.z;
  float cv = max(dot(n, v), 0.0);
  float est = dist * uMisc.z / max(cv, 0.15);
  vec2 fw = vec2(FW(uv.x, est), FW(uv.y, est));

  vec3 alb = base;
  float spec = 0.04;
  float gloss = 16.0;
  float refl = 0.0;
  vec3 emis = vec3(0.0);
  float ao = 1.0;
  vec4 nz = texture2D(uNoise, uv * vec2(0.11, 0.13));
#ifdef WTEX
  float tF = 1.0 - smoothstep(40.0 * WFAR, 280.0 * WFAR, dist);
  float tN = 1.0 - smoothstep(12.0 * WFAR, 60.0 * WFAR, dist);
  float hgt = 0.0;
#endif
#ifndef WTEX
  float hgt = 0.0;
#endif

  if (m < 0.5) {
    // S_PLAIN: matt render, a little uneven.
#ifdef WTEX
    alb = wallTex(uv, base, seed, tF, hgt) * (0.94 + 0.1 * nz.r);
#else
    alb = base * (0.9 + 0.16 * nz.r);
#endif
    ao = mix(0.72, 1.0, smoothstep(0.0, 1.4, uv.y));
  } else if (m < 1.5) {
    // S_GLASS: a curtain wall of big tinted panes, thin mullions, spandrels at each floor.
    vec2 cell = vec2(uv.x / 1.5, uv.y / 3.6);
    vec2 cw = fw / vec2(1.5, 3.6);
    float glass = pulseF(cell.x, 0.025, 0.975, cw.x) * pulseF(cell.y, 0.25, 0.97, cw.y);
    vec2 id = floor(cell);
    float hp = hash12(id + seed * 7.13);
    // panes sit at slightly different angles, so the reflection breaks up
    vec3 t = vec3(-n.z, 0.0, n.x);
    vec3 pn = normalize(n + t * (hp - 0.5) * 0.06 * (1.0 - smoothstep(0.3, 1.0, cw.x)));
    vec3 r = reflect(-v, pn);
    float f = 0.06 + 0.94 * pow(1.0 - max(dot(pn, v), 0.0), 5.0);
    vec3 tint = base * 0.22;
    vec3 gcol = tint * (0.8 + 0.4 * hp);
    vec3 spand = mix(base, vec3(0.16, 0.17, 0.18), 0.55) * 0.75;
    alb = mix(spand, gcol, glass);
    refl = glass * mix(0.25, 1.0, f);
    spec = 0.2 + 0.8 * glass;
    gloss = 300.0;
    // offices lit at night: whole bays of a floor, cool white
    vec2 bid = floor(vec2(cell.x / 3.0, cell.y));
    float lit = step(hash12(bid + seed * 3.7), uMisc.y * 0.75);
    lit = mix(lit, uMisc.y * 0.75, smoothstep(0.3, 0.9, cw.y));
    emis = vec3(0.78, 0.86, 1.0) * glass * lit * night * (0.9 + 0.5 * hp) * 1.2;
  } else if (m < 3.5) {
    // S_WINDOWS (and the upper floors of S_SHOP): rows of framed windows in the wall.
    bool shop = m > 2.5;
    float fh = shop ? 3.6 : 3.3;
    // Each building its own windows: spacing, width and height from its seed.
    float hv = hash12(vec2(seed * 0.713, 5.3));
    float hw2 = hash12(vec2(seed * 0.37, 11.9));
    float bay = 2.3 + 1.6 * hv;
    float wx = 0.2 + 0.14 * hw2;
    float wy0 = 0.22 + 0.1 * fract(hv * 7.3);
    float wy1 = 0.78 + 0.1 * fract(hw2 * 5.1);
    vec2 cell = vec2(uv.x / bay, uv.y / fh);
    vec2 cw = fw / vec2(bay, fh);
    float win = pulseF(cell.x, wx, 1.0 - wx, cw.x) * pulseF(cell.y, wy0, wy1, cw.y);
    float frame = pulseF(cell.x, wx - 0.04, 1.04 - wx, cw.x) * pulseF(cell.y, wy0 - 0.04, wy1 + 0.04, cw.y) - win;
    float sill = pulseF(cell.x, wx - 0.07, 1.07 - wx, cw.x) * pulseF(cell.y, wy0 - 0.08, wy0 - 0.04, cw.y);
    vec2 id = floor(cell);
    float hp = hash12(id + seed * 7.13);
    float upper = 1.0;
    if (shop) {
      // The ground floor of a shop row: big windows under a fascia.
      upper = step(4.2, uv.y);
      float sid = floor(uv.x / 7.3);
      float sh = hash12(vec2(sid, seed));
      float front = pulseF(uv.x / 2.4, 0.04, 0.96, fw.x / 2.4) * lineF(uv.y, 1.7, 1.3, fw.y);
      float fascia = lineF(uv.y, 3.55, 0.4, fw.y);
      vec3 fc = sh < 0.25 ? vec3(0.32, 0.03, 0.025) : sh < 0.5 ? vec3(0.02, 0.07, 0.2) : sh < 0.75 ? vec3(0.03, 0.14, 0.06) : vec3(0.6, 0.52, 0.36);
#ifdef WTEX
      vec3 low = mix(wallTex(uv, base * 0.8, seed + 3.0, tF, hgt), fc, fascia);
#else
      vec3 low = mix(base * 0.8, fc, fascia);
#endif
      low = mix(low, vec3(0.025, 0.03, 0.035), front);
      float lshop = step(hash12(vec2(sid, seed + 3.0)), 0.8);
      vec3 le = vec3(1.0, 0.8, 0.55) * front * lshop * (1.2 + 0.4 * sh) + fc * fascia * 1.5 * lshop;
      if (upper < 0.5) {
#ifdef WTEX
        hgt *= 1.0 - clamp(front + fascia, 0.0, 1.0);
#endif
        alb = low;
        refl = front * 0.6;
        spec = 0.1 + 0.6 * front;
        gloss = 120.0;
        emis = le * night;
        ao = mix(0.75, 1.0, smoothstep(0.0, 1.0, uv.y));
      }
    }
    if (upper > 0.5) {
#ifdef WTEX
      vec3 wall = wallTex(uv, base, seed, tF, hgt) * (0.95 + 0.1 * nz.r);
      hgt *= 1.0 - clamp(frame + sill + win, 0.0, 1.0);
#else
      vec3 wall = base * (0.92 + 0.14 * nz.r);
#endif
      vec3 frameC = mix(base, vec3(0.75, 0.74, 0.72), 0.6);
      vec3 glassC = vec3(0.02, 0.025, 0.03) * (0.8 + 0.5 * hp);
      alb = wall;
      alb = mix(alb, frameC, clamp(frame + sill, 0.0, 1.0));
      alb = mix(alb, glassC, win);
      refl = win * 0.55;
      spec = 0.04 + 0.5 * win;
      gloss = 160.0;
      float lit = step(hp, uMisc.y);
      lit = mix(lit, uMisc.y, smoothstep(0.3, 0.9, max(cw.x, cw.y)));
      float warm = step(0.3, hash12(id + seed * 1.91));
      vec3 lc = mix(vec3(0.75, 0.85, 1.0), vec3(1.0, 0.7, 0.4), warm);
      // a lit room is brighter toward the top: a ceiling light, half-drawn curtains
      float room = 0.7 + 0.5 * smoothstep(0.3, 0.8, fract(cell.y));
      emis = lc * win * lit * night * room * 1.1;
    }
  } else if (m < 4.5) {
    // S_LAMP: the lens of a street lamp.
    alb = vec3(0.5);
    emis = vec3(1.0, 0.84, 0.6) * (0.3 + 14.0 * night);
  } else if (m < 5.5) {
    // S_METAL
    alb = base * (0.85 + 0.2 * nz.r);
#ifdef WTEX
    // corrugated sheet at 2 m
    vec4 ir = texture2D(uTxTI, uv * 0.5);
    alb *= mix(1.0, D1(ir.b), tF * 0.6);
    hgt = (ir.a - 0.5) * 0.02;
#endif
    spec = 0.6;
    gloss = 70.0;
    refl = 0.22;
  } else if (m < 6.5) {
    // S_PAVE: paving slabs.
    vec2 c = uv / vec2(0.9, 0.6);
    vec2 cwp = fw / vec2(0.9, 0.6);
    float joint = 1.0 - pulseF(c.x, 0.05, 0.95, cwp.x) * pulseF(c.y, 0.06, 0.94, cwp.y);
    float hs = hash12(floor(c));
    hs = mix(hs, 0.5, smoothstep(0.3, 0.9, cwp.x));
    alb = base * (0.9 + 0.14 * hs) * (1.0 - 0.3 * joint) * (0.92 + 0.14 * nz.r);
#ifdef WTEX
    // worn concrete slabs (Poly Haven) at 2.56 m
    vec4 pv = texture2D(uTxAP, uv * 0.390625);
    alb *= mix(1.0, D1(pv.b), tF * 0.5);
    hgt = (pv.a - 0.5) * 0.01 - 0.008 * joint;
#endif
  } else if (m < 7.5) {
    // S_LAWN: mown stripes.
    float stripe = pulseF(uv.x / 5.0, 0.0, 0.5, fw.x / 5.0);
    vec4 gz = texture2D(uNoise, uv * 0.37);
    alb = base * (0.9 + 0.14 * stripe) * (0.82 + 0.3 * gz.r) * (0.9 + 0.2 * gz.a);
#ifdef WTEX
    vec4 lw = texture2D(uTxForest, uv * 0.3125);
    alb *= mix(vec3(1.0), D3(lw.rgb), tF * 0.7);
    hgt = (lw.a - 0.5) * 0.03;
#endif
  } else if (m < 8.5) {
    // S_PARKING: tarmac and painted bays.
    vec4 g = texture2D(uNoise, uv * 0.31);
    vec3 t = base * (0.8 + 0.3 * g.a) * (0.9 + 0.2 * g.r);
#ifdef WTEX
    vec4 pa = texture2D(uTxAP, uv * 0.3125);
    t = base * mix(1.0, D1(pa.r), tF) * (0.9 + 0.2 * g.r);
    hgt = (pa.g - 0.5) * 0.008;
#endif
    float rows = pulseF(uv.y / 12.0, 0.04, 0.46, fw.y / 12.0) + pulseF(uv.y / 12.0, 0.5, 0.92, fw.y / 12.0);
    float lines = pulseF(uv.x / 3.0, 0.0, 0.035, fw.x / 3.0) * rows;
    alb = mix(t, vec3(0.6, 0.6, 0.56), clamp(lines, 0.0, 1.0) * 0.85);
    spec = 0.06;
  } else if (m < 9.5) {
    // S_ROOF: gravel over a membrane.
    vec4 g = texture2D(uNoise, uv * 0.45);
    alb = base * (0.78 + 0.3 * g.a) * (0.85 + 0.25 * nz.r);
#ifdef WTEX
    vec4 rf = texture2D(uTxAP, uv * 0.2);
    alb = base * mix(1.0, D1(rf.b), tF) * (0.85 + 0.25 * nz.r);
#endif
  } else if (m < 10.5) {
    // S_TILES: rows of roof tiles, each row shading the one below.
    HP float r = uv.y * 2.4;
    float fr = fract(r);
    float rw = FW(r, est * 2.4);
    HP float cc = uv.x / 0.34 + 0.5 * mod(floor(r), 2.0);
    float joint = 1.0 - pulseF(cc, 0.04, 0.96, FW(cc, est / 0.34));
    float hs = hash12(vec2(floor(cc), floor(r)) + seed);
    hs = mix(hs, 0.5, smoothstep(0.3, 0.9, rw));
    float lip = mix(0.55 + 0.45 * smoothstep(0.0, 0.3, fr), 0.88, smoothstep(0.3, 0.9, rw));
    alb = base * lip * (0.9 + 0.2 * hs) * (1.0 - 0.25 * joint * (1.0 - smoothstep(0.3, 0.9, rw)));
    spec = 0.06;
#ifdef WTEX
    // Slate (Poly Haven) at 3.3 x 2.5 m; a roof with seed 0 is a shed's corrugated iron.
    if (seed < 0.5) {
      vec4 ir = texture2D(uTxTI, uv * vec2(0.5, 0.25));
      alb = base * mix(1.0, D1(ir.b), tF * 0.8) * (0.9 + 0.2 * nz.r);
      hgt = (ir.a - 0.5) * 0.03;
      spec = 0.3;
      gloss = 40.0;
    } else {
      vec4 sl = texture2D(uTxTI, uv * vec2(0.303, 0.4));
      alb = base * mix(1.0, D1(sl.r), tF) * (0.92 + 0.16 * hs);
      hgt = (sl.g - 0.5) * 0.03;
    }
#endif
  } else if (m < 11.5) {
    // S_CONCRETE: cast panels, streaks, joints every few metres.
    float joint = lineF(fract(uv.x / 4.0 + 0.5) - 0.5, 0.0, 0.006, fw.x / 4.0);
    vec4 st = texture2D(uNoise, uv * vec2(0.4, 0.06));
    alb = base * (0.84 + 0.2 * nz.r) * (0.92 + 0.12 * st.g) * (1.0 - 0.3 * joint);
#ifdef WTEX
    // stained cast concrete (Poly Haven) at 4 m
    vec4 cc = texture2D(uTxPC, uv * 0.25);
    alb *= mix(1.0, D1(cc.b), tF * 0.7);
    hgt = (cc.a - 0.5) * 0.012 - 0.01 * joint;
#endif
    ao = mix(0.75, 1.0, smoothstep(0.0, 1.0, uv.y + step(0.5, n.y)));
  } else if (m < 12.5) {
    // S_NEON: the garage sign and pad, in the arcade's colour.
    alb = vec3(0.0);
    emis = uAccent * (1.6 + 3.0 * night);
  } else if (m < 13.5) {
    // S_DARK
    alb = base * 0.6;
    spec = 0.3;
    gloss = 40.0;
  } else if (m < 14.5) {
    // S_FALLS: white water sliding down rock. Two layers of streaks run with the fall at different speeds;
    // where they thin, the green of deep water shows.
    float a = texture2D(uNoise, vec2(uv.x * 0.19, uv.y * 0.031 - uFallT)).r;
    float b = texture2D(uNoise, vec2(uv.x * 0.47 + 0.37, uv.y * 0.074 - uFallT * 2.0)).g;
    float foam = smoothstep(0.3, 0.72, a * 0.62 + b * 0.5);
    alb = mix(vec3(0.1, 0.3, 0.34), vec3(0.9, 0.96, 1.0), foam);
    spec = 0.25;
    gloss = 50.0;
  } else if (m < 15.5) {
    // S_HWALL: a house's wall, door or trim, uv in metres (v up from the ground). Alpha: the finish (0-15) plus
    // 16 x a variant. See engine/houses.ts.
    float code = floor(seed + 0.5);
    float fin = mod(code, 16.0);
    float var = floor(code / 16.0);
    float grain = texture2D(uNoise, uv * vec2(0.07, 1.9) + var * 0.13).r;
    alb = base * (0.94 + 0.1 * nz.r);
    spec = 0.05;
    ao = mix(0.8, 1.0, smoothstep(0.0, 1.2, uv.y + step(0.5, abs(n.y))));
    if (fin < 0.5) {
      // render, with a darker plinth at the foot
#ifdef WTEX
      vec4 pl = texture2D(uTxPC, uv * 0.3333);
      alb = base * mix(1.0, D1(pl.r), tF) * (0.96 + 0.08 * nz.r);
      hgt = (pl.g - 0.5) * 0.006;
#endif
      alb *= 1.0 - 0.2 * (1.0 - step(0.42, uv.y)) * (1.0 - abs(n.y));
    } else if (fin < 1.5) {
      // brick
#ifdef WTEX
      vec4 br = texture2D(uTxBrick, uv * vec2(1.0, 0.8333));
      alb = base * mix(vec3(1.0), D3(br.rgb), tF);
      hgt = (br.a - 0.5) * 0.02;
#else
      vec2 bc = vec2(uv.x / 0.24 + 0.5 * mod(floor(uv.y / 0.08), 2.0), uv.y / 0.08);
      float mort = 1.0 - pulseF(bc.x, 0.05, 0.95, fw.x / 0.24) * pulseF(bc.y, 0.12, 0.88, fw.y / 0.08);
      float bh = mix(hash12(floor(bc) + var), 0.5, smoothstep(0.3, 0.9, fw.y / 0.08));
      alb = mix(base * (0.82 + 0.34 * bh), vec3(0.55, 0.53, 0.5), mort * 0.7);
#endif
    } else if (fin < 2.5) {
      // clapboard: boards 0.2 m high, each shading the top of the one below
      float bd = uv.y / 0.2;
      float lip = mix(0.7 + 0.3 * smoothstep(0.0, 0.3, fract(bd)), 0.9, smoothstep(0.3, 0.9, fw.y / 0.2));
      alb = base * lip * (0.95 + 0.08 * grain);
      hgt = fract(bd) * 0.012;
      spec = 0.08;
    } else if (fin < 3.5) {
      // stone: courses of rough blocks
      float rh = 0.3 + 0.1 * hash12(vec2(var, 1.0));
      float ry = uv.y / rh;
      float row = floor(ry);
      float bwid = 0.42 + 0.36 * hash12(vec2(row, var + 2.0));
      float cxs = uv.x / bwid + hash12(vec2(row, var + 5.0));
      float hs = hash12(vec2(floor(cxs), row) + var);
      float jt = 1.0 - pulseF(cxs, 0.04, 0.96, fw.x / bwid) * pulseF(ry, 0.07, 0.93, fw.y / rh);
      float farS = smoothstep(0.3, 0.9, fw.y / rh);
      vec3 sc = base * mix(0.72 + 0.48 * hs, 0.95, farS) * vec3(1.0 + 0.1 * (hash12(vec2(hs, 3.0)) - 0.5), 1.0, 1.0 - 0.08 * (hs - 0.5));
#ifdef WTEX
      vec4 rk = texture2D(uTxPC, uv * 0.4 + var * 0.37);
      sc *= mix(1.0, D1(rk.b), tF * 0.9);
      hgt = (rk.a - 0.5) * 0.02 - jt * 0.025;
#endif
      alb = mix(sc, base * 0.45, jt * 0.85 * (1.0 - farS));
    } else if (fin < 4.5) {
      // half-timbered: render between dark oak posts, rails and braces
      float px = uv.x / 1.25;
      float sto = uv.y / 2.9;
      float fx = fract(px);
      float fy = fract(sto);
      float post = 1.0 - pulseF(px, 0.075, 0.925, fw.x / 1.25);
      float rail = 1.0 - pulseF(sto, 0.05, 0.95, fw.y / 2.9);
      float brace = mod(floor(px) + floor(sto), 3.0) < 1.0 ? 1.0 - smoothstep(0.035, 0.07, abs(fx - fy)) : 0.0;
      float tim = clamp(post + rail + brace, 0.0, 1.0) * (1.0 - smoothstep(0.35, 0.9, fw.x / 1.25));
      vec3 pl2 = base;
#ifdef WTEX
      vec4 pt = texture2D(uTxPC, uv * 0.3333);
      pl2 = base * mix(1.0, D1(pt.r), tF);
#endif
      alb = mix(pl2, vec3(0.1, 0.062, 0.04) * (0.85 + 0.3 * grain), tim);
      hgt = tim * 0.012;
    } else if (fin < 5.5) {
      // round logs, dark chinks between
      float ly = uv.y / 0.27;
      float f = fract(ly);
      float rnd = sqrt(max(0.0, 1.0 - (2.0 * f - 1.0) * (2.0 * f - 1.0)));
      rnd = mix(rnd, 0.78, smoothstep(0.3, 0.9, fw.y / 0.27));
      float lh = hash12(vec2(floor(ly), var));
      alb = base * (0.5 + 0.55 * rnd) * (0.88 + 0.2 * grain) * (0.9 + 0.2 * lh);
      hgt = rnd * 0.05;
    } else if (fin < 6.5) {
      // upright boards and battens
      float bx = uv.x / 0.3;
      float bat = 1.0 - pulseF(bx, 0.1, 0.9, fw.x / 0.3);
      float bh2 = hash12(vec2(floor(bx), var));
      alb = base * mix((0.9 + 0.16 * bh2) * (1.0 - 0.15 * bat), 0.95, smoothstep(0.3, 0.9, fw.x / 0.3))
        * (0.94 + 0.1 * texture2D(uNoise, uv * vec2(1.7, 0.06)).r);
      hgt = bat * 0.01;
    } else if (fin < 7.5) {
      // painted trim
      alb = base * (0.97 + 0.05 * nz.r);
      spec = 0.1;
      gloss = 40.0;
    } else if (fin < 8.5) {
      // a panelled door, uv from its lower left corner
      float pc = pulseF(uv.x / 0.5, 0.18, 0.82, fw.x / 0.5);
      float pr = pulseF(uv.y, 0.12, 0.9, fw.y);
      float inset = pc * pr * step(0.1, uv.y) * step(uv.y, 2.0);
      alb = base * (1.0 - 0.2 * inset) * (0.92 + 0.12 * grain);
      hgt = -inset * 0.01;
      spec = 0.12;
      gloss = 50.0;
    } else if (fin < 9.5) {
      // a garage door: sections with grooves between
      float sec = 1.0 - pulseF(uv.y / 0.55, 0.04, 0.96, fw.y / 0.55);
      float rib = 1.0 - pulseF(uv.x / 0.3, 0.02, 0.98, fw.x / 0.3);
      alb = base * (1.0 - 0.3 * sec) * (1.0 - 0.06 * rib);
      spec = 0.15;
      gloss = 40.0;
      hgt = -sec * 0.01;
    } else if (fin < 10.5) {
      // adobe: thick earth plaster, soft and uneven
      vec4 a1 = texture2D(uNoise, uv * 0.21 + var * 0.1);
      vec4 a2 = texture2D(uNoise, uv * 0.9 - var * 0.1);
      alb = base * (0.84 + 0.22 * a1.r) * (0.92 + 0.12 * a2.g);
#ifdef WTEX
      vec4 pl3 = texture2D(uTxPC, uv * 0.25);
      alb *= mix(1.0, D1(pl3.r), tF * 0.8);
      hgt = (pl3.g - 0.5) * 0.01 + a1.r * 0.02;
#endif
      alb *= 1.0 - 0.18 * (1.0 - step(0.35, uv.y)) * (1.0 - abs(n.y));
    } else {
      // louvred shutters
      float lip = mix(0.68 + 0.32 * fract(uv.y / 0.07), 0.84, smoothstep(0.3, 0.9, fw.y / 0.07));
      alb = base * lip;
      spec = 0.1;
    }
  } else {
    // S_PANE: a window, uv 0..1 across it. The frame and glazing bars wear the vertex colour. Alpha: the glazing
    // x 64 (0 one pane, 1 two by two, 2 two by three, 3 two side by side under a top light) plus a random number.
    float code = floor(seed + 0.5);
    float sty = floor(code / 64.0);
    float rnd = mod(code, 64.0) / 64.0;
    vec2 aw = vec2(FW(uv.x, est / 1.2), FW(uv.y, est / 1.5));
    float glz = pulseF(uv.x, 0.07, 0.93, aw.x) * pulseF(uv.y, 0.06, 0.94, aw.y);
    vec2 gq = vec2((uv.x - 0.07) / 0.86, (uv.y - 0.06) / 0.88);
    vec2 nn = sty < 0.5 ? vec2(1.0) : sty < 1.5 ? vec2(2.0) : sty < 2.5 ? vec2(2.0, 3.0) : vec2(2.0, 1.0);
    float fade = 1.0 - smoothstep(0.08, 0.3, max(aw.x, aw.y));
    float bars = nn.x > 1.5 ? 1.0 - pulseF(gq.x * nn.x, 0.025 * nn.x, 1.0 - 0.025 * nn.x, aw.x * nn.x / 0.86) : 0.0;
    bars += nn.y > 1.5 ? 1.0 - pulseF(gq.y * nn.y, 0.03 * nn.y, 1.0 - 0.03 * nn.y, aw.y * nn.y / 0.88) : 0.0;
    if (sty > 2.5) bars += lineF(gq.y, 0.72, 0.025, aw.y / 0.88);
    float glassM = glz * (1.0 - clamp(bars, 0.0, 1.0) * fade);
    // the room behind: dark, curtains at the sides in some
    float curtain = ((1.0 - smoothstep(0.14, 0.22, uv.x)) + smoothstep(0.78, 0.86, uv.x)) * step(0.45, fract(rnd * 3.3));
    vec3 cc = mix(vec3(0.5, 0.4, 0.3), vec3(0.62, 0.6, 0.56), fract(rnd * 7.0)) * 0.3;
    vec3 room = mix(vec3(0.026, 0.028, 0.032) * (0.8 + 0.5 * rnd), cc, curtain);
    alb = mix(base, room, glassM);
    float fr = 0.04 + 0.96 * pow(1.0 - cv, 5.0);
    refl = glassM * mix(0.3, 1.0, fr);
    spec = 0.06 + 0.6 * glassM;
    gloss = 220.0;
    float lit = step(rnd, uMisc.y);
    vec3 lc = mix(vec3(1.0, 0.72, 0.42), vec3(0.85, 0.9, 1.0), step(0.82, fract(rnd * 5.1)));
    emis = lc * glassM * lit * night * (0.75 + 0.35 * uv.y) * (1.0 - 0.6 * curtain) * 1.2;
  }

#ifdef WBUMP
  n = bumpN(n, rel, hgt * tN, dist);
#endif
  float ndl = dot(n, uSunDir);
  float sh = shadowAt(dist, ndl);
  vec3 light = uSunCol * max(ndl, 0.0) * sh + ambient(n) * ao + headlamp(rel, n);
  vec3 c = alb * light;
  vec3 hv = normalize(uSunDir + v);
  c += uSunCol * spec * pow(max(dot(n, hv), 0.0), gloss) * sh * step(0.0, ndl) * (gloss + 8.0) / 64.0 * 0.25;
  if (refl > 0.0) {
    vec3 r = reflect(-v, n);
    float f = 0.04 + 0.96 * pow(1.0 - cv, 5.0);
    c += envRefl(r) * refl * mix(0.35, 1.0, f);
  }
  c += emis;
  c = applyFog(c, rel, dist);
  gl_FragColor = vec4(finish(c), 1.0);
}
`

/* ---------------------------------------------------------------------- */
/* Vegetation                                                             */
/* ---------------------------------------------------------------------- */

/** Wind: a slow lean in gusts and a quick flutter, each from sines the CPU advances. */
const WIND_CHUNK = `
// sin and cos of time × two frequencies, computed in doubles on the CPU
uniform HP vec4 uWind;
// x, z: wind direction, y: lean strength, w: flutter strength
uniform HP vec4 uWindDir;
// the tile corner, wrapped, so every tree gets its own phase
uniform HP vec2 uTileW;
vec3 sway(vec3 p, float w) {
  vec2 wp = p.xz + uTileW;
  float ph1 = dot(wp, vec2(0.071, 0.053));
  float ph2 = dot(wp, vec2(0.31, -0.27)) + p.y * 0.45;
  float s1 = uWind.x * cos(ph1) + uWind.y * sin(ph1);
  float s2 = uWind.z * cos(ph2) + uWind.w * sin(ph2);
  float lean = uWindDir.y * (0.55 + 0.45 * s1) * w * w;
  float flut = uWindDir.w * s2 * w;
  return vec3(uWindDir.x * lean + flut * 0.6, -abs(lean) * 0.15, uWindDir.z * lean - flut * 0.4);
}
`

const VEG_VS = `
attribute vec3 aPos;
attribute vec4 aNM;
attribute vec4 aCol;
${WIND_CHUNK}
varying HP vec3 vRel;
varying vec3 vNrm;
varying vec4 vColM;
varying HP vec3 vLoc;
void main() {
  vec3 p = aPos + sway(aPos, aCol.a);
  vec3 rel = p + uOff;
  vNrm = normalize(aNM.xyz + vec3(0.0, 0.0001, 0.0));
  vColM = vec4(srgbToLinear(aCol.rgb), aNM.w);
  vLoc = vec3(aPos.x + uTileW.x, aPos.y, aPos.z + uTileW.y);
  vRel = rel;
  gl_Position = uViewProj * vec4(rel, 1.0);
}
`

const VEG_FS = `
${EDGE_CHUNK}
${XFADE_CHUNK}
uniform sampler2D uNoise;
varying HP vec3 vRel;
varying vec3 vNrm;
varying vec4 vColM;
varying HP vec3 vLoc;
void main() {
  lodFade();
  HP vec3 rel = vRel;
  float dist = length(rel * 0.01) * 100.0;
  // Near the edge of the loaded world a tile's contents thin away, so tiles arriving out there never pop in.
  edgeFade(dist);
  vec3 n = normalize(vNrm);
  vec3 v = -rel / max(dist, 0.001);
  float m = vColM.a;
  vec3 col = vColM.rgb;
  vec3 c;
  if (m < 0.5) {
    // Leaves: clumps of light and dark, wrap lighting, light through the leaves.
    vec4 a = texture2D(uNoise, vLoc.xz * 0.23 + vLoc.y * 0.17);
    vec4 b = texture2D(uNoise, vLoc.xz * 0.9 - vLoc.y * 0.4);
    col *= (0.72 + 0.5 * a.r) * (0.85 + 0.3 * b.a);
    float ndl = dot(n, uSunDir);
    float wrap = max((ndl + 0.45) / 1.45, 0.0);
    float through = pow(max(dot(-v, uSunDir), 0.0), 5.0) * 0.55;
    vec3 light = uSunCol * (wrap * 0.85 + through * (0.4 + 0.6 * b.r)) + ambient(n) * (0.75 + 0.25 * a.r) + headlamp(rel, n);
    c = col * light;
  } else {
    // Bark and rock: matt, with grain.
    vec4 a = texture2D(uNoise, vec2(vLoc.x + vLoc.z, vLoc.y * 0.25) * (m < 1.5 ? 0.9 : 0.35));
    col *= m < 1.5 ? (0.7 + 0.5 * a.r) : (0.68 + 0.5 * a.r) * (0.9 + 0.2 * a.a);
    float ndl = max(dot(n, uSunDir), 0.0);
    c = col * (uSunCol * ndl + ambient(n) + headlamp(rel, n));
  }
  c = applyFog(c, rel, dist);
  gl_FragColor = vec4(finish(c), 1.0);
}
`

/* ---------------------------------------------------------------------- */
/* Impostors: trees and bushes as cards (engine/impostors.ts)             */
/* ---------------------------------------------------------------------- */

/** Most looks the tables hold (engine/impostors.ts LOOKS). */
export const NLOOK = 24


/**
 * 3D trees (engine/trees.ts), drawn instanced near the eye: per vertex the template (position, uv, normal and
 * part, colour and sway, ao and recolour), per tree its place in the tile, yaw, scale and shade.
 */
/**
 * How far a plant standing at p (its foot, from the eye, across) gives way so the player's car is not hidden
 * behind it: uSee.xy is the car from the eye, w whether to (not from the seat). 0 where it is out of the way.
 */
const SEE_CHUNK = `
uniform vec4 uSee;
float seeThrough(vec2 p) {
  vec2 c = uSee.xy;
  float L2 = dot(c, c);
  if (uSee.w < 0.5 || L2 < 16.0) return 0.0;
  float t = dot(p, c) / L2;
  float d = length(p - c * clamp(t, 0.0, 1.0));
  // close to the line from the eye to the car, between the two (not past the car); a faint trace stays
  return 0.88 * (1.0 - smoothstep(2.8, 5.0, d)) * smoothstep(-0.05, 0.08, t) * (1.0 - smoothstep(0.9, 1.0, t));
}
`

const TREE_VS = `
attribute vec3 aPos;
attribute vec2 aUV;
attribute vec4 aNP;
attribute vec4 aCol;
attribute vec4 aEx;
attribute vec3 aIP;
attribute vec4 aIY;
${WIND_CHUNK}
${SEE_CHUNK}
${MORPH_CHUNK}
// x: where the trees start giving way to impostor cards (m from the eye), y: 1 / the width of that band
uniform vec2 uFade;
varying HP vec3 vRel;
varying HP vec2 vUV;
varying vec3 vNrm;
varying vec4 vCol;
varying vec4 vEx;
#ifdef SHADOWS
varying HP vec3 vShadow;
#endif
void main() {
  float cs = cos(aIY.x);
  float sn = sin(aIY.x);
  vec3 lp = aPos * aIY.y;
  vec3 n0 = normalize(aNP.xyz + vec3(0.0, 0.0001, 0.0));
  vec3 n = vec3(n0.x * cs - n0.z * sn, n0.y, n0.x * sn + n0.z * cs);
  vec3 base = aIP + uOff;
  // Standing on the ground as the tile draws it (which blends into the coarser level near the edge of its range).
  float gy = aIY.w * lodMorph(base);
  base.y += gy;
  vec3 wp = aIP + vec3(lp.x * cs - lp.z * sn, lp.y + gy, lp.x * sn + lp.z * cs);
  wp += sway(wp, aCol.a);
  vec3 rel = wp + uOff;
  vEx = vec4(aEx.xy, clamp((length(base.xz) - uFade.x) * uFade.y, 0.0, 1.0), seeThrough(base.xz));
  vCol = vec4(srgbToLinear(aCol.rgb) * aIY.z, aNP.w);
  vNrm = n;
  vUV = aUV;
  vRel = rel;
#ifdef SHADOWS
  vShadow = shadowCoord(rel, n);
#endif
  gl_Position = uViewProj * vec4(rel, 1.0);
}
`

/** A tree's colour: leaves from the sprite atlas (recoloured, snowed on), bark drawn here. */
const TREE_COLOUR = `
vec3 treeAlbedo(HP vec2 uv, vec4 col, vec4 ex, vec3 n, vec4 t) {
  if (col.a > 0.5) {
    vec3 c = t.rgb * t.rgb;
    float l = dot(c, vec3(0.3, 0.59, 0.11));
    c = mix(c, l * col.rgb * 2.4, ex.y);
    if (ex.y < 0.5) c *= mix(vec3(1.0), col.rgb * 1.6, 0.35);
    // snow on the upper side of the boughs, on the needles' brighter tips
    if (col.a > 1.5) c = mix(c, vec3(0.8, 0.83, 0.88), smoothstep(0.3, 0.85, n.y) * smoothstep(0.03, 0.12, l) * 0.7);
    return c * ex.x;
  }
  // bark: furrows up the trunk; a birch's is white with dark marks
  float b1 = texture2D(uNoise, vec2(uv.x * 0.37, uv.y * 0.06)).r;
  float b2 = texture2D(uNoise, vec2(uv.x * 1.1, uv.y * 0.31)).g;
  vec3 bc = col.rgb;
  float birch = step(0.35, dot(bc, vec3(0.3, 0.59, 0.11)));
  vec3 furrow = bc * (0.6 + 0.55 * b1) * (0.85 + 0.25 * b2);
  float mark = smoothstep(0.6, 0.7, texture2D(uNoise, vec2(uv.x * 0.6, uv.y * 0.9)).b);
  vec3 bw = mix(bc * (0.92 + 0.1 * b2), vec3(0.03, 0.03, 0.028), mark * 0.85);
  return mix(furrow, bw, birch) * ex.x;
}
`

const TREE_FS = `
uniform sampler2D uTxLeaf;
uniform sampler2D uNoise;
varying HP vec3 vRel;
varying HP vec2 vUV;
varying vec3 vNrm;
varying vec4 vCol;
varying vec4 vEx;
${IGN}
${TREE_COLOUR}
void main() {
  // Further off the impostor card takes over, pixel by pixel; one between the eye and the car gives way.
  if (ign(gl_FragCoord.xy) < vEx.z) discard;
  if (vEx.w > 0.0 && ign(gl_FragCoord.xy + vec2(17.0, 29.0)) < vEx.w) discard;
  HP vec3 rel = vRel;
  float dist = length(rel * 0.01) * 100.0;
  vec3 v = -rel / max(dist, 0.001);
  vec3 n = normalize(vNrm);
  vec4 t = vec4(1.0);
  if (vCol.a > 0.5) {
    t = texture2D(uTxLeaf, vUV);
    // the small mip levels thin the coverage out: hold it up so crowns stay whole
    if (t.a * (1.0 + 1.3 * smoothstep(12.0, 90.0, dist)) < 0.5) discard;
  }
  vec3 col = treeAlbedo(vUV, vCol, vEx, n, t);
  float ndl = dot(n, uSunDir);
  vec3 light;
  if (vCol.a > 0.5) {
    // leaves: wrapped light, and the sun shining through them
    float wrap = max((ndl + 0.5) / 1.5, 0.0);
    float through = pow(max(dot(-v, uSunDir), 0.0), 5.0) * 0.45;
    float sh = shadowAt(dist, max(wrap, 0.05));
    light = uSunCol * (wrap * 0.9 * sh + through * mix(0.4, 1.0, sh)) + ambient(n) + headlamp(rel, n);
  } else {
    float sh = shadowAt(dist, ndl);
    light = uSunCol * max(ndl, 0.0) * sh + ambient(n) + headlamp(rel, n);
  }
  vec3 c = applyFog(col * light, rel, dist);
  gl_FragColor = vec4(finish(c), 1.0);
}
`

const DEPTH_TREE_VS = `
attribute vec3 aPos;
attribute vec2 aUV;
attribute vec4 aNP;
attribute vec4 aCol;
attribute vec4 aEx;
attribute vec3 aIP;
attribute vec4 aIY;
uniform HP mat4 uViewProj;
uniform HP vec3 uOff;
uniform vec2 uFade;
${WIND_CHUNK}
${MORPH_CHUNK}
varying HP vec2 vUV;
varying vec2 vPF;
void main() {
  float cs = cos(aIY.x);
  float sn = sin(aIY.x);
  vec3 lp = aPos * aIY.y;
  vec3 base = aIP + uOff;
  float gy = aIY.w * lodMorph(base);
  vec3 wp = aIP + vec3(lp.x * cs - lp.z * sn, lp.y + gy, lp.x * sn + lp.z * cs);
  wp += sway(wp, aCol.a);
  vPF = vec2(aNP.w, clamp((length(base.xz) - uFade.x) * uFade.y, 0.0, 1.0));
  vUV = aUV;
  gl_Position = uViewProj * vec4(wp + uOff, 1.0);
}
`

const DEPTH_TREE_FS = `
uniform sampler2D uTxLeaf;
varying HP vec2 vUV;
varying vec2 vPF;
${IGN}
void main() {
  if (ign(gl_FragCoord.xy) < vPF.y) discard;
  if (vPF.x > 0.5 && texture2D(uTxLeaf, vUV).a < 0.5) discard;
  gl_FragColor = vec4(1.0);
}
`

/**
 * One tree template photographed for the impostor atlas: orthographic, from one of 8 sides (as
 * tools/world/impostor.html did for the photographs), upside down so the atlas's rows run from the top of the
 * tree down. Writes the albedo (with its ao and recolour) encoded as the impostor shader reads it, coverage in alpha.
 */
const ATLAS_TREE_VS = `
attribute vec3 aPos;
attribute vec2 aUV;
attribute vec4 aNP;
attribute vec4 aCol;
attribute vec4 aEx;
// right and into the picture (unit, horizontal); x: the cell's side, y: the foot's height, z: the reach
uniform vec3 uR;
uniform vec3 uD;
uniform vec3 uS;
varying HP vec2 vUV;
varying vec4 vCol;
varying vec4 vEx;
varying vec3 vN;
void main() {
  float x = dot(aPos, uR) / (uS.x * 0.5);
  float y = (aPos.y - uS.y) / uS.x * 2.0 - 1.0;
  float z = dot(aPos, uD) / (uS.z * 1.1 + 0.01);
  vUV = aUV;
  vCol = vec4(pow(aCol.rgb, vec3(2.2)), aNP.w);
  vEx = aEx;
  vN = normalize(aNP.xyz + vec3(0.0, 0.0001, 0.0));
  gl_Position = vec4(x, -y, z * 0.9, 1.0);
}
`

const ATLAS_TREE_FS = `
uniform sampler2D uTxLeaf;
uniform sampler2D uNoise;
varying HP vec2 vUV;
varying vec4 vCol;
varying vec4 vEx;
varying vec3 vN;
${TREE_COLOUR}
void main() {
  vec4 t = vec4(1.0);
  if (vCol.a > 0.5) {
    t = texture2D(uTxLeaf, vUV);
    if (t.a < 0.5) discard;
  }
  vec3 c = treeAlbedo(vUV, vCol, vEx, normalize(vN), t);
  gl_FragColor = vec4(pow(max(c, vec3(0.0)), vec3(0.4)), 1.0);
}
`

/**
 * A card stands at the plant's foot, turned about the vertical to face the
 * eye (or, in the shadow pass, the sun), and shows the two of the model's 8
 * photographs nearest the direction it is seen from, blended. Per look:
 *   uImpA  atlas cell of view 0: u, v, cell width, cell height (views follow in u)
 *   uImpB  card size at scale 1 (m), the model's foot up the card (0..1), snow, unused
 *   uImpC  leaf colour (linear), how much the leaves take it
 */
const IMP_VS = `
attribute vec3 aPos;
attribute vec4 aCK;
attribute vec4 aTS;
// rank (0..255), the coarser ground minus this one (0.25 m from 128), plant class, spare
attribute vec4 aRD;
${WIND_CHUNK}
${MORPH_CHUNK}
// Wild trees thin out with distance: all of them to x, the share z of them by y (the rest grow to fill in).
uniform vec4 uDens;
// Small wild plants fade out between x and y, a town's plants between z and w.
uniform vec4 uDens2;
uniform vec4 uImpA[${NLOOK}];
uniform vec4 uImpB[${NLOOK}];
uniform vec4 uImpC[${NLOOK}];
// xz: which way cards face in the shadow pass (w = 1); otherwise each faces the eye
uniform vec4 uFace;
// x: where the 3D trees start giving way to these cards (m from the eye), y: 1 / the width of that band
uniform vec2 uFade;
${SEE_CHUNK}
varying HP vec3 vRel;
varying HP vec4 vUV;
varying vec4 vTintT;
varying vec4 vLeaf;
varying vec4 vNS;
varying vec3 vFade;
void main() {
  int k = int(aCK.z + 0.5);
  vec4 A = uImpA[k];
  vec4 B = uImpB[k];
  float size = B.x * aTS.a * 4.0;
  vec3 base = aPos + uOff;
  // On the ground as the tile draws it, blending into the coarser level near the edge of its range.
  float gy = (aRD.y - 128.0) * 0.25 * lodMorph(base);
  base.y += gy;
  // How many plants of this one's kind still stand at this distance, and whether this one is among them.
  float dEye = length(base.xz);
  float cls = aRD.z;
  float rank = aRD.x * (1.0 / 255.0);
  float dens = cls < 0.5 ? clamp(1.0 - (dEye - uDens.x) / max(1.0, uDens.y - uDens.x) * (1.0 - uDens.z), uDens.z, 1.0)
    : cls < 1.5 ? 1.0 - smoothstep(uDens2.x, uDens2.y, dEye) : 1.0 - smoothstep(uDens2.z, uDens2.w, dEye);
  float vis = clamp((dens - rank) * 16.0, 0.0, 1.0);
  if (vis <= 0.0) {
    gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
    return;
  }
  // The trees left standing far off stand for those thinned out: each a little larger, so a forest stays a forest.
  if (cls < 0.5) size *= min(1.5, inversesqrt(max(dens, 0.2)));
  vFade = vec3(clamp((length(base.xz) - uFade.x) * uFade.y, 0.0, 1.0), uFace.w > 0.5 ? 0.0 : seeThrough(base.xz), vis);
  vec2 d = uFace.w > 0.5 ? uFace.xz : normalize(base.xz + vec2(0.0001, 0.0));
  vec3 right = vec3(-d.y, 0.0, d.x);
  // The direction the plant is seen from, in the model's own frame (turned by its yaw), picks the views.
  float yaw = aCK.w * (6.2831853 / 256.0);
  float cs = cos(yaw);
  float sn = sin(yaw);
  vec2 cm = vec2(-d.x * cs - d.y * sn, d.x * sn - d.y * cs);
  float f = fract(atan(cm.y, cm.x) / 6.2831853 + 1.0) * 8.0;
  float i0 = floor(f);
  float i1 = mod(i0 + 1.0, 8.0);
  float cv = 1.0 - aCK.y;
  vUV = vec4(A.x + A.z * (i0 + aCK.x), A.y + A.w * cv, A.x + A.z * (i1 + aCK.x), A.y + A.w * cv);
  vTintT = vec4(aTS.rgb * 1.25, f - i0);
  vLeaf = uImpC[k];
  // A round crown's normal at this corner, for the light.
  vNS = vec4(right * (aCK.x - 0.5) * 1.5 + vec3(0.0, (aCK.y - 0.4) * 1.3, 0.0) - vec3(d.x, 0.0, d.y) * 0.75, B.z);
  vec3 p = aPos + right * (aCK.x - 0.5) * size + vec3(0.0, (aCK.y - B.y) * size + gy, 0.0);
  p += sway(vec3(aPos.x, aPos.y + aCK.y * size * 0.3, aPos.z), aCK.y * 0.75);
  vec3 rel = p + uOff;
  vRel = rel;
  gl_Position = uViewProj * vec4(rel, 1.0);
}
`

const IMP_FS = `
${EDGE_CHUNK}
#define SUN_LO 0.09
#define SUN_SPAN 0.18
#define SUN_HIGH 0.35
uniform sampler2D uTxImp;
varying HP vec3 vRel;
varying HP vec4 vUV;
varying vec4 vTintT;
varying vec4 vLeaf;
varying vec4 vNS;
varying vec3 vFade;
${IGN}
void main() {
  // Near the eye the 3D tree stands here: the card fades in as it fades out, pixel by pixel.
  if (ign(gl_FragCoord.xy) >= vFade.x) discard;
  if (vFade.y > 0.0 && ign(gl_FragCoord.xy + vec2(17.0, 29.0)) < vFade.y) discard;
  // Thinning out with distance, one plant at a time, never in blocks.
  if (vFade.z < 1.0 && ign(gl_FragCoord.xy + vec2(7.0, 3.0)) >= vFade.z) discard;
  HP vec3 rel = vRel;
  float dist = length(rel * 0.01) * 100.0;
  // Near the edge of the loaded world a tile's contents thin away, so tiles arriving out there never pop in.
  edgeFade(dist);
  vec4 a = texture2D(uTxImp, vUV.xy);
  vec4 b = texture2D(uTxImp, vUV.zw);
  vec4 c = mix(a, b, vTintT.a);
  // Far off, the atlas's small mip levels thin the coverage out: hold it up so crowns stay whole.
  if (c.a * (1.0 + 1.4 * smoothstep(20.0, 260.0, dist)) < 0.5) discard;
  vec3 col = c.rgb * c.rgb * (0.3 + 0.7 * c.rgb) * vTintT.rgb;
  // Autumn, blossom, a dry season: the leaves (the greener texels; bark is browner) take another colour.
  float l = dot(col, vec3(0.3, 0.59, 0.11));
  col = mix(col, l * vLeaf.rgb * 2.4, vLeaf.a * smoothstep(-0.01, 0.05, c.g - c.r));
  vec3 n = normalize(vNS.xyz);
  // Snow lies on the upper boughs: their sunlit tops (bright in the photographs), more of it higher up.
  float lit = dot(c.rgb, vec3(0.3, 0.59, 0.11));
  col = mix(col, vec3(0.8, 0.83, 0.88), vNS.w * smoothstep(0.0, 0.6, n.y) * smoothstep(0.3, 0.55, lit) * 0.9);
  vec3 v = -rel / max(dist, 0.001);
  float ndl = dot(n, uSunDir);
  float through = pow(max(dot(-v, uSunDir), 0.0), 5.0) * 0.45;
  // The light a whole 3D crown catches, as measured against the 3D trees: its leaves face every way and those
  // deeper in are in the shadow of the rest, so a crown lit from behind the eye is not fully bright, and one lit
  // from behind still has sunlit leaves round its edge.
  // A high sun lights the top of the crown, which is little seen from the side.
  float sunPart = (SUN_LO + SUN_SPAN * smoothstep(-0.6, 0.9, ndl)) * mix(1.0, SUN_HIGH, smoothstep(0.55, 0.95, uSunDir.y));
  vec3 light = uSunCol * (sunPart + through * 0.5) + ambient(n) + headlamp(rel, n);
  vec3 cc = applyFog(col * light, rel, dist);
  gl_FragColor = vec4(finish(cc), 1.0);
}
`

const DEPTH_IMP_FS = `
uniform sampler2D uTxImp;
varying HP vec4 vUV;
varying vec4 vTintT;
varying vec3 vFade;
${IGN}
void main() {
  if (ign(gl_FragCoord.xy) >= vFade.x) discard;
  if (vFade.z < 1.0 && ign(gl_FragCoord.xy + vec2(7.0, 3.0)) >= vFade.z) discard;
  if (texture2D(uTxImp, vTintT.a < 0.5 ? vUV.xy : vUV.zw).a < 0.5) discard;
  gl_FragColor = vec4(1.0);
}
`

/* ---------------------------------------------------------------------- */
/* Water                                                                  */
/* ---------------------------------------------------------------------- */

const WATER_VS = `
attribute vec3 aW;
// ripple phases for two scales, scrolled with time on the CPU
uniform HP vec4 uTexA;
varying HP vec3 vRel;
varying HP vec4 vUV;
varying float vDepth;
void main() {
  vec3 rel = vec3(aW.x, 0.0, aW.y) + uOff;
  vUV = vec4(uTexA.xy + aW.xy * (1.0 / 17.0), uTexA.zw + aW.xy * vec2(1.0 / 6.3, 1.0 / 5.1));
  vDepth = aW.z;
  vRel = rel;
  gl_Position = uViewProj * vec4(rel, 1.0);
}
`

const WATER_FS = `
uniform sampler2D uNoise;
varying HP vec3 vRel;
varying HP vec4 vUV;
varying float vDepth;
void main() {
  HP vec3 rel = vRel;
  float dist = length(rel * 0.01) * 100.0;
  vec3 v = -rel / max(dist, 0.001);
  // Ripples: slopes of two scrolling noise layers, calmer in the distance so they never sparkle.
  float e = 1.0 / 128.0;
  float a0 = texture2D(uNoise, vUV.xy).r;
  float ax = texture2D(uNoise, vUV.xy + vec2(e, 0.0)).r;
  float az = texture2D(uNoise, vUV.xy + vec2(0.0, e)).r;
  float b0 = texture2D(uNoise, vUV.zw).r;
  float bx = texture2D(uNoise, vUV.zw + vec2(e, 0.0)).r;
  float bz = texture2D(uNoise, vUV.zw + vec2(0.0, e)).r;
  float k = 1.0 / (1.0 + dist * 0.012);
  vec3 n = normalize(vec3(((a0 - ax) * 2.2 + (b0 - bx) * 1.4) * k, 1.0, ((a0 - az) * 2.2 + (b0 - bz) * 1.4) * k));
  float cv = max(dot(n, v), 0.0);
  float f = 0.02 + 0.98 * pow(1.0 - cv, 5.0);
  vec3 r = reflect(-v, n);
  r.y = abs(r.y);
  vec3 refl = skyGrad(r);
  // Body colour: pale and clear in the shallows, deep blue-green further out.
  float d = max(vDepth, 0.0);
  vec3 deep = vec3(0.006, 0.03, 0.045);
  vec3 shallow = vec3(0.07, 0.17, 0.16);
  vec3 body = mix(shallow, deep, smoothstep(0.3, 6.0, d));
  vec3 lit = body * (uSunCol * max(uSunDir.y, 0.0) * 0.5 + ambient(vec3(0.0, 1.0, 0.0)));
  vec3 c = mix(lit, refl, f);
  // Sun (or moon) glitter.
  float g = pow(max(dot(r, uSunDir), 0.0), 700.0) * 60.0 + pow(max(dot(r, uSunDir), 0.0), 60.0) * 0.4;
  c += uSunCol * g;
  c += headlamp(rel, n) * 0.05;
  // A broken line of foam where it laps the shore.
  float foam = smoothstep(0.45, 0.05, d) * smoothstep(0.35, 0.65, b0 * 0.6 + a0 * 0.4);
  c = mix(c, (uSunCol * max(uSunDir.y, 0.0) + ambient(vec3(0.0, 1.0, 0.0))) * 0.8, foam * 0.75);
  float alpha = mix(0.45, 0.94, smoothstep(0.0, 3.5, d));
  alpha = max(alpha, f);
  alpha = max(alpha, foam * 0.85);
  float fo = fogAmount(dist);
  c = mix(c, skyGrad(rel / max(dist, 0.001)), fo);
  alpha = mix(alpha, 1.0, fo);
  gl_FragColor = vec4(finish(c) * alpha, alpha);
}
`

/* ---------------------------------------------------------------------- */
/* Sky                                                                    */
/* ---------------------------------------------------------------------- */

/**
 * The far land beyond the tiles (engine/horizon.ts): its own colour, lit and fogged like the ground. Wherever a
 * tile is loaded it gives way to it, exactly: a mask of the loaded tiles (one texel each, uMaskP: the mask's first
 * tile and 1 / its size in tiles) is read per pixel, and the pixel is dropped where the mask says a tile is there.
 */
const HORIZON_VS = `
attribute vec3 aPos;
attribute vec4 aNK;
attribute vec4 aCol;
varying HP vec3 vRel;
varying vec3 vNrm;
varying vec3 vCol;
void main() {
  vec3 rel = aPos + uOff;
  vRel = rel;
  vNrm = normalize(aNK.xyz);
  // Water lies flat and dark; the land takes its colour as the tiles' ground does.
  vCol = srgbToLinear(aCol.rgb);
  gl_Position = uViewProj * vec4(rel, 1.0);
}
`

const HORIZON_FS = `
uniform sampler2D uMask;
// The eye's place in tiles (x, z), the mask's first tile (z, w).
uniform HP vec4 uMaskO;
// 1 / the mask's size in tiles.
uniform float uMaskInv;
varying HP vec3 vRel;
varying vec3 vNrm;
varying vec3 vCol;
void main() {
  HP vec3 rel = vRel;
  HP vec2 t = uMaskO.xy + rel.xz * (1.0 / 128.0) - uMaskO.zw;
  if (t.x >= 0.0 && t.y >= 0.0 && t.x < 1.0 / uMaskInv && t.y < 1.0 / uMaskInv) {
    if (texture2D(uMask, (floor(t) + 0.5) * uMaskInv).r > 0.5) discard;
  }
  float dist = length(rel * 0.01) * 100.0;
  vec3 n = normalize(vNrm);
  float ndl = dot(n, uSunDir);
  vec3 light = uSunCol * max(ndl, 0.0) + ambient(n);
  vec3 c = applyFog(vCol * light, rel, dist);
  gl_FragColor = vec4(finish(c), 1.0);
}
`

const SKY_VS = `
attribute vec2 aPos;
uniform HP vec3 uRight;
uniform HP vec3 uUp;
uniform HP vec3 uBack;
uniform HP vec2 uTanH;
varying HP vec3 vDir;
void main() {
  vDir = -uBack + uRight * (aPos.x * uTanH.x) + uUp * (aPos.y * uTanH.y);
  gl_Position = vec4(aPos, 1.0, 1.0);
}
`

const SKY_FS = `
uniform sampler2D uNoise;
uniform vec3 uSunReal;
uniform vec3 uSunDisc;
uniform vec3 uMoonDir;
uniform vec3 uMoonCol;
// xy: cloud offset (wrapped), z: coverage, w: star brightness
uniform vec4 uCloud;
uniform vec3 uCloudLit;
uniform vec3 uCloudDark;
varying HP vec3 vDir;
void main() {
  HP vec3 d = normalize(vDir);
  vec3 c = skyGrad(d);
  float above = smoothstep(-0.02, 0.02, d.y);
#ifdef GL_FRAGMENT_PRECISION_HIGH
  // Stars: one candidate per cell of a fine grid on the sphere, most of them dark.
  if (uCloud.w > 0.001 && d.y > 0.0) {
    HP vec3 p = d * 260.0;
    HP vec3 cell = floor(p);
    HP vec3 q = fract(cell * vec3(0.1031, 0.1030, 0.0973));
    q += dot(q, q.yxz + 33.33);
    HP vec3 h = fract((q.xxy + q.yxx) * q.zyx);
    float star = step(0.9935, h.x);
    vec3 off = p - cell - (0.3 + 0.4 * h.yzx);
    float pt = smoothstep(0.22, 0.0, length(off));
    float tw = 0.6 + 0.4 * h.y;
    c += vec3(0.85, 0.9, 1.0) * star * pt * tw * uCloud.w * smoothstep(0.0, 0.25, d.y) * (0.4 + 2.6 * h.z * h.z);
  }
#endif
  // The moon: a disc with darker seas, and a soft halo.
  float dm = dot(d, uMoonDir);
  if (dm > 0.99) {
    vec3 mx = normalize(cross(uMoonDir, vec3(0.0, 1.0, 0.0)));
    vec3 my = cross(mx, uMoonDir);
    vec2 mq = vec2(dot(d, mx), dot(d, my)) / 0.013;
    float disc = smoothstep(1.0, 0.9, length(mq));
    float maria = texture2D(uNoise, mq * 0.18 + 0.3).g;
    c += uMoonCol * disc * (0.75 + 0.35 * smoothstep(0.35, 0.65, maria)) * above;
  }
  c += uMoonCol * 0.05 * pow(max(dm, 0.0), 900.0) * above;
  // The sun.
  float ds = dot(d, uSunReal);
  c += uSunDisc * smoothstep(0.99993, 0.99996, ds) * above;
  // Clouds: two layers of soft noise on a plane overhead, lit from the sun's side.
  if (d.y > 0.0) {
    HP vec2 uv = d.xz / (d.y + 0.09) * 0.22 + uCloud.xy;
    float n1 = texture2D(uNoise, uv * 0.5).g;
    float n2 = texture2D(uNoise, uv * 1.7 + 0.31).r;
    float shape = n1 * 0.72 + n2 * 0.28;
    float dens = smoothstep(uCloud.z, uCloud.z + 0.3, shape);
    vec2 toSun = normalize(uSunReal.xz + vec2(0.0001)) * 0.035;
    float n3 = texture2D(uNoise, (uv + toSun) * 0.5).g;
    float lit = clamp(0.62 + (n1 - n3) * 5.0, 0.0, 1.0);
    vec3 cc = mix(uCloudDark, uCloudLit, lit);
    // silver edges where the cloud is thin and the sun behind it
    cc += uCloudLit * pow(max(ds, 0.0), 12.0) * (1.0 - dens) * 1.5;
    float fade = smoothstep(0.0, 0.2, d.y);
    c = mix(c, cc, dens * fade * 0.92);
  }
  gl_FragColor = vec4(finish(c), 1.0);
}
`

/* ---------------------------------------------------------------------- */
/* Shadow-map depth pass                                                  */
/* ---------------------------------------------------------------------- */

const DEPTH_VS = `
attribute vec3 aPos;
uniform HP mat4 uViewProj;
uniform HP vec3 uOff;
void main() {
  gl_Position = uViewProj * vec4(aPos + uOff, 1.0);
}
`

const DEPTH_VEG_VS = `
attribute vec3 aPos;
attribute vec4 aNM;
attribute vec4 aCol;
uniform HP mat4 uViewProj;
uniform HP vec3 uOff;
${WIND_CHUNK}
void main() {
  gl_Position = uViewProj * vec4(aPos + sway(aPos, aCol.a) + uOff, 1.0);
}
`

const DEPTH_FS = `
void main() {
  gl_FragColor = vec4(1.0);
}
`

/* ---------------------------------------------------------------------- */
/* Assembly                                                               */
/* ---------------------------------------------------------------------- */

export interface ShaderSet {
  name: string
  vs: string
  fs: string
  attribs: readonly string[]
}

export const ATTR_TERRAIN = ['aPos', 'aNK', 'aCol', 'aDH', 'aNK2', 'aW2', 'aCol2'] as const
export const ATTR_ROAD = ['aPos', 'aUV', 'aStreet', 'aNC', 'aCF'] as const
export const ATTR_STRUCT = ['aPos', 'aUV', 'aNM', 'aCol'] as const
export const ATTR_VEG = ['aPos', 'aNM', 'aCol'] as const
export const ATTR_WATER = ['aW'] as const
export const ATTR_IMP = ['aPos', 'aCK', 'aTS', 'aRD'] as const
export const ATTR_TREE = ['aPos', 'aUV', 'aNP', 'aCol', 'aEx', 'aIP', 'aIY'] as const
export const ATTR_SKY = ['aPos'] as const

/**
 * The shared fragment chunks, for other passes (cars, effects) that must be
 * lit, fogged and tone-mapped exactly like the world. Put the result after
 * a fragment shader's own declarations of nothing but its varyings.
 */
export function fragmentPrelude(o: ShaderOptions): string {
  return defines(o, true) + FRAG_COMMON + SHADOW_CHUNK + FOOTPRINT
}

export function vertexPrelude(o: ShaderOptions): string {
  return defines(o, false) + VERT_COMMON
}

export function worldShaders(o: ShaderOptions): { [k: string]: ShaderSet } {
  const v = vertexPrelude(o)
  const plain = defines(o, false)
  const plainF = defines(o, true)
  // The textured ground, roads and buildings, when their textures are loaded.
  const wt = o.tex ? `#define WTEX ${o.tex}\n` : ''
  const tv = defines(o, false) + wt + VERT_COMMON
  const tf = defines(o, true) + wt + FRAG_COMMON + SHADOW_CHUNK + FOOTPRINT + WTEX_CHUNK
  return {
    terrain: { name: 'terrain', vs: tv + TERRAIN_VS, fs: tf + TERRAIN_FS, attribs: ATTR_TERRAIN },
    road: { name: 'road', vs: tv + ROAD_VS, fs: tf + ROAD_FS, attribs: ATTR_ROAD },
    struct: { name: 'struct', vs: tv + STRUCT_VS, fs: tf + STRUCT_FS, attribs: ATTR_STRUCT },
    veg: { name: 'veg', vs: v + VEG_VS, fs: defines({ ...o, shadow: 0 }, true) + FRAG_COMMON + SHADOW_CHUNK + FOOTPRINT + VEG_FS, attribs: ATTR_VEG },
    water: { name: 'water', vs: v + WATER_VS, fs: defines({ ...o, shadow: 0 }, true) + FRAG_COMMON + SHADOW_CHUNK + FOOTPRINT + WATER_FS, attribs: ATTR_WATER },
    horizon: { name: 'horizon', vs: v + HORIZON_VS, fs: defines({ ...o, shadow: 0 }, true) + FRAG_COMMON + SHADOW_CHUNK + FOOTPRINT + HORIZON_FS, attribs: ['aPos', 'aNK', 'aCol'] },
    sky: { name: 'sky', vs: plain + SKY_VS, fs: defines({ ...o, shadow: 0 }, true) + FRAG_COMMON + SHADOW_CHUNK + FOOTPRINT + SKY_FS, attribs: ATTR_SKY },
    depth: { name: 'depth', vs: plain + DEPTH_VS, fs: plainF + DEPTH_FS, attribs: ['aPos'] },
    depthVeg: { name: 'depthVeg', vs: plain + DEPTH_VEG_VS, fs: plainF + DEPTH_FS, attribs: ATTR_VEG },
    imp: { name: 'imp', vs: v + IMP_VS, fs: defines({ ...o, shadow: 0 }, true) + FRAG_COMMON + SHADOW_CHUNK + FOOTPRINT + IMP_FS, attribs: ATTR_IMP },
    depthImp: { name: 'depthImp', vs: v + IMP_VS, fs: plainF + DEPTH_IMP_FS, attribs: ATTR_IMP },
    tree: { name: 'tree', vs: v + TREE_VS, fs: defines(o, true) + FRAG_COMMON + SHADOW_CHUNK + FOOTPRINT + TREE_FS, attribs: ATTR_TREE },
    depthTree: { name: 'depthTree', vs: plain + DEPTH_TREE_VS, fs: plainF + DEPTH_TREE_FS, attribs: ATTR_TREE },
    treeAtlas: { name: 'treeAtlas', vs: plain + ATLAS_TREE_VS, fs: plainF + ATLAS_TREE_FS, attribs: ATTR_TREE.slice(0, 5) },
  }
}
