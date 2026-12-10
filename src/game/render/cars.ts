/**
 * The cars: the renderer's world passes plus the player's car and the
 * traffic, lit, shadowed and fogged exactly like the world.
 *
 * One program shades every part of a car by its material: paint with a clear
 * coat that mirrors the sky, dark reflective glass, lamps that glow when
 * switched on, rubber, and rims whose spokes are drawn from the wheel's own
 * coordinates. Each car is its body and four wheels; distant ones use the
 * low-detail meshes.
 */
import { CARRIAGE_GAP, CARRIAGE_LEN, MIRROR_H, bodyCurves, buildCarModel, buildCarriage, wholeCar } from '../engine/carmesh'
import { CHUNK, M_DIRT, M_GRASS, M_ROCK, M_SAND, M_SNOW } from '../engine/consts'
import {
  CAR_STRIDE, FX_DEBRIS, FX_DUST, FX_SMOKE, FX_SPARK, FX_SPLASH, QUALITY, SIG_GREEN, SIG_YELLOW, TC_PARKED, TRAFFIC_REACH, parkedKeep, parkedKey, signalState,
  type CarModel, type CockpitView, type FrameView,
} from '../engine/types'
import { parkedType } from '../engine/traffic'
import { TrafficModels } from './trafficmodels'
import { FACTORY, hasNitro, PAINTS, TRAFFIC_PAINTS, VEHICLES } from '../engine/vehicles'
import { Cockpit } from './cockpit'
import { RealCars, type RealGpu } from './realcar'
import { REAL_CARS, seatMirrored } from '../engine/realcars'
import { bindMesh, createMesh, deleteMesh, mul4, perspective, program, unbindMesh, type Layout, type Mesh, type Prog } from './gl'
import { Renderer } from './renderer'
import { fragmentPrelude, vertexPrelude } from './shaders'

const GLF = 5126
const GLB = 5120
const L_CAR: Layout = {
  stride: CAR_STRIDE,
  attrs: [
    { size: 3, type: GLF, norm: false, offset: 0 },
    { size: 2, type: GLF, norm: false, offset: 12 },
    { size: 4, type: GLB, norm: true, offset: 20 },
  ],
}

const CAR_VS = `
attribute vec3 aPos;
attribute vec2 aUV;
attribute vec4 aNM;
uniform mat3 uRot;
varying HP vec3 vRel;
varying vec3 vNrm;
varying vec3 vLoc;
varying vec2 vUV;
varying float vMat;
// A real model's traffic copy (C_BAKED, 20): its colour, packed into u as r * 65536 + g * 256 + b (sRGB).
varying vec3 vBake;
#ifdef SHADOWS
varying HP vec3 vShadow;
#endif
void main() {
  vec3 rel = uRot * aPos + uOff;
  vec3 n = uRot * aNM.xyz;
  vNrm = n;
  vLoc = aPos;
  vUV = aUV;
  vMat = floor(aNM.w * 127.0 + 0.5);
  vBake = vMat > 19.5 ? pow(vec3(floor(aUV.x / 65536.0), floor(mod(aUV.x, 65536.0) / 256.0), mod(aUV.x, 256.0)) / 255.0, vec3(2.2)) : vec3(0.0);
  vRel = rel;
#ifdef SHADOWS
  vShadow = shadowCoord(rel, normalize(n));
#endif
  gl_Position = uViewProj * vec4(rel, 1.0);
}
`

const CAR_FS = `
uniform sampler2D uNoise;
uniform vec3 uPaint;
uniform vec3 uTrim;
// x: metal, y: gloss, z: lamps on, w: braking
uniform vec4 uFinish;
// x: left signal lit, y: right signal lit, z: reversing, w: beacons flashing phase (0 off)
uniform vec4 uSig;
// Door shut lines: three places along the car, and the heights they run between.
uniform vec3 uSeamZ;
uniform vec2 uSeamY;
uniform float uSpokes;
// A colour-shift paint: its colour at the edges (rgb, w 1 when on) and on the way there.
uniform vec4 uFlip;
uniform vec3 uFlipMid;
// The rims' colour and their centre locks'.
uniform vec3 uRimCol;
uniform vec3 uHubCol;
// Brake calipers seen between the spokes (rgb, w 1 when drawn), and this wheel's turn and side (+1 right, -1 left).
uniform vec4 uCaliper;
uniform vec2 uWheel;
// 1 while the player's own car is drawn round the driver's seat: its outside view of the seats gives way to the cabin.
uniform float uInside;
// From the seat of a supercar its own door mirrors are left out: the middle of each housing (x mirrored) and its half-size.
uniform vec3 uHideC;
uniform vec3 uHideH;
// The windscreen's side panels (the shell between the waist and the roof, alongside the screen): z where the screen
// starts and ends, and the waist height there. From the seat they are left out; the cabin's own slim pillar stands in.
uniform vec4 uPillar;
// Traffic dissolving into view, or out of it: 1 solid, 0 gone (a fixed dither, so it never shimmers).
uniform float uFade;
varying HP vec3 vRel;
varying vec3 vNrm;
varying vec3 vLoc;
varying vec2 vUV;
varying float vMat;
varying vec3 vBake;
void main() {
  if (uFade < 0.999 && fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) > uFade) discard;
  HP vec3 rel = vRel;
  float dist = length(rel * 0.01) * 100.0;
  vec3 n = normalize(vNrm);
  vec3 v = -rel / max(dist, 0.001);
  float m = vMat;
  if (uInside > 0.5) {
    if (m > 13.5 && m < 14.5) discard;
    vec3 hq = abs(vec3(abs(vLoc.x), vLoc.y, vLoc.z) - uHideC);
    if (hq.x < uHideH.x && hq.y < uHideH.y && hq.z < uHideH.z) discard;
    // From the seat the shell is seen from behind: the windows are what the driver looks out of,
    // and every other panel is the dark lining of the cabin, never a hole into the world.
    if (!gl_FrontFacing) {
      if (m > 1.5 && m < 2.5) discard;
      if (uPillar.y > uPillar.x && vLoc.z > uPillar.x - 0.02 && vLoc.z < uPillar.y + 0.02 && abs(vLoc.x) > 0.25) {
        float k = clamp((vLoc.z - uPillar.x) / (uPillar.y - uPillar.x), 0.0, 1.0);
        if (vLoc.y > mix(uPillar.z, uPillar.w, k) + 0.025) discard;
      }
      n = -n;
      m = 14.0;
    }
  }
  vec3 base = uPaint;
  float metal = uFinish.x;
  float gloss = uFinish.y;
  vec3 emis = vec3(0.0);
  if (m > 19.5) {
    // A real model's own colours, baked from its textures; its gloss and metal ride in v (gloss * 8 + metal).
    base = vBake;
    metal = mod(vUV.y, 8.0) / 7.0;
    gloss = floor(vUV.y / 8.0 + 0.01) / 7.0;
  }
  // Paint, trim, and an ultra car's second paint (19): its trim colour in the paint's own finish.
  else if (m < 1.5 || m > 18.5) {
    if (m < 0.5 || m > 18.5) {
      if (m > 18.5) base = uTrim;
      else if (uFlip.w > 0.5) {
        // Gold where the body faces you, copper as it turns away, violet at the edges and down low.
        float fv = 1.0 - max(dot(n, v), 0.0);
        fv = clamp(fv + 0.45 * (1.0 - smoothstep(0.16, 0.5, vLoc.y)), 0.0, 1.0);
        base = mix(base, uFlipMid, smoothstep(0.4, 0.7, fv));
        base = mix(base, uFlip.rgb, smoothstep(0.68, 0.96, fv));
      }
      float fl = texture2D(uNoise, vLoc.xz * 7.0 + vLoc.y * 5.0).r;
      base *= 0.92 + 0.16 * metal * fl;
    } else { base = uTrim; metal = 0.1; gloss = 0.4; }
    vec3 dz = abs(vec3(vLoc.z) - uSeamZ);
    float ln = min(dz.x, min(dz.y, dz.z));
    float seam = (1.0 - smoothstep(0.005, 0.016, ln)) * step(uSeamY.x, vLoc.y) * step(vLoc.y, uSeamY.y) * step(0.5, abs(n.x));
    base *= 1.0 - 0.8 * seam * (1.0 - smoothstep(14.0, 36.0, dist));
  }
  else if (m < 2.5) { base = vec3(0.01, 0.013, 0.017); metal = 0.0; gloss = 0.55; }
  else if (m < 3.5) { base = vec3(0.014); metal = 0.0; gloss = 0.15; }
  else if (m < 4.5) { base = vec3(0.8); metal = 1.0; gloss = 1.0; }
  else if (m < 5.5) { base = vec3(0.5, 0.53, 0.56); metal = 0.85; gloss = 0.95; emis = vec3(1.0, 0.95, 0.84) * 5.0 * uFinish.z; }
  else if (m < 6.5) { base = vec3(0.3, 0.008, 0.008); metal = 0.0; gloss = 0.8; emis = vec3(1.0, 0.04, 0.02) * (0.5 * uFinish.z + 3.0 * uFinish.w); }
  else if (m < 7.5) { base = vec3(0.45, 0.2, 0.02); metal = 0.0; gloss = 0.7; emis = vec3(1.0, 0.42, 0.04) * 3.0 * uSig.x; }
  else if (m < 8.5) { base = vec3(0.45, 0.2, 0.02); metal = 0.0; gloss = 0.7; emis = vec3(1.0, 0.42, 0.04) * 3.0 * uSig.y; }
  else if (m < 9.5) { base = vec3(0.6); metal = 0.0; gloss = 0.7; emis = vec3(2.5) * uSig.z; }
  else if (m < 10.5) {
    base = vec3(0.016) * (0.8 + 0.3 * step(0.5, fract(vUV.x * 40.0)) * step(abs(vUV.y), 0.75));
    metal = 0.0; gloss = 0.12;
  } else if (m < 11.5) {
    float r = length(vUV);
    float a = atan(vUV.y, vUV.x);
    float spoke = smoothstep(0.42, 0.62, abs(cos(a * uSpokes * 0.5)));
    float face = max(spoke * step(r, 0.92), step(r, 0.24));
    face = max(face, step(0.86, r));
    base = mix(vec3(0.02, 0.02, 0.022), uRimCol, face);
    float hub = step(r, 0.2);
    base = mix(base, uHubCol, hub);
    metal = 0.85 * face; gloss = 0.3 + 0.5 * face;
    if (uCaliper.w > 0.5 && face < 0.5 && r < 0.86) {
      // Between the spokes: the vented disc, and the caliper that grips it, still while the wheel turns.
      float ac = uWheel.y > 0.0 ? a + uWheel.x : 3.14159265 - a + uWheel.x;
      float d = abs(mod(ac - 0.64 + 3.14159265, 6.2831853) - 3.14159265);
      float cal = step(d, 0.42) * step(0.5, r) * step(r, 0.82);
      vec3 disc = vec3(0.2, 0.2, 0.21) * (0.75 + 0.25 * step(0.5, fract(a * 9.5492966)));
      base = mix(disc, uCaliper.rgb, cal);
      metal = mix(0.7, 0.1, cal); gloss = mix(0.5, 0.75, cal);
    }
  } else if (m < 12.5) {
    float ink = step(abs(vUV.y - 0.5), 0.22) * step(abs(vUV.x - 0.5), 0.4) * step(0.35, fract(vUV.x * 6.0));
    base = mix(vec3(0.82), vec3(0.06), ink); metal = 0.0; gloss = 0.3;
  } else if (m < 13.5) { base = vec3(0.006); metal = 0.0; gloss = 0.0; }
  else if (m < 14.5) { base = vec3(0.03, 0.03, 0.034); metal = 0.0; gloss = 0.05; }
  else if (m < 15.5) { base = vec3(0.35, 0.01, 0.01); metal = 0.0; gloss = 0.9; emis = vec3(1.0, 0.05, 0.05) * 4.0 * step(0.5, uSig.w) * step(uSig.w, 1.5); }
  else if (m < 16.5) { base = vec3(0.01, 0.03, 0.4); metal = 0.0; gloss = 0.9; emis = vec3(0.1, 0.25, 1.0) * 4.0 * step(1.5, uSig.w); }
  else if (m < 17.5) { base = vec3(0.85, 0.66, 0.1); metal = 0.0; gloss = 0.5; emis = vec3(1.0, 0.75, 0.2) * (0.25 + 1.2 * uFogP.z); }
  else {
    // Carbon fibre: a fine twill whose squares catch the light in turn.
    vec2 w = floor(vLoc.xz * 110.0 + vLoc.y * 110.0);
    base = vec3(0.01 + 0.016 * mod(w.x + w.y, 2.0)); metal = 0.3; gloss = 0.8;
  }

  float ndl = max(dot(n, uSunDir), 0.0);
  float sh = shadowAt(dist, ndl);
  vec3 c = base * (1.0 - 0.85 * metal) * (uSunCol * ndl * sh + ambient(n) + headlamp(rel, n));
  // The clear coat and bare metal mirror the sky; below the horizon they see the road.
  vec3 r = reflect(-v, n);
  float fres = pow(1.0 - max(dot(n, v), 0.0), 5.0);
  vec3 env = mix(uAmbGround, skyGrad(normalize(vec3(r.x, max(r.y, 0.0), r.z))), smoothstep(-0.25, 0.08, r.y));
  float refl = gloss * mix(0.05 + 0.6 * fres, 0.8, metal);
  vec3 tint = mix(vec3(1.0), base, metal);
  c += env * refl * tint;
  float sp = pow(max(dot(r, uSunDir), 0.0), mix(20.0, 380.0, gloss));
  c += uSunCol * sp * gloss * (0.3 + 2.0 * gloss) * sh * mix(vec3(1.0), base, 0.6 * metal);
  c += emis;
  c = applyFog(c, rel, dist);
  gl_FragColor = vec4(finish(c), 1.0);
}
`

/* Camera-facing sprites and flat ground marks, in one batch: dust, smoke, sparks, lamp glows, skid marks. */
const SPRITE_VS = `
attribute vec3 aPos;
attribute vec3 aCS;
attribute vec4 aCol;
uniform vec3 uRight;
uniform vec3 uUp;
varying vec2 vC;
varying vec4 vCol;
varying HP vec3 vRel;
void main() {
  vec3 rel = aPos + (uRight * aCS.x + uUp * aCS.y) * aCS.z;
  vC = aCS.xy * step(0.0001, aCS.z);
  vCol = aCol;
  vRel = rel;
  gl_Position = uViewProj * vec4(rel, 1.0);
}
`

const SPRITE_FS = `
varying vec2 vC;
varying vec4 vCol;
varying HP vec3 vRel;
void main() {
  float a = clamp(1.0 - dot(vC, vC), 0.0, 1.0);
  a *= a;
  float dist = length(vRel * 0.01) * 100.0;
  if (vCol.a < 0.0) {
    // A light: added to what is behind it, thinned by the haze.
    vec3 c = vCol.rgb * (-vCol.a) * a * (1.0 - fogAmount(dist));
    gl_FragColor = vec4(finish(c / max(uFogP.w, 0.2)), 0.0);
  } else {
    vec3 c = vCol.rgb * (ambient(vec3(0.0, 1.0, 0.0)) + uSunCol * 0.4);
    c = applyFog(c, vRel, dist);
    float al = vCol.a * a;
    gl_FragColor = vec4(finish(c) * al, al);
  }
}
`

const MAX_SPRITES = 2600
/** How far off a lamp's light still shows at night (metres to its tile's middle), and the sprites kept back for later. */
const LAMP_FAR = 1700
const FAR_LAMP_KEEP = 500
const NONE = new Float32Array(0)
/** Most raindrops (or flakes) drawn at once, by quality. */
const DROPS = [500, 900, 1500, 2000]
/** Metres between one metro train and the next on a track, and their speed, m/s. */
const TRAIN_EVERY = 1100
const TRAIN_SPEED = 15
const SV = 10
const SKIDS = 480

const DEPTH_VS = `
attribute vec3 aPos;
attribute vec2 aUV;
attribute vec4 aNM;
uniform mat3 uRot;
void main() {
  gl_Position = uViewProj * vec4(uRot * aPos + uOff, 1.0);
  // Glass casts no shadow: the sun reaches into the cabin, and the car's shadow has its windows.
  if (abs(aNM.w * 127.0 - 2.0) < 0.5) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);
}
`

interface GpuCar {
  model: CarModel
  /** Door mirror to leave out of the seat view: centre x, y, z, or null. */
  hide: [number, number, number] | null
  /** The windscreen's side panels, left out from the seat (see uPillar), or null. */
  pillar: [number, number, number, number] | null
  body: Mesh | null
  bodyLow: Mesh | null
  wheel: Mesh | null
  wheelLow: Mesh | null
  /** Body and wheels in one, the wheels still: for parked cars and far traffic. */
  whole: Mesh | null
  wholeLow: Mesh | null
  /** Moving pieces (wings, flaps), each with its pivot in the model frame and the angle it follows. */
  parts: { mesh: Mesh; pivot: [number, number, number]; drive: string }[]
}

export class GameRenderer extends Renderer {
  private carProg: Prog | null = null
  private carDepth: Prog | null = null
  private progKey = ''
  private readonly gpu: (GpuCar | null)[] = []
  private readonly rot = new Float32Array(9)
  /** The player's wheels left for right, for a model drawn mirrored from the seat. */
  private readonly swapped = new Float32Array(12)
  private readonly wrot = new Float32Array(9)
  private readonly lin = new Float32Array(PAINTS.length * 3)
  private readonly linMid = new Float32Array(PAINTS.length * 3)
  private readonly linFlip = new Float32Array(PAINTS.length * 3)
  /** A two-tone theme's second colour (linear), and where it goes: part 1 roof, 2 lower, 3 stripes; at; gap. */
  private readonly linTone = new Float32Array(PAINTS.length * 3)
  private readonly toneAt = new Float32Array(PAINTS.length * 3)
  private readonly trim = new Float32Array(VEHICLES.length * 3)
  private readonly rims = new Float32Array(VEHICLES.length * 6)
  /** The hero wing's extra angle of attack (airbrake up, low drag down), eased frame by frame. */
  private wingAoA = 0
  /** Every moving part's angle by what drives it: wing, active (a wing that rises from the tail), the four flaps. */
  private readonly partA: Record<string, number> = { wing: 0, active: 0, flapFL: 0, flapFR: 0, flapRL: 0, flapRR: 0 }
  private readonly prot = new Float32Array(9)

  /* effects */
  private spriteProg: Prog | null = null
  private sbuf: WebGLBuffer | null = null
  private sidx: WebGLBuffer | null = null
  private readonly sv = new Float32Array(MAX_SPRITES * 4 * SV)
  private ns = 0
  private readonly pp = new Float64Array(512 * 3)
  /** Per particle: velocity xyz, age, life, size, growth, gravity, r, g, b, a (negative a = a light). */
  private readonly pd = new Float32Array(512 * 12)
  private pNext = 0
  private readonly skidQ = new Float64Array(SKIDS * 12)
  private readonly skidA = new Float32Array(SKIDS * 2)
  private skidNext = 0

  /* the metro's trains: a cab carriage and a middle one */
  private cabMesh: Mesh | null = null
  private midMesh: Mesh | null = null

  /* cars drawn from real model files */
  private real: RealCars | null = null

  /* the driver's seat */
  private cockpit: Cockpit | null = null
  private readonly cproj = new Float32Array(16)
  private readonly cvp = new Float32Array(16)
  private readonly skidPrev = new Float64Array(4 * 3)
  private readonly skidOn = new Uint8Array(4)
  private clock = 0

  constructor(canvas: HTMLCanvasElement, quality: number) {
    super(canvas, quality)
    const lin = (c: number): number => Math.pow(c / 255, 2.2)
    PAINTS.forEach((p, i) => {
      for (let k = 0; k < 3; k++) {
        this.lin[i * 3 + k] = lin(p.rgb[k])
        this.linMid[i * 3 + k] = lin((p.mid ?? p.rgb)[k])
        this.linFlip[i * 3 + k] = lin((p.flip ?? p.rgb)[k])
        this.linTone[i * 3 + k] = lin((p.tone?.rgb ?? p.rgb)[k])
      }
      this.toneAt[i * 3] = p.tone ? ['roof', 'lower', 'stripes'].indexOf(p.tone.part) + 1 : 0
      this.toneAt[i * 3 + 1] = p.tone?.at ?? 0
      this.toneAt[i * 3 + 2] = p.tone?.gap ?? 0
    })
    VEHICLES.forEach((v, i) => {
      for (let k = 0; k < 3; k++) {
        this.trim[i * 3 + k] = lin(v.trim[k])
        this.rims[i * 6 + k] = v.rims ? lin(v.rims[k]) : [0.6, 0.61, 0.63][k]
        this.rims[i * 6 + 3 + k] = v.hub ? lin(v.hub[k]) : [0.32, 0.33, 0.35][k]
      }
    })
  }

  private programs(): void {
    const o = this.shOpt
    const key = `${o.deriv}|${o.shadow}|${o.quality}`
    if (key === this.progKey) return
    this.progKey = key
    const gl = this.gl
    if (this.carProg) gl.deleteProgram(this.carProg.p)
    if (this.carDepth) gl.deleteProgram(this.carDepth.p)
    const attribs = ['aPos', 'aUV', 'aNM']
    this.carProg = program(gl, 'car', vertexPrelude(o) + CAR_VS, fragmentPrelude(o) + CAR_FS, attribs, this.logs)
    this.carDepth = program(gl, 'carDepth', vertexPrelude(o) + DEPTH_VS, 'precision mediump float;\nvoid main() { gl_FragColor = vec4(1.0); }\n', attribs, this.logs)
    if (this.spriteProg) gl.deleteProgram(this.spriteProg.p)
    this.spriteProg = program(gl, 'sprite', vertexPrelude(o) + SPRITE_VS, fragmentPrelude({ ...o, shadow: 0 }) + SPRITE_FS, ['aPos', 'aCS', 'aCol'], this.logs)
    if (!this.sbuf) {
      this.sbuf = gl.createBuffer()
      this.sidx = gl.createBuffer()
      const ix = new Uint16Array(MAX_SPRITES * 6)
      for (let i = 0; i < MAX_SPRITES; i++) ix.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6)
      unbindMesh(this.x)
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.sidx)
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, ix, gl.STATIC_DRAW)
    }
  }

  /* ==================================================================== */
  /* Effects                                                              */
  /* ==================================================================== */

  emit(kind: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, mat: number): void {
    const cap = Math.min(512, QUALITY[this.q].particles)
    const i = this.pNext
    this.pNext = (i + 1) % cap
    const p = this.pp
    const d = this.pd
    const o = i * 12
    p[i * 3] = x
    p[i * 3 + 1] = y
    p[i * 3 + 2] = z
    d[o] = vx
    d[o + 1] = vy
    d[o + 2] = vz
    d[o + 3] = 0
    d[o + 5] = size
    if (kind === FX_DUST) {
      const c = mat === M_SAND ? 0 : mat === M_SNOW ? 1 : mat === M_GRASS ? 2 : mat === M_DIRT ? 3 : mat === M_ROCK ? 4 : 5
      d[o + 4] = 1.2
      d[o + 6] = 1.7
      d[o + 7] = 0.4
      d[o + 8] = [0.7, 0.9, 0.36, 0.42, 0.45, 0.5][c]
      d[o + 9] = [0.6, 0.92, 0.33, 0.33, 0.44, 0.5][c]
      d[o + 10] = [0.44, 0.95, 0.22, 0.24, 0.42, 0.5][c]
      d[o + 11] = c === 5 ? 0.14 : 0.34
    } else if (kind === FX_SMOKE) {
      d[o + 4] = 1.5
      d[o + 6] = 1.9
      d[o + 7] = -0.5
      d[o + 8] = d[o + 9] = d[o + 10] = 0.86
      d[o + 11] = 0.3
    } else if (kind === FX_SPARK) {
      d[o + 4] = 0.4
      d[o + 5] = 0.07
      d[o + 6] = 0
      d[o + 7] = 12
      d[o + 8] = 1
      d[o + 9] = 0.68
      d[o + 10] = 0.25
      d[o + 11] = -4
    } else if (kind === FX_SPLASH) {
      d[o + 4] = 0.75
      d[o + 6] = 0.8
      d[o + 7] = 9
      d[o + 8] = 0.84
      d[o + 9] = 0.92
      d[o + 10] = 1
      d[o + 11] = 0.5
    } else {
      d[o + 4] = kind === FX_DEBRIS ? 0.9 : 0.6
      d[o + 5] = 0.09
      d[o + 6] = 0
      d[o + 7] = 14
      d[o + 8] = d[o + 9] = d[o + 10] = 0.07
      d[o + 11] = 0.9
    }
  }

  skid(wheel: number, x: number, y: number, z: number, strength: number, width: number): void {
    const pv = this.skidPrev
    const o = wheel * 3
    if (strength <= 0) {
      this.skidOn[wheel] = 0
      return
    }
    if (!this.skidOn[wheel]) {
      this.skidOn[wheel] = 1
      pv[o] = x
      pv[o + 1] = y
      pv[o + 2] = z
      return
    }
    const dx = x - pv[o]
    const dz = z - pv[o + 2]
    const l = Math.hypot(dx, dz)
    if (l < 0.3) return
    if (l < 6) {
      const nx = (-dz / l) * width * 0.5
      const nz = (dx / l) * width * 0.5
      const q = this.skidQ
      const i = this.skidNext
      this.skidNext = (i + 1) % SKIDS
      const b = i * 12
      q[b] = pv[o] - nx
      q[b + 1] = pv[o + 1] + 0.035
      q[b + 2] = pv[o + 2] - nz
      q[b + 3] = pv[o] + nx
      q[b + 4] = pv[o + 1] + 0.035
      q[b + 5] = pv[o + 2] + nz
      q[b + 6] = x + nx
      q[b + 7] = y + 0.035
      q[b + 8] = z + nz
      q[b + 9] = x - nx
      q[b + 10] = y + 0.035
      q[b + 11] = z - nz
      this.skidA[i * 2] = Math.min(1, strength)
      this.skidA[i * 2 + 1] = this.clock
    }
    pv[o] = x
    pv[o + 1] = y
    pv[o + 2] = z
  }

  clearEffects(): void {
    this.pd.fill(0)
    this.skidA.fill(0)
    this.skidOn.fill(0)
  }

  /**
   * Rain round the camera. Every drop belongs to a cell of a lattice
   * fixed in the world, so the car drives through the rain rather than taking
   * it along: a drop's place is its cell's corner plus its own offset, wrapped
   * into a box about the eye, and it falls by the clock.
   */
  private precipitation(v: FrameView): void {
    const wv = v.weather
    if (wv.rain < 0.03) return
    const eye = this.frame.eye
    const b = v.basis
    const n = Math.floor(DROPS[this.q] * wv.rain * (v.calm ? 0.4 : 1))
    const BOX = 34
    const TALL = 22
    const fall = 10 + 3 * wv.rain
    const len = 0.8 + 0.6 * wv.rain
    const t = this.clock
    // Across the view: a drop is a thin vertical quad, turned to face the camera.
    let rx = b[0]
    let rz = b[2]
    const rl = Math.hypot(rx, rz) || 1
    rx /= rl
    rz /= rl
    const w = 0.014 + 0.01 * wv.rain
    const lit = 0.75 + 0.35 * (1 - this.frame.env.night)
    const sv = this.sv
    const wrap = (x: number, m: number): number => ((x % m) + m) % m
    for (let i = 0; i < n && this.ns < MAX_SPRITES; i++) {
      // Fixed pseudo-random offsets for this drop.
      let h = Math.imul(i + 1, 0x9e3779b1)
      const hx = ((h >>> 8) & 1023) / 1024
      h = Math.imul(h ^ (h >>> 15), 0x85ebca6b)
      const hz = ((h >>> 8) & 1023) / 1024
      h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
      const hy = ((h >>> 8) & 1023) / 1024
      const dx = wrap(hx * BOX - eye[0] + t * 0.8, BOX) - BOX / 2
      const dz = wrap(hz * BOX - eye[2], BOX) - BOX / 2
      const dy = wrap(-t * fall + hy * TALL - eye[1], TALL) - TALL * 0.35
      // Only what is in front of the camera.
      if (dx * b[6] + dy * b[7] + dz * b[8] > 0.5) continue
      let o = this.ns++ * 4 * SV
      const a = 0.28 + 0.2 * wv.rain
      for (let c = 0; c < 4; c++) {
        const side = c === 0 || c === 3 ? -w : w
        const up = c < 2 ? 0 : len
        sv[o] = dx + rx * side + 0.06 * up
        sv[o + 1] = dy + up
        sv[o + 2] = dz + rz * side
        sv[o + 3] = 0
        sv[o + 4] = 0
        sv[o + 5] = 0
        sv[o + 6] = lit
        sv[o + 7] = lit + 0.03
        sv[o + 8] = lit + 0.07
        sv[o + 9] = a
        o += SV
      }
    }
  }

  /** Nitro: a blue-white core at each exhaust and a flickering plume streaming back from it. */
  private nitroFlames(v: FrameView): void {
    const car = v.player
    const g = this.gpu[v.playerType]
    if (!car || !g) return
    // A car drawn from its model file has its pipes where that model has them, not where the built-in body does.
    // (From the seat of a model with no cabin of its own, the built-in body is the one drawn round you.)
    let ex: ArrayLike<number> = g.model.exhausts
    if (!(v.cockpit && REAL_CARS[VEHICLES[v.playerType].id]?.cabin === false)) {
      const own = this.realOf(v.playerType)?.head.exhausts
      if (own) ex = own
    }
    if (ex.length === 0) return
    const q = car.rquat
    const x = q[0]
    const y = q[1]
    const z = q[2]
    const w = q[3]
    // Columns of the car's rotation: right, up, back.
    const r0 = 1 - 2 * (y * y + z * z)
    const r1 = 2 * (x * y + z * w)
    const r2 = 2 * (x * z - y * w)
    const u0 = 2 * (x * y - z * w)
    const u1 = 1 - 2 * (x * x + z * z)
    const u2 = 2 * (y * z + x * w)
    const b0 = 2 * (x * z + y * w)
    const b1 = 2 * (y * z - x * w)
    const b2 = 1 - 2 * (x * x + y * y)
    const eye = this.frame.eye
    const ox = car.rpos[0] - eye[0]
    const oy = car.rpos[1] - eye[1]
    const oz = car.rpos[2] - eye[2]
    const k = v.boost
    const t = this.clock
    for (let i = 0; i < ex.length; i += 4) {
      const mx = ex[i]
      const my = ex[i + 1]
      const mz = ex[i + 2]
      const rr = ex[i + 3]
      const px = ox + r0 * mx + u0 * my + b0 * mz
      const py = oy + r1 * mx + u1 * my + b1 * mz
      const pz = oz + r2 * mx + u2 * my + b2 * mz
      const fl = 0.75 + 0.25 * Math.sin(t * 61 + i * 1.7) * Math.sin(t * 37 + i)
      this.sprite(px + b0 * 0.03, py + b1 * 0.03, pz + b2 * 0.03, rr * 1.5 * fl, 0.8, 0.92, 1, -0.9 * k)
      for (let j = 1; j <= 5; j++) {
        const d = j * 0.09 * (0.8 + 0.4 * fl) * (0.6 + 0.4 * k)
        const f = j / 5
        const s = rr * (1.7 - 1.1 * f) * fl
        this.sprite(px + b0 * d, py + b1 * d + 0.008 * j, pz + b2 * d, s, 0.3 + 0.4 * (1 - f), 0.5 + 0.3 * (1 - f), 1, -0.55 * k * (1 - f * 0.85))
      }
      // A faint glow round the tail.
      this.sprite(px + b0 * 0.2, py, pz + b2 * 0.2, 0.45, 0.3, 0.6, 1, -0.05 * k)
    }
  }

  /** One camera-facing sprite; a negative alpha makes it a light. */
  private sprite(x: number, y: number, z: number, size: number, r: number, g: number, b: number, a: number): void {
    if (this.ns >= MAX_SPRITES) return
    const v = this.sv
    let o = this.ns++ * 4 * SV
    for (let c = 0; c < 4; c++) {
      v[o] = x
      v[o + 1] = y
      v[o + 2] = z
      v[o + 3] = c === 0 || c === 3 ? -1 : 1
      v[o + 4] = c < 2 ? -1 : 1
      v[o + 5] = size
      v[o + 6] = r
      v[o + 7] = g
      v[o + 8] = b
      v[o + 9] = a
      o += SV
    }
  }

  protected drawEffects(v: FrameView): void {
    if (!v.cockpit) this.realPlayer(v, 1, false)
    this.programs()
    const p = this.spriteProg
    if (!p || !this.sbuf) return
    const gl = this.gl
    const eye = this.frame.eye
    const ex = eye[0]
    const ey = eye[1]
    const ez = eye[2]
    const night = this.frame.env.night
    const dt = v.dt
    this.clock += dt
    // The hero wing: it stands up as an airbrake under hard braking at speed, and lies flatter flat out.
    if (v.player) {
      const sp = Math.abs(v.player.speed)
      const want = v.player.braking && sp > 18 ? 0.62 : sp > 62 ? -0.07 : 0
      this.wingAoA += (want - this.wingAoA) * (1 - Math.exp(-dt * (want > this.wingAoA ? 7 : 3.5)))
      const A = this.partA
      A.wing = this.wingAoA
      // A wing that lies in the tail: up a little at speed, steeply as an airbrake.
      const act = v.player.braking && sp > 18 ? 0.95 : sp > 33 ? 0.17 : 0
      A.active += (act - A.active) * (1 - Math.exp(-dt * (act > A.active ? 6 : 3)))
      // The flaps: all up under braking, the inside pair up in a bend.
      const st = (v.player.wheelSteer[0] + v.player.wheelSteer[1]) * 0.5
      const brk = v.player.braking && sp > 8 ? 0.5 : 0
      const turn = Math.max(-0.45, Math.min(0.45, st * 1.6)) * Math.min(1, sp / 15)
      const ease = 1 - Math.exp(-dt * 8)
      A.flapFL += (brk + Math.max(0, -turn) - A.flapFL) * ease
      A.flapRL += (brk + Math.max(0, -turn) - A.flapRL) * ease
      A.flapFR += (brk + Math.max(0, turn) - A.flapFR) * ease
      A.flapRR += (brk + Math.max(0, turn) - A.flapRR) * ease
    }
    this.ns = 0
    const sv = this.sv

    // Rubber on the road: flat quads, oldest fading out.
    const q = this.skidQ
    for (let i = 0; i < SKIDS && this.ns < MAX_SPRITES; i++) {
      const s = this.skidA[i * 2]
      if (s <= 0) continue
      const age = this.clock - this.skidA[i * 2 + 1]
      if (age > 24) {
        this.skidA[i * 2] = 0
        continue
      }
      const b = i * 12
      const dx = q[b] - ex
      const dz = q[b + 2] - ez
      if (dx * dx + dz * dz > 150 * 150) continue
      let o = this.ns++ * 4 * SV
      const a = s * 0.6 * (1 - age / 24)
      for (let c = 0; c < 4; c++) {
        sv[o] = q[b + c * 3] - ex
        sv[o + 1] = q[b + c * 3 + 1] - ey
        sv[o + 2] = q[b + c * 3 + 2] - ez
        sv[o + 3] = 0
        sv[o + 4] = 0
        sv[o + 5] = 0
        sv[o + 6] = 0.03
        sv[o + 7] = 0.03
        sv[o + 8] = 0.03
        sv[o + 9] = a
        o += SV
      }
    }

    // Dust, smoke, sparks and spray.
    if (!v.calm) {
      const pp = this.pp
      const d = this.pd
      for (let i = 0; i < 512; i++) {
        const o = i * 12
        const life = d[o + 4]
        if (life <= 0) continue
        const age = d[o + 3] + dt
        if (age >= life) {
          d[o + 4] = 0
          continue
        }
        d[o + 3] = age
        const drag = Math.exp(-1.6 * dt)
        d[o] *= drag
        d[o + 2] *= drag
        d[o + 1] = d[o + 1] * drag - d[o + 7] * dt
        pp[i * 3] += d[o] * dt
        pp[i * 3 + 1] += d[o + 1] * dt
        pp[i * 3 + 2] += d[o + 2] * dt
        const k = age / life
        const a = d[o + 11]
        this.sprite(pp[i * 3] - ex, pp[i * 3 + 1] - ey, pp[i * 3 + 2] - ez, d[o + 5] + d[o + 6] * age, d[o + 8], d[o + 9], d[o + 10], a * (1 - k) * (a < 0 ? 1 : Math.min(1, k * 8)))
      }
    }

    this.precipitation(v)
    if (v.player && v.boost > 0.02 && !v.calm) this.nitroFlames(v)

    // Signals by day and night; street lamps, car lamps and garage beacons.
    const tiles = this.loadedTiles
    for (let t = 0; t < tiles.length; t++) {
      const tile = tiles[t]
      const mx = (tile.cx + 0.5) * CHUNK - ex
      const mz = (tile.cz + 0.5) * CHUNK - ez
      const far = mx * mx + mz * mz
      if (far > LAMP_FAR * LAMP_FAR) continue
      const sg = far > 330 * 330 ? NONE : tile.signals
      for (let i = 0; i < sg.length; i += 7) {
        const dx = ex - sg[i]
        const dz = ez - sg[i + 2]
        if (dx * sg[i + 3] + dz * sg[i + 4] < 1) continue
        const st = signalState(sg[i + 6], sg[i + 5], v.time)
        const y = sg[i + 1] + (st === SIG_GREEN ? -0.32 : st === SIG_YELLOW ? 0 : 0.32) - ey
        const r = st === SIG_GREEN ? 0.1 : 1
        const g = st === SIG_GREEN ? 1 : st === SIG_YELLOW ? 0.7 : 0.1
        const b = st === SIG_GREEN ? 0.4 : 0.06
        this.sprite(-dx, y, -dz, 0.2, r, g, b, -3.2)
        this.sprite(-dx, y, -dz, 0.7 + night * 0.5, r, g, b, -0.35 - 0.5 * night)
      }
      if (night > 0.2 && far < 260 * 260) {
        const lp = tile.lamps
        for (let i = 0; i < lp.length; i += 3) {
          this.sprite(lp[i] - ex, lp[i + 1] - ey - 0.1, lp[i + 2] - ez, 0.45, 1, 0.84, 0.6, -3 * night)
          this.sprite(lp[i] - ex, lp[i + 1] - ey - 0.1, lp[i + 2] - ez, 2.4, 1, 0.8, 0.52, -0.3 * night)
        }
      } else if (night > 0.2 && this.ns < MAX_SPRITES - FAR_LAMP_KEEP) {
        // Farther off (the far tiles carry only the highway lamps), one point of light each, a few pixels across, so
        // a lit highway shows as a line of lights to the horizon; room is kept for the cars' lamps drawn after.
        const lp = tile.lamps
        for (let i = 0; i < lp.length && this.ns < MAX_SPRITES - FAR_LAMP_KEEP; i += 3) {
          const dx = lp[i] - ex
          const dz = lp[i + 2] - ez
          const d = Math.sqrt(dx * dx + dz * dz)
          this.sprite(dx, lp[i + 1] - ey - 0.1, dz, 0.6 + d * 0.0032, 1, 0.84, 0.6, -1.8 * night)
        }
      }
    }
    if (night > 0.3) {
      const list = v.traffic
      for (let i = 0; i < list.length; i++) {
        const c = list[i]
        if (!c.active || c.mode === TC_PARKED) continue
        const dx = c.x - ex
        const dz = c.z - ez
        if (dx * dx + dz * dz > 220 * 220) continue
        const g = this.gpuT[c.type] ?? this.gpu[c.type]
        if (!g) continue
        const sy = Math.sin(c.yaw)
        const cy = Math.cos(c.yaw)
        // Seen from the front its headlamps show, from behind its tail lamps.
        const front = -(dx * -sy + dz * -cy) > 0
        const lamps = front ? g.model.headlights : g.model.taillights
        for (let k = 0; k < lamps.length; k += 3) {
          const lx = lamps[k]
          const lz = lamps[k + 2]
          const wx = dx + cy * lx + sy * lz
          const wz = dz - sy * lx + cy * lz
          if (front) this.sprite(wx, c.y + lamps[k + 1] - ey, wz, 0.9, 1, 0.95, 0.82, -1.3)
          else this.sprite(wx, c.y + lamps[k + 1] - ey, wz, c.braking ? 0.75 : 0.5, 1, 0.08, 0.04, c.braking ? -1.6 : -0.8)
        }
      }
    }
    const pulse = v.calm ? 0.8 : 0.65 + 0.35 * Math.sin(v.time * 2.2)
    for (let i = 0; i < v.nBeacons; i++) {
      const bx = v.beacons[i * 3] - ex
      const by = v.beacons[i * 3 + 1] - ey
      const bz = v.beacons[i * 3 + 2] - ez
      if (bx * bx + bz * bz < 30 * 30) continue
      for (let k = 0; k < 7; k++) this.sprite(bx, by + 1.5 + k * 2.4, bz, 1.9 - k * 0.14, v.accent[0], v.accent[1], v.accent[2], -(0.55 - k * 0.06) * pulse)
    }
    if (this.ns === 0) return

    gl.useProgram(p.p)
    this.applyFrameUniforms(p)
    gl.uniform3f(p.u.uOff, 0, 0, 0)
    gl.uniform3f(p.u.uRight, v.basis[0], v.basis[1], v.basis[2])
    gl.uniform3f(p.u.uUp, v.basis[3], v.basis[4], v.basis[5])
    unbindMesh(this.x)
    gl.bindBuffer(gl.ARRAY_BUFFER, this.sbuf)
    gl.bufferData(gl.ARRAY_BUFFER, sv.subarray(0, this.ns * 4 * SV), gl.DYNAMIC_DRAW)
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.sidx)
    gl.enableVertexAttribArray(0)
    gl.enableVertexAttribArray(1)
    gl.enableVertexAttribArray(2)
    gl.vertexAttribPointer(0, 3, GLF, false, SV * 4, 0)
    gl.vertexAttribPointer(1, 3, GLF, false, SV * 4, 12)
    gl.vertexAttribPointer(2, 4, GLF, false, SV * 4, 24)
    if (!this.x.vao) {
      for (let i = 3; i < this.attrs.enabled; i++) gl.disableVertexAttribArray(i)
      this.attrs.enabled = 3
    }
    gl.enable(gl.POLYGON_OFFSET_FILL)
    gl.polygonOffset(-2, -4)
    gl.drawElements(gl.TRIANGLES, this.ns * 6, gl.UNSIGNED_SHORT, 0)
    gl.disable(gl.POLYGON_OFFSET_FILL)
    this.draws++
    this.tris += this.ns * 2
  }

  prepareCar(type: number): void {
    if (this.lost || this.gpu[type] || type < 0 || type >= VEHICLES.length) return
    const cv = bodyCurves(VEHICLES[type])
    this.gpu[type] = this.gpuFrom(
      type,
      buildCarModel(VEHICLES[type]),
      cv.sculpt ? cv.mirror : null,
      cv.cabin && !cv.roofless && cv.sh.screen > cv.sh.hood + 0.01 ? [cv.zAt(cv.sh.hood), cv.zAt(cv.sh.screen), cv.top(cv.sh.hood), cv.top(cv.sh.screen)] : null,
    )
  }

  /** A car model's meshes on the GPU. */
  private gpuFrom(type: number, model: CarModel, hide: [number, number, number] | null, pillar: [number, number, number, number] | null): GpuCar {
    const x = this.x
    const spec = VEHICLES[type]
    const g: GpuCar = {
      model,
      hide,
      pillar,
      body: createMesh(x, model.body.vtx, model.body.idx, L_CAR),
      bodyLow: createMesh(x, model.bodyLow.vtx, model.bodyLow.idx, L_CAR),
      wheel: createMesh(x, model.wheel.vtx, model.wheel.idx, L_CAR),
      wheelLow: createMesh(x, model.wheelLow.vtx, model.wheelLow.idx, L_CAR),
      whole: null,
      wholeLow: null,
      parts: [],
    }
    for (const part of model.parts) {
      const m = createMesh(x, part.mesh.vtx, part.mesh.idx, L_CAR)
      if (m) g.parts.push({ mesh: m, pivot: part.pivot, drive: part.drive })
    }
    if (model.body.nv + 4 * model.wheel.nv < 65536) {
      const w = wholeCar(spec, model.body, model.wheel)
      g.whole = createMesh(x, w.vtx, w.idx, L_CAR)
    }
    const wl = wholeCar(spec, model.bodyLow, model.wheelLow)
    g.wholeLow = createMesh(x, wl.vtx, wl.idx, L_CAR)
    return g
  }

  /** The real cars' traffic copies (render/trafficmodels.ts). */
  private readonly tm = new TrafficModels()
  /** Each vehicle as the traffic draws it, once its real model's copy has come. */
  private readonly gpuT: (GpuCar | undefined)[] = []

  /** The car the traffic and the kerbs show for a vehicle: its real model's traffic copy, else its built shape. */
  private trafficCar(type: number): GpuCar | null {
    const t = this.gpuT[type]
    if (t) return t
    const spec = VEHICLES[type]
    if (!spec || this.lost) return null
    this.tm.load()
    const m = this.tm.get(spec.id)
    if (m) {
      const g = this.gpuFrom(type, m, null, null)
      this.gpuT[type] = g
      return g
    }
    this.prepareCar(type)
    return this.gpu[type] ?? null
  }

  /** Model-to-world rotation from a quaternion. */
  private rotQ(q: Float64Array): void {
    const x = q[0]
    const y = q[1]
    const z = q[2]
    const w = q[3]
    const r = this.rot
    r[0] = 1 - 2 * (y * y + z * z)
    r[1] = 2 * (x * y + z * w)
    r[2] = 2 * (x * z - y * w)
    r[3] = 2 * (x * y - z * w)
    r[4] = 1 - 2 * (x * x + z * z)
    r[5] = 2 * (y * z + x * w)
    r[6] = 2 * (x * z + y * w)
    r[7] = 2 * (y * z - x * w)
    r[8] = 1 - 2 * (x * x + y * y)
  }

  /** Model-to-world rotation from a heading and a pitch (nose up positive). */
  private rotYP(yaw: number, pitch: number): void {
    const cy = Math.cos(yaw)
    const sy = Math.sin(yaw)
    const cp = Math.cos(pitch)
    const sp = Math.sin(pitch)
    const r = this.rot
    // Ry(yaw) * Rx(pitch), column-major.
    r[0] = cy
    r[1] = 0
    r[2] = -sy
    r[3] = sy * sp
    r[4] = cp
    r[5] = cy * sp
    r[6] = sy * cp
    r[7] = -sp
    r[8] = cy * cp
  }

  /** Draws one car in a single call, its wheels standing still (see wholeCar). False when it has no such mesh. */
  private still(p: Prog, depth: boolean, g: GpuCar, type: number, ox: number, oy: number, oz: number, far: boolean): boolean {
    const m = far ? g.wholeLow : g.whole
    if (!m) return false
    const gl = this.gl
    gl.uniformMatrix3fv(p.u.uRot, false, this.rot)
    gl.uniform3f(p.u.uOff, ox, oy, oz)
    if (!depth) {
      const sm = g.model.seams
      gl.uniform3f(p.u.uSeamZ, sm[0], sm[1], sm[2])
      gl.uniform2f(p.u.uSeamY, sm[3], sm[4])
      gl.uniform1f(p.u.uSpokes, VEHICLES[type].spokes ?? 5)
      this.rimUniforms(p, type)
    }
    bindMesh(this.x, m, this.attrs)
    gl.drawElements(gl.TRIANGLES, m.count, m.itype, 0)
    this.draws++
    this.tris += m.count / 3
    return true
  }

  /** Draws one car: its body, then each wheel turned, steered and set on its hub. */
  private one(
    p: Prog, depth: boolean, g: GpuCar, type: number, ox: number, oy: number, oz: number, far: boolean,
    wheels: Float32Array | null, steerL: number, steerR: number, spin: number, anim: Record<string, number> | null = null,
  ): void {
    const gl = this.gl
    const body = far ? g.bodyLow : g.body
    const wheel = far ? g.wheelLow : g.wheel
    const r = this.rot
    gl.uniformMatrix3fv(p.u.uRot, false, r)
    gl.uniform3f(p.u.uOff, ox, oy, oz)
    if (!depth) {
      const sm = g.model.seams
      gl.uniform3f(p.u.uSeamZ, sm[0], sm[1], sm[2])
      gl.uniform2f(p.u.uSeamY, sm[3], sm[4])
    }
    if (body) {
      bindMesh(this.x, body, this.attrs)
      gl.drawElements(gl.TRIANGLES, body.count, body.itype, 0)
      this.draws++
      this.tris += body.count / 3
    }
    if (!far && g.parts.length) {
      // Moving parts turn about X through their pivots: R' = R Rx(a), and the pivot stays put. A positive angle
      // lifts a part's trailing edge.
      for (const part of g.parts) {
        const an = -(anim ? anim[part.drive] ?? 0 : 0)
        const ca = Math.cos(an)
        const sa = Math.sin(an)
        const q = this.prot
        for (let k = 0; k < 3; k++) {
          q[k] = r[k]
          q[3 + k] = ca * r[3 + k] + sa * r[6 + k]
          q[6 + k] = -sa * r[3 + k] + ca * r[6 + k]
        }
        gl.uniformMatrix3fv(p.u.uRot, false, q)
        const [, py, pz] = part.pivot
        const dy = py - (ca * py - sa * pz)
        const dz = pz - (sa * py + ca * pz)
        gl.uniform3f(p.u.uOff, ox + dy * r[3] + dz * r[6], oy + dy * r[4] + dz * r[7], oz + dy * r[5] + dz * r[8])
        bindMesh(this.x, part.mesh, this.attrs)
        gl.drawElements(gl.TRIANGLES, part.mesh.count, part.mesh.itype, 0)
        this.draws++
        this.tris += part.mesh.count / 3
      }
      gl.uniformMatrix3fv(p.u.uRot, false, r)
      gl.uniform3f(p.u.uOff, ox, oy, oz)
    }
    if (!wheel) return
    const s = VEHICLES[type]
    if (!depth) {
      gl.uniform4f(p.u.uFinish, 0, 0, 0, 0)
      gl.uniform1f(p.u.uSpokes, s.spokes ?? 5)
      this.rimUniforms(p, type)
    }
    bindMesh(this.x, wheel, this.attrs)
    const w = this.wrot
    for (let i = 0; i < 4; i++) {
      const left = i === 0 || i === 2
      const front = i < 2
      const lx = wheels ? wheels[i * 3] : (left ? -1 : 1) * s.track * 0.5
      const ly = wheels ? wheels[i * 3 + 1] : s.wheelR
      const lz = wheels ? wheels[i * 3 + 2] : (front ? -1 : 1) * s.wheelbase * 0.5
      // Wheel = car * Ry(steer, plus half a turn on the left) * Rx(roll).
      const a = (front ? (left ? steerL : steerR) : 0) + (left ? Math.PI : 0)
      const b = left ? spin : -spin
      const ca = Math.cos(a)
      const sa = Math.sin(a)
      const cb = Math.cos(b)
      const sb = Math.sin(b)
      // Columns of Ry(a) * Rx(b): (ca, 0, -sa), (sa sb, cb, ca sb), (sa cb, -sb, ca cb).
      for (let k = 0; k < 3; k++) {
        const r0 = r[k]
        const r1 = r[3 + k]
        const r2 = r[6 + k]
        w[k] = r0 * ca - r2 * sa
        w[3 + k] = r0 * sa * sb + r1 * cb + r2 * ca * sb
        w[6 + k] = r0 * sa * cb - r1 * sb + r2 * ca * cb
      }
      gl.uniformMatrix3fv(p.u.uRot, false, w)
      gl.uniform3f(p.u.uOff, ox + r[0] * lx + r[3] * ly + r[6] * lz, oy + r[1] * lx + r[4] * ly + r[7] * lz, oz + r[2] * lx + r[5] * ly + r[8] * lz)
      if (!depth) gl.uniform2f(p.u.uWheel, spin, left ? -1 : 1)
      gl.drawElements(gl.TRIANGLES, wheel.count, wheel.itype, 0)
      this.draws++
      this.tris += wheel.count / 3
    }
  }

  /** The player's car: body and wheels, as the physics has them. */
  private playerCar(v: FrameView, p: Prog, depth: boolean, built = false): void {
    const car = v.player
    if (!car) return
    const gl = this.gl
    const eye = this.frame.eye
    this.prepareCar(v.playerType)
    const g = this.gpu[v.playerType]
    if (!g) return
    // From the seat it is drawn in the head's steadied frame (its shadow still falls from the body as it is).
    this.rotQ(!depth && v.cockpit?.frame ? v.cockpit.frame : car.rquat)
    // A car with its model file loaded is drawn from that (realPlayer); here only its shadow.
    const rc = built ? null : this.realOf(v.playerType)
    if (rc) {
      if (depth) {
        // Its shadow from its light traffic copy (the same shape in a few thousand triangles), not from the
        // full model again: an ultra car's model alone is several times the rest of the frame.
        // Only a traffic copy that has really arrived (trafficCar() would otherwise give the built shape).
        const gt = this.gpuT[v.playerType] ?? (this.tm.get(VEHICLES[v.playerType].id) ? this.trafficCar(v.playerType) : null)
        if (gt) this.one(p, true, gt, v.playerType, car.rpos[0] - eye[0], car.rpos[1] - eye[1], car.rpos[2] - eye[2], false, car.wheelPos, car.wheelSteer[0], car.wheelSteer[1], car.wheelSpin[0], this.partA)
        else if (this.real) {
          this.draws += this.real.draw(rc, p, true, this.attrs, this.rot, car.rpos[0] - eye[0], car.rpos[1] - eye[1], car.rpos[2] - eye[2], car.wheelPos, VEHICLES[v.playerType].wheelR, car.wheelSteer[0], car.wheelSteer[1], car.wheelSpin[0], 0, 0, false)
        }
      }
      return
    }
    if (!depth) {
      const blink = (v.time * 1.5) % 1 < 0.5 ? 1 : 0
      const flash = 1 + (Math.floor(v.time * 5) & 1)
      const pt = PAINTS[v.playerPaint] ?? PAINTS[0]
      gl.uniform3f(p.u.uPaint, this.lin[v.playerPaint * 3], this.lin[v.playerPaint * 3 + 1], this.lin[v.playerPaint * 3 + 2])
      const pp = v.playerPaint * 3
      gl.uniform4f(p.u.uFlip, this.linFlip[pp], this.linFlip[pp + 1], this.linFlip[pp + 2], pt.flip ? 1 : 0)
      // Supercars and ultra cars show their brakes through the spokes.
      const spec = VEHICLES[v.playerType]
      if (hasNitro(spec)) {
        const cc = spec.calipers ?? [200, 22, 26]
        gl.uniform4f(p.u.uCaliper, Math.pow(cc[0] / 255, 2.2), Math.pow(cc[1] / 255, 2.2), Math.pow(cc[2] / 255, 2.2), 1)
      } else gl.uniform4f(p.u.uCaliper, 0, 0, 0, 0)
      gl.uniform3f(p.u.uFlipMid, this.linMid[pp], this.linMid[pp + 1], this.linMid[pp + 2])
      gl.uniform3f(p.u.uTrim, this.trim[v.playerType * 3], this.trim[v.playerType * 3 + 1], this.trim[v.playerType * 3 + 2])
      gl.uniform4f(p.u.uFinish, pt.metal, pt.gloss, v.headlights ? 1 : 0, car.braking ? 1 : 0)
      gl.uniform4f(p.u.uSig, (v.signal < 0 || v.signal === 2) && blink ? 1 : 0, v.signal > 0 && blink ? 1 : 0, car.gear < 0 ? 1 : 0, VEHICLES[v.playerType].livery === 'police' ? flash : 0)
      if (g.hide && v.cockpit) {
        gl.uniform3f(p.u.uHideC, g.hide[0], g.hide[1], g.hide[2])
        gl.uniform3f(p.u.uHideH, MIRROR_H[0] + 0.035, MIRROR_H[1] + 0.012, MIRROR_H[2] + 0.008)
      } else gl.uniform3f(p.u.uHideH, 0, 0, 0)
      if (g.pillar && v.cockpit) gl.uniform4f(p.u.uPillar, g.pillar[0], g.pillar[1], g.pillar[2], g.pillar[3])
      else gl.uniform4f(p.u.uPillar, 0, 0, 0, 0)
    }
    this.one(p, depth, g, v.playerType, car.rpos[0] - eye[0], car.rpos[1] - eye[1], car.rpos[2] - eye[2], false, car.wheelPos, car.wheelSteer[0], car.wheelSteer[1], car.wheelSpin[0], this.partA)
    // Nothing else wears the colour-shift paint or shows its brakes.
    if (!depth) {
      gl.uniform4f(p.u.uFlip, 0, 0, 0, 0)
      gl.uniform4f(p.u.uCaliper, 0, 0, 0, 0)
    }
  }

  /** Hands in an unzipped car file directly, for a vehicle id (tests). */
  async adoptCar(id: string, buf: ArrayBuffer): Promise<void> {
    if (!this.real) this.real = new RealCars(this.x, this.logs)
    await this.real.adopt(id, buf)
  }

  /** The vehicle's model-file car when it is loaded (starting the load if not). */
  private realOf(type: number): RealGpu | null {
    if (this.lost) return null
    if (!this.real) this.real = new RealCars(this.x, this.logs)
    // Phones keep smaller car textures (cars loaded from now on).
    this.real.texMax = this.q <= 0 ? 512 : this.q === 1 ? 1024 : 2048
    return this.real.get(VEHICLES[type].id)
  }

  /**
   * The player's car from its model file: pass 0 the solid parts, 1 the glass (blended, after the world).
   * From the seat (inside) both sides of everything show and the cockpit's projection is used. False when not loaded.
   */
  private realPlayer(v: FrameView, pass: number, inside: boolean): boolean {
    const car = v.player
    if (!car) return false
    const rc = this.realOf(v.playerType)
    const R = this.real
    if (!rc || !R) return false
    const p = R.program(this.shOpt)
    if (!p) return false
    const gl = this.gl
    gl.useProgram(p.p)
    this.applyFrameUniforms(p)
    if (inside) gl.uniformMatrix4fv(p.u.uViewProj, false, this.cvp)
    const pt = PAINTS[v.playerPaint] ?? PAINTS[0]
    const pp = v.playerPaint * 3
    const blink = (v.time * 1.5) % 1 < 0.5 ? 1 : 0
    gl.uniform3f(p.u.uPaint, this.lin[pp], this.lin[pp + 1], this.lin[pp + 2])
    gl.uniform4f(p.u.uFlip, this.linFlip[pp], this.linFlip[pp + 1], this.linFlip[pp + 2], pt.flip ? 1 : 0)
    gl.uniform3f(p.u.uFlipMid, this.linMid[pp], this.linMid[pp + 1], this.linMid[pp + 2])
    gl.uniform4f(p.u.uTone, this.linTone[pp], this.linTone[pp + 1], this.linTone[pp + 2], this.toneAt[pp])
    gl.uniform2f(p.u.uToneAt, this.toneAt[pp + 1], this.toneAt[pp + 2])
    gl.uniform4f(p.u.uFinish, pt.metal, pt.gloss, v.headlights ? 1 : 0, car.braking ? 1 : 0)
    // From the seat an everyday car's model may be drawn mirrored, so its driver sits on the side the traffic wants:
    // then its left is the car's right (lamps, wheels), its wheels steer and its steering wheel turns the other way
    // in the model, and its triangles wind the other way round.
    const spec = VEHICLES[v.playerType]
    const flip = inside && !!v.cockpit && seatMirrored(spec.id, !!spec.ultra, v.cockpit.rhd)
    const sigL = (v.signal < 0 || v.signal === 2) && blink ? 1 : 0
    const sigR = v.signal > 0 && blink ? 1 : 0
    gl.uniform4f(p.u.uSig, flip ? sigR : sigL, flip ? sigL : sigR, car.gear < 0 ? 1 : 0, 0)
    gl.uniform1f(p.u.uInside, inside ? 1 : 0)
    // From the seat, in the head's steadied frame: the cabin holds still round the eye.
    this.rotQ(inside && v.cockpit?.frame ? v.cockpit.frame : car.rquat)
    let wheels = car.wheelPos
    if (flip) {
      this.rot[0] = -this.rot[0]
      this.rot[1] = -this.rot[1]
      this.rot[2] = -this.rot[2]
      const w = this.swapped
      for (const [a, b] of [[0, 1], [1, 0], [2, 3], [3, 2]]) for (let k = 0; k < 3; k++) w[a * 3 + k] = car.wheelPos[b * 3 + k]
      wheels = w
      gl.frontFace(gl.CW)
    }
    const eye = this.frame.eye
    const ratio = REAL_CARS[spec.id]?.ratio ?? 9
    const turn = (v.cockpit ? v.cockpit.steer : (car.wheelSteer[0] + car.wheelSteer[1]) * 0.5) * ratio * (flip ? -1 : 1)
    // A printed livery (a bus's, a taxi's) as its model has it, or painted over its body colour.
    R.ownLivery = v.playerPaint === FACTORY
    this.draws += R.draw(
      rc, p, false, this.attrs, this.rot, car.rpos[0] - eye[0], car.rpos[1] - eye[1], car.rpos[2] - eye[2],
      wheels, spec.wheelR, flip ? -car.wheelSteer[1] : car.wheelSteer[0], flip ? -car.wheelSteer[0] : car.wheelSteer[1], car.wheelSpin[0], turn, pass, !inside,
    )
    R.ownLivery = false
    if (flip) gl.frontFace(gl.CCW)
    return true
  }

  private rimUniforms(p: Prog, type: number): void {
    const gl = this.gl
    const o = type * 6
    gl.uniform3f(p.u.uRimCol, this.rims[o], this.rims[o + 1], this.rims[o + 2])
    gl.uniform3f(p.u.uHubCol, this.rims[o + 3], this.rims[o + 4], this.rims[o + 5])
  }

  /**
   * The driver's seat. The world is finished, so its depth is thrown away and
   * the player's own car is drawn over it with a projection whose near plane
   * is close enough for the steering wheel: first the body (the bonnet and
   * the mirrors show past the dash), then the cabin, the wheel and the dials.
   */
  protected drawOverlay(v: FrameView): void {
    const ck = v.cockpit
    const car = v.player
    if (!ck || !car) return
    this.programs()
    const p = this.carProg
    if (!p) return
    const gl = this.gl
    perspective(this.cproj, v.fov, this.width / this.height, 0.045, 80)
    mul4(this.cvp, this.cproj, this.view)
    gl.clear(gl.DEPTH_BUFFER_BIT)
    // A car from a model file has its own cabin: drawn whole from the seat, then its glass over it. A model with
    // no interior is seen from the seat as the built-in car, body and cockpit, so the two always fit.
    const rcar = REAL_CARS[VEHICLES[v.playerType].id]
    const builtSeat = rcar?.cabin === false
    if (!builtSeat && this.realPlayer(v, 0, true)) {
      gl.enable(gl.BLEND)
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
      gl.depthMask(false)
      this.realPlayer(v, 1, true)
      gl.depthMask(true)
      gl.disable(gl.BLEND)
      gl.enable(gl.CULL_FACE)
      gl.cullFace(gl.BACK)
      // A model with no dashboard of its own: the built dash, wheel and dials in front of the driver, over it.
      if (rcar?.dash) this.drawCockpit(v, ck, car)
      return
    }
    // Both sides of the shell: its back faces are the lining the cabin does not reach.
    gl.disable(gl.CULL_FACE)
    gl.useProgram(p.p)
    this.applyFrameUniforms(p)
    gl.uniformMatrix4fv(p.u.uViewProj, false, this.cvp)
    gl.uniform1f(p.u.uInside, 1)
    this.playerCar(v, p, false, builtSeat)
    gl.enable(gl.CULL_FACE)
    gl.cullFace(gl.BACK)
    this.drawCockpit(v, ck, car)
  }

  /** The built cabin (or, in a model with no dashboard, its dash, wheel and dials), over whatever is drawn. */
  private drawCockpit(v: FrameView, ck: CockpitView, car: NonNullable<FrameView['player']>): void {
    // The cabin is inside the body, so it simply covers it: nothing of the shell, the wheel wells or the tyres can poke in.
    this.gl.clear(this.gl.DEPTH_BUFFER_BIT)
    if (!this.cockpit) this.cockpit = new Cockpit(this.x, this.logs)
    const eye = this.frame.eye
    this.rotQ(ck.frame ?? car.rquat)
    this.draws += this.cockpit.draw(
      v, ck, this.shOpt, this.attrs, this.rot, car.rpos[0] - eye[0], car.rpos[1] - eye[1], car.rpos[2] - eye[2],
      this.cvp, this.lin, v.playerPaint * 3, this.frame.env.night, this.frameUniforms,
    )
  }

  private readonly frameUniforms = (p: Prog): void => this.applyFrameUniforms(p)

  private all(v: FrameView, p: Prog, depth: boolean): void {
    const gl = this.gl
    const eye = this.frame.eye
    const night = this.frame.env.night
    const blink = (v.time * 1.5) % 1 < 0.5 ? 1 : 0
    const flash = 1 + (Math.floor(v.time * 5) & 1)
    const reach = depth ? 130 : TRAFFIC_REACH
    // From the driver's seat the player's own car is drawn last, with its cabin (drawOverlay); it still casts its shadow.
    if (depth || !v.cockpit) this.playerCar(v, p, depth)
    const list = v.traffic
    const b = v.basis
    for (let i = 0; i < list.length; i++) {
      const c = list[i]
      if (!c.active) continue
      const ox = c.x - eye[0]
      const oy = c.y - eye[1]
      const oz = c.z - eye[2]
      const d2 = ox * ox + oz * oz
      if (d2 > reach * reach) continue
      // Behind the camera and not close: nothing to draw.
      if (!depth && -(ox * b[6] + oy * b[7] + oz * b[8]) < -12) continue
      // Half dissolved: no shadow yet (or any more).
      const fade = c.mode === TC_PARKED ? 1 : c.fade
      if (depth && fade < 0.5) continue
      const g = this.trafficCar(c.type)
      if (!g) continue
      this.rotYP(c.yaw, c.pitch)
      if (!depth) {
        gl.uniform1f(p.u.uFade, fade)
        const pt = PAINTS[c.paint] ?? PAINTS[0]
        const lamps = night > 0.35 && c.mode !== TC_PARKED ? 1 : 0
        gl.uniform3f(p.u.uPaint, this.lin[c.paint * 3], this.lin[c.paint * 3 + 1], this.lin[c.paint * 3 + 2])
        gl.uniform3f(p.u.uTrim, this.trim[c.type * 3], this.trim[c.type * 3 + 1], this.trim[c.type * 3 + 2])
        gl.uniform4f(p.u.uFinish, pt.metal, pt.gloss, lamps, c.braking && c.mode !== TC_PARKED ? 1 : 0)
        gl.uniform4f(p.u.uSig, (c.signal < 0 || c.hazard) && blink ? 1 : 0, (c.signal > 0 || c.hazard) && blink ? 1 : 0, 0, VEHICLES[c.type].livery === 'police' && c.mode !== TC_PARKED ? flash : 0)
      }
      // Far off, or standing at the kerb, a car's wheels are not seen to turn: one draw does.
      const far = d2 > this.nearCar()
      if ((far || c.mode === TC_PARKED) && this.still(p, depth, g, c.type, ox, oy, oz, far)) continue
      this.one(p, depth, g, c.type, ox, oy, oz, far, null, c.steer, c.steer, c.spin)
    }
    if (!depth) gl.uniform1f(p.u.uFade, 1)
    this.parkedCars(v, p, depth)
    this.trains(v, p, depth)
  }

  /**
   * The metro's trains, from the rail stretches the tiles hold. Where a train is
   * is a matter of the clock alone, so every tile agrees and trains run on
   * from one tile to the next: on each track one every TRAIN_EVERY metres,
   * moving at TRAIN_SPEED, three carriages long.
   */
  private trains(v: FrameView, p: Prog, depth: boolean): void {
    const tiles = this.loadedTiles
    const eye = this.frame.eye
    const gl = this.gl
    const b = v.basis
    const reach = depth ? 140 : 520
    if (!this.cabMesh) {
      const cm = buildCarriage(true)
      const mm = buildCarriage(false)
      this.cabMesh = createMesh(this.x, cm.vtx, cm.idx, L_CAR)
      this.midMesh = createMesh(this.x, mm.vtx, mm.idx, L_CAR)
    }
    const night = this.frame.env.night
    const step = CARRIAGE_LEN + CARRIAGE_GAP
    for (let ti = 0; ti < tiles.length; ti++) {
      const rs = tiles[ti].rails
      for (let i = 0; i < rs.length; i += 5) {
        const axis = rs[i]
        const fixed = rs[i + 1]
        const a0 = rs[i + 2]
        const a1 = rs[i + 3]
        const y = rs[i + 4] + 0.12
        const mx = axis === 0 ? fixed : (a0 + a1) / 2
        const mz = axis === 0 ? (a0 + a1) / 2 : fixed
        const dx0 = mx - eye[0]
        const dz0 = mz - eye[2]
        if (dx0 * dx0 + dz0 * dz0 > (reach + 90) * (reach + 90)) continue
        for (let dir = -1; dir <= 1; dir += 2) {
          // Each track has its own phase, from the line it is on, so trains on neighbouring lines do not run in step.
          const phase = ((fixed * 0.618 + (dir > 0 ? 0 : 517)) % TRAIN_EVERY + TRAIN_EVERY) % TRAIN_EVERY
          const run = (((v.time * TRAIN_SPEED + phase) % TRAIN_EVERY) + TRAIN_EVERY) % TRAIN_EVERY
          // The front of train j is at j * TRAIN_EVERY + dir * run; its carriages trail behind it.
          const j0 = Math.floor((a0 - 60) / TRAIN_EVERY) - 1
          const j1 = Math.ceil((a1 + 60) / TRAIN_EVERY) + 1
          for (let j = j0; j <= j1; j++) {
            const front = j * TRAIN_EVERY + dir * run
            for (let c = 0; c < 3; c++) {
              const at = front - dir * (CARRIAGE_LEN / 2 + c * step)
              if (at < a0 || at >= a1) continue
              const across = dir * 1.65
              const x = axis === 0 ? fixed + across : at
              const z = axis === 0 ? at : fixed - across
              const ox = x - eye[0]
              const oy = y - eye[1]
              const oz = z - eye[2]
              if (ox * ox + oz * oz > reach * reach) continue
              if (!depth && -(ox * b[6] + oy * b[7] + oz * b[8]) < -20) continue
              const cab = c !== 1
              const m = cab ? this.cabMesh : this.midMesh
              if (!m) continue
              // The rear cab faces backwards: its lamps show red to what follows.
              const ahead = c === 2 ? -dir : dir
              const yaw = axis === 0 ? (ahead > 0 ? Math.PI : 0) : ahead > 0 ? -Math.PI / 2 : Math.PI / 2
              this.rotYP(yaw, 0)
              if (!depth) {
                gl.uniform3f(p.u.uPaint, 0.62, 0.64, 0.66)
                gl.uniform3f(p.u.uTrim, 0.5, 0.52, 0.55)
                gl.uniform4f(p.u.uFinish, 0.5, 0.85, c === 0 && night > 0.2 ? 1 : 0, c === 2 ? 0.4 : 0)
                gl.uniform4f(p.u.uSig, 0, 0, 0, 0)
                gl.uniform3f(p.u.uSeamZ, 99, 99, 99)
                gl.uniform2f(p.u.uSeamY, 0, 0)
                gl.uniform3f(p.u.uHideH, 0, 0, 0)
              }
              gl.uniformMatrix3fv(p.u.uRot, false, this.rot)
              gl.uniform3f(p.u.uOff, ox, oy, oz)
              bindMesh(this.x, m, this.attrs)
              gl.drawElements(gl.TRIANGLES, m.count, m.itype, 0)
              this.draws++
              this.tris += m.count / 3
            }
          }
        }
      }
    }
  }

  /** Squared distance past which the traffic and parked cars take their far, lighter versions (sooner on phones). */
  private nearCar(): number {
    const d = this.q <= 0 ? 45 : this.q === 1 ? 80 : this.q === 2 ? 110 : 130
    return d * d
  }

  /** How far parked cars are drawn from the tiles, by quality; their shadows reach less far. */
  private static readonly PARK_REACH = [80, 110, 170, 240]

  /**
   * The cars parked at the kerb, straight from the tiles that hold them, so they
   * are there as soon as their street is: the traffic takes up only the few next
   * to the player (to be shoved about) and draws those itself.
   */
  private parkedCars(v: FrameView, p: Prog, depth: boolean): void {
    const pv = v.parked
    if (!pv) return
    const gl = this.gl
    const eye = this.frame.eye
    const b = v.basis
    const reach = depth ? 100 : GameRenderer.PARK_REACH[this.q] ?? 210
    const turn = pv.left ? Math.PI : 0
    const tiles = this.loadedTiles
    for (let t = 0; t < tiles.length; t++) {
      const tile = tiles[t]
      const pk = tile.parked
      if (pk.length === 0) continue
      const mx = (tile.cx + 0.5) * CHUNK - eye[0]
      const mz = (tile.cz + 0.5) * CHUNK - eye[2]
      if (mx * mx + mz * mz > (reach + 91) * (reach + 91)) continue
      for (let i = 0; i < pk.length; i += 5) {
        const ox = pk[i] - eye[0]
        const oy = pk[i + 1] - eye[1]
        const oz = pk[i + 2] - eye[2]
        const d2 = ox * ox + oz * oz
        if (d2 > reach * reach) continue
        if (!depth && -(ox * b[6] + oy * b[7] + oz * b[8]) < -8) continue
        // Out of the picture altogether (a 3 m sphere against the view's sides).
        if (!depth) {
          const P = this.planes
          let out = false
          for (let q = 0; q < 6 && !out; q++) {
            const l = Math.hypot(P[q * 4], P[q * 4 + 1], P[q * 4 + 2])
            out = P[q * 4] * ox + P[q * 4 + 1] * (oy + 0.8) + P[q * 4 + 2] * oz + P[q * 4 + 3] < -3 * l
          }
          if (out) continue
        }
        const seed = pk[i + 4] | 0
        if (!parkedKeep(seed, pv.parkedShare) || pv.taken(parkedKey(pk[i], pk[i + 2]))) continue
        const type = parkedType(seed)
        const g = this.trafficCar(type)
        if (!g) continue
        this.rotYP(pk[i + 3] + turn, 0)
        if (!depth) {
          const spec = VEHICLES[type]
          const paint = spec.livery === 'none' ? TRAFFIC_PAINTS[(seed >> 3) % TRAFFIC_PAINTS.length] : spec.paint
          const pt = PAINTS[paint] ?? PAINTS[0]
          gl.uniform3f(p.u.uPaint, this.lin[paint * 3], this.lin[paint * 3 + 1], this.lin[paint * 3 + 2])
          gl.uniform3f(p.u.uTrim, this.trim[type * 3], this.trim[type * 3 + 1], this.trim[type * 3 + 2])
          gl.uniform4f(p.u.uFinish, pt.metal, pt.gloss, 0, 0)
          gl.uniform4f(p.u.uSig, 0, 0, 0, 0)
        }
        const farP = d2 > this.nearCar()
        if (!this.still(p, depth, g, type, ox, oy, oz, farP)) this.one(p, depth, g, type, ox, oy, oz, farP, null, 0, 0, seed)
      }
    }
  }

  protected drawCars(v: FrameView): void {
    this.programs()
    const p = this.carProg
    if (!p) return
    const gl = this.gl
    gl.useProgram(p.p)
    this.applyFrameUniforms(p)
    gl.enable(gl.CULL_FACE)
    gl.cullFace(gl.BACK)
    gl.uniform1f(p.u.uInside, 0)
    gl.uniform1f(p.u.uFade, 1)
    gl.uniform4f(p.u.uFlip, 0, 0, 0, 0)
    gl.uniform4f(p.u.uCaliper, 0, 0, 0, 0)
    this.all(v, p, false)
    if (!v.cockpit) this.realPlayer(v, 0, false)
  }

  protected castCars(v: FrameView): void {
    this.programs()
    const p = this.carDepth
    if (!p) return
    const gl = this.gl
    gl.useProgram(p.p)
    gl.uniformMatrix4fv(p.u.uViewProj, false, this.frame.lightVP)
    this.all(v, p, true)
  }

  dispose(): void {
    const gl = this.gl
    for (const g of [...this.gpu, ...this.gpuT]) {
      if (!g) continue
      deleteMesh(this.x, g.body)
      deleteMesh(this.x, g.bodyLow)
      deleteMesh(this.x, g.wheel)
      deleteMesh(this.x, g.wheelLow)
      deleteMesh(this.x, g.whole)
      deleteMesh(this.x, g.wholeLow)
      for (const part of g.parts) deleteMesh(this.x, part.mesh)
    }
    deleteMesh(this.x, this.cabMesh)
    deleteMesh(this.x, this.midMesh)
    this.cabMesh = null
    this.midMesh = null
    this.gpu.length = 0
    this.gpuT.length = 0
    if (this.carProg) gl.deleteProgram(this.carProg.p)
    if (this.carDepth) gl.deleteProgram(this.carDepth.p)
    if (this.spriteProg) gl.deleteProgram(this.spriteProg.p)
    this.cockpit?.dispose()
    this.cockpit = null
    this.real?.dispose()
    this.real = null
    gl.deleteBuffer(this.sbuf)
    gl.deleteBuffer(this.sidx)
    this.sbuf = null
    this.sidx = null
    this.spriteProg = null
    this.carProg = null
    this.carDepth = null
    this.progKey = ''
    super.dispose()
  }
}
