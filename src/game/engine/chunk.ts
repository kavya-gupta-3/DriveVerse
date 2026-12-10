/**
 * Builds everything in one 128 m tile of the world: the terrain mesh, the
 * road surface, buildings and street furniture, plants, water, and the simple
 * shapes cars collide with. Pure data in, typed arrays out — it runs in the
 * worker, and on the page only as a fallback.
 *
 * Positions are relative to the tile's north-west corner (y is absolute), so
 * the renderer can place tiles relative to the camera and stay precise any
 * distance from the origin.
 */
import {
  B_GARAGE, B_HOUSES, B_LOW, B_MID, B_PARK, B_PARKING, B_PLAZA, B_TOWER,
  CHUNK, CLS_STREET, CURB, MED_MIN, METRO_LINE, N_METRO, N_VILLAGE, RAIL_Y, SHOULDER, SINK, SUP_ADD, SUP_LAMP, SUP_NOSE, WATER, flyRise, hwAt, medAt, swAt,
  type Block, type Edge, type Layout, type NodeInfo, type Street,
} from './consts'
import { blockAt, streetDistance } from './city'
import { newFields, WorldGen, type Sample } from './gen'
import { clamp01, hash2, lerp, Rng, rnd2, smooth } from './mathx'
import {
  MB, S_CONCRETE, S_DARK, S_FALLS, S_GLASS, S_LAMP, S_LAWN, S_METAL, S_NEON, S_PARKING, S_PAVE, S_PLAIN, S_ROOF, S_SHOP, S_TILES, S_WINDOWS,
  T_ACACIA, T_AGAVE, T_BIRCH, T_BLOSSOM, T_BUSH, T_DEAD, T_DRYBUSH, T_FERN, T_GOLD, T_JUNGLE, T_MAPLE, T_OAK, T_PALM, T_PINE, T_UNDER, T_ROCK, T_ROCK2, T_SAGUARO, T_SNOWPINE,
  pickRock, templates, type MeshOut,
} from './mesh'
import { noise2 } from './noise'
import { DESERT_DEAD, IMP_STRIDE, KIND_LOOKS, LOOKS } from './impostors'
import { buildHouse, pickStyle, styleSize, type Climate } from './houses'

/**
 * Bytes per terrain vertex: position (3 x f32), normal and ground kind (4 x i8), colour (4 x u8), then what the
 * next coarser level shows at this point, for the shader to blend toward as the tile nears that level's range:
 * its height minus this one (f32), its normal and woodland weight x 100 (4 x i8), its ground-kind weights (4 x u8),
 * its colour (4 x u8).
 */
export const T_STRIDE = 36
/** Floats per tree in ChunkData.trees: x, y, z (tile-local), yaw, scale, look, shade, and dy (the coarser level's ground minus this one's there). */
export const TREE_REC = 8
/** Terrain grid step (m) and the flat band added under roads at each level of detail. */
export const LOD_STEP = [4, 8, 16, 32]
export const LOD_WIDEN = [0, 5, 13, 28]
/** Plant classes on a card (the shader fades each its own way): wild trees, small wild plants, plants of a town. */
export const PC_TREE = 0
export const PC_SMALL = 1
export const PC_TOWN = 2
export const R_STRIDE = 36
const SNOW_LINE = 232

export interface ChunkData {
  cx: number
  cz: number
  lod: number
  terrain: MeshOut
  road: MeshOut | null
  struct: MeshOut | null
  /** Plants that keep their built shapes everywhere: palms, cacti, ferns, rocks... */
  veg: MeshOut | null
  /** The built shapes of the plants that have impostors: drawn only while the impostors are not (Low, or still loading). */
  vegI: MeshOut | null
  /** One card per impostor plant (engine/impostors.ts; IMP_STRIDE bytes a corner, 4 corners each): the wild trees first, by rank. */
  imp: MeshOut | null
  /** How many of the cards are wild trees (the first ones). */
  impTrees: number
  /** How many of those have a rank under k/32, k = 0..32. */
  impRanks: Uint16Array
  /** The same plants as 3D trees: TREE_REC floats each (x, y, z tile-local, yaw, scale, look, shade, dy). */
  trees: Float32Array
  /** x, z, depth per vertex; the surface is at WATER. */
  water: { vtx: Float32Array; idx: Uint16Array } | null
  /** x, z, radius, y0, y1 — trunks, posts, rocks. */
  circles: Float32Array
  /** centre x, centre z, half x, half z, cos, sin, y0, y1 — walls. */
  boxes: Float32Array
  /** x, y, z of each street-lamp bulb. */
  lamps: Float32Array
  /** x, y, z, lens x, lens z, group, seed of each signal head. */
  signals: Float32Array
  /** x, y, z, yaw, seed of each parked car. */
  parked: Float32Array
  /**
   * Stretches of elevated metro in this tile: axis (0 runs north-south, 1 east-west), the fixed
   * coordinate (x or z), the start and end along it (world z or x), and the height of the rails.
   * The renderer runs the trains along them.
   */
  rails: Float32Array
  minY: number
  maxY: number
}

/* ---------------------------------------------------------------------- */
/* Ground colour                                                          */
/* ---------------------------------------------------------------------- */

const col = new Float32Array(3)
/** The colour groundColor() last made (sRGB 0..255), for other builders (engine/horizon.ts). */
export function groundRGB(): Float32Array {
  return col
}
const FIELD_COLS = [
  [204, 178, 96], [92, 142, 58], [124, 98, 74], [212, 196, 70], [150, 164, 80], [108, 150, 66],
]

/** Fills `col` (sRGB 0..255) and returns the detail kind: 0 grass, 1 sand, 2 rock, 3 snow, 4 dirt, 5 woodland floor. */
export function groundColor(o: Sample, slope: number, x: number, z: number, seed: number): number {
  const n1 = noise2(x / 61, z / 61, seed)
  const n2 = noise2(x / 14.3, z / 14.3, seed + 5)
  const v = clamp01(0.5 + 0.55 * n1 + 0.2 * n2)
  let kind = 0
  // Plains, with farmland where the ground is level.
  let pr = lerp(92, 134, v)
  let pg = lerp(136, 154, v)
  let pb = lerp(50, 68, v)
  if (o.p > 0.001) {
    // Savanna: the grass dries to gold. Blossom valley: a fresher green, strewn with petals.
    const sv = o.sv / o.p
    const bl = o.bl / o.p
    if (sv > 0.01) {
      pr = lerp(pr, lerp(172, 198, v), sv)
      pg = lerp(pg, lerp(142, 166, v), sv)
      pb = lerp(pb, lerp(66, 88, v), sv)
    }
    if (bl > 0.01) {
      const petal = clamp01((noise2(x / 9.7, z / 9.7, seed + 17) - 0.05) * 4)
      pr = lerp(pr, lerp(lerp(96, 122, v), 232, petal * 0.5), bl)
      pg = lerp(pg, lerp(lerp(158, 172, v), 150, petal * 0.5), bl)
      pb = lerp(pb, lerp(lerp(64, 80, v), 176, petal * 0.5), bl)
    }
  }
  if (o.p > 0.7 && slope < 0.13 && o.flat === 0 && o.rd > 9 && o.h > 1.6) {
    const fx = Math.floor(x / 84)
    const fz = Math.floor(z / 128)
    const fh = hash2(fx, fz, seed + 99)
    if ((fh & 7) < 5 && noise2(fx / 3.1, fz / 3.1, seed + 3) > -0.1) {
      const c = FIELD_COLS[(fh >>> 3) % FIELD_COLS.length]
      const k = (o.p - 0.7) / 0.3
      const tone = 0.92 + 0.12 * n2
      pr = lerp(pr, c[0] * tone, k)
      pg = lerp(pg, c[1] * tone, k)
      pb = lerp(pb, c[2] * tone, k)
    }
  }
  // The forest floor, under fallen leaves where the woods have turned.
  const au = o.f > 0.001 ? o.au / o.f : 0
  const jg = o.f > 0.001 ? o.jg / o.f : 0
  // ...and in the jungle a dark, wet floor of moss and rotting leaves.
  const fr = lerp(lerp(lerp(50, 76, v), lerp(134, 166, v), au), lerp(17, 26, v), jg)
  const fg = lerp(lerp(lerp(84, 110, v), lerp(92, 116, v), au), lerp(29, 40, v), jg)
  const fb = lerp(lerp(lerp(38, 50, v), lerp(46, 58, v), au), lerp(13, 18, v), jg)
  let r = o.p * pr + o.f * fr + o.d * lerp(204, 228, v) + o.s * lerp(228, 242, v)
  let g = o.p * pg + o.f * fg + o.d * lerp(170, 196, v) + o.s * lerp(234, 245, v)
  let b = o.p * pb + o.f * fb + o.d * lerp(118, 144, v) + o.s * lerp(242, 250, v)
  // The woods' floor: leaf litter where the real textures are on, grass in the procedural look.
  if (o.f > 0.5) kind = 5
  if (o.d > 0.5) kind = 1
  if (o.s > 0.5) kind = 3
  // Rock on steep ground; red in the desert, grey elsewhere.
  const rocky = clamp01(smooth(0.42, 0.85, slope) + o.mtn * smooth(0.25, 0.6, slope) * 0.8)
  if (rocky > 0.01) {
    const t = 0.86 + 0.2 * n2
    const rr = lerp(126, 180, o.d) * t
    const rg = lerp(122, 118, o.d) * t
    const rb = lerp(116, 84, o.d) * t
    r = lerp(r, rr, rocky)
    g = lerp(g, rg, rocky)
    b = lerp(b, rb, rocky)
    if (rocky > 0.5) kind = 2
  }
  // Alpine: grass thins to scree, then snow.
  if (o.mtn > 0.05) {
    const high = smooth(110, 190, o.h) * o.mtn * (1 - rocky)
    r = lerp(r, 132, high * 0.7)
    g = lerp(g, 128, high * 0.7)
    b = lerp(b, 112, high * 0.7)
    const snow = smooth(SNOW_LINE - 26, SNOW_LINE + 10, o.h + 30 * n1) * (1 - smooth(0.7, 1.15, slope))
    if (snow > 0) {
      r = lerp(r, 238, snow)
      g = lerp(g, 242, snow)
      b = lerp(b, 248, snow)
      if (snow > 0.5) kind = 3
    }
  }
  // Shores and lake beds.
  if (o.lake > 0.02 || o.h < 1.2) {
    const beach = (1 - smooth(1.0, 2.6, o.h)) * (1 - o.s)
    r = lerp(r, 208, beach)
    g = lerp(g, 192, beach)
    b = lerp(b, 150, beach)
    if (beach > 0.5) kind = 1
    if (o.h < 0) {
      const deep = smooth(0, -8, o.h)
      r = lerp(r, 62, deep)
      g = lerp(g, 84, deep)
      b = lerp(b, 78, deep)
    }
  }
  // Packed earth round towns and a gravel verge beside roads.
  if (o.flat > 0 && o.mt > 0.5) {
    // A metropolis is paved from wall to wall: the alleys along its seams too.
    r = lerp(r, 128, 0.9)
    g = lerp(g, 130, 0.9)
    b = lerp(b, 134, 0.9)
    kind = 2
  } else if (o.flat > 0) {
    r = lerp(r, 150, 0.72)
    g = lerp(g, 142, 0.72)
    b = lerp(b, 124, 0.72)
    kind = 4
  } else if (o.rd < 5 && o.s < 0.6) {
    const k = (1 - clamp01(o.rd / 5)) * 0.7
    r = lerp(r, 140, k)
    g = lerp(g, 128, k)
    b = lerp(b, 108, k)
    if (k > 0.4) kind = 4
  }
  col[0] = r
  col[1] = g
  col[2] = b
  return kind
}

/* ---------------------------------------------------------------------- */
/* Road vertex buffer                                                     */
/* ---------------------------------------------------------------------- */

class RB {
  buf = new ArrayBuffer(512 * R_STRIDE)
  f = new Float32Array(this.buf)
  s = new Int8Array(this.buf)
  b = new Uint8Array(this.buf)
  idx: number[] = []
  nv = 0
  private cap = 512

  /** `len` is the street length (0 on open road); `jf` flags a junction at each end. */
  v(x: number, y: number, z: number, u: number, w: number, len: number, jf: number, ny: number, cls: number, r: number, g: number, bl: number, flags: number): number {
    if (this.nv >= this.cap) {
      this.cap *= 2
      const nb = new ArrayBuffer(this.cap * R_STRIDE)
      new Uint8Array(nb).set(this.b)
      this.buf = nb
      this.f = new Float32Array(nb)
      this.s = new Int8Array(nb)
      this.b = new Uint8Array(nb)
    }
    const i = this.nv++
    const fo = i * 9
    const f = this.f
    f[fo] = x
    f[fo + 1] = y
    f[fo + 2] = z
    f[fo + 3] = u
    f[fo + 4] = w
    f[fo + 5] = len
    f[fo + 6] = jf
    const bo = i * R_STRIDE + 28
    this.s[bo] = 0
    this.s[bo + 1] = Math.round(ny * 127)
    this.s[bo + 2] = 0
    this.s[bo + 3] = cls
    this.b[bo + 4] = r
    this.b[bo + 5] = g
    this.b[bo + 6] = bl
    this.b[bo + 7] = flags
    return i
  }

  quad(a: number, b: number, c: number, d: number): void {
    // Wound to face up.
    const f = this.f
    const ux = f[b * 9] - f[a * 9]
    const uz = f[b * 9 + 2] - f[a * 9 + 2]
    const vx = f[d * 9] - f[a * 9]
    const vz = f[d * 9 + 2] - f[a * 9 + 2]
    if (uz * vx - ux * vz >= 0) this.idx.push(a, b, c, a, c, d)
    else this.idx.push(a, c, b, a, d, c)
  }

  finish(): MeshOut | null {
    if (this.idx.length === 0) return null
    return { vtx: this.buf.slice(0, this.nv * R_STRIDE), idx: this.nv > 65535 ? Uint32Array.from(this.idx) : Uint16Array.from(this.idx), nv: this.nv }
  }
}

/* ---------------------------------------------------------------------- */
/* Impostor cards                                                         */
/* ---------------------------------------------------------------------- */

const TAU = Math.PI * 2

/**
 * Cards for the impostor plants: four corners each, all at the plant's foot; the shader stands them up. Kept in
 * order of how far off they still show: the wild trees first by rank (the renderer draws only as many of them as a
 * far tile needs), then the small plants and a town's plants, which show only near.
 */
class CB {
  private readonly items: number[] = []
  maxY = -Infinity
  /** How many of the cards are wild trees (they come first). */
  trees = 0
  /** How many wild trees have a rank under k/32, for k = 0..32 (the renderer draws exactly those a far tile needs). */
  readonly rankTable = new Uint16Array(33)

  /** `rank` 0..1 orders the plants for thinning with distance; `dy` is the coarser level's ground minus this one's. */
  add(x: number, y: number, z: number, look: number, yaw: number, scale: number, tr: number, tg: number, tb: number, rank: number, dy: number, cls: number): void {
    this.items.push(x, y, z, look, yaw, scale, tr, tg, tb, rank, dy, cls)
    const top = y + LOOKS[look].h * scale * 1.1
    if (top > this.maxY) this.maxY = top
  }

  finish(): MeshOut | null {
    const N = 12
    const n = this.items.length / N
    if (n === 0) return null
    const order = Array.from({ length: n }, (_, i) => i)
    const it = this.items
    // Trees by rank, then the rest by rank.
    order.sort((a, b) => (it[a * N + 11] > 0 ? 1 : 0) - (it[b * N + 11] > 0 ? 1 : 0) || it[a * N + 9] - it[b * N + 9])
    const nv = n * 4
    const buf = new ArrayBuffer(nv * IMP_STRIDE)
    const f = new Float32Array(buf)
    const b = new Uint8Array(buf)
    const t = (v: number): number => Math.max(0, Math.min(255, Math.round((v / 1.25) * 255)))
    let trees = 0
    for (let q = 0; q < n; q++) {
      const o = order[q] * N
      const look = it[o + 3]
      const yaw = it[o + 4]
      const scale = it[o + 5]
      const lt = LOOKS[look].tint
      const yb = Math.round(((((yaw % TAU) + TAU) % TAU) / TAU) * 256) & 255
      const sc = Math.max(1, Math.min(255, Math.round((scale / 4) * 255)))
      if (it[o + 11] === PC_TREE) trees++
      for (let c = 0; c < 4; c++) {
        const i = q * 4 + c
        f[i * 6] = it[o]
        f[i * 6 + 1] = it[o + 1]
        f[i * 6 + 2] = it[o + 2]
        const bo = i * IMP_STRIDE + 12
        b[bo] = c & 1
        b[bo + 1] = c >> 1
        b[bo + 2] = look
        b[bo + 3] = yb
        b[bo + 4] = t(it[o + 6] * lt[0])
        b[bo + 5] = t(it[o + 7] * lt[1])
        b[bo + 6] = t(it[o + 8] * lt[2])
        b[bo + 7] = sc
        b[bo + 8] = Math.round(Math.max(0, Math.min(1, it[o + 9])) * 255)
        b[bo + 9] = Math.max(0, Math.min(255, Math.round(it[o + 10] * 4) + 128))
        b[bo + 10] = it[o + 11]
        b[bo + 11] = 0
      }
    }
    this.trees = trees
    for (let q = 0; q < n; q++) {
      const o = order[q] * N
      if (it[o + 11] !== PC_TREE) continue
      const k = Math.min(32, Math.floor(Math.max(0, Math.min(1, it[o + 9])) * 32) + 1)
      for (let m = k; m <= 32; m++) this.rankTable[m]++
    }
    const idx = nv > 65535 ? new Uint32Array(n * 6) : new Uint16Array(n * 6)
    for (let q = 0; q < n; q++) {
      const v = q * 4
      idx.set([v, v + 1, v + 3, v, v + 3, v + 2], q * 6)
    }
    return { vtx: buf, idx, nv }
  }
}

/* ---------------------------------------------------------------------- */
/* Palettes                                                               */
/* ---------------------------------------------------------------------- */

const WALLS = [
  [198, 190, 174], [180, 172, 160], [206, 198, 186], [162, 152, 142], [176, 112, 90],
  [150, 92, 76], [212, 204, 188], [136, 144, 152], [224, 216, 198], [170, 178, 182],
]
const GLASS = [[92, 124, 156], [74, 116, 126], [112, 130, 146], [64, 90, 118], [126, 116, 100], [88, 136, 146]]
const AWNING = [[178, 62, 54], [52, 104, 150], [58, 132, 92], [214, 166, 60], [124, 72, 138]]

const PAVE = [176, 172, 164]
const CONC = [158, 156, 150]
const POLE = [62, 64, 68]

/* ---------------------------------------------------------------------- */
/* The builder                                                            */
/* ---------------------------------------------------------------------- */

export interface BuildOptions {
  /** 0..1 — how much of the vegetation to keep. */
  veg: number
  /** The renderer draws impostor cards: the built shapes of those plants (vegI) are not needed. */
  cards?: boolean
}

/** One level's terrain grid over a tile: heights with a one-sample apron, and per vertex colour, ground kind and normal. */
interface Grid {
  n: number
  step: number
  W: number
  hs: Float32Array
  col: Uint8Array
  kind: Uint8Array
  nrm: Float32Array
}

/** Samples a tile's terrain at one level (its step and road widening), as that level's tile would. */
function terrainGrid(g: WorldGen, ox: number, oz: number, step: number, widen: number, seed: number, S: Sample): Grid {
  const n = CHUNK / step
  const W = n + 3
  const hs = new Float32Array(W * W)
  const fl = new Float32Array((n + 1) * (n + 1) * 13)
  for (let gz = -1; gz <= n + 1; gz++) {
    for (let gx = -1; gx <= n + 1; gx++) {
      g.sample(ox + gx * step, oz + gz * step, widen, S)
      hs[(gz + 1) * W + gx + 1] = S.h
      if (gx >= 0 && gx <= n && gz >= 0 && gz <= n) {
        const o = (gz * (n + 1) + gx) * 13
        fl[o] = S.p
        fl[o + 1] = S.f
        fl[o + 2] = S.d
        fl[o + 3] = S.s
        fl[o + 4] = S.mtn
        fl[o + 5] = S.lake
        fl[o + 6] = S.rd
        fl[o + 7] = S.flat
        fl[o + 8] = S.a
        fl[o + 9] = S.sv
        fl[o + 10] = S.bl
        fl[o + 11] = S.au
        fl[o + 12] = S.jg + 2 * (S.mt > 0.5 ? 1 : 0)
      }
    }
  }
  const nv = (n + 1) * (n + 1)
  const cols = new Uint8Array(nv * 3)
  const kind = new Uint8Array(nv)
  const nrm = new Float32Array(nv * 3)
  for (let gz = 0; gz <= n; gz++) {
    for (let gx = 0; gx <= n; gx++) {
      const i = gz * (n + 1) + gx
      const hi = (gz + 1) * W + gx + 1
      const h = hs[hi]
      const dx = (hs[hi + 1] - hs[hi - 1]) / (2 * step)
      const dz = (hs[hi + W] - hs[hi - W]) / (2 * step)
      const slope = Math.sqrt(dx * dx + dz * dz)
      const o = i * 13
      S.p = fl[o]
      S.f = fl[o + 1]
      S.d = fl[o + 2]
      S.s = fl[o + 3]
      S.mtn = fl[o + 4]
      S.lake = fl[o + 5]
      S.rd = fl[o + 6]
      S.flat = fl[o + 7]
      S.sv = fl[o + 9]
      S.bl = fl[o + 10]
      S.au = fl[o + 11]
      S.mt = fl[o + 12] >= 2 ? 1 : 0
      S.jg = fl[o + 12] - 2 * S.mt
      S.h = h
      kind[i] = groundColor(S, slope, ox + gx * step, oz + gz * step, seed)
      cols[i * 3] = col[0]
      cols[i * 3 + 1] = col[1]
      cols[i * 3 + 2] = col[2]
      const l = 1 / Math.sqrt(dx * dx + dz * dz + 1)
      nrm[i * 3] = -dx * l
      nrm[i * 3 + 1] = l
      nrm[i * 3 + 2] = -dz * l
    }
  }
  return { n, step, W, hs, col: cols, kind, nrm }
}

/** Height of a grid's drawn surface at tile-local (x, z), with the terrain mesh's own triangle split. */
function surfaceAt(G: Grid, x: number, z: number): number {
  const n = G.n
  let ix = Math.floor(x / G.step)
  let iz = Math.floor(z / G.step)
  ix = ix < 0 ? 0 : ix > n - 1 ? n - 1 : ix
  iz = iz < 0 ? 0 : iz > n - 1 ? n - 1 : iz
  const fx = Math.max(0, Math.min(1, x / G.step - ix))
  const fz = Math.max(0, Math.min(1, z / G.step - iz))
  const W = G.W
  const A = G.hs[(iz + 1) * W + ix + 1]
  const B = G.hs[(iz + 1) * W + ix + 2]
  const C = G.hs[(iz + 2) * W + ix + 1]
  const D = G.hs[(iz + 2) * W + ix + 2]
  return fz > fx ? A + (D - C) * fx + (C - A) * fz : A + (B - A) * fx + (D - B) * fz
}

export function buildChunk(g: WorldGen, cx: number, cz: number, lod: number, opt: BuildOptions): ChunkData {
  const ox = cx * CHUNK
  const oz = cz * CHUNK
  const seed = g.seed
  const S: Sample = newFields()
  const step = LOD_STEP[lod]
  const n = CHUNK / step
  const widen = LOD_WIDEN[lod]
  let minY = Infinity
  let maxY = -Infinity

  /* ---- terrain ------------------------------------------------------- */
  // This level's grid, and the next coarser level's as that level's tile would sample it: each vertex carries what
  // the coarser tile shows at its place (a vertex the coarser grid also has: its own values; one between two of its
  // vertices: their mean, as its triangles interpolate), so the shader can blend into it before the swap.
  const fine = terrainGrid(g, ox, oz, step, widen, seed, S)
  const coarse = lod < 3 ? terrainGrid(g, ox, oz, step * 2, LOD_WIDEN[lod + 1], seed, S) : null
  const hs = fine.hs
  const W = fine.W
  const skirt = n * 4
  const tnv = (n + 1) * (n + 1) + (n + 1) * 4
  const tbuf = new ArrayBuffer(tnv * T_STRIDE)
  const tf = new Float32Array(tbuf)
  const ts = new Int8Array(tbuf)
  const tb = new Uint8Array(tbuf)
  const tidx = new Uint16Array(n * n * 6 + skirt * 6)
  let anyWater = false
  const cv = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
  /** Adds `w` of coarse vertex (I, J) into cv: height, normal (3), colour (3), kind weights (4), woodland. */
  const addC = (I: number, J: number, w: number): void => {
    const C = coarse as Grid
    const i = J * (C.n + 1) + I
    cv[0] += w * C.hs[(J + 1) * C.W + I + 1]
    cv[1] += w * C.nrm[i * 3]
    cv[2] += w * C.nrm[i * 3 + 1]
    cv[3] += w * C.nrm[i * 3 + 2]
    cv[4] += w * C.col[i * 3]
    cv[5] += w * C.col[i * 3 + 1]
    cv[6] += w * C.col[i * 3 + 2]
    const k = C.kind[i]
    if (k < 4) cv[7 + k] += w
    if (k === 5) cv[11] += w
  }
  for (let gz = 0; gz <= n; gz++) {
    for (let gx = 0; gx <= n; gx++) {
      const i = gz * (n + 1) + gx
      const h = hs[(gz + 1) * W + gx + 1]
      const bo = i * T_STRIDE
      tf[i * 9] = gx * step
      tf[i * 9 + 1] = h
      tf[i * 9 + 2] = gz * step
      ts[bo + 12] = Math.round(fine.nrm[i * 3] * 127)
      ts[bo + 13] = Math.round(fine.nrm[i * 3 + 1] * 127)
      ts[bo + 14] = Math.round(fine.nrm[i * 3 + 2] * 127)
      ts[bo + 15] = fine.kind[i]
      tb[bo + 16] = fine.col[i * 3]
      tb[bo + 17] = fine.col[i * 3 + 1]
      tb[bo + 18] = fine.col[i * 3 + 2]
      tb[bo + 19] = 255
      for (let q = 0; q < 12; q++) cv[q] = 0
      if (coarse) {
        const ex = (gx & 1) === 0
        const ez = (gz & 1) === 0
        const I = gx >> 1
        const J = gz >> 1
        if (ex && ez) addC(I, J, 1)
        else if (!ex && ez) {
          addC(I, J, 0.5)
          addC(I + 1, J, 0.5)
        } else if (ex && !ez) {
          addC(I, J, 0.5)
          addC(I, J + 1, 0.5)
        } else {
          // The middle of a coarse quad lies on its a-d diagonal (the split is a-c-d / a-d-b).
          addC(I, J, 0.5)
          addC(I + 1, J + 1, 0.5)
        }
      } else {
        // The coarsest level blends into nothing: its "coarser" self is itself.
        cv[0] = h
        cv[1] = fine.nrm[i * 3]
        cv[2] = fine.nrm[i * 3 + 1]
        cv[3] = fine.nrm[i * 3 + 2]
        cv[4] = fine.col[i * 3]
        cv[5] = fine.col[i * 3 + 1]
        cv[6] = fine.col[i * 3 + 2]
        const k = fine.kind[i]
        if (k < 4) cv[7 + k] = 1
        if (k === 5) cv[11] = 1
      }
      tf[i * 9 + 5] = cv[0] - h
      const nl = 1 / (Math.hypot(cv[1], cv[2], cv[3]) || 1)
      ts[bo + 24] = Math.round(cv[1] * nl * 127)
      ts[bo + 25] = Math.round(cv[2] * nl * 127)
      ts[bo + 26] = Math.round(cv[3] * nl * 127)
      ts[bo + 27] = Math.round(cv[11] * 100)
      tb[bo + 28] = Math.round(cv[7] * 255)
      tb[bo + 29] = Math.round(cv[8] * 255)
      tb[bo + 30] = Math.round(cv[9] * 255)
      tb[bo + 31] = Math.round(cv[10] * 255)
      tb[bo + 32] = Math.round(cv[4])
      tb[bo + 33] = Math.round(cv[5])
      tb[bo + 34] = Math.round(cv[6])
      tb[bo + 35] = 255
      const lo = Math.min(h, cv[0])
      const hi2 = Math.max(h, cv[0])
      if (lo < minY) minY = lo
      if (hi2 > maxY) maxY = hi2
      if (h < WATER + 0.4) anyWater = true
    }
  }
  let ti = 0
  for (let gz = 0; gz < n; gz++) {
    for (let gx = 0; gx < n; gx++) {
      const a = gz * (n + 1) + gx
      const b = a + 1
      const c = a + n + 1
      const d = c + 1
      tidx[ti++] = a
      tidx[ti++] = c
      tidx[ti++] = d
      tidx[ti++] = a
      tidx[ti++] = d
      tidx[ti++] = b
    }
  }
  // Skirts hide the seams between tiles of different detail.
  let sv = (n + 1) * (n + 1)
  const drop = step * 0.5 + 1.2
  const copy = (src: number): number => {
    const d = sv++
    tf[d * 9] = tf[src * 9]
    tf[d * 9 + 1] = tf[src * 9 + 1] - drop
    tf[d * 9 + 2] = tf[src * 9 + 2]
    for (let q = 12; q < T_STRIDE; q++) tb[d * T_STRIDE + q] = tb[src * T_STRIDE + q]
    return d
  }
  for (let side = 0; side < 4; side++) {
    let prevTop = -1
    let prevLow = -1
    for (let q = 0; q <= n; q++) {
      const top = side === 0 ? q : side === 1 ? n * (n + 1) + q : side === 2 ? q * (n + 1) : q * (n + 1) + n
      const low = copy(top)
      if (prevTop >= 0) {
        tidx[ti++] = prevTop
        tidx[ti++] = top
        tidx[ti++] = low
        tidx[ti++] = prevTop
        tidx[ti++] = low
        tidx[ti++] = prevLow
      }
      prevTop = top
      prevLow = low
    }
  }

  /* ---- shared collectors -------------------------------------------- */
  const rb = new RB()
  const ms = new MB(1024, 2048)
  const mv = new MB(2048, 4096)
  const mvI = new MB(2048, 4096)
  const cards = new CB()
  const trees: number[] = []
  // Set while the wild plants of a desert are placed: its dead trees are quiver trees.
  let dryHere = false
  const circles: number[] = []
  const boxes: number[] = []
  const lamps: number[] = []
  const signals: number[] = []
  const rails: number[] = []
  const parked: number[] = []
  const inChunk = (x: number, z: number): boolean => x >= ox && x < ox + CHUNK && z >= oz && z < oz + CHUNK
  // The built plants' near shapes on the finest level only (a crossfade covers the change at a swap).
  const tpl = templates()[lod === 0 ? 0 : 1]
  const tplNear = templates()[0]
  /** Ground under a wild plant as this tile draws it, and the coarser level's ground there minus it. */
  let plantDy = 0
  const onGround = (x: number, z: number, sink: number): number => {
    const sf = surfaceAt(fine, x - ox, z - oz)
    plantDy = coarse ? surfaceAt(coarse, x - ox, z - oz) - sf : 0
    return sf - sink
  }
  /** The rank (0..1) and class of the next plant planted: set by the wild-plant loops, a town's plants are class PC_TOWN. */
  let plantRank = 0.5
  let plantCls = PC_TOWN
  const addBox = (x0: number, z0: number, x1: number, z1: number, y0: number, y1: number): void => {
    boxes.push((x0 + x1) / 2, (z0 + z1) / 2, (x1 - x0) / 2, (z1 - z0) / 2, 1, 0, y0, y1)
  }
  /** Plants one template (world position) and its trunk collider. */
  const plant = (kind: number, x: number, y: number, z: number, scale: number, yaw: number, tr: number, tg: number, tbn: number, near = false): void => {
    if (kind === T_ROCK || kind === T_ROCK2) kind = pickRock(kind, hash2(Math.floor(x * 4), Math.floor(z * 4), seed + 313))
    const t = (near ? tplNear : tpl)[kind]
    // Plants with a real model get a card, and keep their built shape for when the cards are not drawn.
    const looks = KIND_LOOKS[kind]
    const look = kind === T_DEAD && dryHere ? DESERT_DEAD : looks ? looks[(hash2(Math.floor(x * 8), Math.floor(z * 8), seed + 977) >>> 0) % looks.length] : -1
    const dy = plantDy
    plantDy = 0
    if (look >= 0) {
      if (!opt.cards) mvI.stamp(t, x - ox, y, z - oz, scale, scale, yaw, tr, tg, tbn)
      // A town's plants each get their own rank, so they thin out one by one rather than all at once.
      const rank = plantCls === PC_TOWN ? (hash2(Math.floor(x * 8), Math.floor(z * 8), seed + 31) & 1023) / 1024 : plantRank
      cards.add(x - ox, y, z - oz, look, yaw, scale, tr, tg, tbn, rank, dy, plantCls)
      trees.push(x - ox, y, z - oz, yaw, scale, look, tr, dy)
    } else mv.stamp(t, x - ox, y, z - oz, scale, scale, yaw, tr, tg, tbn)
    if (t.radius > 0) circles.push(x, z, t.radius * scale, y - 0.5, y + t.height * scale)
  }

  /* ---- open roads ---------------------------------------------------- */
  const cr = g.roadsNear(cx, cz)
  for (let q = 0; q < cr.edges.length; q++) {
    const e = cr.edges[q]
    let prevK = -2
    let p0 = 0
    for (let k = cr.k0[q]; k < cr.k1[q]; k++) {
      const mx = (e.px[k] + e.px[k + 1]) / 2
      const mz = (e.pz[k] + e.pz[k + 1]) / 2
      if (!inChunk(mx, mz)) continue
      // A super highway's segments each have slices of their own, so the paint knows a turning gap by its segment.
      const gf = e.gap ? e.gap[k] : 0
      const a0 = prevK === k - 1 && !e.gap ? p0 : roadSlice(g, rb, e, k, ox, oz, seed, S, gf)
      const a1 = roadSlice(g, rb, e, k + 1, ox, oz, seed, S, gf)
      rb.quad(a0, a0 + 1, a1 + 1, a1)
      rb.quad(a0 + 1, a0 + 2, a1 + 2, a1 + 1)
      rb.quad(a0 + 2, a0 + 3, a1 + 3, a1 + 2)
      prevK = k
      p0 = a1
      if (e.deck[k] || e.deck[k + 1]) bridgePiece(ms, e, k, ox, oz, boxes, circles, g)
      if (e.sw) {
        // The median: kerbed and planted near, its lamps on every tile (lighter far off), its trees on all but the
        // farthest, all in the look of the land it runs through.
        g.sample(mx, mz, 0, S)
        S.rd = 9
        groundColor(S, 0, mx, mz, seed)
        const look = supLook(S)
        if (lod < 2) medianPiece(ms, e, k, ox, oz, look, circles, boxes)
        superFurniture(ms, e, k, ox, oz, lod, look, seed, lamps, circles, plant)
      }
    }
  }

  /* ---- nodes: streets, junctions, blocks ---------------------------- */
  for (let q = 0; q < cr.nodes.length; q++) {
    const nd = cr.nodes[q]
    if (nd.x + nd.R < ox || nd.x - nd.R > ox + CHUNK || nd.z + nd.R < oz || nd.z - nd.R > oz + CHUNK) continue
    const L = g.layout(nd.i, nd.j)
    const H = nd.h
    const lx = nd.x - ox
    const lz = nd.z - oz
    for (const s of L.streets) {
      const mid = (s.a + s.b) / 2
      const wx = nd.x + (s.axis === 0 ? mid : s.c)
      const wz = nd.z + (s.axis === 0 ? s.c : mid)
      if (s.fly > 0) flyMesh(rb, ms, s, nd.x, nd.z, ox, oz, H, boxes, inChunk, g.roadScale, s.med > 0 ? supPhase(g, nd, s) : NaN)
      else if (inChunk(wx, wz)) streetMesh(rb, s.axis, s.c, s.a, s.b, s.hw, s.cls, s.ja >= 0, s.jb >= 0, s.lit, lx, lz, H, g.roadScale, s.med > 0 ? supPhase(g, nd, s) : NaN)
      // A super highway running on through: its median, lamps and planting carry on along the street.
      if (s.med > 0) superStreet(g, ms, L, nd, s, ox, oz, lod, seed, S, inChunk(wx, wz), inChunk, lamps, circles, boxes, plant)
      if (s.lit && lod < 2) {
        const len = s.b - s.a
        let m = 0
        for (let t = 14; t < len - 8; t += 30, m++) {
          const side = m % 2 === 0 ? 1 : -1
          const lat = side * (s.hw + 0.8)
          const u = s.axis === 0 ? s.a + t : s.c - lat
          const v = s.axis === 0 ? s.c + lat : s.a + t
          if (!inChunk(nd.x + u, nd.z + v)) continue
          // Nothing stands on the flyover's footprint or in the gap under its deck.
          const fs = L.fly
          if (fs && Math.abs(u - fs.c) < fs.hw + 1.5 && v > fs.a && v < fs.b) continue
          const raised = blockAt(L, u, v)?.raised ? CURB : -SINK
          const dxn = s.axis === 0 ? 0 : side
          const dzn = s.axis === 0 ? -side : 0
          lampPost(ms, lx + u, lz + v, H + raised, dxn, dzn)
          lamps.push(nd.x + u + dxn * 1.5, H + raised + 6.0, nd.z + v + dzn * 1.5)
          circles.push(nd.x + u, nd.z + v, 0.13, H - 1, H + 6.2)
        }
      }
      // Kerbside parking on the quiet streets.
      // Near and middle tiles carry them, so they are drawn from well before the player reaches them.
      if (s.cls === CLS_STREET && lod <= 1 && nd.kind >= 2) {
        const len = s.b - s.a
        const rs = new Rng(hash2(s.id, 71, hash2(nd.i, nd.j, seed)))
        for (let side = -1; side <= 1; side += 2) {
          for (let t = 12; t < len - 12; t += 6.4) {
            if (!rs.chance(0.2)) continue
            const lat = side * (s.hw - 1.15)
            const u = s.axis === 0 ? s.a + t : s.c - lat
            const v = s.axis === 0 ? s.c + lat : s.a + t
            if (!inChunk(nd.x + u, nd.z + v)) continue
            // Parked facing either way; the game turns them to suit the side of the road.
            const yaw = s.axis === 0 ? (side > 0 ? -Math.PI / 2 : Math.PI / 2) : side > 0 ? Math.PI : 0
            parked.push(nd.x + u, H, nd.z + v, yaw, rs.int(65535))
          }
        }
      }
    }
    if (nd.kind === N_METRO) {
      for (let line = 0; line < 2; line++) {
        // Carry on into the next square when it is part of the metropolis too; otherwise stop short with buffers.
        const lo = line === 0 ? g.kind(nd.i, nd.j - 1) === N_METRO : g.kind(nd.i - 1, nd.j) === N_METRO
        const hi = line === 0 ? g.kind(nd.i, nd.j + 1) === N_METRO : g.kind(nd.i + 1, nd.j) === N_METRO
        viaduct(ms, nd.x, nd.z, ox, oz, H, nd.R, L.pitch, line, lo, hi, lod, inChunk, circles, rails)
      }
    }
    for (const j of L.junctions) {
      if (!inChunk(nd.x + j.u, nd.z + j.v)) continue
      const x0 = lx + j.u - j.hx
      const x1 = lx + j.u + j.hx
      const z0 = lz + j.v - j.hz
      const z1 = lz + j.v + j.hz
      // Lit where its streets are: at night the lamps up each street spill onto the crossing too.
      // (and where a super highway runs through, its lamps stand either side of the crossing)
      const jl = j.st.some((k) => k >= 0 && (L.streets[k]?.lit || (L.streets[k]?.med ?? 0) > 0)) ? 1 : 0
      const a = rb.v(x0, H, z1, -j.hx, j.hz, 0, 0, 1, 4, 150, 142, 124, jl)
      const b = rb.v(x1, H, z1, j.hx, j.hz, 0, 0, 1, 4, 150, 142, 124, jl)
      const c = rb.v(x1, H, z0, j.hx, -j.hz, 0, 0, 1, 4, 150, 142, 124, jl)
      const d = rb.v(x0, H, z0, -j.hx, -j.hz, 0, 0, 1, 4, 150, 142, 124, jl)
      rb.quad(a, b, c, d)
      // A verge all round; streets and pavements cover it where they meet the junction.
      const lo = H - SINK - 0.05
      const so = SHOULDER
      const a2 = rb.v(x0 - so, lo, z1 + so, -j.hx, j.hz, 0, 0, 1, 4, 150, 142, 124, 4)
      const b2 = rb.v(x1 + so, lo, z1 + so, j.hx, j.hz, 0, 0, 1, 4, 150, 142, 124, 4)
      const c2 = rb.v(x1 + so, lo, z0 - so, j.hx, -j.hz, 0, 0, 1, 4, 150, 142, 124, 4)
      const d2 = rb.v(x0 - so, lo, z0 - so, -j.hx, -j.hz, 0, 0, 1, 4, 150, 142, 124, 4)
      rb.quad(a2, b2, b, a)
      rb.quad(b2, c2, c, b)
      rb.quad(c2, d2, d, c)
      rb.quad(d2, a2, a, d)
      if (j.signal && lod < 2) {
        for (let sx = -1; sx <= 1; sx += 2) {
          for (let sz = -1; sz <= 1; sz += 2) {
            const u = j.u + sx * (j.hx + 0.9)
            const v = j.v + sz * (j.hz + 0.9)
            const base = H + (blockAt(L, u, v)?.raised ? CURB : -SINK)
            const ns = j.st[sz < 0 ? 2 : 0] >= 0
            const ew = j.st[sx > 0 ? 3 : 1] >= 0
            if (!ns && !ew) continue
            ms.cyl(lx + u, lz + v, base, base + 5.4, 0.09, 0.08, 5, S_METAL, POLE[0], POLE[1], POLE[2])
            circles.push(nd.x + u, nd.z + v, 0.12, H - 1, H + 5.4)
            if (ns) {
              ms.obox(lx + u, lz + v + -sz * 0.24, 0.2, 0.16, 1, 0, base + 4.1, base + 5.3, S_DARK, 30, 30, 32)
              signals.push(nd.x + u, base + 4.7, nd.z + v - sz * 0.42, 0, -sz, 0, j.seed & 0xffff)
            }
            if (ew) {
              ms.obox(lx + u - sx * 0.24, lz + v, 0.16, 0.2, 1, 0, base + 4.1, base + 5.3, S_DARK, 30, 30, 32)
              signals.push(nd.x + u - sx * 0.42, base + 4.7, nd.z + v, -sx, 0, 1, j.seed & 0xffff)
            }
          }
        }
      }
    }
    // The houses here lean toward the climate and toward this place's own few styles.
    g.sample(nd.x, nd.z, 0, S)
    const climate: Climate = {
      dry: S.d,
      snow: S.s > 0.5 || S.h > SNOW_LINE - 14 ? 1 : S.s,
      flavour: ((hash2(nd.i, nd.j, seed + 7123) >>> 0) % 1000) / 1000,
    }
    for (const b of L.blocks) {
      const bx = nd.x + (b.u0 + b.u1) / 2
      const bz = nd.z + (b.v0 + b.v1) / 2
      if (!inChunk(bx, bz)) continue
      blockMesh(ms, L, b, lx, lz, nd.x, nd.z, H, lod, { boxes, circles, lamps, parked, plant, addBox, climate })
    }
  }

  /* ---- wild vegetation ---------------------------------------------- */
  // The same plants on every level of detail (each with a rank the renderer thins them by, with distance, so they
  // never appear or vanish in blocks as tiles change level); small plants only on the two finest levels, where the
  // renderer fades them out by distance well before that level ends.
  if (opt.veg > 0) {
    const keep = opt.veg
    const cell = 7.1
    const cnt = Math.floor(CHUNK / cell)
    for (let gz = 0; gz < cnt; gz++) {
      for (let gx = 0; gx < cnt; gx++) {
        const hsh = hash2(cx * 64 + gx, cz * 64 + gz, seed + 4242)
        const r0 = (hsh & 1023) / 1024
        if (r0 > keep) continue
        const x = ox + (gx + ((hsh >>> 10) & 255) / 255) * cell
        const z = oz + (gz + ((hsh >>> 18) & 255) / 255) * cell
        g.sample(x, z, 0, S)
        if (S.h < 0.9 || S.rd < 7.5) continue
        const pick = ((hsh >>> 26) & 63) / 64
        // How wooded is it here?
        const grove = noise2(x / 190, z / 190, seed + 61)
        // Open plains keep their trees in groves; the savanna stands them alone, far apart; blossom valleys are orchards.
        const savanna = S.sv > 0.5 * S.p
        const blossom = !savanna && S.bl > 0.5 * S.p
        const open = savanna ? 0.075 : blossom ? (grove > 0.05 ? 0.55 : 0.1) : grove > 0.32 ? 0.42 : 0.02
        // The jungle fills every gap; other woods leave clearings.
        let dens = (0.9 + 0.25 * S.jg) * S.f + S.p * open + 0.028 * S.d + S.s * (grove > 0.1 ? 0.2 : 0.03)
        const up = S.h - S.road
        if (S.mtn > 0.05) dens = lerp(dens, up > 150 ? 0 : up > 90 ? 0.12 : 0.5, S.mtn)
        if (S.lake > 0.02 && S.h < 2.4) dens = S.d > 0.3 ? 0.3 : 0.03
        const r1 = rnd2(gx + cx * 131, gz + cz * 137, seed + 5)
        if (r1 > dens) continue
        if (S.flat > 0) {
          // On a node's flat ground: keep clear of streets and off the blocks.
          const nd = g.nodeAt(x, z)
          const u = x - nd.x
          const v = z - nd.z
          if (Math.abs(u) <= nd.R && Math.abs(v) <= nd.R) {
            const L = g.layout(nd.i, nd.j)
            if (blockAt(L, u, v) || streetDistance(L, u, v) < 7) continue
          }
        }
        const hx2 = g.terrain(x + 2, z, 0)
        const hz2 = g.terrain(x, z + 2, 0)
        if (Math.hypot(hx2 - S.h, hz2 - S.h) > 1.7) continue
        const yaw = pick * 6.283
        const sc = 0.72 + 0.62 * (((hsh >>> 4) & 255) / 255)
        const shade = 0.86 + 0.26 * (((hsh >>> 14) & 255) / 255)
        let kind: number
        const snowy = S.s > 0.5 || S.h > SNOW_LINE - 14
        if (S.d > 0.5) {
          if (S.lake > 0.02 && S.h < 3) kind = T_PALM
          else kind = pick < 0.32 ? T_SAGUARO : pick < 0.7 ? T_DRYBUSH : pick < 0.86 ? T_AGAVE : pick < 0.94 ? T_DEAD : T_ROCK
        } else if (snowy) kind = pick < 0.86 ? T_SNOWPINE : T_DEAD
        else if (S.mtn > 0.4) kind = pick < 0.84 ? T_PINE : T_ROCK2
        else if (S.f > 0.4) {
          if (S.jg > 0.5 * S.f) kind = pick < 0.56 ? T_JUNGLE : pick < 0.86 ? T_UNDER : pick < 0.93 ? T_PALM : T_FERN
          else if (S.au > 0.5 * S.f) kind = pick < 0.16 ? T_PINE : pick < 0.6 ? T_MAPLE : pick < 0.9 ? T_GOLD : T_OAK
          else kind = pick < 0.46 + 0.3 * S.s ? T_PINE : pick < 0.86 ? T_OAK : T_BIRCH
        } else if (savanna) kind = pick < 0.72 ? T_ACACIA : pick < 0.92 ? T_DRYBUSH : T_ROCK
        else if (blossom) kind = pick < 0.78 ? T_BLOSSOM : pick < 0.9 ? T_BIRCH : T_BUSH
        else kind = pick < 0.66 ? T_OAK : pick < 0.86 ? T_BIRCH : T_BUSH
        const small = kind === T_DRYBUSH || kind === T_AGAVE || kind === T_BUSH || kind === T_FERN
        if (lod > 1 && small) continue
        // Plants without a card keep their built shapes: rocks only near (they are small and costly), the tall ones
        // (palms, cacti, dead trees) thinned on the coarser levels as before; the swap's crossfade covers the change.
        const built = !KIND_LOOKS[kind] && !(kind === T_DEAD && S.d > 0.5)
        if (built && (kind === T_ROCK || kind === T_ROCK2 ? lod > 1 : r0 / keep > (lod <= 1 ? 1 : lod === 2 ? 0.42 : 0.2))) continue
        dryHere = S.d > 0.5
        plantRank = r0 / keep
        plantCls = small ? PC_SMALL : PC_TREE
        const gy = onGround(x, z, 0.12)
        plant(kind, x, gy, z, sc, yaw, shade, shade, shade)
        plantCls = PC_TOWN
        dryHere = false
      }
    }
    // Undergrowth and boulders on a coarser grid, on the two finest levels.
    if (lod <= 1) {
      const cell2 = 12.8
      for (let gz = 0; gz < 10; gz++) {
        for (let gx = 0; gx < 10; gx++) {
          const hsh = hash2(cx * 32 + gx, cz * 32 + gz, seed + 9191)
          if ((hsh & 255) > 70 * opt.veg) continue
          const x = ox + (gx + ((hsh >>> 8) & 255) / 255) * cell2
          const z = oz + (gz + ((hsh >>> 16) & 255) / 255) * cell2
          g.sample(x, z, 0, S)
          if (S.h < 1 || S.rd < 4 || S.flat > 0) continue
          const pick = ((hsh >>> 24) & 255) / 255
          const rockish = S.mtn * 0.7 + S.d * 0.35 + 0.08
          const sc = 0.6 + pick * 1.3
          plantRank = ((hsh >>> 4) & 255) / 255
          plantCls = PC_SMALL
          const gy = onGround(x, z, 0.1)
          if (pick < rockish) {
            // Boulders (built shapes, costly) only on the finest level; the undergrowth's bushes are cards on both.
            if (lod > 0) {
              plantCls = PC_TOWN
              continue
            }
            const tint = S.d > 0.5 ? 1.12 : 1
            plant(pick < rockish * 0.5 ? T_ROCK : T_ROCK2, x, gy, z, sc * (S.mtn > 0.4 ? 1.5 : 1), pick * 40, tint, tint * (S.d > 0.5 ? 0.82 : 1), tint * (S.d > 0.5 ? 0.66 : 1))
          } else if (S.s < 0.5) {
            plant(S.jg > 0.5 * S.f ? T_FERN : S.d > 0.5 || S.sv > 0.5 * S.p ? T_DRYBUSH : T_BUSH, x, gy, z, sc, pick * 40, 1, 1, 1)
          }
          plantCls = PC_TOWN
        }
      }
    }
  }

  /* ---- waterfalls ---------------------------------------------------- */
  // In gorge country water comes off the highland and down the canyon walls. Each tile offers three places;
  // one that lies on a wall becomes a fall: climb the slope to the rim, then follow it down to the river.
  if (lod < 3) {
    const lift = lod === 0 ? 0.45 : lod === 1 ? 1.4 : 2.8
    const pts: number[] = []
    for (let c = 0; c < 3; c++) {
      const hsh = hash2(cx * 4 + c, cz, seed + 7717)
      let x = ox + 12 + ((hsh & 1023) / 1023) * (CHUNK - 24)
      let z = oz + 12 + (((hsh >>> 10) & 1023) / 1023) * (CHUNK - 24)
      g.sample(x, z, 0, S)
      if (S.gz < 0.6 || S.cv < 0.3 || S.cv > 0.8 || S.rd < 16 || S.flat > 0 || S.h < 3) continue
      for (let i = 0; i < 18; i++) {
        const gx = g.terrain(x + 2, z, 0) - g.terrain(x - 2, z, 0)
        const gzz = g.terrain(x, z + 2, 0) - g.terrain(x, z - 2, 0)
        const gl = Math.hypot(gx, gzz)
        if (gl < 0.5) break
        x += (gx / gl) * 4
        z += (gzz / gl) * 4
        g.sample(x, z, 0, S)
        if (S.cv < 0.05 || S.rd < 14) break
      }
      pts.length = 0
      let wet = false
      for (let i = 0; i < 70; i++) {
        const h = g.terrain(x, z, 0)
        pts.push(x, h, z)
        if (h < 0.3) {
          wet = true
          break
        }
        const gx = g.terrain(x + 2, z, 0) - g.terrain(x - 2, z, 0)
        const gzz = g.terrain(x, z + 2, 0) - g.terrain(x, z - 2, 0)
        const gl = Math.hypot(gx, gzz)
        if (gl < 0.1) break
        x -= (gx / gl) * 4
        z -= (gzz / gl) * 4
      }
      const np = pts.length / 3
      if (!wet || np < 5) continue
      const wide = 2.6 + 2.2 * (((hsh >>> 20) & 255) / 255)
      let run = 0
      // The two banks of the ribbon at each point, square to the way the water is going.
      let lx = 0
      let lz = 0
      let rx = 0
      let rz = 0
      for (let i = 0; i < np; i++) {
        const a = Math.max(0, i - 1) * 3
        const b = Math.min(np - 1, i + 1) * 3
        let dx = pts[b] - pts[a]
        let dz = pts[b + 2] - pts[a + 2]
        const dl = Math.hypot(dx, dz) || 1
        dx /= dl
        dz /= dl
        const w = wide * (0.55 + 0.45 * Math.min(1, i / 3))
        const px = pts[i * 3] - ox
        const py = pts[i * 3 + 1] + lift
        const pz = pts[i * 3 + 2] - oz
        const nlx = px + dz * w
        const nlz = pz - dx * w
        const nrx = px - dz * w
        const nrz = pz + dx * w
        if (i > 0) {
          const qy = pts[(i - 1) * 3 + 1] + lift
          const seg = Math.hypot(4, qy - py)
          const sl = (qy - py) / 4
          const nl = Math.hypot(sl, 1)
          ms.face(lx, qy, lz, rx, qy, rz, nrx, py, nrz, nlx, py, nlz, (dx * sl) / nl, 1 / nl, (dz * sl) / nl, 0, run, 2 * w, run + seg, S_FALLS, 222, 236, 246, 255)
          run += seg
        }
        lx = nlx
        lz = nlz
        rx = nrx
        rz = nrz
      }
      // White water spreading on the river where it lands.
      const ex = pts[(np - 1) * 3] - ox
      const ez = pts[(np - 1) * 3 + 2] - oz
      const a = wide + 4
      ms.face(ex - a, 0.2, ez + a, ex + a, 0.2, ez + a, ex + a, 0.2, ez - a, ex - a, 0.2, ez - a, 0, 1, 0, 0, run, 2 * a, run + 2 * a, S_FALLS, 222, 236, 246, 255)
    }
  }

  /* ---- water --------------------------------------------------------- */
  let water: ChunkData['water'] = null
  if (anyWater) {
    const ws = step > 16 ? step : 16
    const wn = CHUNK / ws
    const wv = new Float32Array((wn + 1) * (wn + 1) * 3)
    const ratio = ws / step
    for (let gz = 0; gz <= wn; gz++) {
      for (let gx = 0; gx <= wn; gx++) {
        const i = (gz * (wn + 1) + gx) * 3
        wv[i] = gx * ws
        wv[i + 1] = gz * ws
        wv[i + 2] = WATER - hs[(gz * ratio + 1) * W + gx * ratio + 1]
      }
    }
    const wi: number[] = []
    for (let gz = 0; gz < wn; gz++) {
      for (let gx = 0; gx < wn; gx++) {
        const a = gz * (wn + 1) + gx
        const b = a + 1
        const c = a + wn + 1
        const d = c + 1
        if (Math.max(wv[a * 3 + 2], wv[b * 3 + 2], wv[c * 3 + 2], wv[d * 3 + 2]) < -1.5) continue
        wi.push(a, c, d, a, d, b)
      }
    }
    if (wi.length) water = { vtx: wv, idx: Uint16Array.from(wi) }
  }

  if (ms.minY < minY) minY = ms.minY
  if (ms.maxY > maxY) maxY = ms.maxY
  if (mv.maxY > maxY) maxY = mv.maxY
  if (mvI.maxY > maxY) maxY = mvI.maxY
  if (cards.maxY > maxY) maxY = cards.maxY
  return {
    cx,
    cz,
    lod,
    terrain: { vtx: tbuf, idx: tidx, nv: tnv },
    road: rb.finish(),
    struct: ms.finish(),
    veg: mv.finish(),
    vegI: mvI.finish(),
    imp: cards.finish(),
    impTrees: cards.trees,
    impRanks: cards.rankTable,
    trees: Float32Array.from(trees),
    water,
    circles: Float32Array.from(circles),
    boxes: Float32Array.from(boxes),
    lamps: Float32Array.from(lamps),
    signals: Float32Array.from(signals),
    parked: Float32Array.from(parked),
    rails: Float32Array.from(rails),
    minY,
    maxY,
  }
}

/* ---------------------------------------------------------------------- */
/* Road pieces                                                            */
/* ---------------------------------------------------------------------- */

/** Four vertices across an open road at sample k; returns the first index. `gap` marks a super highway's turning gap. */
function roadSlice(g: WorldGen, rb: RB, e: Edge, k: number, ox: number, oz: number, seed: number, S: Sample, gap = 0): number {
  const rx = -e.tz[k]
  const rz = e.tx[k]
  const x = e.px[k] - ox
  const z = e.pz[k] - oz
  const y = e.ph[k]
  const a = k > 0 ? k - 1 : k
  const b = k < e.n - 1 ? k + 1 : k
  const grade = (e.ph[b] - e.ph[a]) / ((b - a) * e.step || 1)
  const ny = 1 / Math.sqrt(1 + grade * grade)
  const deck = e.deck[k] === 1
  // A super highway is wider by its median and a third lane; the paint is told how far it has widened.
  const sw = e.sw ? e.sw[k] : 0
  const hw = e.hw + SUP_ADD * e.rs * sw
  const out = deck ? hw : hw + SHOULDER
  const yo = deck ? y : y - SINK - 0.05
  // (along the road the count starts at the lamp phase, so the paint's lamp pools fall under the lamps)
  const v = k * e.step + e.lp
  const flags = deck ? 2 : 0
  g.sample(e.px[k] + rx * (hw + 4), e.pz[k] + rz * (hw + 4), 0, S)
  S.rd = 9
  groundColor(S, 0, e.px[k], e.pz[k], seed)
  const r = col[0]
  const gg = col[1]
  const bl = col[2]
  // The paint is laid out for roads of the usual width: in a world of wider roads it is spread to match.
  const us = 1 / g.roadScale
  // (told as minus how far it has widened: a street's slot holds its length, which must never read as a super highway)
  const first = rb.v(x - rx * out, yo, z - rz * out, -out * us, v, -sw, gap, ny, e.cls, r, gg, bl, flags)
  rb.v(x - rx * hw, y, z - rz * hw, -hw * us, v, -sw, gap, ny, e.cls, r, gg, bl, flags)
  rb.v(x + rx * hw, y, z + rz * hw, hw * us, v, -sw, gap, ny, e.cls, r, gg, bl, flags)
  rb.v(x + rx * out, yo, z + rz * out, out * us, v, -sw, gap, ny, e.cls, r, gg, bl, flags)
  return first
}

/** Is a super highway's median open for turning within `margin` metres of `a` along it? */
function gapNear(e: Edge, a: number, margin: number): boolean {
  const gap = e.gap
  if (!gap) return false
  const k0 = Math.max(0, Math.floor((a - margin) / e.step))
  const k1 = Math.min(e.n - 2, Math.floor((a + margin) / e.step))
  for (let k = k0; k <= k1; k++) if (gap[k]) return true
  return false
}

const KERB = [178, 176, 168]

/* A super highway's look, from the land it runs through: what grows on its median and the paint of its lamp posts. */
const SV_PARK = 0
const SV_FOREST = 1
const SV_BLOSSOM = 2
const SV_AUTUMN = 3
const SV_DESERT = 4
const SV_SAVANNA = 5
const SV_SNOW = 6
const SV_JUNGLE = 7
/** Mountains and gorge country: a concrete median with a concrete crash barrier down it, nothing planted. */
const SV_ROCK = 8
const SUP_POLE = [POLE, [64, 72, 66], [104, 108, 112], [82, 68, 56], [190, 172, 134], [134, 114, 82], [44, 48, 56], [42, 60, 48], [134, 138, 142]]

/** Which look a super highway takes where the land is S: the same reading of the land as the HUD's biome name. */
function supLook(S: Sample): number {
  if (S.s > 0.5 || S.h > SNOW_LINE - 14) return SV_SNOW
  if (S.mtn > 0.5 || S.gz > 0.5) return SV_ROCK
  let best = S.p - S.sv - S.bl
  let look = SV_PARK
  const take = (w: number, l: number): void => {
    if (w > best) {
      best = w
      look = l
    }
  }
  take(S.sv, SV_SAVANNA)
  take(S.bl, SV_BLOSSOM)
  take(S.d, SV_DESERT)
  take(S.s, SV_SNOW)
  take(S.f - S.jg - S.au, SV_FOREST)
  take(S.jg, SV_JUNGLE)
  take(S.au, SV_AUTUMN)
  return look
}

/** One end of a straight piece of median: its middle (tile-local x and z, y the road there), its right-hand unit vector, half its width. */
interface MedEnd {
  x: number
  y: number
  z: number
  rx: number
  rz: number
  m: number
}
const ME0: MedEnd = { x: 0, y: 0, z: 0, rx: 0, rz: 0, m: 0 }
const ME1: MedEnd = { x: 0, y: 0, z: 0, rx: 0, rz: 0, m: 0 }

/**
 * A straight piece of a super highway's median from end p to end q (a0 and a1: metres along, for the texture): a kerb
 * up each side and the top, planted in the land's colour (`col`, from groundColor) or, in the mountains and on a
 * bridge, concrete with a concrete crash barrier down the middle. A square end with a marker post where cap0 / cap1.
 */
function medianSeg(
  ms: MB | null, p: MedEnd, q: MedEnd, a0: number, a1: number, look: number, hard: boolean, cap0: boolean, cap1: boolean,
  ox: number, oz: number, circles: number[], boxes: number[], inC?: (x: number, z: number) => boolean,
): void {
  const i0 = Math.max(0, p.m - 0.25)
  const i1 = Math.max(0, q.m - 0.25)
  const y0 = p.y + 0.012
  const y1 = q.y + 0.012
  const dx = q.x - p.x
  const dz = q.z - p.z
  const len = Math.hypot(dx, dz) || 1
  const tx = dx / len
  const tz = dz / len
  // the top: lawn a shade darker than the land beside it (the lawn's shading brightens), snow, sand, or concrete
  let mat = S_LAWN
  let r = col[0] * 0.74
  let gg = col[1] * 0.74
  let bl = col[2] * 0.74
  if (hard) {
    mat = S_CONCRETE
    r = CONC[0] * 0.92
    gg = CONC[1] * 0.92
    bl = CONC[2] * 0.92
  } else if (look === SV_SNOW) {
    r = 206
    gg = 212
    bl = 222
  } else if (look === SV_DESERT) {
    r = col[0] * 0.9
    gg = col[1] * 0.86
    bl = col[2] * 0.8
  } else if (look === SV_SAVANNA) {
    r = lerp(col[0], 150, 0.35) * 0.8
    gg = lerp(col[1], 126, 0.35) * 0.8
    bl = lerp(col[2], 66, 0.35) * 0.8
  }
  if (ms) {
    ms.face(
      p.x - p.rx * i0, y0 + CURB, p.z - p.rz * i0, q.x - q.rx * i1, y1 + CURB, q.z - q.rz * i1,
      q.x + q.rx * i1, y1 + CURB, q.z + q.rz * i1, p.x + p.rx * i0, y0 + CURB, p.z + p.rz * i0,
      0, 1, 0, a0, -i0, a1, i0, mat, r, gg, bl, 255,
    )
  }
  // the kerbs, sloped a little
  for (let s = -1; s <= 1 && ms; s += 2) {
    ms.face(
      p.x + s * p.rx * p.m, y0, p.z + s * p.rz * p.m, q.x + s * q.rx * q.m, y1, q.z + s * q.rz * q.m,
      q.x + s * q.rx * i1, y1 + CURB, q.z + s * q.rz * i1, p.x + s * p.rx * i0, y0 + CURB, p.z + s * p.rz * i0,
      s * p.rx * 0.54, 0.84, s * p.rz * 0.54, a0, 0, a1, 0.3, S_CONCRETE, KERB[0], KERB[1], KERB[2], 255,
    )
  }
  // a square end facing a crossing or a turning gap, with a marker post on its nose
  for (let e = 0; e < 2; e++) {
    if (!(e === 0 ? cap0 : cap1)) continue
    const o = e === 0 ? p : q
    const i = e === 0 ? i0 : i1
    const y = e === 0 ? y0 : y1
    const dir = e === 0 ? -1 : 1
    if (o.m < MED_MIN) continue
    const bx = o.x - dir * tx * 0.7
    const bz = o.z - dir * tz * 0.7
    if (ms) {
      ms.face(
        o.x - o.rx * o.m, y, o.z - o.rz * o.m, o.x + o.rx * o.m, y, o.z + o.rz * o.m, o.x + o.rx * i, y + CURB, o.z + o.rz * i, o.x - o.rx * i, y + CURB, o.z - o.rz * i,
        dir * tx, 0, dir * tz, 0, 0, 2 * o.m, CURB, S_CONCRETE, KERB[0], KERB[1], KERB[2], 255,
      )
      bollard(ms, bx, bz, y + CURB)
    }
    if (!inC || inC(bx + ox, bz + oz)) circles.push(bx + ox, bz + oz, 0.14, y - 0.5, y + CURB + 1)
  }
  if (!hard || p.m < 0.8 || q.m < 0.8) return
  // The crash barrier: a concrete safety barrier (wide foot, sloped faces, narrow top), stopped short of a square end.
  const s0 = cap0 ? 1.4 : 0
  const s1 = len - (cap1 ? 1.4 : 0)
  if (s1 - s0 < 0.5) return
  const bx0 = p.x + tx * s0
  const bz0 = p.z + tz * s0
  const bx1 = p.x + tx * s1
  const bz1 = p.z + tz * s1
  const b0 = y0 + CURB + (y1 - y0) * (s0 / len)
  const b1 = y0 + CURB + (y1 - y0) * (s1 / len)
  const rx = p.rx
  const rz = p.rz
  const H1 = 0.82
  // Its collider: whole, or where the caller owns only the part of the median in its own chunk (a street through a
  // town can run 300 m and more, and only the 3x3 chunks round a car are searched), in pieces each in one chunk.
  const pieces = inC ? Math.max(1, Math.ceil((s1 - s0) / 32)) : 1
  for (let k = 0; k < pieces; k++) {
    const sa = s0 + ((s1 - s0) * k) / pieces
    const sb = s0 + ((s1 - s0) * (k + 1)) / pieces
    const cx = p.x + (tx * (sa + sb)) / 2 + ox
    const cz = p.z + (tz * (sa + sb)) / 2 + oz
    if (inC && !inC(cx, cz)) continue
    const ya = y0 + CURB + (y1 - y0) * (sa / len)
    const yb = y0 + CURB + (y1 - y0) * (sb / len)
    boxes.push(cx, cz, (sb - sa) / 2, 0.3, tx, tz, Math.min(ya, yb) - 0.3, Math.max(ya, yb) + H1)
  }
  if (!ms) return
  const c = CONC
  for (let s = -1; s <= 1; s += 2) {
    // foot, then the steeper upper face
    ms.face(
      bx0 + s * rx * 0.3, b0, bz0 + s * rz * 0.3, bx1 + s * rx * 0.3, b1, bz1 + s * rz * 0.3,
      bx1 + s * rx * 0.2, b1 + 0.25, bz1 + s * rz * 0.2, bx0 + s * rx * 0.2, b0 + 0.25, bz0 + s * rz * 0.2,
      s * rx * 0.9, 0.42, s * rz * 0.9, s0, 0, s1, 0.25, S_CONCRETE, c[0], c[1], c[2], 255,
    )
    ms.face(
      bx0 + s * rx * 0.2, b0 + 0.25, bz0 + s * rz * 0.2, bx1 + s * rx * 0.2, b1 + 0.25, bz1 + s * rz * 0.2,
      bx1 + s * rx * 0.1, b1 + H1, bz1 + s * rz * 0.1, bx0 + s * rx * 0.1, b0 + H1, bz0 + s * rz * 0.1,
      s * rx * 0.98, 0.17, s * rz * 0.98, s0, 0.25, s1, H1, S_CONCRETE, c[0], c[1], c[2], 255,
    )
  }
  ms.face(
    bx0 - rx * 0.1, b0 + H1, bz0 - rz * 0.1, bx1 - rx * 0.1, b1 + H1, bz1 - rz * 0.1,
    bx1 + rx * 0.1, b1 + H1, bz1 + rz * 0.1, bx0 + rx * 0.1, b0 + H1, bz0 + rz * 0.1,
    0, 1, 0, s0, -0.1, s1, 0.1, S_CONCRETE, c[0] * 0.95, c[1] * 0.95, c[2] * 0.95, 255,
  )
  for (let e = 0; e < 2; e++) {
    if (!(e === 0 ? cap0 : cap1)) continue
    const ex = e === 0 ? bx0 : bx1
    const ez = e === 0 ? bz0 : bz1
    const eb = e === 0 ? b0 : b1
    const dir = e === 0 ? -1 : 1
    ms.face(
      ex - rx * 0.3, eb, ez - rz * 0.3, ex + rx * 0.3, eb, ez + rz * 0.3, ex + rx * 0.1, eb + H1, ez + rz * 0.1, ex - rx * 0.1, eb + H1, ez - rz * 0.1,
      dir * tx, 0, dir * tz, 0, 0, 0.6, H1, S_CONCRETE, c[0] * 0.9, c[1] * 0.9, c[2] * 0.9, 255,
    )
  }
}

/**
 * One segment of a super highway's median on the open road: square ends where it opens for turning round (it starts
 * and finishes in a point where the road widens and narrows). On a bridge it is concrete, with a crash barrier.
 */
function medianPiece(ms: MB, e: Edge, k: number, ox: number, oz: number, look: number, circles: number[], boxes: number[]): void {
  const gap = e.gap
  if (!gap || gap[k]) return
  let m0 = medAt(e, k, 0)
  let m1 = medAt(e, k + 1, 0)
  if (m0 < MED_MIN && m1 < MED_MIN) return
  if (m0 < MED_MIN) m0 = 0.04
  if (m1 < MED_MIN) m1 = 0.04
  ME0.x = e.px[k] - ox
  ME0.z = e.pz[k] - oz
  ME0.y = e.ph[k]
  ME0.rx = -e.tz[k]
  ME0.rz = e.tx[k]
  ME0.m = m0
  ME1.x = e.px[k + 1] - ox
  ME1.z = e.pz[k + 1] - oz
  ME1.y = e.ph[k + 1]
  ME1.rx = -e.tz[k + 1]
  ME1.rz = e.tx[k + 1]
  ME1.m = m1
  const a0 = k * e.step + e.lp
  const hard = look === SV_ROCK || e.deck[k] === 1 || e.deck[k + 1] === 1
  const cap0 = k > 0 && gap[k - 1] === 1 && m0 >= MED_MIN
  const cap1 = k + 1 < e.n - 1 && gap[k + 1] === 1 && m1 >= MED_MIN
  medianSeg(ms, ME0, ME1, a0, a0 + e.step, look, hard, cap0, cap1, ox, oz, circles, boxes)
}

/** A striped marker post where a median ends. */
function bollard(ms: MB, x: number, z: number, base: number): void {
  ms.cyl(x, z, base, base + 0.42, 0.12, 0.12, 6, S_PLAIN, 232, 186, 28, 255, false)
  ms.cyl(x, z, base + 0.42, base + 0.6, 0.12, 0.12, 6, S_PLAIN, 30, 30, 32, 255, false)
  ms.cyl(x, z, base + 0.6, base + 0.95, 0.12, 0.1, 6, S_PLAIN, 232, 186, 28, 255)
  ms.cyl(x, z, base + 0.7, base + 0.84, 0.125, 0.125, 6, S_LAMP, 255, 120, 60, 255, false)
}

/** A snow pole: a tall thin stake banded red and white, to show the road's edge under snow. */
function snowPole(ms: MB, x: number, z: number, base: number): void {
  for (let b = 0; b < 4; b++) {
    const red = b % 2 === 1
    ms.cyl(x, z, base + b * 0.5, base + (b + 1) * 0.5, 0.035, 0.035, 4, S_PLAIN, red ? 200 : 236, red ? 34 : 236, red ? 30 : 232, 255, b === 3)
  }
}

type Planter = (kind: number, x: number, y: number, z: number, scale: number, yaw: number, tr: number, tg: number, tb: number, near?: boolean) => void

/**
 * What stands on a super highway's median at one of its slots, every SUP_LAMP / 4 metres (x, y, z world, y the
 * median's top; rx, rz to the right, tx, tz along; m half the median's width): a twin-armed lamp at slot 0, a tree at
 * slot 2 and low plants at 1 and 3, each to suit the land. Nothing grows on concrete or on a narrow median.
 */
function supItem(
  ms: MB, look: number, slot: number, x: number, y: number, z: number, rx: number, rz: number, tx: number, tz: number, m: number,
  lod: number, hard: boolean, seed: number, rs: number, ox: number, oz: number, lamps: number[], circles: number[], plant: Planter,
): void {
  if (slot === 0) {
    // Lamps show from far off, in a lighter build beyond the near tiles; their lights glow from as far at night.
    const reach = m + 0.8 * rs
    if (lod < 2) twinLamp(ms, x - ox, z - oz, y, rx, rz, tx, tz, reach, SUP_POLE[look])
    else twinLampFar(ms, x - ox, z - oz, y, rx, rz, tx, tz, reach, SUP_POLE[look])
    for (let s = -1; s <= 1; s += 2) lamps.push(x + s * rx * reach, y + 9.8, z + s * rz * reach)
    if (lod < 2) circles.push(x, z, 0.36, y - 1, y + 10.1)
    return
  }
  // (the farthest tiles carry the lamps only)
  if (lod >= 3 || hard || look === SV_ROCK || m < 1.6) return
  const hsh = hash2(Math.floor(x * 2), Math.floor(z * 2), seed + 4471)
  const r = (hsh & 255) / 256
  const pick = ((hsh >>> 8) & 255) / 256
  const yaw = (hsh & 1023) / 160
  const fit = Math.min(m / 3.2, 1)
  if (slot === 2) {
    // A tree midway between two lamps.
    let kind = pick < 0.4 ? T_OAK : pick < 0.7 ? T_MAPLE : T_BIRCH
    let sc = 0.62 + 0.18 * r
    if (look === SV_FOREST) kind = pick < 0.6 ? T_PINE : T_BIRCH
    else if (look === SV_BLOSSOM) kind = pick < 0.8 ? T_BLOSSOM : T_BIRCH
    else if (look === SV_AUTUMN) kind = pick < 0.5 ? T_MAPLE : T_GOLD
    else if (look === SV_DESERT) kind = pick < 0.75 ? T_PALM : T_SAGUARO
    else if (look === SV_SAVANNA) {
      kind = T_ACACIA
      sc = 0.5 + 0.15 * r
    } else if (look === SV_SNOW) kind = T_SNOWPINE
    else if (look === SV_JUNGLE) kind = pick < 0.5 ? T_JUNGLE : T_PALM
    plant(kind, x, y - 0.05, z, fit * sc, yaw, 1, 1, 1)
    return
  }
  if (lod >= 2) return
  const sc = 0.7 + 0.3 * r
  if (look === SV_DESERT) {
    if (slot === 1) plant(T_AGAVE, x, y - 0.05, z, 0.8 * sc, yaw, 1, 1, 1)
    else plant(pick < 0.5 ? T_DRYBUSH : T_ROCK, x, y - 0.05, z, pick < 0.5 ? sc : 0.35 * sc, yaw, 1, 1, 1)
  } else if (look === SV_SAVANNA) plant(T_DRYBUSH, x, y - 0.05, z, sc, yaw, 1, 1, 1)
  else if (look === SV_SNOW) {
    if (slot === 1) plant(T_SNOWPINE, x, y - 0.05, z, 0.3 * sc, yaw, 1, 1, 1)
  } else if (look === SV_JUNGLE) {
    // Thick with it: ferns either side of a broad-leaved plant.
    plant(T_UNDER, x, y - 0.05, z, sc, yaw, 1, 1, 1)
    const o = m * 0.5
    plant(T_FERN, x + rx * o, y - 0.05, z + rz * o, sc, yaw + 1.3, 1, 1, 1)
    plant(T_FERN, x - rx * o, y - 0.05, z - rz * o, sc, yaw + 2.6, 1, 1, 1)
  } else if (look === SV_FOREST && slot === 1) plant(T_FERN, x, y - 0.05, z, sc, yaw, 1, 1, 1)
  else plant(T_BUSH, x, y - 0.05, z, sc, yaw, 1, 1, 1)
}

/**
 * The lamps and plants on a super highway's median in segment k: a twin-armed lamp every SUP_LAMP metres where the
 * road is at full width, a tree midway between each two, and low plants between those, none in a turning gap. In
 * the snow, poles mark the road's edges.
 */
function superFurniture(
  ms: MB, e: Edge, k: number, ox: number, oz: number, lod: number, look: number, seed: number, lamps: number[], circles: number[], plant: Planter,
): void {
  const a0 = k * e.step
  const a1 = a0 + e.step
  const half = SUP_LAMP / 4
  const hard = e.deck[k] === 1 || e.deck[k + 1] === 1
  // (slots count from the lamp phase: the lamps stand where the road's paint puts their pools)
  for (let q = Math.ceil((a0 + e.lp) / half); q * half - e.lp < a1; q++) {
    const a = q * half - e.lp
    const t = (a - a0) / e.step
    const sw = swAt(e, k, t)
    const m = medAt(e, k, t)
    const slot = q & 3
    const x = e.px[k] + (e.px[k + 1] - e.px[k]) * t
    const z = e.pz[k] + (e.pz[k + 1] - e.pz[k]) * t
    const y = e.ph[k] + (e.ph[k + 1] - e.ph[k]) * t
    const rx = -e.tz[k]
    const rz = e.tx[k]
    if (look === SV_SNOW && !hard && lod < 2 && (slot & 1) === 0 && sw > 0.3) {
      const w = hwAt(e, k, t) + 0.75
      for (let s = -1; s <= 1; s += 2) snowPole(ms, x + s * rx * w - ox, z + s * rz * w - oz, y - 0.3)
    }
    if (slot === 0 ? sw < 0.86 : m < 1.6) continue
    if (gapNear(e, a, slot === 0 ? 2 : 5)) continue
    // (a place at the very end, where the road runs on through the node, is the node street's: it starts there)
    if ((e.thru & 2) !== 0 && a > e.len - 0.01) continue
    supItem(ms, look, slot, x, y + CURB, z, rx, rz, e.tx[k], e.tz[k], m, lod, hard, seed, e.rs, ox, oz, lamps, circles, plant)
  }
}

/**
 * Metres along a super highway at the start (end a) of one of a node's streets that carries it on: the count of the
 * open road it meets, carried on, so the lamps keep their spacing where the road enters the node.
 */
function supPhase(g: WorldGen, nd: NodeInfo, s: Street): number {
  // Inside a metropolis the count is the world's grid, so it runs on from square to square (they meet edge to edge,
  // with no road between); its streets to the open road take the road's count, and the first crossing in takes up
  // the difference.
  if (nd.kind === N_METRO && s.arm < 0) return (s.axis === 0 ? nd.x : nd.z) + s.a
  if (s.a <= -nd.R + 0.01) {
    // From the west (north) edge of the node: the road coming in ends here.
    const e = s.axis === 0 ? g.edge(nd.i - 1, nd.j, 0) : g.edge(nd.i, nd.j - 1, 1)
    return e ? e.lp + e.len : 0
  }
  if (s.b >= nd.R - 0.01) {
    // To the east (south) edge: the road going out starts there, at its own phase.
    const e = s.axis === 0 ? g.edge(nd.i, nd.j, 0) : g.edge(nd.i, nd.j, 1)
    return (e ? e.lp : 0) + s.a - nd.R
  }
  // Between two crossings of a town's main street: crossings at both ends, any count will do.
  return s.a
}

/**
 * A super highway carried on through a crossroads or a village along street s: its median, stopped short of the
 * crossing with a marker post, and its lamps and plants in step with the open road's. A lamp that would stand in the
 * crossing stands on the end of the median instead, by its pool of light.
 */
function superStreet(
  g: WorldGen, ms: MB, L: Layout, nd: NodeInfo, s: Street, ox: number, oz: number, lod: number, seed: number, S: Sample, own: boolean,
  inChunk: (x: number, z: number) => boolean, lamps: number[], circles: number[], boxes: number[], plant: Planter,
): void {
  const A = s.a + (s.ja >= 0 ? SUP_NOSE : 0)
  const B = s.b - (s.jb >= 0 ? SUP_NOSE : 0)
  if (B - A < 2) return
  const ax = s.axis === 0
  const tx = ax ? 1 : 0
  const tz = ax ? 0 : 1
  const rx = -tz
  const rz = tx
  const wx = (along: number): number => nd.x + (ax ? along : s.c)
  const wz = (along: number): number => nd.z + (ax ? s.c : along)
  const H = nd.h
  // (up on a metropolis flyover, the median climbs with the road)
  const Y = (along: number): number => H + flyRise(s, along)
  const vA = supPhase(g, nd, s)
  g.sample(wx((A + B) / 2), wz((A + B) / 2), 0, S)
  S.rd = 9
  groundColor(S, 0, wx((A + B) / 2), wz((A + B) / 2), seed)
  // In a metropolis a boulevard of lawn and trees, and on a flyover concrete with a crash barrier, like a bridge.
  const look = s.fly > 0 ? SV_ROCK : nd.kind === N_METRO ? SV_PARK : supLook(S)
  const hard = look === SV_ROCK
  if (nd.kind === N_METRO) {
    // (the ground there is paving: the lawn is the city parks' green, before the median's own shading)
    col[0] = 90 / 0.74
    col[1] = 132 / 0.74
    col[2] = 60 / 0.74
  }
  if (lod < 2) {
    const pieces = s.fly > 0 ? Math.max(1, Math.ceil((B - A) / 4)) : 1
    for (let k = 0; k < pieces; k++) {
      const pa = A + ((B - A) * k) / pieces
      const pb = A + ((B - A) * (k + 1)) / pieces
      ME0.x = wx(pa) - ox
      ME0.z = wz(pa) - oz
      ME0.y = Y(pa)
      ME0.rx = rx
      ME0.rz = rz
      ME0.m = s.med
      ME1.x = wx(pb) - ox
      ME1.z = wz(pb) - oz
      ME1.y = Y(pb)
      ME1.rx = rx
      ME1.rz = rz
      ME1.m = s.med
      // (drawn by the chunk that owns the street; its colliders go to the chunks they stand in)
      const c0 = k === 0 && s.ja >= 0
      const c1 = k === pieces - 1 && s.jb >= 0
      medianSeg(own ? ms : null, ME0, ME1, vA + pa - s.a, vA + pb - s.a, look, hard, c0, c1, ox, oz, circles, boxes, inChunk)
    }
  }
  // A metropolis avenue passes under the flyover in the middle of the square: nothing stands on its median there.
  const fs = L.fly
  const under = (along: number): boolean => fs !== null && fs !== s && ax && Math.abs(along - fs.c) < fs.hw + 3
  // The slots in reach of this street: past either end into a crossing too (a lamp there moves onto the median's end).
  const half = SUP_LAMP / 4
  const J = (j: number): number => (j < 0 ? 0 : 2 * (ax ? L.junctions[j].hx : L.junctions[j].hz) + SUP_NOSE + 1)
  const v0 = vA - J(s.ja)
  const v1 = vA + (s.b - s.a) + J(s.jb)
  // (where two super highways cross, the crossing is wide enough to hold two of this street's lamp places: only the
  // nearer moves onto the median's end)
  let movedA = false
  let movedB = false
  for (let q = Math.ceil(v0 / half); q * half < v1; q++) {
    let along = s.a + q * half - vA
    const slot = ((q % 4) + 4) % 4
    if (slot === 0) {
      // (only when the next lamp along stands at least half a spacing from the median's end; if it is nearer, that
      // one lights the crossing's edge and this one is left out)
      if (s.ja >= 0 && along < A + 0.6) {
        if (along < A + 0.6 - SUP_LAMP / 2 || movedA) continue
        along = A + 0.6
        movedA = true
      }
      if (s.jb >= 0 && along > B - 0.6) {
        if (along > B - 0.6 + SUP_LAMP / 2 || movedB) continue
        along = B - 0.6
        movedB = true
      }
      if (along < s.a || along > s.b) continue
    } else if (along < A + 5 || along > B - 5) continue
    if (under(along)) continue
    const x = wx(along)
    const z = wz(along)
    if (!inChunk(x, z)) continue
    if (look === SV_SNOW && lod < 2 && (slot & 1) === 0 && along > A + 3 && along < B - 3) {
      const w = s.hw + 0.75
      for (let sd = -1; sd <= 1; sd += 2) snowPole(ms, x + sd * rx * w - ox, z + sd * rz * w - oz, H - 0.3)
    }
    supItem(ms, look, slot, x, Y(along) + CURB, z, rx, rz, tx, tz, s.med, lod, hard, seed, nd.rs, ox, oz, lamps, circles, plant)
  }
}

/** The twin lamp as seen from hundreds of metres off: a square post, one bar for both arms, and the two lit heads. */
function twinLampFar(ms: MB, x: number, z: number, base: number, rx: number, rz: number, tx: number, tz: number, reach: number, pole: number[]): void {
  ms.obox(x, z, 0.13, 0.13, rx, rz, base - 0.2, base + 10.1, S_METAL, pole[0], pole[1], pole[2])
  ms.obox(x, z, reach, 0.06, rx, rz, base + 9.92, base + 10.08, S_METAL, pole[0], pole[1], pole[2])
  for (let s = -1; s <= 1; s += 2) {
    const hx = x + s * rx * reach
    const hz = z + s * rz * reach
    ms.obox(hx, hz, 0.5, 0.2, rx, rz, base + 9.82, base + 10.0, S_METAL, 78, 80, 84)
    const ux = rx * 0.42
    const uz = rz * 0.42
    const vx = tx * 0.15
    const vz = tz * 0.15
    ms.face(
      hx - ux - vx, base + 9.81, hz - uz - vz, hx + ux - vx, base + 9.81, hz + uz - vz,
      hx + ux + vx, base + 9.81, hz + uz + vz, hx - ux + vx, base + 9.81, hz - uz + vz,
      0, -1, 0, 0, 0, 1, 1, S_LAMP, 255, 226, 170, 255,
    )
  }
}

/** A tall lamp on the median with an arm and a head out over each carriageway, its post in the given paint. */
function twinLamp(ms: MB, x: number, z: number, base: number, rx: number, rz: number, tx: number, tz: number, reach: number, pole: number[]): void {
  ms.obox(x, z, 0.32, 0.32, rx, rz, base - 0.2, base + 0.55, S_CONCRETE, KERB[0] * 0.9, KERB[1] * 0.9, KERB[2] * 0.9)
  ms.cyl(x, z, base + 0.55, base + 10.1, 0.15, 0.09, 6, S_METAL, pole[0], pole[1], pole[2])
  for (let s = -1; s <= 1; s += 2) {
    const dx = s * rx
    const dz = s * rz
    const ax = x + dx * reach * 0.5
    const az = z + dz * reach * 0.5
    ms.obox(ax, az, reach * 0.5, 0.05, dx, dz, base + 9.95, base + 10.07, S_METAL, pole[0], pole[1], pole[2])
    const hx = x + dx * reach
    const hz = z + dz * reach
    ms.obox(hx, hz, 0.5, 0.2, dx, dz, base + 9.82, base + 10.0, S_METAL, 78, 80, 84)
    const ux = dx * 0.42
    const uz = dz * 0.42
    const vx = tx * 0.15
    const vz = tz * 0.15
    ms.face(
      hx - ux - vx, base + 9.81, hz - uz - vz, hx + ux - vx, base + 9.81, hz + uz - vz,
      hx + ux + vx, base + 9.81, hz + uz + vz, hx - ux + vx, base + 9.81, hz - uz + vz,
      0, -1, 0, 0, 0, 1, 1, S_LAMP, 255, 226, 170, 255,
    )
  }
}

/** A straight street inside a node, with its verges. `lx`, `lz` place the node in the tile. */
function streetMesh(
  rb: RB, axis: number, c: number, a: number, b: number, hw: number, cls: number, ja: boolean, jb: boolean, lit: boolean, lx: number, lz: number, H: number, rs: number,
  supV = NaN,
): void {
  const len = b - a
  // A super highway carried on through the node (supV: metres along it at end a) is painted as on the open road.
  const sup = !Number.isNaN(supV)
  const jf = sup ? 0 : (ja ? 1 : 0) + (jb ? 2 : 0)
  const flags = lit ? 1 : 0
  const out = hw + SHOULDER
  const lats = [-out, -hw, hw, out]
  const base = rb.nv
  for (let end = 0; end < 2; end++) {
    const along = end === 0 ? a : b
    for (let q = 0; q < 4; q++) {
      const lat = lats[q]
      const u = axis === 0 ? along : c - lat
      const v = axis === 0 ? c + lat : along
      const y = q === 0 || q === 3 ? H - SINK - 0.05 : H
      if (sup) rb.v(lx + u, y, lz + v, lat / rs, supV + (end === 0 ? 0 : len), -1, jf, 1, cls, 150, 142, 124, flags)
      else rb.v(lx + u, y, lz + v, lat / rs, end === 0 ? 0 : len, len, jf, 1, cls, 150, 142, 124, flags)
    }
  }
  for (let q = 0; q < 3; q++) rb.quad(base + q, base + q + 1, base + 5 + q, base + 4 + q)
}

/**
 * A flyover: a north-south street that climbs on walled ramps, crosses the
 * avenue below on a short deck between two portals, and comes down again.
 * Built in 4 m pieces so it splits cleanly between tiles.
 */
function flyMesh(
  rb: RB, ms: MB, s: Street, nx: number, nz: number, ox: number, oz: number, H: number, boxes: number[],
  inChunk: (x: number, z: number) => boolean, rs: number, supV = NaN,
): void {
  const len = s.b - s.a
  const pieces = Math.ceil(len / 4)
  // (a super highway over the flyover is painted as on the open road: supV is metres along it at end a)
  const sup = !Number.isNaN(supV)
  const jf = sup ? 0 : (s.ja >= 0 ? 1 : 0) + (s.jb >= 0 ? 2 : 0)
  const hw = s.hw
  const c = CONC
  const lx = nx - ox
  const lz = nz - oz
  for (let i = 0; i < pieces; i++) {
    const t0 = s.a + (len * i) / pieces
    const t1 = s.a + (len * (i + 1)) / pieces
    const tm = (t0 + t1) / 2
    if (!inChunk(nx + s.c, nz + tm)) continue
    const r0 = flyRise(s, t0)
    const r1 = flyRise(s, t1)
    const raised = r0 > 0.05 || r1 > 0.05
    const flags = (s.lit ? 1 : 0) | (raised ? 2 : 0)
    // The road itself, with the shoulders only where it is still on the ground.
    const lats = raised ? [-hw, hw] : [-hw - SHOULDER, -hw, hw, hw + SHOULDER]
    const base = rb.nv
    for (let e = 0; e < 2; e++) {
      const t = e === 0 ? t0 : t1
      const r = e === 0 ? r0 : r1
      for (let q = 0; q < lats.length; q++) {
        const lat = lats[q]
        const edge = !raised && (q === 0 || q === 3)
        rb.v(lx + s.c - lat, edge ? H - SINK - 0.05 : H + r, lz + t, lat / rs, sup ? supV + t - s.a : t - s.a, sup ? -1 : len, jf, 1, s.cls, 150, 142, 124, flags)
      }
    }
    const nl = lats.length
    for (let q = 0; q < nl - 1; q++) rb.quad(base + q, base + q + 1, base + nl + q + 1, base + nl + q)
    if (!raised) continue
    // Walls and parapets on both sides; over the crossing the deck is a girder, and below it there is room.
    const deck = Math.abs(tm) <= s.deck
    for (let side = -1; side <= 1; side += 2) {
      const xi = lx + s.c + side * hw
      const xo = xi + side * 0.34
      const b0 = deck ? H + r0 - 1.3 : H - 0.4
      const b1 = deck ? H + r1 - 1.3 : H - 0.4
      ms.face(xo, b0, lz + t0, xo, b1, lz + t1, xo, H + r1 + 0.95, lz + t1, xo, H + r0 + 0.95, lz + t0, side, 0, 0, 0, 0, t1 - t0, 2, S_CONCRETE, c[0] * 0.9, c[1] * 0.9, c[2] * 0.9, 255)
      ms.face(xi, H + r1, lz + t1, xi, H + r0, lz + t0, xi, H + r0 + 0.95, lz + t0, xi, H + r1 + 0.95, lz + t1, -side, 0, 0, 0, 0, t1 - t0, 0.95, S_CONCRETE, c[0], c[1], c[2], 255)
      ms.face(xi, H + r0 + 0.95, lz + t0, xi, H + r1 + 0.95, lz + t1, xo, H + r1 + 0.95, lz + t1, xo, H + r0 + 0.95, lz + t0, 0, 1, 0, 0, 0, t1 - t0, 0.34, S_CONCRETE, c[0] * 0.95, c[1] * 0.95, c[2] * 0.95, 255)
      const rmin = Math.min(r0, r1)
      const rmax = Math.max(r0, r1)
      boxes.push(nx + s.c + side * (hw + 0.17), nz + tm, 0.19, (t1 - t0) / 2 + 0.05, 1, 0, deck ? H + rmin - 1.4 : H - 1, H + rmax + 0.95)
    }
    if (deck) {
      ms.face(lx + s.c - hw - 0.34, H + r0 - 1.3, lz + t0, lx + s.c + hw + 0.34, H + r0 - 1.3, lz + t0, lx + s.c + hw + 0.34, H + r1 - 1.3, lz + t1, lx + s.c - hw - 0.34, H + r1 - 1.3, lz + t1, 0, -1, 0, 0, 0, 1, 1, S_CONCRETE, c[0] * 0.6, c[1] * 0.6, c[2] * 0.6, 255)
    }
  }
  // The two portals the avenue below runs between, and what stops a car from driving into them.
  for (let side = -1; side <= 1; side += 2) {
    const t = side * s.deck
    if (!inChunk(nx + s.c, nz + t)) continue
    const top = H + flyRise(s, t) - 1.3
    const x0 = lx + s.c - hw - 0.34
    const x1 = lx + s.c + hw + 0.34
    ms.face(x1, H - 0.4, lz + t, x0, H - 0.4, lz + t, x0, top, lz + t, x1, top, lz + t, 0, 0, -side, 0, 0, 2 * hw, top - H, S_CONCRETE, c[0] * 0.85, c[1] * 0.85, c[2] * 0.85, 255)
    boxes.push(nx + s.c, nz + t + side * 0.5, hw + 0.34, 0.5, 1, 0, H - 1, top)
  }
}

/**
 * One elevated metro line across a metropolis square: a double-track concrete
 * viaduct down the middle of an avenue, on pillars that stand between the
 * junctions, with a station a block either side of the middle.
 * line 0 runs north-south on u = +2P at RAIL_Y[0]; line 1 east-west on v = -2P,
 * higher, so it passes over the other.
 */
function viaduct(
  ms: MB, nx: number, nz: number, ox: number, oz: number, H: number, R: number, P: number, line: number, lo: boolean, hi: boolean, lod: number,
  inChunk: (x: number, z: number) => boolean, circles: number[], rails: number[],
): void {
  const fixed = line === 0 ? METRO_LINE * P : -METRO_LINE * P
  const top = H + RAIL_Y[line]
  // Into the next square of the city it simply carries on: the squares touch, and each builds its own half.
  const a = lo ? -R : -R + 30
  const b = hi ? R : R - 30
  // World point of (along, across) on this line.
  const wx = (al: number, ac: number): number => (line === 0 ? nx + fixed + ac : nx + al)
  const wz = (al: number, ac: number): number => (line === 0 ? nz + al : nz + fixed + ac)
  const c = CONC
  const piece = 8
  const half = 3.6
  let first = Infinity
  let last = -Infinity
  for (let t0 = a; t0 < b; t0 += piece) {
    const t1 = Math.min(b, t0 + piece)
    const tm = (t0 + t1) / 2
    if (!inChunk(wx(tm, 0), wz(tm, 0))) continue
    first = Math.min(first, t0)
    last = Math.max(last, t1)
    const box = (al: number, ac: number, hal: number, hac: number, y0: number, y1: number, mat: number, r: number, gg: number, bb: number): void => {
      if (line === 0) ms.hbox(wx(al, ac) - ox, wz(al, ac) - oz, hac, hal, 1, 0, y0, y1, mat, r, gg, bb)
      else ms.hbox(wx(al, ac) - ox, wz(al, ac) - oz, hal, hac, 1, 0, y0, y1, mat, r, gg, bb)
    }
    const hl = (t1 - t0) / 2 + 0.01
    // The deck, its parapets, and on near tiles the rails.
    box(tm, 0, hl, half, top - 1.15, top - 0.05, S_CONCRETE, c[0] * 0.92, c[1] * 0.92, c[2] * 0.92)
    for (const s of [-1, 1]) box(tm, s * (half - 0.15), hl, 0.15, top - 0.05, top + 0.75, S_CONCRETE, c[0], c[1], c[2])
    if (lod === 0) for (const r of [-2.4, -0.9, 0.9, 2.4]) box(tm, r, hl, 0.05, top - 0.05, top + 0.12, S_METAL, 120, 118, 112)
  }
  if (first > last) return
  // Pillars between the junctions, a crosshead under the deck on each.
  for (let k = -Math.ceil(R / P); k <= Math.ceil(R / P); k++) {
    for (const off of [28, 56, 84]) {
      const t = k * P + off
      if (t < a + 4 || t > b - 4 || t < first || t > last) continue
      if (Math.abs(t) > R - 4 && Math.abs(t) < R + 4) continue
      const x = wx(t, 0)
      const z = wz(t, 0)
      if (!inChunk(x, z)) continue
      ms.obox(x - ox, z - oz, 0.7, 0.7, 1, 0, H - 0.6, top - 1.15, S_CONCRETE, c[0] * 0.86, c[1] * 0.86, c[2] * 0.86)
      if (line === 0) ms.hbox(x - ox, z - oz, half + 0.3, 0.8, 1, 0, top - 2.0, top - 1.15, S_CONCRETE, c[0] * 0.8, c[1] * 0.8, c[2] * 0.8)
      else ms.hbox(x - ox, z - oz, 0.8, half + 0.3, 1, 0, top - 2.0, top - 1.15, S_CONCRETE, c[0] * 0.8, c[1] * 0.8, c[2] * 0.8)
      circles.push(x, z, 0.95, H - 1, top - 1.15)
    }
  }
  // Stations: side platforms under a roof, mid-block either side of the middle.
  for (const k of [-2, 1]) {
    const tm = (k + 0.5) * P
    if (tm < first || tm > last || !inChunk(wx(tm, 0), wz(tm, 0))) continue
    for (const s of [-1, 1]) {
      const box = (ac: number, hac: number, y0: number, y1: number, mat: number, r: number, gg: number, bb: number, hal = 34): void => {
        if (line === 0) ms.hbox(wx(tm, ac) - ox, wz(tm, ac) - oz, hac, hal, 1, 0, y0, y1, mat, r, gg, bb)
        else ms.hbox(wx(tm, ac) - ox, wz(tm, ac) - oz, hal, hac, 1, 0, y0, y1, mat, r, gg, bb)
      }
      box(s * (half + 1.6), 1.6, top - 1.0, top + 0.1, S_CONCRETE, c[0], c[1], c[2])
      box(s * (half + 3.0), 0.12, top + 0.1, top + 1.1, S_GLASS, 150, 170, 180)
      box(s * (half + 1.4), 2.0, top + 3.6, top + 3.85, S_METAL, 92, 96, 104)
      for (const al of [-30, -10, 10, 30]) {
        if (line === 0) ms.obox(wx(tm + al, s * (half + 2.6)) - ox, wz(tm + al, s * (half + 2.6)) - oz, 0.12, 0.12, 1, 0, top + 0.1, top + 3.6, S_METAL, 80, 84, 90)
        else ms.obox(wx(tm + al, s * (half + 2.6)) - ox, wz(tm + al, s * (half + 2.6)) - oz, 0.12, 0.12, 1, 0, top + 0.1, top + 3.6, S_METAL, 80, 84, 90)
      }
    }
  }
  // Buffers where the line stops short of a square that is not part of the city.
  for (const end of [lo ? NaN : a, hi ? NaN : b]) {
    if (Number.isNaN(end) || end < first - 0.1 || end > last + 0.1) continue
    const x = wx(end, 0)
    const z = wz(end, 0)
    if (line === 0) ms.obox(x - ox, z - oz, half, 0.5, 1, 0, top - 1.15, top + 1.4, S_CONCRETE, c[0] * 0.7, c[1] * 0.7, c[2] * 0.7)
    else ms.obox(x - ox, z - oz, 0.5, half, 1, 0, top - 1.15, top + 1.4, S_CONCRETE, c[0] * 0.7, c[1] * 0.7, c[2] * 0.7)
  }
  rails.push(line === 0 ? 0 : 1, line === 0 ? nx + fixed : nz + fixed, (line === 0 ? nz : nx) + first, (line === 0 ? nz : nx) + last, top)
}

/** Side walls, parapets and a pier for one sample of bridge deck. */
function bridgePiece(ms: MB, e: Edge, k: number, ox: number, oz: number, boxes: number[], circles: number[], g: WorldGen): void {
  const x0 = e.px[k] - ox
  const z0 = e.pz[k] - oz
  const x1 = e.px[k + 1] - ox
  const z1 = e.pz[k + 1] - oz
  const y0 = e.ph[k]
  const y1 = e.ph[k + 1]
  const dx = x1 - x0
  const dz = z1 - z0
  const len = Math.hypot(dx, dz) || 1
  const tx = dx / len
  const tz = dz / len
  const rx = -tz
  const rz = tx
  const c = CONC
  // (as wide as the road: a super highway's bridges carry all six lanes and the median)
  const hw0 = hwAt(e, k, 0)
  const hw1 = hwAt(e, k + 1, 0)
  for (let side = -1; side <= 1; side += 2) {
    const e0x = x0 + rx * hw0 * side
    const e0z = z0 + rz * hw0 * side
    const e1x = x1 + rx * hw1 * side
    const e1z = z1 + rz * hw1 * side
    const o0x = e0x + rx * 0.34 * side
    const o0z = e0z + rz * 0.34 * side
    const o1x = e1x + rx * 0.34 * side
    const o1z = e1z + rz * 0.34 * side
    const nx = rx * side
    const nz = rz * side
    // inner face of the parapet, its top, and the long outer face down past the deck
    ms.face(e0x, y0, e0z, e1x, y1, e1z, e1x, y1 + 0.95, e1z, e0x, y0 + 0.95, e0z, -nx, 0, -nz, 0, 0, len, 0.95, S_CONCRETE, c[0], c[1], c[2], 255)
    ms.face(e0x, y0 + 0.95, e0z, e1x, y1 + 0.95, e1z, o1x, y1 + 0.95, o1z, o0x, y0 + 0.95, o0z, 0, 1, 0, 0, 0, len, 0.34, S_CONCRETE, c[0] * 0.95, c[1] * 0.95, c[2] * 0.95, 255)
    ms.face(o0x, y0 - 1.3, o0z, o1x, y1 - 1.3, o1z, o1x, y1 + 0.95, o1z, o0x, y0 + 0.95, o0z, nx, 0, nz, 0, 0, len, 2.25, S_CONCRETE, c[0] * 0.9, c[1] * 0.9, c[2] * 0.9, 255)
    const mx = (e0x + e1x) / 2 + rx * 0.17 * side + ox
    const mz = (e0z + e1z) / 2 + rz * 0.17 * side + oz
    boxes.push(mx, mz, len / 2 + 0.05, 0.19, tx, tz, Math.min(y0, y1) - 0.2, Math.max(y0, y1) + 0.95)
  }
  // Underside.
  ms.face(
    x0 - rx * hw0, y0 - 1.3, z0 - rz * hw0, x0 + rx * hw0, y0 - 1.3, z0 + rz * hw0,
    x1 + rx * hw1, y1 - 1.3, z1 + rz * hw1, x1 - rx * hw1, y1 - 1.3, z1 - rz * hw1,
    0, -1, 0, 0, 0, 1, 1, S_CONCRETE, c[0] * 0.6, c[1] * 0.6, c[2] * 0.6, 255,
  )
  if (k % 4 === 0 && e.cf[k] < 0.5) {
    const bed = g.terrain(e.px[k], e.pz[k], 0) - 1.5
    ms.obox(x0, z0, hw0 * 0.72, 0.8, tx, tz, bed, y0 - 1.3, S_CONCRETE, c[0] * 0.86, c[1] * 0.86, c[2] * 0.86)
    circles.push(e.px[k], e.pz[k], 1.1, bed, y0 - 1.4)
  }
}

function lampPost(ms: MB, x: number, z: number, base: number, dx: number, dz: number): void {
  ms.cyl(x, z, base, base + 6.2, 0.1, 0.07, 5, S_METAL, POLE[0], POLE[1], POLE[2])
  // arm and head reach over the street
  const ax = x + dx * 0.8
  const az = z + dz * 0.8
  ms.obox(ax, az, 0.85, 0.05, dx, dz, base + 6.08, base + 6.2, S_METAL, POLE[0], POLE[1], POLE[2])
  const hx = x + dx * 1.5
  const hz = z + dz * 1.5
  ms.obox(hx, hz, 0.34, 0.14, dx, dz, base + 6.0, base + 6.14, S_METAL, 78, 80, 84)
  ms.face(hx - 0.3, base + 5.99, hz + 0.12, hx + 0.3, base + 5.99, hz + 0.12, hx + 0.3, base + 5.99, hz - 0.12, hx - 0.3, base + 5.99, hz - 0.12,
    0, -1, 0, 0, 0, 1, 1, S_LAMP, 255, 226, 170, 255)
}

/* ---------------------------------------------------------------------- */
/* Blocks                                                                 */
/* ---------------------------------------------------------------------- */

interface Sink {
  boxes: number[]
  circles: number[]
  lamps: number[]
  parked: number[]
  plant: (kind: number, x: number, y: number, z: number, scale: number, yaw: number, tr: number, tg: number, tb: number, near?: boolean) => void
  addBox: (x0: number, z0: number, x1: number, z1: number, y0: number, y1: number) => void
  climate: Climate
}

/**
 * One block: the pavement slab and whatever is built on it. (lx, lz) is the
 * node's place in the tile, (wx, wz) its place in the world.
 */
function blockMesh(ms: MB, L: Layout, b: Block, lx: number, lz: number, wx: number, wz: number, H: number, lod: number, sk: Sink): void {
  const rng = new Rng(b.seed)
  const x0 = lx + b.u0
  const x1 = lx + b.u1
  const z0 = lz + b.v0
  const z1 = lz + b.v1
  const W = wx - lx
  const Z = wz - lz
  if (!b.raised) {
    villageLot(ms, b, x0, z0, x1, z1, W, Z, H - SINK, rng, sk, L, lod)
    return
  }
  const top = H + CURB
  // Kerb faces and the slab.
  ms.walls(x0, z0, x1, z1, H - SINK - 0.3, top, H, S_CONCRETE, 150, 148, 142, 255)
  const walk = 3
  const type = b.type
  const inner = type === B_PARK ? S_LAWN : type === B_PARKING || type === B_GARAGE ? S_PARKING : type === B_HOUSES ? S_LAWN : S_PAVE
  // Lawns go dry in the desert and white in the snow.
  const lawn = sk.climate.dry > 0.5 ? [178, 160, 114] : sk.climate.snow > 0.5 ? [222, 228, 234] : [90, 132, 60]
  const ic = inner === S_LAWN ? lawn : inner === S_PARKING ? [70, 70, 74] : [164, 160, 152]
  ms.top(x0, z0, x1, z0 + walk, top, S_PAVE, PAVE[0], PAVE[1], PAVE[2])
  ms.top(x0, z1 - walk, x1, z1, top, S_PAVE, PAVE[0], PAVE[1], PAVE[2])
  ms.top(x0, z0 + walk, x0 + walk, z1 - walk, top, S_PAVE, PAVE[0], PAVE[1], PAVE[2])
  ms.top(x1 - walk, z0 + walk, x1, z1 - walk, top, S_PAVE, PAVE[0], PAVE[1], PAVE[2])
  ms.top(x0 + walk, z0 + walk, x1 - walk, z1 - walk, top, inner, ic[0], ic[1], ic[2])
  const ax0 = x0 + walk + 1
  const az0 = z0 + walk + 1
  const ax1 = x1 - walk - 1
  const az1 = z1 - walk - 1

  // Street trees along the pavement, between the lamps.
  if (lod < 2 && type !== B_GARAGE) {
    for (let side = 0; side < 4; side++) {
      const len = side < 2 ? x1 - x0 : z1 - z0
      for (let t = 9; t < len - 6; t += 18) {
        if (!rng.chance(0.55)) continue
        const px = side < 2 ? x0 + t : side === 2 ? x0 + 1.3 : x1 - 1.3
        const pz = side === 0 ? z0 + 1.3 : side === 1 ? z1 - 1.3 : z0 + t
        sk.plant(rng.chance(0.7) ? T_OAK : T_BIRCH, px + W, top - 0.05, pz + Z, 0.55 + rng.next() * 0.2, rng.next() * 6, 1, 1, 1)
      }
    }
  }

  if (type === B_TOWER) {
    const split = rng.chance(0.4) ? 2 : 1
    for (let q = 0; q < split; q++) {
      const sx0 = split === 1 ? ax0 : q === 0 ? ax0 : (ax0 + ax1) / 2 + 2
      const sx1 = split === 1 ? ax1 : q === 0 ? (ax0 + ax1) / 2 - 2 : ax1
      tower(ms, sx0 + 2, az0 + 2, sx1 - 2, az1 - 2, top, rng, sk, W, Z, b.big ? b.ring - 1.5 : b.ring, b.big)
    }
  } else if (type === B_MID || type === B_LOW) {
    const nx = type === B_MID ? 2 : 3
    const nz = type === B_MID ? (rng.chance(0.5) ? 2 : 1) : 2
    const cw = (ax1 - ax0) / nx
    const cd = (az1 - az0) / nz
    for (let iz = 0; iz < nz; iz++) {
      for (let ix = 0; ix < nx; ix++) {
        if (type === B_LOW && rng.chance(0.12)) continue
        const gap = type === B_MID ? 1.5 : 0.6
        const bx0 = ax0 + ix * cw + gap
        const bx1 = ax0 + (ix + 1) * cw - gap
        const bz0 = az0 + iz * cd + gap
        const bz1 = az0 + (iz + 1) * cd - gap
        midrise(ms, bx0, bz0, bx1, bz1, top, type === B_MID ? 4 + rng.int(6) : 1 + rng.int(2), rng, sk, W, Z)
      }
    }
  } else if (type === B_HOUSES) {
    // Two rows of houses, each facing its street, set back behind a front garden.
    const nx = 3
    const nz = 2
    const cw = (ax1 - ax0) / nx
    const cd = (az1 - az0) / nz
    for (let iz = 0; iz < nz; iz++) {
      for (let ix = 0; ix < nx; ix++) {
        const mx = ax0 + (ix + 0.5) * cw
        const style = pickStyle(rng, sk.climate)
        let [w, d] = styleSize(style, rng)
        w = Math.min(w, cw - 3)
        d = Math.min(d, cd - 7)
        if (w < 5 || d < 5) continue
        const set = Math.min(6.5, cd - d - 1)
        const mz = iz === 0 ? az0 + set + d / 2 : az1 - set - d / 2
        buildHouse(ms, style, mx, mz, iz === 0 ? 0 : 1, w, d, top, rng, sk, W, Z, lod, set, (cw - w) / 2 - 0.5)
      }
    }
  } else if (type === B_PARK) {
    const cnt = lod >= 2 ? 6 : 14
    for (let q = 0; q < cnt; q++) {
      const px = lerp(ax0 + 2, ax1 - 2, rng.next())
      const pz = lerp(az0 + 2, az1 - 2, rng.next())
      const mx = (ax0 + ax1) / 2
      const mz = (az0 + az1) / 2
      if (Math.abs(px - mx) < 3 || Math.abs(pz - mz) < 3) continue
      sk.plant(rng.chance(0.6) ? T_OAK : rng.chance(0.5) ? T_BIRCH : T_PINE, px + W, top, pz + Z, 0.7 + rng.next() * 0.5, rng.next() * 6, 1, 1, 1)
    }
    // Two paths and a round bed in the middle.
    const mx = (ax0 + ax1) / 2
    const mz = (az0 + az1) / 2
    ms.top(mx - 1.6, z0 + walk, mx + 1.6, z1 - walk, top + 0.02, S_PAVE, 196, 186, 160)
    ms.top(x0 + walk, mz - 1.6, x1 - walk, mz + 1.6, top + 0.02, S_PAVE, 196, 186, 160)
    ms.cyl(mx, mz, top, top + 0.5, 3.4, 3.4, 12, S_CONCRETE, 170, 166, 158)
    ms.cyl(mx, mz, top + 0.5, top + 2.4, 0.5, 0.25, 6, S_CONCRETE, 186, 182, 172)
    sk.circles.push(mx + W, mz + Z, 3.4, top - 1, top + 2.4)
  } else if (type === B_PARKING) {
    parkingLot(ax0, az0, ax1, az1, top, rng, sk, W, Z, 0.45)
    const mx = (ax0 + ax1) / 2
    const mz = (az0 + az1) / 2
    lampPost(ms, mx, mz, top, 1, 0)
    sk.lamps.push(mx + 1.5 + W, top + 6, mz + Z)
    sk.circles.push(mx + W, mz + Z, 0.13, top - 1, top + 6.2)
  } else if (type === B_PLAZA) {
    const mx = (ax0 + ax1) / 2
    const mz = (az0 + az1) / 2
    ms.cyl(mx, mz, top, top + 0.7, 6, 6, 16, S_CONCRETE, 172, 168, 160)
    ms.cyl(mx, mz, top + 0.7, top + 7.5, 1.1, 0.7, 8, S_CONCRETE, 190, 186, 176)
    ms.cyl(mx, mz, top + 7.5, top + 9.5, 0.9, 0.05, 8, S_METAL, 150, 132, 90)
    sk.circles.push(mx + W, mz + Z, 6, top - 1, top + 7)
    for (let q = 0; q < 8; q++) {
      const a = (q / 8) * Math.PI * 2 + 0.4
      const px = mx + Math.cos(a) * 20
      const pz = mz + Math.sin(a) * 20
      if (px < ax0 || px > ax1 || pz < az0 || pz > az1) continue
      sk.plant(T_BIRCH, px + W, top, pz + Z, 0.7, a, 1, 1, 1)
    }
  } else if (type === B_GARAGE && L.garage && L.pad) {
    garageMesh(ms, L, lx, lz, top, sk, W, Z)
    // The rest of the block is a car park.
    parkingLot(lx + L.garage.u1 + 6, az0 + 2, ax1, az1, top, rng, sk, W, Z, 0.3)
    parkingLot(ax0, lz + L.garage.v1 + 6, lx + L.garage.u1, az1, top, rng, sk, W, Z, 0.3)
  }
}

function parkingLot(x0: number, z0: number, x1: number, z1: number, y: number, rng: Rng, sk: Sink, W: number, Z: number, fill: number): void {
  if (x1 - x0 < 8 || z1 - z0 < 8) return
  // Rows of stalls along x, cars nose-in from alternate sides.
  for (let z = z0 + 3; z < z1 - 3; z += 12) {
    for (let x = x0 + 2; x < x1 - 2; x += 3) {
      if (rng.chance(fill)) sk.parked.push(x + W, y, z + Z, 0, rng.int(65535))
      if (z + 6 < z1 - 2 && rng.chance(fill)) sk.parked.push(x + W, y, z + 5.4 + Z, Math.PI, rng.int(65535))
    }
  }
}

function tower(ms: MB, x0: number, z0: number, x1: number, z1: number, base: number, rng: Rng, sk: Sink, W: number, Z: number, ring: number, big = false): void {
  const w = x1 - x0
  const d = z1 - z0
  if (w < 10 || d < 10) return
  // A metropolis rises far higher: up to some seventy floors in the middle.
  const floors = big ? (ring < 1 ? 34 : 18) + rng.int(ring < 1 ? 38 : 26) : (ring < 1 ? 20 : 11) + rng.int(ring < 1 ? 22 : 14)
  const fh = 3.6
  const glass = rng.chance(0.7)
  const c = glass ? rng.pick(GLASS) : rng.pick(WALLS)
  const wc = rng.pick(WALLS)
  const seed = 1 + rng.int(254)
  const ph = fh * (2 + rng.int(2))
  ms.walls(x0, z0, x1, z1, base, base + ph, base, S_SHOP, wc[0], wc[1], wc[2], seed)
  ms.top(x0, z0, x1, z1, base + ph, S_ROOF, 96, 96, 100)
  const ix = w * (0.08 + rng.next() * 0.1)
  const iz = d * (0.08 + rng.next() * 0.1)
  const H = base + floors * fh
  const mat = glass ? S_GLASS : S_WINDOWS
  let sx0 = x0 + ix
  let sz0 = z0 + iz
  let sx1 = x1 - ix
  let sz1 = z1 - iz
  const crown = rng.chance(0.5) ? H - fh * (3 + rng.int(6)) : H
  ms.walls(sx0, sz0, sx1, sz1, base + ph, crown, base, mat, c[0], c[1], c[2], seed)
  ms.top(sx0, sz0, sx1, sz1, crown, S_ROOF, 88, 88, 92)
  if (crown < H) {
    sx0 += w * 0.1
    sz0 += d * 0.1
    sx1 -= w * 0.1
    sz1 -= d * 0.1
    ms.walls(sx0, sz0, sx1, sz1, crown, H, base, mat, c[0], c[1], c[2], seed)
    ms.top(sx0, sz0, sx1, sz1, H, S_ROOF, 88, 88, 92)
  }
  // Plant room and mast.
  const mx = (sx0 + sx1) / 2
  const mz = (sz0 + sz1) / 2
  ms.box(mx - 3, mz - 2.4, mx + 3, mz + 2.4, H, H + 3, S_CONCRETE, 132, 132, 136)
  if (rng.chance(0.6)) {
    ms.cyl(mx, mz, H + 3, H + 3 + 9 + rng.next() * 14, 0.22, 0.05, 4, S_METAL, 170, 172, 176)
  }
  sk.addBox(x0 + W, z0 + Z, x1 + W, z1 + Z, base - 1, H)
}

function midrise(ms: MB, x0: number, z0: number, x1: number, z1: number, base: number, floors: number, rng: Rng, sk: Sink, W: number, Z: number): void {
  if (x1 - x0 < 5 || z1 - z0 < 5) return
  const fh = 3.3
  const shop = 4.2
  const H = base + shop + floors * fh
  const c = rng.pick(WALLS)
  const seed = 1 + rng.int(254)
  ms.walls(x0, z0, x1, z1, base, base + shop, base, S_SHOP, c[0] * 0.9, c[1] * 0.9, c[2] * 0.9, seed)
  ms.walls(x0, z0, x1, z1, base + shop, H + 0.7, base + shop, S_WINDOWS, c[0], c[1], c[2], seed)
  ms.top(x0, z0, x1, z1, H, S_ROOF, 92, 90, 90)
  // A cornice, sometimes a band at each floor, sometimes a taller parapet: no two blocks the same.
  const band = rng.pick(WALLS)
  const look = rng.int(4)
  if (look > 0) ms.box(x0 - 0.25, z0 - 0.25, x1 + 0.25, z1 + 0.25, H + 0.7, H + 1.15, S_CONCRETE, band[0], band[1], band[2], 255, S_ROOF, 92, 90, 90)
  if (look === 2) {
    for (let f = 1; f < floors; f++) {
      const y = base + shop + f * fh - 0.12
      ms.walls(x0 - 0.08, z0 - 0.08, x1 + 0.08, z1 + 0.08, y, y + 0.16, y, S_CONCRETE, band[0], band[1], band[2], 255)
    }
  }
  if (look === 3) ms.walls(x0, z0, x1, z1, H + 1.15, H + 1.9, H, S_PLAIN, c[0] * 0.92, c[1] * 0.92, c[2] * 0.92, seed)
  ms.walls(x0 - 0.05, z0 - 0.05, x1 + 0.05, z1 + 0.05, base + shop - 0.3, base + shop, base, S_CONCRETE, band[0], band[1], band[2], 255)
  // Roof clutter.
  const mx = lerp(x0 + 2, x1 - 4, rng.next())
  const mz = lerp(z0 + 2, z1 - 4, rng.next())
  ms.box(mx, mz, mx + 2.4, mz + 1.8, H, H + 1.4, S_METAL, 150, 152, 156)
  if (rng.chance(0.4)) ms.cyl(lerp(x0 + 3, x1 - 3, rng.next()), lerp(z0 + 3, z1 - 3, rng.next()), H, H + 2.6, 1.2, 1.2, 8, S_PLAIN, 120, 96, 76)
  // An awning over the pavement on one or two sides.
  const ac = rng.pick(AWNING)
  if (rng.chance(0.7)) {
    ms.face(x0 + 1, base + 3.5, z0, x1 - 1, base + 3.5, z0, x1 - 1, base + 2.9, z0 - 1.3, x0 + 1, base + 2.9, z0 - 1.3, 0, 1, -0.5, 0, 0, 1, 1, S_PLAIN, ac[0], ac[1], ac[2], 255)
    ms.face(x0 + 1, base + 2.9, z0 - 1.3, x1 - 1, base + 2.9, z0 - 1.3, x1 - 1, base + 3.5, z0, x0 + 1, base + 3.5, z0, 0, -1, 0.5, 0, 0, 1, 1, S_PLAIN, ac[0] * 0.6, ac[1] * 0.6, ac[2] * 0.6, 255)
  }
  if (rng.chance(0.5)) {
    ms.face(x0 + 1, base + 3.5, z1, x1 - 1, base + 3.5, z1, x1 - 1, base + 2.9, z1 + 1.3, x0 + 1, base + 2.9, z1 + 1.3, 0, 1, 0.5, 0, 0, 1, 1, S_PLAIN, ac[0], ac[1], ac[2], 255)
    ms.face(x0 + 1, base + 2.9, z1 + 1.3, x1 - 1, base + 2.9, z1 + 1.3, x1 - 1, base + 3.5, z1, x0 + 1, base + 3.5, z1, 0, -1, -0.5, 0, 0, 1, 1, S_PLAIN, ac[0] * 0.6, ac[1] * 0.6, ac[2] * 0.6, 255)
  }
  sk.addBox(x0 + W, z0 + Z, x1 + W, z1 + Z, base - 1, H)
}


/** Ground-level lots of a village: a few houses facing the crossroads, a barn, trees. */
function villageLot(ms: MB, b: Block, x0: number, z0: number, x1: number, z1: number, W: number, Z: number, ground: number, rng: Rng, sk: Sink, L: Layout, lod: number): void {
  const nearX = Math.abs(b.u0) < Math.abs(b.u1) ? x0 : x1
  const nearZ = Math.abs(b.v0) < Math.abs(b.v1) ? z0 : z1
  const dirX = nearX === x0 ? 1 : -1
  const dirZ = nearZ === z0 ? 1 : -1
  // Houses in a row along each of the two roads the lot touches.
  for (let row = 0; row < 2; row++) {
    for (let q = 0; q < 3; q++) {
      if (!rng.chance(0.74)) continue
      const along = 14 + q * 27 + rng.next() * 6
      const back = 13 + rng.next() * 5
      const mx = row === 0 ? nearX + dirX * along : nearX + dirX * back
      const mz = row === 0 ? nearZ + dirZ * back : nearZ + dirZ * along
      if (row === 1 && along < 34) continue
      const style = pickStyle(rng, sk.climate)
      const [w, d] = styleSize(style, rng)
      // row 0 faces the street along x (its front toward the corner's z), row 1 the street along z
      const rot = row === 0 ? (dirZ > 0 ? 0 : 1) : dirX > 0 ? 2 : 3
      const hw2 = row === 0 ? w / 2 + 0.5 : d / 2 + 0.5
      const hd = row === 0 ? d / 2 + 0.5 : w / 2 + 0.5
      if (mx - hw2 < Math.min(x0, x1) || mx + hw2 > Math.max(x0, x1) || mz - hd < Math.min(z0, z1) || mz + hd > Math.max(z0, z1)) continue
      buildHouse(ms, style, mx, mz, rot, w, d, ground, rng, sk, W, Z, lod, back - d / 2 - 1.5, (27 - w) / 2 - 1)
    }
  }
  // A barn at the back of some lots.
  if (rng.chance(0.5)) {
    const mx = nearX + dirX * 78
    const mz = nearZ + dirZ * 70
    if (L.info.kind === N_VILLAGE && Math.abs(mx - (x0 + x1) / 2) < Math.abs(x1 - x0) / 2 - 10 && Math.abs(mz - (z0 + z1) / 2) < Math.abs(z1 - z0) / 2 - 10) {
      ms.box(mx - 7.6, mz - 5.6, mx + 7.6, mz + 5.6, ground - 0.8, ground + 0.2, S_CONCRETE, 140, 136, 128)
      ms.walls(mx - 7, mz - 5, mx + 7, mz + 5, ground + 0.2, ground + 5.2, ground, S_PLAIN, 150, 62, 50, 255)
      ms.gable(mx - 7, mz - 5, mx + 7, mz + 5, ground + 5.2, 3.2, 0.5, S_TILES, 88, 84, 82, 150, 62, 50, 0)
      sk.addBox(mx - 7 + W, mz - 5 + Z, mx + 7 + W, mz + 5 + Z, ground - 1, ground + 8)
      ms.cyl(mx + dirX * 11, mz, ground - 0.5, ground + 9, 2.2, 2.2, 10, S_METAL, 176, 180, 184)
      ms.cyl(mx + dirX * 11, mz, ground + 9, ground + 10.4, 2.2, 0.1, 10, S_METAL, 150, 154, 160, 255, false)
      sk.circles.push(mx + dirX * 11 + W, mz + Z, 2.2, ground - 1, ground + 9)
    }
  }
  for (let q = 0; q < 7; q++) {
    const px = lerp(x0, x1, rng.next())
    const pz = lerp(z0, z1, rng.next())
    if (Math.abs(px - nearX) < 24 || Math.abs(pz - nearZ) < 24) continue
    sk.plant(rng.chance(0.6) ? T_OAK : T_BIRCH, px + W, ground, pz + Z, 0.8 + rng.next() * 0.5, rng.next() * 6, 1, 1, 1)
  }
}

/** The garage: three open bays under a lit sign, and the pad cars are swapped on. */
function garageMesh(ms: MB, L: Layout, lx: number, lz: number, top: number, sk: Sink, W: number, Z: number): void {
  const gr = L.garage
  const pad = L.pad
  if (!gr || !pad) return
  const x0 = lx + gr.u0
  const x1 = lx + gr.u1
  const z0 = lz + gr.v0
  const z1 = lz + gr.v1
  const H = top + 6.4
  const door = top + 4.3
  const wall = [206, 204, 198]
  const t = 0.5
  // Back and side walls, outside and in.
  ms.face(x0, top, z1, x1, top, z1, x1, H, z1, x0, H, z1, 0, 0, 1, 0, 0, 1, 1, S_PLAIN, wall[0], wall[1], wall[2], 255)
  ms.face(x1, top, z1, x1, top, z0 - 0.9, x1, H, z0 - 0.9, x1, H, z1, 1, 0, 0, 0, 0, 1, 1, S_PLAIN, wall[0], wall[1], wall[2], 255)
  ms.face(x0, top, z0 - 0.9, x0, top, z1, x0, H, z1, x0, H, z0 - 0.9, -1, 0, 0, 0, 0, 1, 1, S_PLAIN, wall[0], wall[1], wall[2], 255)
  ms.top(x0 + t, z0 - 0.9, x1 - t, z1 - t, top + 0.03, S_PARKING, 96, 96, 100)
  // The inside: dark walls set just within, and a ceiling.
  ms.face(x0 + t, top, z1 - t, x1 - t, top, z1 - t, x1 - t, H - t, z1 - t, x0 + t, H - t, z1 - t, 0, 0, -1, 0, 0, 1, 1, S_PLAIN, 96, 98, 104, 255)
  ms.face(x0 + t, top, z0, x0 + t, top, z1 - t, x0 + t, H - t, z1 - t, x0 + t, H - t, z0, 1, 0, 0, 0, 0, 1, 1, S_PLAIN, 84, 86, 92, 255)
  ms.face(x1 - t, top, z1 - t, x1 - t, top, z0, x1 - t, H - t, z0, x1 - t, H - t, z1 - t, -1, 0, 0, 0, 0, 1, 1, S_PLAIN, 84, 86, 92, 255)
  ms.face(x0, H - t, z1, x1, H - t, z1, x1, H - t, z0, x0, H - t, z0, 0, -1, 0, 0, 0, 1, 1, S_PLAIN, 70, 72, 78, 255)
  ms.top(x0 - 0.4, z0 - 0.9, x1 + 0.4, z1 + 0.4, H, S_ROOF, 84, 86, 92)
  // Front: a band over the doors carrying the sign, and piers between the bays.
  ms.face(x0 - 0.4, door, z0 - 0.9, x1 + 0.4, door, z0 - 0.9, x1 + 0.4, H, z0 - 0.9, x0 - 0.4, H, z0 - 0.9, 0, 0, -1, 0, 0, 1, 1, S_PLAIN, 60, 62, 70, 255)
  ms.face(x0 - 0.4, door, z0 - 0.9, x1 + 0.4, door, z0 - 0.9, x1 + 0.4, door, z0, x0 - 0.4, door, z0, 0, -1, 0, 0, 0, 1, 1, S_PLAIN, 52, 54, 60, 255)
  ms.face(x0 + 4, door + 0.55, z0 - 0.93, x1 - 4, door + 0.55, z0 - 0.93, x1 - 4, door + 1.5, z0 - 0.93, x0 + 4, door + 1.5, z0 - 0.93, 0, 0, -1, 0, 0, 1, 1, S_NEON, 255, 255, 255, 255)
  const bays = 3
  const bw = (x1 - x0) / bays
  for (let q = 0; q <= bays; q++) {
    const px = x0 + q * bw
    ms.box(px - 0.5, z0 - 0.9, px + 0.5, z0 + 0.4, top, door, S_PLAIN, 60, 62, 70, 255)
    sk.addBox(px - 0.5 + W, z0 - 0.9 + Z, px + 0.5 + W, z0 + 0.4 + Z, top - 1, door)
  }
  sk.addBox(x0 + W, z1 - t + Z, x1 + W, z1 + Z, top - 1, H)
  sk.addBox(x0 + W, z0 + Z, x0 + t + W, z1 + Z, top - 1, H)
  sk.addBox(x1 - t + W, z0 + Z, x1 + W, z1 + Z, top - 1, H)
  // A tool wall and a lift in the middle bay, so it reads as a workshop.
  ms.box(x0 + bw + 2.2, z1 - 6, x0 + bw + 2.6, z1 - 2.2, top, top + 2, S_METAL, 200, 60, 52)
  ms.box(x0 + 2 * bw - 2.6, z1 - 6, x0 + 2 * bw - 2.2, z1 - 2.2, top, top + 2, S_METAL, 200, 60, 52)
  ms.box(x0 + 1.4, z1 - 1.6, x0 + bw - 1.4, z1 - 0.7, top, top + 1.1, S_METAL, 70, 96, 150)
  ms.box(x1 - bw + 1.4, z1 - 1.6, x1 - 1.4, z1 - 0.7, top, top + 2.2, S_METAL, 120, 124, 130)
  // The pad: a lit ring on the forecourt.
  const px = lx + pad.u
  const pz = lz + pad.v
  const seg = 28
  let prev = -1
  let prev2 = -1
  for (let q = 0; q <= seg; q++) {
    const a = (q / seg) * Math.PI * 2
    const c = Math.cos(a)
    const s = Math.sin(a)
    const i0 = ms.v(px + c * 3.5, top + 0.035, pz + s * 3.5, 0, 1, 0, 0, 0, S_NEON, 255, 255, 255, 255)
    const i1 = ms.v(px + c * 4.0, top + 0.035, pz + s * 4.0, 0, 1, 0, 0, 0, S_NEON, 255, 255, 255, 255)
    if (prev >= 0) ms.quad(prev, i0, i1, prev2)
    prev = i0
    prev2 = i1
  }
  // Forecourt lamps.
  for (const side of [-1, 1]) {
    const lxp = px + side * 17
    lampPost(ms, lxp, pz - 4, top, -side, 0)
    sk.lamps.push(lxp - side * 1.5 + W, top + 6, pz - 4 + Z)
    sk.circles.push(lxp + W, pz - 4 + Z, 0.13, top - 1, top + 6.2)
  }
}

