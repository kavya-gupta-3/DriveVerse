/**
 * Houses in many styles: cottages, farmhouses with porches, brick
 * townhouses, modern flat-roofed boxes, Mediterranean villas, log chalets,
 * half-timbered houses, bungalows with garages and desert adobes. Each is
 * built from a few boxes and roof shapes, with real windows (frames,
 * glazing bars, sills, shutters), a door, a chimney and the odd porch,
 * balcony or garage, in colours drawn from the style's own palettes.
 *
 * A village leans toward a few styles of its own (its "flavour"), the
 * climate leans further (adobe in the desert, chalets in the snow), and
 * every house still rolls its own dice, so no two streets look alike.
 *
 * Houses are built in a local frame whose front faces -z, then turned to
 * face the street: a quarter turn at a time, so every box stays square to
 * the world's axes (and to the colliders).
 */
import { MB, S_CONCRETE, S_HWALL, S_PANE, S_ROOF, S_TILES, T_BIRCH, T_BUSH, T_OAK } from './mesh'
import { lerp, type Rng } from './mathx'

/* Wall finishes (S_HWALL alpha, low four bits; see the structure shader). */
export const F_RENDER = 0
export const F_BRICK = 1
export const F_SIDING = 2
export const F_STONE = 3
export const F_TIMBER = 4
export const F_LOGS = 5
export const F_BOARDS = 6
export const F_PAINT = 7
export const F_DOOR = 8
export const F_GARAGE = 9
export const F_ADOBE = 10
export const F_SHUTTER = 11

/* Glazing (S_PANE alpha / 64). */
const G_ONE = 0
const G_FOUR = 1
const G_SIX = 2
const G_CASEMENT = 3

type RGB = readonly [number, number, number]

const RENDER: RGB[] = [[238, 234, 224], [234, 220, 190], [236, 214, 152], [232, 192, 162], [198, 208, 182], [192, 210, 216], [232, 198, 192], [204, 204, 200], [216, 172, 112]]
const BRICK: RGB[] = [[152, 66, 50], [124, 50, 42], [114, 76, 58], [206, 172, 122], [130, 126, 120], [178, 98, 64]]
const SIDING: RGB[] = [[238, 238, 232], [64, 80, 104], [152, 172, 142], [228, 202, 122], [162, 190, 208], [152, 54, 46], [152, 156, 158], [180, 208, 192], [72, 74, 78]]
const STONE: RGB[] = [[156, 152, 144], [188, 174, 150], [152, 130, 106], [128, 128, 124]]
const WOOD: RGB[] = [[178, 126, 74], [108, 74, 48], [130, 118, 102], [132, 72, 48]]
const TRIM: RGB[] = [[242, 242, 238], [234, 226, 206], [36, 36, 38], [42, 72, 54], [92, 62, 42], [112, 114, 118]]
const DOORS: RGB[] = [[152, 32, 32], [34, 48, 82], [36, 82, 54], [32, 32, 34], [122, 78, 46], [222, 172, 42], [42, 112, 122]]
const SHUTTERS: RGB[] = [[52, 92, 62], [62, 92, 132], [240, 240, 236], [36, 36, 38], [150, 166, 140], [120, 52, 40]]
const SLATE: RGB[] = [[80, 82, 88], [62, 62, 66], [96, 92, 90], [70, 76, 88]]
const CLAY: RGB[] = [[178, 88, 60], [150, 70, 50], [190, 112, 72]]
const TILE: RGB[] = [[114, 72, 60], [142, 58, 46], [100, 64, 54], [124, 98, 76]]
const METAL: RGB[] = [[58, 92, 68], [142, 42, 38], [72, 74, 80], [160, 162, 164]]
const ADOBE: RGB[] = [[198, 152, 106], [212, 172, 122], [186, 130, 92], [222, 190, 148]]

/** The styles; a house picks one. */
export const H_COTTAGE = 0
export const H_FARM = 1
export const H_TOWN = 2
export const H_MODERN = 3
export const H_MED = 4
export const H_CHALET = 5
export const H_TUDOR = 6
export const H_BUNGALOW = 7
export const H_ADOBE = 8
const N_STYLES = 9

/** Where a house stands: how dry and how snowy, and the village's own leaning (0..1). */
export interface Climate {
  dry: number
  snow: number
  flavour: number
}

export interface HouseSink {
  addBox: (x0: number, z0: number, x1: number, z1: number, y0: number, y1: number) => void
  plant: (kind: number, x: number, y: number, z: number, scale: number, yaw: number, tr: number, tg: number, tb: number) => void
}

/** The few styles each flavour of village leans toward (the rest still turn up). */
const FLAVOURS: number[][] = [
  [H_COTTAGE, H_TUDOR, H_TOWN],
  [H_FARM, H_BUNGALOW, H_MODERN],
  [H_MED, H_MODERN, H_TOWN],
  [H_CHALET, H_COTTAGE, H_FARM],
  [H_TOWN, H_MODERN, H_BUNGALOW, H_MED],
]

/** A style for one house. */
export function pickStyle(rng: Rng, cl: Climate): number {
  if (cl.dry > 0.5) return rng.chance(0.62) ? H_ADOBE : rng.chance(0.7) ? H_MED : H_MODERN
  if (cl.snow > 0.5 && rng.chance(0.55)) return rng.chance(0.75) ? H_CHALET : H_COTTAGE
  if (rng.chance(0.62)) {
    const f = FLAVOURS[Math.min(FLAVOURS.length - 1, Math.floor(cl.flavour * FLAVOURS.length))]
    return rng.pick(f)
  }
  let s = rng.int(N_STYLES)
  if (s === H_ADOBE) s = H_MED
  return s
}

/** Width (along the front) and depth of a style's house, before it is fitted to its plot. */
export function styleSize(style: number, rng: Rng): [number, number] {
  switch (style) {
    case H_COTTAGE: return [7.2 + rng.next() * 2, 6 + rng.next() * 1.4]
    case H_FARM: return [9 + rng.next() * 2.4, 7 + rng.next() * 1.2]
    case H_TOWN: return [6.4 + rng.next() * 1.8, 8.4 + rng.next() * 1.8]
    case H_MODERN: return [9.4 + rng.next() * 2.6, 8 + rng.next() * 2]
    case H_MED: return [8.4 + rng.next() * 2.6, 7.2 + rng.next() * 1.8]
    case H_CHALET: return [8.4 + rng.next() * 1.8, 8.6 + rng.next() * 1.6]
    case H_TUDOR: return [8.2 + rng.next() * 2, 7 + rng.next() * 1.2]
    case H_BUNGALOW: return [10 + rng.next() * 2.4, 7.4 + rng.next() * 1.4]
    default: return [8.2 + rng.next() * 2.6, 7.2 + rng.next() * 1.8]
  }
}

/* ---------------------------------------------------------------------- */
/* A frame turned to face the street                                      */
/* ---------------------------------------------------------------------- */

/**
 * Local x runs along the front, local z from the front (-z) to the back. `rot`: 0 front faces -z, 1 +z,
 * 2 -x, 3 +x (world). Every call takes local coordinates.
 */
class Frame {
  constructor(
    readonly ms: MB,
    readonly cx: number,
    readonly cz: number,
    readonly rot: number,
  ) {}

  x(lx: number, lz: number): number {
    const r = this.rot
    return this.cx + (r === 0 ? lx : r === 1 ? -lx : r === 2 ? lz : -lz)
  }

  z(lx: number, lz: number): number {
    const r = this.rot
    return this.cz + (r === 0 ? lz : r === 1 ? -lz : r === 2 ? -lx : lx)
  }

  nx(nx: number, nz: number): number {
    const r = this.rot
    return r === 0 ? nx : r === 1 ? -nx : r === 2 ? nz : -nz
  }

  nz(nx: number, nz: number): number {
    const r = this.rot
    return r === 0 ? nz : r === 1 ? -nz : r === 2 ? -nx : nx
  }

  /** A quad from four local corners (x, y, z each) facing (nx, ny, nz); uv from (u0, v0) to (u1, v1). */
  face(
    p: readonly number[], nx: number, ny: number, nz: number, u0: number, v0: number, u1: number, v1: number,
    mat: number, c: RGB, a: number,
  ): void {
    this.ms.face(
      this.x(p[0], p[2]), p[1], this.z(p[0], p[2]), this.x(p[3], p[5]), p[4], this.z(p[3], p[5]),
      this.x(p[6], p[8]), p[7], this.z(p[6], p[8]), this.x(p[9], p[11]), p[10], this.z(p[9], p[11]),
      this.nx(nx, nz), ny, this.nz(nx, nz), u0, v0, u1, v1, mat, c[0], c[1], c[2], a,
    )
  }

  /** A triangle (for gable ends), uv in metres along the wall and up from `vBase`. */
  tri(p: readonly number[], nx: number, nz: number, along: 'x' | 'z', vBase: number, mat: number, c: RGB, a: number): void {
    const ms = this.ms
    const wx = this.nx(nx, nz)
    const wz = this.nz(nx, nz)
    const id: number[] = []
    for (let k = 0; k < 3; k++) {
      const lx = p[k * 3]
      const y = p[k * 3 + 1]
      const lz = p[k * 3 + 2]
      id.push(ms.v(this.x(lx, lz), y, this.z(lx, lz), wx, 0, wz, along === 'x' ? lx : lz, y - vBase, mat, c[0], c[1], c[2], a))
    }
    // Face the normal.
    const f = ms.f
    const ax = f[id[0] * 7]
    const ay = f[id[0] * 7 + 1]
    const az = f[id[0] * 7 + 2]
    const ux = f[id[1] * 7] - ax
    const uy = f[id[1] * 7 + 1] - ay
    const uz = f[id[1] * 7 + 2] - az
    const vx = f[id[2] * 7] - ax
    const vy = f[id[2] * 7 + 1] - ay
    const vz = f[id[2] * 7 + 2] - az
    const cxn = uy * vz - uz * vy
    const czn = ux * vy - uy * vx
    if (cxn * wx + czn * wz >= 0) ms.tri(id[0], id[1], id[2])
    else ms.tri(id[0], id[2], id[1])
  }

  /** A box (world axis-aligned whatever the turn), walls with uv in metres from `vBase`, and a top. */
  box(lx0: number, lz0: number, lx1: number, lz1: number, y0: number, y1: number, mat: number, c: RGB, a: number, vBase = y0, topMat = -1, topC: RGB = c, topA = a): void {
    const xa = this.x(lx0, lz0)
    const xb = this.x(lx1, lz1)
    const za = this.z(lx0, lz0)
    const zb = this.z(lx1, lz1)
    const x0 = Math.min(xa, xb)
    const x1 = Math.max(xa, xb)
    const z0 = Math.min(za, zb)
    const z1 = Math.max(za, zb)
    this.ms.walls(x0, z0, x1, z1, y0, y1, vBase, mat, c[0], c[1], c[2], a)
    if (topMat !== -2) this.ms.top(x0, z0, x1, z1, y1, topMat < 0 ? mat : topMat, topC[0], topC[1], topC[2], topA)
  }

  /** The world box of a local one, for colliders. */
  world(lx0: number, lz0: number, lx1: number, lz1: number): [number, number, number, number] {
    const xa = this.x(lx0, lz0)
    const xb = this.x(lx1, lz1)
    const za = this.z(lx0, lz0)
    const zb = this.z(lx1, lz1)
    return [Math.min(xa, xb), Math.min(za, zb), Math.max(xa, xb), Math.max(za, zb)]
  }
}

/* ---------------------------------------------------------------------- */
/* Parts                                                                  */
/* ---------------------------------------------------------------------- */

const wallA = (finish: number, variant: number): number => finish + 16 * (variant & 15)
const paneA = (glazing: number, rng: Rng): number => glazing * 64 + rng.int(64)

interface Look {
  wall: RGB
  finish: number
  /** The upper floor's finish and colour, when it differs (half-timbering over brick, boards over stone). */
  upper: number
  upperC: RGB
  trim: RGB
  door: RGB
  shutter: RGB | null
  glazing: number
  roof: RGB
  /** Roof seed: 0 a metal roof, else tiles or slate. */
  roofA: number
  variant: number
  /** Window width and height, sill height above the floor, and the spacing between them. */
  ww: number
  wh: number
  sill: number
  gap: number
}

/**
 * Windows along one wall of the house at local z = zf (front, -z) or x = ±hw (sides) or z = +hd (back), one row per
 * floor. `skip` leaves a gap (the door) on the ground floor round that position along the wall.
 */
function windows(
  F: Frame, L: Look, rng: Rng, side: 0 | 1 | 2 | 3, hw: number, hd: number, base: number, floors: number, fh: number,
  lod: number, skip = NaN, skipW = 0,
): void {
  // side: 0 front (-z), 1 back (+z), 2 left (-x), 3 right (+x)
  const len = side < 2 ? hw * 2 : hd * 2
  const n = Math.max(1, Math.floor((len - 1.4) / L.gap))
  const step = len / n
  const off = 0.035
  for (let fl = 0; fl < floors; fl++) {
    const y0 = base + fl * fh + L.sill
    const y1 = y0 + L.wh
    for (let i = 0; i < n; i++) {
      const t = -len / 2 + step * (i + 0.5)
      if (fl === 0 && Math.abs(t - skip) < (skipW + L.ww) / 2 + 0.3) continue
      const a = t - L.ww / 2
      const b = t + L.ww / 2
      // corners along the wall, out from it by `o`
      const pt = (u: number, y: number, o: number): number[] =>
        side === 0 ? [u, y, -hd - o] : side === 1 ? [-u, y, hd + o] : side === 2 ? [-hw - o, y, -u] : [hw + o, y, u]
      const nrm = side === 0 ? [0, -1] : side === 1 ? [0, 1] : side === 2 ? [-1, 0] : [1, 0]
      F.face([...pt(a, y0, off), ...pt(b, y0, off), ...pt(b, y1, off), ...pt(a, y1, off)], nrm[0], 0, nrm[1], 0, 0, 1, 1, S_PANE, L.trim, paneA(L.glazing, rng))
      if (lod > 1) continue
      // the sill: its top and its front
      const s0 = a - 0.08
      const s1 = b + 0.08
      F.face([...pt(s0, y0, 0), ...pt(s1, y0, 0), ...pt(s1, y0, 0.12), ...pt(s0, y0, 0.12)], 0, 1, 0, 0, 0, s1 - s0, 0.12, S_HWALL, L.trim, wallA(F_PAINT, 0))
      F.face([...pt(s0, y0 - 0.07, 0.12), ...pt(s1, y0 - 0.07, 0.12), ...pt(s1, y0, 0.12), ...pt(s0, y0, 0.12)], nrm[0], 0, nrm[1], 0, 0, s1 - s0, 0.07, S_HWALL, L.trim, wallA(F_PAINT, 0))
      if (L.shutter) {
        const sw = L.ww * 0.5
        F.face([...pt(a - sw - 0.04, y0, 0.05), ...pt(a - 0.04, y0, 0.05), ...pt(a - 0.04, y1, 0.05), ...pt(a - sw - 0.04, y1, 0.05)], nrm[0], 0, nrm[1], 0, 0, sw, L.wh, S_HWALL, L.shutter, wallA(F_SHUTTER, 0))
        F.face([...pt(b + 0.04, y0, 0.05), ...pt(b + sw + 0.04, y0, 0.05), ...pt(b + sw + 0.04, y1, 0.05), ...pt(b + 0.04, y1, 0.05)], nrm[0], 0, nrm[1], 0, 0, sw, L.wh, S_HWALL, L.shutter, wallA(F_SHUTTER, 0))
      } else if (L.finish === F_BRICK || L.finish === F_STONE) {
        // a lintel
        F.face([...pt(a - 0.1, y1, 0.02), ...pt(b + 0.1, y1, 0.02), ...pt(b + 0.1, y1 + 0.16, 0.02), ...pt(a - 0.1, y1 + 0.16, 0.02)], nrm[0], 0, nrm[1], 0, 0, b - a + 0.2, 0.16, S_HWALL, L.finish === F_BRICK ? [196, 190, 176] : L.trim, wallA(F_PAINT, 0))
      }
    }
  }
}

/** The front door at local x = dx in the front wall, with its frame and a step. */
function door(F: Frame, L: Look, dx: number, hd: number, base: number, wide = 1.0): void {
  const h = 2.15
  const fr = 0.09
  F.face([dx - wide / 2 - fr, base, -hd - 0.025, dx + wide / 2 + fr, base, -hd - 0.025, dx + wide / 2 + fr, base + h + fr, -hd - 0.025, dx - wide / 2 - fr, base + h + fr, -hd - 0.025],
    0, 0, -1, 0, 0, wide + 2 * fr, h + fr, S_HWALL, L.trim, wallA(F_PAINT, 0))
  F.face([dx - wide / 2, base, -hd - 0.04, dx + wide / 2, base, -hd - 0.04, dx + wide / 2, base + h, -hd - 0.04, dx - wide / 2, base + h, -hd - 0.04],
    0, 0, -1, 0, 0, wide, h, S_HWALL, L.door, wallA(F_DOOR, 0))
  F.box(dx - wide / 2 - 0.4, -hd - 0.9, dx + wide / 2 + 0.4, -hd, base - 0.3, base - 0.02, S_CONCRETE, [176, 172, 164], 255)
}

/**
 * A pitched roof over the local rectangle [-hw, hw] x [-hd, hd] at height y: `ridgeX` runs its ridge along x (slopes
 * to the front and back), else along z (a gable to the street). `hip` slopes the ends too. The gable ends wear the
 * walls' finish (`gc`, `ga`), `vBase` is their uv's ground.
 */
function pitched(
  F: Frame, hw: number, hd: number, y: number, rise: number, over: number, ridgeX: boolean, hip: boolean,
  c: RGB, a: number, gc: RGB, ga: number, vBase: number,
): void {
  // Work in "along / across": the ridge runs along, the slopes fall across.
  const al = ridgeX ? hw : hd
  const ac = ridgeX ? hd : hw
  const A = al + over
  const C = ac + over
  // the slopes rest on the walls' top edges and run on past them by `over`
  const yb = y - over * (rise / ac)
  const top = y + rise
  // the ridge's ends: pulled in by the run of a slope when hipped
  const r = hip ? Math.min(al - 0.2, ac) + over * 0.4 : A
  const P = (u: number, yy: number, v: number): number[] => (ridgeX ? [u, yy, v] : [v, yy, u])
  const slopeL = Math.hypot(C, top - yb)
  // across = -C side (front for ridgeX) and +C side
  for (const s of [-1, 1]) {
    const nx = ridgeX ? 0 : s * (top - yb)
    const nz = ridgeX ? s * (top - yb) : 0
    F.face([...P(-A, yb, s * C), ...P(A, yb, s * C), ...P(r, top, 0), ...P(-r, top, 0)], nx, C, nz, 0, 0, 2 * A, slopeL, S_TILES, s < 0 ? c : dim(c, 0.94), a)
  }
  if (hip) {
    const hl = Math.hypot(A - r, top - yb)
    for (const s of [-1, 1]) {
      const nx = ridgeX ? s * (top - yb) * 1.0 : 0
      const nz = ridgeX ? 0 : s * (top - yb)
      const tri = [...P(s * A, yb, -C), ...P(s * A, yb, C), ...P(s * r, top, 0)]
      F.face([...tri.slice(0, 6), ...tri.slice(6), ...tri.slice(6)], nx, A - r, nz, 0, 0, 2 * C, hl, S_TILES, dim(c, 0.97), a)
    }
    return
  }
  // gable ends: wall triangles over the walls' tops
  for (const s of [-1, 1]) {
    const p = [...P(s * al, y, -ac), ...P(s * al, y, ac), ...P(s * al, top, 0)]
    F.tri(p, ridgeX ? s : 0, ridgeX ? 0 : s, ridgeX ? 'z' : 'x', vBase, S_HWALL, gc, ga)
    // the verge: the roof's edge seen from the end, a dark board under the overhang
    if (over > 0.05) {
      F.face([...P(s * A, yb - 0.12, -C), ...P(s * A, top - 0.12, 0), ...P(s * A, top, 0), ...P(s * A, yb, -C)], ridgeX ? s : 0, 0, ridgeX ? 0 : s, 0, 0, 1, 1, S_HWALL, [60, 56, 52], wallA(F_PAINT, 0))
      F.face([...P(s * A, yb - 0.12, C), ...P(s * A, top - 0.12, 0), ...P(s * A, top, 0), ...P(s * A, yb, C)], ridgeX ? s : 0, 0, ridgeX ? 0 : s, 0, 0, 1, 1, S_HWALL, [60, 56, 52], wallA(F_PAINT, 0))
    }
  }
}

function dim(c: RGB, k: number): RGB {
  return [c[0] * k, c[1] * k, c[2] * k]
}

/** A flat roof: a slab that overhangs (`over` > 0) or a parapet round the edge. */
function flat(F: Frame, hw: number, hd: number, y: number, over: number, parapet: number, c: RGB, a: number, roof: RGB): void {
  if (over > 0) {
    F.box(-hw - over, -hd - over, hw + over, hd + over, y, y + 0.28, S_HWALL, c, a, y, S_ROOF, roof, 255)
    // the underside of the overhang
    F.face([-hw - over, y, -hd - over, hw + over, y, -hd - over, hw + over, y, hd + over, -hw - over, y, hd + over], 0, -1, 0, 0, 0, 1, 1, S_HWALL, dim(c, 0.8), wallA(F_PAINT, 0))
    return
  }
  F.face([-hw, y + 0.05, -hd, hw, y + 0.05, -hd, hw, y + 0.05, hd, -hw, y + 0.05, hd], 0, 1, 0, -hw, -hd, hw, hd, S_ROOF, roof, 255)
  const t = 0.22
  F.box(-hw, -hd, hw, -hd + t, y, y + parapet, S_HWALL, c, a, y - 3)
  F.box(-hw, hd - t, hw, hd, y, y + parapet, S_HWALL, c, a, y - 3)
  F.box(-hw, -hd + t, -hw + t, hd - t, y, y + parapet, S_HWALL, c, a, y - 3)
  F.box(hw - t, -hd + t, hw, hd - t, y, y + parapet, S_HWALL, c, a, y - 3)
}

function chimney(F: Frame, x: number, z: number, y0: number, y1: number, c: RGB, a: number): void {
  F.box(x - 0.36, z - 0.36, x + 0.36, z + 0.36, y0, y1, S_HWALL, c, a)
  F.box(x - 0.44, z - 0.44, x + 0.44, z + 0.44, y1, y1 + 0.14, S_HWALL, [96, 94, 90], wallA(F_PAINT, 0))
  F.box(x - 0.12, z - 0.12, x + 0.12, z + 0.12, y1 + 0.14, y1 + 0.42, S_HWALL, [150, 90, 70], wallA(F_PAINT, 0))
}

/** A porch across the front: a deck, posts and a sloping roof against the wall. */
function porch(F: Frame, L: Look, x0: number, x1: number, hd: number, base: number, depth: number, top: number, roof: RGB, roofA: number): void {
  F.box(x0, -hd - depth, x1, -hd, base - 0.3, base + 0.05, S_HWALL, [150, 142, 130], wallA(F_BOARDS, 3), base - 0.3, S_HWALL, [168, 150, 124], wallA(F_BOARDS, 5))
  const n = Math.max(2, Math.round((x1 - x0) / 2.4) + 1)
  for (let i = 0; i < n; i++) {
    const x = lerp(x0 + 0.15, x1 - 0.15, i / (n - 1))
    F.box(x - 0.08, -hd - depth + 0.12, x + 0.08, -hd - depth + 0.28, base + 0.05, top - 0.25, S_HWALL, L.trim, wallA(F_PAINT, 0))
  }
  const lo = top - 0.5
  const yl = Math.hypot(depth + 0.3, 0.5)
  F.face([x0 - 0.2, lo, -hd - depth - 0.3, x1 + 0.2, lo, -hd - depth - 0.3, x1 + 0.2, top, -hd, x0 - 0.2, top, -hd], 0, depth + 0.3, -0.5, 0, 0, x1 - x0 + 0.4, yl, S_TILES, roof, roofA)
  F.face([x0 - 0.2, lo - 0.08, -hd - depth - 0.3, x1 + 0.2, lo - 0.08, -hd - depth - 0.3, x1 + 0.2, top - 0.08, -hd, x0 - 0.2, top - 0.08, -hd], 0, -1, 0, 0, 0, 1, 1, S_HWALL, L.trim, wallA(F_PAINT, 0))
  F.face([x0 - 0.2, lo - 0.25, -hd - depth - 0.3, x1 + 0.2, lo - 0.25, -hd - depth - 0.3, x1 + 0.2, lo, -hd - depth - 0.3, x0 - 0.2, lo, -hd - depth - 0.3], 0, 0, -1, 0, 0, 1, 1, S_HWALL, L.trim, wallA(F_PAINT, 0))
}

/** A balcony on the front at floor height y: a slab and a solid rail. */
function balcony(F: Frame, x0: number, x1: number, hd: number, y: number, depth: number, rail: RGB, railA: number, slab: RGB): void {
  F.box(x0, -hd - depth, x1, -hd, y - 0.2, y, S_HWALL, slab, wallA(F_PAINT, 0))
  F.face([x0, y - 0.2, -hd - depth, x1, y - 0.2, -hd - depth, x1, y - 0.2, -hd, x0, y - 0.2, -hd], 0, -1, 0, 0, 0, 1, 1, S_HWALL, dim(slab, 0.75), wallA(F_PAINT, 0))
  const t = 0.06
  F.box(x0, -hd - depth, x1, -hd - depth + t, y, y + 1.0, S_HWALL, rail, railA, y)
  F.box(x0, -hd - depth + t, x0 + t, -hd, y, y + 1.0, S_HWALL, rail, railA, y)
  F.box(x1 - t, -hd - depth + t, x1, -hd, y, y + 1.0, S_HWALL, rail, railA, y)
}

/** A garage on one side (local x from gx0 to gx1), flush with the front. */
function garage(F: Frame, L: Look, gx0: number, gx1: number, hd: number, base: number, depth: number, sk: HouseSink, W: number, Z: number): void {
  const h = 2.9
  const zb = -hd + depth
  F.box(gx0, -hd, gx1, zb, base, base + h, S_HWALL, L.wall, wallA(L.finish, L.variant), base, -2)
  const gc = (gx0 + gx1) / 2
  flat(new Frame(F.ms, F.x(gc, -hd + depth / 2), F.z(gc, -hd + depth / 2), F.rot), (gx1 - gx0) / 2, depth / 2, base + h, 0, 0.35, L.wall, wallA(L.finish, L.variant), [86, 86, 90])
  const dw = Math.min(2.8, gx1 - gx0 - 0.8)
  F.face([gc - dw / 2, base, -hd - 0.03, gc + dw / 2, base, -hd - 0.03, gc + dw / 2, base + 2.25, -hd - 0.03, gc - dw / 2, base + 2.25, -hd - 0.03], 0, 0, -1, 0, 0, dw, 2.25, S_HWALL, L.trim[0] < 100 ? [196, 196, 192] : L.trim, wallA(F_GARAGE, 0))
  const wb = F.world(gx0, -hd, gx1, zb)
  sk.addBox(wb[0] + W, wb[1] + Z, wb[2] + W, wb[3] + Z, base - 1, base + h)
}

/* ---------------------------------------------------------------------- */
/* The house                                                              */
/* ---------------------------------------------------------------------- */

function looks(style: number, rng: Rng): Look {
  const L: Look = {
    wall: rng.pick(RENDER), finish: F_RENDER, upper: -1, upperC: [0, 0, 0], trim: rng.pick(TRIM), door: rng.pick(DOORS),
    shutter: null, glazing: G_FOUR, roof: rng.pick(SLATE), roofA: 1 + rng.int(254), variant: rng.int(16),
    ww: 1.1, wh: 1.35, sill: 0.95, gap: 2.8,
  }
  if (L.trim[0] < 60 && L.trim[1] < 60) L.trim = rng.chance(0.5) ? L.trim : TRIM[0]
  switch (style) {
    case H_COTTAGE:
      if (rng.chance(0.3)) {
        L.finish = F_STONE
        L.wall = rng.pick(STONE)
      }
      L.roof = rng.chance(0.6) ? rng.pick(SLATE) : rng.pick(TILE)
      L.shutter = rng.chance(0.5) ? rng.pick(SHUTTERS) : null
      L.ww = 0.95
      L.wh = 1.15
      L.gap = 2.6
      break
    case H_FARM:
      L.finish = F_SIDING
      L.wall = rng.pick(SIDING)
      L.trim = L.wall[0] > 220 && L.wall[2] > 220 ? [52, 56, 60] : TRIM[0]
      L.glazing = G_SIX
      L.ww = 0.95
      L.wh = 1.55
      L.gap = 2.4
      if (rng.chance(0.25)) {
        L.roof = rng.pick(METAL)
        L.roofA = 0
      }
      L.shutter = rng.chance(0.35) ? rng.pick(SHUTTERS) : null
      break
    case H_TOWN:
      L.finish = F_BRICK
      L.wall = rng.pick(BRICK)
      L.trim = TRIM[rng.chance(0.75) ? 0 : 1]
      L.glazing = G_SIX
      L.ww = 0.95
      L.wh = 1.7
      L.gap = 2.0
      break
    case H_MODERN:
      L.wall = rng.chance(0.7) ? [236, 236, 232] : rng.pick([[200, 200, 198], [84, 86, 90], [222, 214, 200]] as RGB[])
      L.trim = rng.chance(0.6) ? [40, 42, 46] : [120, 122, 126]
      L.door = rng.chance(0.5) ? [44, 44, 48] : rng.pick(WOOD)
      L.glazing = G_ONE
      L.ww = 2.2 + rng.next() * 0.8
      L.wh = 1.6
      L.sill = 0.6
      L.gap = 3.6
      L.upper = rng.chance(0.55) ? F_BOARDS : -1
      L.upperC = rng.pick(WOOD)
      break
    case H_MED:
      L.wall = rng.pick([[240, 236, 226], [236, 214, 160], [232, 196, 160], [222, 178, 120], [236, 222, 204]] as RGB[])
      L.roof = rng.pick(CLAY)
      L.shutter = rng.chance(0.7) ? rng.pick([[52, 92, 62], [62, 102, 150], [70, 130, 140], [150, 166, 140]] as RGB[]) : null
      L.glazing = G_CASEMENT
      L.ww = 0.9
      L.wh = 1.5
      L.gap = 2.6
      L.trim = rng.chance(0.6) ? TRIM[0] : TRIM[4]
      L.door = rng.pick(WOOD)
      break
    case H_CHALET:
      L.finish = rng.chance(0.55) ? F_LOGS : F_BOARDS
      L.wall = rng.pick(WOOD)
      if (rng.chance(0.4)) {
        // stone below, wood above
        L.upper = L.finish
        L.upperC = L.wall
        L.finish = F_STONE
        L.wall = rng.pick(STONE)
      }
      L.roof = rng.chance(0.5) ? rng.pick(SLATE) : rng.pick(METAL)
      L.roofA = rng.chance(0.4) ? 0 : L.roofA
      L.trim = rng.chance(0.5) ? TRIM[0] : [90, 60, 40]
      L.shutter = rng.chance(0.55) ? rng.pick([[150, 40, 34], [40, 80, 52], [240, 240, 236]] as RGB[]) : null
      L.door = rng.pick(WOOD)
      L.ww = 1.0
      L.wh = 1.3
      L.gap = 2.6
      break
    case H_TUDOR:
      L.finish = rng.chance(0.6) ? F_BRICK : F_STONE
      L.wall = L.finish === F_BRICK ? rng.pick(BRICK.slice(0, 3)) : rng.pick(STONE)
      L.upper = F_TIMBER
      L.upperC = rng.pick([[236, 228, 206], [238, 236, 228], [226, 212, 176]] as RGB[])
      L.roof = rng.chance(0.6) ? rng.pick(SLATE) : rng.pick(TILE)
      L.trim = rng.chance(0.6) ? [40, 30, 24] : TRIM[0]
      L.glazing = G_SIX
      L.ww = 1.0
      L.wh = 1.3
      L.gap = 2.5
      break
    case H_BUNGALOW:
      if (rng.chance(0.5)) {
        L.finish = F_BRICK
        L.wall = rng.pick(BRICK)
      } else {
        L.finish = F_SIDING
        L.wall = rng.pick(SIDING)
      }
      L.roof = rng.chance(0.7) ? rng.pick(SLATE) : rng.pick(TILE)
      L.glazing = rng.chance(0.5) ? G_ONE : G_FOUR
      L.ww = 1.4
      L.wh = 1.3
      L.gap = 3.0
      break
    case H_ADOBE:
      L.finish = F_ADOBE
      L.wall = rng.pick(ADOBE)
      L.trim = rng.pick([[52, 120, 150], [40, 150, 150], [120, 70, 40], [242, 242, 238]] as RGB[])
      L.door = rng.pick(WOOD)
      L.glazing = rng.chance(0.5) ? G_ONE : G_CASEMENT
      L.ww = 0.9
      L.wh = 1.1
      L.gap = 2.8
      break
  }
  return L
}

/**
 * One house, centred at (cx, cz) (tile-local), its front toward `rot` (0 -z, 1 +z, 2 -x, 3 +x), on ground at height
 * `ground` (its floor a step above). `w` x `d` is its size across and along the plot (local frame); `yard` is the
 * clear ground in front of it for a fence and a path (0 for none), `spare` the free width either side (a garage
 * needs 4.6 m). Colliders go in world coordinates: (W, Z) is the tile's offset.
 */
export function buildHouse(
  ms: MB, style: number, cx: number, cz: number, rot: number, w: number, d: number, ground: number, rng: Rng, sk: HouseSink,
  W: number, Z: number, lod: number, yard: number, spare: number,
): void {
  const base = ground + 0.25
  const F = new Frame(ms, cx, cz, rot)
  const L = looks(style, rng)
  const hw = w / 2
  const hd = d / 2
  const wa = wallA(L.finish, L.variant)
  const ua = L.upper >= 0 ? wallA(L.upper, L.variant) : wa
  const uc = L.upper >= 0 ? L.upperC : L.wall
  const fh = 2.9
  let floors = 1
  let roofY = 0
  let ridge = 0
  // a footing all round
  F.box(-hw - 0.25, -hd - 0.25, hw + 0.25, hd + 0.25, base - 0.6, base + 0.02, S_CONCRETE, [150, 146, 138], 255)
  const collide = (x0: number, z0: number, x1: number, z1: number, top: number): void => {
    const b = F.world(x0, z0, x1, z1)
    sk.addBox(b[0] + W, b[1] + Z, b[2] + W, b[3] + Z, base - 1, top)
  }
  const doorX = style === H_TOWN ? (rng.chance(0.5) ? -1 : 1) * (hw - 1.3) : (rng.next() - 0.5) * Math.min(1.6, w * 0.2)

  switch (style) {
    case H_COTTAGE: {
      floors = 1
      roofY = base + fh + 0.2
      F.box(-hw, -hd, hw, hd, base, roofY, S_HWALL, L.wall, wa, base, -2)
      windows(F, L, rng, 0, hw, hd, base, 1, fh, lod, doorX, 1)
      windows(F, L, rng, 1, hw, hd, base, 1, fh, lod)
      windows(F, L, rng, 2, hw, hd, base, 1, fh, lod)
      windows(F, L, rng, 3, hw, hd, base, 1, fh, lod)
      door(F, L, doorX, hd, base)
      const rise = hd * (1.0 + rng.next() * 0.25)
      pitched(F, hw, hd, roofY, rise, 0.4, true, false, L.roof, L.roofA, L.wall, wa, base)
      ridge = roofY + rise
      // a small gabled hood over the door
      pitched(new Frame(ms, F.x(doorX, -hd - 0.5), F.z(doorX, -hd - 0.5), rot), 0.8, 0.5, base + 2.45, 0.45, 0.08, false, false, L.roof, L.roofA, L.trim, wallA(F_PAINT, 0), base)
      // dormers in the roof: a box with a window and a little gable
      if (rng.chance(0.45) && w > 7.6) {
        for (const s of [-1, 1]) {
          const x = s * hw * 0.45
          const z0 = -hd + hd * 0.35
          const y0 = roofY + rise * 0.3
          F.box(x - 0.7, z0, x + 0.7, z0 + 1.2, y0 - 0.6, y0 + 1.1, S_HWALL, L.wall, wa, y0 - 0.6, -2)
          F.face([x - 0.45, y0 + 0.05, z0 - 0.03, x + 0.45, y0 + 0.05, z0 - 0.03, x + 0.45, y0 + 0.9, z0 - 0.03, x - 0.45, y0 + 0.9, z0 - 0.03], 0, 0, -1, 0, 0, 1, 1, S_PANE, L.trim, paneA(L.glazing, rng))
          pitched(new Frame(ms, F.x(x, z0 + 0.6), F.z(x, z0 + 0.6), rot), 0.7, 0.6, y0 + 1.1, 0.55, 0.12, false, false, L.roof, L.roofA, L.wall, wa, y0)
        }
      }
      chimney(F, (rng.chance(0.5) ? -1 : 1) * (hw - 0.6), 0.3, roofY, ridge + 0.6, L.finish === F_STONE ? L.wall : BRICK[0], wallA(L.finish === F_STONE ? F_STONE : F_BRICK, L.variant))
      collide(-hw, -hd, hw, hd, ridge)
      break
    }
    case H_FARM: {
      floors = 2
      roofY = base + floors * fh + 0.2
      F.box(-hw, -hd, hw, hd, base, roofY, S_HWALL, L.wall, wa, base, -2)
      const symX = 0
      windows(F, L, rng, 0, hw, hd, base, floors, fh, lod, symX, 1.2)
      windows(F, L, rng, 1, hw, hd, base, floors, fh, lod)
      windows(F, L, rng, 2, hw, hd, base, floors, fh, lod)
      windows(F, L, rng, 3, hw, hd, base, floors, fh, lod)
      door(F, L, symX, hd, base, 1.1)
      const rise = hd * (0.7 + rng.next() * 0.25)
      pitched(F, hw, hd, roofY, rise, 0.45, true, rng.chance(0.25), L.roof, L.roofA, L.wall, wa, base)
      ridge = roofY + rise
      porch(F, L, -hw + (rng.chance(0.5) ? 0 : hw * 0.4), hw, hd, base, 2.2, base + fh + 0.1, L.roof, L.roofA)
      chimney(F, hw - 0.7, 0.6, roofY, ridge + 0.7, BRICK[rng.int(3)], wallA(F_BRICK, L.variant))
      collide(-hw, -hd - 2.3, hw, hd, ridge)
      break
    }
    case H_TOWN: {
      floors = rng.chance(0.4) ? 3 : 2
      roofY = base + floors * fh + 0.3
      F.box(-hw, -hd, hw, hd, base + 0.45, roofY, S_HWALL, L.wall, wa, base, -2)
      F.box(-hw, -hd, hw, hd, base, base + 0.45, S_HWALL, [120, 116, 108], wallA(F_STONE, L.variant), base, -2)
      windows(F, L, rng, 0, hw, hd, base + 0.45, floors, fh, lod, doorX, 1)
      windows(F, L, rng, 1, hw, hd, base + 0.45, floors, fh, lod)
      if (rng.chance(0.5)) windows(F, L, rng, 2, hw, hd, base + 0.45, floors, fh, lod)
      if (rng.chance(0.5)) windows(F, L, rng, 3, hw, hd, base + 0.45, floors, fh, lod)
      door(F, L, doorX, hd, base + 0.45)
      // a stone band at each floor and a cornice
      for (let fl = 1; fl <= floors; fl++) {
        const y = fl === floors ? roofY - 0.2 : base + 0.45 + fl * fh - 0.1
        F.box(-hw - 0.06, -hd - 0.06, hw + 0.06, hd + 0.06, y, y + 0.2, S_HWALL, [214, 208, 194], wallA(F_PAINT, 0), y, -2)
      }
      if (rng.chance(0.5)) {
        // a gable to the street
        const rise = hw * (0.9 + rng.next() * 0.3)
        pitched(F, hw, hd, roofY, rise, 0.25, false, false, L.roof, L.roofA, L.wall, wa, base)
        ridge = roofY + rise
      } else {
        const rise = hd * 0.55
        pitched(F, hw, hd, roofY, rise, 0.3, true, true, L.roof, L.roofA, L.wall, wa, base)
        ridge = roofY + rise
      }
      // a bay window on the ground floor
      if (rng.chance(0.45) && lod < 2) {
        const bx = -doorX * 0.9
        F.box(bx - 1.1, -hd - 0.7, bx + 1.1, -hd, base + 0.45, base + 0.45 + fh - 0.2, S_HWALL, L.wall, wa, base, -2)
        F.face([bx - 0.85, base + 1.2, -hd - 0.73, bx + 0.85, base + 1.2, -hd - 0.73, bx + 0.85, base + 2.85, -hd - 0.73, bx - 0.85, base + 2.85, -hd - 0.73], 0, 0, -1, 0, 0, 1, 1, S_PANE, L.trim, paneA(G_SIX, rng))
        F.box(bx - 1.2, -hd - 0.8, bx + 1.2, -hd, base + 0.45 + fh - 0.2, base + 0.45 + fh, S_HWALL, L.trim, wallA(F_PAINT, 0))
      }
      chimney(F, doorX > 0 ? -hw + 0.5 : hw - 0.5, hd * 0.3, roofY, ridge + 0.8, L.wall, wa)
      collide(-hw, -hd - 0.8, hw, hd, ridge)
      break
    }
    case H_MODERN: {
      floors = 2
      const h1 = base + fh + 0.1
      const h2 = h1 + fh + 0.1
      // the ground floor box, and the upper one shifted sideways and forward
      const sh = (rng.chance(0.5) ? -1 : 1) * w * (0.1 + rng.next() * 0.12)
      const fw2 = hw * (0.72 + rng.next() * 0.2)
      F.box(-hw, -hd, hw, hd, base, h1, S_HWALL, L.wall, wa, base, -2)
      windows(F, L, rng, 0, hw, hd, base, 1, fh, lod, doorX, 1.2)
      windows(F, L, rng, 1, hw, hd, base, 1, fh, lod)
      windows(F, L, rng, 2, hw, hd, base, 1, fh, lod)
      windows(F, L, rng, 3, hw, hd, base, 1, fh, lod)
      door(F, L, doorX, hd, base, 1.1)
      flat(F, hw, hd, h1, 0, 0.3, L.wall, wa, [96, 96, 100])
      const F2 = new Frame(ms, F.x(sh, -0.6), F.z(sh, -0.6), rot)
      const hd2 = hd * 0.85
      F2.box(-fw2, -hd2, fw2, hd2, h1, h2, S_HWALL, uc, ua, h1, -2)
      const L2: Look = { ...L, ww: L.ww * 1.15, wh: 1.9, sill: 0.4 }
      windows(F2, L2, rng, 0, fw2, hd2, h1, 1, fh, lod)
      windows(F2, L2, rng, 1, fw2, hd2, h1, 1, fh, lod)
      windows(F2, L, rng, 2, fw2, hd2, h1, 1, fh, lod)
      windows(F2, L, rng, 3, fw2, hd2, h1, 1, fh, lod)
      flat(F2, fw2, hd2, h2, 0.45, 0, L.wall, wallA(F_PAINT, 0), [90, 90, 94])
      ridge = h2 + 0.3
      if (spare >= 4.6 && rng.chance(0.5)) {
        const s = rng.chance(0.5) ? -1 : 1
        garage(F, L, s < 0 ? -hw - 4.2 : hw, s < 0 ? -hw : hw + 4.2, hd, base, Math.min(d, 6.5), sk, W, Z)
      }
      collide(-hw, -hd, hw, hd, ridge)
      break
    }
    case H_MED: {
      floors = rng.chance(0.6) ? 2 : 1
      roofY = base + floors * fh + 0.15
      F.box(-hw, -hd, hw, hd, base, roofY, S_HWALL, L.wall, wa, base, -2)
      windows(F, L, rng, 0, hw, hd, base, floors, fh, lod, doorX, 1.2)
      windows(F, L, rng, 1, hw, hd, base, floors, fh, lod)
      windows(F, L, rng, 2, hw, hd, base, floors, fh, lod)
      windows(F, L, rng, 3, hw, hd, base, floors, fh, lod)
      door(F, L, doorX, hd, base, 1.1)
      const rise = Math.min(hw, hd) * 0.42
      pitched(F, hw, hd, roofY, rise, 0.5, true, true, L.roof, L.roofA, L.wall, wa, base)
      ridge = roofY + rise
      if (floors === 2 && rng.chance(0.6) && lod < 2) balcony(F, -hw * 0.6, hw * 0.6, hd, base + fh + 0.1, 1.0, L.wall, wa, [222, 216, 204])
      chimney(F, hw * 0.5, hd * 0.4, roofY, ridge + 0.5, L.wall, wa)
      collide(-hw, -hd, hw, hd, ridge)
      break
    }
    case H_CHALET: {
      floors = 2
      roofY = base + floors * fh
      const split = L.upper >= 0
      F.box(-hw, -hd, hw, hd, base, split ? base + fh : roofY, S_HWALL, L.wall, wa, base, -2)
      if (split) F.box(-hw, -hd, hw, hd, base + fh, roofY, S_HWALL, uc, ua, base, -2)
      windows(F, L, rng, 0, hw, hd, base, floors, fh, lod, doorX, 1)
      windows(F, L, rng, 1, hw, hd, base, floors, fh, lod)
      windows(F, L, rng, 2, hw, hd, base, 1, fh, lod)
      windows(F, L, rng, 3, hw, hd, base, 1, fh, lod)
      door(F, L, doorX, hd, base)
      // a wide gable to the street, deep eaves
      const rise = hw * (0.55 + rng.next() * 0.2)
      pitched(F, hw, hd, roofY, rise, 1.0, false, false, L.roof, L.roofA, uc, ua, base)
      ridge = roofY + rise
      if (lod < 2) balcony(F, -hw - 0.2, hw + 0.2, hd, base + fh, 1.2, uc, wallA(F_BOARDS, L.variant), [120, 90, 60])
      chimney(F, hw * 0.4, hd * 0.3, roofY, ridge + 0.4, STONE[0], wallA(F_STONE, L.variant))
      collide(-hw, -hd - 1.2, hw, hd, ridge)
      break
    }
    case H_TUDOR: {
      floors = 2
      roofY = base + floors * fh + 0.2
      F.box(-hw, -hd, hw, hd, base, base + fh, S_HWALL, L.wall, wa, base, -2)
      // the upper floor jetties out over the lower
      const j = 0.35
      F.box(-hw - j * 0.3, -hd - j, hw + j * 0.3, hd, base + fh, roofY, S_HWALL, uc, ua, base, -2)
      F.face([-hw - j * 0.3, base + fh, -hd - j, hw + j * 0.3, base + fh, -hd - j, hw + j * 0.3, base + fh, -hd, -hw - j * 0.3, base + fh, -hd], 0, -1, 0, 0, 0, 1, 1, S_HWALL, [40, 28, 20], wallA(F_PAINT, 0))
      windows(F, L, rng, 0, hw, hd, base, 1, fh, lod, doorX, 1)
      windows(new Frame(ms, F.x(0, -j / 2), F.z(0, -j / 2), rot), L, rng, 0, hw, hd + j / 2, base + fh, 1, fh, lod)
      windows(F, L, rng, 1, hw, hd, base, floors, fh, lod)
      windows(F, L, rng, 2, hw, hd, base, 1, fh, lod)
      windows(F, L, rng, 3, hw, hd, base, 1, fh, lod)
      windows(F, L, rng, 2, hw + j * 0.3, hd, base + fh, 1, fh, lod)
      windows(F, L, rng, 3, hw + j * 0.3, hd, base + fh, 1, fh, lod)
      door(F, L, doorX, hd, base)
      const rise = hd * (1.05 + rng.next() * 0.2)
      pitched(new Frame(ms, F.x(0, -j / 2), F.z(0, -j / 2), rot), hw + j * 0.3, hd + j / 2, roofY, rise, 0.35, true, false, L.roof, L.roofA, uc, ua, base)
      ridge = roofY + rise
      // a cross gable over the front
      if (rng.chance(0.6) && lod < 2) {
        const gx = -doorX * 0.6
        const F3 = new Frame(ms, F.x(gx, -hd * 0.5 - j / 2), F.z(gx, -hd * 0.5 - j / 2), rot)
        pitched(F3, 1.5, hd * 0.5 + j / 2, roofY, rise * 0.75, 0.3, false, false, L.roof, L.roofA, uc, ua, base)
      }
      chimney(F, -hw + 0.6, 0.4, roofY, ridge + 1.0, BRICK[1], wallA(F_BRICK, L.variant))
      collide(-hw, -hd - j, hw, hd, ridge)
      break
    }
    case H_BUNGALOW: {
      floors = 1
      roofY = base + fh + 0.1
      F.box(-hw, -hd, hw, hd, base, roofY, S_HWALL, L.wall, wa, base, -2)
      windows(F, L, rng, 0, hw, hd, base, 1, fh, lod, doorX, 1)
      windows(F, L, rng, 1, hw, hd, base, 1, fh, lod)
      windows(F, L, rng, 2, hw, hd, base, 1, fh, lod)
      windows(F, L, rng, 3, hw, hd, base, 1, fh, lod)
      door(F, L, doorX, hd, base)
      const rise = hd * (0.5 + rng.next() * 0.2)
      pitched(F, hw, hd, roofY, rise, 0.6, true, rng.chance(0.65), L.roof, L.roofA, L.wall, wa, base)
      ridge = roofY + rise
      // a little porch roof on two posts
      if (lod < 2) porch(F, L, doorX - 1.3, doorX + 1.3, hd, base, 1.4, base + 2.7, L.roof, L.roofA)
      if (spare >= 4.6 && rng.chance(0.7)) {
        const s = rng.chance(0.5) ? -1 : 1
        garage(F, L, s < 0 ? -hw - 4 : hw, s < 0 ? -hw : hw + 4, hd, base, Math.min(d, 6.2), sk, W, Z)
      }
      collide(-hw, -hd - 1.4, hw, hd, ridge)
      break
    }
    default: {
      // adobe: soft blocks, a flat roof behind a parapet, beam ends under it; sometimes a second, smaller storey
      floors = 1
      roofY = base + fh + 0.2
      F.box(-hw, -hd, hw, hd, base, roofY, S_HWALL, L.wall, wa, base, -2)
      windows(F, L, rng, 0, hw, hd, base, 1, fh, lod, doorX, 1)
      windows(F, L, rng, 1, hw, hd, base, 1, fh, lod)
      windows(F, L, rng, 2, hw, hd, base, 1, fh, lod)
      windows(F, L, rng, 3, hw, hd, base, 1, fh, lod)
      door(F, L, doorX, hd, base, 1.1)
      flat(F, hw, hd, roofY, 0, 0.55, L.wall, wa, dim(L.wall, 0.8))
      ridge = roofY + 0.6
      if (lod < 2) {
        for (let x = -hw + 0.6; x < hw - 0.3; x += 0.95) F.box(x - 0.09, -hd - 0.45, x + 0.09, -hd, roofY - 0.42, roofY - 0.24, S_HWALL, [96, 66, 42], wallA(F_LOGS, 0))
      }
      if (rng.chance(0.45)) {
        const F2 = new Frame(ms, F.x(hw * 0.3, hd * 0.25), F.z(hw * 0.3, hd * 0.25), rot)
        const w2 = hw * 0.55
        const d2 = hd * 0.6
        const y2 = roofY + fh
        F2.box(-w2, -d2, w2, d2, roofY, y2, S_HWALL, L.wall, wa, base, -2)
        windows(F2, L, rng, 0, w2, d2, roofY, 1, fh, lod)
        windows(F2, L, rng, 2, w2, d2, roofY, 1, fh, lod)
        flat(F2, w2, d2, y2, 0, 0.45, L.wall, wa, dim(L.wall, 0.8))
        ridge = y2 + 0.5
      }
      collide(-hw, -hd, hw, hd, ridge)
      break
    }
  }

  // The front garden: a path to the door, a fence or a hedge of bushes, a tree.
  if (yard > 5 && lod < 2) {
    const fz = -hd - Math.min(yard - 1.2, 5.5)
    F.face([doorX - 0.6, ground + 0.03, fz, doorX + 0.6, ground + 0.03, fz, doorX + 0.6, ground + 0.03, -hd - 0.9, doorX - 0.6, ground + 0.03, -hd - 0.9], 0, 1, 0, 0, 0, 1.2, -hd - 0.9 - fz, S_HWALL, [172, 166, 152], wallA(F_STONE, 2))
    const fenceStyle = style === H_ADOBE ? 2 : rng.int(3)
    if (fenceStyle === 0) {
      // a picket fence, a gap at the path
      const fc: RGB = rng.chance(0.7) ? [240, 240, 236] : [130, 96, 66]
      for (const [a, b] of [[-hw - 0.6, doorX - 0.7], [doorX + 0.7, hw + 0.6]]) {
        if (b - a < 0.5) continue
        F.face([a, ground, fz, b, ground, fz, b, ground + 0.95, fz, a, ground + 0.95, fz], 0, 0, -1, 0, 0, b - a, 0.95, S_HWALL, fc, wallA(F_BOARDS, 1))
        F.face([b, ground, fz + 0.04, a, ground, fz + 0.04, a, ground + 0.95, fz + 0.04, b, ground + 0.95, fz + 0.04], 0, 0, 1, 0, 0, b - a, 0.95, S_HWALL, fc, wallA(F_BOARDS, 1))
      }
    } else if (fenceStyle === 1) {
      for (let x = -hw; x <= hw; x += 1.6) {
        if (Math.abs(x - doorX) < 1.2) continue
        sk.plant(T_BUSH, F.x(x, fz) + W, ground, F.z(x, fz) + Z, 0.55 + rng.next() * 0.2, rng.next() * 6, 1, 1, 1)
      }
    } else {
      // a low wall
      const wc = style === H_ADOBE ? L.wall : rng.pick(STONE)
      for (const [a, b] of [[-hw - 0.6, doorX - 0.7], [doorX + 0.7, hw + 0.6]]) {
        if (b - a < 0.5) continue
        F.box(a, fz - 0.15, b, fz + 0.15, ground - 0.1, ground + 0.75, S_HWALL, wc, wallA(style === H_ADOBE ? F_ADOBE : F_STONE, L.variant), ground)
      }
    }
    if (rng.chance(0.6)) {
      const tx = (rng.chance(0.5) ? -1 : 1) * (hw - 1.2)
      sk.plant(rng.chance(0.6) ? T_OAK : T_BIRCH, F.x(tx, fz + 2) + W, ground, F.z(tx, fz + 2) + Z, 0.5 + rng.next() * 0.3, rng.next() * 6, 1, 1, 1)
    }
  }
  void floors
}
