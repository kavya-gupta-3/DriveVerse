/**
 * The 3D trees on the GPU (engine/trees.ts): one vertex and index buffer per
 * template, one instance buffer per tile (its trees sorted by look), drawn
 * with ANGLE_instanced_arrays near the eye; and the impostor atlas, each
 * template photographed from 8 sides into a texture at start-up, so the cards
 * that stand in further off are the same trees.
 */
import { TREE_REC } from '../engine/chunk'
import { TREE_SPECS, TREE_STRIDE, treeTemplates } from '../engine/trees'
import type { AttrState, GLX, Prog } from './gl'
import { NLOOK } from './shaders'

const FLOAT = 0x1406
const BYTE = 0x1400
const UBYTE = 0x1401
const VIEWS = 8
/** Bytes per tree instance: x, y, z (eye-relative across), yaw, scale, shade, dy. */
const INST = 28
/** Floats per tree kept on the CPU. */
const TF = 7

/** A tile's trees, kept on the CPU: its corner in the world, and per tree x, y, z (tile-local), yaw, scale, shade, dy (the coarser level's ground there minus this one's). */
export interface TileTrees {
  ox: number
  oz: number
  data: Float32Array
  look: Uint8Array
  n: number
}

/**
 * How far from the eye the 3D trees reach at each quality: past `r0` they hand over to the impostor cards
 * (photographs of the same trees, `cell` texels a view), pixel by pixel, by `r1`. The handover is far enough off
 * that a tree is small by then, and wide enough (a quarter of a second even at speed) that it is never a switch.
 */
export const TREE_RANGE: readonly { r0: number; r1: number; cell: number }[] = [
  { r0: 30, r1: 45, cell: 128 },
  { r0: 45, r1: 65, cell: 256 },
  { r0: 60, r1: 85, cell: 256 },
]

export class TreeSystem {
  private readonly vbo: WebGLBuffer[] = []
  private readonly ibo: WebGLBuffer[] = []
  private readonly count: number[] = []
  /** The impostor atlas, once photographed, and its cell size in texels. */
  atlas: WebGLTexture | null = null
  atlasCell = 0
  /** The cell size last asked for (the atlas may be smaller where the GPU's textures are). */
  atlasWant = 0
  readonly impA = new Float32Array(NLOOK * 4)
  readonly impB = new Float32Array(NLOOK * 4)
  readonly impC = new Float32Array(NLOOK * 4)
  /** Bytes on the GPU, for the tuning readout. */
  bytes = 0

  constructor(private readonly x: GLX) {
    const gl = x.gl
    for (const t of treeTemplates()) {
      const vb = gl.createBuffer()
      const ib = gl.createBuffer()
      if (!vb || !ib) continue
      gl.bindBuffer(gl.ARRAY_BUFFER, vb)
      gl.bufferData(gl.ARRAY_BUFFER, t.vtx, gl.STATIC_DRAW)
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ib)
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, t.idx, gl.STATIC_DRAW)
      this.vbo.push(vb)
      this.ibo.push(ib)
      this.count.push(t.idx.length)
      this.bytes += t.vtx.byteLength + t.idx.byteLength
    }
  }

  /** Points attributes 0..4 at one template's vertices. */
  private bindTemplate(k: number): void {
    const gl = this.x.gl
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo[k])
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo[k])
    gl.vertexAttribPointer(0, 3, FLOAT, false, TREE_STRIDE, 0)
    gl.vertexAttribPointer(1, 2, FLOAT, false, TREE_STRIDE, 12)
    gl.vertexAttribPointer(2, 4, BYTE, false, TREE_STRIDE, 20)
    gl.vertexAttribPointer(3, 4, UBYTE, true, TREE_STRIDE, 24)
    gl.vertexAttribPointer(4, 4, UBYTE, true, TREE_STRIDE, 28)
  }

  /**
   * Photographs every template from 8 sides into the impostor atlas, `cell` texels a view, two looks to a row.
   * Leaves no framebuffer bound; the caller sets its own viewport again. False if it could not be done here.
   */
  buildAtlas(p: Prog, leaf: WebGLTexture, noise: WebGLTexture | null, cell: number, st: AttrState): boolean {
    const x = this.x
    const gl = x.gl
    this.atlasWant = cell
    // The sharpest cells only where the GPU takes a texture that big.
    const maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE) as number
    while (cell * VIEWS * 2 > maxTex && cell > 64) cell >>= 1
    const size = cell * VIEWS * 2
    const rows = Math.ceil(NLOOK / 2)
    if (rows * cell > size || this.vbo.length < TREE_SPECS.length) return false
    if (this.atlas) gl.deleteTexture(this.atlas)
    const tex = gl.createTexture()
    const fbo = gl.createFramebuffer()
    const rb = gl.createRenderbuffer()
    if (!tex || !fbo || !rb) return false
    gl.activeTexture(gl.TEXTURE3)
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, null)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
    gl.bindTexture(gl.TEXTURE_2D, null)
    gl.bindRenderbuffer(gl.RENDERBUFFER, rb)
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, size, size)
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0)
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, rb)
    const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE
    if (ok) {
      if (x.vao) x.vao.bindVertexArrayOES(null)
      gl.useProgram(p.p)
      gl.activeTexture(gl.TEXTURE2)
      gl.bindTexture(gl.TEXTURE_2D, leaf)
      if (p.u.uTxLeaf) gl.uniform1i(p.u.uTxLeaf, 2)
      gl.activeTexture(gl.TEXTURE0)
      if (noise) gl.bindTexture(gl.TEXTURE_2D, noise)
      if (p.u.uNoise) gl.uniform1i(p.u.uNoise, 0)
      for (let i = 0; i < 5; i++) gl.enableVertexAttribArray(i)
      for (let i = 5; i < st.enabled; i++) gl.disableVertexAttribArray(i)
      st.enabled = 5
      gl.disable(gl.CULL_FACE)
      gl.disable(gl.BLEND)
      gl.enable(gl.DEPTH_TEST)
      gl.depthMask(true)
      gl.enable(gl.SCISSOR_TEST)
      const T = treeTemplates()
      for (let k = 0; k < TREE_SPECS.length && k < NLOOK; k++) {
        const t = T[k]
        const s = TREE_SPECS[k]
        const side = Math.max(2 * t.reach, t.height) * 1.04
        const foot = -side * 0.01
        const row = k >> 1
        const col0 = (k & 1) * VIEWS
        // the empty texels round the tree take its leaves' colour, so the small mip levels do not darken its edge
        const lc = s.recolour > 0.5 ? s.leaf.map((c) => (c / 255) * 0.5) : s.sprites[0] >= 8 && s.sprites[0] <= 9 ? [0.8, 0.62, 0.68] : [0.3, 0.4, 0.2]
        this.bindTemplate(k)
        for (let v = 0; v < VIEWS; v++) {
          const phi = (v / VIEWS) * Math.PI * 2
          const dx = -Math.cos(phi)
          const dz = -Math.sin(phi)
          gl.uniform3f(p.u.uR, -dz, 0, dx)
          gl.uniform3f(p.u.uD, dx, 0, dz)
          gl.uniform3f(p.u.uS, side, foot, t.reach)
          const x0 = (col0 + v) * cell
          const y0 = row * cell
          gl.viewport(x0, y0, cell, cell)
          gl.scissor(x0, y0, cell, cell)
          gl.clearColor(Math.pow(lc[0], 0.4), Math.pow(lc[1], 0.4), Math.pow(lc[2], 0.4), 0)
          gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
          gl.drawElements(gl.TRIANGLES, this.count[k], gl.UNSIGNED_SHORT, 0)
        }
        this.impA[k * 4] = (col0 * cell) / size
        this.impA[k * 4 + 1] = (row * cell) / size
        this.impA[k * 4 + 2] = cell / size
        this.impA[k * 4 + 3] = cell / size
        this.impB[k * 4] = side
        this.impB[k * 4 + 1] = 0.01
        this.impB[k * 4 + 2] = 0
        this.impC[k * 4] = 1
        this.impC[k * 4 + 1] = 1
        this.impC[k * 4 + 2] = 1
        this.impC[k * 4 + 3] = 0
      }
      gl.disable(gl.SCISSOR_TEST)
      gl.enable(gl.CULL_FACE)
      gl.clearColor(0, 0, 0, 1)
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.deleteFramebuffer(fbo)
    gl.deleteRenderbuffer(rb)
    if (!ok) {
      gl.deleteTexture(tex)
      return false
    }
    gl.activeTexture(gl.TEXTURE3)
    gl.bindTexture(gl.TEXTURE_2D, tex)
    gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    if (x.aniso > 1) gl.texParameterf(gl.TEXTURE_2D, 0x84fe, Math.min(x.aniso, 4))
    gl.bindTexture(gl.TEXTURE_2D, null)
    gl.activeTexture(gl.TEXTURE0)
    this.atlas = tex
    this.atlasCell = cell
    return true
  }

  /** One tile's trees, ready to be picked from each frame; null for a tile without any. */
  tile(d: Float32Array, cx: number, cz: number, chunk: number): TileTrees | null {
    const n = Math.floor(d.length / TREE_REC)
    if (n === 0) return null
    const data = new Float32Array(n * TF)
    const look = new Uint8Array(n)
    for (let i = 0; i < n; i++) {
      const r = i * TREE_REC
      data[i * TF] = d[r]
      data[i * TF + 1] = d[r + 1]
      data[i * TF + 2] = d[r + 2]
      data[i * TF + 3] = d[r + 3]
      data[i * TF + 4] = d[r + 4]
      data[i * TF + 5] = d[r + 6]
      data[i * TF + 6] = d[r + 7]
      look[i] = d[r + 5]
    }
    return { ox: cx * chunk, oz: cz * chunk, data, look, n }
  }

  /* ---- each frame: the trees within reach, in view and for the sun ---- */

  private dyn: WebGLBuffer | null = null
  private dynCap = 0
  private stage = new Float32Array(TF * 512)
  private readonly cntV = new Int32Array(NLOOK)
  private readonly cntS = new Int32Array(NLOOK)
  private readonly offV = new Int32Array(NLOOK)
  private readonly offS = new Int32Array(NLOOK)
  private nView = 0
  private nSun = 0
  /** Each look's bounding radius per unit of scale, and the middle's height. */
  private readonly bound = new Float32Array(NLOOK * 2)
  private boundsSet = false
  /** Triangles drawn in the colour pass this frame, for the readout. */
  tris = 0

  /**
   * Picks the trees within `r` of the eye from `tiles` (positions made eye-relative here, so one buffer serves
   * every tile): those in the frustum `planes` for the colour pass; for the sun's pass, those in the light's box
   * (`lightPlanes`) whose shadow, thrown away from the sun (`sunDir`), can fall anywhere in view.
   */
  select(
    tiles: readonly (TileTrees | null)[], count: number, ex: number, ey: number, ez: number, r: number, planes: Float32Array, sun: boolean,
    lightPlanes: Float32Array, sunDir: Float32Array,
  ): void {
    if (!this.boundsSet) {
      const T = treeTemplates()
      for (let k = 0; k < NLOOK && k < T.length; k++) {
        this.bound[k * 2] = Math.hypot(T[k].reach, T[k].height / 2)
        this.bound[k * 2 + 1] = T[k].height / 2
      }
      this.boundsSet = true
    }
    const r2 = r * r
    this.cntV.fill(0)
    this.cntS.fill(0)
    // count, then lay each look's trees out together
    for (let pass = 0; pass < 2; pass++) {
      if (pass === 1) {
        let o = 0
        for (let k = 0; k < NLOOK; k++) {
          this.offV[k] = o
          o += this.cntV[k]
        }
        this.nView = o
        for (let k = 0; k < NLOOK; k++) {
          this.offS[k] = o
          o += this.cntS[k]
        }
        this.nSun = o - this.nView
        if (o * TF > this.stage.length) this.stage = new Float32Array(Math.max(o * TF, this.stage.length * 2))
        this.cntV.fill(0)
        this.cntS.fill(0)
      }
      const st = this.stage
      for (let ti = 0; ti < count; ti++) {
        const t = tiles[ti]
        if (!t) continue
        const D = t.data
        const bx = t.ox - ex
        const bz = t.oz - ez
        for (let i = 0; i < t.n; i++) {
          const x = bx + D[i * TF]
          const z = bz + D[i * TF + 2]
          if (x * x + z * z > r2) continue
          const k = t.look[i]
          const y = D[i * TF + 1] - ey
          const sc = D[i * TF + 4]
          const rad = this.bound[k * 2] * sc
          const cy = y + this.bound[k * 2 + 1] * sc
          let vis = true
          for (let p = 0; p < 6; p++) {
            if (planes[p * 4] * x + planes[p * 4 + 1] * cy + planes[p * 4 + 2] * z + planes[p * 4 + 3] < -rad) {
              vis = false
              break
            }
          }
          // The sun's pass: in the light's box, and its shadow (a capsule from the tree away from the sun, down to
          // well below its foot) reaching into view; tested as the sphere round that capsule.
          let cast = sun
          if (cast) {
            for (let p = 0; p < 6; p++) {
              if (lightPlanes[p * 4] * x + lightPlanes[p * 4 + 1] * cy + lightPlanes[p * 4 + 2] * z + lightPlanes[p * 4 + 3] < -rad) {
                cast = false
                break
              }
            }
          }
          if (cast && !vis) {
            const half = (rad * 2 + 30) / Math.max(0.05, sunDir[1]) / 2
            const mx = x - sunDir[0] * half
            const my = cy - sunDir[1] * half
            const mz = z - sunDir[2] * half
            const R = rad + half
            for (let p = 0; p < 6; p++) {
              if (planes[p * 4] * mx + planes[p * 4 + 1] * my + planes[p * 4 + 2] * mz + planes[p * 4 + 3] < -R) {
                cast = false
                break
              }
            }
          }
          if (pass === 0) {
            if (vis) this.cntV[k]++
            if (cast) this.cntS[k]++
            continue
          }
          if (vis) {
            const o = (this.offV[k] + this.cntV[k]++) * TF
            st[o] = x
            st[o + 1] = D[i * TF + 1]
            st[o + 2] = z
            st[o + 3] = D[i * TF + 3]
            st[o + 4] = sc
            st[o + 5] = D[i * TF + 5]
            st[o + 6] = D[i * TF + 6]
          }
          if (cast) {
            const o = (this.offS[k] + this.cntS[k]++) * TF
            st[o] = x
            st[o + 1] = D[i * TF + 1]
            st[o + 2] = z
            st[o + 3] = D[i * TF + 3]
            st[o + 4] = sc
            st[o + 5] = D[i * TF + 5]
            st[o + 6] = D[i * TF + 6]
          }
        }
      }
    }
    const total = this.nView + this.nSun
    if (total === 0) return
    const gl = this.x.gl
    if (!this.dyn) this.dyn = gl.createBuffer()
    if (!this.dyn) return
    gl.bindBuffer(gl.ARRAY_BUFFER, this.dyn)
    const bytes = total * INST
    if (bytes > this.dynCap) {
      this.dynCap = Math.max(bytes, this.dynCap * 2, 64 * 1024)
      gl.bufferData(gl.ARRAY_BUFFER, this.dynCap, gl.DYNAMIC_DRAW)
    }
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.stage.subarray(0, total * TF))
  }

  /**
   * Draws the picked trees (the program, its frame uniforms and uTileW set; uOff must hold (0, -eye y, 0)): the
   * colour pass's, or with `sun` the shadow pass's. Returns the draw calls made.
   */
  draw(st: AttrState, sun: boolean): number {
    const x = this.x
    const inst = x.inst
    const n = sun ? this.nSun : this.nView
    if (!inst || !this.dyn || n === 0) return 0
    const gl = x.gl
    if (x.vao) x.vao.bindVertexArrayOES(null)
    for (let i = 0; i < 7; i++) gl.enableVertexAttribArray(i)
    for (let i = 7; i < st.enabled; i++) gl.disableVertexAttribArray(i)
    inst.vertexAttribDivisorANGLE(5, 1)
    inst.vertexAttribDivisorANGLE(6, 1)
    const cnt = sun ? this.cntS : this.cntV
    const off = sun ? this.offS : this.offV
    let draws = 0
    if (!sun) this.tris = 0
    for (let k = 0; k < NLOOK && k < this.vbo.length; k++) {
      if (cnt[k] === 0) continue
      this.bindTemplate(k)
      gl.bindBuffer(gl.ARRAY_BUFFER, this.dyn)
      gl.vertexAttribPointer(5, 3, FLOAT, false, INST, off[k] * INST)
      gl.vertexAttribPointer(6, 4, FLOAT, false, INST, off[k] * INST + 12)
      inst.drawElementsInstancedANGLE(gl.TRIANGLES, this.count[k], gl.UNSIGNED_SHORT, 0, cnt[k])
      if (!sun) this.tris += (this.count[k] / 3) * cnt[k]
      draws++
    }
    inst.vertexAttribDivisorANGLE(5, 0)
    inst.vertexAttribDivisorANGLE(6, 0)
    gl.disableVertexAttribArray(5)
    gl.disableVertexAttribArray(6)
    st.enabled = 5
    return draws
  }

  dispose(): void {
    const gl = this.x.gl
    if (this.dyn) gl.deleteBuffer(this.dyn)
    this.dyn = null
    for (const b of this.vbo) gl.deleteBuffer(b)
    for (const b of this.ibo) gl.deleteBuffer(b)
    this.vbo.length = 0
    this.ibo.length = 0
    if (this.atlas) gl.deleteTexture(this.atlas)
    this.atlas = null
  }
}
