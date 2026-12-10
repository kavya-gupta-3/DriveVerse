/**
 * Cars from real 3D model files (see engine/realcars.ts): loading them from
 * inside the app and drawing them.
 *
 * Each material is shaded physically: a base colour (from its texture when
 * it has one), metal and roughness, the sky and the road mirrored in it by
 * how rough it is, the sun's highlight, and the world's shadows and fog. The
 * paint takes the player's colour under a clear coat; lamps light up with the
 * headlights, brakes, indicators and reverse gear; glass is drawn last, see-
 * through, mirroring the sky at a glance.
 */
import { CAR_STRIDE } from '../engine/types'
import { G_BODY, G_HUB, G_STEER, G_WHEEL, K_GLASS, parsePack, type PackHeader } from '../engine/realcars'
import { bindMesh, createMesh, deleteMesh, program, type AttrState, type GLX, type Layout, type Mesh, type Prog } from './gl'
import { fragmentPrelude, vertexPrelude, type ShaderOptions } from './shaders'

/** The car files bundled with the game, by vehicle id. */
let FILES: Record<string, string> = {}
try {
  FILES = import.meta.glob('../cars/*.dvc', { query: '?url', import: 'default', eager: true }) as Record<string, string>
} catch {
  FILES = {}
}
const urlOf = (id: string): string | null => FILES[`../cars/${id}.dvc`] ?? null

/** Whether a vehicle is drawn from a model file. */
export function hasRealCar(id: string): boolean {
  return urlOf(id) !== null || injected.has(id)
}

/** Unzipped files already fetched this session (they survive a lost GL context). */
const files = new Map<string, ArrayBuffer>()
/** Files handed in directly (tests). */
const injected = new Set<string>()

async function gunzip(raw: ArrayBuffer): Promise<ArrayBuffer> {
  const b = new Uint8Array(raw, 0, 2)
  if (b[0] !== 0x1f || b[1] !== 0x8b) return raw
  const DS = (globalThis as { DecompressionStream?: typeof DecompressionStream }).DecompressionStream
  if (!DS) throw new Error('this browser cannot unzip the car file')
  return new Response(new Blob([raw]).stream().pipeThrough(new DS('gzip'))).arrayBuffer()
}

/** A car file from inside the app (every file is bundled, so there is no network and nothing to keep). */
async function fetchFile(url: string): Promise<ArrayBuffer> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`car file ${res.status}`)
  return gunzip(await res.arrayBuffer())
}

const L_REAL: Layout = {
  stride: CAR_STRIDE,
  attrs: [
    { size: 3, type: 5126, norm: false, offset: 0 },
    { size: 2, type: 5126, norm: false, offset: 12 },
    { size: 4, type: 5120, norm: true, offset: 20 },
  ],
}

const REAL_VS = `
attribute vec3 aPos;
attribute vec2 aUV;
attribute vec4 aNM;
uniform mat3 uRot;
varying HP vec3 vRel;
varying vec3 vNrm;
varying vec3 vLoc;
varying vec3 vNm;
varying vec2 vUV;
varying float vSky;
#ifdef SHADOWS
varying HP vec3 vShadow;
#endif
void main() {
  vec3 rel = uRot * aPos + uOff;
  vec3 n = uRot * aNM.xyz;
  vNrm = n;
  vLoc = aPos;
  vNm = aNM.xyz;
  vUV = aUV;
  // How much sky the vertex sees, baked by carpack (3..127; anything else is open).
  float w = aNM.w * 127.0;
  vSky = w > 2.5 ? (w - 3.0) / 124.0 : 1.0;
  vRel = rel;
#ifdef SHADOWS
  vShadow = shadowCoord(rel, normalize(n));
#endif
  gl_Position = uViewProj * vec4(rel, 1.0);
}
`

const REAL_FS = `
uniform sampler2D uTex;
// The material: base colour (linear rgba); metal, roughness, kind, 1 when textured; emitted light and 1 for a cut-out.
uniform vec4 uBase;
uniform vec4 uMat;
uniform vec4 uEmis;
uniform vec3 uPaint;
// A colour-shift paint: its colour at the edges (rgb, w 1 when on) and on the way there.
uniform vec4 uFlip;
uniform vec3 uFlipMid;
// x: paint metal, y: paint gloss, z: lamps on, w: braking
uniform vec4 uFinish;
// Paint over a printed livery: how much of the texture's light and dark it keeps, and 1 / the texture's mean lightness.
uniform vec2 uPD;
// A two-tone theme: the second colour (linear rgb) and where it goes (w: 1 above a height, 2 below it, 3 twin
// stripes over the top), the height or the stripes' width (x) and the gap between the stripes (y), in metres.
uniform vec4 uTone;
uniform vec2 uToneAt;
// A livery printed in one texture (a bus's, a taxi's): the paint goes only where the texture shows the body's own
// colour (rgb, sRGB as the texture has it) within a distance (w); w 0: everywhere, w < 0: nowhere (its own livery).
uniform vec4 uPK;
// x: left indicator lit, y: right, z: reversing
uniform vec4 uSig;
uniform float uInside;
varying HP vec3 vRel;
varying vec3 vNrm;
varying vec3 vLoc;
varying vec3 vNm;
varying vec2 vUV;
varying float vSky;
vec3 toLin(vec3 c) { return c * c * (0.3 + 0.7 * c); }
vec3 envAt(vec3 r, float rough) {
  vec3 e = mix(uAmbGround, skyGrad(normalize(vec3(r.x, max(r.y, 0.0), r.z))), smoothstep(-0.25, 0.08, r.y));
  return mix(e, ambient(r), rough * rough);
}
// The sky and road mirrored, split into what reflects at this angle and roughness (Karis's fit to the split-sum).
vec3 envBrdf(vec3 f0, float rough, float nv) {
  vec4 q = rough * vec4(-1.0, -0.0275, -0.572, 0.022) + vec4(1.0, 0.0425, 1.04, -0.04);
  float a = min(q.x * q.x, exp2(-9.28 * nv)) * q.x + q.y;
  vec2 ab = vec2(-1.04, 1.04) * a + q.zw;
  return f0 * ab.x + ab.y;
}
void main() {
  HP vec3 rel = vRel;
  float dist = length(rel * 0.01) * 100.0;
  vec3 n = normalize(vNrm);
  if (!gl_FrontFacing) n = -n;
  vec3 v = -rel / max(dist, 0.001);
  vec4 tc = uMat.w > 0.5 ? texture2D(uTex, vUV) : vec4(1.0);
  if (uEmis.w > 0.5 && tc.a < 0.5) discard;
  vec3 base = uBase.rgb * toLin(tc.rgb);
  float metal = uMat.x;
  float rough = uMat.y;
  float k = uMat.z;
  // A file's own glow (screens, dials, running lights) is kept short of white, and takes its texture's pattern.
  vec3 emis = min(uEmis.rgb, vec3(0.7)) * (uMat.w > 0.5 ? toLin(tc.rgb) * 2.0 : vec3(1.0));
  float coat = 0.0;
  if (k < 0.5) {
    float pk = 1.0;
    if (uPK.w < 0.0) pk = 0.0;
    else if (uPK.w > 0.0) pk = uMat.w > 0.5 ? 1.0 - smoothstep(0.6 * uPK.w, uPK.w, distance(tc.rgb, uPK.rgb)) : 0.0;
    vec3 paint = uPaint;
    if (uTone.w > 0.5) {
      float t;
      if (uTone.w < 2.5) {
        t = smoothstep(uToneAt.x - 0.004, uToneAt.x + 0.004, vLoc.y);
        if (uTone.w > 1.5) t = 1.0 - t;
      } else {
        // Along the top, the nose and the tail: not down the sides.
        float ax = abs(vLoc.x) - 0.5 * uToneAt.y;
        t = smoothstep(-0.004, 0.004, ax) * (1.0 - smoothstep(uToneAt.x - 0.004, uToneAt.x + 0.004, ax));
        t *= 1.0 - smoothstep(0.55, 0.7, abs(normalize(vNm).x));
      }
      paint = mix(paint, uTone.rgb, t);
    }
    if (uPK.w != 0.0) {
      // Over the body's own colour: its light and dark (dirt, panel lines) kept about that colour's lightness, and
      // less of them over a dark colour, whose texture is mostly noise. Everywhere else the texture as it is.
      vec3 lum = vec3(0.2126, 0.7152, 0.0722);
      float lk = max(dot(uPK.rgb, lum), 0.02);
      float lt = mix(1.0, clamp(dot(tc.rgb, lum) / lk, 0.55, 1.25), smoothstep(0.05, 0.45, lk));
      base = mix(base, paint * lt, pk);
    } else if (uPD.x > 0.0 && uMat.w > 0.5) {
      float lt = dot(toLin(tc.rgb), vec3(0.2126, 0.7152, 0.0722)) * uPD.y;
      base = paint * mix(1.0, clamp(lt, 0.15, 1.8), uPD.x);
    } else base = paint * (uMat.w > 0.5 ? toLin(tc.rgb) : vec3(1.0));
    if (uFlip.w > 0.5) {
      // Gold where the body faces you, copper as it turns away, violet at the edges and down low.
      float fv = 1.0 - max(dot(n, -rel / max(dist, 0.001)), 0.0);
      fv = clamp(fv + 0.45 * (1.0 - smoothstep(0.16, 0.5, vLoc.y)), 0.0, 1.0);
      base = mix(base, uFlipMid, smoothstep(0.4, 0.7, fv));
      base = mix(base, uFlip.rgb, smoothstep(0.68, 0.96, fv));
    }
    metal = mix(metal, 0.6 * uFinish.x, pk);
    rough = mix(rough, mix(0.5, 0.22, uFinish.y), pk);
    coat = (0.4 + 0.6 * uFinish.y) * pk;
  }
  else if (k < 2.5) {}
  else if (k < 3.5) emis += vec3(1.0, 0.95, 0.86) * 4.0 * uFinish.z;
  else if (k < 4.5) emis += vec3(1.0, 0.02, 0.012) * (0.5 * uFinish.z + 2.0 * uFinish.w);
  else if (k < 5.5) emis += vec3(1.0, 0.42, 0.04) * 3.0 * (vLoc.x < 0.0 ? uSig.x : uSig.y);
  else if (k < 6.5) emis += vec3(2.5) * uSig.z;
  else if (k < 7.5) { metal = 1.0; rough = min(rough, 0.08); base = max(base, vec3(0.55)); }
  // Rubber is dark and matt whatever colour a file gives it (some paint their tyres white or shiny).
  else if (k > 8.5) { base = min(base, vec3(0.035)); metal = 0.0; rough = max(rough, 0.8); }
  rough = clamp(rough, 0.04, 1.0);

  float ndl = max(dot(n, uSunDir), 0.0);
  float sh = shadowAt(dist, ndl);
  // Shade: the sky the surface sees lights it and is what it mirrors (squared: corners go properly dark).
  float sky = vSky * vSky * (3.0 - 2.0 * vSky);
  // (No headlamp term: a car's own lamps light the road ahead, never the car itself.)
  vec3 light = uSunCol * ndl * sh + ambient(n) * (0.08 + 0.92 * sky);
  // From the driver's seat after dark the cabin has its own soft light: a dim courtesy glow on everything close by,
  // more of it where the outside light cannot reach, and the dials, switches and screens lit from behind.
  float cab = uInside * uFogP.z * (1.0 - smoothstep(0.6, 2.6, dist)) * (1.0 - 0.6 * sky);
  light += vec3(0.075, 0.08, 0.095) * cab * (0.75 + 0.25 * max(n.y, 0.0));
  if (uMat.w > 0.5 && k > 0.5 && k < 1.5) emis += toLin(tc.rgb) * vec3(0.2, 0.23, 0.28) * cab;
  if (uEmis.r + uEmis.g + uEmis.b > 0.0) emis *= 1.0 + 1.5 * uInside * uFogP.z;
  float nv = max(dot(n, v), 0.0);
  float fres = pow(1.0 - nv, 5.0);
  vec3 r = reflect(-v, n);
  vec3 h = normalize(uSunDir + v);
  float nh = max(dot(n, h), 0.0);
  if (k > 1.5 && k < 2.5) {
    // Glass: tinted by its colour, mirroring the sky more the flatter it is seen.
    // Seen from inside (its back), glass mirrors the dark cabin, faintly.
    bool back = !gl_FrontFacing;
    float fc = (0.04 + 0.96 * fres) * (back ? 0.3 : 1.0);
    // Files tint their glass heavily for a studio render; a real windscreen lets most of the road through.
    float a0 = uBase.a > 0.95 ? 0.3 : clamp(uBase.a, 0.06, 0.3);
    float a = clamp(a0 + (1.0 - a0) * fc, 0.0, 1.0) * (uInside > 0.5 ? 0.5 : 1.0);
    vec3 seen = back ? uAmbGround * 0.25 : envAt(r, 0.02);
    vec3 g = base * light * 0.25 * a0 + seen * fc + (back ? vec3(0.0) : uSunCol * sh * pow(nh, 1500.0) * 10.0);
    gl_FragColor = vec4(finish(applyFog(g, rel, dist)) * min(1.0, a + 0.4), a);
    return;
  }
  vec3 c = base * (1.0 - metal) * light;
  vec3 F0 = mix(vec3(0.04), base, metal);
  vec3 F = F0 + (1.0 - F0) * fres;
  c += envAt(r, rough) * envBrdf(F0, rough, nv) * sky;
  float al = rough * rough;
  float a2 = al * al;
  float dd = nh * nh * (a2 - 1.0) + 1.0;
  // GGX highlight with Schlick-Smith visibility (k = alpha / 2).
  float kv = 0.5 * al;
  float vis = 0.25 / ((ndl * (1.0 - kv) + kv) * (nv * (1.0 - kv) + kv));
  c += uSunCol * sh * ndl * min(a2 / (3.14159 * dd * dd) * vis, 60.0) * F;
  if (coat > 0.0) {
    float fc = 0.04 + 0.96 * fres;
    c = c * (1.0 - fc * coat) + envAt(r, 0.03) * fc * coat * sky;
    c += uSunCol * sh * ndl * pow(nh, 900.0) * 6.0 * coat;
  }
  c += emis;
  gl_FragColor = vec4(finish(applyFog(c, rel, dist)), 1.0);
}
`

interface RealDraw {
  mesh: Mesh
  g: number
  m: number
}

export interface RealGpu {
  id: string
  head: PackHeader
  opaque: RealDraw[]
  glass: RealDraw[]
  tex: (WebGLTexture | null)[]
}

/** The texture unit the car's own textures use (0 noise, 1 shadows, 2-3 the cockpit's). */
const UNIT = 4

export class RealCars {
  private prog: Prog | null = null
  private key = ''
  private readonly cars = new Map<string, RealGpu | 'loading' | 'failed'>()
  /** Most recently used first: only a few cars are kept on the GPU. */
  private readonly lru: string[] = []
  private readonly rot = new Float32Array(9)
  private readonly sub = new Float32Array(9)
  /** Bumped when a car finishes loading, so a caller can redraw. */
  version = 0
  /** Largest texture side kept on the GPU (the renderer sets it by quality): bigger ones are decoded smaller. */
  texMax = 2048
  /** The car is in its own printed livery (the "Factory livery" swatch): no paint over it. */
  ownLivery = false

  constructor(private readonly x: GLX, private readonly logs: string[]) {}

  /** The car ready to draw, or null (and its file starts loading). */
  get(id: string): RealGpu | null {
    const c = this.cars.get(id)
    if (c && c !== 'loading' && c !== 'failed') {
      if (this.lru[0] !== id) {
        const i = this.lru.indexOf(id)
        if (i >= 0) this.lru.splice(i, 1)
        this.lru.unshift(id)
      }
      return c
    }
    if (!c) {
      const url = urlOf(id)
      const have = files.get(id)
      if (!url && !have) return null
      this.cars.set(id, 'loading')
      void (async () => {
        try {
          const buf = have ?? (await fetchFile(url as string))
          files.set(id, buf)
          await this.adopt(id, buf)
        } catch (e) {
          this.cars.set(id, 'failed')
          this.logs.push(`car ${id}: ${(e as Error).message}`)
        }
      })()
    }
    return null
  }

  /** Puts an unzipped car file on the GPU (also how tests hand one in). */
  async adopt(id: string, buf: ArrayBuffer): Promise<void> {
    files.set(id, buf)
    injected.add(id)
    const pack = parsePack(buf)
    const bmp = await Promise.all(
      pack.head.tex.map(async (t) => {
        const blob = new Blob([pack.bin.slice(t.o, t.o + t.b)], { type: t.mime })
        try {
          const k = Math.min(1, this.texMax / Math.max(1, t.w, t.h))
          if (k < 1) {
            return await createImageBitmap(blob, { resizeWidth: Math.max(1, Math.round(t.w * k)), resizeHeight: Math.max(1, Math.round(t.h * k)), resizeQuality: 'high' })
          }
          return await createImageBitmap(blob)
        } catch {
          try {
            return await createImageBitmap(blob)
          } catch {
            return null
          }
        }
      }),
    )
    const gl = this.x.gl
    if (gl.isContextLost()) return
    const tex = bmp.map((b) => {
      if (!b) return null
      const t = gl.createTexture()
      gl.activeTexture(gl.TEXTURE0 + UNIT)
      gl.bindTexture(gl.TEXTURE_2D, t)
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, b)
      gl.generateMipmap(gl.TEXTURE_2D)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT)
      if (this.x.aniso > 1) gl.texParameterf(gl.TEXTURE_2D, 0x84fe, this.x.aniso)
      b.close()
      return t
    })
    gl.activeTexture(gl.TEXTURE0)
    const opaque: RealDraw[] = []
    const glass: RealDraw[] = []
    const bin = pack.bin
    for (const d of pack.head.draws) {
      const vtx = bin.slice(d.vo, d.vo + d.vb)
      const idx = d.w ? new Uint32Array(bin.slice(d.io, d.io + d.ic * 4).buffer) : new Uint16Array(bin.slice(d.io, d.io + d.ic * 2).buffer)
      const mesh = createMesh(this.x, vtx, idx, L_REAL)
      if (!mesh) continue
      ;(pack.head.mats[d.m]?.k === K_GLASS ? glass : opaque).push({ mesh, g: d.g, m: d.m })
    }
    const old = this.cars.get(id)
    if (old && typeof old === 'object') this.free(old)
    this.cars.set(id, { id, head: pack.head, opaque, glass, tex })
    this.lru.unshift(id)
    // Keep three cars at most.
    while (this.lru.length > 3) {
      const out = this.lru.pop() as string
      const c = this.cars.get(out)
      if (c && typeof c === 'object') this.free(c)
      this.cars.delete(out)
    }
    this.version++
  }

  /** The shading program for the current shader options. */
  program(o: ShaderOptions): Prog | null {
    const key = `${o.deriv}|${o.shadow}|${o.quality}`
    if (key !== this.key) {
      this.key = key
      if (this.prog) this.x.gl.deleteProgram(this.prog.p)
      this.prog = program(this.x.gl, 'realcar', vertexPrelude(o) + REAL_VS, fragmentPrelude(o) + REAL_FS, ['aPos', 'aUV', 'aNM'], this.logs)
    }
    return this.prog
  }

  /**
   * Draws a car with the given program: the real-car program (depth false:
   * materials set per draw), or a depth program (glass left out).
   *   rot/ox..oz: the car's model-to-world rotation and its origin relative to the eye.
   *   wheels: wheel centres from the physics (x, y, z each, FL FR RL RR), or null for the file's own; wheelR the
   *   radius the physics gives them. Each wheel stays where the model has it, and rises and falls with the physics.
   *   steerL/steerR: front wheel steer angles (+ left); spin: the wheels' roll; turn: the steering wheel's turn.
   *   pass: 0 the solid parts, 1 the glass.
   */
  draw(
    car: RealGpu, p: Prog, depth: boolean, st: AttrState, rot: Float32Array, ox: number, oy: number, oz: number,
    wheels: Float32Array | null, wheelR: number, steerL: number, steerR: number, spin: number, turn: number, pass: number, cull: boolean,
  ): number {
    const gl = this.x.gl
    const list = pass === 1 ? car.glass : car.opaque
    if (!list.length) return 0
    const W = car.head.wheels
    let draws = 0
    let group = -1
    let culling = cull
    if (!cull) gl.disable(gl.CULL_FACE)
    for (const d of list) {
      if (d.g !== group) {
        group = d.g
        this.place(car, group, rot, ox, oy, oz, wheels, wheelR, steerL, steerR, spin, turn, W)
        gl.uniformMatrix3fv(p.u.uRot, false, this.rot)
        gl.uniform3f(p.u.uOff, this.off[0], this.off[1], this.off[2])
      }
      if (!depth) {
        const m = car.head.mats[d.m]
        const t = m.t >= 0 ? car.tex[m.t] : null
        gl.uniform4f(p.u.uBase, m.c[0], m.c[1], m.c[2], m.c[3] ?? 1)
        gl.uniform4f(p.u.uMat, m.mt, m.rf, m.k, t ? 1 : 0)
        gl.uniform4f(p.u.uEmis, m.e[0], m.e[1], m.e[2], m.mask)
        if (p.u.uPD) gl.uniform2f(p.u.uPD, m.pd ? m.pd[0] : 0, m.pd ? m.pd[1] : 0)
        // A printed livery takes paint on the body only (its wheels share the texture), and none at all in its own colours.
        const k = m.pk
        if (p.u.uPK) gl.uniform4f(p.u.uPK, k ? k[0] : 0, k ? k[1] : 0, k ? k[2] : 0, !k ? 0 : this.ownLivery || d.g !== G_BODY ? -1 : k[3])
        if (t) {
          gl.activeTexture(gl.TEXTURE0 + UNIT)
          gl.bindTexture(gl.TEXTURE_2D, t)
          gl.uniform1i(p.u.uTex, UNIT)
          gl.activeTexture(gl.TEXTURE0)
        }
        if (cull) {
          const want = !m.ds
          if (want !== culling) {
            if (want) gl.enable(gl.CULL_FACE)
            else gl.disable(gl.CULL_FACE)
            culling = want
          }
        }
      }
      bindMesh(this.x, d.mesh, st)
      gl.drawElements(gl.TRIANGLES, d.mesh.count, d.mesh.itype, 0)
      draws++
    }
    if (cull && !culling) gl.enable(gl.CULL_FACE)
    return draws
  }

  private readonly off = new Float32Array(3)

  /** Rotation and offset of one draw group into this.rot / this.off. */
  private place(
    car: RealGpu, g: number, r: Float32Array, ox: number, oy: number, oz: number, wheels: Float32Array | null,
    wheelR: number, steerL: number, steerR: number, spin: number, turn: number, W: number[],
  ): void {
    const R = this.rot
    let cx = 0
    let cy = 0
    let cz = 0
    if (g === G_BODY) {
      R.set(r)
    } else if (g >= G_WHEEL && g < G_STEER) {
      const i = g >= G_HUB ? g - G_HUB : g - G_WHEEL
      // The model's own hub, moved up and down by the suspension (the physics rests it at wheelR).
      cx = W[i * 4]
      cy = wheels ? W[i * 4 + 1] + wheels[i * 3 + 1] - wheelR : W[i * 4 + 1]
      cz = W[i * 4 + 2]
      // Wheel = car * Ry(steer) * Rx(-spin): rolling forward turns the top toward the nose (-Z).
      const a = i === 0 ? steerL : i === 1 ? steerR : 0
      const b = g >= G_HUB ? 0 : -spin
      const ca = Math.cos(a)
      const sa = Math.sin(a)
      const cb = Math.cos(b)
      const sb = Math.sin(b)
      for (let k = 0; k < 3; k++) {
        const r0 = r[k]
        const r1 = r[3 + k]
        const r2 = r[6 + k]
        R[k] = r0 * ca - r2 * sa
        R[3 + k] = r0 * sa * sb + r1 * cb + r2 * ca * sb
        R[6 + k] = r0 * sa * cb - r1 * sb + r2 * ca * cb
      }
    } else {
      const s = car.head.steer
      if (!s) {
        R.set(r)
      } else {
        cx = s.c[0]
        cy = s.c[1]
        cz = s.c[2]
        // Rodrigues: a turn about the column's axis; positive turns the top of the rim to the left, as the driver sees it.
        const [ax, ay, az] = s.axis
        const c = Math.cos(turn)
        const sn = Math.sin(turn)
        const t = 1 - c
        const S = this.sub
        S[0] = c + t * ax * ax
        S[1] = t * ax * ay + sn * az
        S[2] = t * ax * az - sn * ay
        S[3] = t * ax * ay - sn * az
        S[4] = c + t * ay * ay
        S[5] = t * ay * az + sn * ax
        S[6] = t * ax * az + sn * ay
        S[7] = t * ay * az - sn * ax
        S[8] = c + t * az * az
        for (let col = 0; col < 3; col++) {
          for (let row = 0; row < 3; row++) {
            R[col * 3 + row] = r[row] * S[col * 3] + r[3 + row] * S[col * 3 + 1] + r[6 + row] * S[col * 3 + 2]
          }
        }
      }
    }
    this.off[0] = ox + r[0] * cx + r[3] * cy + r[6] * cz
    this.off[1] = oy + r[1] * cx + r[4] * cy + r[7] * cz
    this.off[2] = oz + r[2] * cx + r[5] * cy + r[8] * cz
  }

  private free(c: RealGpu): void {
    for (const d of c.opaque) deleteMesh(this.x, d.mesh)
    for (const d of c.glass) deleteMesh(this.x, d.mesh)
    for (const t of c.tex) if (t) this.x.gl.deleteTexture(t)
  }

  dispose(): void {
    for (const c of this.cars.values()) if (typeof c === 'object') this.free(c)
    this.cars.clear()
    this.lru.length = 0
    if (this.prog) this.x.gl.deleteProgram(this.prog.p)
    this.prog = null
    this.key = ''
  }
}
