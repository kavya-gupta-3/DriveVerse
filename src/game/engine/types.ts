/**
 * Contracts between the modules of Wandercar (game 026).
 *
 * Every module is written against this file and nothing else from its
 * neighbours, so read it before touching any of them.
 *
 * CONVENTIONS — the same everywhere
 *  - Units: metres, seconds, kilograms, radians. Speeds are m/s unless a name
 *    says km/h.
 *  - World axes: +X east, +Y up, +Z south (right-handed).
 *  - Heading ("yaw"): 0 faces north (-Z) and grows counter-clockwise seen
 *    from above. Forward of a heading is (-sin yaw, 0, -cos yaw); right of it
 *    is (cos yaw, 0, -sin yaw).
 *  - Vehicle model frame: +X right, +Y up, +Z back — the nose points to -Z.
 *    The model origin is the point on the ground under the middle of the
 *    wheelbase when the car rests level. Front axle at z = -wheelbase / 2.
 *  - Quaternions are [x, y, z, w] and rotate model axes into the world.
 *  - Steering demand: -1 full left, +1 full right. Wheel steer ANGLES follow
 *    the heading convention (+ = to the left).
 *  - "Right of a direction (dx, dz)" in the ground plane is (-dz, dx).
 *  - Colours in mesh data are sRGB bytes; anything called "linear" is linear
 *    RGB 0..1.
 *  - Nothing in a per-frame path may allocate: reuse typed arrays and objects.
 */
import type { ChunkData } from './chunk'
import type { HorizonData } from './horizon'
import type { Ground } from './consts'
import type { VehicleSpec } from './vehicles'

/* ====================================================================== */
/* Input                                                                  */
/* ====================================================================== */

export interface DriveInput {
  /** -1 full left .. +1 full right. */
  steer: number
  /** 0..1 "go forward": accelerates; brakes first while rolling backwards. */
  throttle: number
  /** 0..1 "go backward": brakes; reverses once the car has stopped. */
  brake: number
  handbrake: boolean
  /** Nitro held (cars that have it: see hasNitro in vehicles.ts). */
  boost?: boolean
}

/* Discrete presses, as bits (see Input.takePresses in input.ts). */
export const P_CAMERA = 1
export const P_RESET = 2
export const P_LIGHTS = 4
export const P_MAP = 8
export const P_MENU = 16
export const P_INTERACT = 32
export const P_LOOK_BACK = 64

/* ====================================================================== */
/* Events                                                                 */
/* ====================================================================== */

/** A hit. a = strength (m/s of speed change), b = what: 0 wall or post, 1 another vehicle, 2 the ground. */
export const EV_IMPACT = 1
/** All wheels back on the ground after a jump. a = seconds in the air, b = landing speed (m/s, downward). */
export const EV_LAND = 2
/** The car was turned back onto its wheels. */
export const EV_FLIP = 3
/** Drove into water. a = speed (m/s). */
export const EV_SPLASH = 4
/** Gear change. a = the new gear. */
export const EV_SHIFT = 5
/** A traffic driver sounds the horn. */
export const EV_HONK = 6
/** A traffic or parked car was shoved. a = strength (m/s). */
export const EV_KNOCK = 7
/** Scraping along something. a = 0..1 loudness. */
export const EV_SCRAPE = 8

const EV_SIZE = 6

/** A fixed ring of events: no allocation, drained once a frame. */
export class EventBuf {
  readonly data: Float32Array
  n = 0
  private cap: number
  constructor(cap = 64) {
    this.cap = cap
    this.data = new Float32Array(cap * EV_SIZE)
  }
  push(type: number, x: number, y: number, z: number, a: number, b: number): void {
    if (this.n >= this.cap) return
    const o = this.n++ * EV_SIZE
    const d = this.data
    d[o] = type
    d[o + 1] = x
    d[o + 2] = y
    d[o + 3] = z
    d[o + 4] = a
    d[o + 5] = b
  }
  type(i: number): number {
    return this.data[i * EV_SIZE]
  }
  x(i: number): number {
    return this.data[i * EV_SIZE + 1]
  }
  y(i: number): number {
    return this.data[i * EV_SIZE + 2]
  }
  z(i: number): number {
    return this.data[i * EV_SIZE + 3]
  }
  a(i: number): number {
    return this.data[i * EV_SIZE + 4]
  }
  b(i: number): number {
    return this.data[i * EV_SIZE + 5]
  }
  clear(): void {
    this.n = 0
  }
}

/* ====================================================================== */
/* Ground and collision shapes                                            */
/* ====================================================================== */

/** Anything that can say what the ground is at a point — WorldGen does. */
export interface GroundSource {
  /**
   * Fills `out` with the height, surface (M_* in consts.ts) and whether it is
   * road at (x, z). `yRef` is about where the asker is, so something under a
   * bridge is not lifted onto its deck.
   */
  ground(x: number, z: number, yRef: number, out: Ground): void
}

export const CIRCLE_SIZE = 5
export const BOX_SIZE = 8
export const CARBOX_SIZE = 12
export const HIT_SIZE = 5

/**
 * What the player's car can run into this frame. The game refills it from the
 * tiles around the car before every physics step.
 */
export interface Colliders {
  /** Upright cylinders — trunks, posts, rocks: x, z, radius, y0, y1. */
  circles: Float32Array
  nCircles: number
  /**
   * Upright boxes — walls and parapets: centre x, centre z, half x, half z,
   * cos, sin, y0, y1, where (cos, sin) is the unit direction of the box's own
   * x axis in the world's (x, z) plane.
   */
  boxes: Float32Array
  nBoxes: number
  /**
   * Other vehicles: the eight box numbers above (half x = half the width,
   * half z = half the length, (cos, sin) = the car's right-hand direction),
   * then velocity x, velocity z, mass (kg), id.
   */
  cars: Float32Array
  nCars: number
  /**
   * Written by the player's body: every shove it gave another vehicle this
   * step — id, impulse x, impulse z (N·s), point x, point z. The game sets
   * nHits to 0 before stepping and hands the result to the traffic.
   */
  hits: Float32Array
  nHits: number
}

export function newColliders(circles = 1024, boxes = 512, cars = 96): Colliders {
  return {
    circles: new Float32Array(circles * CIRCLE_SIZE),
    nCircles: 0,
    boxes: new Float32Array(boxes * BOX_SIZE),
    nBoxes: 0,
    cars: new Float32Array(cars * CARBOX_SIZE),
    nCars: 0,
    hits: new Float32Array(32 * HIT_SIZE),
    nHits: 0,
  }
}

/* ====================================================================== */
/* The player's vehicle (engine/physics.ts implements this as `Vehicle`)  */
/* ====================================================================== */

export interface VehicleBody {
  readonly spec: VehicleSpec
  /** Nitro left in the bottle, 0..1, and whether it is firing now. */
  readonly nitro: number
  readonly boosting: boolean
  /** Latest simulated pose of the model origin. */
  readonly pos: Float64Array
  readonly quat: Float64Array
  /** The pose to draw: blended between the last two fixed steps. */
  readonly rpos: Float64Array
  readonly rquat: Float64Array
  /** Velocity of the centre of mass, world, m/s. */
  readonly vel: Float64Array
  /** Angular velocity, world, rad/s. */
  readonly angVel: Float64Array
  /* Wheels, in the order front-left, front-right, rear-left, rear-right. */
  /** Hub centres in the model frame, suspension travel included (4 × 3), for drawing. */
  readonly wheelPos: Float32Array
  /** Steer angle of each wheel, rad, + = left. Rear wheels stay 0. */
  readonly wheelSteer: Float32Array
  /** Roll angle of each wheel, rad; grows when rolling forward. */
  readonly wheelSpin: Float32Array
  /** 1 while the tyre touches the ground. */
  readonly wheelOn: Uint8Array
  /** 0..1 — how hard the tyre is sliding (skid marks, squeal, smoke). */
  readonly wheelSlip: Float32Array
  /** Surface under each tyre (M_* in consts.ts). */
  readonly wheelMat: Uint8Array
  /** World contact point of each tyre (4 × 3). */
  readonly wheelHit: Float32Array
  /** Heading, rad. */
  yaw: number
  /** Signed speed along the nose, m/s. */
  speed: number
  /** Engine speed, rev/min, between spec.idle and spec.redline. */
  rpm: number
  /** -1 reverse, 0 neutral, 1.. forward gears. */
  gear: number
  /** Throttle actually applied, 0..1. */
  gas: number
  /** True while the brakes are on (brake lamps). */
  braking: boolean
  /** How many wheels touch the ground, 0..4. */
  grounded: number
  /** Seconds since the last wheel left the ground; 0 while any wheel is down. */
  airTime: number
  /** Signed angle between where the car points and where it is going, rad. */
  slipAngle: number
  /** True once the car sits in water over its sills — the game rescues it. */
  flooded: boolean
  /** Driving aids at work this step, as AID_* bits — the dashboard lamps show them. */
  aids: number
  /** Sets how forgiving the car is and how quickly it steers (GameOptions.feel and .steer). */
  setFeel(feel: number, steer: number): void
  /** How wet the road is, 0..1: a wet road holds a little less. */
  wet: number
  /** Sets the car down at rest on the ground at (x, z), facing `yaw`. */
  place(x: number, z: number, yaw: number, ground: GroundSource): void
  /**
   * Advances the car by `dt` seconds. Sub-steps at a fixed rate inside, and
   * leaves rpos / rquat / wheelPos blended for drawing. Reports what happened
   * into `ev`.
   */
  step(dt: number, ground: GroundSource, input: DriveInput, col: Colliders, ev: EventBuf): void
}

/** Traction control is holding the drive back. */
export const AID_TC = 1
/** The anti-lock brakes are letting a wheel go. */
export const AID_ABS = 2
/** Stability control is catching a slide. */
export const AID_ESC = 4

/* ====================================================================== */
/* Traffic (engine/traffic.ts implements TrafficWorld as `Traffic`)       */
/* ====================================================================== */

export const TC_DRIVE = 0
/** Shoved off its line by the player: sliding, then standing with hazards on. */
export const TC_KNOCKED = 1
export const TC_PARKED = 2

export interface TrafficCar {
  active: boolean
  /** Unique among active cars for as long as the car lives. */
  id: number
  mode: number
  /** Index into VEHICLES. */
  type: number
  /** Index into PAINTS. */
  paint: number
  /** Model origin in the world (see CONVENTIONS). */
  x: number
  y: number
  z: number
  yaw: number
  pitch: number
  roll: number
  /** Signed speed along the nose, m/s. */
  speed: number
  vx: number
  vz: number
  /** Front wheel steer angle to draw, rad, + = left. */
  steer: number
  /** Wheel roll angle, rad. */
  spin: number
  braking: boolean
  /** Turn signal: -1 left, 0 off, 1 right. */
  signal: number
  hazard: boolean
  /** Seconds of horn left to sound. */
  honk: number
  /** 0 when a car is set down, 1 a moment later: it dissolves into view (and out of it, when let go in sight). */
  fade: number
}

/** How far traffic is drawn. New cars ahead of the player, in sight, are set down beyond about half of it and fade in. */
export const TRAFFIC_REACH = 620

/** What the traffic needs to know about the player each step. */
export interface PlayerProbe {
  x: number
  y: number
  z: number
  yaw: number
  vx: number
  vz: number
  speed: number
  halfLen: number
  halfWid: number
  /** The horn is sounding (traffic ahead lets the player by), and whether it is a police car's siren. */
  horn: boolean
  siren: boolean
}

/**
 * The cars parked at the kerb. The tiles hold every one, and the renderer draws
 * them straight from there; the traffic only takes up the few next to the
 * player, so they can be shoved, and draws those itself. This says which.
 */
export interface ParkedView {
  /** True when the traffic has taken up the parked car with this key (see parkedKey). */
  taken(key: number): boolean
  /** Traffic keeps left: parked cars are turned round. */
  readonly left: boolean
  /** Share of the parking places that have a car in them, 0..1 (see parkedKeep). */
  readonly parkedShare: number
}

/** Whether a parked car with this seed is there at all, when only `share` (0..1) of the places are filled. */
export function parkedKeep(seed: number, share: number): boolean {
  if (share >= 1) return true
  return ((Math.imul(seed | 0, 0x9e3779b1) >>> 0) % 1000) < share * 1000
}

/** The key of a parked car, from where it stands. */
export function parkedKey(x: number, z: number): number {
  let h = Math.imul(Math.round(x * 2), 0x27d4eb2d) ^ Math.imul(Math.round(z * 2), 0x165667b1) ^ 0x9a7
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b)
  return (h ^ (h >>> 13)) >>> 0
}

export interface TrafficWorld extends ParkedView {
  /** A fixed pool; draw the ones with `active` set. */
  readonly cars: TrafficCar[]
  /** How busy the roads are, 0 (empty) .. 1 (normal) .. 1.6 (rush hour). */
  density: number
  /** Most moving cars alive at once (never more than the pool holds). */
  max: number
  /**
   * Advances every car: spawns and retires them round the player, follows
   * lanes, obeys signals and priorities, queues behind the player.
   * `time` is the simulation clock that signalState() also uses. `statics`
   * lets shoved cars stop against walls; it may be null.
   */
  step(dt: number, time: number, player: PlayerProbe, statics: Colliders | null, ev: EventBuf): void
  /**
   * Offers the parked cars near the player — x, y, z, yaw, seed (5 each), in
   * the tiles' own order. The traffic adopts new ones and lets go of those no
   * longer offered. Yaw is the heading for right-hand traffic.
   */
  syncParked(src: Float32Array, n: number): void
  /** Appends every active car to `col.cars` (and sets nCars). */
  fillColliders(col: Colliders): void
  /** Applies the shoves the player's body recorded in `col.hits`. */
  applyHits(col: Colliders, ev: EventBuf): void
  /** Forgets every car — after a teleport or a new world. */
  reset(): void
}

/* Traffic signals: one clock for the lamps drawn and the drivers obeying them. */
export const SIG_RED = 0
export const SIG_YELLOW = 1
export const SIG_GREEN = 2
export const SIGNAL_CYCLE = 27

/**
 * The lamp a signal head shows. `group` 0 serves traffic arriving from the
 * north and south, 1 from the east and west; `seed` is the junction's.
 */
export function signalState(seed: number, group: number, time: number): number {
  let t = (time + (seed % SIGNAL_CYCLE)) % SIGNAL_CYCLE
  if (group === 1) t = (t + SIGNAL_CYCLE - 13.5) % SIGNAL_CYCLE
  return t < 10 ? SIG_GREEN : t < 12.5 ? SIG_YELLOW : SIG_RED
}

/* ====================================================================== */
/* Car models (engine/carmesh.ts)                                         */
/* ====================================================================== */

/** Car vertex, 24 bytes: position (3 × f32), uv (2 × f32), normal (3 × i8), material (i8). */
export const CAR_STRIDE = 24

/* Materials of a car mesh. The body's own colour is C_PAINT; C_TRIM is the
   model's fixed second colour (spec.trim). */
export const C_PAINT = 0
export const C_TRIM = 1
export const C_GLASS = 2
/** Unpainted plastic and rubber: grilles, bumper inserts, mirrors, wipers. */
export const C_BLACK = 3
export const C_CHROME = 4
/** Headlamp lens: glows white when the lamps are on. */
export const C_HEAD = 5
/** Tail lamp: dim red with the lamps on, bright red under braking. */
export const C_TAIL = 6
/** Turn signals, left and right: amber, blinking. */
export const C_SIGNAL_L = 7
export const C_SIGNAL_R = 8
/** Reversing lamp: white in reverse. */
export const C_REVERSE = 9
/** uv = (around 0..1, across -1..1). */
export const C_TYRE = 10
/** uv = position on the wheel face in rim radii (-1..1), for drawn spokes. */
export const C_RIM = 11
/** uv = 0..1 across the plate. */
export const C_PLATE = 12
/** Underside and wheel wells: always in shadow. */
export const C_UNDER = 13
/** Seats and cabins seen through open tops. */
export const C_INTERIOR = 14
/** Roof beacons: red and blue flashers, and a lit roof sign. */
export const C_BEACON_R = 15
export const C_BEACON_B = 16
export const C_SIGN = 17
/** Carbon fibre: splitters, diffusers, wings. A fine dark weave under lacquer. */
export const C_CARBON = 18
/** An ultra car's second colour: its trim colour, in the finish of its paint. */
export const C_PAINT2 = 19

export interface CarMesh {
  vtx: ArrayBuffer
  idx: Uint16Array
  nv: number
}

export interface CarModel {
  /** The body in the model frame (see CONVENTIONS), wheels not included. */
  body: CarMesh
  /** The same body with far less detail, for cars in the distance. */
  bodyLow: CarMesh
  /**
   * One wheel centred on its hub: axle along X, outer face toward +X, radius
   * spec.wheelR. The renderer turns it half a turn about Y for the left side.
   */
  wheel: CarMesh
  wheelLow: CarMesh
  /** Door shut lines: three z positions (99 = none), then the heights they run between. */
  seams: Float32Array
  /** Lamp centres in the model frame (3 each), for the glow drawn at night. */
  headlights: Float32Array
  taillights: Float32Array
  /** Half-size of the body: x half-width, y height, and the z of nose and tail. */
  halfW: number
  height: number
  noseZ: number
  tailZ: number
  /** Pieces that move on the car itself (the hero car's wing), each turning about X through its pivot. */
  parts: { mesh: CarMesh; pivot: [number, number, number]; drive: string }[]
  /** Exhaust mouths: x, y, z, radius each, in the model frame (empty when the model has none placed). */
  exhausts: Float32Array
}

/* ====================================================================== */
/* The cockpit (engine/cabin.ts builds it, render/cockpit.ts draws it)    */
/* ====================================================================== */

/* Materials of a cabin mesh. A cabin vertex has the car vertex's format
   (CAR_STRIDE); these replace the C_* numbers in its material byte. */
/** Dashboard and door-top plastic: dark, grained, matt. */
export const I_DASH = 0
/** The cabin's second colour: door cards, seat facings, the lower dash. */
export const I_TRIM = 1
/** Seats, the wheel rim, gaiters: leather or cloth with a soft sheen. */
export const I_SEAT = 2
export const I_CARPET = 3
/** Roof lining and pillar trim: pale cloth. */
export const I_LINER = 4
/** Brushed metal: bezels, spokes, vents, pedals, door pulls. */
export const I_METAL = 5
/** Gloss black: screen surrounds and switch panels. */
export const I_GLOSS = 6
/** The face of the instrument cluster: uv = 0..1 across the cluster art, u to the right, v down. */
export const I_CLUSTER = 7
/** The centre screen: uv = 0..1 across it, u to the right, v down. */
export const I_SCREEN = 8
/** Mirror glass: shows the sky and the road behind. */
export const I_MIRROR = 9
/** Body colour showing indoors: bare door tops, roll cages. */
export const I_PAINT = 10
/** Switches and markings that glow when the lamps are on. */
export const I_GLOW = 11
export const I_WOOD = 12
export const I_CARBON = 13
/** Stitching and piping in the car's accent colour. */
export const I_ACCENT = 14
/** A red lamp that is always lit (the needles use it too): start buttons. */
export const I_RED_LAMP = 15
/** Suede: very dark, matt and soft, for supercar dashes, pillars and roofs. */
export const I_SUEDE = 16
/** A thin line of light in the accent colour along the dash and doors; brighter at night. */
export const I_AMBIENT = 17
/** Shift lights on a racing wheel: uv.x is the lamp's place along the row, 0..1. */
export const I_LED = 18

/** One round gauge on the cluster art. */
export interface GaugeSpec {
  kind: 'speed' | 'revs' | 'fuel' | 'temp'
  /** Centre on the art, 0..1 across and 0..1 down. */
  u: number
  v: number
  /** Radius as a share of the art's HEIGHT. */
  r: number
  /**
   * Where the needle points at the lowest and at the highest reading:
   * radians clockwise from straight up, as the driver sees it. A classic
   * dial sweeps from -2.36 to 2.36.
   */
  a0: number
  a1: number
  /** The reading at a1: km/h for speed (whatever unit is printed), rev/min for revs, 1 for fuel and temp. */
  max: number
}

/** How a vehicle's instrument cluster is laid out; the dial art and the needles both follow it. */
export interface ClusterLayout {
  /** Width over height of the art. */
  aspect: number
  /** The family of dial faces to draw. */
  look: 'modern' | 'sport' | 'classic' | 'truck' | 'race'
  gauges: GaugeSpec[]
  /** The little screen for the gear, the distances and the clock: u0, v0, u1, v1 on the art. */
  display: [number, number, number, number]
  /** The strip of warning lamps: u0, v0, u1, v1 on the art. */
  lamps: [number, number, number, number]
  /** Engine speed where the red zone of the rev counter begins, rev/min. */
  redline: number
}

export interface CabinModel {
  /** Everything fixed to the car — dash, doors, pillars, roof lining, seats — in the model frame. */
  shell: CarMesh
  /**
   * The steering wheel about its own centre: the rim lies in the plane z = 0,
   * the driver's side is +Z and twelve o'clock is +Y.
   */
  wheel: CarMesh
  /** Centre of the steering wheel, model frame. */
  wheelPos: [number, number, number]
  /** Lean of the column: the wheel's +Z tips up from the car's +Z by this angle (a turn about X), radians. */
  wheelRake: number
  /** Turn of the steering wheel per radian of steer at the road wheels. */
  wheelRatio: number
  /** The driver's eye at rest, model frame. */
  eye: [number, number, number]
  /**
   * The cluster's face, a flat rectangle: its centre, its unit right and up
   * axes as the driver sees them, and its half-width and half-height in
   * metres. The I_CLUSTER quad of the shell covers exactly this rectangle.
   */
  clusterPos: [number, number, number]
  clusterRight: [number, number, number]
  clusterUp: [number, number, number]
  clusterW: number
  clusterH: number
  layout: ClusterLayout
  /** Height of the door tops (the belt line) in the model frame: below it the cabin is in its own shade. */
  belt: number
  /** The cabin's second colour (I_TRIM, and darker for I_SEAT) and its stitching (I_ACCENT), sRGB bytes. */
  trim: [number, number, number]
  accent: [number, number, number]
}

/** What the dashboard shows this frame; FrameView.cockpit carries it while the camera sits in the driver's seat. */
export interface CockpitView {
  /** The driver sits on the right (traffic keeps left). */
  rhd: boolean
  /** Steer angle of the road wheels (the mean of the two fronts), radians, + = left. The cabin's wheelRatio turns it into the turn of the steering wheel. */
  steer: number
  /** Speed in km/h whatever the unit, and the unit the dial is printed in. */
  kmh: number
  units: 'kmh' | 'mph'
  /** Engine speed, rev/min. */
  rpm: number
  /** Tank, 0 empty .. 1 full, and coolant, 0 cold .. 0.5 normal .. 1 boiling. */
  fuel: number
  temp: number
  /** -1 reverse, 0 neutral, 1.. forward gears. */
  gear: number
  /** Kilometres driven in all, and since the car last left a garage. */
  odo: number
  trip: number
  handbrake: boolean
  /** AID_* bits. */
  aids: number
  /** False hides the steering wheel, for an open view of the dials and the road. */
  showWheel: boolean
  /** A picture for the centre screen (the map), or null; redrawn whenever `screenStamp` changes. */
  screen: HTMLCanvasElement | null
  screenStamp: number
  /**
   * The frame the player's car and its cabin are drawn in from the seat (a quaternion, as VehicleBody.rquat): the
   * head's steadied frame (ChaseCamera.seatQ), so the cabin holds still round the eye. The body's own when missing.
   */
  frame?: Float64Array | null
}

/* ====================================================================== */
/* Sky and light (engine/env.ts implements computeEnv)                    */
/* ====================================================================== */

/** The light at a time of day. All colours linear RGB. */
export interface Env {
  /** Unit vector toward the main light — the sun by day, the moon by night. */
  sunDir: Float32Array
  /** Colour times intensity of that light. */
  sunColor: Float32Array
  /** Ambient light from above and from below. */
  ambSky: Float32Array
  ambGround: Float32Array
  /** Sky colours overhead and at the horizon; distant ground fades to `fog`. */
  zenith: Float32Array
  horizon: Float32Array
  fog: Float32Array
  /** 0 by day .. 1 in full night — lamps and lit windows scale with it. */
  night: number
  /** Height of the real sun: -1 straight down .. 1 overhead. */
  sunHeight: number
  /** Exposure multiplier applied before tone mapping. */
  exposure: number
}

/* ====================================================================== */
/* Renderer (render/renderer.ts implements WorldRenderer as `Renderer`)   */
/* ====================================================================== */

export interface QualitySpec {
  name: string
  /** Tiles kept loaded in every direction. */
  radius: number
  /** Chebyshev tile distance up to which tiles are built at full, medium and low detail (the loading screen's rings). */
  near: number
  mid: number
  far: number
  /**
   * Metres (Chebyshev, from the car to the nearest point of a tile) within which a tile is built at detail level 0,
   * 1 and 2; further off, level 3. Each level's ground blends into the next over its last 64 m, so the gaps are at
   * least a tile plus that band plus the tile chooser's 32 m of hysteresis (no cracks where levels meet).
   */
  lodD: [number, number, number]
  /** Share of the wild trees still standing at the edge of the loaded world (the rest thin out on the way there). */
  treeFar: number
  /** Half the width of the far land drawn beyond the tiles (engine/horizon.ts), metres. */
  horizon: number
  /** Share of the vegetation kept, 0..1. */
  veg: number
  /** Shadow map size in texels; 0 turns shadows off. */
  shadow: number
  /** Cap on the device pixel ratio. */
  dpr: number
  /** Most traffic cars alive at once. */
  traffic: number
  /** Most particles alive at once. */
  particles: number
}

export const QUALITY: QualitySpec[] = [
  { name: 'Low', radius: 6, near: 1, mid: 2, far: 3, lodD: [96, 352, 608], treeFar: 0.25, horizon: 3584, veg: 0.5, shadow: 0, dpr: 1, traffic: 24, particles: 120 },
  { name: 'Medium', radius: 9, near: 1, mid: 3, far: 5, lodD: [96, 352, 608], treeFar: 0.3, horizon: 4608, veg: 0.75, shadow: 1024, dpr: 1.25, traffic: 40, particles: 220 },
  { name: 'High', radius: 12, near: 1, mid: 4, far: 7, lodD: [96, 416, 800], treeFar: 0.35, horizon: 6144, veg: 1, shadow: 2048, dpr: 1.5, traffic: 60, particles: 360 },
]

/* Particle kinds for WorldRenderer.emit(). */
/** Loose ground thrown up by a tyre; `mat` picks its colour. */
export const FX_DUST = 0
/** Tyre smoke. */
export const FX_SMOKE = 1
/** Sparks from metal on something hard. */
export const FX_SPARK = 2
/** Water. */
export const FX_SPLASH = 3
/** Bits of whatever was hit. */
export const FX_DEBRIS = 4

/** Everything the renderer is told about one frame. */
export interface FrameView {
  /** Simulation clock, seconds — drives wind, water, blinkers and signals. */
  time: number
  dt: number
  /** Time of day, hours 0..24. */
  tod: number
  /** Camera position in the world. */
  eye: Float64Array
  /** Camera axes in the world, 9 numbers: right, up, back. It looks along -back. */
  basis: Float32Array
  /** Vertical field of view, radians. */
  fov: number
  /** The player's car, or null to draw none. */
  player: VehicleBody | null
  /** Indices into VEHICLES and PAINTS. */
  playerType: number
  playerPaint: number
  headlights: boolean
  /** The player's turn signals: -1 left, 0 off, 1 right, 2 hazards. */
  signal: number
  /** The traffic pool; draw the active ones. */
  traffic: TrafficCar[]
  /** Which parked cars the traffic has taken up; the rest are drawn from the tiles. Null draws none from the tiles. */
  parked: ParkedView | null
  weather: WeatherView
  /** The player's nitro, 0..1 as it fires (eased), for the flames. */
  boost: number
  /** The arcade's live colour, linear RGB — the garage sign, pad and beacons only. */
  accent: Float32Array
  /** Garage pads to mark with a beacon: x, y, z (3 each). */
  beacons: Float32Array
  nBeacons: number
  /** Reduced motion: no camera-facing flourishes, no particle storms. */
  calm: boolean
  highContrast: boolean
  /**
   * Set while the camera sits in the driver's seat: the player's car is then
   * drawn last, over the world, with its cabin, steering wheel and dials.
   */
  cockpit: CockpitView | null
}

export interface WorldRenderer {
  /** True after the GL context was lost; the game shows a notice and stops drawing. */
  readonly lost: boolean
  /** Draw calls and triangles of the last frame, for tuning. */
  readonly draws: number
  readonly tris: number
  /** Sets the canvas backing size from its CSS size and a pixel ratio. */
  resize(cssW: number, cssH: number, dpr: number): void
  /** Index into QUALITY. */
  setQuality(q: number): void
  /** True once the renderer draws trees and bushes as impostor cards: tiles need not carry their built shapes. */
  readonly cards: boolean
  /** Uploads a tile, replacing any tile already at its place. */
  addChunk(d: ChunkData): void
  /** Takes the far land beyond the tiles (engine/horizon.ts), replacing any before it. */
  setHorizon(h: HorizonData): void
  /** Forgets the far land (a new world). */
  clearHorizon(): void
  dropChunk(cx: number, cz: number): void
  /** Detail level of the tile loaded at (cx, cz), or -1. */
  chunkLod(cx: number, cz: number): number
  /** Builds the GPU meshes of a vehicle ahead of its first frame. */
  prepareCar(type: number): void
  render(v: FrameView): void
  /** Adds one particle. `mat` is the surface (M_*) for FX_DUST, else unused. */
  emit(kind: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, mat: number): void
  /**
   * Lays rubber under one wheel (0..3). Call every frame the wheel slides on
   * a hard surface with strength 0..1; call with 0 to end that mark.
   */
  skid(wheel: number, x: number, y: number, z: number, strength: number, width: number): void
  /** Drops all particles and skid marks — after a teleport. */
  clearEffects(): void
  dispose(): void
}

/* ====================================================================== */
/* Options, input and HUD (ui.tsx, input.ts)                              */
/* ====================================================================== */

/** The player's own choices, kept in the save. */
export interface GameOptions {
  units: 'kmh' | 'mph'
  /** 0 chase, 1 far chase, 2 bonnet, 3 cockpit (the driver's seat). */
  camera: number
  /** How busy the roads are, 0..100: 0 empty, about 60 an ordinary day, 100 rush hour. */
  traffic: number
  /** Share of the kerbside parking places with a car in them, 0..100. */
  parked: number
  /** The sun follows the clock, or is held at one time of day. */
  clock: 'cycle' | 'day' | 'sunset' | 'night'
  /** -1 picks for the device; otherwise an index into QUALITY. */
  quality: number
  /** Traffic keeps to the left. */
  leftHand: boolean
  /** How forgiving the cars are: 0 easy (more grip, a firm helping hand), 1 sporty, 2 real (the bare tyres, light help). */
  feel: number
  /** How quickly the steering answers: 0 gentle, 1 normal, 2 quick. */
  steer: number
  /** Width of the view: 0 narrow, 1 normal, 2 wide. */
  view: number
  /** Whether the steering wheel is drawn from the driver's seat. */
  wheel: boolean
  /** The little map: 0 turns with the car, 1 north up, 2 hidden. */
  map: number
  /** How fast the clock runs: 0 long days, 1 normal, 2 short days. */
  pace: number
  /** The weather: left to change by itself, or held. */
  weather: WeatherKind
  /** What the big map shows: LAYER_* bits (minimap.ts). */
  layers: number
  /** Nitro on the cars that have it (supercars and ultra cars). */
  nitro: boolean
  /** Steering by tilting a phone or tablet. */
  tilt: boolean
  /** How far the device must tilt for full lock: 0 a long way .. 100 a little. */
  tiltSens: number
  /** How fast traffic cruises on the open road, km/h; 0 keeps to each road's own limit. From 200 up the ultra cars take to the motorways. */
  tspeed: number
  /** The on-screen controls on a phone or tablet (touchpad.tsx); 'tilt' goes with tilt on. */
  pad: PadLayout
  /** The hand that steers: the steering sits on that side of the screen, the pedals on the other. */
  hand: 'left' | 'right'
  /** Size of the on-screen controls, 0..100 (50 as drawn). */
  padSize: number
  /** How solid the on-screen controls are, 0..100. */
  padAlpha: number
  /** On a touch screen the car drives on by itself; the brake slows it and backs it up. */
  autoGas: boolean
}

/** The touch layouts (touchpad.tsx). */
export type PadLayout = 'pedals' | 'arrows' | 'wheel' | 'stick' | 'thumb' | 'drag' | 'sides' | 'tilt'
export const PAD_LAYOUTS: PadLayout[] = ['pedals', 'arrows', 'wheel', 'stick', 'thumb', 'drag', 'sides', 'tilt']

export type WeatherKind = 'change' | 'clear' | 'cloudy' | 'rain' | 'heavy' | 'storm' | 'fog'

/** The weather of the moment (engine/weather.ts), all 0..1. */
export interface WeatherView {
  cloud: number
  /** How hard it is raining. */
  rain: number
  fog: number
  /** How wet the roads are; lags the rain, and dries slowly. */
  wet: number
  /** A lightning flash, fading. */
  flash: number
  name: string
}

export const DEFAULT_OPTIONS: GameOptions = {
  units: 'kmh', camera: 0, traffic: 50, parked: 25, clock: 'cycle', quality: -1, leftHand: false, feel: 0, steer: 1, view: 1, wheel: true, map: 1, pace: 1, weather: 'change', layers: 7, nitro: true, tilt: false, tiltSens: 50, tspeed: 0,
  pad: 'arrows', hand: 'right', padSize: 50, padAlpha: 80, autoGas: false,
}

/** Things the HUD's buttons ask the game to do. */
export type UiAction = 'camera' | 'menu' | 'map' | 'reset' | 'lights' | 'garage' | 'horn-down' | 'horn-up'

export interface Toast {
  id: number
  text: string
  tone: 'info' | 'good' | 'warn'
}

/** What the game reads from the controls each frame (input.ts implements it as `Input`). */
export interface InputSource {
  /** The merged driving controls, refreshed by poll(). */
  readonly drive: DriveInput
  /** True while the horn is held. */
  horn: boolean
  /** Camera look-around from a drag or the right stick, rad; eases back by itself. */
  lookYaw: number
  lookPitch: number
  /** What the player last used — the HUD shows touch controls or key hints to match. */
  device: 'keys' | 'touch' | 'pad'
  /** Call once a frame before reading `drive`. */
  poll(dt: number): void
  /** The P_* presses since the last call, as bits; reading clears them. */
  takePresses(): number
  /** Lets go of everything — on pause, blur and when a panel opens. */
  release(): void
}

/** The HUD's per-frame face: plain DOM writes, never a React render. */
export interface HudHandle {
  /** Speed in the player's unit, engine speed 0..1, gear (-1 R, 0 N, 1..). */
  frame(speed: number, rpm01: number, gear: number): void
  setPlace(line: string): void
  setClock(line: string): void
  /** In the driver's seat the dashboard shows the speed, so the HUD's own readout steps back (where there is room to read the dials). */
  setSeat(on: boolean): void
  /** Shows or hides the little map. */
  setMap(on: boolean): void
  /** The canvas the minimap is drawn on, once mounted. */
  readonly map: HTMLCanvasElement | null
  /** The way to the waypoint ("1.2 km north"), or empty when there is none. */
  setPin(line: string): void
  /** How far tilt steering is turned, -1..1, or null when it is off. */
  setTilt(v: number | null): void
  /** Nitro left (0..1) and whether it is firing, or null for a car without it. */
  setNitro(level: number | null, firing: boolean): void
}

/** A goal on the list in the menu. */
export interface GoalView {
  id: string
  title: string
  /** What it takes, in plain words. */
  detail: string
  /** 0..1 */
  progress: number
  done: boolean
  /** What finishing it gives, if anything. */
  reward: string
}

/** A place the player has found, for the map and fast travel. */
export interface PlaceView {
  name: string
  kind: string
  /** Metres from the player. */
  distance: number
  hasGarage: boolean
  /** Node coordinates, to travel there. */
  i: number
  j: number
}

/* ====================================================================== */
/* Sound (audio.ts)                                                       */
/* ====================================================================== */

/** What makes one engine sound unlike another. */
export interface EngineVoice {
  cyl: number
  idle: number
  redline: number
  /** kg and kW: heavy, slow-revving engines sound deeper and rougher. */
  mass: number
  power: number
}

export interface AudioFrame {
  /** Engine speed 0..1 between idle and redline. */
  rpm: number
  /** 0..1 */
  throttle: number
  /** |speed|, m/s. */
  speed: number
  /** Worst tyre slide, 0..1, and whether it is on a hard surface (squeal) or a loose one (scrabble). */
  slip: number
  loose: boolean
  /** 0..1 share of the wheels on loose ground — road roar versus gravel. */
  rough: number
  airborne: boolean
  horn: boolean
  siren: boolean
  /** In the driver's seat: the exhaust is dulled behind the bulkhead and the intake is close. */
  inside: boolean
}
