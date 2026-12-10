/**
 * Car models, built from each vehicle's numbers.
 *
 * A body is lofted from cross-sections along its length. Each section has
 * the same twelve points from the keel, round the sill and the waist, up the
 * glass and over the roof; four curves along the car — underside, waistline,
 * roofline and width — place them, so one routine makes a hatchback, a
 * supercar, a bus or a pickup from a dozen numbers. Lamps, grille, mirrors,
 * wings, load beds, roll cages and the like are added as small pieces.
 *
 * The supercars (the styles in SCULPT) go further: haunches over a pinched
 * waist, a canopy narrower than the body, wings that crest over the wheels,
 * and their own pieces — splitters, diffusers, wings, louvres, exhausts
 * (buildSculpted).
 *
 * Model frame: +X right, +Y up, +Z back; the nose points to -Z and the origin
 * is on the ground under the middle of the wheelbase.
 */
import {
  CAR_STRIDE, C_BEACON_B, C_BEACON_R, C_BLACK, C_CARBON, C_CHROME, C_GLASS, C_HEAD, C_INTERIOR, C_PAINT, C_PLATE, C_REVERSE, C_RIM, C_SIGN,
  C_PAINT2, C_SIGNAL_L, C_SIGNAL_R, C_TAIL, C_TRIM, C_TYRE, C_UNDER,
  type CarMesh, type CarModel,
} from './types'
import { ULTRA_KITS, type UltraKit } from './ultras'
import type { BodyStyle, VehicleSpec } from './vehicles'

export type V3 = [number, number, number]

export class CB {
  private buf = new ArrayBuffer(2048 * CAR_STRIDE)
  private f = new Float32Array(this.buf)
  private s = new Int8Array(this.buf)
  private idx: number[] = []
  private cap = 2048
  nv = 0

  v(p: V3, n: V3, u: number, w: number, mat: number): number {
    if (this.nv >= this.cap) {
      this.cap *= 2
      const nb = new ArrayBuffer(this.cap * CAR_STRIDE)
      new Uint8Array(nb).set(new Uint8Array(this.buf))
      this.buf = nb
      this.f = new Float32Array(nb)
      this.s = new Int8Array(nb)
    }
    const i = this.nv++
    const fo = i * 6
    this.f[fo] = p[0]
    this.f[fo + 1] = p[1]
    this.f[fo + 2] = p[2]
    this.f[fo + 3] = u
    this.f[fo + 4] = w
    const l = Math.hypot(n[0], n[1], n[2]) || 1
    const bo = i * CAR_STRIDE + 20
    this.s[bo] = Math.round((n[0] / l) * 127)
    this.s[bo + 1] = Math.round((n[1] / l) * 127)
    this.s[bo + 2] = Math.round((n[2] / l) * 127)
    this.s[bo + 3] = mat
    return i
  }

  /** A quad with smooth normals per corner; wound to face along them. */
  quadN(p: V3[], n: V3[], mat: number): void {
    const a = this.v(p[0], n[0], p[0][2], p[0][1], mat)
    const b = this.v(p[1], n[1], p[1][2], p[1][1], mat)
    const c = this.v(p[2], n[2], p[2][2], p[2][1], mat)
    const d = this.v(p[3], n[3], p[3][2], p[3][1], mat)
    const fx = (p[1][1] - p[0][1]) * (p[3][2] - p[0][2]) - (p[1][2] - p[0][2]) * (p[3][1] - p[0][1])
    const fy = (p[1][2] - p[0][2]) * (p[3][0] - p[0][0]) - (p[1][0] - p[0][0]) * (p[3][2] - p[0][2])
    const fz = (p[1][0] - p[0][0]) * (p[3][1] - p[0][1]) - (p[1][1] - p[0][1]) * (p[3][0] - p[0][0])
    const m: V3 = [n[0][0] + n[1][0] + n[2][0] + n[3][0], n[0][1] + n[1][1] + n[2][1] + n[3][1], n[0][2] + n[1][2] + n[2][2] + n[3][2]]
    if (fx * m[0] + fy * m[1] + fz * m[2] >= 0) this.idx.push(a, b, c, a, c, d)
    else this.idx.push(a, c, b, a, d, c)
  }

  /** A flat quad facing `n`; uv runs 0..1 across it. */
  flat(p: V3[], n: V3, mat: number): void {
    const a = this.v(p[0], n, 0, 0, mat)
    const b = this.v(p[1], n, 1, 0, mat)
    const c = this.v(p[2], n, 1, 1, mat)
    const d = this.v(p[3], n, 0, 1, mat)
    const fx = (p[1][1] - p[0][1]) * (p[3][2] - p[0][2]) - (p[1][2] - p[0][2]) * (p[3][1] - p[0][1])
    const fy = (p[1][2] - p[0][2]) * (p[3][0] - p[0][0]) - (p[1][0] - p[0][0]) * (p[3][2] - p[0][2])
    const fz = (p[1][0] - p[0][0]) * (p[3][1] - p[0][1]) - (p[1][1] - p[0][1]) * (p[3][0] - p[0][0])
    if (fx * n[0] + fy * n[1] + fz * n[2] >= 0) this.idx.push(a, b, c, a, c, d)
    else this.idx.push(a, c, b, a, d, c)
  }

  tri(p: V3[], n: V3, mat: number): void {
    const a = this.v(p[0], n, p[0][2], p[0][1], mat)
    const b = this.v(p[1], n, p[1][2], p[1][1], mat)
    const c = this.v(p[2], n, p[2][2], p[2][1], mat)
    const fx = (p[1][1] - p[0][1]) * (p[2][2] - p[0][2]) - (p[1][2] - p[0][2]) * (p[2][1] - p[0][1])
    const fy = (p[1][2] - p[0][2]) * (p[2][0] - p[0][0]) - (p[1][0] - p[0][0]) * (p[2][2] - p[0][2])
    const fz = (p[1][0] - p[0][0]) * (p[2][1] - p[0][1]) - (p[1][1] - p[0][1]) * (p[2][0] - p[0][0])
    if (fx * n[0] + fy * n[1] + fz * n[2] >= 0) this.idx.push(a, b, c)
    else this.idx.push(a, c, b)
  }

  /** A quad from four vertices already added with v(), wound a, b, c, d anticlockwise as seen from its front. */
  face(a: number, b: number, c: number, d: number): void {
    this.idx.push(a, b, c, a, c, d)
  }

  /** A triangle from three vertices already added with v(), wound anticlockwise as seen from its front. */
  triI(a: number, b: number, c: number): void {
    this.idx.push(a, b, c)
  }

  /** An axis-aligned box from its centre and half-sizes. */
  box(cx: number, cy: number, cz: number, hx: number, hy: number, hz: number, mat: number): void {
    const x0 = cx - hx
    const x1 = cx + hx
    const y0 = cy - hy
    const y1 = cy + hy
    const z0 = cz - hz
    const z1 = cz + hz
    this.flat([[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], [0, 1, 0], mat)
    this.flat([[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], [0, -1, 0], mat)
    this.flat([[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], [1, 0, 0], mat)
    this.flat([[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], [-1, 0, 0], mat)
    this.flat([[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], [0, 0, 1], mat)
    this.flat([[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], [0, 0, -1], mat)
  }

  /** A rectangle on the nose (dir -1) or tail (dir 1), a hair proud of it. */
  panel(z: number, dir: number, x0: number, y0: number, x1: number, y1: number, mat: number): void {
    const zz = z + dir * 0.012
    this.flat([[x0, y0, zz], [x1, y0, zz], [x1, y1, zz], [x0, y1, zz]], [0, 0, dir], mat)
  }

  done(): CarMesh {
    return { vtx: this.buf.slice(0, this.nv * CAR_STRIDE), idx: Uint16Array.from(this.idx), nv: this.nv }
  }
}

/* ---------------------------------------------------------------------- */
/* Shapes                                                                 */
/* ---------------------------------------------------------------------- */

export interface Shape {
  /** Along the car, 0 nose .. 1 tail: foot of the screen, start of the roof, end of the roof, foot of the rear glass. */
  hood: number
  screen: number
  rear: number
  deck: number
  /** Heights as shares of the body's height: bonnet, waist, rear deck. */
  beltF: number
  belt: number
  beltR: number
  /** How far the roof falls toward the back. */
  drop: number
  /** How low the nose dips, and how much the ends narrow in plan. */
  nose: number
  taper: number
  /** How much narrower the roof is than the waist, metres. */
  tumble: number

  /* The supercars' sculpting (the styles in SCULPT). The older bodies leave these out. */
  /** Share of the half-width the waist pinches in by between the arches, so the haunches stand proud. */
  pinch?: number
  /** Half-width of the glasshouse at the foot of the side glass, as a share of the half-width: a canopy on a wider body. */
  cab?: number
  /** Rise of the middle of the bonnet over its plain line, metres: a power dome. */
  dome?: number
  /** Ring points (bit k) where the section folds into a crisp edge instead of rounding over. */
  crease?: number
  /** The bonnet and the waist rise in straight lines, as on a wedge. */
  lin?: boolean
  /** A roofless car's windscreen top, as a share of the height (1, full height, when left out): a speedster's lip. */
  screenTop?: number
  /** No roof: a windscreen from hood to screen, then a cockpit open to the sky from screen to rear. */
  topless?: boolean
}

const SHAPES: Record<BodyStyle, Shape> = {
  hatch: { hood: 0.26, screen: 0.4, rear: 0.86, deck: 0.97, beltF: 0.56, belt: 0.62, beltR: 0.62, drop: 0.03, nose: 0.78, taper: 0.13, tumble: 0.15 },
  sedan: { hood: 0.27, screen: 0.41, rear: 0.7, deck: 0.84, beltF: 0.56, belt: 0.63, beltR: 0.62, drop: 0.02, nose: 0.8, taper: 0.11, tumble: 0.16 },
  coupe: { hood: 0.34, screen: 0.47, rear: 0.66, deck: 0.92, beltF: 0.56, belt: 0.62, beltR: 0.65, drop: 0.06, nose: 0.66, taper: 0.15, tumble: 0.18 },
  super: { hood: 0.27, screen: 0.43, rear: 0.56, deck: 0.87, beltF: 0.58, belt: 0.6, beltR: 0.72, drop: 0.07, nose: 0.44, taper: 0.16, tumble: 0.15, pinch: 0.06, cab: 0.74 },
  muscle: { hood: 0.36, screen: 0.47, rear: 0.7, deck: 0.86, beltF: 0.6, belt: 0.64, beltR: 0.62, drop: 0.04, nose: 0.86, taper: 0.07, tumble: 0.15 },
  suv: { hood: 0.25, screen: 0.36, rear: 0.88, deck: 0.98, beltF: 0.55, belt: 0.6, beltR: 0.6, drop: 0.01, nose: 0.85, taper: 0.08, tumble: 0.13 },
  pickup: { hood: 0.24, screen: 0.33, rear: 0.54, deck: 0.58, beltF: 0.56, belt: 0.6, beltR: 0.54, drop: 0, nose: 0.88, taper: 0.05, tumble: 0.11 },
  rugged: { hood: 0.27, screen: 0.33, rear: 0.93, deck: 0.99, beltF: 0.55, belt: 0.58, beltR: 0.58, drop: 0, nose: 0.96, taper: 0.02, tumble: 0.05 },
  van: { hood: 0.08, screen: 0.2, rear: 0.97, deck: 0.995, beltF: 0.42, belt: 0.5, beltR: 0.5, drop: 0, nose: 0.8, taper: 0.05, tumble: 0.07 },
  bus: { hood: 0.012, screen: 0.04, rear: 0.985, deck: 0.996, beltF: 0.36, belt: 0.42, beltR: 0.42, drop: 0, nose: 0.97, taper: 0.02, tumble: 0.03 },
  truck: { hood: 0.02, screen: 0.08, rear: 0.24, deck: 0.262, beltF: 0.4, belt: 0.46, beltR: 0.2, drop: 0, nose: 0.96, taper: 0.02, tumble: 0.04 },
  buggy: { hood: 0.3, screen: 0.3, rear: 0.3, deck: 0.3, beltF: 0.42, belt: 0.5, beltR: 0.56, drop: 0, nose: 0.6, taper: 0.2, tumble: 0 },
  monster: { hood: 0.24, screen: 0.33, rear: 0.54, deck: 0.58, beltF: 0.56, belt: 0.6, beltR: 0.54, drop: 0, nose: 0.88, taper: 0.05, tumble: 0.11 },
  hyper: { hood: 0.25, screen: 0.4, rear: 0.53, deck: 0.93, beltF: 0.57, belt: 0.6, beltR: 0.7, drop: 0.1, nose: 0.4, taper: 0.17, tumble: 0.15, pinch: 0.07, cab: 0.68 },
  gt: { hood: 0.42, screen: 0.53, rear: 0.67, deck: 0.89, beltF: 0.6, belt: 0.62, beltR: 0.64, drop: 0.08, nose: 0.48, taper: 0.14, tumble: 0.16, pinch: 0.04, cab: 0.86, dome: 0.03 },
  track: { hood: 0.27, screen: 0.42, rear: 0.55, deck: 0.85, beltF: 0.56, belt: 0.6, beltR: 0.72, drop: 0.05, nose: 0.36, taper: 0.16, tumble: 0.17, pinch: 0.07, cab: 0.66, crease: 1 << 5 },
  wedge: { hood: 0.31, screen: 0.46, rear: 0.6, deck: 0.86, beltF: 0.58, belt: 0.62, beltR: 0.72, drop: 0.02, nose: 0.34, taper: 0.07, tumble: 0.2, pinch: 0.02, cab: 0.8, lin: true, crease: (1 << 4) | (1 << 6) | (1 << 7) | (1 << 8) | (1 << 9) },
  roadster: { hood: 0.3, screen: 0.38, rear: 0.6, deck: 0.64, beltF: 0.58, belt: 0.58, beltR: 0.66, drop: 0, nose: 0.42, taper: 0.15, tumble: 0.1, pinch: 0.06, topless: true },
  classic: { hood: 0.3, screen: 0.42, rear: 0.7, deck: 0.87, beltF: 0.6, belt: 0.64, beltR: 0.55, drop: 0.03, nose: 0.8, taper: 0.16, tumble: 0.2 },
}

/** Two cars may share a style but not a shape: these replace SHAPES[style] for one vehicle id. */
const SHAPE_ID: Record<string, Shape> = {
  // The V12 is the Apex R drawn with a knife: lower nose, tighter waist, a smaller canopy and creased shoulders.
  scythe: { hood: 0.26, screen: 0.41, rear: 0.53, deck: 0.88, beltF: 0.55, belt: 0.58, beltR: 0.74, drop: 0.08, nose: 0.34, taper: 0.18, tumble: 0.16, pinch: 0.09, cab: 0.66, crease: (1 << 5) | (1 << 7) },
}

/** The styles built by buildSculpted: low, wide bodies with haunches, canopies and their own pieces. */
const SCULPT: Partial<Record<BodyStyle, boolean>> = { super: true, hyper: true, gt: true, track: true, wedge: true, roadster: true }

export function shapeOf(s: VehicleSpec): Shape {
  return SHAPE_ID[s.id] ?? ULTRA_KITS[s.id]?.shape ?? SHAPES[s.style]
}

function sm(e0: number, e1: number, x: number): number {
  if (e1 === e0) return x < e0 ? 0 : 1
  let t = (x - e0) / (e1 - e0)
  t = t < 0 ? 0 : t > 1 ? 1 : t
  return t * t * (3 - 2 * t)
}

/** Points round half a cross-section, keel to roof centre. */
export const BODY_K = 12
const K = BODY_K

interface Stn {
  t: number
  /** Axle whose arch this section cuts through, or -1. */
  arch: number
}

/**
 * The curves a body is lofted from. The cabin (engine/cabin.ts) is built
 * inside the very same ones, so its window openings sit exactly behind the
 * glass of the shell. `t` runs along the car, 0 at the nose .. 1 at the tail.
 */
export interface BodyCurves {
  sh: Shape
  /** Half-width of the shell (open-wheelers carry their wheels outside it). */
  hw: number
  noseZ: number
  tailZ: number
  /** Ground clearance, and the height of the body above it. */
  clr: number
  H: number
  /** True when there is a glazed cabin between sh.hood and sh.deck. */
  cabin: boolean
  /** Open-wheeler: no arches. */
  open: boolean
  /** Wheel-arch radius, and the x of the inner wall of a wheel well. */
  archR: number
  wellX: number
  zAt(t: number): number
  tAt(z: number): number
  /** Height of the waist: bonnet, belt line and rear deck. */
  top(t: number): number
  /** Height of the roof (equal to top() where there is no cabin). */
  roof(t: number): number
  /** Height of the underside. */
  bottom(t: number): number
  /** Half-width of the shell at its widest. */
  width(t: number): number
  /** Door mirror housing on the +X side: centre x, y, z — or null when the car has none. */
  mirror: [number, number, number] | null
  /** A sculpted supercar body (see the optional fields of Shape). */
  sculpt: boolean
  /**
   * No roof (the roadster). `cabin` stays true: the windscreen rises from
   * sh.hood to its top edge at sh.screen, at height roof(sh.screen). Past
   * sh.screen, roof(t) equals top(t): there is no roof and no rear glass, and
   * from sh.screen to sh.rear the cockpit is open above ring point 8.
   */
  roofless: boolean
  /** Height of the middle of the bonnet or deck where there is no cabin; the wings crest at top(). Equal to top() on the older bodies. */
  mid(t: number): number
  /** Half-width of the glasshouse at the foot of the side glass; the body's own width() when there is no canopy. */
  glassW(t: number): number
}

export function bodyCurves(s: VehicleSpec): BodyCurves {
  if (SCULPT[s.style]) return sculptCurves(s)
  const sh = SHAPES[s.style]
  const st = s.style
  // Open-wheelers carry their wheels outside a narrower body.
  const open = st === 'buggy' || st === 'monster'
  const hw = open ? s.track / 2 - s.wheelW / 2 - 0.07 : s.wid / 2
  const noseZ = -s.wheelbase / 2 - s.frontOver
  const tailZ = noseZ + s.len
  const clr = s.clearance
  const H = s.hgt - clr
  const cabin = sh.rear > sh.screen + 0.01
  const zAt = (t: number): number => noseZ + t * s.len
  const tAt = (z: number): number => (z - noseZ) / s.len
  const axles = [-s.wheelbase / 2, s.wheelbase / 2]
  const tall = st === 'suv' || st === 'pickup' || st === 'rugged' || st === 'van' || st === 'truck' || st === 'bus'
  const Ra = s.wheelR + (tall ? 0.1 : 0.065)
  const Wi = Math.max(hw * 0.3, s.track / 2 - s.wheelW / 2 - 0.05)

  const topRaw = (t: number): number => {
    let f: number
    if (t < sh.hood) f = sh.beltF * (sh.nose + (1 - sh.nose) * sm(0, sh.hood * 0.7, t))
    else if (t < sh.screen) f = sh.beltF + (sh.belt - sh.beltF) * sm(sh.hood, sh.screen, t)
    else if (t < sh.rear) f = sh.belt
    else f = sh.belt + (sh.beltR - sh.belt) * sm(sh.rear, Math.max(sh.deck, sh.rear + 0.02), t)
    return clr + H * f * (1 - 0.05 * sm(0.94, 1, t))
  }
  /** Height of the arch over a wheel at z, or 0 away from the wheels. */
  const archAt = (z: number): number => {
    if (open) return 0
    for (const az of axles) {
      const dz = z - az
      if (Math.abs(dz) < Ra) return s.wheelR + Math.sqrt(Ra * Ra - dz * dz)
    }
    return 0
  }
  // The wings swell over the wheels where the body would otherwise be too low to clear them.
  const top = (t: number): number => Math.max(topRaw(t), archAt(zAt(t)) > 0 ? archAt(zAt(t)) + 0.075 : 0)
  const roof = (t: number): number => {
    if (!cabin || t <= sh.hood || t >= sh.deck) return top(t)
    const high = clr + H * (1 - sh.drop * sm(sh.screen, sh.rear, t))
    if (t < sh.screen) return top(t) + (high - top(t)) * sm(sh.hood, sh.screen, t)
    if (t <= sh.rear) return high
    return top(t) + (high - top(t)) * (1 - sm(sh.rear, sh.deck, t))
  }
  const bottom = (t: number): number => clr + 0.09 * (1 - sm(0, 0.1, t)) + 0.07 * sm(0.9, 1, t)
  const width = (t: number): number => {
    const a = 1 - sm(0, 0.16, t)
    const b = sm(0.86, 1, t)
    return hw * (1 - sh.taper * (a * a + 0.8 * b * b))
  }
  const mirror: [number, number, number] | null =
    cabin && st !== 'bus' ? [width(sh.hood) + 0.1, top(sh.screen) + 0.08, zAt((sh.hood + sh.screen) / 2)] : null
  return {
    sh, hw, noseZ, tailZ, clr, H, cabin, open, archR: Ra, wellX: Wi, zAt, tAt, top, roof, bottom, width, mirror,
    sculpt: false, roofless: false, mid: top, glassW: width,
  }
}

/** A soft maximum: equal to the larger far apart, rounding the corner where they cross by about k. */
function smax(a: number, b: number, k: number): number {
  return (a + b + Math.sqrt((a - b) * (a - b) + k * k)) / 2
}

/** The curves of a sculpted supercar: haunches, a pinched waist, a canopy, wings that crest over the wheels. */
function sculptCurves(s: VehicleSpec): BodyCurves {
  const sh = shapeOf(s)
  const hw = s.wid / 2
  const noseZ = -s.wheelbase / 2 - s.frontOver
  const tailZ = noseZ + s.len
  const clr = s.clearance
  const H = s.hgt - clr
  const roofless = sh.topless === true
  const zAt = (t: number): number => noseZ + t * s.len
  const tAt = (z: number): number => (z - noseZ) / s.len
  const axles = [-s.wheelbase / 2, s.wheelbase / 2]
  // Arches a little roomier than the older bodies', so a tyre at full bump stays inside its wing.
  const Ra = s.wheelR + Math.max(0.08, s.susTravel + 0.01)
  const Wi = Math.max(hw * 0.3, s.track / 2 - s.wheelW / 2 - 0.05)
  // Where the front arch ends and the rear one begins, along the car.
  const tFA = tAt(axles[0] + Ra)
  const tRA = tAt(axles[1] - Ra)

  /** The plain line of the bonnet, the waist and the deck, before the wings swell over the wheels. */
  const line = (t: number): number => {
    let f: number
    if (t < sh.hood) {
      // A nose that rises quickly off a sharp lip and flattens toward the screen (or a straight wedge).
      const u = Math.min(1, t / (sh.hood * 0.85))
      f = sh.beltF * (sh.nose + (1 - sh.nose) * (sh.lin ? t / sh.hood : u * (2 - u)))
    } else if (t < sh.screen) f = sh.beltF + (sh.belt - sh.beltF) * (sh.lin ? (t - sh.hood) / (sh.screen - sh.hood) : sm(sh.hood, sh.screen, t))
    else if (t < sh.rear) f = sh.belt
    else f = sh.belt + (sh.beltR - sh.belt) * (sh.lin ? Math.min(1, (t - sh.rear) / (sh.deck - sh.rear)) : sm(sh.rear, sh.deck, t))
    // The deck rolls over into the tail, so the tail is not one tall slab.
    return clr + H * f * (1 - (sh.lin ? 0.03 : 0.1) * sm(0.9, 1, t))
  }
  /** The crest of a wing: a long, low swell over each wheel that clears the arch by 7.5 cm. */
  const wing = (z: number): number => {
    let y = 0
    const A = Ra + 0.34
    for (const az of axles) {
      const dz = (z - az) / A
      if (Math.abs(dz) < 1) y = Math.max(y, s.wheelR + 0.075 + Ra * Math.sqrt(1 - dz * dz))
    }
    return y
  }
  /** Top of a plain arch, clearing the tyre by 7.5 cm. */
  const arch = (z: number): number => {
    let y = 0
    for (const az of axles) {
      const dz = z - az
      if (Math.abs(dz) < Ra) y = Math.max(y, s.wheelR + Math.sqrt(Ra * Ra - dz * dz) + 0.075)
    }
    return y
  }
  // A wedge has no swells: its wings rise from the nose in one straight ramp, just steep enough to clear the
  // front arch, until they meet the waist, which runs straight back to the tail.
  const n0 = line(0)
  let slope = 0
  if (sh.lin) for (let z = axles[0] - Ra; z <= axles[0] + Ra; z += 0.01) slope = Math.max(slope, (arch(z) - n0) / (z - noseZ))
  const waist = (t: number): number => clr + H * (sh.belt + (sh.beltR - sh.belt) * Math.max(0, (t - sh.hood) / (1 - sh.hood)))
  const top = sh.lin
    ? (t: number): number => Math.max(line(t), Math.min(n0 + (zAt(t) - noseZ) * slope, waist(t)), arch(zAt(t)))
    : (t: number): number => smax(line(t), wing(zAt(t)), 0.05)
  const mid = (t: number): number => line(t) + (sh.dome ?? 0) * sm(0.04, 0.16, t) * (1 - sm(sh.hood - 0.04, sh.hood, t))
  const roof = (t: number): number => {
    if (t <= sh.hood || t >= sh.deck || (roofless && t > sh.screen)) return top(t)
    const high = clr + H * (1 - sh.drop * sm(sh.screen, sh.rear, t))
    // (<=: the windscreen's top edge is at t = screen exactly, and a speedster's lip must end there too.)
    if (t <= sh.screen) {
      const hi = roofless && sh.screenTop !== undefined ? Math.max(top(t) + 0.03, clr + H * sh.screenTop) : high
      return top(t) + (hi - top(t)) * sm(sh.hood, sh.screen, t)
    }
    if (t <= sh.rear) return high
    return top(t) + (high - top(t)) * (1 - sm(sh.rear, sh.deck, t))
  }
  const bottom = (t: number): number => clr + 0.09 * (1 - sm(0, 0.1, t)) + 0.07 * sm(0.9, 1, t)
  const pinch = sh.pinch ?? 0
  const width = (t: number): number => {
    const a = 1 - sm(0, 0.16, t)
    const b = sm(0.86, 1, t)
    // In from the front wheel to the doors; out again, sharply, into the rear haunch.
    const p = pinch * sm(tFA - 0.02, tFA + 0.16, t) * (1 - sm(tRA - 0.12, tRA, t))
    return hw * (1 - sh.taper * (a * a + 0.8 * b * b)) * (1 - p)
  }
  const cabW = (sh.cab ?? 2) * hw
  const glassW = (t: number): number => Math.min(width(t), cabW * (1 - 0.1 * sm(sh.rear, sh.deck, t)))
  // Mirrors stand on a stalk from the shoulder by the foot of the windscreen pillar, held well clear of the
  // canopy and the wing so they read as mirrors, not as blocks laid on the skin (see MIRROR_H for the housing).
  const tm = sh.hood + 0.4 * (sh.screen - sh.hood)
  const mirror: [number, number, number] = [Math.min(glassW(tm) + 0.07, width(tm) - 0.04), top(tm) + 0.15, zAt(tm) + 0.02]
  return {
    sh, hw, noseZ, tailZ, clr, H, cabin: true, open: false, archR: Ra, wellX: Wi, zAt, tAt, top, roof, bottom, width, mirror,
    sculpt: true, roofless, mid, glassW,
  }
}

/**
 * The twelve points of the +X half of the cross-section at t, in order:
 * 0 keel centre, 1-3 the sill and lower flank, 4 the widest point, 5 the
 * shoulder, 6 the waist (belt line), 7 the foot of the side glass, 8 the top
 * of the side glass, 9-10 the roof, 11 the roof centre. Where there is no
 * cabin, 7-11 lie flat across the bonnet or deck. `archY` > 0 gives the
 * section through a wheel arch of that height instead.
 *
 * On a sculpted supercar (c.sculpt) the roles are the same, but the glass
 * (7-10) stands on a canopy c.glassW(t) wide, inboard of the shoulder (6), and
 * where there is no cabin 8-11 dip to c.mid(t), below the crests of the wings.
 * Its shell glazes quad 7 (points 7-8) from a fifth of the way up the
 * windscreen back to sh.rear, so the side glass runs forward under the pillar;
 * behind sh.rear quad 7 is painted (a buttress).
 */
export function bodyRing(c: BodyCurves, t: number, archY = 0): V3[] {
  const z = c.zAt(t)
  const W = c.width(t)
  const yb = c.bottom(t)
  const yt = c.top(t)
  const yr = c.roof(t)
  const h1 = yt - yb
  const k = sm(0.04, 0.3, yr - yt)
  const tum = c.sh.tumble
  const inArch = archY > 0
  const ya = archY
  const Wi = c.wellX
  const yWide = Math.max(yb + 0.5 * h1, ya + 0.03)
  const ySho = Math.max(yt - 0.1 * h1, yWide + 0.012)
  const L = (a: number, b: number): number => a + (b - a) * k
  if (c.sculpt) {
    // The glass stands on a canopy narrower than the body, leaving a shoulder; across the bonnet and the
    // deck the middle runs at mid(), below the crests of the wings.
    const Wg = c.glassW(t)
    const dv = c.mid(t) - yt
    return [
      [0, yb, z],
      inArch ? [Wi, yb, z] : [W * 0.86, yb, z],
      // On the low nose the sill's turn stays under point 3, or the section folds over itself.
      inArch ? [Wi, ya, z] : [W - 0.02, yb + Math.min(0.07, 0.12 * h1), z],
      inArch ? [W, ya, z] : [W, yb + 0.2 * h1, z],
      [W + 0.012, yWide, z],
      [W, ySho, z],
      [W - 0.05, yt, z],
      [L(W - 0.13, Wg - 0.07 - tum * 0.25), L(yt + 0.012, yt + 0.03), z],
      [L(W * 0.72, Wg - tum), L(yt + 0.028 + dv * 0.15, yr - 0.08), z],
      [L(W * 0.45, Wg - tum - 0.09), L(yt + 0.04 + dv * 0.7, yr - 0.015), z],
      [L(W * 0.22, (Wg - tum) * 0.5), L(yt + 0.046 + dv * 0.94, yr + 0.012), z],
      [0, L(yt + 0.05 + dv, yr + 0.022), z],
    ]
  }
  return [
    [0, yb, z],
    inArch ? [Wi, yb, z] : [W * 0.86, yb, z],
    inArch ? [Wi, ya, z] : [W - 0.02, yb + 0.07, z],
    inArch ? [W, ya, z] : [W, yb + 0.2 * h1, z],
    [W + 0.012, yWide, z],
    [W, ySho, z],
    [W - 0.05, yt, z],
    [L(W - 0.13, W - 0.07 - tum * 0.25), L(yt + 0.012, yt + 0.03), z],
    [L(W * 0.72, W - tum), L(yt + 0.028, yr - 0.08), z],
    [L(W * 0.45, W - tum - 0.09), L(yt + 0.04, yr - 0.015), z],
    [L(W * 0.22, (W - tum) * 0.5), L(yt + 0.046, yr + 0.012), z],
    [0, L(yt + 0.05, yr + 0.022), z],
  ]
}

/** The body: every vehicle's shell, then the pieces that make it its kind. */
/** What a detailed sculpted body hands back besides its mesh: moving parts and where the exhausts are. */
interface SculptOut {
  /** Moving pieces: each turns about X through its pivot, by the angle its `drive` names (see the renderer). */
  parts: { mesh: CarMesh; pivot: V3; drive: string }[]
  /** x, y, z and radius of each exhaust's mouth. */
  exhausts: number[]
}

function buildBody(s: VehicleSpec, low: boolean, out?: SculptOut): CarMesh {
  const c = bodyCurves(s)
  if (c.sculpt) return buildSculpted(s, c, low, out)
  const { sh, hw, noseZ, tailZ, clr, H, cabin, open, zAt, top, bottom, width } = c
  const Ra = c.archR
  const cb = new CB()
  const st = s.style
  const axles = [-s.wheelbase / 2, s.wheelbase / 2]
  const arches = !low && !open

  /* ---- stations ------------------------------------------------------ */
  const midT = (sh.screen + sh.rear) / 2
  const marks = [0, 1, sh.hood, sh.screen, sh.rear, sh.deck, midT - 0.006, midT + 0.006]
  const n = low ? 9 : st === 'bus' ? 44 : st === 'truck' || st === 'van' ? 28 : 22
  for (let i = 1; i < n; i++) marks.push(i / n)
  let ts = marks.filter((t) => t >= 0 && t <= 1).sort((a, b) => a - b).filter((t, i, a) => i === 0 || t - a[i - 1] > 0.004)
  const stns: Stn[] = []
  if (arches) {
    // Drop the even stations that fall on an arch, then lay the arch's own: close at its ends, doubled on the lip.
    const cut: Stn[] = []
    axles.forEach((az, ai) => {
      const t0 = (az - Ra - noseZ) / s.len
      const t1 = (az + Ra - noseZ) / s.len
      ts = ts.filter((t) => t < t0 - 0.006 || t > t1 + 0.006)
      cut.push({ t: t0, arch: -1 })
      for (const f of [-1, -0.93, -0.74, -0.42, 0, 0.42, 0.74, 0.93, 1]) cut.push({ t: (az + f * Ra - noseZ) / s.len, arch: ai })
      cut.push({ t: t1, arch: -1 })
    })
    for (const t of ts) stns.push({ t, arch: -1 })
    for (const c of cut) stns.push(c)
    // Stable order: by place, and on a lip the plain section stays outside the arch.
    stns.sort((a, b) => a.t - b.t || 0)
    for (let i = 1; i < stns.length - 1; i++) {
      // An arch-end pair must read plain, arch ... arch, plain.
      if (Math.abs(stns[i].t - stns[i + 1].t) < 1e-9 && stns[i].arch >= 0 && stns[i + 1].arch < 0 && (i === 0 || stns[i - 1].arch < 0)) {
        const x = stns[i]
        stns[i] = stns[i + 1]
        stns[i + 1] = x
      }
    }
  } else {
    for (const t of ts) stns.push({ t, arch: -1 })
  }
  const N = stns.length

  /* ---- rings ---------------------------------------------------------- */
  const P: V3[][] = []
  for (let i = 0; i < N; i++) {
    const t = stns[i].t
    const dz = stns[i].arch >= 0 ? zAt(t) - axles[stns[i].arch] : 0
    const ya = stns[i].arch >= 0 ? Math.max(s.wheelR, s.wheelR + Math.sqrt(Math.max(0, Ra * Ra - dz * dz))) : 0
    P.push(bodyRing(c, t, ya))
  }
  // Smooth normals from the neighbours along and round the shell, never across an arch lip.
  const same = (a: number, b: number): boolean => Math.abs(stns[a].t - stns[b].t) < 1e-9
  const NR: V3[][] = []
  for (let i = 0; i < N; i++) {
    const ia = i > 0 && !same(i, i - 1) ? i - 1 : i
    const ib = i < N - 1 && !same(i, i + 1) ? i + 1 : i
    const row: V3[] = []
    const mid = (P[i][0][1] + P[i][K - 1][1]) / 2
    for (let k = 0; k < K; k++) {
      const a = P[ia][k]
      const b = P[ib][k]
      const c = P[i][Math.max(0, k - 1)]
      const d = P[i][Math.min(K - 1, k + 1)]
      const ux = b[0] - a[0]
      const uy = b[1] - a[1]
      const uz = b[2] - a[2] || 1e-4
      const vx = d[0] - c[0]
      const vy = d[1] - c[1]
      let nx = -uz * vy
      let ny = uz * vx
      let nz = ux * vy - uy * vx
      const p = P[i][k]
      if (nx * p[0] + ny * (p[1] - mid) < 0) {
        nx = -nx
        ny = -ny
        nz = -nz
      }
      if (k === 0) row.push([0, -1, 0])
      else if (k === K - 1) row.push([0, Math.abs(ny) + 0.2, nz])
      else row.push([nx, ny, nz])
    }
    NR.push(row)
  }

  /* ---- skin ----------------------------------------------------------- */
  const clad = st === 'suv' || st === 'rugged' || st === 'bus' || st === 'pickup' || st === 'monster'
  const mx = (p: V3): V3 => [-p[0], p[1], p[2]]
  for (let i = 0; i < N - 1; i++) {
    const dup = same(i, i + 1)
    const well = stns[i].arch >= 0 && stns[i + 1].arch >= 0
    const tm = (stns[i].t + stns[i + 1].t) / 2
    const cabHere = cabin && tm > sh.hood && tm < sh.deck
    const screen = cabin && ((tm > sh.hood && tm < sh.screen) || (tm > sh.rear && tm < sh.deck))
    const post = st === 'bus' ? i % 6 === 0 : Math.abs(tm - midT) < 0.007
    const doors = tm > sh.hood && tm < sh.rear
    const bumper = tm < 0.035 || tm > 0.965
    for (let k = 0; k < K - 1; k++) {
      if (dup && k > 2) continue
      let mat = C_PAINT
      if (k === 0 || ((dup || well) && k <= 2)) mat = C_UNDER
      else if (k <= 2 && (clad || bumper)) mat = clad ? C_TRIM : C_BLACK
      else if ((k === 3 || k === 4) && s.livery === 'police' && doors) mat = C_TRIM
      else if (k === 4 && s.livery === 'taxi' && doors) mat = C_TRIM
      else if (k === 7 && cabHere) mat = screen ? C_PAINT : post ? C_BLACK : C_GLASS
      else if (k >= 8 && screen) mat = C_GLASS
      const q: V3[] = [P[i][k], P[i + 1][k], P[i + 1][k + 1], P[i][k + 1]]
      let nq: V3[] = [NR[i][k], NR[i + 1][k], NR[i + 1][k + 1], NR[i][k + 1]]
      if (dup) {
        // The wall at the end of a wheel well faces along the car, into the well.
        const f: V3 = [0, 0, stns[i].arch >= 0 ? 1 : -1]
        nq = [f, f, f, f]
      } else if (well && k <= 2) {
        const f: V3 = k === 1 ? [1, 0, 0] : [0, -1, 0]
        nq = [f, f, f, f]
      }
      cb.quadN(q, nq, mat)
      cb.quadN(q.map(mx), nq.map(mx), mat)
    }
  }
  // Close the nose and the tail.
  for (const end of [0, N - 1]) {
    const dir = end === 0 ? -1 : 1
    const ring = P[end]
    const c: V3 = [0, (ring[0][1] + ring[K - 1][1]) / 2, ring[0][2]]
    for (let k = 0; k < K - 1; k++) {
      cb.tri([c, ring[k], ring[k + 1]], [0, 0, dir], k === 0 ? C_UNDER : C_PAINT)
      cb.tri([c, mx(ring[k]), mx(ring[k + 1])], [0, 0, dir], k === 0 ? C_UNDER : C_PAINT)
    }
  }

  /* ---- lamps, grille, bumpers, plates -------------------------------- */
  const wn = width(0)
  const wt = width(1)
  const yn0 = bottom(0)
  const yn1 = top(0)
  const yt0 = bottom(1)
  const yt1 = top(1)
  const hn = yn1 - yn0
  const ht = yt1 - yt0
  cb.panel(noseZ, -1, -wn * 0.96, yn0 + 0.01, wn * 0.96, yn0 + hn * 0.2, C_BLACK)
  cb.panel(tailZ, 1, -wt * 0.96, yt0 + 0.01, wt * 0.96, yt0 + ht * 0.2, C_BLACK)
  cb.panel(noseZ - 0.004, -1, -wn * 0.46, yn0 + hn * 0.24, wn * 0.46, yn0 + hn * 0.56, st === 'classic' ? C_CHROME : C_BLACK)
  cb.panel(noseZ - 0.008, -1, -wn * 0.2, yn0 + hn * 0.05, wn * 0.2, yn0 + hn * 0.19, C_PLATE)
  for (const side of [-1, 1]) {
    const sig = side < 0 ? C_SIGNAL_L : C_SIGNAL_R
    cb.panel(noseZ, -1, side * wn * 0.54, yn0 + hn * 0.6, side * wn * 0.84, yn0 + hn * 0.9, C_HEAD)
    cb.panel(noseZ, -1, side * wn * 0.86, yn0 + hn * 0.62, side * wn * 0.96, yn0 + hn * 0.88, sig)
    cb.panel(tailZ, 1, side * wt * 0.48, yt0 + ht * 0.58, side * wt * 0.84, yt0 + ht * 0.88, C_TAIL)
    cb.panel(tailZ, 1, side * wt * 0.86, yt0 + ht * 0.6, side * wt * 0.96, yt0 + ht * 0.86, sig)
    cb.panel(tailZ, 1, side * wt * 0.34, yt0 + ht * 0.6, side * wt * 0.45, yt0 + ht * 0.76, C_REVERSE)
  }
  cb.panel(tailZ - -0.004, 1, -wt * 0.2, yt0 + ht * 0.26, wt * 0.2, yt0 + ht * 0.44, C_PLATE)

  /* ---- far away, arches are just a dark half-disc behind each wheel -- */
  if (low && !open) {
    for (const az of axles) {
      const t = (az - noseZ) / s.len
      const x = width(t) + 0.006
      const yb = bottom(t)
      for (const side of [-1, 1]) {
        const c: V3 = [side * x, Math.max(yb, s.wheelR * 0.6), az]
        for (let q = 0; q < 6; q++) {
          const a0 = (q / 6) * Math.PI
          const a1 = ((q + 1) / 6) * Math.PI
          cb.tri([c, [side * x, Math.max(yb, s.wheelR + Math.sin(a0) * Ra), az + Math.cos(a0) * Ra], [side * x, Math.max(yb, s.wheelR + Math.sin(a1) * Ra), az + Math.cos(a1) * Ra]], [side, 0, 0], C_UNDER)
        }
      }
    }
  }
  if (low) return cb.done()

  /* ---- the pieces that make each kind ------------------------------- */
  // Door mirrors: a housing 0.15 wide, 0.11 tall and 0.09 deep on a short stalk, its glass facing back at the driver.
  if (c.mirror) {
    const [mx0, my0, mz0] = c.mirror
    for (const side of [-1, 1]) {
      cb.box(side * mx0, my0, mz0, 0.075, 0.055, 0.045, C_PAINT)
      cb.box(side * (mx0 - 0.07), my0 - 0.03, mz0, 0.04, 0.02, 0.02, C_BLACK)
      cb.panel(mz0 + 0.045, 1, side * mx0 - 0.064, my0 - 0.045, side * mx0 + 0.064, my0 + 0.045, C_CHROME)
    }
  }
  const roofY = clr + H
  if (st === 'coupe' || s.id === 'rallye') {
    const wy = top(0.97) + 0.15
    cb.box(0, wy, tailZ - 0.2, hw * 0.92, 0.018, 0.13, C_PAINT)
    for (const side of [-1, 1]) cb.box(side * hw * 0.6, wy - 0.09, tailZ - 0.2, 0.022, 0.09, 0.06, C_BLACK)
  }
  if (st === 'muscle') cb.box(0, top(0.18) + 0.05, zAt(0.2), 0.26, 0.05, 0.36, C_BLACK)
  if (st === 'suv' || st === 'rugged' || st === 'van') {
    for (const side of [-1, 1]) cb.box(side * (hw - sh.tumble - 0.18), roofY + 0.055, zAt(midT), 0.022, 0.022, s.len * 0.2, C_BLACK)
  }
  if (st === 'rugged') cb.box(0, clr + H * 0.55, tailZ + 0.13, s.wheelR * 0.95, s.wheelR * 0.95, 0.12, C_BLACK)
  if (st === 'pickup' || st === 'monster') {
    // The load bed: a dark floor let into the deck behind the cab.
    const y = top(0.8) - 0.02
    const z0 = zAt(sh.deck + 0.015)
    const z1 = tailZ - 0.1
    const w = hw - 0.14
    cb.flat([[-w, y - 0.36, z1], [w, y - 0.36, z1], [w, y - 0.36, z0], [-w, y - 0.36, z0]], [0, 1, 0], C_UNDER)
    cb.flat([[-w, y - 0.36, z0], [w, y - 0.36, z0], [w, y + 0.02, z0], [-w, y + 0.02, z0]], [0, 0, 1], C_UNDER)
    cb.flat([[w, y - 0.36, z1], [-w, y - 0.36, z1], [-w, y + 0.02, z1], [w, y + 0.02, z1]], [0, 0, -1], C_UNDER)
    for (const side of [-1, 1]) cb.flat([[side * w, y - 0.36, z0], [side * w, y - 0.36, z1], [side * w, y + 0.02, z1], [side * w, y + 0.02, z0]], [-side, 0, 0], C_UNDER)
  }
  if (st === 'monster') {
    for (const az of axles) {
      cb.box(0, s.wheelR, az, s.track / 2 - s.wheelW / 2, 0.11, 0.11, C_BLACK)
      for (const side of [-1, 1]) cb.box(side * hw * 0.7, (s.wheelR + clr) / 2 + 0.05, az, 0.05, (clr - s.wheelR) / 2 + 0.1, 0.05, C_CHROME)
    }
  }
  if (st === 'truck') {
    // The freight box, on rails behind the cab.
    const z0 = zAt(0.285)
    const z1 = tailZ - 0.06
    cb.box(0, clr + 0.34, (z0 + z1) / 2, hw * 0.5, 0.12, (z1 - z0) / 2, C_BLACK)
    cb.box(0, (clr + 0.5 + s.hgt) / 2, (z0 + z1) / 2, hw * 0.99, (s.hgt - clr - 0.5) / 2, (z1 - z0) / 2, C_TRIM)
    cb.panel(z1, 1, -hw * 0.9, clr + 0.3, -hw * 0.6, clr + 0.46, C_TAIL)
    cb.panel(z1, 1, hw * 0.6, clr + 0.3, hw * 0.9, clr + 0.46, C_TAIL)
  }
  if (st === 'buggy') {
    // An open tub: two seats, a roll cage and the engine out the back.
    const y0 = top(0.5)
    const yc = clr + H
    const zf = zAt(0.36)
    const zr = zAt(0.7)
    for (const side of [-1, 1]) {
      const x = side * (hw - 0.08)
      cb.box(x, (y0 + yc) / 2, zf, 0.03, (yc - y0) / 2, 0.03, C_BLACK)
      cb.box(x, (y0 + yc) / 2, zr, 0.03, (yc - y0) / 2, 0.03, C_BLACK)
      cb.box(x, yc, (zf + zr) / 2, 0.03, 0.03, (zr - zf) / 2, C_BLACK)
      cb.box(side * hw * 0.45, y0 + 0.2, zAt(0.55), 0.18, 0.26, 0.2, C_INTERIOR)
    }
    cb.box(0, yc, zf, hw - 0.08, 0.03, 0.03, C_BLACK)
    cb.box(0, yc, zr, hw - 0.08, 0.03, 0.03, C_BLACK)
    cb.box(0, top(0.9) + 0.14, zAt(0.88), hw * 0.5, 0.16, 0.24, C_CHROME)
    for (const az of axles) cb.box(0, s.wheelR, az, s.track / 2 - s.wheelW / 2, 0.05, 0.05, C_BLACK)
  }
  if (st === 'classic') {
    cb.box(0, clr + 0.12, noseZ - 0.05, hw * 0.94, 0.05, 0.05, C_CHROME)
    cb.box(0, clr + 0.12, tailZ + 0.05, hw * 0.94, 0.05, 0.05, C_CHROME)
  }
  if (s.livery === 'police') {
    cb.box(-0.3, roofY + 0.08, zAt(midT), 0.28, 0.06, 0.11, C_BEACON_R)
    cb.box(0.3, roofY + 0.08, zAt(midT), 0.28, 0.06, 0.11, C_BEACON_B)
  } else if (s.livery === 'taxi') {
    cb.box(0, roofY + 0.1, zAt(midT), 0.24, 0.08, 0.09, C_SIGN)
  }
  return cb.done()
}

/* ---------------------------------------------------------------------- */
/* Supercars: small solids                                                */
/* ---------------------------------------------------------------------- */

type P2 = [number, number]

/**
 * A straight prism: the convex outline `poly` swept along one axis from lo to
 * hi. On axis 0 the outline is in (z, y), on 1 in (x, z), on 2 in (x, y).
 * `round` smooths the normals round the outline; capMat < 0 leaves the ends
 * open (for ends buried in the body).
 */
function prism(cb: CB, poly: P2[], axis: number, lo: number, hi: number, mat: number, round = false, capMat = mat): void {
  const P = (a: number, b: number, w: number): V3 => (axis === 0 ? [w, b, a] : axis === 1 ? [a, w, b] : [a, b, w])
  const n = poly.length
  let ca = 0
  let cc = 0
  for (const p of poly) {
    ca += p[0] / n
    cc += p[1] / n
  }
  const en: P2[] = []
  for (let i = 0; i < n; i++) {
    const p = poly[i]
    const q = poly[(i + 1) % n]
    let na = q[1] - p[1]
    let nb = p[0] - q[0]
    if (na * ((p[0] + q[0]) / 2 - ca) + nb * ((p[1] + q[1]) / 2 - cc) < 0) {
      na = -na
      nb = -nb
    }
    const l = Math.hypot(na, nb) || 1
    en.push([na / l, nb / l])
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n
    const p = poly[i]
    const q = poly[j]
    let n0 = en[i]
    let n1 = en[i]
    if (round) {
      const a = en[(i + n - 1) % n]
      const b = en[j]
      n0 = [en[i][0] + a[0], en[i][1] + a[1]]
      n1 = [en[i][0] + b[0], en[i][1] + b[1]]
    }
    const N0 = P(n0[0], n0[1], 0)
    const N1 = P(n1[0], n1[1], 0)
    cb.quadN([P(p[0], p[1], lo), P(q[0], q[1], lo), P(q[0], q[1], hi), P(p[0], p[1], hi)], [N0, N1, N1, N0], mat)
  }
  if (capMat < 0) return
  for (const [w, sg] of [[lo, -1], [hi, 1]]) {
    const nn = P(0, 0, sg)
    for (let i = 0; i < n; i++) {
      const p = poly[i]
      const q = poly[(i + 1) % n]
      cb.tri([P(ca, cc, w), P(p[0], p[1], w), P(q[0], q[1], w)], nn, capMat)
    }
  }
}

/** A circle of `n` points round (a, b), for prism(). */
function circ(a: number, b: number, ra: number, rb: number, n: number, rot = 0): P2[] {
  const out: P2[] = []
  for (let i = 0; i < n; i++) {
    const t = rot + (i / n) * Math.PI * 2
    out.push([a + Math.cos(t) * ra, b + Math.sin(t) * rb])
  }
  return out
}

/** A bar of rectangular section, half-sizes w (across) and h, from a to b. `up` steers which way h faces. */
function beam(cb: CB, a: V3, b: V3, w: number, h: number, mat: number, up: V3 = [0, 1, 0], ends = true): void {
  let dx = b[0] - a[0]
  let dy = b[1] - a[1]
  let dz = b[2] - a[2]
  const dl = Math.hypot(dx, dy, dz) || 1
  dx /= dl
  dy /= dl
  dz /= dl
  let sx = dy * up[2] - dz * up[1]
  let sy = dz * up[0] - dx * up[2]
  let sz = dx * up[1] - dy * up[0]
  if (Math.hypot(sx, sy, sz) < 1e-6) {
    sx = 0
    sy = dz
    sz = -dy
  }
  const sl = Math.hypot(sx, sy, sz)
  sx /= sl
  sy /= sl
  sz /= sl
  const ux = sy * dz - sz * dy
  const uy = sz * dx - sx * dz
  const uz = sx * dy - sy * dx
  const C = (p: V3, i: number, j: number): V3 => [p[0] + sx * w * i + ux * h * j, p[1] + sy * w * i + uy * h * j, p[2] + sz * w * i + uz * h * j]
  for (const sg of [-1, 1]) {
    cb.flat([C(a, sg, -1), C(b, sg, -1), C(b, sg, 1), C(a, sg, 1)], [sx * sg, sy * sg, sz * sg], mat)
    cb.flat([C(a, -1, sg), C(b, -1, sg), C(b, 1, sg), C(a, 1, sg)], [ux * sg, uy * sg, uz * sg], mat)
  }
  if (!ends) return
  cb.flat([C(a, -1, -1), C(a, 1, -1), C(a, 1, 1), C(a, -1, 1)], [-dx, -dy, -dz], mat)
  cb.flat([C(b, -1, -1), C(b, 1, -1), C(b, 1, 1), C(b, -1, 1)], [dx, dy, dz], mat)
}

/**
 * A slat standing on the skin across the car at t, over ring points k0..k1 on
 * both sides: it rises `up` and leans `back`, `thick` deep. Louvres, lips.
 */
function rib(cb: CB, c: BodyCurves, t: number, k0: number, k1: number, up: number, back: number, thick: number, mat: number): void {
  const r = bodyRing(c, t)
  const nF: V3 = [0, back, -up]
  const nR: V3 = [0, -back, up]
  for (const side of [-1, 1]) {
    const B = (k: number, dz: number): V3 => [side * r[k][0], r[k][1] - 0.012, r[k][2] + dz]
    const T = (k: number, dz: number): V3 => [side * r[k][0], r[k][1] + up, r[k][2] + back + dz]
    for (let k = k0; k < k1; k++) {
      cb.quadN([B(k, 0), B(k + 1, 0), T(k + 1, 0), T(k, 0)], [nF, nF, nF, nF], mat)
      cb.quadN([B(k, thick), B(k + 1, thick), T(k + 1, thick), T(k, thick)], [nR, nR, nR, nR], mat)
      cb.flat([T(k, 0), T(k + 1, 0), T(k + 1, thick), T(k, thick)], [0, 1, 0], mat)
    }
    cb.flat([B(k0, 0), B(k0, thick), T(k0, thick), T(k0, 0)], [side, 0, 0], mat)
  }
}

/** A long blister — a headrest fairing — of half-width rw and height rh over the deck, from z0 tapering out at z1. */
function pod(cb: CB, c: BodyCurves, x: number, z0: number, z1: number, rw: number, rh: number, mat: number): void {
  const NS = 6
  const NA = 6
  const ring = (i: number): V3[] => {
    const f = i / NS
    const z = z0 + (z1 - z0) * f
    const sc = Math.sqrt(Math.max(0, 1 - f * f * f))
    const y0 = c.mid(c.tAt(z)) + 0.03
    const out: V3[] = []
    for (let a = 0; a <= NA; a++) {
      const th = (a / NA) * Math.PI
      out.push([x + Math.cos(th) * rw * Math.max(sc, 0.08), y0 - 0.06 + Math.sin(th) * (rh * sc + 0.06), z])
    }
    return out
  }
  let prev = ring(0)
  // The front, against the roll hoop.
  for (let a = 0; a < NA; a++) cb.tri([[x, prev[0][1], z0], prev[a], prev[a + 1]], [0, 0, -1], mat)
  for (let i = 1; i <= NS; i++) {
    const cur = ring(i)
    for (let a = 0; a < NA; a++) {
      const th0 = (a / NA) * Math.PI
      const th1 = ((a + 1) / NA) * Math.PI
      const n0: V3 = [Math.cos(th0), Math.sin(th0) + 0.3, 0.25]
      const n1: V3 = [Math.cos(th1), Math.sin(th1) + 0.3, 0.25]
      cb.quadN([prev[a], cur[a], cur[a + 1], prev[a + 1]], [n0, n0, n1, n1], mat)
    }
    prev = cur
  }
}

/** An inverted aerofoil across the car: leading edge at z (front), chord along +z, its trailing edge raised by aoa. */
function wingFoil(cb: CB, z: number, y: number, span: number, chord: number, th: number, aoa: number, mat: number): void {
  const shape: P2[] = [[-0.5, 0], [-0.44, -0.55], [-0.25, -0.95], [0.1, -0.85], [0.5, -0.12], [0.5, 0.06], [0.1, 0.22], [-0.35, 0.3]]
  const ca = Math.cos(aoa)
  const sa = Math.sin(aoa)
  const poly: P2[] = shape.map(([u, v]) => {
    const pu = (u + 0.5) * chord
    const pv = v * th
    return [z + pu * ca - pv * sa, y + pu * sa + pv * ca]
  })
  prism(cb, poly, 0, -span, span, mat, true)
}

/* ---------------------------------------------------------------------- */
/* Supercars: the bodies                                                  */
/* ---------------------------------------------------------------------- */

/** Which supercar a spec is drawn as: its style, except a second car may share a style but not a look. */
type Look = 'super' | 'scythe' | 'hyper' | 'gt' | 'track' | 'wedge' | 'roadster' | 'ultra'

function lookOf(s: VehicleSpec): Look {
  if (ULTRA_KITS[s.id]) return 'ultra'
  return s.id === 'scythe' ? 'scythe' : (s.style as Look)
}

/** The ultra car's kit of pieces, or null. */
function kitOf(s: VehicleSpec): UltraKit | null {
  return ULTRA_KITS[s.id] ?? null
}

function dressOf(s: VehicleSpec): Dress {
  const k = kitOf(s)
  return k ? { head: k.head, sig: k.sig, intake: k.intake, gill: k.gill, vents: k.vents, skirt: k.skirt } : DRESS[lookOf(s)]
}

/** Where the C of chrome (and the change of colour behind it) crosses ring quad `ko` of the flank, along the car. */
function cLine(c: BodyCurves, s: VehicleSpec, ko: number): number {
  const tFA = c.tAt(-s.wheelbase / 2 + c.archR)
  const u = Math.max(0, Math.min(1, (6 - ko) / 5))
  return tFA + 0.09 + 0.035 * Math.sin(Math.PI * u)
}

/** Lenses, gills and vents laid into the skin: along the car t0..t1, over ring quads k0..k1 (quad k runs from point k to k + 1). */
interface Dress {
  head: [number, number, number, number]
  sig: [number, number, number, number] | null
  /** Length (share of the car) of the dark intake on the flank ahead of the rear arch, and of the gill behind the front one. */
  intake: number
  gill: number
  vents: [number, number, number, number] | null
  /** Carbon sills. */
  skirt: boolean
}

const DRESS: Record<Look, Dress> = {
  super: { head: [0.012, 0.075, 6, 7], sig: [0.014, 0.05, 5, 5], intake: 0.075, gill: 0, vents: [0.095, 0.15, 9, 9], skirt: false },
  scythe: { head: [0.014, 0.052, 6, 7], sig: [0.014, 0.052, 5, 5], intake: 0.1, gill: 0.035, vents: [0.075, 0.16, 8, 9], skirt: true },
  hyper: { head: [0.012, 0.055, 7, 7], sig: [0.012, 0.055, 6, 6], intake: 0.085, gill: 0, vents: [0.08, 0.14, 9, 9], skirt: true },
  gt: { head: [0.02, 0.105, 6, 6], sig: [0.022, 0.06, 5, 5], intake: 0, gill: 0.05, vents: [0.15, 0.25, 9, 9], skirt: false },
  track: { head: [0.018, 0.058, 7, 7], sig: [0.018, 0.058, 6, 6], intake: 0.08, gill: 0.03, vents: [0.11, 0.2, 8, 8], skirt: true },
  wedge: { head: [0.05, 0.115, 7, 8], sig: null, intake: 0.05, gill: 0, vents: null, skirt: false },
  roadster: { head: [0.018, 0.07, 6, 7], sig: [0.018, 0.05, 5, 5], intake: 0.06, gill: 0, vents: null, skirt: false },
  // Never read: an ultra car's dress comes from its kit (dressOf).
  ultra: { head: [0.016, 0.06, 6, 7], sig: null, intake: 0, gill: 0, vents: null, skirt: false },
}

/** Where the night glows sit: a head lamp and a tail lamp on the +X side, and the door shut lines. */
function sculptLamps(s: VehicleSpec, c: BodyCurves): { head: V3; tail: V3; seams: number[] } {
  const lk = lookOf(s)
  const d = dressOf(s)
  const kit = kitOf(s)
  const tm = (d.head[0] + d.head[1]) / 2
  const r = bodyRing(c, tm)
  let hx = 0
  let hy = 0
  for (let k = d.head[2]; k <= d.head[3] + 1; k++) {
    hx += r[k][0]
    hy += r[k][1]
  }
  const nk = d.head[3] - d.head[2] + 2
  const r1 = bodyRing(c, 1)
  const yt0 = r1[0][1]
  const yTop = r1[6][1]
  // The glow sits on the middle of each car's own tail lamps (see the tail lamps in buildSculpted).
  const ty = yTop - 0.07
  const TAIL: Record<Look, [number, number]> = {
    super: [0.6, ty - 0.02], scythe: [0.62, ty + 0.025], hyper: [0.62, ty + 0.02], gt: [0.72, ty],
    track: [0.78, ty + 0.01], wedge: [0.71, yt0 + (yTop - yt0) * 0.65], roadster: [0.63, ty - 0.03],
    ultra: [kit ? kit.glow[0] : 0.7, ty + (kit ? kit.glow[1] : 0)],
  }
  const tRA = c.tAt(s.wheelbase / 2 - c.archR)
  const tFA = c.tAt(-s.wheelbase / 2 + c.archR)
  // The door opens behind the front wheel and its gill, never over the arch.
  const z0 = Math.max(c.zAt(c.sh.hood + 0.02), c.zAt(tFA + d.gill) + 0.06)
  const seams = [z0, c.zAt(tRA - Math.max(0.03, d.intake) - 0.012), 99, c.clr + c.H * 0.16, c.top((c.sh.screen + c.sh.rear) / 2) - 0.03]
  return { head: [hx / nk, hy / nk, c.zAt(tm) - 0.02], tail: [c.width(1) * TAIL[lk][0], TAIL[lk][1], c.tailZ + 0.02], seams }
}

interface SStn {
  t: number
  arch: number
}

/** A supercar: the sculpted shell with shared vertices, then the pieces that make it what it is. */
function buildSculpted(s: VehicleSpec, c: BodyCurves, low: boolean, out?: SculptOut): CarMesh {
  const { sh, hw, noseZ, tailZ, clr, zAt, tAt, top, roof, bottom, width } = c
  const Ra = c.archR
  const cb = new CB()
  const lk = lookOf(s)
  const d = dressOf(s)
  const kit = kitOf(s)
  const axles = [-s.wheelbase / 2, s.wheelbase / 2]
  const tFA = tAt(axles[0] + Ra)
  const tRA = tAt(axles[1] - Ra)
  const arches = !low
  const topless = c.roofless
  const liv = (part: string): boolean => kit !== null && (kit.livery as string[]).includes(part)

  /* ---- stations ------------------------------------------------------ */
  const keys = [0, 1, sh.hood, sh.screen, sh.rear, sh.deck]
  if (!low) {
    keys.push(d.head[0], d.head[1])
    if (d.sig) keys.push(d.sig[0], d.sig[1])
    if (d.intake > 0) keys.push(tRA - d.intake)
    if (d.gill > 0) keys.push(tFA + d.gill)
    if (d.vents) keys.push(d.vents[0], d.vents[1])
    // The change of colour behind the chrome C runs along sections of its own, so it is a clean curve, not a staircase.
    if (liv('rear')) for (let ko = 1; ko <= 6; ko++) keys.push(cLine(c, s, ko))
  }
  // The hero car is lofted from twice as many sections, so its curves stay smooth up close.
  const n = low ? 7 : kit && kit.hero ? 56 : 26
  let ts = keys.slice()
  for (let i = 1; i < n; i++) if (keys.every((k) => Math.abs(k - i / n) > 0.012)) ts.push(i / n)
  ts = ts.filter((t) => t >= 0 && t <= 1).sort((a, b) => a - b).filter((t, i, a) => i === 0 || t - a[i - 1] > 0.004)
  const stns: SStn[] = []
  if (arches) {
    // As on the older bodies: the arch's own sections replace the even ones, doubled on the lip.
    const cut: SStn[] = []
    axles.forEach((az, ai) => {
      const t0 = (az - Ra - noseZ) / s.len
      const t1 = (az + Ra - noseZ) / s.len
      ts = ts.filter((t) => t < t0 - 0.006 || t > t1 + 0.006)
      cut.push({ t: t0, arch: -1 })
      for (const f of [-1, -0.93, -0.74, -0.42, 0, 0.42, 0.74, 0.93, 1]) cut.push({ t: (az + f * Ra - noseZ) / s.len, arch: ai })
      cut.push({ t: t1, arch: -1 })
    })
    for (const t of ts) stns.push({ t, arch: -1 })
    for (const x of cut) stns.push(x)
  } else {
    for (const t of ts) stns.push({ t, arch: -1 })
  }
  // The roadster's windscreen ends in a step down to the open cockpit: a second section just behind its top.
  const tCut = sh.screen + 0.0015
  if (topless && !low) stns.push({ t: tCut, arch: -1 })
  stns.sort((a, b) => a.t - b.t || 0)
  for (let i = 1; i < stns.length - 1; i++) {
    if (Math.abs(stns[i].t - stns[i + 1].t) < 1e-9 && stns[i].arch >= 0 && stns[i + 1].arch < 0 && stns[i - 1].arch < 0) {
      const x = stns[i]
      stns[i] = stns[i + 1]
      stns[i + 1] = x
    }
  }
  const N = stns.length
  const cutI = topless && !low ? stns.findIndex((x) => x.t === tCut) : -1

  /* ---- rings ---------------------------------------------------------- */
  // Far away the section keeps ten of its twelve points.
  const LK = low ? [0, 1, 3, 4, 5, 6, 7, 8, 10, 11] : null
  const P: V3[][] = []
  for (let i = 0; i < N; i++) {
    const t = stns[i].t
    const dz = stns[i].arch >= 0 ? zAt(t) - axles[stns[i].arch] : 0
    const ya = stns[i].arch >= 0 ? Math.max(s.wheelR, s.wheelR + Math.sqrt(Math.max(0, Ra * Ra - dz * dz))) : 0
    const r = bodyRing(c, t, ya)
    P.push(LK ? LK.map((k) => r[k]) : r)
  }
  const KK = P[0].length
  const same = (a: number, b: number): boolean => Math.abs(stns[a].t - stns[b].t) < 1e-9
  // Normals never smooth across an arch lip or the step behind the windscreen.
  const brk = (a: number, b: number): boolean => same(a, b) || (cutI > 0 && Math.max(a, b) === cutI && Math.min(a, b) === cutI - 1)
  const nrm = (i: number, k: number, ka: number, kb: number): V3 => {
    if (k === 0) return [0, -1, 0]
    const ia = i > 0 && !brk(i, i - 1) ? i - 1 : i
    const ib = i < N - 1 && !brk(i, i + 1) ? i + 1 : i
    const a = P[ia][k]
    const b = P[ib][k]
    const ux = b[0] - a[0]
    const uy = b[1] - a[1]
    const uz = b[2] - a[2] || 1e-4
    const vx = P[i][kb][0] - P[i][ka][0]
    const vy = P[i][kb][1] - P[i][ka][1]
    let nx = -uz * vy
    let ny = uz * vx
    let nz = ux * vy - uy * vx
    const p = P[i][k]
    const mid = (P[i][0][1] + P[i][KK - 1][1]) / 2
    if (nx * p[0] + ny * (p[1] - mid) < 0) {
      nx = -nx
      ny = -ny
      nz = -nz
    }
    if (k === KK - 1) return [0, Math.abs(ny) + 0.2, nz]
    return [nx, ny, nz]
  }
  const crease = low ? 0 : sh.crease ?? 0
  const NS: V3[][] = []
  const NL: V3[][] = []
  const NH: V3[][] = []
  for (let i = 0; i < N; i++) {
    const rs: V3[] = []
    const rl: V3[] = []
    const rh: V3[] = []
    for (let k = 0; k < KK; k++) {
      const s0 = nrm(i, k, Math.max(0, k - 1), Math.min(KK - 1, k + 1))
      rs.push(s0)
      // A crease: the panel below the point and the one above it each keep their own normal.
      const cr = k > 0 && k < KK - 1 && (crease >> k) & 1
      rl.push(cr ? nrm(i, k, k - 1, k) : s0)
      rh.push(cr ? nrm(i, k, k, k + 1) : s0)
    }
    NS.push(rs)
    NL.push(rl)
    NH.push(rh)
  }

  /* ---- skin ----------------------------------------------------------- */
  const inT = (q: [number, number, number, number] | null, tm: number, k: number): boolean => q !== null && tm > q[0] && tm < q[1] && k >= q[2] && k <= q[3]
  /** The material of quad k (ring point index ko) between sections i and i + 1, or -1 for none. */
  const quadMat = (i: number, ko: number, side: number): number => {
    const tm = (stns[i].t + stns[i + 1].t) / 2
    const dup = same(i, i + 1)
    const well = stns[i].arch >= 0 && stns[i + 1].arch >= 0
    if (topless && !low) {
      // Behind the windscreen: its open back, then the cockpit open above point 8.
      if (i === cutI - 1 && ko >= 7) return -1
      if (tm > sh.screen && tm < sh.rear && ko >= 8) return -1
    }
    if (dup && ko > 2) return -1
    if (ko === 0 || ((dup || well) && ko <= 2)) return C_UNDER
    const cabHere = tm > sh.hood && tm < sh.deck
    const screen = (tm > sh.hood && tm < sh.screen) || (tm > sh.rear && tm < sh.deck)
    if (topless && low && tm > sh.screen && tm < sh.rear && ko >= 8) return C_INTERIOR
    // The side glass runs forward under the raked windscreen pillar, one dark canopy; behind the roof the sides are buttresses.
    if (ko === 7 && cabHere) return topless || tm > sh.rear || tm < sh.hood + 0.2 * (sh.screen - sh.hood) ? C_PAINT : C_GLASS
    // The roadster has no rear glass; the scythe and the track car cover their engines in louvred panels.
    if (ko >= 8 && screen) {
      if (!((topless || lk === 'scythe' || lk === 'track' || kit) && tm > sh.screen)) return C_GLASS
      // An ultra car's engine cover takes the roof's colour, or its stripes.
      return liv('roof') || (liv('stripes') && ko === 9) ? C_PAINT2 : C_PAINT
    }
    if (!low) {
      if (inT(d.head, tm, ko)) return lk === 'wedge' ? C_BLACK : C_HEAD
      // A dark housing along the inner edge of each lamp gives the lens some depth.
      if (lk !== 'wedge' && tm > d.head[0] && tm < d.head[1] && ko === d.head[3] + 1) return C_BLACK
      if (inT(d.sig, tm, ko)) return side < 0 ? C_SIGNAL_L : C_SIGNAL_R
      if (d.intake > 0 && tm > tRA - d.intake && tm < tRA && (ko === 3 || ko === 4)) return C_BLACK
      if (d.gill > 0 && tm > tFA && tm < tFA + d.gill && (ko === 3 || ko === 4)) return C_BLACK
      if (inT(d.vents, tm, ko)) return C_BLACK
      if (d.skirt && ko <= 2) return C_CARBON
    }
    if (ko <= 2 && (tm < 0.03 || tm > 0.97)) return C_BLACK
    if (kit && kit.hero && ko >= 3 && ko <= 6 && tm > 0.012 && tm < 0.12) {
      // The hero's front corners: dark recesses under the wings, where its lamps and blades sit.
      return C_BLACK
    }
    if (kit) {
      // The livery: the second colour on its own parts of the body.
      if (liv('lower') && ko <= 3) return C_PAINT2
      if (liv('roof') && ko >= 8 && tm > sh.screen && tm < sh.deck) return C_PAINT2
      if (liv('stripes') && ko === 9) return C_PAINT2
      if (liv('side') && ko === 4) return C_PAINT2
      if (liv('flank') && (ko === 3 || ko === 4) && tm > tFA && tm < tRA) return C_PAINT2
      if (liv('nose') && ko >= 7 && tm < sh.hood) return C_PAINT2
      if (liv('rear') && ko >= 1 && ko <= 6 && tm > cLine(c, s, ko) && tm < 0.985) return C_PAINT2
    }
    return C_PAINT
  }
  const corner = (p: V3, side: number): V3 => (side > 0 ? p : [-p[0], p[1], p[2]])
  for (const side of [1, -1]) {
    for (let k = 0; k < KK - 1; k++) {
      const ko = LK ? LK[k] : k
      // Neighbouring quads of one material share their common edge's vertices.
      let lastMat = -1
      let l1 = -1
      let l2 = -1
      for (let i = 0; i < N - 1; i++) {
        const mat = quadMat(i, ko, side)
        if (mat < 0) {
          lastMat = -1
          continue
        }
        const dup = same(i, i + 1)
        const well = stns[i].arch >= 0 && stns[i + 1].arch >= 0
        const plain = !dup && !(well && ko <= 2)
        let nq: V3[]
        if (plain) nq = [NH[i][k], NH[i + 1][k], NL[i + 1][k + 1], NL[i][k + 1]]
        else if (dup) {
          const f: V3 = [0, 0, stns[i].arch >= 0 ? 1 : -1]
          nq = [f, f, f, f]
        } else {
          const f: V3 = ko === 1 ? [1, 0, 0] : [0, -1, 0]
          nq = [f, f, f, f]
        }
        const q = [P[i][k], P[i + 1][k], P[i + 1][k + 1], P[i][k + 1]].map((p) => corner(p, side))
        const nn = nq.map((p) => corner(p, side))
        let a: number
        let e: number
        if (plain && mat === lastMat) {
          a = l1
          e = l2
        } else {
          a = cb.v(q[0], nn[0], q[0][2], q[0][1], mat)
          e = cb.v(q[3], nn[3], q[3][2], q[3][1], mat)
        }
        const b = cb.v(q[1], nn[1], q[1][2], q[1][1], mat)
        const f = cb.v(q[2], nn[2], q[2][2], q[2][1], mat)
        const fx = (q[1][1] - q[0][1]) * (q[3][2] - q[0][2]) - (q[1][2] - q[0][2]) * (q[3][1] - q[0][1])
        const fy = (q[1][2] - q[0][2]) * (q[3][0] - q[0][0]) - (q[1][0] - q[0][0]) * (q[3][2] - q[0][2])
        const fz = (q[1][0] - q[0][0]) * (q[3][1] - q[0][1]) - (q[1][1] - q[0][1]) * (q[3][0] - q[0][0])
        const m = [nn[0][0] + nn[1][0] + nn[2][0] + nn[3][0], nn[0][1] + nn[1][1] + nn[2][1] + nn[3][1], nn[0][2] + nn[1][2] + nn[2][2] + nn[3][2]]
        if (fx * m[0] + fy * m[1] + fz * m[2] >= 0) cb.face(a, b, f, e)
        else cb.face(a, e, f, b)
        lastMat = plain ? mat : -1
        l1 = b
        l2 = f
      }
    }
  }
  // Close the nose and the tail: a fan from the middle, one centre vertex per side. It is all paint: a dark
  // keel wedge here would show as a black V above the diffuser between the plate and the lamps.
  for (const end of [0, N - 1]) {
    const dir = end === 0 ? -1 : 1
    const ring = P[end]
    const nf: V3 = [0, 0, dir]
    const yc = (ring[0][1] + ring[KK - 1][1]) / 2
    for (const side of [1, -1]) {
      const cv = cb.v([0, yc, ring[0][2]], nf, ring[0][2], yc, C_PAINT)
      for (let k = 0; k < KK - 1; k++) {
        const p0 = corner(ring[k], side)
        const p1 = corner(ring[k + 1], side)
        const c0 = cv
        const a = cb.v(p0, nf, p0[2], p0[1], C_PAINT)
        const b = cb.v(p1, nf, p1[2], p1[1], C_PAINT)
        // Facing along dir: seen from outside the points run anticlockwise.
        const cross = (p0[0] - 0) * (p1[1] - yc) - (p0[1] - yc) * (p1[0] - 0)
        if (cross * dir > 0) cb.triI(c0, a, b)
        else cb.triI(c0, b, a)
      }
    }
  }

  /* ---- far away: dark arches, the wing, the hoops ------------------- */
  const wn = width(0)
  const wt = width(1)
  const yn0 = bottom(0)
  const yt0 = bottom(1)
  const yTop = bodyRing(c, 1)[6][1]
  const tl = (f: number): number => yt0 + (yTop - yt0) * f
  if (low) {
    for (const az of axles) {
      const t = (az - noseZ) / s.len
      const x = width(t) + 0.006
      const yb = bottom(t)
      for (const side of [-1, 1]) {
        const ce: V3 = [side * x, Math.max(yb, s.wheelR * 0.6), az]
        for (let q = 0; q < 5; q++) {
          const a0 = (q / 5) * Math.PI
          const a1 = ((q + 1) / 5) * Math.PI
          cb.tri([ce, [side * x, Math.max(yb, s.wheelR + Math.sin(a0) * Ra), az + Math.cos(a0) * Ra], [side * x, Math.max(yb, s.wheelR + Math.sin(a1) * Ra), az + Math.cos(a1) * Ra]], [side, 0, 0], C_UNDER)
        }
      }
    }
    // The tail lamps, one strip a side at the height of the real ones (and of their night glow), over a dark
    // diffuser, and a dark mouth on the nose, so the car still reads from either end.
    const ty = yTop - 0.07
    for (const side of [-1, 1]) cb.panel(tailZ, 1, side * wt * 0.3, lk === 'wedge' ? tl(0.5) : ty - 0.03, side * wt * 0.9, lk === 'wedge' ? tl(0.8) : ty + 0.03, C_TAIL)
    cb.panel(tailZ, 1, -wt * 0.92, yt0 + 0.012, wt * 0.92, tl(lk === 'gt' ? 0.22 : 0.36), lk === 'wedge' || lk === 'gt' ? C_BLACK : C_CARBON)
    const yc = bodyRing(c, 0)[11][1]
    cb.panel(noseZ, -1, -wn * 0.62, yn0 + 0.012, wn * 0.62, yn0 + (yc - yn0) * 0.6, C_BLACK)
  }

  /* ---- pieces --------------------------------------------------------- */
  const yBack = (t: number): number => bodyRing(c, t)[11][1]
  // Wings: an inverted aerofoil on pylons or swan necks, with end plates.
  const plates = (z: number, y: number, span: number, chord: number, drop: number, mat: number): void => {
    for (const side of [-1, 1]) {
      const x0 = side > 0 ? span : -span - 0.012
      prism(cb, [[z - 0.04, y - drop], [z + chord + 0.06, y - drop * 0.6], [z + chord + 0.06, y + 0.11], [z - 0.02, y + 0.05]], 0, x0, x0 + 0.012, mat)
    }
  }
  if (lk === 'scythe') {
    const z = tailZ - 0.48
    const y = yBack(tAt(z + 0.15)) + 0.3
    wingFoil(cb, z, y, hw * 0.86, 0.34, 0.07, 0.16, C_CARBON)
    if (!low) {
      plates(z, y, hw * 0.86, 0.34, 0.1, C_CARBON)
      for (const side of [-1, 1]) {
        const x = side * 0.42
        const zb = z + 0.12
        beam(cb, [x, yBack(tAt(zb)) - 0.04, zb - 0.06], [x, y - 0.02, zb + 0.04], 0.012, 0.07, C_CARBON, [0, 0, 1])
      }
    } else for (const side of [-1, 1]) beam(cb, [side * 0.42, yBack(tAt(z + 0.12)), z + 0.1], [side * 0.42, y, z + 0.14], 0.012, 0.05, C_CARBON, [0, 0, 1], false)
  }
  if (lk === 'track') {
    // The swan-neck wing: high, wide and steep, hung from above on two necks rising out of the deck.
    const z = tailZ - 0.4
    const y = top(1) + 0.38
    wingFoil(cb, z, y, hw * 0.92, 0.4, 0.075, 0.2, C_CARBON)
    if (!low) {
      plates(z, y, hw * 0.92, 0.4, 0.14, C_CARBON)
      // A gurney flap along the trailing edge.
      beam(cb, [-hw * 0.92, y + 0.4 * Math.sin(0.2) + 0.015, z + 0.4 * Math.cos(0.2) - 0.01], [hw * 0.92, y + 0.4 * Math.sin(0.2) + 0.015, z + 0.4 * Math.cos(0.2) - 0.01], 0.004, 0.022, C_CARBON, [0, 0, 1], false)
      for (const side of [-1, 1]) {
        const x = side * 0.36
        const zb = z - 0.2
        const pts: V3[] = [[x, yBack(tAt(zb)) - 0.05, zb], [x, y + 0.03, zb + 0.06], [x, y + 0.17, zb + 0.16], [x, y + 0.2, z + 0.24], [x, y + 0.08, z + 0.28]]
        for (let i = 0; i < pts.length - 1; i++) beam(cb, pts[i], pts[i + 1], 0.012, 0.035, C_CARBON, [0, 0, 1], i === pts.length - 2)
      }
    } else for (const side of [-1, 1]) beam(cb, [side * 0.36, yBack(tAt(z - 0.2)), z - 0.2], [side * 0.36, y + 0.15, z + 0.25], 0.012, 0.04, C_CARBON, [0, 0, 1], false)
  }
  if (lk === 'hyper') {
    // A slim wing laid low over the long tail, and a fin down the spine to meet it.
    const z = tailZ - 0.36
    const y = yBack(tAt(z + 0.15)) + 0.13
    wingFoil(cb, z, y, hw * 0.8, 0.3, 0.05, 0.1, C_CARBON)
    const za = zAt(sh.rear - 0.02)
    const ya = roof(sh.rear - 0.02)
    const zt = z + 0.3
    prism(cb, [[za, ya - 0.06], [zt, yBack(tAt(zt)) - 0.04], [zt, y + 0.06], [za, ya + 0.004]], 0, -0.007, 0.007, C_PAINT)
    if (!low) {
      for (const side of [-1, 1]) {
        const x = side * hw * 0.8
        prism(cb, [[z - 0.02, y - 0.03], [z + 0.34, y + 0.0], [z + 0.34, y + 0.08], [z + 0.02, y + 0.04]], 0, side > 0 ? x : x - 0.01, side > 0 ? x + 0.01 : x, C_CARBON)
        beam(cb, [side * 0.5, yBack(tAt(z + 0.18)) - 0.04, z + 0.14], [side * 0.5, y, z + 0.18], 0.01, 0.04, C_CARBON, [0, 0, 1], false)
      }
    }
  }

  if (kit && kit.wing) {
    const W = kit.wing
    const z = tailZ - W.back
    const span = hw * W.span
    if (W.kind === 'swan') {
      // Hung from above on two swan necks rising out of the deck.
      const y = top(1) + W.lift
      // A wing that moves is a part of its own, turning about the tops of its necks.
      const wcb = W.animated && !low && out ? new CB() : cb
      wingFoil(wcb, z, y, span, W.chord, 0.075, W.aoa, kit.hero ? C_PAINT : C_CARBON)
      const te = [z + W.chord * Math.cos(W.aoa), y + W.chord * Math.sin(W.aoa)]
      if (!low) {
        if (kit.hero) {
          // Swept carbon end plates, cut away underneath, their top edges in red; and a second, smaller element
          // riding above the trailing edge of the main plane, in the body colour.
          for (const side of [-1, 1]) {
            const x0 = side > 0 ? span : -span - 0.014
            prism(wcb, [[z - 0.05, y - 0.05], [z + 0.12, y - 0.13], [z + W.chord + 0.08, y - 0.08], [z + W.chord + 0.16, y + 0.2], [z + 0.04, y + 0.09]], 0, x0, x0 + 0.014, C_CARBON)
            beam(wcb, [side * (span + 0.007), y + 0.095, z + 0.04], [side * (span + 0.007), y + 0.205, z + W.chord + 0.16], 0.01, 0.006, C_PAINT2, [1, 0, 0])
          }
          wingFoil(wcb, te[0] - 0.12, te[1] + 0.05, span - 0.02, W.chord * 0.42, 0.045, W.aoa + 0.42, C_PAINT)
          beam(wcb, [-span, te[1] + 0.012, te[0] - 0.008], [span, te[1] + 0.012, te[0] - 0.008], 0.004, 0.016, C_PAINT2, [0, 0, 1], false)
        } else plates(z, y, span, W.chord, 0.14, C_CARBON)
        beam(wcb, [-span, te[1] + 0.015, te[0] - 0.01], [span, te[1] + 0.015, te[0] - 0.01], 0.004, 0.022, C_CARBON, [0, 0, 1], false)
        if (wcb !== cb && out) out.parts.push({ mesh: wcb.done(), pivot: [0, y + 0.12, z + 0.27], drive: 'wing' })
        for (const side of [-1, 1]) {
          const x = side * 0.34
          const zb = z - 0.2
          const pts: V3[] = [[x, yBack(tAt(zb)) - 0.05, zb], [x, y + 0.03, zb + 0.06], [x, y + 0.17, zb + 0.16], [x, y + 0.2, z + 0.24], [x, y + 0.08, z + 0.28]]
          for (let i = 0; i < pts.length - 1; i++) beam(cb, pts[i], pts[i + 1], 0.012, 0.035, C_CARBON, [0, 0, 1], i === pts.length - 2)
        }
      } else for (const side of [-1, 1]) beam(cb, [side * 0.34, yBack(tAt(z - 0.2)), z - 0.2], [side * 0.34, y + 0.15, z + 0.25], 0.012, 0.04, C_CARBON, [0, 0, 1], false)
    } else if (W.kind === 'active') {
      // A panel lying in the tail, hinged at its leading edge: it stands up at speed and as an airbrake.
      const z1 = tailZ - W.back
      const z0 = z1 - W.chord
      const y0 = yBack(tAt(z0)) + 0.016
      const y1 = yBack(tAt(z1)) + 0.016
      const acb = W.animated && !low && out ? new CB() : cb
      prism(acb, [[z0, y0], [z1, y1], [z1, y1 + 0.022], [z0 + 0.03, y0 + 0.018]], 0, -span, span, C_PAINT)
      if (!low) {
        cb.panel(z0 + 0.01, -1, -span, y0 - 0.012, span, y0 + 0.002, C_BLACK)
        for (const side of [-1, 1]) beam(acb, [side * span * 0.5, y0 - 0.004, z0 + 0.05], [side * span * 0.5, y1 - 0.01, z1 - 0.05], 0.012, 0.006, C_BLACK, [0, 1, 0])
      }
      if (acb !== cb && out) out.parts.push({ mesh: acb.done(), pivot: [0, y0, z0], drive: 'active' })
    } else {
      // On pylons standing on the deck, or low over the tail on two slim stalks.
      const y = yBack(tAt(z + 0.15)) + W.lift
      wingFoil(cb, z, y, span, W.chord, W.kind === 'low' ? 0.05 : 0.07, W.aoa, C_CARBON)
      const px = W.kind === 'low' ? 0.5 : 0.4
      if (!low) {
        if (W.kind === 'pylon') plates(z, y, span, W.chord, 0.1, C_CARBON)
        else {
          for (const side of [-1, 1]) {
            const x = side * span
            prism(cb, [[z - 0.02, y - 0.03], [z + W.chord + 0.04, y + 0.0], [z + W.chord + 0.04, y + 0.08], [z + 0.02, y + 0.04]], 0, side > 0 ? x : x - 0.01, side > 0 ? x + 0.01 : x, C_CARBON)
          }
        }
        for (const side of [-1, 1]) {
          const zb = z + 0.12
          beam(cb, [side * px, yBack(tAt(zb)) - 0.04, zb - 0.06], [side * px, y - 0.02, zb + 0.04], 0.012, 0.06, C_CARBON, [0, 0, 1])
        }
      } else for (const side of [-1, 1]) beam(cb, [side * px, yBack(tAt(z + 0.12)), z + 0.1], [side * px, y, z + 0.14], 0.012, 0.05, C_CARBON, [0, 0, 1], false)
    }
  }
  if (kit && kit.fin > 0) {
    // A shark fin down the spine: from the back of the roof to the wing, or toward the tail.
    const za = zAt(sh.rear - 0.02)
    const ya = roof(sh.rear - 0.02)
    const zt = kit.wing ? tailZ - kit.wing.back + 0.2 : tailZ - 0.3
    const yb = yBack(tAt(zt))
    prism(cb, [[za, ya - 0.06], [zt, yb - 0.04], [zt, yb + kit.fin], [za, ya + 0.004]], 0, -0.008, 0.008, C_PAINT)
  }

  if (low) return cb.done()

  /* ---- the front ------------------------------------------------------ */
  const yc0 = bodyRing(c, 0)[11][1]
  const ys0 = bodyRing(c, 0)[6][1]
  // The mouth, and the splitter under it.
  if (lk === 'wedge') {
    // A black band across the nose with the signals in it; the lamps lie flat on the bonnet.
    cb.panel(noseZ, -1, -wn * 0.92, yn0 + 0.012, wn * 0.92, yn0 + (yc0 - yn0) * 0.8, C_BLACK)
    // The signals lie a full centimetre proud of the band, so the two never fight for the same depth.
    for (const side of [-1, 1]) cb.panel(noseZ - 0.012, -1, side * wn * 0.62, yn0 + (yc0 - yn0) * 0.3, side * wn * 0.86, yn0 + (yc0 - yn0) * 0.62, side < 0 ? C_SIGNAL_L : C_SIGNAL_R)
    // A slim chrome bumper blade.
    beam(cb, [-wn * 0.9, yn0 - 0.01, noseZ - 0.025], [wn * 0.9, yn0 - 0.01, noseZ - 0.025], 0.02, 0.016, C_BLACK)
  } else {
    if (lk !== 'gt') cb.panel(noseZ, -1, -wn * 0.62, yn0 + 0.012, wn * 0.62, yn0 + (yc0 - yn0) * 0.66, C_BLACK)
    for (const side of [-1, 1]) cb.panel(noseZ, -1, side * wn * 0.68, yn0 + 0.012, side * wn * 0.92, yn0 + (ys0 - yn0) * 0.5, C_BLACK)
    if (lk === 'gt') {
      // A wide oval grille in a chrome surround.
      const gy = yn0 + (yc0 - yn0) * 0.48
      const gh = (yc0 - yn0) * 0.34
      prism(cb, circ(0, gy, wn * 0.56, gh * 1.18, 16), 2, noseZ - 0.016, noseZ + 0.02, C_CHROME, true, C_CHROME)
      prism(cb, circ(0, gy, wn * 0.52, gh, 16), 2, noseZ - 0.028, noseZ + 0.02, C_BLACK, false, C_BLACK)
    }
    const sp = lk === 'track' ? 0.1 : lk === 'gt' ? 0.02 : 0.06
    prism(cb, [[-wn * 0.98, noseZ + 0.32], [-wn * 0.98, noseZ - sp * 0.3], [-wn * 0.8, noseZ - sp], [wn * 0.8, noseZ - sp], [wn * 0.98, noseZ - sp * 0.3], [wn * 0.98, noseZ + 0.32]], 1, yn0 - 0.026, yn0 - 0.004, C_CARBON)
  }
  if (lk === 'track' || (kit && kit.canards)) {
    // Canards: two little blades on each corner of the nose.
    for (const side of [-1, 1]) {
      for (const [f, zz] of [[0.3, 0.1], [0.55, 0.2]]) {
        const z = noseZ + zz
        const r = bodyRing(c, tAt(z))
        const x = side * (r[4][0] - 0.01)
        const y = yn0 + (r[5][1] - yn0) * f
        prism(cb, [[x, z - 0.05], [x + side * 0.1, z + 0.02], [x, z + 0.12]], 1, y - 0.006, y + 0.006, C_CARBON)
      }
    }
  }
  if (kit) {
    const yMid = yn0 + (yc0 - yn0) * 0.5
    if (kit.nose === 'horseshoe') {
      // A tall chrome horseshoe in the middle of the nose, dark inside, filling most of its height.
      const gh = (yc0 - yn0) * 0.4
      prism(cb, circ(0, yMid + gh * 0.08, 0.26, gh * 1.25, 22), 2, noseZ - 0.02, noseZ + 0.03, C_CHROME, true, C_CHROME)
      prism(cb, circ(0, yMid + gh * 0.08, 0.22, gh * 1.08, 22), 2, noseZ - 0.032, noseZ + 0.03, C_BLACK, false, C_BLACK)
      for (let i = 1; i < 4; i++) beam(cb, [-0.2, yMid + gh * (i / 2 - 1) * 0.9, noseZ - 0.036], [0.2, yMid + gh * (i / 2 - 1) * 0.9, noseZ - 0.036], 0.003, 0.003, C_CHROME, [0, 1, 0])
    } else if (kit.nose === 'split') {
      // A painted keel down the middle splits the mouth in two.
      prism(cb, [[-0.11, noseZ - 0.02], [0.11, noseZ - 0.02], [0.11, noseZ + 0.34], [-0.11, noseZ + 0.34]], 1, yn0 + 0.01, yn0 + (yc0 - yn0) * 0.78, C_PAINT)
    } else if (kit.nose === 'bar') {
      // A thin light bar the full width of the nose.
      cb.panel(noseZ - 0.006, -1, -wn * 0.82, yn0 + (yc0 - yn0) * 0.7, wn * 0.82, yn0 + (yc0 - yn0) * 0.77, C_HEAD)
    } else if (kit.nose === 'arrow') {
      // Black blades sweep up and out from the mouth to the corners, like arrowheads.
      for (const side of [-1, 1]) {
        beam(cb, [side * wn * 0.3, yn0 + 0.05, noseZ - 0.018], [side * wn * 0.94, yn0 + (ys0 - yn0) * 0.72, noseZ + 0.1], 0.03, 0.012, C_BLACK, [0, 0, 1])
        beam(cb, [side * wn * 0.62, yn0 + 0.03, noseZ - 0.012], [side * wn * 0.95, yn0 + 0.03, noseZ + 0.05], 0.022, 0.01, C_BLACK, [0, 0, 1])
      }
    } else if (kit.nose === 'shield') {
      // A wide grille, narrower at the top, with chrome slats across it in a chrome surround.
      const y0 = yn0 + 0.02
      const y1 = Math.max(y0 + 0.08, yc0 - 0.015)
      prism(cb, [[-wn * 0.66, y0 - 0.01], [wn * 0.66, y0 - 0.01], [wn * 0.52, y1 + 0.012], [-wn * 0.52, y1 + 0.012]], 2, noseZ - 0.018, noseZ + 0.03, C_CHROME)
      prism(cb, [[-wn * 0.62, y0], [wn * 0.62, y0], [wn * 0.49, y1], [-wn * 0.49, y1]], 2, noseZ - 0.026, noseZ + 0.03, C_BLACK)
      for (let i = 1; i < 5; i++) {
        const y = y0 + ((y1 - y0) * i) / 5
        const w = wn * (0.62 - 0.13 * (i / 5))
        beam(cb, [-w, y, noseZ - 0.03], [w, y, noseZ - 0.03], 0.004, 0.003, C_CHROME, [0, 1, 0])
      }
    } else if (kit.nose === 'smile') {
      // A wide, low mouth, rounded at its ends, with a carbon lip.
      const gy = yn0 + (yc0 - yn0) * 0.42
      const gh = Math.max(0.05, (yc0 - yn0) * 0.32)
      prism(cb, circ(0, gy, wn * 0.7, gh, 22), 2, noseZ - 0.024, noseZ + 0.03, C_BLACK, false, C_BLACK)
      beam(cb, [-wn * 0.62, gy - gh * 0.55, noseZ - 0.03], [wn * 0.62, gy - gh * 0.55, noseZ - 0.03], 0.012, 0.006, C_CARBON, [0, 1, 0])
    } else if (kit.nose === 'hexa') {
      // Two big hexagonal intakes at the corners, a smaller hexagon between them, black.
      for (const side of [-1, 1]) {
        prism(cb, circ(side * wn * 0.62, yn0 + (yc0 - yn0) * 0.42, wn * 0.26, (yc0 - yn0) * 0.4, 6, Math.PI / 6), 2, noseZ - 0.024, noseZ + 0.03, C_BLACK, false, C_BLACK)
      }
      prism(cb, circ(0, yn0 + (yc0 - yn0) * 0.35, wn * 0.22, (yc0 - yn0) * 0.25, 6, Math.PI / 6), 2, noseZ - 0.024, noseZ + 0.03, C_BLACK, false, C_BLACK)
    } else if (kit.nose === 'vane') {
      // A wide oval mouth across the nose, dark inside, with a slim bar across it.
      const gy = yn0 + (yc0 - yn0) * 0.46
      prism(cb, circ(0, gy, wn * 0.74, (yc0 - yn0) * 0.36, 24), 2, noseZ - 0.024, noseZ + 0.03, C_BLACK, false, C_BLACK)
      beam(cb, [-wn * 0.6, gy, noseZ - 0.03], [wn * 0.6, gy, noseZ - 0.03], 0.006, 0.006, C_PAINT, [0, 1, 0])
    } else if (kit.nose === 'ovalmouth') {
      // An oval mouth in the middle and a round intake low at each corner.
      prism(cb, circ(0, yn0 + (yc0 - yn0) * 0.45, wn * 0.36, (yc0 - yn0) * 0.34, 18), 2, noseZ - 0.024, noseZ + 0.03, C_BLACK, false, C_BLACK)
      for (const side of [-1, 1]) {
        prism(cb, circ(side * wn * 0.7, yn0 + (yc0 - yn0) * 0.38, wn * 0.13, wn * 0.13, 14), 2, noseZ - 0.02, noseZ + 0.03, C_CHROME, true, C_CHROME)
        prism(cb, circ(side * wn * 0.7, yn0 + (yc0 - yn0) * 0.38, wn * 0.1, wn * 0.1, 14), 2, noseZ - 0.03, noseZ + 0.03, C_BLACK, false, C_BLACK)
      }
    }
    if (kit.lamps) {
      // The headlamps: lenses on the corners of the nose, each a little proud of the skin.
      const at = (t: number, kf: number, side: number, out: number): V3 => {
        const r = bodyRing(c, t)
        const k = Math.min(10, Math.floor(kf))
        const f = kf - k
        const a = r[k]
        const b = r[k + 1]
        return [side * (a[0] + (b[0] - a[0]) * f + out), a[1] + (b[1] - a[1]) * f + out * 0.6, a[2] - out]
      }
      for (const side of [-1, 1]) {
        const lp = kit.lamps
        if (lp === 'quad') {
          // Four small square lamps in a row, in a black strip.
          beam(cb, at(0.026, 6.7, side, 0.006), at(0.082, 5.6, side, 0.006), 0.03, 0.006, C_BLACK, [side, 1, -1])
          for (let i = 0; i < 4; i++) {
            const p = at(0.03 + 0.014 * i, 6.62 - 0.27 * i, side, 0.014)
            cb.box(p[0], p[1], p[2], 0.017, 0.016, 0.006, C_HEAD)
          }
        } else if (lp === 'slim') {
          beam(cb, at(0.024, 6.9, side, 0.006), at(0.095, 5.7, side, 0.006), 0.026, 0.006, C_BLACK, [side, 1, -1])
          beam(cb, at(0.026, 6.88, side, 0.012), at(0.092, 5.72, side, 0.012), 0.01, 0.005, C_HEAD, [side, 1, -1])
        } else if (lp === 'yshape') {
          // A Y of light: a stem and two arms.
          const j = at(0.05, 6.1, side, 0.012)
          beam(cb, j, at(0.085, 5.5, side, 0.012), 0.007, 0.005, C_HEAD, [side, 1, -1])
          beam(cb, j, at(0.022, 6.85, side, 0.012), 0.007, 0.005, C_HEAD, [side, 1, -1])
          beam(cb, j, at(0.03, 5.5, side, 0.012), 0.007, 0.005, C_HEAD, [side, 1, -1])
          beam(cb, at(0.02, 6.6, side, 0.004), at(0.09, 5.6, side, 0.004), 0.034, 0.006, C_BLACK, [side, 1, -1])
        } else if (lp === 'oval') {
          // An upright oval cluster in chrome with two round lamps in it.
          const p = at(0.035, 6.2, side, 0.01)
          prism(cb, circ(p[0], p[1], 0.06, 0.085, 14), 2, p[2] - 0.02, p[2] + 0.02, C_CHROME, true, C_CHROME)
          prism(cb, circ(p[0], p[1], 0.05, 0.075, 14), 2, p[2] - 0.026, p[2] + 0.02, C_BLACK, false, C_BLACK)
          for (const dy of [-0.035, 0.035]) prism(cb, circ(p[0], p[1] + dy, 0.028, 0.028, 12), 2, p[2] - 0.03, p[2] + 0.02, C_HEAD, true, C_HEAD)
        } else if (lp === 'tube') {
          // A wide strip of light, a round lamp at its outer end.
          beam(cb, at(0.025, 6.8, side, 0.006), at(0.075, 5.8, side, 0.006), 0.028, 0.006, C_BLACK, [side, 1, -1])
          beam(cb, at(0.027, 6.78, side, 0.012), at(0.07, 5.85, side, 0.012), 0.012, 0.005, C_HEAD, [side, 1, -1])
          const p = at(0.07, 5.9, side, 0.014)
          prism(cb, circ(p[0], p[1], 0.024, 0.024, 12), 2, p[2] - 0.02, p[2] + 0.01, C_HEAD, true, C_HEAD)
        } else {
          // A slim lamp split by a body-colour fin.
          beam(cb, at(0.03, 6.8, side, 0.006), at(0.1, 5.9, side, 0.006), 0.028, 0.006, C_BLACK, [side, 1, -1])
          beam(cb, at(0.032, 6.78, side, 0.012), at(0.097, 5.92, side, 0.012), 0.01, 0.005, C_HEAD, [side, 1, -1])
          const m = at(0.064, 6.35, side, 0.016)
          cb.box(m[0], m[1], m[2], 0.006, 0.03, 0.012, C_PAINT)
        }
      }
    }
  }
  if (lk === 'wedge') {
    // The lamps lie flat on the bonnet in the manner of the pop-up years: a black well, a lens set in it.
    const nL = 4
    for (const side of [-1, 1]) {
      const pts: V3[][] = []
      for (let i = 0; i <= nL; i++) {
        const r = bodyRing(c, d.head[0] + 0.01 + ((d.head[1] - d.head[0] - 0.02) * i) / nL)
        const row: V3[] = []
        for (const f of [0.15, 0.5, 0.85]) {
          // Across the lamp from ring point 7 toward 9, lifted clear of the black well.
          const a = f < 0.5 ? r[7] : r[8]
          const b = f < 0.5 ? r[8] : r[9]
          const u = f < 0.5 ? f * 2 : (f - 0.5) * 2
          row.push([side * (a[0] + (b[0] - a[0]) * u), a[1] + (b[1] - a[1]) * u + 0.012, a[2]])
        }
        pts.push(row)
      }
      for (let i = 0; i < nL; i++) {
        for (let j = 0; j < 2; j++) cb.quadN([pts[i][j], pts[i + 1][j], pts[i + 1][j + 1], pts[i][j + 1]], [[0, 1, -0.4], [0, 1, -0.4], [0, 1, -0.4], [0, 1, -0.4]], C_HEAD)
      }
    }
  }

  /* ---- the back ------------------------------------------------------- */
  const diff = lk === 'gt' ? 0.22 : 0.36
  cb.panel(tailZ, 1, -wt * 0.92, yt0 + 0.012, wt * 0.92, tl(diff), lk === 'wedge' || lk === 'gt' ? C_BLACK : C_CARBON)
  if (lk !== 'gt' && lk !== 'wedge') {
    // Diffuser fins hanging under the tail.
    // Spaced to leave the exhausts that exit through the diffuser room between the fins.
    const fins = lk === 'track' || lk === 'hyper' ? [-0.62, -0.32, 0, 0.32, 0.62] : [-0.56, -0.28, 0.28, 0.56]
    const zf = tailZ - (lk === 'hyper' ? 0.62 : 0.45)
    for (const f of fins) {
      const x = f * wt
      prism(cb, [[zf, bottom(tAt(zf)) + 0.01], [tailZ + 0.035, tl(diff) - 0.02], [tailZ + 0.035, clr + 0.02]], 0, x - 0.007, x + 0.007, C_CARBON)
    }
  }
  // The plate: on the wedge low on its black panel, on the track car above its rain light, on the rest just
  // above the diffuser. It stands a centimetre proud of anything it lies over.
  const plY = lk === 'wedge' ? tl(0.18) : lk === 'track' ? tl(diff) + 0.085 : tl(diff + 0.05)
  const plTop = plY + 0.11
  cb.panel(tailZ + 0.012, 1, -0.19, plY, 0.19, plTop, C_PLATE)
  // Tail lamps; the wedge's sit on its black band, so they stand a centimetre proud of it.
  const lampZ = lk === 'wedge' ? tailZ + 0.012 : tailZ
  const lamp = (x0: number, y0: number, x1: number, y1: number, mat: number): void => {
    for (const side of [-1, 1]) cb.panel(lampZ, 1, side * x0, y0, side * x1, y1, mat === C_SIGNAL_L ? (side < 0 ? C_SIGNAL_L : C_SIGNAL_R) : mat)
  }
  const round = (x: number, y: number, r: number, mat: number): void => {
    for (const side of [-1, 1]) {
      prism(cb, circ(side * x, y, r, r, 12), 2, tailZ - 0.02, tailZ + 0.03, C_CHROME, true, -1)
      prism(cb, circ(side * x, y, r * 0.84, r * 0.84, 12), 2, tailZ - 0.02, tailZ + 0.034, mat, false, mat)
    }
  }
  const ty = yTop - 0.07
  if (kit) {
    const lt = kit.tail
    if (lt === 'bar') {
      cb.panel(tailZ, 1, -wt * 0.93, ty - 0.005, wt * 0.93, ty + 0.035, C_TAIL)
      lamp(wt * 0.7, ty - 0.05, wt * 0.9, ty - 0.032, C_SIGNAL_L)
      lamp(wt * 0.3, ty - 0.05, wt * 0.46, ty - 0.032, C_REVERSE)
    } else if (lt === 'blades') {
      lamp(wt * 0.28, ty + 0.01, wt * 0.95, ty + 0.04, C_TAIL)
      lamp(wt * 0.55, ty - 0.07, wt * 0.95, ty - 0.045, C_TAIL)
      lamp(wt * 0.12, ty - 0.06, wt * 0.24, ty - 0.04, C_REVERSE)
      lamp(wt * 0.86, ty - 0.025, wt * 0.95, ty - 0.008, C_SIGNAL_L)
    } else if (lt === 'round2') {
      round(wt * 0.68, ty - 0.02, 0.075, C_TAIL)
      lamp(wt * 0.86, ty - 0.12, wt * 0.94, ty - 0.09, C_SIGNAL_L)
      lamp(wt * 0.3, ty - 0.1, wt * 0.42, ty - 0.075, C_REVERSE)
    } else if (lt === 'round4') {
      round(wt * 0.78, ty - 0.01, 0.05, C_TAIL)
      round(wt * 0.6, ty - 0.01, 0.05, C_TAIL)
      lamp(wt * 0.86, ty - 0.1, wt * 0.94, ty - 0.075, C_SIGNAL_L)
      lamp(wt * 0.5, ty - 0.1, wt * 0.62, ty - 0.075, C_REVERSE)
    } else if (lt === 'frame') {
      // A thin frame of light round each corner of the tail.
      lamp(wt * 0.34, ty + 0.02, wt * 0.95, ty + 0.042, C_TAIL)
      lamp(wt * 0.91, ty - 0.13, wt * 0.95, ty + 0.042, C_TAIL)
      lamp(wt * 0.6, ty - 0.13, wt * 0.91, ty - 0.112, C_TAIL)
      lamp(wt * 0.4, ty - 0.03, wt * 0.52, ty - 0.012, C_REVERSE)
      lamp(wt * 0.72, ty - 0.06, wt * 0.86, ty - 0.042, C_SIGNAL_L)
    } else if (lt === 'arrow') {
      // Arrowheads of light: two strokes meeting at a point, with a stem toward the middle.
      for (const side of [-1, 1]) {
        const tz = tailZ + 0.016
        beam(cb, [side * wt * 0.56, ty - 0.02, tz], [side * wt * 0.94, ty + 0.04, tz], 0.014, 0.008, C_TAIL, [0, 0, 1])
        beam(cb, [side * wt * 0.56, ty - 0.02, tz], [side * wt * 0.94, ty - 0.09, tz], 0.014, 0.008, C_TAIL, [0, 0, 1])
        beam(cb, [side * wt * 0.3, ty - 0.02, tz], [side * wt * 0.56, ty - 0.02, tz], 0.012, 0.008, C_TAIL, [0, 0, 1])
      }
      lamp(wt * 0.12, ty - 0.08, wt * 0.24, ty - 0.06, C_REVERSE)
      lamp(wt * 0.86, ty - 0.14, wt * 0.94, ty - 0.115, C_SIGNAL_L)
    } else if (lt === 'ring') {
      // Rings of light with a dark eye.
      for (const side of [-1, 1]) {
        const x = side * wt * 0.66
        prism(cb, circ(x, ty - 0.02, 0.085, 0.085, 16), 2, tailZ - 0.02, tailZ + 0.03, C_TAIL, true, C_TAIL)
        prism(cb, circ(x, ty - 0.02, 0.05, 0.05, 16), 2, tailZ - 0.02, tailZ + 0.036, C_BLACK, false, C_BLACK)
      }
      lamp(wt * 0.86, ty - 0.13, wt * 0.94, ty - 0.105, C_SIGNAL_L)
      lamp(wt * 0.36, ty - 0.12, wt * 0.48, ty - 0.1, C_REVERSE)
    } else if (lt === 'rings') {
      // Two rings of light a side, each round a dark eye.
      for (const side of [-1, 1]) {
        for (const f of [0.6, 0.82]) {
          const x = side * wt * f
          prism(cb, circ(x, ty - 0.01, 0.062, 0.062, 18), 2, tailZ - 0.02, tailZ + 0.03, C_TAIL, true, C_TAIL)
          prism(cb, circ(x, ty - 0.01, 0.04, 0.04, 18), 2, tailZ - 0.02, tailZ + 0.036, C_BLACK, false, C_BLACK)
        }
      }
      lamp(wt * 0.32, ty - 0.035, wt * 0.44, ty - 0.015, C_REVERSE)
      lamp(wt * 0.9, ty - 0.1, wt * 0.95, ty - 0.08, C_SIGNAL_L)
    } else if (lt === 'y') {
      // A Y of light at each corner: a stem toward the middle and two arms out to the corner.
      for (const side of [-1, 1]) {
        const tz = tailZ + 0.016
        const jx = side * wt * 0.7
        beam(cb, [side * wt * 0.46, ty - 0.02, tz], [jx, ty - 0.02, tz], 0.012, 0.008, C_TAIL, [0, 0, 1])
        beam(cb, [jx, ty - 0.02, tz], [side * wt * 0.94, ty + 0.045, tz], 0.012, 0.008, C_TAIL, [0, 0, 1])
        beam(cb, [jx, ty - 0.02, tz], [side * wt * 0.94, ty - 0.085, tz], 0.012, 0.008, C_TAIL, [0, 0, 1])
      }
      lamp(wt * 0.2, ty - 0.07, wt * 0.32, ty - 0.05, C_REVERSE)
      lamp(wt * 0.86, ty - 0.13, wt * 0.94, ty - 0.11, C_SIGNAL_L)
    } else if (lt === 'slim') {
      // One slim line of light the width of the tail, and a short bar below each end.
      beam(cb, [-wt * 0.92, ty + 0.02, tailZ + 0.016], [wt * 0.92, ty + 0.02, tailZ + 0.016], 0.008, 0.008, C_TAIL, [0, 0, 1])
      lamp(wt * 0.74, ty - 0.03, wt * 0.92, ty - 0.012, C_TAIL)
      lamp(wt * 0.55, ty - 0.03, wt * 0.68, ty - 0.012, C_REVERSE)
      lamp(wt * 0.86, ty - 0.07, wt * 0.93, ty - 0.05, C_SIGNAL_L)
    } else if (lt === 'thin') {
      // Thin blades of light swept round each corner, and a line between them.
      for (const side of [-1, 1]) {
        const tz = tailZ + 0.016
        beam(cb, [side * wt * 0.55, ty + 0.03, tz], [side * wt * 0.95, ty + 0.01, tz], 0.01, 0.008, C_TAIL, [0, 0, 1])
        beam(cb, [side * wt * 0.8, ty - 0.05, tz], [side * wt * 0.95, ty + 0.01, tz], 0.008, 0.008, C_TAIL, [0, 0, 1])
      }
      beam(cb, [-wt * 0.55, ty + 0.03, tailZ + 0.014], [wt * 0.55, ty + 0.03, tailZ + 0.014], 0.004, 0.006, C_TAIL, [0, 0, 1])
      lamp(wt * 0.3, ty - 0.04, wt * 0.42, ty - 0.022, C_REVERSE)
      lamp(wt * 0.62, ty - 0.04, wt * 0.74, ty - 0.022, C_SIGNAL_L)
    } else {
      // One small brake light high in the middle, and a slit of light at each corner.
      cb.panel(tailZ + 0.004, 1, -0.045, ty + 0.025, 0.045, ty + 0.055, C_TAIL)
      lamp(wt * 0.8, ty - 0.005, wt * 0.95, ty + 0.018, C_TAIL)
      lamp(wt * 0.8, ty - 0.04, wt * 0.9, ty - 0.022, C_SIGNAL_L)
      lamp(wt * 0.62, ty - 0.04, wt * 0.74, ty - 0.022, C_REVERSE)
    }
  } else if (lk === 'super') {
    round(wt * 0.72, ty - 0.02, 0.058, C_TAIL)
    round(wt * 0.48, ty - 0.02, 0.058, C_TAIL)
    lamp(wt * 0.86, ty - 0.12, wt * 0.94, ty - 0.08, C_SIGNAL_L)
    lamp(wt * 0.14, ty - 0.12, wt * 0.26, ty - 0.09, C_REVERSE)
  } else if (lk === 'scythe') {
    // Two thin blades of light, one over the other, swept to the corners.
    lamp(wt * 0.3, ty + 0.005, wt * 0.95, ty + 0.045, C_TAIL)
    lamp(wt * 0.5, ty - 0.08, wt * 0.95, ty - 0.05, C_TAIL)
    lamp(wt * 0.12, ty - 0.07, wt * 0.24, ty - 0.05, C_REVERSE)
    lamp(wt * 0.86, ty - 0.03, wt * 0.95, ty - 0.012, C_SIGNAL_L)
  } else if (lk === 'hyper') {
    // One bar of light the full width of the tail.
    cb.panel(tailZ, 1, -wt * 0.93, ty - 0.005, wt * 0.93, ty + 0.045, C_TAIL)
    lamp(wt * 0.7, ty - 0.05, wt * 0.9, ty - 0.032, C_SIGNAL_L)
    lamp(wt * 0.3, ty - 0.05, wt * 0.46, ty - 0.032, C_REVERSE)
  } else if (lk === 'gt') {
    lamp(wt * 0.5, ty - 0.035, wt * 0.93, ty + 0.03, C_TAIL)
    lamp(wt * 0.5, ty - 0.075, wt * 0.66, ty - 0.045, C_REVERSE)
    lamp(wt * 0.72, ty - 0.075, wt * 0.93, ty - 0.045, C_SIGNAL_L)
  } else if (lk === 'track') {
    lamp(wt * 0.62, ty - 0.005, wt * 0.95, ty + 0.025, C_TAIL)
    lamp(wt * 0.84, ty - 0.04, wt * 0.95, ty - 0.015, C_SIGNAL_L)
    // The rain light, low in the middle.
    cb.panel(tailZ + 0.004, 1, -0.05, tl(diff) + 0.02, 0.05, tl(diff) + 0.07, C_TAIL)
    lamp(wt * 0.3, ty - 0.005, wt * 0.42, ty + 0.025, C_REVERSE)
  } else if (lk === 'wedge') {
    // A black band, three square lamps each side in it.
    cb.panel(tailZ, 1, -wt * 0.95, tl(0.42), wt * 0.95, tl(0.86), C_BLACK)
    lamp(wt * 0.72, tl(0.5), wt * 0.92, tl(0.8), C_TAIL)
    lamp(wt * 0.5, tl(0.5), wt * 0.69, tl(0.8), C_TAIL)
    lamp(wt * 0.3, tl(0.5), wt * 0.47, tl(0.8), C_SIGNAL_L)
    lamp(wt * 0.12, tl(0.5), wt * 0.27, tl(0.8), C_REVERSE)
  } else {
    round(wt * 0.74, ty - 0.03, 0.055, C_TAIL)
    round(wt * 0.52, ty - 0.03, 0.055, C_TAIL)
    lamp(wt * 0.14, ty - 0.08, wt * 0.26, ty - 0.05, C_REVERSE)
    lamp(wt * 0.84, ty - 0.11, wt * 0.93, ty - 0.08, C_SIGNAL_L)
  }
  // Exhausts: chrome sleeves with a dark bore a centimetre proud of the sleeve's lip. None crosses the plate:
  // the hypercar and the track car exit high in the middle above it, the V12 low through the diffuser.
  const pipe = (x: number, y: number, r: number, sides: number): void => {
    out?.exhausts.push(x, y, tailZ + 0.06, r)
    prism(cb, circ(x, y, r, r, sides, Math.PI / sides), 2, tailZ - 0.06, tailZ + 0.045, C_CHROME, sides > 6, C_CHROME)
    prism(cb, circ(x, y, r * 0.72, r * 0.72, sides, Math.PI / sides), 2, tailZ + 0.02, tailZ + 0.057, C_UNDER, false, C_UNDER)
  }
  if (kit) {
    const pp = kit.pipes
    if (pp === 'hex3') for (const x of [-0.1, 0, 0.1]) pipe(x, plTop + 0.06, 0.042, 6)
    else if (pp === 'hex2') for (const x of [-0.075, 0.075]) pipe(x, plTop + 0.065, 0.05, 6)
    else if (pp === 'square4') for (const x of [-0.16, -0.055, 0.055, 0.16]) pipe(x, plTop + 0.055, 0.042, 4)
    else if (pp === 'round4') for (const x of [-0.052, 0.052]) for (const y of [plTop + 0.05, plTop + 0.135]) pipe(x, y, 0.04, 12)
    else if (pp === 'trio') for (const x of [-0.095, 0, 0.095]) pipe(x, plTop + 0.06, 0.044, 12)
    else if (pp === 'twinHigh') for (const x of [-0.07, 0.07]) pipe(x, plTop + 0.06, 0.05, 12)
    else if (pp === 'twinBig') for (const x of [-0.085, 0.085]) pipe(x, plTop + 0.075, 0.062, 14)
    else if (pp === 'center') {
      // One big pipe in the middle of the tail, in a carbon surround.
      prism(cb, circ(0, plTop + 0.08, 0.11, 0.08, 18), 2, tailZ - 0.04, tailZ + 0.03, C_CARBON, true, C_CARBON)
      pipe(0, plTop + 0.08, 0.068, 16)
    } else if (pp === 'quadSplit') for (const x of [-0.74, -0.62, 0.62, 0.74]) pipe(x * wt, tl(0.16), 0.04, 12)
    else if (pp === 'topExit') {
      // Two pipes low beside the diffuser, and two standing up out of the deck near the tail.
      for (const x of [-0.5, 0.5]) pipe(x * wt, tl(0.14), 0.04, 12)
      for (const x of [-0.16, 0.16]) {
        const zp = tailZ - 0.32
        const yd = yBack(tAt(zp))
        prism(cb, [[x - 0.05, zp - 0.05], [x + 0.05, zp - 0.05], [x + 0.05, zp + 0.05], [x - 0.05, zp + 0.05]], 1, yd - 0.04, yd + 0.012, C_CARBON)
        prism(cb, circ(x, zp, 0.038, 0.038, 12), 1, yd - 0.04, yd + 0.07, C_CHROME, true, -1)
        prism(cb, circ(x, zp, 0.028, 0.028, 12), 1, yd + 0.03, yd + 0.074, C_UNDER, false, C_UNDER)
      }
    }
  } else if (lk === 'scythe') for (const x of [-0.1, 0, 0.1]) pipe(x, tl(diff) - 0.075, 0.048, 6)
  else if (lk === 'hyper') for (const x of [-0.1, 0.1]) pipe(x, plTop + 0.055, 0.045, 12)
  else if (lk === 'gt') for (const x of [-0.62, -0.5, 0.5, 0.62]) pipe(x * wt, tl(0.12), 0.04, 12)
  else if (lk === 'track') for (const x of [-0.07, 0.07]) pipe(x, plTop + 0.06, 0.05, 12)
  else if (lk === 'wedge') for (const x of [-0.42, -0.32, 0.32, 0.42]) pipe(x * wt, tl(0.12), 0.035, 12)
  else for (const x of [-0.11, 0.11]) pipe(x, tl(diff) - 0.05, 0.048, 12)

  /* ---- on top --------------------------------------------------------- */
  if (lk === 'super') {
    // A ducktail: the deck kicks up at its edge.
    rib(cb, c, 0.985, 7, 11, 0.05, 0.05, 0.03, C_PAINT)
  }
  if (lk === 'gt') rib(cb, c, 0.99, 7, 11, 0.03, 0.04, 0.025, C_PAINT)
  if (lk === 'scythe' || lk === 'track') {
    // A roof scoop feeding the engine.
    const z0 = zAt(sh.rear - 0.07)
    const z1 = zAt(sh.rear + 0.035)
    const y0 = roof(sh.rear + 0.035) - 0.03
    const yr = roof(sh.rear - 0.07)
    prism(cb, [[-0.15, y0], [0.15, y0], [0.1, yr + 0.07], [-0.1, yr + 0.07]], 2, z0, z1, C_PAINT, false, C_PAINT)
    cb.panel(z0, -1, -0.1, yr + 0.012, 0.1, yr + 0.058, C_BLACK)
  }
  if (lk === 'scythe' || lk === 'track' || lk === 'wedge') {
    // Louvres over the engine.
    const t0 = sh.rear + 0.04
    const t1 = sh.deck - 0.02
    const nl = lk === 'wedge' ? 7 : 5
    for (let i = 0; i < nl; i++) rib(cb, c, t0 + ((t1 - t0) * (i + 0.5)) / nl, 8, 11, 0.02, 0.03, 0.012, C_BLACK)
  }
  if (lk === 'gt' || lk === 'track' || lk === 'scythe' || lk === 'super' || lk === 'hyper') {
    // Slats across the bonnet vents.
    const v = d.vents
    if (v) for (let i = 1; i < 4; i++) rib(cb, c, v[0] + ((v[1] - v[0]) * i) / 4, v[2], v[3] + 1, 0.012, 0.02, 0.01, C_PAINT)
  }

  /* ---- the ultra cars' own pieces ------------------------------------ */
  if (kit) {
    if (kit.snorkel) {
      // A tall intake standing on the roof, its mouth dark, running back into a fin.
      const z0 = zAt(sh.screen + 0.025)
      const z1 = zAt(sh.rear + 0.06)
      const yr0 = roof(sh.screen + 0.025)
      const yr1 = roof(sh.rear + 0.06)
      prism(cb, [[z0, yr0 - 0.02], [z1, yr1 - 0.03], [z1, yr1 + 0.1], [z0 + 0.05, yr0 + 0.13], [z0, yr0 + 0.12]], 0, -0.11, 0.11, C_PAINT)
      cb.panel(z0 - 0.002, -1, -0.09, yr0 + 0.01, 0.09, yr0 + 0.11, C_BLACK)
      const zt = tailZ - 0.5
      prism(cb, [[z1 - 0.05, yr1 + 0.09], [zt, yBack(tAt(zt)) - 0.02], [zt, yBack(tAt(zt)) + 0.04], [z1 - 0.05, yr1 + 0.1]], 0, -0.007, 0.007, C_PAINT)
    }
    if (kit.engine) {
      // The engine on show under its louvres: a dark bay, two red cam covers, polished intake runners.
      const t0 = sh.rear + 0.05
      const t1 = sh.deck - 0.04
      for (let i = 0; i < 6; i++) {
        const ta = t0 + ((t1 - t0) * i) / 6
        const tb = t0 + ((t1 - t0) * (i + 1)) / 6
        const ya = yBack(ta) + 0.004
        const yb = yBack(tb) + 0.004
        cb.flat([[-0.3, ya, zAt(ta)], [0.3, ya, zAt(ta)], [0.3, yb, zAt(tb)], [-0.3, yb, zAt(tb)]], [0, 1, 0], C_UNDER)
      }
      for (const side of [-1, 1]) {
        beam(cb, [side * 0.16, yBack(t0) + 0.03, zAt(t0)], [side * 0.16, yBack(t1) + 0.03, zAt(t1)], 0.055, 0.022, C_BEACON_R, [0, 1, 0])
        for (let i = 0; i < 6; i++) {
          const t = t0 + ((t1 - t0) * (i + 0.5)) / 6
          beam(cb, [side * 0.07, yBack(t) + 0.02, zAt(t)], [side * 0.11, yBack(t) + 0.05, zAt(t)], 0.012, 0.012, C_CHROME, [0, 0, 1])
        }
      }
    }
    if (kit.flaps && out && !low) {
      // Four flaps that move: on the corners of the bonnet and of the tail, each hinged at its leading edge.
      const flap = (ta: number, tb: number, side: number, drive: string): void => {
        const fcb = new CB()
        const ra = bodyRing(c, ta)
        const rb = bodyRing(c, tb)
        const xc = side * (ra[8][0] + rb[8][0]) * 0.5
        const ya = ra[8][1] + 0.016
        const yb = rb[8][1] + 0.016
        prism(fcb, [[ra[8][2], ya], [rb[8][2], yb], [rb[8][2], yb + 0.012], [ra[8][2] + 0.02, ya + 0.012]], 0, xc - 0.075, xc + 0.075, C_CARBON)
        cb.flat([[xc - 0.07, ya - 0.008, ra[8][2] + 0.01], [xc + 0.07, ya - 0.008, ra[8][2] + 0.01], [xc + 0.07, yb - 0.008, rb[8][2]], [xc - 0.07, yb - 0.008, rb[8][2]]], [0, 1, 0], C_UNDER)
        out.parts.push({ mesh: fcb.done(), pivot: [0, ya, ra[8][2]], drive })
      }
      for (const side of [-1, 1]) {
        flap(0.05, 0.11, side, side < 0 ? 'flapFL' : 'flapFR')
        flap(0.9, 0.96, side, side < 0 ? 'flapRL' : 'flapRR')
      }
    }
    if (kit.ducktail) rib(cb, c, 0.985, 7, 11, 0.05, 0.05, 0.03, C_PAINT)
    if (kit.scoop) {
      const z0 = zAt(sh.rear - 0.07)
      const z1 = zAt(sh.rear + 0.035)
      const y0 = roof(sh.rear + 0.035) - 0.03
      const yr = roof(sh.rear - 0.07)
      prism(cb, [[-0.15, y0], [0.15, y0], [0.1, yr + 0.07], [-0.1, yr + 0.07]], 2, z0, z1, liv('roof') ? C_PAINT2 : C_PAINT, false, liv('roof') ? C_PAINT2 : C_PAINT)
      cb.panel(z0, -1, -0.1, yr + 0.012, 0.1, yr + 0.058, C_BLACK)
    }
    if (kit.louvres > 0) {
      const t0 = sh.rear + 0.04
      const t1 = sh.deck - 0.03
      for (let i = 0; i < kit.louvres; i++) rib(cb, c, t0 + ((t1 - t0) * (i + 0.5)) / kit.louvres, 8, 11, 0.02, 0.03, 0.012, C_BLACK)
    }
    if (d.vents) for (let i = 1; i < 4; i++) rib(cb, c, d.vents[0] + ((d.vents[1] - d.vents[0]) * i) / 4, d.vents[2], d.vents[3] + 1, 0.012, 0.02, 0.01, liv('nose') ? C_PAINT2 : C_PAINT)
    if (kit.spine) {
      // A slim rib along the middle of the roof and the deck, to the tail.
      let prev: V3 | null = null
      for (let i = 0; i <= 14; i++) {
        const t = sh.screen + 0.01 + ((0.97 - (sh.screen + 0.01)) * i) / 14
        const p: V3 = [0, yBack(t) + 0.012, zAt(t)]
        if (prev) beam(cb, prev, p, 0.012, 0.02, C_PAINT, [0, 1, 0], i === 1 || i === 14)
        prev = p
      }
    }
    if (kit.cstrip) {
      // A wide sweep of polished metal round the back of the door, in a C, over the change of colour.
      for (const side of [-1, 1]) {
        let prev: V3 | null = null
        for (let k = 6; k >= 1; k -= 0.25) {
          const ko = Math.min(5.999, k)
          const t = cLine(c, s, Math.floor(ko))
          const r = bodyRing(c, t)
          const f = ko - Math.floor(ko)
          const a = r[Math.floor(ko)]
          const b = r[Math.floor(ko) + 1]
          const p: V3 = [side * (a[0] + (b[0] - a[0]) * f + 0.012), a[1] + (b[1] - a[1]) * f, zAt(t)]
          if (prev) beam(cb, prev, p, 0.045, 0.01, C_CHROME, [side, 0, 0], false)
          prev = p
        }
      }
    }
    if (kit.buttress) {
      // Flying buttresses: from the edge of the roof over the engine down onto each rear haunch.
      for (const side of [-1, 1]) {
        const r0 = bodyRing(c, sh.rear - 0.01)
        const r1 = bodyRing(c, (sh.rear + sh.deck) / 2)
        const r2 = bodyRing(c, sh.deck + 0.03)
        const pts: V3[] = [
          [side * r0[9][0], r0[9][1] - 0.01, r0[9][2]],
          [side * (r1[7][0] + 0.02), r1[7][1] + 0.13, r1[7][2]],
          [side * (r2[6][0] - 0.02), r2[6][1] + 0.02, r2[6][2]],
        ]
        for (let i = 0; i < pts.length - 1; i++) beam(cb, pts[i], pts[i + 1], 0.06, 0.025, C_PAINT, [0, 1, 0], i === pts.length - 2)
      }
    }
    if (kit.flaps) {
      // Little carbon flaps on the four corners, raised a touch.
      for (const t of [0.05, 0.955]) rib(cb, c, t, 6, 8, 0.025, t < 0.5 ? -0.04 : 0.04, 0.07, C_CARBON)
    }
  }

  /* ---- the hero car ---------------------------------------------------- */
  if (kit && kit.hero) {
    /** Height of the skin at x across the section at t (the +X half, from the middle out to the shoulder). */
    const skinY = (t: number, x: number): number => {
      const r = bodyRing(c, t)
      const ax = Math.abs(x)
      for (let k = 11; k > 6; k--) {
        const a = r[k]
        const b = r[k - 1]
        if (ax >= a[0] && ax <= b[0]) return a[1] + ((b[1] - a[1]) * (ax - a[0])) / Math.max(1e-6, b[0] - a[0])
      }
      return r[6][1]
    }
    /** A chain of short bars through points, for lines that follow the skin. */
    const chain = (pts: V3[], w: number, h: number, mat: number, up: V3 = [0, 1, 0]): void => {
      for (let i = 0; i < pts.length - 1; i++) beam(cb, pts[i], pts[i + 1], w, h, mat, up, i === 0 || i === pts.length - 2)
    }
    const RED = C_PAINT2

    // The beak: a raised blade down the middle of the bonnet that ends in a point out past the nose.
    {
      const tB = 0.2
      const NB = 8
      const ridge: V3[] = []
      const edgeL: V3[] = []
      const edgeR: V3[] = []
      for (let i = 0; i <= NB; i++) {
        const t = 0.004 + ((tB - 0.004) * i) / NB
        const z = zAt(t)
        const w = 0.05 + 0.24 * (i / NB)
        ridge.push([0, skinY(t, 0) + 0.04 * (1 - 0.6 * (i / NB)), z])
        edgeL.push([-w, skinY(t, w) + 0.004, z])
        edgeR.push([w, skinY(t, w) + 0.004, z])
      }
      for (let i = 0; i < NB; i++) {
        for (const [E, sg] of [[edgeL, -1], [edgeR, 1]] as [V3[], number][]) {
          const nf: V3 = [sg * 0.5, 1, -0.25]
          cb.quadN([ridge[i], ridge[i + 1], E[i + 1], E[i]], [nf, nf, nf, nf], C_PAINT)
        }
      }
      // The point: out past the nose and down, a dark underside below it.
      const tip: V3 = [0, yc0 - 0.03, noseZ - 0.14]
      const tipLo: V3 = [0, yc0 - 0.1, noseZ - 0.1]
      for (const [E, sg] of [[edgeL, -1], [edgeR, 1]] as [V3[], number][]) {
        cb.tri([tip, ridge[0], E[0]], [sg * 0.4, 1, -0.6], C_PAINT)
        cb.tri([tip, E[0], tipLo], [sg * 0.8, -0.2, -0.6], C_PAINT)
        cb.tri([tipLo, E[0], [E[0][0] * 0.8, yn0 + 0.03, noseZ - 0.02]], [sg * 0.3, -1, -0.3], C_BLACK)
      }
    }

    // The mouth: one wide dark opening across the nose, with fangs of body colour hanging in it.
    const mouthTop = yn0 + (yc0 - yn0) * 0.72
    cb.panel(noseZ - 0.006, -1, -wn * 0.94, yn0 + 0.012, wn * 0.94, mouthTop, C_BLACK)
    for (const side of [-1, 1]) {
      for (let j = 0; j < 3; j++) {
        const x = side * wn * (0.2 + j * 0.24)
        beam(cb, [x, mouthTop + 0.004, noseZ - 0.022], [x + side * 0.06, yn0 + 0.016, noseZ - 0.05], 0.008, 0.03, C_PAINT, [0, 0, 1])
      }
    }
    // A long carbon splitter, its edge picked out in red.
    {
      const y0 = yn0 - 0.034
      const y1 = yn0 - 0.014
      const pts: P2[] = [[-wn * 1.02, noseZ + 0.45], [-wn * 1.02, noseZ - 0.1], [-wn * 0.72, noseZ - 0.24], [wn * 0.72, noseZ - 0.24], [wn * 1.02, noseZ - 0.1], [wn * 1.02, noseZ + 0.45]]
      prism(cb, pts, 1, y0, y1, C_CARBON)
      const edge: V3[] = pts.slice(0, 6).map(([x, z]) => [x * 1.004, y1 + 0.004, z - 0.004])
      chain(edge, 0.006, 0.008, RED)
      // Two fins standing on it either side of the mouth.
      for (const side of [-1, 1]) prism(cb, [[noseZ - 0.2, y1], [noseZ + 0.2, y1], [noseZ + 0.2, y1 + 0.1], [noseZ - 0.05, y1 + 0.06]], 0, side * wn * 0.55 - 0.006, side * wn * 0.55 + 0.006, C_CARBON)
    }
    // Slit lamps in the upper corners of the nose: two short blades of light a side, rising outward, in a dark housing.
    for (const side of [-1, 1]) {
      const xa = side * wn * 0.5
      const xb = side * wn * 0.9
      const ya = mouthTop + 0.012
      const yb = mouthTop + 0.05
      beam(cb, [xa, ya, noseZ - 0.018], [xb, yb, noseZ + 0.03], 0.026, 0.018, C_BLACK, [0, 1, 0])
      beam(cb, [xa * 1.02, ya + 0.004, noseZ - 0.034], [xb * 0.98, yb + 0.004, noseZ + 0.014], 0.009, 0.007, C_HEAD, [0, 1, 0])
      beam(cb, [xa * 1.25, ya - 0.018, noseZ - 0.032], [xb * 0.96, yb - 0.02, noseZ + 0.016], 0.006, 0.005, C_HEAD, [0, 1, 0])
    }
    // Arrowhead blades stacked on the flank of each front wing, pointing forward, dark beneath.
    // They end ahead of the front arch (its front edge, not tFA, which is its back edge), so nothing crosses the tyre.
    const tArch = tAt(axles[0] - Ra) - 0.012
    for (const side of [-1, 1]) {
      for (let j = 0; j < 2; j++) {
        const tT = 0.03 + j * 0.022
        const tK = tArch - j * 0.012
        const rT = bodyRing(c, tT)
        const rK = bodyRing(c, Math.max(tT + 0.02, tK))
        const kk = j === 0 ? 5 : 4
        const T: V3 = [side * (rT[kk][0] - 0.01), rT[kk][1] - 0.02, rT[kk][2]]
        const yb = rK[kk][1] - 0.02
        const U: V3 = [side * (rK[kk][0] - 0.01), yb + 0.06, rK[kk][2]]
        const D: V3 = [side * (rK[kk][0] - 0.01), yb - 0.06, rK[kk][2]]
        const O: V3 = [side * (rK[kk][0] + 0.07), yb, rK[kk][2] - 0.02]
        cb.tri([T, U, O], [side * 0.5, 1, -0.2], C_PAINT)
        cb.tri([T, O, D], [side * 0.6, -1, -0.1], C_BLACK)
        cb.tri([U, D, O], [side * 0.3, 0, 1], RED)
      }
    }
    // The bonnet vents' red edges, and a slim spine between them.
    if (d.vents) {
      const [v0, v1, k0] = d.vents
      for (const side of [-1, 1]) {
        for (const k of [k0, k0 + 1]) {
          const pts: V3[] = []
          for (let i = 0; i <= 6; i++) {
            const t = v0 + ((v1 - v0) * i) / 6
            const r = bodyRing(c, t)
            pts.push([side * r[k][0], r[k][1] + 0.006, r[k][2]])
          }
          chain(pts, 0.007, 0.006, RED)
        }
      }
    }
    // Side scoops: a sweep of body colour round the front of each, three blades across it.
    for (const side of [-1, 1]) {
      const t0 = tRA - d.intake
      const r0 = bodyRing(c, t0)
      chain([5, 4, 3, 2].map((k) => [side * (r0[k][0] + 0.02), r0[k][1], r0[k][2] - 0.01] as V3), 0.03, 0.03, C_PAINT, [side, 0, 0])
      for (const f of [0.25, 0.5, 0.75]) {
        const pts: V3[] = []
        for (let i = 0; i <= 4; i++) {
          const t = t0 + ((tRA - 0.01 - t0) * i) / 4
          const r = bodyRing(c, t)
          const y = r[3][1] + (r[5][1] - r[3][1]) * f
          const x = r[3][0] + (r[5][0] - r[3][0]) * f
          pts.push([side * (x + 0.012), y, r[3][2]])
        }
        chain(pts, 0.02, 0.006, C_PAINT, [0, 1, 0])
      }
    }
    // Red pinstripes along the sills, and across the top of the diffuser.
    for (const side of [-1, 1]) {
      const pts: V3[] = []
      for (let i = 0; i <= 10; i++) {
        const t = tFA + 0.01 + ((tRA - tFA - 0.02) * i) / 10
        const r = bodyRing(c, t)
        pts.push([side * (r[1][0] + 0.012), r[1][1] - 0.004, r[1][2]])
      }
      chain(pts, 0.006, 0.008, RED)
    }
    beam(cb, [-wt * 0.92, tl(diff) + 0.006, tailZ + 0.026], [wt * 0.92, tl(diff) + 0.006, tailZ + 0.026], 0.008, 0.006, RED, [0, 0, 1])
    /* The tail: an open structure, not a wall. */
    // Deep shadow across the whole tail between the haunches, ribbed by carbon struts.
    cb.panel(tailZ + 0.002, 1, -wt * 0.93, tl(diff) + 0.012, wt * 0.93, ty - 0.055, C_UNDER)
    for (const f of [-0.78, -0.58, -0.38, 0.38, 0.58, 0.78]) beam(cb, [f * wt, tl(diff) + 0.02, tailZ + 0.022], [f * wt * 0.97, ty - 0.065, tailZ + 0.022], 0.009, 0.014, C_CARBON, [0, 0, 1])
    // Body-colour slats across the corners, like gills.
    for (const side of [-1, 1]) {
      for (let j = 0; j < 3; j++) {
        const y = tl(diff) + 0.07 + j * 0.05
        beam(cb, [side * wt * 0.4, y, tailZ + 0.03], [side * wt * 0.9, y + 0.025, tailZ + 0.03], 0.004, 0.012, C_PAINT, [0, 1, 0])
      }
    }
    // A thin light the full width of the tail along its top edge.
    beam(cb, [-wt * 0.9, ty + 0.05, tailZ + 0.024], [wt * 0.9, ty + 0.05, tailZ + 0.024], 0.006, 0.008, C_TAIL, [0, 0, 1])
    // A carbon pod round the three exhausts.
    prism(cb, [[-0.17, plTop + 0.005], [0.17, plTop + 0.005], [0.15, plTop + 0.115], [-0.15, plTop + 0.115]], 2, tailZ - 0.04, tailZ + 0.03, C_CARBON)
    // A big diffuser: a floor running out behind the car and seven tall fins, each edged in red.
    prism(cb, [[-wt * 0.9, tailZ - 0.3], [wt * 0.9, tailZ - 0.3], [wt * 0.86, tailZ + 0.17], [-wt * 0.86, tailZ + 0.17]], 1, clr - 0.006, clr + 0.008, C_CARBON)
    for (const f of [-0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75]) {
      const x = f * wt
      const zf = tailZ - 0.5
      prism(cb, [[zf, bottom(tAt(zf)) + 0.006], [tailZ + 0.17, tl(diff) + 0.015], [tailZ + 0.17, clr + 0.008]], 0, x - 0.008, x + 0.008, C_CARBON)
      beam(cb, [x, clr + 0.012, tailZ + 0.172], [x, tl(diff) + 0.01, tailZ + 0.172], 0.009, 0.004, RED, [0, 0, 1])
    }
    // The rear wings end in tall blades that sweep back past the tail.
    for (const side of [-1, 1]) {
      const x0 = side > 0 ? wt * 0.9 : -wt * 0.9 - 0.022
      prism(cb, [[tailZ - 0.55, yTop + 0.015], [tailZ + 0.14, yTop - 0.16], [tailZ + 0.18, yTop - 0.08], [tailZ - 0.2, yTop + 0.07]], 0, x0, x0 + 0.022, C_PAINT)
      beam(cb, [side * (wt * 0.9 + 0.011), yTop + 0.07, tailZ - 0.2], [side * (wt * 0.9 + 0.011), yTop - 0.08, tailZ + 0.18], 0.012, 0.004, RED, [1, 0, 0])
    }
    // Vents over the rear wheels: slats across the top of each haunch.
    const tR0 = tAt(axles[1] - Ra * 0.6)
    const tR1 = tAt(axles[1] + Ra * 0.5)
    for (let i = 0; i < 6; i++) rib(cb, c, tR0 + ((tR1 - tR0) * (i + 0.5)) / 6, 5, 7, 0.016, 0.026, 0.012, C_BLACK)
  }

  /* ---- the roadster's open cockpit -------------------------------- */
  if (topless) {
    const tA = sh.hood
    const tB = sh.rear
    const yF = clr + 0.035
    const inner = stns.map((x, i) => ({ t: x.t, p: P[i][8], w: width(x.t) - 0.09 })).filter((x) => x.t >= tA - 1e-9 && x.t <= tB + 1e-9)
    for (let i = 0; i < inner.length - 1; i++) {
      const a = inner[i]
      const b = inner[i + 1]
      for (const side of [-1, 1]) {
        // The tub's side, from the edge of the opening down and out to the floor, facing in.
        const nIn: V3 = [-side, 0.2, 0]
        cb.quadN([[side * a.p[0], a.p[1], a.p[2]], [side * b.p[0], b.p[1], b.p[2]], [side * b.w, yF, b.p[2]], [side * a.w, yF, a.p[2]]], [nIn, nIn, nIn, nIn], C_INTERIOR)
      }
      cb.flat([[-a.w, yF, a.p[2]], [a.w, yF, a.p[2]], [b.w, yF, b.p[2]], [-b.w, yF, b.p[2]]], [0, 1, 0], C_INTERIOR)
    }
    // Its front wall under the scuttle, and its back wall behind the seats.
    for (const [t, dir] of [[tA, 1], [tB, -1]]) {
      const r = bodyRing(c, t)
      const w = width(t) - 0.09
      const z = zAt(t)
      for (const side of [-1, 1]) {
        for (let k = 8; k < 11; k++) cb.flat([[side * r[k][0], r[k][1], z], [side * r[k + 1][0], r[k + 1][1], z], [side * r[k + 1][0], yF, z], [side * r[k][0], yF, z]], [0, 0, dir], C_INTERIOR)
        cb.flat([[side * r[8][0], r[8][1], z], [side * w, yF, z], [side * r[8][0], yF, z], [side * r[8][0], yF, z]], [0, 0, dir], C_INTERIOR)
      }
    }
    // The windscreen's frame: a header rail across its top and a post up each side.
    const rh = bodyRing(c, sh.screen)
    const rf = bodyRing(c, sh.hood + 0.01)
    for (const side of [-1, 1]) {
      for (let k = 8; k < 11; k++) beam(cb, [side * rh[k][0], rh[k][1] + 0.006, rh[k][2] + 0.008], [side * rh[k + 1][0], rh[k + 1][1] + 0.006, rh[k + 1][2] + 0.008], 0.014, 0.016, C_BLACK, [0, 0, 1], k === 8)
      beam(cb, [side * rf[7][0], rf[7][1], rf[7][2]], [side * rh[8][0], rh[8][1] + 0.006, rh[8][2] + 0.008], 0.016, 0.016, C_BLACK, [1, 0, 0])
    }
    // Two seats, a roll hoop behind each and a fairing streaming back from it.
    const zs = zAt(sh.rear) - 0.42
    const zh = zAt(sh.rear) + 0.06
    const yd = top(sh.rear)
    for (const side of [-1, 1]) {
      const x = side * 0.37
      cb.box(x, yF + 0.17, zs, 0.22, 0.06, 0.24, C_INTERIOR)
      beam(cb, [x, yF + 0.16, zs + 0.22], [x, yd + 0.2, zs + 0.38], 0.22, 0.06, C_INTERIOR, [0, 0, 1])
      const R = 0.2
      const hh = hoopH(yd, s.hgt)
      if (kit && kit.speedster) {
        // A speedster: no hoops, just a fairing in the body colour rising straight from behind each seat.
        pod(cb, c, x, zh - 0.06, Math.min(tailZ - 0.25, zh + 1.15), 0.19, hh - 0.1, C_PAINT)
        continue
      }
      let prev: V3 = [x + R, yd - 0.04, zh]
      for (let i = 0; i <= 8; i++) {
        const a = (i / 8) * Math.PI
        const p: V3 = i === 0 ? [x + R, yd + hh - R, zh] : [x + Math.cos(a) * R, yd + hh - R + Math.sin(a) * R, zh]
        beam(cb, prev, p, 0.022, 0.022, C_CHROME, [0, 0, 1], i === 0)
        prev = p
      }
      beam(cb, prev, [x - R, yd - 0.04, zh], 0.022, 0.022, C_CHROME, [0, 0, 1])
      pod(cb, c, x, zh + 0.03, Math.min(tailZ - 0.3, zh + 1.0), 0.18, hh - 0.14, C_PAINT)
    }
  }

  /* ---- mirrors -------------------------------------------------------- */
  if (c.mirror) {
    // A painted housing on one slim black stalk that rises from the shoulder, its foot buried in the skin.
    const [mx0, my0, mz0] = c.mirror
    const [hx, hy, hz] = MIRROR_H
    const tm = c.tAt(mz0)
    const xs = width(tm) - 0.08
    for (const side of [-1, 1]) {
      // The housing: a rounded pod, flat-backed where the glass is, swept across the car.
      const x0 = side * mx0 - hx
      prism(cb, [[mz0 - hz, my0 - hy * 0.2], [mz0 - hz * 0.7, my0 - hy], [mz0 + hz, my0 - hy], [mz0 + hz, my0 + hy], [mz0 - hz * 0.7, my0 + hy], [mz0 - hz, my0 + hy * 0.3]], 0, x0, x0 + 2 * hx, C_PAINT, true)
      beam(cb, [side * xs, top(tm) - 0.01, mz0 + 0.01], [side * (mx0 + 0.02), my0 - hy + 0.01, mz0], 0.012, 0.022, C_BLACK, [0, 0, 1])
    }
  }
  return cb.done()
}

/** Half-sizes of a supercar's mirror housing (x, y, z) about BodyCurves.mirror. */
export const MIRROR_H: V3 = [0.08, 0.04, 0.05]

/** Height of a roadster's roll hoops over the deck: up to just under the windscreen's top. */
function hoopH(yDeck: number, hgt: number): number {
  return Math.max(0.2, hgt - 0.04 - yDeck)
}

/** One wheel on its hub: a tyre turned on a lathe, with a dished rim. */
function buildWheel(s: VehicleSpec, low: boolean): CarMesh {
  const cb = new CB()
  const R = s.wheelR
  const h = s.wheelW / 2
  const seg = low ? 10 : 20
  // Supercars wear big rims in thin tyres; the wedge keeps the taller tyres of its day.
  const rim = R * (SCULPT[s.style] ? (s.style === 'wedge' ? 0.63 : 0.75) : 0.66)
  // Across the tyre from the inner bead, over the tread, to the outer bead, then into the dish.
  const prof: [number, number, number][] = [
    [-h * 0.92, rim, C_TYRE], [-h, R * 0.86, C_TYRE], [-h * 0.82, R * 0.985, C_TYRE], [h * 0.82, R * 0.985, C_TYRE], [h, R * 0.86, C_TYRE],
    [h * 0.92, rim, C_RIM], [h * 0.5, rim * 0.9, C_RIM],
  ]
  const face = h * 0.5
  for (let i = 0; i < seg; i++) {
    const a0 = (i / seg) * Math.PI * 2
    const a1 = ((i + 1) / seg) * Math.PI * 2
    const c0 = Math.cos(a0)
    const s0 = Math.sin(a0)
    const c1 = Math.cos(a1)
    const s1 = Math.sin(a1)
    for (let k = 0; k < prof.length - 1; k++) {
      const [xa, ra, mat] = prof[k]
      const [xb, rb] = prof[k + 1]
      // Normal of the profile: outward from the axle, tipped toward the side walls; the dish faces in.
      let nx = -(rb - ra)
      let nr = xb - xa
      if (k >= 5) {
        nx = 0.3
        nr = -1
      }
      const q: V3[] = [[xa, c0 * ra, s0 * ra], [xb, c0 * rb, s0 * rb], [xb, c1 * rb, s1 * rb], [xa, c1 * ra, s1 * ra]]
      const nq: V3[] = [[nx, c0 * nr, s0 * nr], [nx, c0 * nr, s0 * nr], [nx, c1 * nr, s1 * nr], [nx, c1 * nr, s1 * nr]]
      cb.quadN(q, nq, mat)
    }
    cb.tri([[face, 0, 0], [face, c0 * rim * 0.9, s0 * rim * 0.9], [face, c1 * rim * 0.9, s1 * rim * 0.9]], [1, 0, 0], C_RIM)
    cb.tri([[-h * 0.92, 0, 0], [-h * 0.92, c0 * rim, s0 * rim], [-h * 0.92, c1 * rim, s1 * rim]], [-1, 0, 0], C_UNDER)
  }
  const mesh = cb.done()
  // Rim faces carry their place on the wheel in rim radii, for the drawn spokes; tyres carry turns.
  const f = new Float32Array(mesh.vtx)
  const b = new Int8Array(mesh.vtx)
  for (let i = 0; i < mesh.nv; i++) {
    const y = f[i * 6 + 1]
    const z = f[i * 6 + 2]
    if (b[i * CAR_STRIDE + 23] === C_RIM) {
      f[i * 6 + 3] = z / rim
      f[i * 6 + 4] = y / rim
    } else {
      f[i * 6 + 3] = Math.atan2(z, y) / (Math.PI * 2) + 0.5
      f[i * 6 + 4] = f[i * 6] / h
    }
  }
  return mesh
}

/**
 * The body and its four wheels in one mesh, the wheels standing still in their
 * places: a parked car, or a car too far off for its wheels' turning to show,
 * is then one draw instead of five.
 */
export function wholeCar(s: VehicleSpec, body: CarMesh, wheel: CarMesh): CarMesh {
  const nv = body.nv + wheel.nv * 4
  const vtx = new ArrayBuffer(nv * CAR_STRIDE)
  new Uint8Array(vtx).set(new Uint8Array(body.vtx))
  const f = new Float32Array(vtx)
  const b = new Int8Array(vtx)
  const wf = new Float32Array(wheel.vtx)
  const wb = new Int8Array(wheel.vtx)
  const idx = new Uint16Array(body.idx.length + wheel.idx.length * 4)
  idx.set(body.idx)
  for (let w = 0; w < 4; w++) {
    const left = w === 0 || w === 2
    const sx = left ? -1 : 1
    const hx = sx * s.track * 0.5
    const hz = (w < 2 ? -1 : 1) * s.wheelbase * 0.5
    const base = body.nv + w * wheel.nv
    // The left wheels are the right one turned half round about the vertical: x and z change sign.
    for (let i = 0; i < wheel.nv; i++) {
      const so = i * 6
      const d = (base + i) * 6
      f[d] = hx + sx * wf[so]
      f[d + 1] = s.wheelR + wf[so + 1]
      f[d + 2] = hz + sx * wf[so + 2]
      f[d + 3] = wf[so + 3]
      f[d + 4] = wf[so + 4]
      const sb = i * CAR_STRIDE + 20
      const db = (base + i) * CAR_STRIDE + 20
      b[db] = sx * wb[sb]
      b[db + 1] = wb[sb + 1]
      b[db + 2] = sx * wb[sb + 2]
      b[db + 3] = wb[sb + 3]
    }
    const io = body.idx.length + w * wheel.idx.length
    for (let i = 0; i < wheel.idx.length; i++) idx[io + i] = base + wheel.idx[i]
  }
  return { vtx, idx, nv }
}

/** Length of one metro carriage, and the gap from one to the next. */
export const CARRIAGE_LEN = 15.2
export const CARRIAGE_GAP = 0.8

/**
 * One metro carriage in the car model frame (nose to -Z, origin on the rail
 * under its middle): a long body in the line's colour with a band of windows,
 * doors, a pale roof and bogies. A cab has a windscreen and lamps at its nose;
 * the others have a gangway at each end.
 */
export function buildCarriage(cab: boolean): CarMesh {
  const cb = new CB()
  const L = CARRIAGE_LEN / 2
  const W = 1.45
  cb.box(0, 0.45, 0, W - 0.1, 0.18, L - 0.4, C_UNDER)
  for (const z of [-L + 2.6, L - 2.6]) cb.box(0, 0.32, z, W - 0.25, 0.3, 1.3, C_BLACK)
  cb.box(0, 1.35, 0, W, 0.72, L, C_PAINT)
  cb.box(0, 2.55, 0, W - 0.02, 0.48, L - 0.05, C_GLASS)
  cb.box(0, 3.2, 0, W, 0.17, L, C_PAINT)
  cb.box(0, 3.46, 0, W - 0.18, 0.1, L - 0.2, C_TRIM)
  // Doors, two pairs a side.
  for (const s of [-1, 1]) for (const z of [-L * 0.45, L * 0.45]) cb.box(s * (W + 0.01), 1.85, z, 0.012, 1.2, 0.68, C_BLACK)
  if (cab) {
    cb.panel(-L, -1, -W + 0.15, 2.15, W - 0.15, 3.1, C_GLASS)
    for (const s of [-1, 1]) {
      cb.panel(-L - 0.004, -1, s * (W - 0.55) - 0.3, 1.0, s * (W - 0.55) + 0.3, 1.25, C_HEAD)
      cb.panel(-L - 0.004, -1, s * (W - 0.18) - 0.12, 1.0, s * (W - 0.18) + 0.12, 1.25, C_TAIL)
    }
    cb.panel(L, 1, -0.55, 0.7, 0.55, 3.1, C_BLACK)
  } else {
    for (const e of [-1, 1]) cb.panel(e * L, e, -0.55, 0.7, 0.55, 3.1, C_BLACK)
  }
  return cb.done()
}

const cache = new Map<string, CarModel>()

export function buildCarModel(spec: VehicleSpec): CarModel {
  const hit = cache.get(spec.id)
  if (hit) return hit
  const sh = SHAPES[spec.style]
  const hw = spec.wid / 2
  const nose = -spec.wheelbase / 2 - spec.frontOver
  const tail = nose + spec.len
  const H = spec.hgt - spec.clearance
  const lampF = spec.clearance + 0.09 + (H * sh.beltF * sh.nose - 0.09) * 0.74
  const lampR = spec.clearance + 0.07 + (H * sh.beltR * 0.95 - 0.07) * 0.71
  const wn = hw * (1 - sh.taper) * 0.7
  const out: SculptOut = { parts: [], exhausts: [] }
  const model: CarModel = {
    body: buildBody(spec, false, out),
    bodyLow: buildBody(spec, true),
    wheel: buildWheel(spec, false),
    wheelLow: buildWheel(spec, true),
    seams: new Float32Array([
      nose + spec.len * (sh.screen - 0.035), nose + spec.len * ((sh.screen + sh.rear) / 2), sh.rear - sh.screen > 0.33 ? nose + spec.len * (sh.rear - 0.02) : 99,
      spec.clearance + H * 0.16, spec.clearance + H * sh.belt - 0.03,
    ]),
    headlights: new Float32Array([-wn, lampF, nose - 0.02, wn, lampF, nose - 0.02]),
    taillights: new Float32Array([-wn, lampR, tail + 0.02, wn, lampR, tail + 0.02]),
    halfW: hw,
    height: spec.hgt,
    noseZ: nose,
    tailZ: tail,
    parts: out.parts,
    exhausts: new Float32Array(out.exhausts),
  }
  if (SCULPT[spec.style]) {
    // The supercars' lamps sit where their own lenses are, and their doors run from the screen to the intake.
    const L = sculptLamps(spec, bodyCurves(spec))
    model.headlights.set([-L.head[0], L.head[1], L.head[2], L.head[0], L.head[1], L.head[2]])
    model.taillights.set([-L.tail[0], L.tail[1], L.tail[2], L.tail[0], L.tail[1], L.tail[2]])
    model.seams.set(L.seams)
  }
  cache.set(spec.id, model)
  return model
}
