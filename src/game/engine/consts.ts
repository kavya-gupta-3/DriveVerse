/**
 * Shared constants and plain data shapes for the world.
 *
 * Axes: +X east, +Y up, +Z south (right-handed). A heading of 0 faces north
 * (-Z) and grows counter-clockwise seen from above. Distances are metres.
 */

/** Side of one streamed terrain tile. */
export const CHUNK = 128
/** Side of one cell of the road graph — one junction ("node") lives in each. */
export const CELL = 1280
/** Spacing of the finest terrain lattice; physics and the near mesh share it. */
export const LAT = 4
/** Lakes fill up to here. */
export const WATER = 0
/** The ground sits this far under a road deck so it can never poke through. */
export const SINK = 0.3
/** Width of the gravel ramp from a road edge down to the ground. */
export const SHOULDER = 1.6
/** Height of a pavement above the street. */
export const CURB = 0.16

/* Node kinds, smallest to largest. */
export const N_CROSS = 0
export const N_VILLAGE = 1
export const N_TOWN = 2
export const N_CITY = 3
/** One square of a metropolis: a full grid of towers, avenues four lanes wide, an elevated metro. */
export const N_METRO = 4
/** Half-size of the flat square each kind of node stands on. */
export const FOOT = [48, 140, 250, 436, 640]
/** How far a node may sit from the middle of its cell, as a fraction of CELL. */
export const JITTER = [0.2, 0.2, 0.1, 0.06, 0]
/** Street pitch of a town and of a city grid. */
export const PITCH_TOWN = 96
export const PITCH_CITY = 104
/** Street pitch of a metropolis: every second line is a four-lane avenue. */
export const PITCH_METRO = 1280 / 11
/**
 * Lattice lines either side of the centre in a metropolis square. Squares touch (FOOT = CELL / 2) and the
 * pitch divides the cell exactly, so one square's grid carries straight on into the next: line 5 of one and
 * line -5 of the next are one pitch apart, across the seam.
 */
export const METRO_N = 5
/** Where the elevated metro runs, in lattice lines from the centre: north-south on u = +2P, east-west on v = -2P. */
export const METRO_LINE = 2
/** Height of the metro's rails over the street, north-south line and east-west line (which crosses over it). */
export const RAIL_Y = [9, 15]
/** Every metropolis stands at this one level, so neighbouring squares meet flush. */
export const METRO_H = 14

/* Road classes. */
export const CLS_HIGHWAY = 0
export const CLS_ROAD = 1
export const CLS_DIRT = 2
export const CLS_STREET = 3
/** Half of the paved width. */
export const HALF_W = [8.4, 4.4, 3.1, 5.4]
/** Lanes in each direction. */
export const LANES = [2, 1, 1, 1]
export const LANE_W = [3.7, 3.6, 2.7, 3.4]
/** A super highway at full width: the median's half-width, and how much wider each half of the road is (median and a third lane). */
export const SUP_MED = 3.2
export const SUP_ADD = 6.9
export const SUP_LANES = 3
/** How long a super highway takes to widen or narrow, metres. */
export const SUP_TAPER = 150
/**
 * Super highways run for 9 to 20 road pieces (11 to 25 km) along a highway line. A line is cut into blocks of this
 * many pieces, and each block holds at most one run, so runs never touch and any piece finds its own in a few lookups.
 */
export const SUP_BLOCK = 24
/** Where a run passes a crossroads or a village it stays at full width through it; this far in from a town it narrows. */
export const SUP_INSET = 40
/** The median is built (kerbed and planted) only where it is at least this wide each side, metres. */
export const MED_MIN = 0.5
/** Twin lamps stand on a super highway's median every this many metres along the road (the road shader agrees). */
export const SUP_LAMP = 40
/** Where a super highway's median meets a crossing in a node, it stops this far short of it, metres. */
export const SUP_NOSE = 1.5
/** What traffic aims for, m/s. */
export const SPEED_LIMIT = [30, 22, 12, 12.5]
/** Priority at a junction: the higher class goes first. */
export const CLS_RANK = [3, 2, 0, 1]

/* Arms of a junction: 0 north (-Z), 1 east (+X), 2 south (+Z), 3 west (-X). */
export const ARM_DX = [0, 1, 0, -1]
export const ARM_DZ = [-1, 0, 1, 0]

/* What a wheel is standing on. */
export const M_ASPHALT = 0
export const M_DIRT = 1
export const M_GRASS = 2
export const M_SAND = 3
export const M_SNOW = 4
export const M_ROCK = 5
export const M_PAVE = 6
export const M_WATER = 7

/* Block types of a town or city. */
export const B_TOWER = 0
export const B_MID = 1
export const B_LOW = 2
export const B_HOUSES = 3
export const B_PARK = 4
export const B_PARKING = 5
export const B_GARAGE = 6
export const B_VILLAGE = 7
export const B_PLAZA = 8

/** One junction of the road graph, before its streets are laid out. */
export interface NodeInfo {
  i: number
  j: number
  x: number
  z: number
  /** Height of its flat ground. */
  h: number
  kind: number
  /** Half-size of the flat square. */
  R: number
  /** Which of the four arms have a road leaving the node. */
  arm: Uint8Array
  armCls: Uint8Array
  /** Sides (N, E, S, W) where a metropolis square touches another: its streets run on across the seam. */
  seam: Uint8Array
  /** Arms (N, E, S, W) where a super highway runs on through the node at full width, median and all. */
  sup: Uint8Array
  /** Width of every road in this world, times the usual (WorldSettings.roads). */
  rs: number
}

/**
 * How a world is made, chosen when it is created and kept with it: the same
 * seed and settings always give the same world.
 */
export interface WorldSettings {
  /** Width of every road, times the old usual: 1 (Normal), 1.25 (Wide), 1.6 (Very wide) or 2 (Extra wide); 0.85 or 1.5 in older worlds. */
  roads: number
  /** Landscapes left out (ids from LANDSCAPES). */
  off: string[]
  /** How many villages, towns and cities: 0 few, 1 as usual, 2 many. */
  towns: number
  /** 0 flat, 1 rolling, 2 hilly. */
  hills: number
  /** How far one landscape runs before the next: 0 small, 1 as usual, 2 large. */
  size: number
  /** Super highway stretches on the highways: 0 none, 1 some, 2 many. */
  superHw: number
}

/** A new world's settings, unless the player picks others: wide roads (a save that does not say keeps 1, see cleanWorld). */
export const DEFAULT_WORLD: WorldSettings = { roads: 1.25, off: [], towns: 1, hills: 1, size: 1, superHw: 1 }

/** The road widths a new world offers, narrowest first. */
export const ROAD_WIDTHS: [number, string][] = [[1, 'Normal'], [1.25, 'Wide'], [1.6, 'Very wide'], [2, 'Extra wide']]

/** Every landscape a world can be made with or without, in the order the menu lists them. */
export const LANDSCAPES: { id: string; name: string; climate: boolean }[] = [
  { id: 'plains', name: 'Plains', climate: true },
  { id: 'forest', name: 'Forest', climate: true },
  { id: 'desert', name: 'Desert', climate: true },
  { id: 'snow', name: 'Snowfields', climate: true },
  { id: 'savanna', name: 'Savanna', climate: true },
  { id: 'blossom', name: 'Blossom valley', climate: true },
  { id: 'autumn', name: 'Autumn woods', climate: true },
  { id: 'jungle', name: 'Dark jungle', climate: true },
  { id: 'mountains', name: 'Mountains', climate: false },
  { id: 'lakes', name: 'Lakes', climate: false },
  { id: 'gorge', name: 'Gorge country', climate: false },
  { id: 'metro', name: 'Metropolis', climate: false },
]

/** Settings read back from a save or a form, every field checked. */
export function cleanWorld(raw: unknown): WorldSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const pick = (v: unknown, ok: number[], d: number): number => (typeof v === 'number' && ok.includes(v) ? v : d)
  const ids = LANDSCAPES.map((l) => l.id)
  const off = Array.isArray(r.off) ? r.off.filter((x): x is string => typeof x === 'string' && ids.includes(x)) : []
  // At least one climate stays, or there would be no ground to stand on.
  const climates = LANDSCAPES.filter((l) => l.climate && !off.includes(l.id))
  return {
    // A save that does not say was made at 1, the usual width before there was a choice.
    roads: pick(r.roads, [0.85, 1, 1.25, 1.5, 1.6, 2], 1),
    off: climates.length > 0 ? off : off.filter((id) => id !== 'plains'),
    towns: pick(r.towns, [0, 1, 2], 1),
    hills: pick(r.hills, [0, 1, 2], 1),
    size: pick(r.size, [0, 1, 2], 1),
    superHw: pick(r.superHw, [0, 1, 2], 1),
  }
}

/** A road between two neighbouring nodes, sampled every few metres. */
export interface Edge {
  key: number
  i: number
  j: number
  /** 0 runs east from node (i, j); 1 runs south. */
  dir: number
  cls: number
  hw: number
  n: number
  step: number
  len: number
  px: Float64Array
  pz: Float64Array
  /** Height of the deck. */
  ph: Float32Array
  tx: Float32Array
  tz: Float32Array
  /** How strongly the ground is pulled up to the deck; 0 across a bridge. */
  cf: Float32Array
  /** 1 where the deck is a bridge. */
  deck: Uint8Array
  /** Curvature (1 / radius), for traffic speed. */
  curv: Float32Array
  /**
   * A super highway stretch: how far each sample has widened, 0 (the usual two lanes each way) to 1 (three lanes
   * each way either side of a planted median). Null on every other road.
   */
  sw: Float32Array | null
  /** 1 on each segment (k to k + 1) where the median is open for turning round. */
  gap: Uint8Array | null
  /**
   * A super highway's lamps stand where (metres along + lp) is a whole number of SUP_LAMP, and its turning gaps fall
   * midway between two. The streets of a node it runs through carry the count on, so the lamps keep their spacing.
   */
  lp: number
  /** Ends where a super highway runs on through the node at full width: 1 the start, 2 the end. */
  thru: number
  /** The road's width scale (the world's roads setting). */
  rs: number
  minX: number
  maxX: number
  minZ: number
  maxZ: number
}

/** How far an edge has widened into a super highway at (k, t), 0..1. */
export function swAt(e: Edge, k: number, t: number): number {
  const s = e.sw
  if (!s) return 0
  const k1 = k + 1 < e.n ? k + 1 : k
  return s[k] + (s[k1] - s[k]) * t
}

/** Half the paved width of an edge at (k, t), metres. */
export function hwAt(e: Edge, k: number, t: number): number {
  return e.sw ? e.hw + SUP_ADD * e.rs * swAt(e, k, t) : e.hw
}

/** Half the median's width at (k, t), metres (0 where there is none). */
export function medAt(e: Edge, k: number, t: number): number {
  return e.sw ? SUP_MED * e.rs * swAt(e, k, t) : 0
}

/** A straight street inside a node, in the node's own coordinates. */
export interface Street {
  id: number
  /** 0 runs east-west (along u); 1 runs north-south (along v). */
  axis: number
  /** The fixed coordinate: v for axis 0, u for axis 1. */
  c: number
  a: number
  b: number
  cls: number
  hw: number
  /** Junction at each end, or -1 where it meets the road out of the node. */
  ja: number
  jb: number
  /** Arm it leaves the node by, or -1. */
  arm: number
  /** Whether pavements run along it, for lamps. */
  lit: boolean
  /** Height of the flyover it climbs to at along = 0 (the middle of a metropolis), or 0 on a level street. */
  fly: number
  /** The side (0 N, 1 E, 2 S, 3 W) through which it runs on into the next square of a metropolis, or -1. */
  seam: number
  /** On a flyover: half the length of its deck, over the avenue it crosses; either side of it the road runs on a ramp. */
  deck: number
  /** Half the width of a super highway's median down the middle (metres), or 0: three lanes each way either side of it. */
  med: number
}
/** Height of a metropolis flyover over the avenue beneath. */
export const FLY_TOP = 7.6

/** How far a street has climbed above its square at a point along it. */
export function flyRise(s: Street, along: number): number {
  if (s.fly <= 0) return 0
  const end = Math.min(-s.a, s.b) - 5
  const t = (end - Math.abs(along)) / (end - s.deck - 10)
  if (t <= 0) return 0
  if (t >= 1) return s.fly
  return s.fly * t * t * (3 - 2 * t)
}

export interface Junction {
  id: number
  u: number
  v: number
  hx: number
  hz: number
  /** Street on each arm (N, E, S, W), or -1. */
  st: Int32Array
  arms: number
  signal: boolean
  /** 0 everyone stops; 1 north-south goes first; 2 east-west goes first. */
  prio: number
  seed: number
}

export interface Block {
  u0: number
  v0: number
  u1: number
  v1: number
  type: number
  raised: boolean
  seed: number
  /** Distance of its middle from the centre, in blocks. */
  ring: number
  /** In a metropolis: taller towers. */
  big: boolean
}

export interface Pad {
  u: number
  v: number
  yaw: number
}

/** Everything standing on one node: streets, junctions, blocks and the garage. */
export interface Layout {
  info: NodeInfo
  pitch: number
  streets: Street[]
  junctions: Junction[]
  blocks: Block[]
  pad: Pad | null
  /** Where the garage building stands (local rectangle), if there is one. */
  garage: { u0: number; v0: number; u1: number; v1: number } | null
  name: string
  /** The street that climbs over the middle crossing (a metropolis), if any. */
  fly: Street | null
  /** A grid over the square for quick lookups (see city.ts); built on first use. */
  grid: LayoutGrid | null
}

/** Which streets, junctions and blocks are near each cell of a square, so a lookup reads a handful, not hundreds. */
export interface LayoutGrid {
  cell: number
  n: number
  /** Index lists per cell: streets, junctions and blocks (offsets into `items`, then the count). */
  st: Int32Array
  jn: Int32Array
  bl: Int32Array
  items: Int32Array
}

/** Result of a ground query. */
export interface Ground {
  h: number
  mat: number
  /** True on a paved or dirt road. */
  road: boolean
}
