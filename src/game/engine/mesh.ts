/**
 * Growable vertex buffers for the world's static geometry, the shapes built
 * into them, and the tree and rock templates stamped across the terrain.
 *
 * "Static" vertex, 28 bytes: position (3 × f32), uv (2 × f32), normal
 * (3 × i8), material (i8), colour (4 × u8, sRGB; alpha is a free parameter —
 * sway weight for plants, a random seed for buildings).
 */

import { ROCKS } from './rocks'

export const STRIDE = 28

/* Materials of the structure mesh (see the fragment shader). */
export const S_PLAIN = 0
export const S_GLASS = 1
export const S_WINDOWS = 2
export const S_SHOP = 3
export const S_LAMP = 4
export const S_METAL = 5
export const S_PAVE = 6
export const S_LAWN = 7
export const S_PARKING = 8
export const S_ROOF = 9
export const S_TILES = 10
export const S_CONCRETE = 11
export const S_NEON = 12
export const S_DARK = 13
/** White water running down rock: uv = metres across, metres down the fall. */
export const S_FALLS = 14
/** A house's wall, door or trim: uv in metres, alpha = a finish (F_* in houses.ts) + 16 x a variant. */
export const S_HWALL = 15
/** A window: uv 0..1 across it, rgb its frame, alpha = glazing style x 64 + a random number. */
export const S_PANE = 16

/* Materials of the vegetation mesh. */
export const V_LEAF = 0
export const V_BARK = 1
export const V_ROCK = 2

export interface MeshOut {
  vtx: ArrayBuffer
  idx: Uint16Array | Uint32Array
  nv: number
}

export class MB {
  buf: ArrayBuffer
  f: Float32Array
  b: Uint8Array
  s: Int8Array
  idx: Uint32Array
  nv = 0
  ni = 0
  minY = Infinity
  maxY = -Infinity
  private cap: number

  constructor(vcap = 2048, icap = 4096) {
    this.cap = vcap
    this.buf = new ArrayBuffer(vcap * STRIDE)
    this.f = new Float32Array(this.buf)
    this.b = new Uint8Array(this.buf)
    this.s = new Int8Array(this.buf)
    this.idx = new Uint32Array(icap)
  }

  reset(): void {
    this.nv = 0
    this.ni = 0
    this.minY = Infinity
    this.maxY = -Infinity
  }

  private growV(): void {
    this.cap *= 2
    const nb = new ArrayBuffer(this.cap * STRIDE)
    new Uint8Array(nb).set(this.b)
    this.buf = nb
    this.f = new Float32Array(nb)
    this.b = new Uint8Array(nb)
    this.s = new Int8Array(nb)
  }

  /** Adds a vertex; the normal need not be unit length. Colour is sRGB 0..255. */
  v(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, w: number, mat: number, r: number, g: number, bl: number, a: number): number {
    if (this.nv >= this.cap) this.growV()
    const i = this.nv++
    const fo = i * 7
    const f = this.f
    f[fo] = x
    f[fo + 1] = y
    f[fo + 2] = z
    f[fo + 3] = u
    f[fo + 4] = w
    const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1
    const bo = i * STRIDE + 20
    const s = this.s
    s[bo] = Math.round((nx / l) * 127)
    s[bo + 1] = Math.round((ny / l) * 127)
    s[bo + 2] = Math.round((nz / l) * 127)
    s[bo + 3] = mat
    const b = this.b
    b[bo + 4] = r < 0 ? 0 : r > 255 ? 255 : r
    b[bo + 5] = g < 0 ? 0 : g > 255 ? 255 : g
    b[bo + 6] = bl < 0 ? 0 : bl > 255 ? 255 : bl
    b[bo + 7] = a
    if (y < this.minY) this.minY = y
    if (y > this.maxY) this.maxY = y
    return i
  }

  tri(a: number, b: number, c: number): void {
    if (this.ni + 3 > this.idx.length) {
      const n = new Uint32Array(this.idx.length * 2)
      n.set(this.idx)
      this.idx = n
    }
    this.idx[this.ni++] = a
    this.idx[this.ni++] = b
    this.idx[this.ni++] = c
  }

  /** Two triangles; the winding is corrected to face the vertices' normal. */
  quad(a: number, b: number, c: number, d: number): void {
    const f = this.f
    const s = this.s
    const ax = f[a * 7]
    const ay = f[a * 7 + 1]
    const az = f[a * 7 + 2]
    const ux = f[b * 7] - ax
    const uy = f[b * 7 + 1] - ay
    const uz = f[b * 7 + 2] - az
    const vx = f[d * 7] - ax
    const vy = f[d * 7 + 1] - ay
    const vz = f[d * 7 + 2] - az
    const nx = uy * vz - uz * vy
    const ny = uz * vx - ux * vz
    const nz = ux * vy - uy * vx
    const o = a * STRIDE + 20
    if (nx * s[o] + ny * s[o + 1] + nz * s[o + 2] >= 0) {
      this.tri(a, b, c)
      this.tri(a, c, d)
    } else {
      this.tri(a, c, b)
      this.tri(a, d, c)
    }
  }

  /** A flat quad from four corners with one normal; uv spans (u0,v0)-(u1,v1). */
  face(
    x0: number, y0: number, z0: number, x1: number, y1: number, z1: number,
    x2: number, y2: number, z2: number, x3: number, y3: number, z3: number,
    nx: number, ny: number, nz: number, u0: number, v0: number, u1: number, v1: number,
    mat: number, r: number, g: number, b: number, a: number,
  ): void {
    const i0 = this.v(x0, y0, z0, nx, ny, nz, u0, v0, mat, r, g, b, a)
    const i1 = this.v(x1, y1, z1, nx, ny, nz, u1, v0, mat, r, g, b, a)
    const i2 = this.v(x2, y2, z2, nx, ny, nz, u1, v1, mat, r, g, b, a)
    const i3 = this.v(x3, y3, z3, nx, ny, nz, u0, v1, mat, r, g, b, a)
    this.quad(i0, i1, i2, i3)
  }

  /** Horizontal rectangle facing up; uv are the local x and z. */
  top(x0: number, z0: number, x1: number, z1: number, y: number, mat: number, r: number, g: number, b: number, a = 255): void {
    this.face(x0, y, z1, x1, y, z1, x1, y, z0, x0, y, z0, 0, 1, 0, x0, z1, x1, z0, mat, r, g, b, a)
  }

  /**
   * The four walls of an axis-aligned box, uv in metres (u runs round the
   * walls, v is the height above `vBase`). No top or bottom.
   */
  walls(x0: number, z0: number, x1: number, z1: number, y0: number, y1: number, vBase: number, mat: number, r: number, g: number, b: number, a: number): void {
    const w = x1 - x0
    const d = z1 - z0
    const v0 = y0 - vBase
    const v1 = y1 - vBase
    // south (+z), east (+x), north (-z), west (-x)
    this.face(x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1, 0, 0, 1, 0, v0, w, v1, mat, r, g, b, a)
    this.face(x1, y0, z1, x1, y0, z0, x1, y1, z0, x1, y1, z1, 1, 0, 0, w, v0, w + d, v1, mat, r, g, b, a)
    this.face(x1, y0, z0, x0, y0, z0, x0, y1, z0, x1, y1, z0, 0, 0, -1, w + d, v0, 2 * w + d, v1, mat, r, g, b, a)
    this.face(x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y1, z0, -1, 0, 0, 2 * w + d, v0, 2 * (w + d), v1, mat, r, g, b, a)
  }

  /** A closed axis-aligned box (no bottom). */
  box(x0: number, z0: number, x1: number, z1: number, y0: number, y1: number, mat: number, r: number, g: number, b: number, a = 255, topMat = -1, tr = 0, tg = 0, tb = 0): void {
    this.walls(x0, z0, x1, z1, y0, y1, y0, mat, r, g, b, a)
    if (topMat < 0) this.top(x0, z0, x1, z1, y1, mat, r * 0.92, g * 0.92, b * 0.92, a)
    else this.top(x0, z0, x1, z1, y1, topMat, tr, tg, tb, a)
  }

  /** A box turned about the vertical axis; (cx, cz) is its centre. */
  obox(cx: number, cz: number, hx: number, hz: number, cos: number, sin: number, y0: number, y1: number, mat: number, r: number, g: number, b: number, a = 255): void {
    const px = (lx: number, lz: number): number => cx + lx * cos - lz * sin
    const pz = (lx: number, lz: number): number => cz + lx * sin + lz * cos
    const side = (ax: number, az: number, bx: number, bz: number, nx: number, nz: number): void => {
      const len = Math.hypot(bx - ax, bz - az)
      this.face(px(ax, az), y0, pz(ax, az), px(bx, bz), y0, pz(bx, bz), px(bx, bz), y1, pz(bx, bz), px(ax, az), y1, pz(ax, az),
        nx * cos - nz * sin, 0, nx * sin + nz * cos, 0, 0, len, y1 - y0, mat, r, g, b, a)
    }
    side(-hx, hz, hx, hz, 0, 1)
    side(hx, hz, hx, -hz, 1, 0)
    side(hx, -hz, -hx, -hz, 0, -1)
    side(-hx, -hz, -hx, hz, -1, 0)
    this.face(px(-hx, hz), y1, pz(-hx, hz), px(hx, hz), y1, pz(hx, hz), px(hx, -hz), y1, pz(hx, -hz), px(-hx, -hz), y1, pz(-hx, -hz),
      0, 1, 0, 0, 0, hx * 2, hz * 2, mat, r * 0.92, g * 0.92, b * 0.92, a)
  }

  /** The same box with its underside too, for things seen from below: decks, platforms, roofs. */
  hbox(cx: number, cz: number, hx: number, hz: number, cos: number, sin: number, y0: number, y1: number, mat: number, r: number, g: number, b: number, a = 255): void {
    this.obox(cx, cz, hx, hz, cos, sin, y0, y1, mat, r, g, b, a)
    const px = (lx: number, lz: number): number => cx + lx * cos - lz * sin
    const pz = (lx: number, lz: number): number => cz + lx * sin + lz * cos
    this.face(px(-hx, -hz), y0, pz(-hx, -hz), px(hx, -hz), y0, pz(hx, -hz), px(hx, hz), y0, pz(hx, hz), px(-hx, hz), y0, pz(-hx, hz),
      0, -1, 0, 0, 0, hx * 2, hz * 2, mat, r * 0.7, g * 0.7, b * 0.7, a)
  }

  /** An upright cylinder or cone frustum with smooth sides and an optional cap. */
  cyl(cx: number, cz: number, y0: number, y1: number, r0: number, r1: number, sides: number, mat: number, r: number, g: number, b: number, a = 255, cap = true): void {
    const slope = (r0 - r1) / Math.max(0.001, y1 - y0)
    const base = this.nv
    for (let i = 0; i <= sides; i++) {
      const t = (i / sides) * Math.PI * 2
      const c = Math.cos(t)
      const s = Math.sin(t)
      this.v(cx + c * r0, y0, cz + s * r0, c, slope, s, (i / sides) * 4, 0, mat, r, g, b, a)
      this.v(cx + c * r1, y1, cz + s * r1, c, slope, s, (i / sides) * 4, y1 - y0, mat, r, g, b, a)
    }
    for (let i = 0; i < sides; i++) {
      const q = base + i * 2
      this.quad(q, q + 2, q + 3, q + 1)
    }
    if (cap && r1 > 0.01) {
      const c0 = this.v(cx, y1, cz, 0, 1, 0, 0, 0, mat, r * 0.9, g * 0.9, b * 0.9, a)
      const ring = this.nv
      for (let i = 0; i <= sides; i++) {
        const t = (i / sides) * Math.PI * 2
        this.v(cx + Math.cos(t) * r1, y1, cz + Math.sin(t) * r1, 0, 1, 0, 0, 0, mat, r * 0.9, g * 0.9, b * 0.9, a)
      }
      for (let i = 0; i < sides; i++) this.tri(c0, ring + i + 1, ring + i)
    }
  }

  /**
   * A gable roof over a rectangle; the ridge runs along the longer side. The slopes' uv are metres
   * along the ridge and up the slope; `a` is their colour alpha (a seed; 0 marks a shed's iron roof).
   */
  gable(x0: number, z0: number, x1: number, z1: number, y: number, rise: number, over: number, mat: number, r: number, g: number, b: number, wr: number, wg: number, wb: number, a = 255): void {
    const alongX = x1 - x0 >= z1 - z0
    const ax0 = x0 - over
    const ax1 = x1 + over
    const az0 = z0 - over
    const az1 = z1 + over
    const yb = y - over * 0.35
    if (alongX) {
      const zm = (z0 + z1) / 2
      const run = (az1 - az0) / 2
      const ny = run
      const nz = rise
      const sl = Math.hypot(run, rise + over * 0.35)
      this.face(ax0, yb, az1, ax1, yb, az1, ax1, y + rise, zm, ax0, y + rise, zm, 0, ny, nz, 0, 0, ax1 - ax0, sl, mat, r, g, b, a)
      this.face(ax1, yb, az0, ax0, yb, az0, ax0, y + rise, zm, ax1, y + rise, zm, 0, ny, -nz, 0, 0, ax1 - ax0, sl, mat, r * 0.94, g * 0.94, b * 0.94, a)
      for (const x of [x0, x1]) {
        const nx = x === x0 ? -1 : 1
        const a = this.v(x, y, z0, nx, 0, 0, 0, 30, S_PLAIN, wr, wg, wb, 255)
        const c = this.v(x, y, z1, nx, 0, 0, 0, 30, S_PLAIN, wr, wg, wb, 255)
        const d = this.v(x, y + rise * 0.96, zm, nx, 0, 0, 0, 30, S_PLAIN, wr, wg, wb, 255)
        if (nx < 0) this.tri(a, c, d)
        else this.tri(a, d, c)
      }
    } else {
      const xm = (x0 + x1) / 2
      const run = (ax1 - ax0) / 2
      const ny = run
      const nx = rise
      const sl = Math.hypot(run, rise + over * 0.35)
      this.face(ax1, yb, az1, ax1, yb, az0, xm, y + rise, az0, xm, y + rise, az1, nx, ny, 0, 0, 0, az1 - az0, sl, mat, r, g, b, a)
      this.face(ax0, yb, az0, ax0, yb, az1, xm, y + rise, az1, xm, y + rise, az0, -nx, ny, 0, 0, 0, az1 - az0, sl, mat, r * 0.94, g * 0.94, b * 0.94, a)
      for (const z of [z0, z1]) {
        const nz = z === z0 ? -1 : 1
        const a = this.v(x0, y, z, 0, 0, nz, 0, 30, S_PLAIN, wr, wg, wb, 255)
        const c = this.v(x1, y, z, 0, 0, nz, 0, 30, S_PLAIN, wr, wg, wb, 255)
        const d = this.v(xm, y + rise * 0.96, z, 0, 0, nz, 0, 30, S_PLAIN, wr, wg, wb, 255)
        if (nz > 0) this.tri(a, c, d)
        else this.tri(a, d, c)
      }
    }
  }

  /** Stamps a template, turned about Y, scaled and tinted (tint 1 = unchanged). */
  stamp(t: Template, x: number, y: number, z: number, sxz: number, sy: number, yaw: number, tr: number, tg: number, tb: number): void {
    const cos = Math.cos(yaw)
    const sin = Math.sin(yaw)
    const base = this.nv
    const p = t.pos
    const n = t.nrm
    const c = t.col
    for (let i = 0; i < t.nv; i++) {
      const lx = p[i * 3] * sxz
      const lz = p[i * 3 + 2] * sxz
      const nx = n[i * 3]
      const nz = n[i * 3 + 2]
      this.v(
        x + lx * cos - lz * sin, y + p[i * 3 + 1] * sy, z + lx * sin + lz * cos,
        nx * cos - nz * sin, n[i * 3 + 1], nx * sin + nz * cos,
        0, 0, t.mat[i], c[i * 4] * tr, c[i * 4 + 1] * tg, c[i * 4 + 2] * tb, c[i * 4 + 3],
      )
    }
    const ix = t.idx
    for (let i = 0; i < ix.length; i += 3) this.tri(base + ix[i], base + ix[i + 1], base + ix[i + 2])
  }

  finish(): MeshOut | null {
    if (this.ni === 0) return null
    const vtx = this.buf.slice(0, this.nv * STRIDE)
    const idx = this.nv > 65535 ? this.idx.slice(0, this.ni) : Uint16Array.from(this.idx.subarray(0, this.ni))
    return { vtx, idx, nv: this.nv }
  }
}

/* ====================================================================== */
/* Templates                                                              */
/* ====================================================================== */

export interface Template {
  nv: number
  pos: Float32Array
  nrm: Float32Array
  col: Uint8Array
  mat: Uint8Array
  idx: Uint16Array
  /** Radius of the trunk or body, for collisions, at scale 1. */
  radius: number
  height: number
}

class TB {
  pos: number[] = []
  nrm: number[] = []
  col: number[] = []
  mat: number[] = []
  idx: number[] = []
  get nv(): number {
    return this.mat.length
  }
  v(x: number, y: number, z: number, nx: number, ny: number, nz: number, mat: number, r: number, g: number, b: number, sway: number): number {
    const l = Math.hypot(nx, ny, nz) || 1
    this.pos.push(x, y, z)
    this.nrm.push(nx / l, ny / l, nz / l)
    this.col.push(r, g, b, Math.max(0, Math.min(255, Math.round(sway * 255))))
    this.mat.push(mat)
    return this.mat.length - 1
  }
  /** A ring-to-ring band, wound to face outward from the axis. */
  band(cx: number, cz: number, y0: number, y1: number, r0: number, r1: number, sides: number, twist: number, mat: number, c0: number[], c1: number[], s0: number, s1: number, up: number): void {
    const base = this.nv
    for (let i = 0; i <= sides; i++) {
      const t = (i / sides) * Math.PI * 2 + twist
      const c = Math.cos(t)
      const s = Math.sin(t)
      this.v(cx + c * r0, y0, cz + s * r0, c, up, s, mat, c0[0], c0[1], c0[2], s0)
      this.v(cx + c * r1, y1, cz + s * r1, c, up, s, mat, c1[0], c1[1], c1[2], s1)
    }
    for (let i = 0; i < sides; i++) {
      const q = base + i * 2
      this.idx.push(q, q + 1, q + 3, q, q + 3, q + 2)
    }
  }
  /** A lumpy ball with normals pointing away from its centre. */
  blob(cx: number, cy: number, cz: number, rx: number, ry: number, seg: number, rings: number, mat: number, top: number[], bot: number[], sway: number, lump: number, seed: number): void {
    const base = this.nv
    let s = seed
    const rnd = (): number => {
      s = (Math.imul(s, 1664525) + 1013904223) | 0
      return ((s >>> 8) & 0xffff) / 65535
    }
    for (let j = 0; j <= rings; j++) {
      const v = j / rings
      const phi = v * Math.PI
      const y = Math.cos(phi)
      const rr = Math.sin(phi)
      for (let i = 0; i <= seg; i++) {
        const t = (i / seg) * Math.PI * 2
        const k = i === seg ? 0 : 1
        const bump = j === 0 || j === rings ? 1 : 1 + (rnd() - 0.5) * lump * k
        const x = Math.cos(t) * rr
        const z = Math.sin(t) * rr
        const m = 0.5 + 0.5 * y
        this.v(cx + x * rx * bump, cy + y * ry * bump, cz + z * rx * bump, x, y * 0.9 + 0.25, z, mat,
          bot[0] + (top[0] - bot[0]) * m, bot[1] + (top[1] - bot[1]) * m, bot[2] + (top[2] - bot[2]) * m, sway)
      }
    }
    // Close the seam: the last column copies the first.
    const row = seg + 1
    for (let j = 0; j <= rings; j++) {
      const a = (base + j * row) * 3
      const b = (base + j * row + seg) * 3
      this.pos[b] = this.pos[a]
      this.pos[b + 1] = this.pos[a + 1]
      this.pos[b + 2] = this.pos[a + 2]
    }
    for (let j = 0; j < rings; j++) {
      for (let i = 0; i < seg; i++) {
        const a = base + j * row + i
        const b = a + row
        this.idx.push(a, a + 1, b + 1, a, b + 1, b)
      }
    }
  }
  /** A thin box between two points, for branches and fronds. */
  limb(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, w: number, mat: number, c: number[], sway0: number, sway1: number): void {
    const dx = x1 - x0
    const dy = y1 - y0
    const dz = z1 - z0
    // Two perpendicular offsets.
    let ax = -dz
    let az = dx
    const al = Math.hypot(ax, az) || 1
    ax = (ax / al) * w
    az = (az / al) * w
    const l = Math.hypot(dx, dy, dz) || 1
    const bx = ((dy * az) / l)
    const by = ((dz * ax - dx * az) / l)
    const bz = ((-dy * ax) / l)
    const pts = [[ax, 0, az], [bx, by, bz], [-ax, 0, -az], [-bx, -by, -bz]]
    const base = this.nv
    for (let i = 0; i < 4; i++) {
      const p = pts[i]
      this.v(x0 + p[0], y0 + p[1], z0 + p[2], p[0], p[1], p[2], mat, c[0], c[1], c[2], sway0)
      this.v(x1 + p[0] * 0.6, y1 + p[1] * 0.6, z1 + p[2] * 0.6, p[0], p[1], p[2], mat, c[0], c[1], c[2], sway1)
    }
    for (let i = 0; i < 4; i++) {
      const a = base + i * 2
      const b = base + ((i + 1) % 4) * 2
      this.idx.push(a, a + 1, b + 1, a, b + 1, b)
    }
  }
  done(radius: number, height: number): Template {
    // Make every triangle face the way its vertices' normals point.
    const p = this.pos
    const n = this.nrm
    const ix = this.idx
    for (let i = 0; i < ix.length; i += 3) {
      const a = ix[i] * 3
      const b = ix[i + 1] * 3
      const c = ix[i + 2] * 3
      const ux = p[b] - p[a]
      const uy = p[b + 1] - p[a + 1]
      const uz = p[b + 2] - p[a + 2]
      const vx = p[c] - p[a]
      const vy = p[c + 1] - p[a + 1]
      const vz = p[c + 2] - p[a + 2]
      const fx = uy * vz - uz * vy
      const fy = uz * vx - ux * vz
      const fz = ux * vy - uy * vx
      const d = fx * (n[a] + n[b] + n[c]) + fy * (n[a + 1] + n[b + 1] + n[c + 1]) + fz * (n[a + 2] + n[b + 2] + n[c + 2])
      if (d < 0) {
        const t = ix[i + 1]
        ix[i + 1] = ix[i + 2]
        ix[i + 2] = t
      }
    }
    return {
      nv: this.nv,
      pos: Float32Array.from(this.pos),
      nrm: Float32Array.from(this.nrm),
      col: Uint8Array.from(this.col),
      mat: Uint8Array.from(this.mat),
      idx: Uint16Array.from(this.idx),
      radius,
      height,
    }
  }
}

const BARK = [92, 70, 52]
const BARK_DARK = [70, 54, 42]

function pine(lod: number, snowy: boolean): Template {
  const t = new TB()
  const H = 11
  const sides = lod === 0 ? 8 : 5
  if (lod === 0) t.band(0, 0, 0, H * 0.3, 0.3, 0.2, 6, 0, V_BARK, BARK_DARK, BARK, 0, 0.05, 0.1)
  else t.band(0, 0, 0, H * 0.3, 0.3, 0.2, 3, 0, V_BARK, BARK_DARK, BARK, 0, 0.05, 0.1)
  const tiers = lod === 0 ? 4 : 2
  for (let i = 0; i < tiers; i++) {
    const f = i / tiers
    const y0 = H * (0.2 + f * 0.62)
    const y1 = lod === 0 ? y0 + H * 0.36 : y0 + H * 0.56
    const r0 = (lod === 0 ? 2.5 : 2.7) * (1 - f * 0.62)
    const lo = snowy ? [58 + f * 40, 86 + f * 40, 70 + f * 40] : [28 + f * 12, 62 + f * 22, 36 + f * 8]
    const hi = snowy ? [226, 234, 240] : [46 + f * 16, 92 + f * 26, 48 + f * 10]
    t.band(0, 0, y0, y1, r0, 0.05, sides, i * 0.5, V_LEAF, lo, hi, 0.12 + f * 0.3, 0.3 + f * 0.5, 0.55)
  }
  return t.done(0.3, H)
}

/** An oak (kind 0) or a birch (kind 1); `leaf` gives the crown other colours: autumn reds and golds, spring blossom. */
function broadleaf(lod: number, kind: number, leaf?: [number[], number[]]): Template {
  const t = new TB()
  const birch = kind === 1
  const H = birch ? 8.5 : 8
  const trunk = birch ? [214, 210, 198] : BARK
  const trunkD = birch ? [150, 148, 140] : BARK_DARK
  t.band(0, 0, 0, H * 0.5, birch ? 0.17 : 0.34, birch ? 0.1 : 0.2, lod === 0 ? 6 : 3, 0, V_BARK, trunkD, trunk, 0, 0.08, 0.05)
  const top = leaf ? leaf[0] : birch ? [124, 164, 62] : [72, 126, 46]
  const bot = leaf ? leaf[1] : birch ? [72, 108, 44] : [38, 76, 34]
  if (lod === 0) {
    const blobs = birch
      ? [[0, 0.72, 0, 1.5, 1.9], [0.7, 0.58, 0.3, 1.1, 1.2], [-0.5, 0.6, -0.5, 1.1, 1.3]]
      : [[0, 0.72, 0, 2.5, 2.1], [1.5, 0.6, 0.5, 1.8, 1.5], [-1.3, 0.62, -0.8, 1.9, 1.6], [-0.2, 0.58, 1.5, 1.7, 1.4]]
    let seed = 11 + kind * 7
    for (const b of blobs) {
      t.blob(b[0], H * b[1], b[2], b[3], b[4], 6, 4, V_LEAF, top, bot, 0.55, 0.36, seed)
      seed += 13
    }
  } else {
    t.blob(0, H * 0.68, 0, birch ? 1.7 : 2.8, birch ? 2.2 : 2.4, 5, 3, V_LEAF, top, bot, 0.5, 0.3, 5)
  }
  return t.done(birch ? 0.17 : 0.34, H)
}

/** The tree of the savanna: a bare leaning trunk under a wide, flat crown. */
function acacia(lod: number): Template {
  const t = new TB()
  const H = 6.4
  t.band(0, 0, 0, H * 0.8, 0.26, 0.14, lod === 0 ? 6 : 3, 0, V_BARK, [78, 62, 48], [112, 92, 70], 0, 0.5, 0.05)
  const top = [108, 124, 54]
  const bot = [66, 82, 38]
  if (lod === 0) {
    t.blob(0.4, H * 0.92, 0, 3.4, 0.75, 7, 3, V_LEAF, top, bot, 0.35, 0.3, 17)
    t.blob(-1.6, H * 0.84, 0.9, 2.0, 0.55, 6, 3, V_LEAF, top, bot, 0.35, 0.3, 29)
    t.blob(1.9, H * 0.86, -0.8, 1.8, 0.5, 6, 3, V_LEAF, top, bot, 0.35, 0.3, 43)
  } else {
    t.blob(0.3, H * 0.9, 0, 3.6, 0.8, 5, 3, V_LEAF, top, bot, 0.35, 0.3, 17)
  }
  return t.done(0.26, H)
}

/** The jungle's giant: a pale straight trunk with buttress roots, and a dark, wide, flat crown high up, hung with vines. */
function jungleTree(lod: number): Template {
  const t = new TB()
  const H = 17
  const sides = lod === 0 ? 7 : 4
  t.band(0, 0, -0.3, 1.6, 1.15, 0.45, sides, 0, V_BARK, [70, 66, 52], [104, 98, 80], 0, 0, 0.1)
  t.band(0, 0, 1.6, H * 0.78, 0.45, 0.3, sides, 0, V_BARK, [104, 98, 80], [138, 130, 108], 0, 0.1, 0.05)
  const top = [24, 58, 24]
  const bot = [8, 24, 10]
  if (lod === 0) {
    t.blob(0, H * 0.86, 0, 4.6, 1.9, 8, 4, V_LEAF, top, bot, 0.25, 0.4, 71)
    t.blob(2.6, H * 0.8, 1.4, 2.8, 1.4, 6, 3, V_LEAF, top, bot, 0.25, 0.4, 83)
    t.blob(-2.4, H * 0.82, -1.8, 3.0, 1.5, 6, 3, V_LEAF, top, bot, 0.25, 0.4, 97)
    for (const [vx, vz] of [[2.4, 0.6], [-1.9, -1.5], [0.6, 2.7], [-0.4, -3.1]]) t.limb(vx, H * 0.8, vz, vx * 1.05, H * 0.36, vz * 1.05, 0.07, V_LEAF, [26, 56, 24], 0.3, 0.5)
  } else {
    t.blob(0, H * 0.84, 0, 5.2, 2.2, 6, 3, V_LEAF, top, bot, 0.25, 0.4, 71)
  }
  return t.done(0.45, H)
}

/** A low, spreading fern, the jungle floor. */
function fern(): Template {
  const t = new TB()
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * Math.PI * 2 + 0.3
    t.limb(0, 0.1, 0, Math.cos(a) * 1.5, 0.75 + 0.25 * Math.sin(i * 2.1), Math.sin(a) * 1.5, 0.26, V_LEAF, [30, 74, 30], 0, 0.3)
  }
  return t.done(0, 0.9)
}

function palm(lod: number): Template {
  const t = new TB()
  const H = 8
  const segs = lod === 0 ? 4 : 2
  let px = 0
  for (let i = 0; i < segs; i++) {
    const y0 = (H * i) / segs
    const y1 = (H * (i + 1)) / segs
    const nx = px + 0.28
    t.band(px, 0, y0, y1, 0.22 - i * 0.02, 0.2 - i * 0.02, lod === 0 ? 6 : 3, 0, V_BARK, [112, 92, 70], [128, 106, 80], i * 0.12, (i + 1) * 0.12, 0)
    // Shift the top ring to bend the trunk.
    const n = (lod === 0 ? 6 : 3) + 1
    const base = t.nv - n * 2
    for (let q = 0; q < n; q++) t.pos[(base + q * 2 + 1) * 3] += nx - px
    px = nx
  }
  const fronds = lod === 0 ? 7 : 5
  for (let i = 0; i < fronds; i++) {
    const a = (i / fronds) * Math.PI * 2 + 0.3
    const c = Math.cos(a)
    const s = Math.sin(a)
    const mx = px + c * 1.5
    const mz = s * 1.5
    const ex = px + c * 3.1
    const ez = s * 3.1
    const base = t.nv
    const wx = -s * 0.5
    const wz = c * 0.5
    t.v(px, H, 0, 0, 1, 0, V_LEAF, 60, 118, 48, 0.4)
    t.v(mx + wx, H + 0.5, mz + wz, 0, 1, 0, V_LEAF, 74, 136, 52, 0.7)
    t.v(mx - wx, H + 0.5, mz - wz, 0, 1, 0, V_LEAF, 74, 136, 52, 0.7)
    t.v(ex, H - 1.0, ez, c * 0.3, 1, s * 0.3, V_LEAF, 96, 150, 58, 1)
    t.idx.push(base, base + 1, base + 2, base + 1, base + 3, base + 2)
    // Underside, so fronds show from below.
    const b2 = t.nv
    t.v(px, H - 0.02, 0, 0, -1, 0, V_LEAF, 44, 92, 38, 0.4)
    t.v(mx + wx, H + 0.48, mz + wz, 0, -1, 0, V_LEAF, 52, 104, 40, 0.7)
    t.v(mx - wx, H + 0.48, mz - wz, 0, -1, 0, V_LEAF, 52, 104, 40, 0.7)
    t.v(ex, H - 1.02, ez, 0, -1, 0, V_LEAF, 60, 112, 44, 1)
    t.idx.push(b2, b2 + 2, b2 + 1, b2 + 1, b2 + 2, b2 + 3)
  }
  return t.done(0.24, H)
}

function saguaro(lod: number): Template {
  const t = new TB()
  const sides = lod === 0 ? 7 : 4
  const g0 = [74, 112, 62]
  const g1 = [98, 138, 74]
  t.band(0, 0, 0, 5.2, 0.36, 0.33, sides, 0, V_BARK, g0, g1, 0, 0, 0.02)
  t.blob(0, 5.2, 0, 0.33, 0.4, sides, 2, V_BARK, g1, g1, 0, 0, 3)
  const arms = lod === 0 ? [[1, 2.2, 1.9], [-1, 2.9, 1.5]] : [[1, 2.2, 1.9]]
  for (const a of arms) {
    const dir = a[0]
    t.limb(0.2 * dir, a[1], 0, 1.0 * dir, a[1] + 0.25, 0, 0.2, V_BARK, g0, 0, 0)
    t.band(1.0 * dir, 0, a[1] + 0.2, a[1] + a[2], 0.22, 0.2, sides, 0, V_BARK, g0, g1, 0, 0, 0.02)
    t.blob(1.0 * dir, a[1] + a[2], 0, 0.2, 0.26, sides, 2, V_BARK, g1, g1, 0, 0, 5)
  }
  return t.done(0.36, 5.6)
}

function bush(kind: number): Template {
  const t = new TB()
  if (kind === 0) t.blob(0, 0.7, 0, 1.2, 0.9, 6, 3, V_LEAF, [86, 132, 54], [44, 80, 38], 0.4, 0.4, 21)
  else if (kind === 1) t.blob(0, 0.45, 0, 0.9, 0.6, 5, 3, V_LEAF, [156, 146, 92], [108, 98, 62], 0.3, 0.6, 9)
  else {
    // agave: a rosette of spikes
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * Math.PI * 2
      t.limb(0, 0.1, 0, Math.cos(a) * 0.8, 0.75, Math.sin(a) * 0.8, 0.13, V_LEAF, [92, 132, 108], 0, 0.1)
    }
  }
  return t.done(0, 1)
}

function deadTree(): Template {
  const t = new TB()
  const c = [104, 90, 76]
  t.band(0, 0, 0, 3.4, 0.24, 0.13, 5, 0, V_BARK, [82, 70, 60], c, 0, 0.05, 0.05)
  t.limb(0, 3.2, 0, 1.3, 5.2, 0.4, 0.09, V_BARK, c, 0.05, 0.3)
  t.limb(0, 2.6, 0, -1.1, 4.4, -0.5, 0.08, V_BARK, c, 0.05, 0.3)
  t.limb(0, 3.3, 0, -0.2, 5.6, 0.9, 0.07, V_BARK, c, 0.05, 0.3)
  return t.done(0.24, 5.6)
}

/**
 * A real rock (engine/rocks.ts: Poly Haven photoscans, simplified), coloured from its photo.
 * Its collider stays the size of the shape it replaced.
 */
function realRock(i: number, lod: number): Template {
  const r = ROCKS[i].lods[lod === 0 ? 0 : 1]
  const nv = r.pos.length / 3
  const pos = new Float32Array(nv * 3)
  const nrm = new Float32Array(nv * 3)
  const col = new Uint8Array(nv * 4)
  // The photos are warm brown; the landscape gives the hue (red desert, grey mountains), so keep
  // under half of theirs and bring them to the brightness of the rocks they replaced.
  let mean = 0
  for (let k = 0; k < nv; k++) mean += 0.3 * r.col[k * 3] + 0.59 * r.col[k * 3 + 1] + 0.11 * r.col[k * 3 + 2]
  const gain = 128 / Math.max(1, mean / nv)
  for (let k = 0; k < nv; k++) {
    const l = 0.3 * r.col[k * 3] + 0.59 * r.col[k * 3 + 1] + 0.11 * r.col[k * 3 + 2]
    for (let c = 0; c < 3; c++) {
      pos[k * 3 + c] = r.pos[k * 3 + c] / 1000
      nrm[k * 3 + c] = r.nrm[k * 3 + c] / 127
      col[k * 4 + c] = Math.min(255, Math.round((l + (r.col[k * 3 + c] - l) * 0.4) * gain))
    }
  }
  const idx = Uint16Array.from(r.idx)
  // Every triangle faces the way its corners' normals point.
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3
    const b = idx[t + 1] * 3
    const c = idx[t + 2] * 3
    const ux = pos[b] - pos[a]
    const uy = pos[b + 1] - pos[a + 1]
    const uz = pos[b + 2] - pos[a + 2]
    const vx = pos[c] - pos[a]
    const vy = pos[c + 1] - pos[a + 1]
    const vz = pos[c + 2] - pos[a + 2]
    const d = (uy * vz - uz * vy) * (nrm[a] + nrm[b] + nrm[c]) + (uz * vx - ux * vz) * (nrm[a + 1] + nrm[b + 1] + nrm[c + 1]) + (ux * vy - uy * vx) * (nrm[a + 2] + nrm[b + 2] + nrm[c + 2])
    if (d < 0) {
      const tmp = idx[t + 1]
      idx[t + 1] = idx[t + 2]
      idx[t + 2] = tmp
    }
  }
  return { nv, pos, nrm, col, mat: new Uint8Array(nv).fill(V_ROCK), idx, radius: 0.85, height: 1.1 }
}

/** The procedural rock the real ones replaced (kept for reference and tests). */
export function rock(seed: number, lod: number): Template {
  const t = new TB()
  t.blob(0, 0.42, 0, 1, 0.7, lod === 0 ? 6 : 4, lod === 0 ? 4 : 3, V_ROCK, [150, 146, 140], [96, 92, 88], 0, 0.5, seed)
  // Rocks are shaded by their own lumps: recompute flat-ish normals from position.
  for (let i = 0; i < t.nv; i++) {
    const x = t.pos[i * 3]
    const y = t.pos[i * 3 + 1] - 0.3
    const z = t.pos[i * 3 + 2]
    const l = Math.hypot(x, y, z) || 1
    t.nrm[i * 3] = x / l
    t.nrm[i * 3 + 1] = y / l
    t.nrm[i * 3 + 2] = z / l
  }
  return t.done(0.85, 1.1)
}

export const T_PINE = 0
export const T_OAK = 1
export const T_BIRCH = 2
export const T_PALM = 3
export const T_SAGUARO = 4
export const T_DEAD = 5
export const T_SNOWPINE = 6
export const T_BUSH = 7
export const T_DRYBUSH = 8
export const T_AGAVE = 9
export const T_ROCK = 10
export const T_ROCK2 = 11
/** Autumn: a red oak and a golden birch. Spring: a tree in blossom. The savanna's flat-topped tree. */
export const T_MAPLE = 12
export const T_GOLD = 13
export const T_BLOSSOM = 14
export const T_ACACIA = 15
/** Dark jungle: a giant, its understorey tree, and ferns. */
export const T_JUNGLE = 16
export const T_UNDER = 17
export const T_FERN = 18
/** Two more real rocks: T_ROCK and T_ROCK2 stand for these at every other place (see pickRock). */
export const T_ROCK3 = 19
export const T_ROCK4 = 20

/** Which of the real rocks stands at a place where the world puts a rock of `kind`: a fixed choice per place. */
export function pickRock(kind: number, h: number): number {
  if (kind === T_ROCK) return h & 1 ? T_ROCK3 : T_ROCK
  if (kind === T_ROCK2) return h & 1 ? T_ROCK4 : T_ROCK2
  return kind
}

let cache: Template[][] | null = null

/** Templates by [lod][kind]; lod 0 is the near mesh, 1 the far one. */
export function templates(): Template[][] {
  if (cache) return cache
  const make = (lod: number): Template[] => [
    pine(lod, false), broadleaf(lod, 0), broadleaf(lod, 1), palm(lod), saguaro(lod), deadTree(), pine(lod, true),
    bush(0), bush(1), bush(2), realRock(0, lod), realRock(2, lod),
    broadleaf(lod, 0, [[222, 96, 34], [150, 40, 26]]), broadleaf(lod, 1, [[240, 190, 52], [196, 122, 30]]),
    broadleaf(lod, 0, [[250, 196, 214], [220, 128, 164]]), acacia(lod),
    jungleTree(lod), broadleaf(lod, 0, [[28, 66, 28], [10, 30, 12]]), fern(),
    realRock(1, lod), realRock(3, lod),
  ]
  cache = [make(0), make(1)]
  return cache
}
