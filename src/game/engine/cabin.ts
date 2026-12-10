/**
 * The driver's cabin: what the player sees from the seat.
 *
 * It is built inside the same curves the body is lofted from (bodyCurves and
 * bodyRing in carmesh.ts): the inner skin is the body's own cross-section set
 * a few centimetres in, left open exactly where the shell has glass, so the
 * windows of the cabin are the windows of the car. On that skin go the dash
 * with its cowl and dials, the centre screen, the seats, the mirrors and the
 * steering wheel, placed from where a seated driver's eye is.
 *
 * Everything faces into the cabin (back faces are culled), and nothing comes
 * nearer than a hand's breadth to the eye: the cockpit's near plane is close.
 */
import { REAL_CARS, seatMirrored } from './realcars'
import { CB, bodyCurves, bodyRing, type BodyCurves, type V3 } from './carmesh'
import {
  I_ACCENT, I_AMBIENT, I_CARBON, I_CARPET, I_CLUSTER, I_DASH, I_GLOSS, I_GLOW, I_LED, I_LINER, I_METAL, I_PAINT, I_RED_LAMP, I_SCREEN, I_SEAT, I_SUEDE, I_TRIM, I_WOOD,
  type CabinModel, type CarMesh, type ClusterLayout, type GaugeSpec,
} from './types'
import { ULTRA_KITS } from './ultras'
import type { BodyStyle, VehicleSpec } from './vehicles'

type Look = ClusterLayout['look']
type WheelKind = 'saloon' | 'sport' | 'race' | 'classic' | 'truck' | 'yoke'

interface Fit {
  look: Look
  wheel: WheelKind
  /** What the face of the dash is made of. */
  dash: number
  trim: [number, number, number]
  accent: [number, number, number]
  /** Seats behind the front pair. */
  rear: boolean
}

const GREY: [number, number, number] = [62, 64, 70]
const BLACK: [number, number, number] = [38, 38, 42]
const TAN: [number, number, number] = [150, 104, 66]
const RED: [number, number, number] = [196, 36, 30]

const FIT: Record<BodyStyle, Fit> = {
  hatch: { look: 'modern', wheel: 'saloon', dash: I_DASH, trim: GREY, accent: [150, 154, 160], rear: true },
  sedan: { look: 'modern', wheel: 'saloon', dash: I_DASH, trim: [98, 88, 76], accent: [170, 160, 140], rear: true },
  coupe: { look: 'sport', wheel: 'sport', dash: I_DASH, trim: BLACK, accent: RED, rear: false },
  super: { look: 'race', wheel: 'race', dash: I_CARBON, trim: BLACK, accent: [240, 150, 20], rear: false },
  muscle: { look: 'sport', wheel: 'sport', dash: I_DASH, trim: [44, 36, 34], accent: RED, rear: true },
  suv: { look: 'modern', wheel: 'saloon', dash: I_DASH, trim: [110, 96, 80], accent: [180, 170, 150], rear: true },
  pickup: { look: 'modern', wheel: 'saloon', dash: I_DASH, trim: GREY, accent: [150, 154, 160], rear: false },
  rugged: { look: 'modern', wheel: 'saloon', dash: I_PAINT, trim: [70, 72, 66], accent: [200, 190, 150], rear: true },
  van: { look: 'truck', wheel: 'truck', dash: I_DASH, trim: GREY, accent: [150, 154, 160], rear: false },
  bus: { look: 'truck', wheel: 'truck', dash: I_DASH, trim: [58, 78, 110], accent: [230, 200, 60], rear: false },
  truck: { look: 'truck', wheel: 'truck', dash: I_DASH, trim: GREY, accent: [230, 200, 60], rear: false },
  buggy: { look: 'sport', wheel: 'sport', dash: I_PAINT, trim: BLACK, accent: [240, 200, 40], rear: false },
  monster: { look: 'truck', wheel: 'sport', dash: I_DASH, trim: BLACK, accent: RED, rear: false },
  classic: { look: 'classic', wheel: 'classic', dash: I_PAINT, trim: [158, 60, 44], accent: [236, 228, 208], rear: true },
  hyper: { look: 'race', wheel: 'race', dash: I_CARBON, trim: [30, 32, 38], accent: [30, 190, 210], rear: false },
  gt: { look: 'sport', wheel: 'sport', dash: I_WOOD, trim: TAN, accent: [232, 220, 196], rear: false },
  track: { look: 'race', wheel: 'race', dash: I_CARBON, trim: [28, 28, 30], accent: RED, rear: false },
  wedge: { look: 'classic', wheel: 'sport', dash: I_DASH, trim: [120, 84, 52], accent: [220, 210, 190], rear: false },
  roadster: { look: 'race', wheel: 'race', dash: I_DASH, trim: [146, 60, 40], accent: [236, 228, 208], rear: false },
}

/* ---------------------------------------------------------------------- */
/* The steering wheel                                                     */
/* ---------------------------------------------------------------------- */

function buildWheel(kind: WheelKind, radius: number, f: Fit): CarMesh {
  const cb = new CB()
  const thin = kind === 'classic'
  const tube = radius * (thin ? 0.055 : kind === 'truck' ? 0.07 : 0.095)
  const flat = kind === 'race' ? -0.8 : -2
  const seg = 32
  const around = 8
  // The rim's centre line: a circle, cut flat across the bottom on a racing wheel.
  const ring = (a: number): [number, number] => [Math.sin(a) * radius, Math.max(Math.cos(a), flat) * radius]
  if (kind === 'yoke') {
    // A race car's yoke: two grips joined by carbon bars, a screen and buttons in the middle.
    for (const sx of [-1, 1]) {
      cb.box(sx * radius * 0.8, -radius * 0.04, 0, radius * 0.13, radius * 0.4, tube, I_SEAT)
      cb.box(sx * radius * 0.8, radius * 0.33, 0, radius * 0.1, radius * 0.07, tube * 0.9, I_ACCENT)
    }
    cb.box(0, radius * 0.4, -radius * 0.04, radius * 0.72, radius * 0.06, tube * 0.55, I_CARBON)
    cb.box(0, -radius * 0.42, -radius * 0.04, radius * 0.72, radius * 0.06, tube * 0.55, I_CARBON)
    cb.box(0, 0, -radius * 0.06, radius * 0.66, radius * 0.36, radius * 0.04, I_CARBON)
  }
  for (let i = 0; i < seg && kind !== 'yoke'; i++) {
    for (let k = 0; k < around; k++) {
      const q: V3[] = []
      const n: V3[] = []
      for (const [di, dk] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
        const a = ((i + di) / seg) * Math.PI * 2
        const b = ((k + dk) / around) * Math.PI * 2
        const [x, y] = ring(a)
        const ox = Math.sin(a)
        const oy = Math.cos(a) < flat ? -1 : Math.cos(a)
        q.push([x + ox * Math.cos(b) * tube, y + oy * Math.cos(b) * tube, Math.sin(b) * tube])
        n.push([ox * Math.cos(b), oy * Math.cos(b), Math.sin(b)])
      }
      // A stripe at twelve o'clock tells the driver where straight ahead is.
      const top = (kind === 'race' || kind === 'sport') && (i === 0 || i === seg - 1)
      cb.quadN(q, n, top ? I_ACCENT : thin ? I_WOOD : kind === 'truck' ? I_DASH : I_SEAT)
    }
  }
  const spoke = kind === 'classic' ? I_METAL : kind === 'race' ? I_CARBON : I_DASH
  const z = -radius * 0.1
  const th = radius * (thin ? 0.03 : 0.06)
  if (kind === 'yoke') {
    // (spokes are the yoke's own bars)
  } else if (kind === 'saloon' || kind === 'truck') {
    // Four spokes: a bar across and two legs down to the rim.
    cb.box(0, -radius * 0.04, z, radius * 0.96, radius * 0.09, th, spoke)
    for (const sx of [-1, 1]) cb.box(sx * radius * 0.34, -radius * 0.5, z, radius * 0.07, radius * 0.42, th, spoke)
  } else {
    // Three: nine, three and six o'clock.
    cb.box(0, 0, z, radius * 0.96, radius * (thin ? 0.035 : 0.075), th, spoke)
    cb.box(0, -radius * (flat > -1 ? 0.42 : 0.5), z, radius * (thin ? 0.035 : 0.08), radius * (flat > -1 ? 0.36 : 0.46), th, spoke)
  }
  if (kind === 'race' || kind === 'yoke') {
    // A racing wheel: a row of shift lights across the top, a small screen, two coloured knobs and carbon paddles.
    const n = 10
    const yl = radius * 0.36
    const zl = z + radius * 0.075
    for (let i = 0; i < n; i++) {
      const x0 = -radius * 0.42 + (radius * 0.84 * i) / n + 0.003
      const x1 = -radius * 0.42 + (radius * 0.84 * (i + 1)) / n - 0.003
      const u = i / (n - 1)
      const a = cb.v([x0, yl - 0.008, zl], [0, 0, 1], u, 0, I_LED)
      const b = cb.v([x1, yl - 0.008, zl], [0, 0, 1], u, 0, I_LED)
      const c = cb.v([x1, yl + 0.008, zl], [0, 0, 1], u, 0, I_LED)
      const d = cb.v([x0, yl + 0.008, zl], [0, 0, 1], u, 0, I_LED)
      cb.face(a, b, c, d)
    }
    cb.box(0, yl, zl - 0.006, radius * 0.45, 0.014, 0.006, I_CARBON)
    cb.box(0, -radius * 0.2, z + radius * 0.12, radius * 0.17, radius * 0.09, 0.004, I_GLOSS)
    for (const sx of [-1, 1]) {
      cb.box(sx * radius * 0.36, -radius * 0.3, z + radius * 0.1, radius * 0.06, radius * 0.06, radius * 0.04, I_ACCENT)
      cb.box(sx * radius * 0.7, radius * 0.04, z - radius * 0.32, radius * 0.22, radius * 0.3, 0.004, I_CARBON)
    }
  }
  // The hub, and on an old car a chrome horn ring.
  cb.box(0, -radius * 0.03, z + radius * 0.05, radius * (thin ? 0.2 : 0.32), radius * (thin ? 0.2 : 0.25), radius * 0.09, thin ? I_METAL : I_DASH)
  cb.box(0, -radius * 0.03, z + radius * 0.145, radius * 0.1, radius * 0.07, 0.002, kind === 'race' || kind === 'sport' ? I_ACCENT : I_METAL)
  if (thin) {
    const r2 = radius * 0.58
    for (let i = 0; i < 20; i++) {
      const a0 = (i / 20) * Math.PI * 2
      const a1 = ((i + 1) / 20) * Math.PI * 2
      const q: V3[] = [
        [Math.sin(a0) * (r2 - 0.005), Math.cos(a0) * (r2 - 0.005), z + 0.02], [Math.sin(a1) * (r2 - 0.005), Math.cos(a1) * (r2 - 0.005), z + 0.02],
        [Math.sin(a1) * (r2 + 0.005), Math.cos(a1) * (r2 + 0.005), z + 0.02], [Math.sin(a0) * (r2 + 0.005), Math.cos(a0) * (r2 + 0.005), z + 0.02],
      ]
      cb.flat(q, [0, 0, 1], I_METAL)
    }
  }
  // The shroud of the column, behind the wheel: round, so that it does not seem to turn with the rim.
  const sr = radius * 0.3
  const sm = f.dash === I_CARBON ? I_CARBON : I_DASH
  for (let i = 0; i < 14; i++) {
    const a0 = (i / 14) * Math.PI * 2
    const a1 = ((i + 1) / 14) * Math.PI * 2
    const p0: V3 = [Math.sin(a0) * sr, Math.cos(a0) * sr, z - 0.01]
    const p1: V3 = [Math.sin(a1) * sr, Math.cos(a1) * sr, z - 0.01]
    const n0: V3 = [Math.sin(a0), Math.cos(a0), 0]
    const n1: V3 = [Math.sin(a1), Math.cos(a1), 0]
    cb.quadN([p0, p1, [p1[0], p1[1], -radius * 1.1], [p0[0], p0[1], -radius * 1.1]], [n0, n1, n1, n0], sm)
  }
  return cb.done()
}

/* ---------------------------------------------------------------------- */
/* The dials' layout                                                      */
/* ---------------------------------------------------------------------- */

function layoutOf(spec: VehicleSpec, look: Look): ClusterLayout {
  const vMax = Math.ceil((spec.topSpeed * 1.08) / 20) * 20
  const rMax = (Math.floor(spec.redline / 1000) + 1) * 1000
  let gauges: GaugeSpec[]
  let display: [number, number, number, number]
  let lamps: [number, number, number, number]
  let aspect = 2.4
  if (look === 'race') {
    // The rev counter in the middle, big; the gear sits in its lower half.
    gauges = [
      { kind: 'speed', u: 0.815, v: 0.56, r: 0.36, a0: -2.2, a1: 2.2, max: vMax },
      { kind: 'revs', u: 0.5, v: 0.52, r: 0.47, a0: -2.35, a1: 1.75, max: rMax },
      { kind: 'fuel', u: 0.175, v: 0.36, r: 0.2, a0: -1.25, a1: 1.25, max: 1 },
      { kind: 'temp', u: 0.175, v: 0.8, r: 0.2, a0: -1.25, a1: 1.25, max: 1 },
    ]
    display = [0.43, 0.6, 0.57, 0.93]
    lamps = [0.66, 0.03, 0.97, 0.14]
  } else {
    aspect = look === 'truck' ? 2.8 : 2.4
    const r = look === 'sport' ? 0.44 : 0.42
    const u = look === 'truck' ? 0.185 : 0.205
    gauges = [
      { kind: 'speed', u, v: 0.54, r, a0: -2.3, a1: 2.3, max: vMax },
      { kind: 'revs', u: 1 - u, v: 0.54, r, a0: -2.3, a1: 1.7, max: rMax },
      { kind: 'fuel', u: 0.5 - 0.05, v: 0.87, r: 0.14, a0: -1.45, a1: -0.15, max: 1 },
      { kind: 'temp', u: 0.5 + 0.05, v: 0.87, r: 0.14, a0: 1.45, a1: 0.15, max: 1 },
    ]
    display = [0.415, 0.2, 0.585, 0.6]
    lamps = [0.37, 0.03, 0.63, 0.15]
  }
  return { aspect, look, gauges, display, lamps, redline: spec.redline }
}

/* ---------------------------------------------------------------------- */
/* The cabin                                                              */
/* ---------------------------------------------------------------------- */

/** The inner skin at t: nine points from the middle of the floor, up the door, round the glass to the middle of the roof (+X side). */
function section(c: BodyCurves, t: number, yFloor: number): [number, number][] {
  const R = bodyRing(c, t)
  const topY = R[6][1] - 0.02
  return [
    [0, yFloor],
    [R[3][0] - 0.05, yFloor],
    [R[4][0] - 0.05, yFloor + (topY - yFloor) * 0.55],
    [R[6][0] - 0.035, topY],
    [R[7][0] - 0.03, R[7][1] - 0.006],
    [R[8][0] - 0.028, R[8][1] - 0.012],
    [R[9][0] - 0.012, R[9][1] - 0.03],
    [R[10][0], R[10][1] - 0.032],
    [0, R[11][1] - 0.032],
  ]
}

const cache = new Map<string, CabinModel>()

export function buildCabin(spec: VehicleSpec, rhd: boolean): CabinModel {
  const key = spec.id + (rhd ? '|r' : '|l')
  const hit = cache.get(key)
  if (hit) return hit
  const c = bodyCurves(spec)
  const sh = c.sh
  // An ultra car brings its own cabin: colours, dash, wheel and the pieces that make it that car's.
  const own = ULTRA_KITS[spec.id]?.cabin
  const DASH = { carbon: I_CARBON, dash: I_DASH, wood: I_WOOD, paint: I_PAINT }
  const f: Fit = own
    ? { ...FIT[spec.style], trim: own.trim, accent: own.accent, dash: own.dash ? DASH[own.dash] : FIT[spec.style].dash, wheel: own.wheel ?? FIT[spec.style].wheel }
    : FIT[spec.style]
  const props = own?.props
  const big = spec.style === 'bus' || spec.style === 'truck' || spec.style === 'van'
  // A model with a cabin but no dashboard of its own (REAL_CARS dash): from the seat it is its own shell, glass and
  // seats, and this adds only the dash in front of the driver, the steering wheel and the dials, placed from its eye.
  const real = REAL_CARS[spec.id]
  const realEye = real?.dash === true && real.eye ? real.eye : null
  // A bare shell (REAL_CARS fit) gets the built tub, seats and console too, fitted under its own glass.
  const fit = realEye ? real?.fit : undefined
  // A model drawn mirrored from the seat (an everyday car on the other side of the road) puts its driver across.
  const flip = seatMirrored(spec.id, !!spec.ultra, rhd)
  const sd = realEye ? (realEye[0] > 0 !== flip ? 1 : -1) : rhd ? 1 : -1
  // What is built goes into `cb`; for such a model the lining and seats go into a builder that is thrown away.
  const keep = new CB()
  const drop = new CB()
  let cb = keep
  const yF = c.clr + 0.07
  // Where the cabin runs: from the foot of the windscreen to the foot of the rear glass (an open tub has neither).
  const t0 = sh.hood
  const t1 = !c.cabin ? Math.min(0.74, sh.hood + 2.0 / spec.len) : c.roofless ? sh.rear : Math.max(sh.deck, sh.rear + 0.02)
  const z0 = c.zAt(t0)
  const gap = c.cabin ? c.zAt(sh.screen) - z0 : 0

  /* ---- the eye, and what is placed from it --------------------------- */
  // In a low supercar the driver sits a little further forward, so the long dash and cowl hide less of the road.
  const eyeZ = realEye ? realEye[2] : z0 + Math.max(0.98, gap + 0.2) - (c.sculpt ? 0.12 : 0)
  const tEye = c.tAt(eyeZ)
  const sEye = section(c, tEye, yF)
  const belt = sEye[3][1] + 0.02
  // An open car's "roof" for the eye is just under the top of its windscreen, so the frame stays at the top of the view.
  const lining = c.roofless ? c.roof(sh.screen) - 0.04 : c.cabin ? sEye[8][1] : belt + 0.6
  // Sat up, close under the roof: the road is what the driver looks at, so the eye is high enough to see it over the bonnet.
  // A speedster has no screen worth the name: the driver sits up over its little lip.
  const lip = c.roofless && sh.screenTop !== undefined
  const eyeY = realEye ? realEye[1] : big ? Math.min(lining - 0.16, belt + 0.42) : lip ? belt + 0.42 : Math.min(lining - (c.sculpt ? 0.075 : 0.12), belt + 0.45)
  const eyeX = realEye ? Math.abs(realEye[0]) : Math.max(0.24, Math.min(sEye[3][0] - 0.47, c.cabin && !c.roofless ? sEye[5][0] - 0.19 : 9))
  const eye: [number, number, number] = [sd * eyeX, eyeY, eyeZ]
  const wr = big ? 0.235 : f.wheel === 'classic' ? 0.195 : 0.18
  const rake = big ? 0.95 : 0.4
  // Low and a little forward: only the top of the rim shows, along the bottom of the driver's view.
  // In a model's own bus cab the big flat wheel sits a little higher, so its far rim shows along the bottom of the view.
  const wheelPos: [number, number, number] = [sd * eyeX, eyeY - (big ? (realEye ? 0.46 : 0.52) : 0.4), eyeZ - (big ? 0.42 : 0.48)]
  const layout = layoutOf(spec, f.look)
  const cw = big ? 0.17 : 0.14
  const ch = cw / layout.aspect
  const cz = eyeZ - 0.7
  // The dials sit low, just over the top of the rim (over the far rim of a bus's flat one).
  const cy = eyeY - (big ? 0.33 : 0.315)
  // The face is tipped to look at the driver.
  const tip = Math.atan2(eyeY - cy, eyeZ - cz)
  const up: [number, number, number] = [0, Math.cos(tip), -Math.sin(tip)]
  // The dials stand a little proud of the dash in their own pod, so its face never hides them.
  const zFace = cz - 0.03
  // A bus's or a truck's dash stands high, up to its dials; a car's stays at the waist.
  const yDash = big ? eyeY - 0.38 : Math.min(eyeY - 0.37, belt + 0.03)

  /* ---- the inner skin ------------------------------------------------- */
  if (realEye) cb = drop
  const marks = [t0, t1]
  if (c.cabin) {
    marks.push(sh.screen, sh.rear)
    if (c.sculpt) marks.push(sh.hood + 0.2 * (sh.screen - sh.hood))
    else marks.push((sh.screen + sh.rear) / 2 - 0.012, (sh.screen + sh.rear) / 2 + 0.012)
  }
  const n = Math.max(2, Math.ceil(((t1 - t0) * spec.len) / 0.32))
  for (let i = 1; i < n; i++) marks.push(t0 + ((t1 - t0) * i) / n)
  const ts = marks.filter((t) => t >= t0 - 1e-6 && t <= t1 + 1e-6).sort((a, b) => a - b).filter((t, i, a) => i === 0 || t - a[i - 1] > 0.004)
  const secs = ts.map((t) => section(c, t, yF))
  const midT = (sh.screen + sh.rear) / 2
  const solidTail = spec.id === 'scythe' || spec.id === 'hotlap'
  /** One strip of the skin between two sections, on both sides of the car. */
  const strip = (i: number, a0: [number, number], a1: [number, number], b0: [number, number], b1: [number, number], mat: number): void => {
    const za = c.zAt(ts[i])
    const zb = c.zAt(ts[i + 1])
    // Into the cabin: square to the strip, toward the middle of the car.
    const dx = a1[0] - a0[0]
    const dy = a1[1] - a0[1]
    let nx = -dy
    let ny = dx
    const mx = (a0[0] + a1[0]) / 2
    const my = (a0[1] + a1[1]) / 2
    if (nx * (0 - mx) + ny * ((yF + belt + 0.3) / 2 - my) < 0) {
      nx = -nx
      ny = -ny
    }
    for (const s of [1, -1]) {
      const nn: V3 = [s * nx, ny, 0]
      cb.quadN([[s * a0[0], a0[1], za], [s * b0[0], b0[1], zb], [s * b1[0], b1[1], zb], [s * a1[0], a1[1], za]], [nn, nn, nn, nn], mat)
    }
  }
  /** A point a set distance from p toward q. */
  const toward = (p: [number, number], q: [number, number], d: number): [number, number] => {
    const l = Math.hypot(q[0] - p[0], q[1] - p[1])
    const k = l < 1e-6 ? 0 : Math.min(1, d / l)
    return [p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k]
  }
  for (let i = 0; i < ts.length - 1; i++) {
    const A = secs[i]
    const B = secs[i + 1]
    const tm = (ts[i] + ts[i + 1]) / 2
    strip(i, A[0], A[1], B[0], B[1], I_CARPET)
    strip(i, A[1], A[2], B[1], B[2], I_DASH)
    // A supercar's doors: carbon above, suede along the sill of the glass, a thin line of light between.
    // Under a supercar's windscreen the door top and the sill of the glass fold over the dash corner (the curl at
    // the foot of the pillar): there the dash itself is the edge.
    const underScreen = c.sculpt && c.cabin && tm < sh.screen
    if (!underScreen) strip(i, A[2], A[3], B[2], B[3], c.sculpt ? I_CARBON : I_TRIM)
    if (!underScreen) strip(i, A[3], A[4], B[3], B[4], c.sculpt ? I_SUEDE : I_DASH)
    if (c.sculpt && !underScreen) {
      const lo = (P: [number, number]): [number, number] => [P[0] - 0.006, P[1] - 0.034]
      const hi = (P: [number, number]): [number, number] => [P[0] - 0.006, P[1] - 0.024]
      strip(i, lo(A[3]), hi(A[3]), lo(B[3]), hi(B[3]), I_AMBIENT)
    }
    if (!c.cabin || (c.roofless && tm > sh.screen)) continue
    const front = tm < sh.screen
    const back = tm > sh.rear
    // Beside the glass: open where the shell has a window, lined where it has a post or a panel.
    if (front) {
      // The screen pillar: a band along the edge of the windscreen, not the whole of the shell's panel, so the driver can see into a bend.
      // Dark, as real pillars are trimmed, so it reads as the frame of the glass, not as a pole in the view.
      const w = 0.06
      const post = c.sculpt ? I_SUEDE : I_DASH
      // A supercar's pillar is its own slim trim along the edge of the screen (below): on a narrow canopy these
      // strips of the inner skin lay across the corner of the dash in a black block.
      if (!c.sculpt) strip(i, toward(A[5], A[4], w), A[5], toward(B[5], B[4], w), B[5], post)
      if (!c.sculpt) strip(i, A[5], toward(A[5], A[6], 0.035), B[5], toward(B[5], B[6], 0.035), post)
    } else if (back || (!c.sculpt && Math.abs(tm - midT) < 0.012)) {
      strip(i, A[4], A[5], B[4], B[5], c.sculpt ? I_SUEDE : I_TRIM)
    }
    // Overhead: the roof is lined (in suede in a supercar); the windscreen and the rear window are open.
    if ((!front && !back) || (back && c.sculpt && solidTail)) {
      for (let k = 5; k < 8; k++) strip(i, A[k], A[k + 1], B[k], B[k + 1], c.sculpt ? I_SUEDE : I_LINER)
    }
  }
  if (c.sculpt && c.cabin && !c.roofless) {
    // The screen pillars: a slim ribbon of suede along the edge where the windscreen meets the side glass, facing in.
    // It follows the edge from half way up; below that the edge swings out over the wing, so the pillar's foot runs
    // straight down to the dash instead.
    const tA = sh.hood + 0.5 * (sh.screen - sh.hood)
    const tB = sh.screen + 0.012
    const N = 10
    for (const s of [-1, 1]) {
      const line: V3[] = []
      // Its foot runs straight down into the dash, which hides the end: no kink where the two meet.
      const r0 = bodyRing(c, tA)
      line.push([s * (r0[8][0] - 0.012), r0[8][1] - 0.32, c.zAt(tA) + 0.03])
      for (let i = 0; i < N; i++) {
        const t = tA + ((tB - tA) * i) / (N - 1)
        const r = bodyRing(c, t)
        line.push([s * (r[8][0] - 0.012), r[8][1] - 0.012, c.zAt(t)])
      }
      const nIn: V3 = [-s * 0.7, -0.35, 0.4]
      for (let i = 0; i < N; i++) {
        const a = line[i]
        const b = line[i + 1]
        // Narrow at its foot, full width from a third of the way up.
        const wa = 0.015 + 0.025 * Math.min(1, (i / N) * 3)
        const wb = 0.015 + 0.025 * Math.min(1, ((i + 1) / N) * 3)
        const ai: V3 = [a[0] - s * wa, a[1] - 0.012, a[2]]
        const bi: V3 = [b[0] - s * wb, b[1] - 0.012, b[2]]
        cb.quadN([a, b, bi, ai], [nIn, nIn, nIn, nIn], I_SUEDE)
      }
    }
  }
  // The ends: the firewall under the dash, and the wall behind the seats up to the door tops.
  for (const [idx, dir] of [[0, 1], [ts.length - 1, -1]] as const) {
    const A = secs[idx]
    const z = c.zAt(ts[idx])
    const mat = dir > 0 ? I_CARPET : I_TRIM
    // The wall follows the door's own outline, so no corner is left open beside it.
    for (const s of [1, -1]) {
      cb.flat([[0, yF, z], [s * A[1][0], yF, z], [s * A[2][0], A[2][1], z], [0, A[2][1], z]], [0, 0, dir], mat)
      cb.flat([[0, A[2][1], z], [s * A[2][0], A[2][1], z], [s * A[3][0], A[3][1], z], [0, A[3][1], z]], [0, 0, dir], mat)
    }
  }

  /* ---- a bare shell's tub (REAL_CARS fit) ----------------------------- */
  // It is drawn over the shell, so it stays under the shell's glass: the floor, the footwell's wall, the door cards
  // up to the foot of the side glass with a padded sill along their tops, and a bulkhead behind the seats.
  if (fit) {
    cb = keep
    const [sx, sy] = fit.sill
    const zF = fit.foot[0][2]
    const zB = fit.back
    // The cards start where the windscreen's pillars come down: ahead of that is the shell's own.
    const zC = fit.foot[fit.foot.length - 1][2]
    const door = c.sculpt ? I_CARBON : I_TRIM
    const pad = c.sculpt ? I_SUEDE : I_DASH
    cb.flat([[-sx, yF, zF], [sx, yF, zF], [sx, yF, zB], [-sx, yF, zB]], [0, 1, 0], I_CARPET)
    cb.flat([[-sx, yF, zF], [sx, yF, zF], [sx, yDash, zF], [-sx, yDash, zF]], [0, 0, 1], I_CARPET)
    cb.flat([[-sx, yF, zB], [sx, yF, zB], [sx, sy, zB], [-sx, sy, zB]], [0, 0, -1], door)
    for (const s of [-1, 1]) {
      const n: V3 = [-s, 0, 0]
      const card = (y0: number, y1: number, x: number, mat: number): void =>
        cb.flat([[s * x, y0, zC], [s * x, y0, zB], [s * x, y1, zB], [s * x, y1, zC]], n, mat)
      card(yF, sy - 0.15, sx, door)
      card(sy - 0.15, sy - 0.02, sx, pad)
      // A line of light along the card, and the trim colour under it.
      card(sy - 0.112, sy - 0.104, sx - 0.003, I_AMBIENT)
      card(sy - 0.17, sy - 0.162, sx - 0.003, I_ACCENT)
      // The padded top of the door, sloping in under the glass.
      cb.flat([[s * sx, sy - 0.02, zC], [s * sx, sy - 0.02, zB], [s * (sx - 0.06), sy - 0.035, zB], [s * (sx - 0.06), sy - 0.035, zC]], [-s * 0.25, 1, 0], pad)
      cb.flat([[s * (sx - 0.06), sy - 0.035, zC], [s * (sx - 0.06), sy - 0.035, zB], [s * (sx - 0.06), sy - 0.09, zB], [s * (sx - 0.06), sy - 0.09, zC]], n, pad)
      cb.flat([[s * (sx - 0.06), sy - 0.09, zC], [s * (sx - 0.06), sy - 0.09, zB], [s * sx, sy - 0.15, zB], [s * sx, sy - 0.15, zC]], [-s, -0.6, 0], door)
      // The pull, and the door's release.
      cb.box(s * (sx - 0.02), sy - 0.24, eyeZ - 0.2, 0.012, 0.014, 0.11, I_METAL)
      cb.box(s * (sx - 0.075), sy - 0.06, eyeZ - 0.55, 0.008, 0.012, 0.03, I_METAL)
    }
  }

  /* ---- the dash -------------------------------------------------------- */
  const sFace = section(c, c.tAt(zFace), yF)
  const xDash = fit ? fit.sill[0] - 0.02 : sFace[3][0]
  const A = secs[0]
  // Its top: from the foot of the windscreen, wherever that runs, back and up to the crest. In a model's own cabin
  // the windscreen is the model's: the top is a shelf from the dash's face forward to it.
  cb = keep
  if (fit) {
    // In a bare shell it runs from the face up to the foot of the shell's windscreen, out to the foot of its pillars,
    // so nothing of the shell's empty inside shows between the two.
    const P = fit.foot
    const last = P[P.length - 1]
    const pts: V3[] = [...P.map((q): V3 => [q[0], q[1] + 0.004, q[2]]), [xDash, last[1] + 0.004, Math.min(last[2], zFace - 0.03)]]
    const fx = (x: number): number => Math.min(xDash, (x / last[0]) * xDash)
    const nn: V3 = [0, 1, 0.35]
    for (const s of [1, -1]) {
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i]
        const b = pts[i + 1]
        cb.quadN([[s * fx(a[0]), yDash, zFace], [s * fx(b[0]), yDash, zFace], [s * b[0], b[1], b[2]], [s * a[0], a[1], a[2]]], [nn, nn, nn, nn], c.sculpt ? I_SUEDE : I_DASH)
      }
    }
    cb = drop
  } else if (realEye) {
    const zs = Math.max(c.noseZ + 0.12, zFace - 0.5)
    cb.flat([[-xDash, yDash, zFace], [xDash, yDash, zFace], [xDash, yDash, zs], [-xDash, yDash, zs]], [0, 1, 0.1], I_DASH)
    cb = drop
  }
  for (const s of [1, -1]) {
    for (let j = 3; j < 8; j++) {
      const xa = xDash * (1 - (j - 3) / 5)
      const xb = xDash * (1 - (j - 2) / 5)
      const nn: V3 = [0, 1, 0.25]
      cb.quadN([[s * A[j][0], A[j][1], z0], [s * A[j + 1][0], A[j + 1][1], z0], [s * xb, yDash, zFace], [s * xa, yDash, zFace]], [nn, nn, nn, nn], c.sculpt ? I_SUEDE : I_DASH)
    }
  }
  cb = keep
  // Its face toward the cabin, the kick-up under it, and the trim line across.
  const yLow = Math.max(yF + 0.1, yDash - 0.32)
  cb.flat([[-xDash, yLow, zFace + 0.035], [xDash, yLow, zFace + 0.035], [xDash, yDash, zFace], [-xDash, yDash, zFace]], [0, 0.1, 1], I_DASH)
  const zKick = fit ? fit.foot[0][2] : z0
  cb.flat([[-xDash, yLow - 0.03, zKick + 0.02], [xDash, yLow - 0.03, zKick + 0.02], [xDash, yLow, zFace + 0.035], [-xDash, yLow, zFace + 0.035]], [0, -1, 0.1], I_DASH)
  const zf = (y: number): number => zFace + 0.035 * ((yDash - y) / (yDash - yLow)) + 0.004
  cb.flat([[-xDash + 0.02, yDash - 0.115, zf(yDash - 0.115)], [xDash - 0.02, yDash - 0.115, zf(yDash - 0.115)], [xDash - 0.02, yDash - 0.045, zf(yDash - 0.045)], [-xDash + 0.02, yDash - 0.045, zf(yDash - 0.045)]], [0, 0.1, 1], f.dash)
  cb.flat([[-xDash + 0.02, yDash - 0.123, zf(yDash - 0.123)], [xDash - 0.02, yDash - 0.123, zf(yDash - 0.123)], [xDash - 0.02, yDash - 0.115, zf(yDash - 0.115)], [-xDash + 0.02, yDash - 0.115, zf(yDash - 0.115)]], [0, 0.1, 1], I_METAL)
  if (c.sculpt) {
    // A carbon lip along the top of the dash, and a line of light under it the width of the car.
    cb.flat([[-xDash, yDash - 0.004, zFace + 0.002], [xDash, yDash - 0.004, zFace + 0.002], [xDash, yDash + 0.012, zFace - 0.006], [-xDash, yDash + 0.012, zFace - 0.006]], [0, 0.6, 1], I_CARBON)
    const ya = yDash - 0.03
    cb.flat([[-xDash + 0.04, ya - 0.004, zf(ya - 0.004) + 0.003], [xDash - 0.04, ya - 0.004, zf(ya - 0.004) + 0.003], [xDash - 0.04, ya + 0.004, zf(ya + 0.004) + 0.003], [-xDash + 0.04, ya + 0.004, zf(ya + 0.004) + 0.003]], [0, 0.1, 1], I_AMBIENT)
  }
  // Vents at the ends and either side of the middle; the screen in the middle.
  const vent = (x: number): void => {
    const y = yDash - 0.08
    const z = zf(y) + 0.003
    cb.flat([[x - 0.055, y - 0.026, z], [x + 0.055, y - 0.026, z], [x + 0.055, y + 0.026, z], [x - 0.055, y + 0.026, z]], [0, 0.1, 1], I_METAL)
    cb.flat([[x - 0.049, y - 0.02, z + 0.002], [x + 0.049, y - 0.02, z + 0.002], [x + 0.049, y + 0.02, z + 0.002], [x - 0.049, y + 0.02, z + 0.002]], [0, 0.1, 1], I_GLOSS)
  }
  vent(xDash - 0.09)
  vent(-xDash + 0.09)
  // The centre screen leans back a little, in a gloss surround, with a row of lit switches under it.
  const sx = Math.min(0.105, Math.max(0.07, eyeX - 0.2))
  const sy = sx * 0.6
  const scy = yDash - 0.085 - sy * 0.5
  const scz = zf(scy) + 0.012
  cb.box(0, scy, scz - 0.008, sx + 0.012, sy + 0.012, 0.007, I_GLOSS)
  const sA = cb.v([-sx, scy - sy, scz], [0, 0, 1], 0, 1, I_SCREEN)
  const sB = cb.v([sx, scy - sy, scz], [0, 0, 1], 1, 1, I_SCREEN)
  const sC = cb.v([sx, scy + sy, scz], [0, 0, 1], 1, 0, I_SCREEN)
  const sD = cb.v([-sx, scy + sy, scz], [0, 0, 1], 0, 0, I_SCREEN)
  cb.face(sA, sB, sC, sD)
  for (let i = -2; i <= 2; i++) {
    const y = scy - sy - 0.04
    cb.box(i * 0.034, y, zf(y) + 0.004, 0.012, 0.008, 0.003, I_GLOW)
  }

  /* ---- the instruments ------------------------------------------------- */
  const ex = sd * eyeX
  // A cowl over the dials, with cheeks, and a plate behind them.
  const cowlY = cy + ch * Math.cos(tip) + 0.022
  const hood = c.sculpt ? I_SUEDE : I_DASH
  cb.box(ex, cowlY + 0.008, cz + 0.02, cw + 0.035, 0.012, 0.05, hood)
  for (const s of [-1, 1]) cb.box(ex + s * (cw + 0.028), cy + 0.005, cz + 0.035, 0.009, ch + 0.03, 0.07, hood)
  cb.box(ex, cy - 0.01, cz - 0.03, cw + 0.03, ch + 0.04, 0.012, hood)
  const corner = (u: number, v: number): V3 => [ex + (u * 2 - 1) * cw, cy + (1 - v * 2) * ch * up[1], cz + (1 - v * 2) * ch * up[2]]
  const nF: V3 = [0, Math.sin(tip), Math.cos(tip)]
  const qA = cb.v(corner(0, 1), nF, 0, 1, I_CLUSTER)
  const qB = cb.v(corner(1, 1), nF, 1, 1, I_CLUSTER)
  const qC = cb.v(corner(1, 0), nF, 1, 0, I_CLUSTER)
  const qD = cb.v(corner(0, 0), nF, 0, 0, I_CLUSTER)
  cb.face(qA, qB, qC, qD)
  // Stalks behind the wheel.
  for (const s of [-1, 1]) cb.box(wheelPos[0] + s * (wr * 0.75), wheelPos[1] + 0.05, wheelPos[2] - 0.07, wr * 0.42, 0.008, 0.011, I_GLOSS)

  /* ---- seats and the tunnel between them ------------------------------- */
  // A model's own cabin has its own seats (a bare shell gets the built ones).
  if (realEye && !fit) cb = drop
  const cushion = Math.max(yF + 0.05, eyeY - 0.74)
  const seat = (x: number, z: number): void => {
    cb.box(x, (yF + cushion) / 2, z - 0.02, 0.24, (cushion - yF) / 2, 0.26, I_SEAT)
    cb.box(x, cushion + 0.3, z + 0.27, 0.23, 0.32, 0.055, I_SEAT)
    cb.box(x, cushion + 0.1, z + 0.2, 0.24, 0.1, 0.03, I_TRIM)
    cb.box(x, cushion + 0.7, z + 0.3, 0.115, 0.085, 0.045, I_SEAT)
    cb.box(x, cushion + 0.36, z + 0.212, 0.028, 0.22, 0.004, I_ACCENT)
  }
  // A supercar's are buckets: a shell with high bolsters at the thighs and shoulders; the track cars' have harnesses.
  const bucket = (x: number, z: number): void => {
    cb.box(x, (yF + cushion) / 2, z - 0.02, 0.2, (cushion - yF) / 2, 0.26, I_SEAT)
    for (const s of [-1, 1]) {
      cb.box(x + s * 0.2, cushion + 0.035, z - 0.02, 0.045, 0.055, 0.25, I_SUEDE)
      cb.box(x + s * 0.2, cushion + 0.32, z + 0.22, 0.05, 0.3, 0.075, I_SUEDE)
    }
    cb.box(x, cushion + 0.33, z + 0.28, 0.2, 0.36, 0.05, I_SEAT)
    cb.box(x, cushion + 0.74, z + 0.3, 0.12, 0.085, 0.045, I_SEAT)
    cb.box(x, cushion + 0.36, z + 0.228, 0.01, 0.24, 0.004, I_ACCENT)
    if (f.look === 'race') {
      for (const s of [-1, 1]) cb.box(x + s * 0.075, cushion + 0.43, z + 0.226, 0.024, 0.3, 0.004, I_ACCENT)
      cb.box(x, cushion + 0.17, z + 0.226, 0.05, 0.03, 0.006, I_METAL)
    }
  }
  if (c.sculpt) {
    bucket(-eyeX, eyeZ)
    bucket(eyeX, eyeZ)
  } else {
    seat(-eyeX, eyeZ)
    seat(eyeX, eyeZ)
  }
  if (f.rear && c.cabin) {
    const zr = Math.min(c.zAt(sh.rear) - 0.1, eyeZ + 1.05)
    if (zr > eyeZ + 0.75) {
      const w = section(c, c.tAt(zr), yF)[3][0] - 0.03
      cb.box(0, (yF + cushion) / 2, zr - 0.2, w, (cushion - yF) / 2, 0.24, I_SEAT)
      cb.box(0, cushion + 0.26, zr + 0.06, w, 0.3, 0.05, I_SEAT)
    }
  }
  if (c.sculpt) {
    // A floating carbon bridge between the seats: a red start button, three toggles, the drive-mode dial.
    const top = Math.min(cushion + 0.22, yDash - 0.12)
    const za = zFace + 0.02
    const zb = eyeZ + 0.12
    cb.box(0, (yF + top) / 2, (za + zb) / 2, 0.075, (top - yF) / 2, (zb - za) / 2, I_CARBON)
    cb.box(0, top + 0.006, (za + zb) / 2, 0.082, 0.006, (zb - za) / 2, I_SUEDE)
    cb.box(0, top + 0.02, za + 0.09, 0.024, 0.012, 0.024, I_RED_LAMP)
    cb.box(0, top + 0.016, za + 0.09, 0.032, 0.006, 0.032, I_METAL)
    for (let i = -1; i <= 1; i++) {
      cb.box(i * 0.035, top + 0.016, za + 0.17, 0.012, 0.006, 0.01, I_METAL)
      cb.box(i * 0.035, top + 0.032, za + 0.172, 0.004, 0.016, 0.004, I_METAL)
    }
    cb.box(0, top + 0.022, eyeZ - 0.32, 0.034, 0.016, 0.034, I_METAL)
    cb.box(0, top + 0.04, eyeZ - 0.32, 0.024, 0.004, 0.024, I_ACCENT)
    for (const s of [-1, 1]) cb.box(s * 0.077, top - 0.03, (za + zb) / 2, 0.002, 0.004, (zb - za) / 2 - 0.02, I_AMBIENT)
  } else if (!big) {
    const top = Math.min(cushion + 0.16, yDash - 0.2)
    cb.box(0, (yF + top) / 2, (zFace + eyeZ + 0.2) / 2, Math.min(0.11, eyeX - 0.25), (top - yF) / 2, (eyeZ + 0.2 - zFace) / 2, I_DASH)
    // The gear lever and its gaiter.
    cb.box(0, top + 0.012, eyeZ - 0.3, 0.05, 0.012, 0.07, f.dash === I_CARBON ? I_CARBON : I_GLOSS)
    cb.box(0, top + 0.06, eyeZ - 0.3, 0.012, 0.045, 0.012, I_METAL)
    cb.box(0, top + 0.115, eyeZ - 0.3, 0.022, 0.02, 0.022, f.wheel === 'classic' ? I_WOOD : I_SEAT)
  }

  /* ---- the ultra cars' own pieces ------------------------------------- */
  if (props && c.sculpt) {
    const top = Math.min(cushion + 0.22, yDash - 0.12)
    const za = zFace + 0.02
    if (props === 'grand') {
      // The C: a line of light that runs down the middle of the dash and back along the console between the seats.
      let prev: V3 | null = null
      for (let i = 0; i <= 10; i++) {
        const u = i / 10
        const z = zFace - 0.02 + (eyeZ + 0.1 - zFace) * u
        const y = yDash + 0.01 - (yDash - top - 0.02) * Math.min(1, u * 2.2) + 0.008
        const p: V3 = [0, y, z]
        if (prev) cb.box((prev[0] + p[0]) / 2, (prev[1] + p[1]) / 2, (prev[2] + p[2]) / 2, 0.006, Math.abs(p[1] - prev[1]) / 2 + 0.004, Math.abs(p[2] - prev[2]) / 2 + 0.002, I_AMBIENT)
        prev = p
      }
      // Four round dials with knobs on the console.
      for (let i = 0; i < 4; i++) {
        const x = (i - 1.5) * 0.042
        cb.box(x, top + 0.018, za + 0.24, 0.017, 0.006, 0.017, I_METAL)
        cb.box(x, top + 0.026, za + 0.24, 0.011, 0.004, 0.011, I_GLOSS)
      }
    } else if (props === 'track' || props === 'regal') {
      // A floating screen over the middle of the dash.
      cb.box(0, yDash + 0.06, zFace + 0.04, 0.09, 0.055, 0.006, I_GLOSS)
      cb.box(0, yDash + 0.06, zFace + 0.046, 0.08, 0.046, 0.002, I_SCREEN)
      cb.box(0, yDash + 0.012, zFace + 0.03, 0.012, 0.03, 0.012, I_CARBON)
    } else if (props === 'wedge') {
      // A tall screen in the middle and a red flip cover over the start switch.
      cb.box(0, yDash - 0.12, zFace + 0.05, 0.06, 0.09, 0.006, I_GLOSS)
      cb.box(0, top + 0.03, za + 0.09, 0.03, 0.006, 0.028, I_RED_LAMP)
      cb.box(0, top + 0.05, za + 0.065, 0.03, 0.024, 0.004, I_ACCENT)
    } else if (props === 'artisan') {
      // Polished metal everywhere: an open gate for the gear lever with its linkage on show, rows of toggles.
      cb.box(0, top + 0.012, eyeZ - 0.3, 0.06, 0.004, 0.08, I_METAL)
      for (const dz of [-0.04, 0, 0.04]) cb.box(0, top + 0.016, eyeZ - 0.3 + dz, 0.05, 0.002, 0.004, I_GLOSS)
      cb.box(0, top + 0.09, eyeZ - 0.3, 0.006, 0.075, 0.006, I_METAL)
      cb.box(0, top + 0.17, eyeZ - 0.3, 0.018, 0.018, 0.018, I_METAL)
      for (const sx of [-1, 1]) cb.box(sx * 0.03, top + 0.03, eyeZ - 0.38, 0.004, 0.004, 0.09, I_METAL)
      for (let r = 0; r < 2; r++) {
        for (let i = -2; i <= 2; i++) {
          const y = yDash - 0.17 - r * 0.045
          cb.box(i * 0.03, y, zFace + 0.05, 0.01, 0.008, 0.004, I_METAL)
          cb.box(i * 0.03, y + 0.014, zFace + 0.06, 0.003, 0.012, 0.003, I_METAL)
        }
      }
    } else if (props === 'formula') {
      // Lime piping round the console's edge.
      for (const s of [-1, 1]) cb.box(s * 0.078, top + 0.004, (za + eyeZ + 0.12) / 2, 0.003, 0.004, (eyeZ + 0.12 - za) / 2 - 0.02, I_ACCENT)
    } else if (props === 'speedster') {
      // Red leather across the dash's face, a body-colour panel ahead of the passenger.
      cb.box(-sd * eyeX, yDash - 0.06, zFace + 0.04, 0.2, 0.04, 0.006, I_PAINT)
    }
  }

  cb = keep

  /* ---- mirrors --------------------------------------------------------- */
  // No mirror hangs from the screen: it sat in the middle of the view of the road. The door mirrors are the
  // body's own, seen through the side glass.

  const model: CabinModel = {
    shell: keep.done(),
    wheel: buildWheel(f.wheel, wr, f),
    wheelPos,
    wheelRake: rake,
    wheelRatio: big ? 13 : 9,
    // A car drawn from a model file sits the driver in that car's own seat, on whichever side its wheel is (across,
    // when the model is drawn mirrored).
    eye: REAL_CARS[spec.id]?.eye ? (([x, y, z]) => [flip ? -x : x, y, z] as [number, number, number])(REAL_CARS[spec.id].eye as [number, number, number]) : eye,
    clusterPos: [ex, cy, cz],
    clusterRight: [1, 0, 0],
    clusterUp: up,
    clusterW: cw,
    clusterH: ch,
    layout,
    belt,
    trim: f.trim,
    accent: f.accent,
  }
  cache.set(key, model)
  return model
}
