/**
 * The view from the driver's seat: the cabin, the steering wheel turning
 * with the road wheels, and the instrument cluster with live needles.
 *
 * It is drawn last, over the finished world, with a projection of its own
 * (the wheel is a forearm from the eye, far nearer than the world's near
 * plane allows). The cabin is lit like everything else: the sun comes in
 * through the glass because the shadow map leaves the car's glass out, the
 * footwells fall into shade, and the dials are lit from behind.
 */
import { buildCabin } from '../engine/cabin'
import { CAR_STRIDE, type CabinModel, type CockpitView, type FrameView } from '../engine/types'
import { VEHICLES } from '../engine/vehicles'
import { ClusterArt } from './cluster'
import { bindMesh, createMesh, deleteMesh, program, unbindMesh, type AttrState, type GLX, type Layout, type Mesh, type Prog } from './gl'
import { fragmentPrelude, vertexPrelude, type ShaderOptions } from './shaders'

const GLF = 5126
const GLB = 5120
const L_CAB: Layout = {
  stride: CAR_STRIDE,
  attrs: [
    { size: 3, type: GLF, norm: false, offset: 0 },
    { size: 2, type: GLF, norm: false, offset: 12 },
    { size: 4, type: GLB, norm: true, offset: 20 },
  ],
}

/** The material of a needle: above every I_* number. */
const I_NEEDLE = 15

const CAB_VS = `
attribute vec3 aPos;
attribute vec2 aUV;
attribute vec4 aNM;
// The car in the world, and this part (the wheel on its column) in the car.
uniform mat3 uRot;
uniform mat3 uPartRot;
uniform vec3 uPartOff;
varying HP vec3 vRel;
varying vec3 vNrm;
varying vec3 vLoc;
varying vec2 vUV;
varying float vMat;
#ifdef SHADOWS
varying HP vec3 vShadow;
#endif
void main() {
  vec3 loc = uPartRot * aPos + uPartOff;
  vec3 rel = uRot * loc + uOff;
  vec3 n = uRot * (uPartRot * aNM.xyz);
  vNrm = n;
  vLoc = loc;
  vUV = aUV;
  vMat = floor(aNM.w * 127.0 + 0.5);
  vRel = rel;
#ifdef SHADOWS
  vShadow = shadowCoord(rel, normalize(n));
#endif
  gl_Position = uViewProj * vec4(rel, 1.0);
}
`

const CAB_FS = `
uniform sampler2D uNoise;
uniform sampler2D uCluster;
uniform sampler2D uScreen;
uniform vec3 uPaint;
uniform vec3 uTrim;
uniform vec3 uStitch;
// x: lamps on, y: height of the door tops in the car's frame, z: the centre screen has a picture, w: night
uniform vec4 uCab;
// x: engine speed as a share of the redline, y: seconds, for the shift lights' flashing
uniform vec2 uRev;
varying HP vec3 vRel;
varying vec3 vNrm;
varying vec3 vLoc;
varying vec2 vUV;
varying float vMat;
void main() {
  HP vec3 rel = vRel;
  float dist = length(rel * 0.01) * 100.0;
  vec3 n = normalize(vNrm);
  vec3 v = -rel / max(dist, 0.001);
  float m = vMat;
  float grain = texture2D(uNoise, vLoc.xz * 9.0 + vLoc.y * 7.0).r;
  vec3 base = vec3(0.018);
  float metal = 0.0;
  float gloss = 0.1;
  vec3 emis = vec3(0.0);
  if (m < 0.5) { base = vec3(0.018) * (0.75 + 0.5 * grain); }
  else if (m < 1.5) { base = uTrim * (0.88 + 0.24 * grain); gloss = 0.18; }
  else if (m < 2.5) { base = uTrim * 0.6 * (0.88 + 0.24 * grain); gloss = 0.3; }
  else if (m < 3.5) { base = vec3(0.011) * (0.5 + grain); gloss = 0.0; }
  else if (m < 4.5) { base = vec3(0.15, 0.145, 0.14) * (0.88 + 0.24 * grain); gloss = 0.0; }
  else if (m < 5.5) { base = vec3(0.5); metal = 1.0; gloss = 0.55; }
  else if (m < 6.5) { base = vec3(0.006); gloss = 0.85; }
  else if (m < 7.5) {
    vec3 t = texture2D(uCluster, vUV).rgb;
    base = vec3(0.004); gloss = 0.3;
    emis = t * t * mix(1.25, 0.8, uCab.w);
  } else if (m < 8.5) {
    vec3 t = texture2D(uScreen, vUV).rgb;
    base = vec3(0.004); gloss = 0.55;
    emis = mix(vec3(0.003, 0.006, 0.012), t * t, uCab.z) * mix(1.0, 0.6, uCab.w);
  } else if (m < 9.5) { base = vec3(0.0); }
  else if (m < 10.5) { base = uPaint; gloss = 0.7; }
  else if (m < 11.5) { base = vec3(0.03); gloss = 0.3; emis = vec3(1.0, 0.5, 0.18) * 0.35 * uCab.x; }
  else if (m < 12.5) {
    float fig = texture2D(uNoise, vec2(vLoc.x * 1.3, vLoc.z * 13.0 + vLoc.y * 13.0)).r;
    base = vec3(0.13, 0.055, 0.02) * (0.5 + fig); gloss = 0.75;
  } else if (m < 13.5) {
    vec2 w = floor(vLoc.xz * 130.0 + vLoc.y * 130.0);
    base = vec3(0.01 + 0.018 * mod(w.x + w.y, 2.0)); metal = 0.3; gloss = 0.7;
  } else if (m < 14.5) { base = uStitch; gloss = 0.2; }
  else if (m < 15.5) { base = vec3(0.02); emis = vec3(1.0, 0.13, 0.04) * 1.5; }
  else if (m < 16.5) { base = vec3(0.009) * (0.85 + 0.3 * grain); gloss = 0.0; }
  else if (m < 17.5) { base = vec3(0.01); gloss = 0.4; emis = uStitch * (0.35 + 0.5 * uCab.w); }
  else {
    // Shift lights: green, amber, red, then all flashing blue at the limiter.
    float k = vUV.x;
    vec3 col = k < 0.42 ? vec3(0.1, 1.0, 0.25) : k < 0.72 ? vec3(1.0, 0.55, 0.04) : k < 0.92 ? vec3(1.0, 0.07, 0.04) : vec3(0.25, 0.45, 1.0);
    float lit = step(0.15 + k * 0.8, uRev.x);
    if (uRev.x > 0.965) { col = vec3(0.25, 0.45, 1.0); lit = step(0.5, fract(uRev.y * 9.0)); }
    base = vec3(0.012); gloss = 0.6; emis = col * lit * 2.2;
  }

  if (m > 8.5 && m < 9.5) {
    // A mirror: the sky and the road behind, a little dimmed by the glass.
    vec3 r = reflect(-v, n);
    // Mostly the dark cabin behind, a band of light where the rear window is.
    vec3 c = mix(uAmbGround * 1.4, skyGrad(normalize(vec3(r.x, max(r.y, 0.0), r.z))), smoothstep(-0.04, 0.05, r.y)) * 0.82;
    float band = smoothstep(0.0, 0.25, vUV.y) * (1.0 - smoothstep(0.55, 0.85, vUV.y));
    c = mix(vec3(0.01, 0.011, 0.013), c, 0.15 + 0.55 * band);
    gl_FragColor = vec4(finish(c), 1.0);
    return;
  }
  float ndl = max(dot(n, uSunDir), 0.0);
  // The sun comes in through the glass; under the door tops there is only the cabin's own shade.
  float high = smoothstep(uCab.y - 0.24, uCab.y + 0.03, vLoc.y);
  float sun = shadowAt(dist, ndl) * high;
  vec3 amb = ambient(n) * (0.3 + 0.5 * smoothstep(uCab.y - 0.55, uCab.y + 0.25, vLoc.y));
  vec3 c = base * (1.0 - 0.85 * metal) * (uSunCol * ndl * sun + amb);
  vec3 r = reflect(-v, n);
  float fres = pow(1.0 - max(dot(n, v), 0.0), 5.0);
  vec3 env = mix(uAmbGround, skyGrad(normalize(vec3(r.x, max(r.y, 0.0), r.z))), smoothstep(-0.2, 0.1, r.y)) * (0.25 + 0.45 * high);
  c += env * gloss * mix(0.04 + 0.5 * fres, 0.7, metal) * mix(vec3(1.0), base, metal);
  float sp = pow(max(dot(r, uSunDir), 0.0), mix(16.0, 220.0, gloss));
  c += uSunCol * sp * gloss * (0.2 + 1.2 * gloss) * sun;
  // By night the dials throw a little light of their own round the cabin, enough to find the wheel by.
  c += vec3(0.012, 0.014, 0.018) * uCab.w * (0.35 + 0.65 * high) / max(uFogP.w, 0.2);
  // Lit from behind, so as bright by night as by day whatever the exposure.
  c += emis / max(uFogP.w, 0.2);
  gl_FragColor = vec4(finish(c), 1.0);
}
`

interface GpuCabin {
  model: CabinModel
  shell: Mesh | null
  wheel: Mesh | null
  trim: Float32Array
  stitch: Float32Array
}

const ID3 = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1])

export class Cockpit {
  private prog: Prog | null = null
  private key = ''
  private readonly gpu = new Map<number, GpuCabin>()
  private readonly art = new ClusterArt()
  private clusterTex: WebGLTexture | null = null
  private screenTex: WebGLTexture | null = null
  private screenStamp = -1
  private screenReady = false
  private needles: Mesh | null = null
  private readonly nbuf = new ArrayBuffer(4 * 4 * CAR_STRIDE)
  private readonly nf = new Float32Array(this.nbuf)
  private readonly nb = new Int8Array(this.nbuf)
  private readonly part = new Float32Array(9)

  constructor(private readonly x: GLX, private readonly logs: string[]) {}

  private cabin(type: number, rhd: boolean): GpuCabin | null {
    const k = type * 2 + (rhd ? 1 : 0)
    const hit = this.gpu.get(k)
    if (hit) return hit
    const spec = VEHICLES[type]
    if (!spec) return null
    const model = buildCabin(spec, rhd)
    const lin = (c: [number, number, number]): Float32Array => new Float32Array([Math.pow(c[0] / 255, 2.2), Math.pow(c[1] / 255, 2.2), Math.pow(c[2] / 255, 2.2)])
    const g: GpuCabin = {
      model,
      shell: createMesh(this.x, model.shell.vtx, model.shell.idx, L_CAB),
      wheel: createMesh(this.x, model.wheel.vtx, model.wheel.idx, L_CAB),
      trim: lin(model.trim),
      stitch: lin(model.accent),
    }
    this.gpu.set(k, g)
    return g
  }

  private setup(o: ShaderOptions): Prog | null {
    const key = `${o.deriv}|${o.shadow}|${o.quality}`
    const gl = this.x.gl
    if (key !== this.key) {
      this.key = key
      if (this.prog) gl.deleteProgram(this.prog.p)
      this.prog = program(gl, 'cabin', vertexPrelude(o) + CAB_VS, fragmentPrelude(o) + CAB_FS, ['aPos', 'aUV', 'aNM'], this.logs)
    }
    if (!this.needles) {
      const ix = new Uint16Array(4 * 6)
      for (let i = 0; i < 4; i++) ix.set([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], i * 6)
      this.needles = createMesh(this.x, this.nbuf, ix, L_CAB)
    }
    return this.prog
  }

  /** A texture for pictures painted on a canvas: clamped, smooth, mipmapped only when it may be. */
  private upload(tex: WebGLTexture | null, unit: number, src: HTMLCanvasElement): WebGLTexture | null {
    const gl = this.x.gl
    const t = tex ?? gl.createTexture()
    if (!t) return null
    const pot = (n: number): boolean => (n & (n - 1)) === 0
    const mips = pot(src.width) && pot(src.height)
    gl.activeTexture(gl.TEXTURE0 + unit)
    gl.bindTexture(gl.TEXTURE_2D, t)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src)
    if (mips) gl.generateMipmap(gl.TEXTURE_2D)
    if (!tex) {
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
      if (mips && this.x.aniso > 1) gl.texParameterf(gl.TEXTURE_2D, 0x84fe, Math.min(4, this.x.aniso))
    }
    gl.activeTexture(gl.TEXTURE0)
    return t
  }

  /** Lays the four needles into their buffer, in the car's frame. */
  private setNeedles(m: CabinModel, ck: CockpitView): void {
    const f = this.nf
    const b = this.nb
    const R = m.clusterRight
    const U = m.clusterUp
    // Toward the driver.
    const nx = R[1] * U[2] - R[2] * U[1]
    const ny = R[2] * U[0] - R[0] * U[2]
    const nz = R[0] * U[1] - R[1] * U[0]
    const gs = m.layout.gauges
    for (let i = 0; i < 4; i++) {
      const o = i * 4
      if (i >= gs.length) {
        for (let k = 0; k < 4 * 6; k++) f[o * 6 + k] = 0
        continue
      }
      const g = gs[i]
      const raw = g.kind === 'speed' ? ck.kmh / g.max : g.kind === 'revs' ? ck.rpm / g.max : g.kind === 'fuel' ? ck.fuel : ck.temp
      const val = raw > 1.02 ? 1.02 : raw > 0 ? raw : 0
      const a = g.a0 + (g.a1 - g.a0) * val
      const ca = Math.cos(a)
      const sa = Math.sin(a)
      const px = (g.u - 0.5) * 2 * m.clusterW
      const py = (0.5 - g.v) * 2 * m.clusterH
      const len = g.r * 2 * m.clusterH * 0.9
      const tail = len * 0.16
      const w0 = Math.max(0.0011, len * 0.032)
      const w1 = 0.0005
      for (let k = 0; k < 4; k++) {
        // Along the needle and across it, in the plane of the face.
        const along = k < 2 ? -tail : len
        const across = k === 0 || k === 3 ? -(k < 2 ? w0 : w1) : k < 2 ? w0 : w1
        const fx = px + sa * along + ca * across
        const fy = py + ca * along - sa * across
        const q = (o + k) * 6
        f[q] = m.clusterPos[0] + R[0] * fx + U[0] * fy + nx * 0.003
        f[q + 1] = m.clusterPos[1] + R[1] * fx + U[1] * fy + ny * 0.003
        f[q + 2] = m.clusterPos[2] + R[2] * fx + U[2] * fy + nz * 0.003
        f[q + 3] = 0
        f[q + 4] = 0
        const bo = (o + k) * CAR_STRIDE + 20
        b[bo] = Math.round(nx * 127)
        b[bo + 1] = Math.round(ny * 127)
        b[bo + 2] = Math.round(nz * 127)
        b[bo + 3] = I_NEEDLE
      }
    }
  }

  /**
   * Draws the cabin of the player's car. `rot` is the car's rotation, (ox, oy,
   * oz) its origin from the eye, `vp` the cockpit's own view-projection.
   * Returns the draw calls it made.
   */
  draw(
    v: FrameView, ck: CockpitView, o: ShaderOptions, attrs: AttrState, rot: Float32Array, ox: number, oy: number, oz: number,
    vp: Float32Array, paint: Float32Array, paintAt: number, night: number, frameUniforms: (p: Prog) => void,
  ): number {
    const p = this.setup(o)
    const g = this.cabin(v.playerType, ck.rhd)
    if (!p || !g) return 0
    const gl = this.x.gl
    const m = g.model
    if (this.art.update(m.layout, v, ck) || !this.clusterTex) this.clusterTex = this.upload(this.clusterTex, 2, this.art.canvas)
    if (ck.screen && ck.screen.width > 0 && (ck.screenStamp !== this.screenStamp || !this.screenTex)) {
      this.screenStamp = ck.screenStamp
      this.screenTex = this.upload(this.screenTex, 3, ck.screen)
      this.screenReady = this.screenTex !== null
    }
    gl.activeTexture(gl.TEXTURE2)
    gl.bindTexture(gl.TEXTURE_2D, this.clusterTex)
    gl.activeTexture(gl.TEXTURE3)
    gl.bindTexture(gl.TEXTURE_2D, this.screenTex)
    gl.activeTexture(gl.TEXTURE0)

    gl.useProgram(p.p)
    frameUniforms(p)
    gl.uniformMatrix4fv(p.u.uViewProj, false, vp)
    gl.uniform1i(p.u.uCluster, 2)
    gl.uniform1i(p.u.uScreen, 3)
    gl.uniformMatrix3fv(p.u.uRot, false, rot)
    gl.uniform3f(p.u.uOff, ox, oy, oz)
    gl.uniform3f(p.u.uPaint, paint[paintAt], paint[paintAt + 1], paint[paintAt + 2])
    gl.uniform3fv(p.u.uTrim, g.trim)
    gl.uniform3fv(p.u.uStitch, g.stitch)
    gl.uniform4f(p.u.uCab, v.headlights ? 1 : 0, m.belt, this.screenReady && ck.screen ? 1 : 0, night)
    gl.uniform2f(p.u.uRev, Math.max(0, Math.min(1, ck.rpm / m.layout.redline)), v.time % 1000)
    gl.uniformMatrix3fv(p.u.uPartRot, false, ID3)
    gl.uniform3f(p.u.uPartOff, 0, 0, 0)
    let draws = 0
    if (g.shell) {
      bindMesh(this.x, g.shell, attrs)
      gl.drawElements(gl.TRIANGLES, g.shell.count, g.shell.itype, 0)
      draws++
    }
    if (this.needles) {
      this.setNeedles(m, ck)
      unbindMesh(this.x)
      gl.bindBuffer(gl.ARRAY_BUFFER, this.needles.vbo)
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.nbuf)
      bindMesh(this.x, this.needles, attrs)
      gl.drawElements(gl.TRIANGLES, this.needles.count, this.needles.itype, 0)
      draws++
    }
    if (g.wheel && ck.showWheel) {
      // The wheel in the car: Rx(-rake) * Rz(turn) — the column leans back, the wheel turns about it.
      const cr = Math.cos(m.wheelRake)
      const sr = Math.sin(m.wheelRake)
      const turn = ck.steer * m.wheelRatio
      const ct = Math.cos(turn)
      const st = Math.sin(turn)
      const w = this.part
      w[0] = ct
      w[1] = cr * st
      w[2] = -sr * st
      w[3] = -st
      w[4] = cr * ct
      w[5] = -sr * ct
      w[6] = 0
      w[7] = sr
      w[8] = cr
      gl.uniformMatrix3fv(p.u.uPartRot, false, w)
      gl.uniform3f(p.u.uPartOff, m.wheelPos[0], m.wheelPos[1], m.wheelPos[2])
      bindMesh(this.x, g.wheel, attrs)
      gl.drawElements(gl.TRIANGLES, g.wheel.count, g.wheel.itype, 0)
      draws++
    }
    return draws
  }

  dispose(): void {
    const gl = this.x.gl
    for (const g of this.gpu.values()) {
      deleteMesh(this.x, g.shell)
      deleteMesh(this.x, g.wheel)
    }
    this.gpu.clear()
    deleteMesh(this.x, this.needles)
    this.needles = null
    if (this.prog) gl.deleteProgram(this.prog.p)
    this.prog = null
    this.key = ''
    gl.deleteTexture(this.clusterTex)
    gl.deleteTexture(this.screenTex)
    this.clusterTex = null
    this.screenTex = null
  }
}
