/**
 * The world, as a function of one seed.
 *
 * Nothing here is stored: any point of the endless map can be asked for its
 * climate, its natural height, the roads near it and the ground a wheel would
 * stand on, and the answer is the same every time and on every thread. The
 * chunk builder (worker) and the physics (page) both run this file.
 *
 * Shape of the world
 *  - A square graph: one node per CELL, joined east and south to its
 *    neighbours by roads that leave and arrive along the axes and curve in
 *    between. Every node is a crossroads, village, town or city standing on a
 *    flat square; all streets inside a node are axis-aligned.
 *  - Roads follow a smooth "road level" field. The natural terrain — hills,
 *    dunes, mesas, mountains — rises and falls around that level and is
 *    blended back to the deck near every road, wider where the difference is
 *    larger, so a road always sits in a believable cutting or on a bank.
 *  - Lakes are carved into lowlands; a road that meets one becomes a bridge.
 */
import {
  CELL, CHUNK, CLS_DIRT, CLS_HIGHWAY, CLS_ROAD, CURB, DEFAULT_WORLD, FOOT, HALF_W, JITTER, LAT, MED_MIN, SUP_ADD, SUP_INSET, SUP_LAMP,
  SUP_TAPER, cleanWorld, flyRise, hwAt, medAt, type WorldSettings,
  M_ASPHALT, M_DIRT, M_GRASS, M_PAVE, M_ROCK, M_SAND, M_SNOW, M_WATER,
  METRO_H, N_CITY, N_CROSS, N_METRO, N_TOWN, N_VILLAGE, SHOULDER, SINK, WATER,
  type Edge, type Ground, type Layout, type NodeInfo,
} from './consts'
import { blockAt, buildLayout, medianDepth, streetDistance } from './city'
import { hash2, key2, rnd2, smooth, smooth01 } from './mathx'
import type { MapRoad } from './mapcell'
import { fbm, noise2, ridged } from './noise'

/** Everything the climate says about one point. */
export interface Fields {
  /** The level roads run at here. */
  road: number
  /** 0..1 inside a mountain range. */
  mtn: number
  /** Biome weights; they sum to 1. */
  p: number
  f: number
  d: number
  s: number
  hills: number
  hillAmp: number
  /** 0..1 inside a lake basin. */
  lake: number
  /** Natural height, before any road touches it. */
  nat: number
  temp: number
  moist: number
  /**
   * Three looks a biome can wear, each 0 up to that biome's own weight: warm
   * plains are savanna (sv, part of p), cool plains can be in blossom (bl,
   * part of p), and a forest can be in its autumn colours (au, part of f).
   */
  sv: number
  bl: number
  au: number
  /** Dark jungle: the part of the forest weight (f) that is hot jungle. */
  jg: number
  /** 0..1 inside gorge country: a highland cut by river canyons, crossed on viaducts. */
  gz: number
  /** 0..1 inside a metropolis. */
  mt: number
  /** 0 on the highland .. 1 on the river at the bottom of a canyon. */
  cv: number
}

/** Terrain height plus what the colouring needs to know. */
export interface Sample extends Fields {
  h: number
  /** Strongest pull of a road or node on this point, 0..1. */
  a: number
  /** Distance to the nearest road edge; negative on the road, large if none. */
  rd: number
  /** 1 on a node's flat ground. */
  flat: number
}

/** An edge's line and super highway widening (planEdge): everything about it that needs no heights. */
interface EdgePlan {
  A: NodeInfo
  B: NodeInfo
  cls: number
  n: number
  step: number
  len: number
  px: Float64Array
  pz: Float64Array
  /** Whether this piece of highway lies on a super highway line. */
  supRun: boolean
  sw: Float32Array | null
  thru: number
  /** Whether the run goes on through the start node, and where its full width begins and ends (metres along). */
  t0: boolean
  fa: number
  fb: number
  minX: number
  maxX: number
  minZ: number
  maxZ: number
}

/** Roads and nodes that can shape the ground of one chunk. */
export interface ChunkRoads {
  edges: Edge[]
  k0: number[]
  k1: number[]
  nodes: NodeInfo[]
}

const STEP = 8
/** Farthest a road can pull the ground toward itself. */
const REACH = 250
const SNOW_LINE = 232
/** How far gorge country stands above the land round it, metres: the depth its canyons can be cut to. */
const GORGE_LIFT = 46
/** Cells across one region that may hold a metropolis. */
const METRO_SPAN = 26

export function newFields(): Sample {
  return { road: 0, mtn: 0, p: 1, f: 0, d: 0, s: 0, hills: 0, hillAmp: 0, lake: 0, nat: 0, temp: 0, moist: 0, sv: 0, bl: 0, au: 0, jg: 0, gz: 0, mt: 0, cv: 0, h: 0, a: 0, rd: 1e9, flat: 0 }
}

/* Scratch for the nearest-point search. */
let nrD2 = 0
let nrK = 0
let nrT = 0

function nearestOn(e: Edge, k0: number, k1: number, x: number, z: number): void {
  const px = e.px
  const pz = e.pz
  let best = Infinity
  let bk = k0
  let bt = 0
  for (let k = k0; k < k1; k++) {
    const ax = px[k]
    const az = pz[k]
    const dx = px[k + 1] - ax
    const dz = pz[k + 1] - az
    let t = ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz)
    t = t < 0 ? 0 : t > 1 ? 1 : t
    const ex = ax + dx * t - x
    const ez = az + dz * t - z
    const d2 = ex * ex + ez * ez
    if (d2 < best) {
      best = d2
      bk = k
      bt = t
    }
  }
  nrD2 = best
  nrK = bk
  nrT = bt
}

/** Where on a road a point is nearest; filled by WorldGen.nearestRoad(). */
export interface RoadHit {
  edge: Edge | null
  k: number
  t: number
  d: number
}

export class WorldGen {
  readonly seed: number
  private sd = new Int32Array(24)
  private kinds = new Map<number, number>()
  private metros = new Map<number, [number, number, number] | null>()
  private metroSup = new Map<number, number>()
  private infos = new Map<number, NodeInfo>()
  private layouts = new Map<number, Layout>()
  private edgeMap = new Map<number, Edge | null>()
  private near = new Map<number, ChunkRoads>()
  private latH = new Map<number, number>()
  private latM = new Map<number, number>()
  private F: Sample = newFields()
  private lastMat = M_GRASS
  readonly hit: RoadHit = { edge: null, k: 0, t: 0, d: 1e9 }

  /** How this world was made (see WorldSettings), and what follows from it. */
  readonly world: WorldSettings
  /** Width of every road, times the usual. */
  readonly roadScale: number
  /** Climates span this many times their usual distances. */
  private readonly span: number
  /** Hills this many times their usual height. */
  private readonly hilly: number
  /** Added to how built-up each square is: fewer or more towns. */
  private readonly townBias: number
  /** Which landscapes this world has, 1 or 0. */
  private readonly on: Record<string, number>

  constructor(seed: number, world: WorldSettings = DEFAULT_WORLD) {
    this.seed = seed | 0
    for (let i = 0; i < this.sd.length; i++) this.sd[i] = hash2(i + 1, 77, this.seed) & 0x7fffffff
    this.world = cleanWorld(world)
    this.roadScale = this.world.roads
    this.span = [0.6, 1, 1.6][this.world.size]
    this.hilly = [0.35, 1, 1.7][this.world.hills]
    this.townBias = [-0.13, 0, 0.12][this.world.towns]
    this.on = {}
    for (const id of ['plains', 'forest', 'desert', 'snow', 'savanna', 'blossom', 'autumn', 'jungle', 'mountains', 'lakes', 'gorge', 'metro']) {
      this.on[id] = this.world.off.includes(id) ? 0 : 1
    }
  }

  /** Mountain ranges at a point, 0..1 (never in a metropolis, never in a world made without them). */
  private mountain(x: number, z: number): number {
    if (!this.on.mountains) return 0
    const k = this.span
    return smooth(0.16, 0.5, fbm(x / (11000 * k) + 40, z / (11000 * k) - 17, this.sd[1], 2)) * (1 - this.metro(x, z))
  }

  /* ================================================================== */
  /* Climate and natural terrain                                        */
  /* ================================================================== */

  roadLevel(x: number, z: number): number {
    const S = this.sd
    const k = this.span
    const cont = fbm(x / (12500 * k), z / (12500 * k), S[0], 3)
    const mt = this.metro(x, z)
    const mtn = this.mountain(x, z)
    const plain = 5 + 50 * smooth(-0.05, 0.85, cont) + 70 * mtn + GORGE_LIFT * this.gorge(x, z)
    return mt > 0 ? plain + (this.metroLevel(x, z) - plain) * mt : plain
  }

  /** Gorge country at a point, 0..1 (never inside a metropolis). */
  gorge(x: number, z: number): number {
    if (!this.on.gorge) return 0
    const k = this.span
    return smooth(0.2, 0.34, fbm(x / (11000 * k) - 31, z / (11000 * k) + 23, this.sd[19], 2)) * (1 - this.metro(x, z))
  }

  /**
   * Metropolis at a point, 0..1: a few great cities, each many kilometres
   * across, on level ground away from the mountains.
   */
  metro(x: number, z: number): number {
    if (!this.on.metro) return 0
    // Each region of METRO_SPAN cells may hold one metropolis, its middle kept well inside the region so
    // two never stand side by side: they are at least a dozen cells (15 km) apart.
    const ci = x / CELL
    const cj = z / CELL
    const I = Math.floor((ci + METRO_SPAN / 2) / METRO_SPAN)
    const J = Math.floor((cj + METRO_SPAN / 2) / METRO_SPAN)
    let best = 0
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        const m = this.metroAt(I + di, J + dj)
        if (!m) continue
        // A wavy edge, so the city is no circle.
        const d = Math.hypot(ci - m[0], cj - m[1]) + 0.55 * noise2(x / 2600 + 3, z / 2600 - 7, this.sd[21])
        const v = 1 - smooth(m[2] - 0.4, m[2] + 0.4, d)
        if (v > best) best = v
      }
    }
    return best
  }

  /** The metropolis of one region, if it has one: its middle (in cells) and radius (in cells). */
  private metroAt(I: number, J: number): [number, number, number] | null {
    const key = key2(I, J)
    const hit = this.metros.get(key)
    if (hit !== undefined) return hit
    let out: [number, number, number] | null = null
    const r = 2.4 + 1.8 * rnd2(I - 9, J + 4, this.sd[23])
    const base = -METRO_SPAN / 2 + 6
    if (I === 0 && J === 0) {
      // The region round the first garage always has one, a short drive off: its edge three cells from the start.
      const a = rnd2(5, 9, this.sd[22]) * Math.PI * 2
      const far = Math.min(r + 3.2, 6.5)
      out = [0.5 + Math.cos(a) * far, 0.5 + Math.sin(a) * far, Math.min(r, far - 3)]
    } else if (rnd2(I, J, this.sd[22]) < 0.6) {
      const mi = I * METRO_SPAN + base + rnd2(I + 17, J, this.sd[22]) * (METRO_SPAN - 12)
      const mj = J * METRO_SPAN + base + rnd2(I, J + 17, this.sd[22]) * (METRO_SPAN - 12)
      out = [mi, mj, r]
    }
    this.metros.set(key, out)
    return out
  }

  /** The level a metropolis is built on: one level for every one, so neighbouring squares meet flush. */
  private metroLevel(_x: number, _z: number): number {
    return METRO_H
  }

  fields(x: number, z: number, o: Fields): void {
    const S = this.sd
    // The climates change over many kilometres, so each landscape lasts minutes at speed, not seconds.
    const k = this.span
    const cont = fbm(x / (12500 * k), z / (12500 * k), S[0], 3)
    const mt = this.metro(x, z)
    const mtn = this.mountain(x, z)
    const gz = this.gorge(x, z)
    let road = 5 + 50 * smooth(-0.05, 0.85, cont) + 70 * mtn + GORGE_LIFT * gz
    if (mt > 0) road += (this.metroLevel(x, z) - road) * mt
    const temp = fbm(x / (21000 * k) - 3, z / (21000 * k) + 8, S[2], 2) - 0.3 * mtn
    const moist = fbm(x / (18000 * k) + 11, z / (18000 * k) + 5, S[3], 2)
    let d = smooth(-0.02, 0.16, temp) * smooth(-0.1, 0.1, -moist)
    // Snow keeps to the truly cold corners of the map (it was a seventh of the world; now about a twentieth).
    let s = smooth(0.32, 0.46, -temp)
    let f = smooth(0.0, 0.22, moist) * (1 - d) * (1 - s)
    let p = (1 - d) * (1 - s) * (1 - f)
    // The looks: savanna where the plains are warm, and one slow noise that turns stretches of forest to
    // autumn on its high side and stretches of cool plain to blossom on its low side. Forest in a hot
    // climate is dark jungle.
    const warm = smooth(0.0, 0.11, temp)
    const turn = fbm(x / (9000 * k) + 21, z / (9000 * k) - 9, S[13], 2)
    const hot = smooth(0.02, 0.13, temp)
    let sv = p * warm
    let bl = p * (1 - warm) * smooth(0.06, 0.2, -turn)
    let jg = f * hot
    let au = f * (1 - hot) * smooth(0.06, 0.2, turn)
    let pp = p - sv - bl
    let ff = f - jg - au
    // A world made without some landscapes: their share goes to the first one it does have.
    const on = this.on
    const before = d + s + pp + sv + bl + ff + jg + au
    d *= on.desert
    s *= on.snow
    pp *= on.plains
    sv *= on.savanna
    bl *= on.blossom
    ff *= on.forest
    jg *= on.jungle
    au *= on.autumn
    const gone = before - (d + s + pp + sv + bl + ff + jg + au)
    if (gone > 1e-6) {
      if (on.plains) pp += gone
      else if (on.forest) ff += gone
      else if (on.desert) d += gone
      else if (on.snow) s += gone
      else if (on.savanna) sv += gone
      else if (on.blossom) bl += gone
      else if (on.autumn) au += gone
      else jg += gone
    }
    p = pp + sv + bl
    f = ff + jg + au
    const hills = fbm(x / 820, z / 820, S[4], 4)
    const detail = fbm(x / 97, z / 97, S[5], 3)
    const hillAmp = (7 * p + 19 * f + 7 * d + 11 * s + 34 * mtn + 13 * gz) * this.hilly
    let relief = hillAmp * hills + (1.2 * p + 2.4 * f + 0.5 * d + 1.4 * s + 5 * mtn) * detail * this.hilly
    if (d > 0.002) {
      const warp = noise2(x / 420, z / 420, S[6])
      const dune = 1 - Math.abs(noise2(x / 150 + 1.7 * warp, z / 62, S[7]))
      const mesaN = fbm(x / 700, z / 700, S[8], 2)
      relief += d * (5 * dune * dune + 34 * smooth(0.2, 0.27, mesaN) + 26 * smooth(0.4, 0.46, mesaN))
    }
    if (mtn > 0.002) {
      const r = ridged(x / 1500, z / 1500, S[9], 4)
      // Mountains keep most of their height whatever the hills: lower in a flat world, higher in a hilly one.
      relief += mtn * 310 * r * r * (this.hilly > 1 ? 1.2 : this.hilly < 1 ? 0.7 : 1)
    }
    let nat = road + relief
    // Dry land stays dry: hollows flatten out just above the water.
    if (nat < 1.5) nat = 1.5 + (nat - 1.5) * 0.05
    const lk = fbm(x / (2000 * k) + 3, z / (2000 * k) - 6, S[10], 2)
    const lake = smooth(-0.3, -0.43, lk) * (1 - smooth(9, 17, road)) * (1 - 0.85 * d) * (1 - mt) * on.lakes
    if (lake > 0) nat = nat + (-11 - nat) * lake
    // Gorge country: rivers have cut canyons into the highland, down to the water. A river runs where a
    // slow, bent noise crosses zero: flat-floored, steep-walled, and only well inside the country.
    let cv = 0
    if (gz > 0.5) {
      const bend = noise2(x / 610 + 9.1, z / 610 - 4.7, S[19] + 7) * 120
      const rn = Math.abs(noise2((x + bend) / 640 + 5.3, (z - bend) / 640 - 2.1, S[19] + 3))
      cv = smooth(0.5, 0.8, gz) * (1 - smooth(0.022, 0.105, rn))
      if (cv > 0) nat = nat + (-7 - nat) * smooth01(cv / 0.86)
    }
    o.road = road
    o.mtn = mtn
    o.p = p
    o.f = f
    o.d = d
    o.s = s
    o.hills = hills
    o.hillAmp = hillAmp
    o.lake = lake
    o.nat = nat
    o.temp = temp
    o.moist = moist
    o.gz = gz
    o.mt = mt
    o.cv = cv
    o.sv = sv
    o.bl = bl
    o.jg = jg
    o.au = au
  }

  /* ================================================================== */
  /* The road graph                                                     */
  /* ================================================================== */

  private urban(i: number, j: number): number {
    const S = this.sd
    const u = 0.55 * rnd2(i, j, S[11]) + 0.45 * (0.5 + 0.5 * fbm(i / 2.7 + 9, j / 2.7 - 4, S[12], 2))
    const x = (i + 0.5) * CELL
    const z = (j + 0.5) * CELL
    // Mountains and gorge country are thinly settled.
    return u - 0.45 * this.mountain(x, z) - 0.3 * this.gorge(x, z) + this.townBias
  }

  private kindBase(i: number, j: number): number {
    if (i === 0 && j === 0) return N_TOWN
    if (this.metro((i + 0.5) * CELL, (j + 0.5) * CELL) > 0.5) return N_METRO
    const u = this.urban(i, j)
    return u > 0.75 ? N_CITY : u > 0.61 ? N_TOWN : u > 0.45 ? N_VILLAGE : N_CROSS
  }

  /** Two cities never stand side by side: the lesser one becomes a town. */
  kind(i: number, j: number): number {
    const key = key2(i, j)
    const hit = this.kinds.get(key)
    if (hit !== undefined) return hit
    let k = this.kindBase(i, j)
    if (k === N_CITY) {
      const u = this.urban(i, j)
      for (let a = 0; a < 4; a++) {
        const ni = i + (a === 1 ? 1 : a === 3 ? -1 : 0)
        const nj = j + (a === 2 ? 1 : a === 0 ? -1 : 0)
        if (this.kindBase(ni, nj) !== N_CITY) continue
        const nu = this.urban(ni, nj)
        if (nu > u || (nu === u && (ni > i || nj > j))) k = N_TOWN
      }
    }
    if (this.kinds.size > 6000) this.kinds.clear()
    this.kinds.set(key, k)
    return k
  }

  private eh(i: number, j: number, dir: number): number {
    return rnd2(i * 2 + dir, j, this.sd[14])
  }

  private highway(i: number, j: number, dir: number): boolean {
    return dir === 0 ? rnd2(j, 7001, this.sd[13]) < 0.27 : rnd2(i, 9001, this.sd[13]) < 0.27
  }

  /**
   * Does the road east (dir 0) or south (dir 1) of node (i, j) exist? A road
   * is dropped only when its hash is the smallest of both squares it borders,
   * so no square ever loses two sides and the graph always stays connected.
   */
  edgeOn(i: number, j: number, dir: number): boolean {
    const i2 = dir === 0 ? i + 1 : i
    const j2 = dir === 0 ? j : j + 1
    // Two squares of a metropolis touch: their streets meet at the seam, with no road between.
    if (this.kind(i, j) === N_METRO && this.kind(i2, j2) === N_METRO) return false
    if (this.highway(i, j, dir)) return true
    if (this.kind(i, j) >= N_TOWN || this.kind(i2, j2) >= N_TOWN) return true
    const h = this.eh(i, j, dir)
    if (h >= 0.34) return true
    if (dir === 0) {
      return !(
        h < this.eh(i, j + 1, 0) && h < this.eh(i, j, 1) && h < this.eh(i + 1, j, 1) &&
        h < this.eh(i, j - 1, 0) && h < this.eh(i, j - 1, 1) && h < this.eh(i + 1, j - 1, 1)
      )
    }
    return !(
      h < this.eh(i + 1, j, 1) && h < this.eh(i, j, 0) && h < this.eh(i, j + 1, 0) &&
      h < this.eh(i - 1, j, 1) && h < this.eh(i - 1, j, 0) && h < this.eh(i - 1, j + 1, 0)
    )
  }

  /**
   * Is the highway along a line a super highway? A row of east-running pieces (dir 0: line j) or a column of
   * south-running ones (dir 1: line i). A super highway runs the whole line, endlessly, like any other road.
   */
  private lineSuper(line: number, dir: number): boolean {
    const chance = [0, 0.5, 0.85][this.world.superHw]
    if (chance <= 0) return false
    if (!(dir === 0 ? this.highway(0, line, 0) : this.highway(line, 0, 1))) return false
    return rnd2(line * 2 + dir, 7919, this.sd[20]) < chance
  }

  /** The region key of the metropolis that square (i, j) belongs to: the one strongest at its middle. */
  private metroKey(i: number, j: number): number {
    const ci = i + 0.5
    const cj = j + 0.5
    const I = Math.floor((ci + METRO_SPAN / 2) / METRO_SPAN)
    const J = Math.floor((cj + METRO_SPAN / 2) / METRO_SPAN)
    let best = -Infinity
    let key = 0
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        const m = this.metroAt(I + di, J + dj)
        if (!m) continue
        const v = m[2] - Math.hypot(ci - m[0], cj - m[1])
        if (v > best) {
          best = v
          key = key2(I + di, J + dj)
        }
      }
    }
    return key
  }

  /**
   * The one super highway a metropolis carries on through it, as axis * 1e6 + line + 5e5, or -1: of the super
   * highway lines that cross it, the one nearest its middle. The others narrow at its edge and carry on beyond it.
   */
  private metroSuper(i: number, j: number): number {
    const key = this.metroKey(i, j)
    const hit = this.metroSup.get(key)
    if (hit !== undefined) return hit
    // (key2 packs the region's I and J)
    const I = Math.floor(key / 2097152) - 1048576
    const m = this.metroAt(I, key - (I + 1048576) * 2097152 - 1048576)
    let out = -1
    if (m) {
      let best = Infinity
      const lo = (c: number): number => Math.floor(c - m[2] - 1.5)
      const hi = (c: number): number => Math.ceil(c + m[2] + 1.5)
      for (let axis = 0; axis < 2; axis++) {
        const mc = axis === 0 ? m[1] : m[0]
        const oc = axis === 0 ? m[0] : m[1]
        for (let line = lo(mc); line <= hi(mc); line++) {
          const d = Math.abs(line + 0.5 - mc) + axis * 1e-3
          if (d >= best || !this.lineSuper(line, axis)) continue
          // It must really run through this metropolis, not only past it.
          let inside = false
          for (let p = lo(oc); p <= hi(oc) && !inside; p++) {
            const ii = axis === 0 ? p : line
            const jj = axis === 0 ? line : p
            inside = this.kind(ii, jj) === N_METRO && this.metroKey(ii, jj) === key
          }
          if (!inside) continue
          best = d
          out = axis * 1e6 + line + 5e5
        }
      }
    }
    this.metroSup.set(key, out)
    return out
  }

  /**
   * Does a super highway run on through node (i, j) at full width, along axis 0 (east-west) or 1 (north-south)? On a
   * super highway line it does, through crossroads, villages, towns and cities; a metropolis carries one only.
   */
  thru(i: number, j: number, axis: number): boolean {
    const line = axis === 0 ? j : i
    if (!this.lineSuper(line, axis)) return false
    if (this.kind(i, j) !== N_METRO) return true
    return this.metroSuper(i, j) === axis * 1e6 + line + 5e5
  }

  edgeCls(i: number, j: number, dir: number): number {
    if (this.highway(i, j, dir)) return CLS_HIGHWAY
    const i2 = dir === 0 ? i + 1 : i
    const j2 = dir === 0 ? j : j + 1
    if (this.kind(i, j) === N_CROSS && this.kind(i2, j2) === N_CROSS) {
      // Between two lonely crossroads the road may be a dirt track; in gorge country it always is.
      const wild = this.gorge((i + (dir === 0 ? 1 : 0.5)) * CELL, (j + (dir === 0 ? 0.5 : 1)) * CELL) > 0.5
      if (wild || rnd2(i * 2 + dir, j, this.sd[15]) < 0.22) return CLS_DIRT
    }
    return CLS_ROAD
  }

  node(i: number, j: number): NodeInfo {
    const key = key2(i, j)
    const hit = this.infos.get(key)
    if (hit) return hit
    const kind = this.kind(i, j)
    const js = JITTER[kind]
    const x = (i + 0.5 + (rnd2(i, j, this.sd[16]) * 2 - 1) * js) * CELL
    const z = (j + 0.5 + (rnd2(i, j, this.sd[17]) * 2 - 1) * js) * CELL
    const arm = new Uint8Array(4)
    const armCls = new Uint8Array(4)
    const set = (a: number, ei: number, ej: number, dir: number): void => {
      if (!this.edgeOn(ei, ej, dir)) return
      arm[a] = 1
      armCls[a] = this.edgeCls(ei, ej, dir)
    }
    set(0, i, j - 1, 1)
    set(1, i, j, 0)
    set(2, i, j, 1)
    set(3, i - 1, j, 0)
    const sup = new Uint8Array(4)
    if (this.thru(i, j, 0)) sup[1] = sup[3] = 1
    if (this.thru(i, j, 1)) sup[0] = sup[2] = 1
    const seam = new Uint8Array(4)
    if (kind === N_METRO) {
      seam[0] = this.kind(i, j - 1) === N_METRO ? 1 : 0
      seam[1] = this.kind(i + 1, j) === N_METRO ? 1 : 0
      seam[2] = this.kind(i, j + 1) === N_METRO ? 1 : 0
      seam[3] = this.kind(i - 1, j) === N_METRO ? 1 : 0
    }
    const h = kind === N_METRO ? METRO_H : Math.max(5, this.roadLevel(x, z))
    const info: NodeInfo = { i, j, x, z, h, kind, R: FOOT[kind], arm, armCls, seam, sup, rs: this.roadScale }
    if (this.infos.size > 3000) this.infos.clear()
    this.infos.set(key, info)
    return info
  }

  layout(i: number, j: number): Layout {
    const key = key2(i, j)
    const hit = this.layouts.get(key)
    if (hit) return hit
    const L = buildLayout(this.node(i, j), this.seed)
    if (this.layouts.size > 400) this.layouts.clear()
    this.layouts.set(key, L)
    return L
  }

  /** The node whose cell contains a point. */
  nodeAt(x: number, z: number): NodeInfo {
    return this.node(Math.floor(x / CELL), Math.floor(z / CELL))
  }

  edge(i: number, j: number, dir: number): Edge | null {
    const key = key2(i * 2 + dir, j)
    const hit = this.edgeMap.get(key)
    if (hit !== undefined) return hit
    const e = this.edgeOn(i, j, dir) ? this.buildEdge(i, j, dir, key) : null
    if (this.edgeMap.size > 1500) this.edgeMap.clear()
    this.edgeMap.set(key, e)
    return e
  }

  /**
   * A road as the map draws it (engine/mapcell.ts): only its line and how far it widens into a super highway, which
   * need no heights, so far cheaper than edge(). A road already built comes from the cache; nothing is added to it.
   */
  mapEdge(i: number, j: number, dir: number): MapRoad | null {
    const hit = this.edgeMap.get(key2(i * 2 + dir, j))
    if (hit !== undefined) return hit
    if (!this.edgeOn(i, j, dir)) return null
    const P = this.planEdge(i, j, dir)
    return {
      cls: P.cls, hw: HALF_W[P.cls] * this.roadScale, rs: this.roadScale, n: P.n, px: P.px, pz: P.pz, sw: P.sw,
      minX: P.minX, maxX: P.maxX, minZ: P.minZ, maxZ: P.maxZ,
    }
  }

  /** An edge's line on the ground and how far it widens into a super highway: everything about it that needs no heights. */
  private planEdge(i: number, j: number, dir: number): EdgePlan {
    const A = this.node(i, j)
    const B = dir === 0 ? this.node(i + 1, j) : this.node(i, j + 1)
    const cls = this.edgeCls(i, j, dir)
    // Work in (forward, lateral): forward is x for an east road, z for a south one.
    const af = dir === 0 ? A.x : A.z
    const al = dir === 0 ? A.z : A.x
    const bf = dir === 0 ? B.x : B.z
    const bl = dir === 0 ? B.z : B.x
    const f0 = af + A.R
    const f1 = bf - B.R
    const span = f1 - f0
    const es = hash2(i * 2 + dir, j, this.sd[18])
    const r1 = (es & 1023) / 1023
    const r2 = ((es >>> 10) & 1023) / 1023
    const r3 = ((es >>> 20) & 1023) / 1023
    const wig = cls === CLS_HIGHWAY ? 0.3 : cls === CLS_DIRT ? 1.2 : 1
    const W = Math.min(105, span * 0.2) * wig
    const mf = f0 + span * (0.5 + (r3 - 0.5) * 0.14)
    const ml = (al + bl) / 2 + (r1 * 2 - 1) * W
    let ang = Math.atan2(bl - al, span) * 1.1 + (r2 * 2 - 1) * 0.36 * wig
    ang = ang < -0.95 ? -0.95 : ang > 0.95 ? 0.95 : ang
    const ca = Math.cos(ang)
    const sa = Math.sin(ang)
    const d1 = mf - f0
    const d2 = f1 - mf
    const km = 0.36 / Math.max(ca, 0.55)
    // Two cubic Béziers through the midpoint, sampled finely, then resampled evenly.
    const FINE = 56
    const tf = new Float64Array(FINE * 2 + 1)
    const tl = new Float64Array(FINE * 2 + 1)
    for (let q = 0; q <= FINE * 2; q++) {
      const first = q <= FINE
      const t = first ? q / FINE : (q - FINE) / FINE
      const p0f = first ? f0 : mf
      const p0l = first ? al : ml
      const p1f = first ? f0 + 0.42 * d1 : mf + km * d2 * ca
      const p1l = first ? al : ml + km * d2 * sa
      const p2f = first ? mf - km * d1 * ca : f1 - 0.42 * d2
      const p2l = first ? ml - km * d1 * sa : bl
      const p3f = first ? mf : f1
      const p3l = first ? ml : bl
      const m = 1 - t
      const b0 = m * m * m
      const b1 = 3 * m * m * t
      const b2 = 3 * m * t * t
      const b3 = t * t * t
      tf[q] = b0 * p0f + b1 * p1f + b2 * p2f + b3 * p3f
      tl[q] = b0 * p0l + b1 * p1l + b2 * p2l + b3 * p3l
    }
    const cum = new Float64Array(FINE * 2 + 1)
    for (let q = 1; q <= FINE * 2; q++) cum[q] = cum[q - 1] + Math.hypot(tf[q] - tf[q - 1], tl[q] - tl[q - 1])
    const len = cum[FINE * 2]
    const n = Math.max(4, Math.round(len / STEP) + 1)
    const step = len / (n - 1)
    const px = new Float64Array(n)
    const pz = new Float64Array(n)
    let q = 0
    for (let k = 0; k < n; k++) {
      const s = k === n - 1 ? len : k * step
      while (q < FINE * 2 - 1 && cum[q + 1] < s) q++
      const seg = cum[q + 1] - cum[q]
      const t = seg > 0 ? (s - cum[q]) / seg : 0
      const ff = tf[q] + (tf[q + 1] - tf[q]) * t
      const ll = tl[q] + (tl[q + 1] - tl[q]) * t
      px[k] = dir === 0 ? ff : ll
      pz[k] = dir === 0 ? ll : ff
    }

    // A super highway's run, if this piece of highway is part of one.
    const supRun = cls === CLS_HIGHWAY && this.lineSuper(dir === 0 ? j : i, dir)

    // A super highway: along a run of highway pieces the road widens into three lanes each way either side of a
    // planted, lit median. It stays at full width through the crossroads and villages on its way (the node's streets
    // carry it on) and narrows to the usual highway a little way out from a town, and at either end of the run.
    // Bridges on the way are as wide as the road.
    let sw: Float32Array | null = null
    let thru = 0
    let t0 = false
    let fa = 0
    let fb = 0
    if (supRun) {
      const B2 = dir === 0 ? [i + 1, j] : [i, j + 1]
      t0 = this.thru(i, j, dir)
      const t1 = this.thru(B2[0], B2[1], dir)
      // Where the run goes on through the node at one end, that node's street is already full width: the piece meets
      // it at full width however short it is (next to a metropolis it can be ~130 m), narrowing in what room it has.
      const T = t0 === t1 ? SUP_TAPER : Math.min(SUP_TAPER, Math.max(20, len - SUP_INSET - 20))
      fa = t0 ? 0 : SUP_INSET + T
      fb = t1 ? len : len - SUP_INSET - T
      if (t0 || t1 || fb - fa >= 200) {
        thru = (t0 ? 1 : 0) | (t1 ? 2 : 0)
        sw = new Float32Array(n)
        for (let q2 = 0; q2 < n; q2++) {
          const s = q2 * step
          const up = t0 ? 1 : smooth01(Math.min(1, Math.max(0, (s - SUP_INSET) / T)))
          const dn = t1 ? 1 : smooth01(Math.min(1, Math.max(0, (len - SUP_INSET - s) / T)))
          sw[q2] = up * dn
        }
      }
    }

    let minX = Infinity
    let maxX = -Infinity
    let minZ = Infinity
    let maxZ = -Infinity
    for (let q2 = 0; q2 < n; q2++) {
      if (px[q2] < minX) minX = px[q2]
      if (px[q2] > maxX) maxX = px[q2]
      if (pz[q2] < minZ) minZ = pz[q2]
      if (pz[q2] > maxZ) maxZ = pz[q2]
    }
    return { A, B, cls, n, step, len, px, pz, supRun, sw, thru, t0, fa, fb, minX, maxX, minZ, maxZ }
  }

  private buildEdge(i: number, j: number, dir: number, key: number): Edge {
    const { A, B, cls, n, step, len, px, pz, supRun, sw, thru, t0, fa, fb, minX, maxX, minZ, maxZ } = this.planEdge(i, j, dir)
    const tx = new Float32Array(n)
    const tz = new Float32Array(n)
    const curv = new Float32Array(n)
    for (let k = 0; k < n; k++) {
      const a = k > 0 ? k - 1 : k
      const b = k < n - 1 ? k + 1 : k
      const dx = px[b] - px[a]
      const dz = pz[b] - pz[a]
      const l = Math.hypot(dx, dz) || 1
      tx[k] = dx / l
      tz[k] = dz / l
    }
    for (let k = 1; k < n - 1; k++) {
      const cross = tx[k - 1] * tz[k + 1] - tz[k - 1] * tx[k + 1]
      curv[k] = Math.abs(Math.asin(cross < -1 ? -1 : cross > 1 ? 1 : cross)) / (2 * step)
    }

    // Height: the road level, a little of the hills, smoothed and held to a grade.
    const F = this.F
    const ph = new Float32Array(n)
    const under = new Uint8Array(n)
    const natH = new Float32Array(n)
    const canyon = new Uint8Array(n)
    for (let k = 0; k < n; k++) {
      this.fields(px[k], pz[k], F)
      ph[k] = F.road + 0.3 * F.hillAmp * F.hills
      natH[k] = F.nat
      canyon[k] = F.cv > 0.3 ? 1 : 0
      if (canyon[k]) {
        // Over a canyon the ground beside the road counts too: a deck must not run along a wall.
        const off = (HALF_W[cls] + (supRun ? SUP_ADD : 0)) * this.roadScale + 1.5
        for (const sd of [-off, off]) {
          this.fields(px[k] - tz[k] * sd, pz[k] + tx[k] * sd, F)
          if (F.nat > natH[k]) natH[k] = F.nat
        }
      }
    }
    const pin = Math.min(3, (n >> 1) - 1)
    const maxG = (cls === CLS_HIGHWAY ? 0.06 : cls === CLS_DIRT ? 0.13 : 0.09) * step
    const tmp = new Float32Array(n)
    const hold = (): void => {
      for (let k = 0; k <= pin; k++) {
        ph[k] = A.h
        ph[n - 1 - k] = B.h
      }
    }
    hold()
    for (let it = 0; it < 26; it++) {
      for (let k = pin + 1; k < n - 1 - pin; k++) tmp[k] = 0.25 * ph[k - 1] + 0.5 * ph[k] + 0.25 * ph[k + 1]
      for (let k = pin + 1; k < n - 1 - pin; k++) ph[k] = tmp[k]
    }
    const run = (n - 1 - 2 * pin) * step
    if (Math.abs(B.h - A.h) > (maxG / step) * run * 0.92) {
      // The nodes are too far apart in height for the grade: one even ramp.
      for (let k = pin + 1; k < n - 1 - pin; k++) ph[k] = A.h + (B.h - A.h) * smooth01((k - pin) / (n - 1 - 2 * pin))
    } else {
      for (let it = 0; it < 3; it++) {
        for (let k = pin + 1; k < n; k++) {
          if (ph[k] > ph[k - 1] + maxG) ph[k] = ph[k - 1] + maxG
          else if (ph[k] < ph[k - 1] - maxG) ph[k] = ph[k - 1] - maxG
        }
        hold()
        for (let k = n - 2 - pin; k >= 0; k--) {
          if (ph[k] > ph[k + 1] + maxG) ph[k] = ph[k + 1] + maxG
          else if (ph[k] < ph[k + 1] - maxG) ph[k] = ph[k + 1] - maxG
        }
        hold()
      }
      for (let it = 0; it < 3; it++) {
        for (let k = pin + 1; k < n - 1 - pin; k++) tmp[k] = 0.25 * ph[k - 1] + 0.5 * ph[k] + 0.25 * ph[k + 1]
        for (let k = pin + 1; k < n - 1 - pin; k++) ph[k] = tmp[k]
      }
    }

    // Bridges carry the road over water, and over a canyon wherever the ground has really fallen away
    // under the finished road: never where a hill stands at or above it, or the deck would be buried.
    for (let q2 = 0; q2 < n; q2++) under[q2] = natH[q2] < -0.5 || (canyon[q2] && natH[q2] < ph[q2] - 4) ? 1 : 0
    // Runs of bridge, with up to two samples of abutment at each end, but only onto ground no higher than the deck.
    const deck = new Uint8Array(n)
    const cf = new Float32Array(n).fill(1)
    let k = 0
    while (k < n) {
      if (!under[k]) {
        k++
        continue
      }
      let e = k
      while (e + 1 < n && under[e + 1]) e++
      let a = Math.max(k, pin + 1)
      let b = Math.min(e, n - 2 - pin)
      if (b - a + 1 >= 3) {
        while (a > Math.max(pin + 1, k - 2) && natH[a - 1] < ph[a - 1] + 0.3) a--
        while (b < Math.min(n - 2 - pin, e + 2) && natH[b + 1] < ph[b + 1] + 0.3) b++
        for (let q2 = a; q2 <= b; q2++) {
          deck[q2] = 1
          const inner = Math.min(q2 - a, b - q2)
          cf[q2] = inner >= 2 ? 0 : 1 - inner / 2
        }
      }
      k = e + 1
    }
    for (let q2 = 0; q2 < n; q2++) if (deck[q2] && ph[q2] < WATER + 3.4) ph[q2] = WATER + 3.4

    // A super highway's lamps and turning gaps (its widening is in the plan).
    let gap: Uint8Array | null = null
    let lp = 0
    if (sw) {
      // Where the run passes straight through a node with no crossing, the lamps keep their spacing across it.
      if (t0 && (A.kind === N_CROSS || A.kind === N_VILLAGE) && (dir === 0 ? !A.arm[0] && !A.arm[2] : !A.arm[1] && !A.arm[3])) {
        const prev = dir === 0 ? this.edge(i - 1, j, 0) : this.edge(i, j - 1, 1)
        if (prev && prev.sw) lp = (((prev.lp + prev.len + 2 * A.R) % SUP_LAMP) + SUP_LAMP) % SUP_LAMP
      }
      // Now and then an opening to turn round, near the middle of the piece, midway between two lamps.
      gap = new Uint8Array(n)
      if (fb - fa >= 500 && rnd2(i * 2 + dir, j, this.sd[2]) < 0.6) {
        const c0 = (fa + fb) / 2 + (rnd2(j, i * 2 + dir, this.sd[2]) - 0.5) * (fb - fa) * 0.3
        const c = Math.round((c0 + lp - SUP_LAMP / 2) / SUP_LAMP) * SUP_LAMP + SUP_LAMP / 2 - lp
        let clear = true
        for (let q2 = 0; q2 < n && clear; q2++) if (deck[q2] && Math.abs(q2 * step - c) < 40) clear = false
        if (clear) for (let q2 = 0; q2 < n - 1; q2++) if (Math.abs((q2 + 0.5) * step - c) < 12) gap[q2] = 1
      }
    }

    return { key, i, j, dir, cls, hw: HALF_W[cls] * this.roadScale, n, step, len, px, pz, ph, tx, tz, cf, deck, curv, sw, gap, lp, thru, rs: this.roadScale, minX, maxX, minZ, maxZ }
  }

  /** The roads and nodes close enough to shape the ground of a chunk. */
  roadsNear(cx: number, cz: number): ChunkRoads {
    const key = key2(cx, cz)
    const hit = this.near.get(key)
    if (hit) return hit
    const M = REACH + 40
    const x0 = cx * CHUNK - M
    const x1 = (cx + 1) * CHUNK + M
    const z0 = cz * CHUNK - M
    const z1 = (cz + 1) * CHUNK + M
    const ci = Math.floor((cx * CHUNK + CHUNK / 2) / CELL)
    const cj = Math.floor((cz * CHUNK + CHUNK / 2) / CELL)
    const out: ChunkRoads = { edges: [], k0: [], k1: [], nodes: [] }
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        const nd = this.node(ci + di, cj + dj)
        if (nd.x + nd.R > x0 && nd.x - nd.R < x1 && nd.z + nd.R > z0 && nd.z - nd.R < z1) out.nodes.push(nd)
        for (let dir = 0; dir < 2; dir++) {
          const e = this.edge(ci + di, cj + dj, dir)
          if (!e || e.maxX < x0 || e.minX > x1 || e.maxZ < z0 || e.minZ > z1) continue
          let start = -1
          for (let k = 0; k < e.n; k++) {
            const inside = e.px[k] > x0 && e.px[k] < x1 && e.pz[k] > z0 && e.pz[k] < z1
            if (inside && start < 0) start = k
            if (start >= 0 && (!inside || k === e.n - 1)) {
              out.edges.push(e)
              out.k0.push(Math.max(0, start - 1))
              out.k1.push(Math.min(e.n - 1, inside ? k : k))
              start = -1
            }
          }
        }
      }
    }
    if (this.near.size > 900) this.near.clear()
    this.near.set(key, out)
    return out
  }

  /** Nearest road centreline to a point, among the roads near its chunk. */
  nearestRoad(x: number, z: number): RoadHit {
    const cr = this.roadsNear(Math.floor(x / CHUNK), Math.floor(z / CHUNK))
    const hit = this.hit
    hit.edge = null
    hit.d = 1e9
    let best = Infinity
    for (let q = 0; q < cr.edges.length; q++) {
      nearestOn(cr.edges[q], cr.k0[q], cr.k1[q], x, z)
      if (nrD2 < best) {
        best = nrD2
        hit.edge = cr.edges[q]
        hit.k = nrK
        hit.t = nrT
      }
    }
    if (hit.edge) hit.d = Math.sqrt(best)
    return hit
  }

  /* ================================================================== */
  /* Terrain                                                            */
  /* ================================================================== */

  /**
   * Height of the terrain surface, with everything a colourist wants. `widen`
   * grows the flat band under roads so a coarse mesh cannot poke through.
   */
  sample(x: number, z: number, widen: number, o: Sample): void {
    this.fields(x, z, o)
    const N = o.nat
    const cr = this.roadsNear(Math.floor(x / CHUNK), Math.floor(z / CHUNK))
    let sk = 0
    let skt = 0
    let amax = 0
    let rd = 1e9
    let flat = 0
    const nodes = cr.nodes
    for (let q = 0; q < nodes.length; q++) {
      const nd = nodes[q]
      const ox = Math.abs(x - nd.x) - nd.R
      const oz = Math.abs(z - nd.z) - nd.R
      const dx = ox > 0 ? ox : 0
      const dz = oz > 0 ? oz : 0
      const d = Math.sqrt(dx * dx + dz * dz)
      const T = nd.h - SINK
      let w = Math.abs(N - T) * 2.2
      w = w < 30 ? 30 : w > REACH ? REACH : w
      if (d >= w && d - widen >= 16) continue
      // `widen` grows only the flat ground (with a short falloff of its own), never the long blend into the land
      // round it: otherwise a coarse tile would pull whole hillsides toward the road's level.
      const a = d <= widen ? 1 : Math.max(d <= 0 ? 1 : d >= w ? 0 : 1 - smooth01(d / w), d - widen >= 16 ? 0 : 1 - smooth01((d - widen) / 16))
      if (d <= 0) flat = 1
      const k = a / (1.0001 - a)
      sk += k
      skt += k * T
      if (a > amax) amax = a
    }
    for (let q = 0; q < cr.edges.length; q++) {
      const e = cr.edges[q]
      nearestOn(e, cr.k0[q], cr.k1[q], x, z)
      const d = Math.sqrt(nrD2)
      const ehw = e.sw ? hwAt(e, nrK, nrT) : e.hw
      const edge = d - ehw
      if (edge < rd) rd = edge
      const core0 = ehw + SHOULDER + 2.6
      const core = core0 + widen
      if (d - core0 >= REACH && d - core >= 16) continue
      const k1 = nrK + 1
      const T = e.ph[nrK] + (e.ph[k1] - e.ph[nrK]) * nrT - SINK
      let w = Math.abs(N - T) * 2.2
      w = w < 26 ? 26 : w > REACH ? REACH : w
      // As for the nodes: `widen` only widens the road's flat core, with a 16 m falloff from it.
      const t0 = (d - core0) / w
      const t1 = (d - core) / 16
      if (t0 >= 1 && t1 >= 1) continue
      const a = (d <= core ? 1 : Math.max(t0 <= 0 ? 1 : t0 >= 1 ? 0 : 1 - smooth01(t0), t1 >= 1 ? 0 : 1 - smooth01(t1))) * (e.cf[nrK] + (e.cf[k1] - e.cf[nrK]) * nrT)
      if (a <= 0) continue
      const k = a / (1.0001 - a)
      sk += k
      skt += k * T
      if (a > amax) amax = a
    }
    o.h = (skt + N) / (sk + 1)
    o.a = amax
    o.rd = rd
    o.flat = flat
  }

  terrain(x: number, z: number, widen: number): number {
    const F = this.F
    this.sample(x, z, widen, F)
    return F.h
  }

  private matOf(F: Sample): number {
    if (F.h < WATER - 0.2) return M_WATER
    if (F.s > 0.5 || F.h > SNOW_LINE) return M_SNOW
    if (F.d > 0.5 || (F.lake > 0.04 && F.h < 2.2)) return M_SAND
    if (F.mtn > 0.4 && F.h - F.road > 70) return M_ROCK
    return M_GRASS
  }

  private latPoint(ix: number, iz: number): number {
    const key = key2(ix, iz)
    const hit = this.latH.get(key)
    if (hit !== undefined) {
      this.lastMat = this.latM.get(key) as number
      return hit
    }
    const F = this.F
    this.sample(ix * LAT, iz * LAT, 0, F)
    const m = this.matOf(F)
    if (this.latH.size > 24000) {
      this.latH.clear()
      this.latM.clear()
    }
    this.latH.set(key, F.h)
    this.latM.set(key, m)
    this.lastMat = m
    return F.h
  }

  /** The drawn terrain surface: the finest lattice, split along one diagonal. */
  lattice(x: number, z: number): number {
    const gx = x / LAT
    const gz = z / LAT
    const ix = Math.floor(gx)
    const iz = Math.floor(gz)
    const fx = gx - ix
    const fz = gz - iz
    const h10 = fx >= fz ? this.latPoint(ix + 1, iz) : 0
    const h01 = fx >= fz ? 0 : this.latPoint(ix, iz + 1)
    const h11 = this.latPoint(ix + 1, iz + 1)
    const h00 = this.latPoint(ix, iz)
    return fx >= fz ? h00 + (h10 - h00) * fx + (h11 - h10) * fz : h00 + (h11 - h01) * fx + (h01 - h00) * fz
  }

  /**
   * What a wheel at (x, z) stands on. `yRef` is roughly where the wheel is, so
   * something under a bridge is not lifted onto its deck.
   */
  ground(x: number, z: number, yRef: number, out: Ground): void {
    const cr = this.roadsNear(Math.floor(x / CHUNK), Math.floor(z / CHUNK))
    const nodes = cr.nodes
    for (let q = 0; q < nodes.length; q++) {
      const nd = nodes[q]
      const u = x - nd.x
      const v = z - nd.z
      if (u < -nd.R || u > nd.R || v < -nd.R || v > nd.R) continue
      const L = this.layout(nd.i, nd.j)
      const fs = L.fly
      if (fs && Math.abs(u - fs.c) <= fs.hw + 0.4 && v >= fs.a && v <= fs.b) {
        // On the flyover, or its ramps. Over the avenue it crosses there are two levels: the deck, and the
        // avenue below it for whatever is down there.
        const rise = flyRise(fs, v)
        if (!(Math.abs(v) <= fs.deck && yRef < nd.h + rise - 2.5)) {
          out.h = nd.h + rise
          out.mat = M_ASPHALT
          out.road = true
          return
        }
      }
      const b = blockAt(L, u, v)
      if (b && b.raised) {
        const e = Math.min(u - b.u0, b.u1 - u, v - b.v0, b.v1 - v)
        out.h = nd.h + CURB * smooth01(e / 0.4)
        out.mat = M_PAVE
        out.road = false
        return
      }
      const sd = streetDistance(L, u, v)
      if (sd <= 0) {
        // A super highway running through: its median stands a kerb above the road.
        const md = L.streets.length > 0 && nd.sup[0] + nd.sup[1] > 0 ? medianDepth(L, u, v) : -1
        if (md > 0) {
          out.h = nd.h + CURB * smooth01(md / 0.4)
          out.mat = md > 0.4 ? M_GRASS : M_PAVE
          out.road = false
          return
        }
        out.h = nd.h
        out.mat = M_ASPHALT
        out.road = true
        return
      }
      if (sd < SHOULDER) {
        const t = this.lattice(x, z)
        out.h = nd.h + (t - nd.h) * smooth01(sd / SHOULDER)
        out.mat = M_DIRT
        out.road = false
        return
      }
      break
    }
    let best = Infinity
    let be: Edge | null = null
    let bk = 0
    let bt = 0
    let bhw = 0
    for (let q = 0; q < cr.edges.length; q++) {
      const e = cr.edges[q]
      nearestOn(e, cr.k0[q], cr.k1[q], x, z)
      const ehw = e.sw ? hwAt(e, nrK, nrT) : e.hw
      const lim = ehw + SHOULDER
      if (nrD2 < lim * lim && nrD2 < best) {
        best = nrD2
        be = e
        bk = nrK
        bt = nrT
        bhw = ehw
      }
    }
    if (be) {
      const d = Math.sqrt(best)
      const hr = be.ph[bk] + (be.ph[bk + 1] - be.ph[bk]) * bt
      const isDeck = be.deck[bk] === 1 || be.deck[bk + 1] === 1
      if (!(isDeck && yRef < hr - 1.7)) {
        if (d <= bhw) {
          // A super highway's median stands a kerb above the road, except where it opens for turning round.
          const med = be.sw && be.gap && !be.gap[bk] ? medAt(be, bk, bt) : 0
          if (med > MED_MIN && d < med) {
            out.h = hr + CURB * smooth01((med - d) / 0.4)
            out.mat = med - d > 0.4 && !isDeck ? M_GRASS : M_PAVE
            out.road = false
            return
          }
          out.h = hr
          out.mat = be.cls === CLS_DIRT ? M_DIRT : M_ASPHALT
          out.road = true
          return
        }
        if (!isDeck) {
          const t = this.lattice(x, z)
          out.h = hr + (t - hr) * smooth01((d - bhw) / SHOULDER)
          out.mat = M_DIRT
          out.road = false
          return
        }
      }
    }
    out.h = this.lattice(x, z)
    out.mat = this.lastMat
    out.road = false
  }

  /** Name of the biome at a point, for the HUD. */
  biomeName(x: number, z: number): string {
    const F = this.F
    this.fields(x, z, F)
    if (this.metro(x, z) > 0.5) return 'Metropolis'
    if (F.lake > 0.5) return 'Lake'
    if (F.gz > 0.5) return F.cv > 0.3 ? 'River gorge' : 'Gorge highlands'
    if (F.mtn > 0.5) return F.s > 0.4 || F.nat > SNOW_LINE ? 'Snowy peaks' : 'Mountains'
    // Otherwise the strongest climate names the land, so a thin blend between two never reads as a third.
    let best = F.p - F.sv - F.bl
    let name = 'Plains'
    const take = (w: number, n: string): void => {
      if (w > best) {
        best = w
        name = n
      }
    }
    take(F.sv, 'Savanna')
    take(F.bl, 'Blossom valley')
    take(F.d, 'Desert')
    take(F.s, 'Snowfields')
    take(F.f - F.jg - F.au, 'Forest')
    take(F.jg, 'Dark jungle')
    take(F.au, 'Autumn woods')
    return name
  }

}

