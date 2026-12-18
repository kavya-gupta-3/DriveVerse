/**
 * The traffic: cars that keep to their lane on every road and street near the
 * player, follow the car ahead at a safe gap, slow for bends in good time,
 * change lanes to pass on the motorways and keep to the outer lane after,
 * stop for red lights and at junctions, turn with a signal, and queue behind
 * a player in their way.
 *
 * A car is always on one piece of road: an open road between nodes (kind 0),
 * a straight street inside a node (kind 1), or the short curve across a
 * junction (kind 2).
 *
 * How a car drives, each step:
 * - It plans its speed along the road ahead, as far as it needs to stop
 *   comfortably: every bend asks for a speed its lateral grip allows, the end
 *   of the open road for the town pace of the streets beyond, a junction for
 *   its turning speed. It brakes as soon as any of them needs it, as gently as
 *   it can, so a car at 300 km/h starts easing off a long way before a bend.
 * - It follows the car ahead with the Intelligent Driver Model. On its own piece
 *   of road the car ahead is found by distance along the road and lane, not by
 *   a straight line from its bonnet, so a leader round a bend is never missed
 *   and a car in the next lane is never taken for one.
 * - On roads with more than one lane each way it changes lane by the MOBIL rule
 *   (only when it gains, only when the car it cuts in front of need not brake
 *   hard), glides across in three or four seconds with its indicator on, and
 *   returns to the outer lane once it has passed.
 * - Its acceleration changes no faster than a driver's foot moves (unless it
 *   must stop for something), so speed changes are smooth.
 * - It lets the player by on a road with one lane each way: with the player
 *   close behind for a moment, or at the sound of the player's horn, it eases
 *   toward the verge and slows. It glides over gently, only as it rolls along
 *   (a lorry or a bus slower still), so its nose never jerks round. On a road
 *   with more lanes the player can pass in another, so there only the horn
 *   asks a car to move over, a whole lane. A police car's siren asks every car
 *   ahead going the same way.
 * - It gets round a hold-up: something standing in its lane (the player, a
 *   knocked car, cars stopped behind them) is passed on the other side of a
 *   one-lane road once that side is clear far enough ahead, or by changing lane
 *   where there are more. A knocked car that comes to rest by a road drives on.
 * New cars are set down evenly along the roads round the player (by length, so
 * the open road gets its share, not only the towns), out of the player's
 * sight: behind or beside, or ahead beyond FADE_D; they dissolve into view.
 */
import { CELL, N_CITY, CLS_DIRT, CLS_HIGHWAY, CLS_ROAD, CLS_STREET, LANES, LANE_W, N_CROSS, N_VILLAGE, SPEED_LIMIT, SUP_LANES, flyRise, medAt, type Edge, type Ground, type Junction, type Layout, type Street } from './consts'
import type { WorldGen } from './gen'
import { angDiff, hash2, Rng } from './mathx'
import {
  CARBOX_SIZE, EV_HONK, EV_KNOCK, HIT_SIZE, SIG_RED, SIG_YELLOW, TC_DRIVE, TC_KNOCKED, TC_PARKED, TRAFFIC_REACH, parkedKeep, parkedKey, signalState,
  type Colliders, type EventBuf, type PlayerProbe, type TrafficCar, type TrafficWorld,
} from './types'
import { TRAFFIC_PAINTS, VEHICLES } from './vehicles'

/** Lanes each way on a node's street: three where a super highway runs on through. */
function lanesOf(st: Street): number {
  return st.med > 0 ? SUP_LANES : LANES[st.cls]
}

interface Car extends TrafficCar {
  kind: number
  edge: Edge | null
  lay: Layout | null
  st: Street | null
  /** +1 along the road's own direction, -1 against it. */
  dir: number
  /** The lane the car is in or moving to (0 next to the middle of the road). */
  lane: number
  /** Where across the road the car is, in lanes (lane 0's middle is 0), and how fast that changes (lanes/s). */
  lat: number
  latV: number
  /** The sideways motion actually made this step (the glide waits while the car is all but stopped), lanes/s. */
  latE: number
  /** Metres along this piece, and its length. */
  s: number
  len: number
  /* The curve across a junction: start, control, end. */
  ax: number
  az: number
  bx: number
  bz: number
  cx: number
  cz: number
  /** Exit arm chosen at the junction ahead, or -1. */
  out: number
  turn: number
  /** Cleared to enter the junction ahead (or already crossing it). */
  cleared: boolean
  lock: Lock | null
  factor: number
  wait: number
  life: number
  yawRate: number
  key: number
  seen: boolean
  halfLen: number
  halfWid: number
  mass: number
  wheelR: number
  centreZ: number
  hornT: number
  /** The acceleration being applied (it changes at a driver's pace). */
  acc: number
  /** The class of driving: pull, comfortable braking, the time gap kept, the standstill gap, lateral grip used in bends. */
  aMax: number
  bComf: number
  headway: number
  s0: number
  aLat: number
  /** Seconds until the car next weighs a lane change, and since its last one. */
  lcT: number
  lcHold: number
  /** Speed the piece after this one asks for at its start (the town streets beyond the open road). */
  endV: number
  /** A bus or a lorry: slow to pull, slow to stop, and never fast. */
  heavy: boolean
  /** Lanes each way on the piece after this open road (where the road may narrow). */
  lanesEnd: number
  /** The node this open road leads into. */
  endLay: Layout | null
  /** Where in its lane this driver keeps (lanes, + toward the verge): no two drive the same line. */
  wob: number
  /** Seconds the player has been close behind wanting by, and how far over the car has pulled for it (0..1). */
  backT: number
  give: number
  giveV: number
  /** The pull toward the verge actually made this step (none while the car stands), per second. */
  giveE: number
  /** The player sounded the horn at this car: seconds the request lasts, and how long since it was heard. */
  ask: number
  askT: number
  /** Getting round a hold-up by the other side of a one-lane road: 0 not, 1 out and past it, 2 back in. */
  around: number
  /** Metres along this piece where the hold-up's back is, and where this car is clear past it. */
  aroundS0: number
  aroundEnd: number
  /** How far out (m) the car must be before it may come level with the hold-up. */
  aroundW: number
  /** Seconds before it tries again, after calling one off. */
  aroundT: number
  /**
   * Seconds it has waited at the front of a hold-up for the other side to clear (0 when not), and how far it has to
   * go round: drivers coming the other way see it and most stop well short to let it out.
   */
  want: number
  wantPass: number
  /** Out round a hold-up and at its end, but no room yet to pull back in: it waits out there. */
  outHold: boolean
  /** Seconds this car has stood to let such a one out, on this piece of road (after a while it drives on). */
  politeT: number
  /** Knocked and at rest: seconds so far; and whether it was driving before (a parked car stays put). */
  restT: number
  drove: boolean
  /** Back on the road after a knock: how far its heading still is from the road's (it eases out as it drives off). */
  yawOff: number
  /** The way the road runs at the car, in its direction of travel (unit; its nose may point off it, changing lane). */
  rdx: number
  rdz: number
  /** Let go in sight (nowhere to drive on): it fades out where it stands, then is gone. */
  leaving: boolean
}

/** Somewhere on the roads near the player a car may be set down: a piece of road and the places along it in reach. */
interface Spot {
  edge: Edge | null
  lay: Layout | null
  st: Street | null
  /** Metres along the piece (from its start: the edge's first sample, or the street's end a). */
  at: Float32Array
  n: number
  /** Its share of the traffic: places times lanes, weighted by the kind of road. */
  w: number
}

/** Who is using a junction: one street at a time, or one crossing turn alone. */
interface Lock {
  n: number
  axis: number
  excl: boolean
}

/** A piece of road a car will drive next, and how far ahead of it its start lies. */
interface Hop {
  kind: number
  edge: Edge | null
  st: Street | null
  dir: number
  /** Metres from the car to where this piece starts (along the way it will drive). */
  at: number
  lanes: number
}

/** What a car finds ahead of it, or in a lane beside it. */
interface Near {
  /** Clear metres to the thing ahead (bumper to bumper), or Infinity. */
  gap: number
  /** Its speed along our way. */
  v: number
  /** The car ahead, or null (none, or the player). */
  car: Car | null
  player: boolean
}

const POOL = 208
/** The small cars that park at the kerb, in a fixed order: a parked car's seed picks one (parkedType). */
const PARK_TYPES: number[] = []
VEHICLES.forEach((v, i) => {
  if (v.traffic >= 2 && v.len < 5) PARK_TYPES.push(i)
})

/** The vehicle a parked car with this seed is. */
export function parkedType(seed: number): number {
  return PARK_TYPES[seed % PARK_TYPES.length]
}
const MOVING = 160
/** Cars live within this distance of the player; new ones are set down inside it. */
const POP_R = 690
/** In sight ahead, new cars are set down no nearer than this (and dissolve in). */
const FADE_D = 220
/** How far over a car pulls to let the player by, in lanes. */
const GIVE_L = 0.24
const G: Ground = { h: 0, mat: 0, road: false }

const clamp = (v: number, a: number, b: number): number => (v < a ? a : v > b ? b : v)

export class Traffic implements TrafficWorld {
  readonly cars: Car[] = []
  density = 1
  max: number
  private gen: WorldGen
  private side: number
  readonly left: boolean
  parkedShare = 1
  private rng: Rng
  private locks = new Map<number, Lock>()
  private parked = new Map<number, number>()
  private knockedSlots = new Set<number>()
  /** The widest half-width in the hold-up last measured by passLength(). */
  private passHalfW = 1
  private nextId = 1
  /** Seconds left of filling the roads anew (just started, or the player moved far at once): cars may be set down nearer. */
  private warm = 3
  private lastX = NaN
  private lastZ = NaN
  /** The road pieces near the player, for setting cars down along them (see gather()). */
  private spots: Spot[] = []
  private spotW = 0
  private spotX = NaN
  private spotZ = NaN
  private spotT = 0
  /** The towns' share of where cars are set down (see gather()), and a clock for moving cars out of crowded ones. */
  private streetShare = 0
  private recycleT = 0
  /** How far round the player cars live: the full POP_R in the country, less among a city's many streets. */
  private popR = POP_R
  private pick: number[] = []
  /** The ultra cars, for the motorways when traffic runs fast. */
  private fast: number[] = []
  /** How fast traffic cruises on the open road, km/h; 0 keeps to each road's limit. */
  cruise = 0
  /** Scratch for the searches. */
  private readonly nA: Near = { gap: Infinity, v: 0, car: null, player: false }
  private readonly nB: Near = { gap: Infinity, v: 0, car: null, player: false }
  private readonly nC: Near = { gap: Infinity, v: 0, car: null, player: false }
  private readonly nD: Near = { gap: Infinity, v: 0, car: null, player: false }
  private readonly nE: Near = { gap: Infinity, v: 0, car: null, player: false }
  /** The player on a car's open road this step: metres along it (in the car's direction) and across, or NaN. */
  /** The pieces a car drives next (see route()). */
  private readonly hops: Hop[] = Array.from({ length: 10 }, () => ({ kind: 0, edge: null, st: null, dir: 1, at: 0, lanes: 1 }))
  private pS = NaN
  private pOff = 0
  /** What locate() found. */
  private qS = 0
  private qOff = 0
  /** Each super highway's full-width stretch (see fullOf()). */
  private fulls = new WeakMap<Edge, [number, number]>()
  /** The player's place, kept for the searches. */
  private px = 0
  private pz = 0
  private pv = 0
  private pvx = 0
  private pvz = 0
  private pHalfLen = 2.2
  private pHalfWid = 0.9

  constructor(gen: WorldGen, opts: { leftHand: boolean; max: number; seed: number }) {
    this.gen = gen
    this.left = opts.leftHand
    this.side = opts.leftHand ? -1 : 1
    this.max = opts.max
    this.rng = new Rng(opts.seed)
    for (let i = 0; i < POOL; i++) {
      this.cars.push({
        active: false, id: 0, mode: TC_DRIVE, type: 0, paint: 0, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, roll: 0, speed: 0, vx: 0, vz: 0,
        steer: 0, spin: 0, braking: false, signal: 0, hazard: false, honk: 0,
        kind: 0, edge: null, lay: null, st: null, dir: 1, lane: 0, lat: 0, latV: 0, latE: 0, s: 0, len: 1, ax: 0, az: 0, bx: 0, bz: 0, cx: 0, cz: 0,
        out: -1, turn: 0, cleared: false, lock: null, factor: 1, wait: 0, life: 0, yawRate: 0, key: 0, seen: false,
        halfLen: 2.2, halfWid: 0.9, mass: 1400, wheelR: 0.33, centreZ: 0, hornT: 0,
        acc: 0, aMax: 2, bComf: 2.5, headway: 1.3, s0: 2.2, aLat: 3, lcT: 1, lcHold: 0, endV: 16, heavy: false, lanesEnd: 1, endLay: null,
        fade: 1, wob: 0, backT: 0, give: 0, giveV: 0, leaving: false,
        giveE: 0, ask: 0, askT: 0, around: 0, aroundS0: 0, aroundEnd: 0, aroundW: 2, aroundT: 0, want: 0, wantPass: 0, outHold: false, politeT: 0, restT: 0, drove: false, yawOff: 0, rdx: 0, rdz: -1,
      })
    }
    // A weighted list of what turns up on the road, and the small cars that park at the kerb.
    VEHICLES.forEach((v, i) => {
      for (let q = 0; q < Math.round(v.traffic * 2); q++) this.pick.push(i)
      if (v.ultra) this.fast.push(i)
    })
  }

  /** Whether traffic runs fast (the chosen cruise is 150 km/h or more): on the open road it drives like it. */
  private get quick(): boolean {
    return this.cruise >= 150
  }

  /** The open-road speed for a road class: the chosen cruise (main roads no faster than 260 km/h), or the road's limit. */
  private openSpeed(cls: number): number {
    if (this.cruise > 0 && cls !== CLS_DIRT) return (cls === CLS_ROAD ? Math.min(this.cruise, 260) : this.cruise) / 3.6
    return SPEED_LIMIT[cls]
  }

  /**
   * The speed a car may keep through a node's street (and over the junction at its end, going straight on): the
   * open-road speed where the road only crosses a country crossroads or passes a village with the right of way and
   * no lights; otherwise a town pace (a four-lane avenue is not a motorway).
   */
  private streetSpeed(L: Layout, st: Street, dir: number): number {
    const town = Math.min(SPEED_LIMIT[st.cls], 16)
    const nk = L.info.kind
    if (nk !== N_CROSS && nk !== N_VILLAGE) return town
    if (st.cls !== CLS_HIGHWAY && st.cls !== CLS_ROAD) return town
    const jn = dir > 0 ? st.jb : st.ja
    if (jn >= 0) {
      const j = L.junctions[jn]
      if (j.signal || j.prio === 0 || (j.prio === 1) !== (st.axis === 1)) return town
    }
    const open = this.openSpeed(st.cls)
    return nk === N_CROSS ? open : Math.min(open, 25)
  }

  /** Whether the player is in a node's square (or at its edge): through traffic then keeps to a town pace there. */
  private playerIn(L: Layout | null): boolean {
    if (!L) return false
    const nd = L.info
    return Math.abs(this.px - nd.x) < nd.R + 8 && Math.abs(this.pz - nd.z) < nd.R + 8
  }

  /** The speed a car would like on its road, m/s: the road's own limit, or on the open road the chosen cruise. */
  private limit(c: Car): number {
    let v: number
    if (c.kind === 0) v = this.openSpeed(c.edge ? c.edge.cls : 1)
    else if (c.st && c.lay && c.turn === 0 && !this.playerIn(c.lay)) v = this.streetSpeed(c.lay, c.st, c.dir)
    else v = Math.min(SPEED_LIMIT[c.st ? c.st.cls : 1], 16)
    // Letting the player by: easing off (more for the horn).
    if (c.give > 0) v *= 1 - (c.ask > 0 ? 0.42 : 0.28) * c.give
    // Round a hold-up on the wrong side of the road: carefully.
    if (c.around > 0) v = Math.min(v, c.heavy ? 6.5 : 9)
    // Buses and lorries keep to about 90 km/h whatever the others do (110 when the traffic runs fast).
    return c.heavy ? Math.min(v, this.quick ? 30 : 25) : v
  }

  /** Sets a car's way of driving from what it is and where: heavy vehicles are slow to pull and to stop; fast traffic is quick in everything. */
  /** On the open road, or a motorway's run through a town, when traffic runs fast: driven like it. */
  private fastHere(c: Car): boolean {
    return this.quick && (c.kind === 0 || (c.st !== null && c.st.cls === CLS_HIGHWAY))
  }

  private tune(c: Car): void {
    const v = VEHICLES[c.type]
    const heavy = c.heavy
    if (this.fastHere(c)) {
      // Even fast traffic brakes and corners within what a good road car can; the ultra cars a little more.
      c.aMax = heavy ? 2.2 : v.ultra ? 6.5 : 4.6
      c.bComf = heavy ? 3 : v.ultra ? 5.5 : 4.5
      c.headway = 1.1
      c.s0 = 3
      c.aLat = heavy ? 3.2 : v.ultra ? 10 : 7.5
    } else {
      c.aMax = heavy ? 1.1 : 2.0
      c.bComf = heavy ? 2 : 2.6
      c.headway = heavy ? 1.6 : 1.3
      c.s0 = 2.2
      c.aLat = heavy ? 2.2 : 3.2
    }
  }

  reset(): void {
    for (const c of this.cars) this.retire(c)
    this.locks.clear()
    this.parked.clear()
    this.warm = 3
    this.spotX = NaN
  }

  private retire(c: Car): void {
    if (c.lock) {
      c.lock.n = Math.max(0, c.lock.n - 1)
      c.lock = null
    }
    if (c.active && c.mode === TC_PARKED) this.parked.delete(c.key)
    c.active = false
    c.leaving = false
  }

  /** Lets a car go where the player may see it: it fades out where it stands first. */
  private vanish(c: Car): void {
    if (c.lock) {
      c.lock.n = Math.max(0, c.lock.n - 1)
      c.lock = null
    }
    c.leaving = true
    c.braking = true
  }

  private dress(c: Car, type: number, paint: number): void {
    const v = VEHICLES[type]
    c.type = type
    c.paint = v.livery === 'none' ? paint : v.paint
    c.halfLen = v.len / 2
    c.halfWid = v.wid / 2
    c.mass = v.mass
    c.wheelR = v.wheelR
    c.centreZ = v.len / 2 - v.wheelbase / 2 - v.frontOver
    c.heavy = v.style === 'bus' || v.style === 'truck'
    c.id = this.nextId++
    c.active = true
    c.pitch = 0
    c.roll = 0
    c.steer = 0
    c.braking = false
    c.signal = 0
    c.hazard = false
    c.honk = 0
    c.hornT = 0
    c.wait = 0
    c.life = 0
    c.yawRate = 0
    c.out = -1
    c.turn = 0
    c.cleared = false
    c.lock = null
    c.acc = 0
    c.latV = 0
    c.latE = 0
    c.lcT = 0.5 + this.rng.next()
    c.lcHold = 0
    c.fade = 0
    c.leaving = false
    c.backT = 0
    c.give = 0
    c.giveV = 0
    c.giveE = 0
    c.ask = 0
    c.askT = 0
    c.around = 0
    c.aroundT = 0
    c.want = 0
    c.outHold = false
    c.politeT = 0
    c.restT = 0
    c.drove = false
    c.yawOff = 0
    // Most keep a little to the verge side of their lane's middle, a few nearer the line.
    c.wob = (this.rng.next() - 0.3) * 0.13
  }

  /* ================================================================== */
  /* Where a car is                                                     */
  /* ================================================================== */

  /** Sets a car's place and heading from its piece of road, its distance along it and where across it it is. */
  private place(c: Car): void {
    if (c.kind === 0 && c.edge) {
      const e = c.edge
      const sp = c.dir > 0 ? c.s : c.len - c.s
      let k = Math.floor(sp / e.step)
      k = k < 0 ? 0 : k > e.n - 2 ? e.n - 2 : k
      const t = sp / e.step - k
      // The heading turns smoothly along the road (the stored tangents, blended), not in steps from one sample to the next.
      let tx = e.tx[k] + (e.tx[k + 1] - e.tx[k]) * t
      let tz = e.tz[k] + (e.tz[k + 1] - e.tz[k]) * t
      const l = Math.hypot(tx, tz) || 1
      tx = (tx / l) * c.dir
      tz = (tz / l) * c.dir
      const w = LANE_W[e.cls] * this.gen.roadScale
      // (beside the median, on a super highway)
      const off = this.side * (medAt(e, k, t) + (c.lat + 0.5 + c.wob + GIVE_L * c.give) * w)
      c.x = e.px[k] + (e.px[k + 1] - e.px[k]) * t - tz * off
      c.z = e.pz[k] + (e.pz[k + 1] - e.pz[k]) * t + tx * off
      c.y = e.ph[k] + (e.ph[k + 1] - e.ph[k]) * t
      // The heading follows the way the car is really going: along the road, and across it while changing lane.
      const vf = Math.max(c.speed, 1)
      const across = this.across(c, (c.latE + GIVE_L * c.giveE) * w, vf)
      c.yaw = Math.atan2(-(tx * vf - tz * across), -(tz * vf + tx * across)) + c.yawOff
      c.rdx = tx
      c.rdz = tz
      c.pitch = Math.atan2((e.ph[k + 1] - e.ph[k]) * c.dir, e.step)
    } else if (c.kind === 1 && c.st && c.lay) {
      const st = c.st
      const nd = c.lay.info
      const along = c.dir > 0 ? st.a + c.s : st.b - c.s
      const w = LANE_W[st.cls] * this.gen.roadScale
      // (beside the median, where a super highway runs on through the node)
      const off = this.side * (st.med + (c.lat + 0.5 + c.wob + GIVE_L * 0.75 * c.give) * w)
      const vf = Math.max(c.speed, 1)
      const across = this.across(c, (c.latE + GIVE_L * 0.75 * c.giveE) * w, vf)
      if (st.axis === 0) {
        c.x = nd.x + along
        c.z = nd.z + st.c + c.dir * off
        c.yaw = Math.atan2(-c.dir * vf, -c.dir * across) + c.yawOff
        c.rdx = c.dir
        c.rdz = 0
      } else {
        c.x = nd.x + st.c - c.dir * off
        c.z = nd.z + along
        c.yaw = Math.atan2(c.dir * across, -c.dir * vf) + c.yawOff
        c.rdx = 0
        c.rdz = c.dir
      }
      c.y = nd.h
      c.pitch = 0
      if (st.fly > 0) {
        // Up and over the flyover, nose up on the way up.
        const r0 = flyRise(st, along)
        c.y = nd.h + r0
        c.pitch = Math.atan((flyRise(st, along + c.dir) - r0))
      }
    } else if (c.lay) {
      const t = c.s / c.len
      const m = 1 - t
      c.x = m * m * c.ax + 2 * m * t * c.bx + t * t * c.cx
      c.z = m * m * c.az + 2 * m * t * c.bz + t * t * c.cz
      const dx = 2 * m * (c.bx - c.ax) + 2 * t * (c.cx - c.bx)
      const dz = 2 * m * (c.bz - c.az) + 2 * t * (c.cz - c.bz)
      if (dx * dx + dz * dz > 1e-6) {
        c.yaw = Math.atan2(-dx, -dz) + c.yawOff
        const l = Math.hypot(dx, dz)
        c.rdx = dx / l
        c.rdz = dz / l
      }
      c.y = c.lay.info.h
      c.pitch = 0
    }
  }

  /** The street of a node that runs out through one of its arms. */
  private armStreet(L: Layout, arm: number): Street | null {
    for (const s of L.streets) if (s.arm === arm) return s
    return null
  }

  /** Whether driving on along a street (in `dir`) past its far end leads nowhere a car may go (a dirt track, the edge of the world). */
  private deadEnd(L: Layout, st: Street, dir: number): boolean {
    const jn = dir > 0 ? st.jb : st.ja
    if (jn >= 0) return false
    if (st.seam >= 0) return false
    const nd = L.info
    const e = st.axis === 0 ? this.gen.edge(dir > 0 ? nd.i : nd.i - 1, nd.j, 0) : this.gen.edge(nd.i, dir > 0 ? nd.j : nd.j - 1, 1)
    return !e || e.cls === CLS_DIRT
  }

  /**
   * A car's sideways speed (m/s, signed for the side traffic keeps to) as its heading shows it: never angled more
   * than a driver would at this speed, a lorry or a bus less, so a long body does not swing round its middle.
   */
  private across(c: Car, a: number, vf: number): number {
    const lim = vf * (c.heavy ? 0.14 : 0.27)
    return this.side * (a > lim ? lim : a < -lim ? -lim : a)
  }

  private onStreet(c: Car, L: Layout, st: Street, dir: number, s: number): void {
    c.kind = 1
    c.lay = L
    c.st = st
    c.edge = null
    c.dir = dir
    c.len = st.b - st.a
    c.s = s
    const n = lanesOf(st)
    if (c.lane >= n) c.lane = n - 1
    c.out = -1
    c.turn = 0
    c.cleared = false
    c.signal = 0
    this.tune(c)
  }

  private onEdge(c: Car, e: Edge, dir: number, s: number): void {
    c.kind = 0
    c.edge = e
    c.lay = null
    c.st = null
    c.dir = dir
    c.len = e.len
    c.s = s
    // (a super highway that comes in at full width from a node it runs through has its third lane from the start)
    const n0 = e.sw && e.sw[dir > 0 ? 0 : e.n - 1] >= 0.75 ? SUP_LANES : LANES[e.cls]
    if (c.lane >= n0) c.lane = n0 - 1
    c.out = -1
    c.cleared = false
    c.signal = 0
    // The node at the far end: its streets are driven at a town pace, and its arm may be a narrower street.
    const ni = dir > 0 ? (e.dir === 0 ? e.i + 1 : e.i) : e.i
    const nj = dir > 0 ? (e.dir === 0 ? e.j : e.j + 1) : e.j
    const arm = e.dir === 0 ? (dir > 0 ? 3 : 1) : dir > 0 ? 0 : 2
    const L = this.gen.layout(ni, nj)
    const st = this.armStreet(L, arm)
    c.endV = st ? this.streetSpeed(L, st, arm === 3 || arm === 0 ? 1 : -1) : 12
    c.lanesEnd = st ? lanesOf(st) : 1
    c.endLay = L
    this.tune(c)
  }

  /** Moves a car on to its next piece of road. False when it has nowhere to go. */
  private next(c: Car, carry: number): boolean {
    const gen = this.gen
    // (it is planned to end well inside the piece; should a car still be out at its end, it is back in its lane)
    if (c.around !== 0) {
      c.around = 0
      c.lat = c.lane
      c.latV = 0
      c.latE = 0
    }
    c.want = 0
    c.outHold = false
    c.politeT = 0
    if (c.kind === 0 && c.edge) {
      const e = c.edge
      // Which node are we arriving at, and through which of its arms?
      const ni = c.dir > 0 ? (e.dir === 0 ? e.i + 1 : e.i) : e.i
      const nj = c.dir > 0 ? (e.dir === 0 ? e.j : e.j + 1) : e.j
      const arm = e.dir === 0 ? (c.dir > 0 ? 3 : 1) : c.dir > 0 ? 0 : 2
      const L = gen.layout(ni, nj)
      const st = this.armStreet(L, arm)
      if (!st) return false
      this.onStreet(c, L, st, arm === 3 || arm === 0 ? 1 : -1, carry)
      return true
    }
    if (c.kind === 1 && c.st && c.lay) {
      const st = c.st
      const L = c.lay
      const jn = c.dir > 0 ? st.jb : st.ja
      if (jn >= 0) {
        if (!c.cleared || c.out < 0) return true
        // Start across the junction, on a curve from our lane to the exit's.
        const j = L.junctions[jn]
        const exit = L.streets[j.st[c.out]]
        const edir = c.out === 1 || c.out === 2 ? 1 : -1
        c.s = c.len
        this.place(c)
        const sx = c.x
        const sz = c.z
        const inAxis = st.axis
        const lane = c.lane
        const turn = c.turn
        this.onStreet(c, L, exit, edir, 0)
        c.turn = turn
        c.signal = turn
        c.lane = Math.min(lane, lanesOf(exit) - 1)
        c.lat = c.lane
        c.latV = 0
        c.latE = 0
        this.place(c)
        c.ax = sx
        c.az = sz
        c.cx = c.x
        c.cz = c.z
        if (exit.axis === inAxis) {
          c.bx = (sx + c.x) / 2
          c.bz = (sz + c.z) / 2
        } else if (inAxis === 0) {
          c.bx = c.x
          c.bz = sz
        } else {
          c.bx = sx
          c.bz = c.z
        }
        c.kind = 2
        c.len = Math.max(2, (Math.hypot(c.bx - sx, c.bz - sz) + Math.hypot(c.cx - c.bx, c.cz - c.bz) + Math.hypot(c.cx - sx, c.cz - sz)) / 2)
        c.s = Math.min(carry, c.len * 0.5)
        c.cleared = true
        return true
      }
      // The street runs on into the next square of a metropolis: the same line, from that square's edge.
      if (st.seam >= 0) {
        const nd0 = L.info
        const ni = nd0.i + (st.seam === 1 ? 1 : st.seam === 3 ? -1 : 0)
        const nj = nd0.j + (st.seam === 2 ? 1 : st.seam === 0 ? -1 : 0)
        const L2 = gen.layout(ni, nj)
        const back = st.seam === 0 ? 2 : st.seam === 1 ? 3 : st.seam === 2 ? 0 : 1
        for (const s2 of L2.streets) {
          if (s2.seam !== back || s2.axis !== st.axis || Math.abs(s2.c - st.c) > 0.5) continue
          this.onStreet(c, L2, s2, c.dir, carry)
          return true
        }
        return false
      }
      // The street runs out of the node: carry on along the open road.
      const nd = L.info
      const e = st.axis === 0 ? gen.edge(c.dir > 0 ? nd.i : nd.i - 1, nd.j, 0) : gen.edge(nd.i, c.dir > 0 ? nd.j : nd.j - 1, 1)
      if (!e || e.cls === CLS_DIRT) return false
      this.onEdge(c, e, c.dir, carry)
      return true
    }
    if (c.kind === 2 && c.st && c.lay) {
      // The junction stays ours until the tail is out of it (see drive()).
      c.kind = 1
      c.len = c.st.b - c.st.a
      c.s = carry
      c.cleared = false
      c.out = -1
      c.turn = 0
      c.signal = 0
      return true
    }
    return false
  }

  /* ================================================================== */
  /* One step                                                           */
  /* ================================================================== */

  step(dt: number, time: number, p: PlayerProbe, _statics: Colliders | null, ev: EventBuf): void {
    if (dt <= 0) return
    const cars = this.cars
    this.px = p.x
    this.pz = p.z
    this.pv = p.speed
    this.pvx = p.vx
    this.pvz = p.vz
    this.pHalfLen = p.halfLen
    this.pHalfWid = p.halfWid
    const fx = -Math.sin(p.yaw)
    const fz = -Math.cos(p.yaw)
    // A jump (a warp, a new start): the roads round the new place are filled anew.
    if (!(Math.abs(p.x - this.lastX) < 120 && Math.abs(p.z - this.lastZ) < 120)) this.warm = Math.max(this.warm, 2.5)
    this.lastX = p.x
    this.lastZ = p.z
    if (this.warm > 0) this.warm -= dt
    let moving = 0
    // The player's horn: the car just ahead in the player's way is asked to let the player by.
    if (p.horn) this.hear(p, fx, fz)
    for (let i = 0; i < POOL; i++) {
      const c = cars[i]
      if (!c.active) continue
      const dx = c.x - p.x
      const dz = c.z - p.z
      const far = dx * dx + dz * dz
      if (c.honk > 0) c.honk -= dt
      if (c.mode === TC_PARKED) continue
      if (c.leaving) {
        // Rolls on, braking gently, as it dissolves.
        c.fade -= dt / 0.7
        if (c.fade <= 0) {
          this.retire(c)
          continue
        }
        c.acc = -Math.min(c.speed / dt, 5)
        c.speed = Math.max(0, c.speed + c.acc * dt)
        c.vx = -Math.sin(c.yaw) * c.speed
        c.vz = -Math.cos(c.yaw) * c.speed
        c.x += c.vx * dt
        c.z += c.vz * dt
        continue
      }
      if (c.fade < 1) c.fade = Math.min(1, c.fade + dt / 1.1)
      if (c.mode === TC_KNOCKED) {
        this.slide(c, dt)
        // A driver knocked off their line gathers themselves once the car is still, then drives on from the road it is by.
        if (c.drove && Math.hypot(c.vx, c.vz) < 0.3 && Math.abs(c.yawRate) < 0.25) c.restT += dt
        else if (c.restT > 0) c.restT = 0
        else c.restT += dt
        if (c.restT > 2.2 + (c.id % 7) * 0.25 && this.rejoin(c)) {
          moving++
          continue
        }
        if (c.life > 45 || (c.life > 5 && far > 4900 && Math.abs(c.speed) < 0.5)) this.retire(c)
        continue
      }
      moving++
      // Let go of cars only where the player cannot see them go: beyond where they live and out of sight, beyond
      // where traffic is drawn at all, or well behind.
      const d = Math.sqrt(far)
      const behind = dx * fx + dz * fz < -0.2 * d
      const sight = dx * fx + dz * fz > 0.25 * d
      const out = this.popR + 40
      if ((d > out && !sight) || d > Math.max(out, TRAFFIC_REACH + 30) || (d > 520 && behind) || (c.wait > 30 && d > 120 && behind)) {
        this.retire(c)
        continue
      }
      this.drive(c, dt, time, ev)
    }
    // Keep the roads round the player as busy as asked: a few tries a step (many while filling anew).
    const want = Math.min(MOVING, Math.round(this.max * this.density))
    // Cars held at a town's junctions linger while those on the open road drive off and are let go, so towns fill
    // up over time: now and then, one out of sight in a town that has more than its share is let go to be set down anew.
    this.recycleT -= dt
    if (moving >= want - 1 && this.recycleT <= 0 && moving > 0) {
      this.recycleT = 0.35
      let inTown = 0
      for (let i = 0; i < MOVING; i++) if (cars[i].active && cars[i].mode === TC_DRIVE && cars[i].kind !== 0) inTown++
      if (inTown / moving > this.streetShare + 0.06) {
        for (let q = 0; q < 6; q++) {
          const c = cars[this.rng.int(MOVING)]
          if (!c.active || c.mode !== TC_DRIVE || c.kind === 0 || c.leaving) continue
          const dx = c.x - p.x
          const dz = c.z - p.z
          const d = Math.hypot(dx, dz)
          if (d < 140 || dx * fx + dz * fz > -0.1 * d) continue
          this.retire(c)
          moving--
          break
        }
      }
    }
    if (moving < want) {
      this.spotT -= dt
      if (this.spotT <= 0 || !(Math.abs(p.x - this.spotX) < 110 && Math.abs(p.z - this.spotZ) < 110)) this.gather(p.x, p.z)
      const tries = this.warm > 0 ? 24 : moving < want * 0.85 ? 10 : 4
      for (let q = 0; q < tries && moving < want; q++) if (this.spawn(p, fx, fz)) moving++
    }
  }

  /**
   * Acceleration of car `c` at speed `v` wanting `v0`, behind something `gap` metres off going at `vl` and
   * accelerating at `al` (gap Infinity: nothing ahead). The ACC model (Treiber and Kesting): the Intelligent Driver
   * Model, blended with what a driver expects the car ahead to do (constant acceleration), so closing on slower
   * traffic from far off is met with steady, early braking rather than a late, hard one.
   */
  private idm(c: Car, v: number, v0: number, gap: number, vl: number, al = 0): number {
    const A = c.aMax
    const b = c.bComf
    const x = v / Math.max(1, v0)
    // Above the speed wanted (a slower road ahead was planned for): ease down to it, never brake hard for it (IIDM).
    const free = x <= 1 ? A * (1 - x * x * x * x) : -b * (1 - Math.pow(1 / x, (A * 4) / b))
    if (gap >= 1e8) return free
    const s = Math.max(0.3, gap)
    const want = c.s0 + Math.max(0, v * c.headway + (v * (v - vl)) / (2 * Math.sqrt(A * b)))
    const r = want / s
    const aIdm = free - A * r * r
    // Constant-acceleration heuristic: what keeps us clear if the one ahead goes on as it is.
    const ae = Math.min(al, A)
    const dv = v - vl
    // (The first case is a leader braking to a stop before we reach it; one that is not braking, a standing one
    // included, is the second: we must lose our closing speed within the gap.)
    const aCah = ae < -1e-3 && vl * dv <= -2 * s * ae ? (v * v * ae) / (vl * vl - 2 * s * ae) : ae - (dv > 0 ? (dv * dv) / (2 * s) : 0)
    if (aIdm >= aCah) return aIdm
    return 0.01 * aIdm + 0.99 * (aCah + b * Math.tanh((aIdm - aCah) / b))
  }

  private drive(c: Car, dt: number, time: number, ev: EventBuf): void {
    const v = c.speed
    const v0 = this.limit(c) * c.factor
    let stop = Infinity

    if (c.kind === 1 && c.st && c.lay) {
      const st = c.st
      // The junction just crossed is free again once the tail is out of it.
      if (c.lock && !c.cleared && c.s > c.halfLen * 2 + 3) {
        c.lock.n = Math.max(0, c.lock.n - 1)
        c.lock = null
      }
      const jn = c.dir > 0 ? st.jb : st.ja
      const dEnd = c.len - c.s
      if (jn >= 0) {
        const j = c.lay.junctions[jn]
        // Choose the way out in time to slow for it.
        if (c.out < 0 && dEnd < Math.max(48, (v * v) / (2 * c.bComf) + 24)) this.choose(c, j)
        if (!c.cleared && c.out >= 0) {
          if (this.mayEnter(c, j, dEnd, time)) c.cleared = true
          else stop = dEnd - 0.6
        }
        // Somebody still crossing in front: wait short of the junction.
        if (this.boxBusy(c, j)) stop = Math.min(stop, dEnd - 0.6)
      }
    }

    // The third lane of a super highway ends where the road narrows again: a car still in it that has found no way
    // into the next lane by then slows, just in time, to wait at its end.
    let endD = Infinity
    if (c.kind === 0 && c.edge && c.edge.sw && c.lane >= LANES[c.edge.cls]) {
      const left = this.fullLeft(c)
      if (left > 0) endD = left - 1.5
      // the last few metres as at a stop line, so it really stops
      if (endD < 30) stop = Math.min(stop, endD)
    }

    // Where the player is along this car's open road, for the searches below.
    this.pS = NaN
    if (c.kind === 0 && c.edge) this.findPlayer(c)

    // The car ahead in our lane, and the lanes beside us on a multi-lane road. Getting round a hold-up: in the lane
    // the car is going for, the other side of the road on the way out and past, its own on the way back.
    const ahead = this.nA
    const nLanes = this.lanesHere(c)
    this.ahead(c, c.around === 1 ? -1 : c.around === 2 ? c.lane : c.lat, ahead)
    if (c.aroundT > 0) c.aroundT -= dt
    if (c.around !== 0 || c.speed > 1.5) c.want = 0
    if (c.around === 0) this.tryAround(c, ahead, nLanes)
    else this.keepAround(c, ahead)
    // Behind something standing in the road (not a queue at the lights): stop with room to pull out round it.
    const room = c.around === 0 && this.blocking(c, ahead) > 0 ? (c.heavy ? 6 : 3.5) : 0
    let gapE = Math.max(0.1, ahead.gap - room)
    // Out round a hold-up and level with it: someone coming the other way (slowing for us) is no reason to stop
    // short if there is room to be past and back in before them.
    if (c.around === 1 && c.s + c.halfLen > c.aroundS0 + 1 && (ahead.player || (ahead.car !== null && this.facing(c, ahead.car))) && ahead.gap > c.aroundEnd - c.s + 3) gapE = Infinity
    let target = this.idm(c, v, v0, gapE, ahead.v, ahead.car ? ahead.car.acc : 0)
    // Zip: in the lane beside a super highway's third lane, near where that ends, leave room ahead for a car
    // waiting at its end to come in.
    if (c.kind === 0 && c.edge && c.edge.sw && c.lane === LANES[c.edge.cls] - 1 && Math.abs(c.lat - c.lane) < 0.3) {
      const left = this.fullLeft(c)
      if (left > 0 && left < 170) {
        const z = this.nD
        this.aheadInLane(c, LANES[c.edge.cls], z)
        const w = z.car as Car | null
        if (w && z.gap > 1 && w.lane >= LANES[c.edge.cls] && w.speed < 8 && this.fullLeft(w) < 110) {
          // (a courtesy, never braking harder than comfortably: a car too close to stop for it just goes by)
          target = Math.min(target, Math.max(-c.bComf, this.idm(c, v, v0, z.gap, w.speed)))
        }
      }
    }
    if (stop < 200) {
      const want = 1 + v * 0.9 + (v * v) / (2 * Math.sqrt(c.aMax * 2.6))
      const r = want / Math.max(0.3, stop)
      target = Math.min(target, c.aMax * (1 - r * r))
    }
    // What the road ahead asks for: brake as soon as a bend or the slower road beyond needs it, as gently as it can be done.
    const need = Math.max(this.plan(c, v), endD < Infinity ? (v * v) / (2 * Math.max(0.3, endD)) : 0)
    if (need > c.bComf * 0.55) target = Math.min(target, -need)
    // Coming up to that point: ease off the throttle first, so the change from pulling to braking is gentle.
    else if (need > c.bComf * 0.3 && target > 0) target *= (c.bComf * 0.55 - need) / (c.bComf * 0.25)
    // Pulling out round a hold-up: no nearer its back than the car could stop for, until it is far enough out to clear
    // it; and the same pulling back in behind it, having called it off.
    if ((c.around === 1 && -(c.lat - c.lane) * this.laneW(c) < c.aroundW) || (c.around === 2 && c.s + c.halfLen < c.aroundS0 + 0.5)) {
      const left = c.aroundS0 - (c.s + c.halfLen) - 0.6
      const vCap = Math.sqrt(2 * 2.2 * Math.max(0, left))
      target = Math.min(target, v > vCap ? -2.5 : (vCap - v) * 1.5)
    }
    // Out there with no room yet to pull back in: wait.
    if (c.around === 1 && c.outHold) target = Math.min(target, -Math.min(3, v * 1.5 + 0.2))
    const fast = this.fastHere(c)
    const hard = fast ? -11 : -8
    if (target < hard) target = hard

    // A driver's foot: smooth changes, except when something must be stopped for (sooner, the faster we go).
    const urgent = target < -1.6 * c.bComf && (ahead.gap < 60 + 1.5 * v || Math.min(stop, endD) < 60)
    if (urgent) c.acc = target
    else {
      // Brakes go on at a driver's pace and come off quicker, so no speed is lost once the need has passed.
      const jerk = (fast ? 9 : 5) * dt
      c.acc += clamp(target - c.acc, -jerk, jerk * 2.5)
    }
    let nv = v + c.acc * dt
    if (nv < 0 || (gapE < 0.6 && nv < 0.25) || (Math.min(stop, endD) < 0.15 && nv < 0.5)) {
      nv = 0
      if (c.acc < 0) c.acc = 0
    }
    c.braking = c.acc < -1.0 || nv < 0.3
    c.speed = nv

    if (nv < 0.3) {
      c.wait += dt
      if (ahead.car !== null && ahead.car.want > 0 && this.facing(c, ahead.car)) c.politeT += dt
      if (ahead.player && ahead.gap < 8) {
        c.hornT += dt
        if (c.hornT > 4) {
          c.hornT = -3
          c.honk = 0.6
          ev.push(EV_HONK, c.x, c.y, c.z, 0, 0)
        }
      }
    } else {
      c.wait = 0
      c.hornT = 0
    }

    // The player close behind wanting by, or sounding the horn at us: after a moment, make room (and see limit()).
    const pb = c.kind === 2 ? Infinity : this.playerBehind(c)
    if (pb < 26 + 1.1 * this.pv && this.pv > 2.5 && (this.pv > v - 0.5 || pb < 9)) c.backT += dt
    else c.backT = Math.max(0, c.backT - 2 * dt)
    if (c.ask > 0) {
      c.ask -= dt
      c.askT += dt
    } else c.askT = 0
    // (a moment to hear it and react)
    const asked = c.ask > 0 && c.askT > 0.5
    // One lane each way: toward the verge, easing off. Where there are more the player can pass in another lane;
    // there only the horn moves a car over, a whole lane (lanes()).
    const giveTo = (c.backT > 1.1 || asked) && nLanes === 1 && c.kind !== 2 && c.turn === 0 && c.around === 0 ? 1 : 0
    this.ease(c, giveTo, v, dt)

    // Lanes: weigh a change now and then, and glide toward the lane chosen.
    this.lanes(c, dt, v0)
    // Indicators: out round a hold-up, back in after it, toward the verge letting the player by.
    if (c.around === 1) c.signal = -this.side
    else if (c.around === 2) c.signal = this.side
    else if (giveTo === 1 && c.give > 0.03) c.signal = this.side
    // Back on the road after a knock: the nose comes round to the road's way as the car drives off.
    if (c.yawOff !== 0) {
      c.yawOff *= Math.exp(-(nv * dt) / (c.heavy ? 7 : 4))
      if (Math.abs(c.yawOff) < 0.002) c.yawOff = 0
    }
    if (c.hazard && nv > 6) c.hazard = false

    const prevYaw = c.yaw
    c.s += nv * dt
    let guard = 0
    while (c.s >= c.len && guard++ < 3) {
      const atLine = c.kind === 1 && c.st !== null && (c.dir > 0 ? c.st.jb : c.st.ja) >= 0 && !c.cleared
      if (atLine) {
        c.s = c.len - 0.01
        c.speed = 0
        c.acc = 0
        break
      }
      if (!this.next(c, c.s - c.len)) {
        c.s = c.len - 0.01
        this.vanish(c)
        return
      }
    }
    this.place(c)
    c.vx = -Math.sin(c.yaw) * nv
    c.vz = -Math.cos(c.yaw) * nv
    c.spin += (nv / c.wheelR) * dt
    if (c.spin > 1000) c.spin -= 1000
    const rate = angDiff(c.yaw, prevYaw) / dt
    const steer = nv > 1 ? Math.max(-0.5, Math.min(0.5, (rate * 2.7) / nv)) : 0
    c.steer += (steer - c.steer) * Math.min(1, dt * 8)
  }

  /**
   * How hard the car must brake now (m/s², 0 for not at all) to be at every speed the road ahead asks for by the
   * time it gets there: the bends within its stopping distance, the slower road beyond the end of this one, the
   * turn at the junction ahead.
   */
  private plan(c: Car, v: number): number {
    if (v < 0.5) return 0
    let need = 0
    const ask = (vk: number, d: number): void => {
      if (vk >= v) return
      const r = (v * v - vk * vk) / (2 * Math.max(d, 0.5))
      if (r > need) need = r
    }
    if (c.kind === 0 && c.edge) {
      const e = c.edge
      const sp = c.dir > 0 ? c.s : c.len - c.s
      const horizon = (v * v) / (1.1 * c.bComf) + 40
      const aLat = c.aLat
      const vMin2 = v * v
      const k0 = Math.floor(sp / e.step)
      // Every sample from the one under the car to the horizon; only bends tighter than the car's speed allows matter.
      if (c.dir > 0) {
        const kN = Math.min(e.n - 2, Math.ceil((sp + horizon) / e.step))
        for (let k = Math.max(1, k0); k <= kN; k++) {
          const cv = e.curv[k]
          if (cv * vMin2 <= aLat) continue
          ask(Math.sqrt(aLat / cv), k * e.step - sp - c.halfLen)
        }
      } else {
        const kN = Math.max(1, Math.floor((sp - horizon) / e.step))
        for (let k = Math.min(e.n - 2, k0 + 1); k >= kN; k--) {
          const cv = e.curv[k]
          if (cv * vMin2 <= aLat) continue
          ask(Math.sqrt(aLat / cv), sp - k * e.step - c.halfLen)
        }
      }
      const dEnd = c.len - c.s
      // Into the node: its streets' pace, or a town pace if the player is in it (there is no seeing round a junction in time at speed).
      if (dEnd < horizon) ask(c.endV > 16 && this.playerIn(c.endLay) ? 14 : c.endV, dEnd - 4)
    } else if (c.kind === 1 && c.st && c.lay) {
      const jn = c.dir > 0 ? c.st.jb : c.st.ja
      if (jn >= 0 && c.out >= 0) {
        // Across the junction: a turn at turning speed, straight on at the pace of the street beyond.
        const L = c.lay
        const ex = L.streets[L.junctions[jn].st[c.out]]
        const edir = c.out === 1 || c.out === 2 ? 1 : -1
        const through = c.turn === 0 ? Math.min(this.streetSpeed(L, c.st, c.dir), ex ? this.streetSpeed(L, ex, edir) : 10) : 6.5
        ask(c.turn !== 0 ? 6.5 : through > 16 ? through : 10, c.len - c.s - 1)
      } else if (jn < 0 && c.st.seam < 0) {
        // Out of the node onto the open road: nothing to slow for.
      }
    } else if (c.kind === 2) {
      if (c.turn !== 0) ask(6.5, 0.5)
    }
    return need
  }

  /** Finds the player on a car's open road: metres along it (in the car's direction) and across, into pS and pOff; NaN if not near it. */
  private findPlayer(c: Car): void {
    if (this.locate(c, this.px, this.pz, 420)) {
      this.pS = this.qS
      this.pOff = this.qOff
    }
  }

  /**
   * Where a point is on car `c`'s open road, within `reach` metres of the car: how far along it (as `s` is measured,
   * in the car's direction) into qS, and across it (toward the car's own side, from the median's edge) into qOff.
   * False if it is farther, or off the road.
   */
  private locate(c: Car, x: number, z: number, reach: number): boolean {
    const e = c.edge as Edge
    const dx0 = x - c.x
    const dz0 = z - c.z
    if (dx0 * dx0 + dz0 * dz0 > reach * reach) return false
    const sp = c.dir > 0 ? c.s : c.len - c.s
    const kc = Math.floor(sp / e.step)
    // Look along the road on either side of the car for the sample nearest the point.
    let best = Infinity
    let bk = -1
    const span = Math.ceil((reach + 10) / e.step)
    const lo = Math.max(0, kc - span)
    const hi = Math.min(e.n - 2, kc + span)
    for (let k = lo; k <= hi; k += 2) {
      const dx = x - e.px[k]
      const dz = z - e.pz[k]
      const d = dx * dx + dz * dz
      if (d < best) {
        best = d
        bk = k
      }
    }
    if (bk < 0) return false
    for (let k = Math.max(0, bk - 2); k <= Math.min(e.n - 2, bk + 2); k++) {
      const dx = x - e.px[k]
      const dz = z - e.pz[k]
      const d = dx * dx + dz * dz
      if (d < best) {
        best = d
        bk = k
      }
    }
    // Off the road altogether: not in anyone's lane.
    if (best > 30 * 30) return false
    const tx = e.px[bk + 1] - e.px[bk]
    const tz = e.pz[bk + 1] - e.pz[bk]
    const l = Math.hypot(tx, tz) || 1
    const dx = x - e.px[bk]
    const dz = z - e.pz[bk]
    const along = (dx * tx + dz * tz) / l
    const across = (dx * -tz + dz * tx) / l
    const spP = bk * e.step + along
    this.qS = c.dir > 0 ? spP - sp + c.s : sp - spP + c.s
    this.qOff = across * c.dir * this.side - medAt(e, bk, Math.min(1, Math.max(0, along / l)))
    return true
  }

  /**
   * The next few pieces of road car `c` will drive, as far as they are settled (the way out of a junction is chosen
   * well before it): the same steps as next(), only looked at, not taken. Returns how many are in `this.hops`.
   */
  private route(c: Car, reach: number): number {
    const gen = this.gen
    const hops = this.hops
    let n = 0
    let kind = c.kind
    let edge = c.edge
    let st = c.st
    let lay = c.lay
    let dir = c.dir
    let out = c.out
    let at = c.len - c.s
    const put = (k: number, e: Edge | null, s: Street | null, d: number, len: number): void => {
      const h = hops[n++]
      h.kind = k
      h.edge = e
      h.st = s
      h.dir = d
      h.at = at
      h.lanes = e ? (e.sw ? SUP_LANES : LANES[e.cls]) : s ? lanesOf(s) : 1
      at += len
    }
    if (kind === 2) {
      if (!st || !lay) return 0
      put(1, null, st, dir, st.b - st.a)
      kind = 1
      out = -1
    }
    while (n < hops.length - 1 && at < reach) {
      if (kind === 0 && edge) {
        const ni = dir > 0 ? (edge.dir === 0 ? edge.i + 1 : edge.i) : edge.i
        const nj = dir > 0 ? (edge.dir === 0 ? edge.j : edge.j + 1) : edge.j
        const arm = edge.dir === 0 ? (dir > 0 ? 3 : 1) : dir > 0 ? 0 : 2
        const L = gen.layout(ni, nj)
        const s2 = this.armStreet(L, arm)
        if (!s2) break
        dir = arm === 3 || arm === 0 ? 1 : -1
        put(1, null, s2, dir, s2.b - s2.a)
        kind = 1
        st = s2
        lay = L
        edge = null
        out = -1
        continue
      }
      if (kind !== 1 || !st || !lay) break
      const jn = dir > 0 ? st.jb : st.ja
      if (jn >= 0) {
        const j = lay.junctions[jn]
        // Not chosen yet: a car at speed goes straight on where it can (see choose()).
        if (out < 0 && c.speed > 18) {
          const inArm = st.axis === 0 ? (dir > 0 ? 3 : 1) : dir > 0 ? 0 : 2
          out = (inArm + 2) % 4
        }
        if (out < 0 || j.st[out] < 0) break
        const exit = lay.streets[j.st[out]]
        const edir = out === 1 || out === 2 ? 1 : -1
        // Across the junction: about the distance from the end of this street to the start of the exit.
        const ea = dir > 0 ? st.b : st.a
        const xa = edir > 0 ? exit.a : exit.b
        const p0u = st.axis === 0 ? ea : st.c
        const p0v = st.axis === 0 ? st.c : ea
        const p1u = exit.axis === 0 ? xa : exit.c
        const p1v = exit.axis === 0 ? exit.c : xa
        put(2, null, exit, edir, Math.max(2, Math.hypot(p1u - p0u, p1v - p0v)))
        if (n >= hops.length) break
        put(1, null, exit, edir, exit.b - exit.a)
        st = exit
        dir = edir
        out = -1
        continue
      }
      if (st.seam >= 0) {
        const nd0 = lay.info
        const ni = nd0.i + (st.seam === 1 ? 1 : st.seam === 3 ? -1 : 0)
        const nj = nd0.j + (st.seam === 2 ? 1 : st.seam === 0 ? -1 : 0)
        const L2 = gen.layout(ni, nj)
        const back = st.seam === 0 ? 2 : st.seam === 1 ? 3 : st.seam === 2 ? 0 : 1
        let s2: Street | null = null
        for (const q of L2.streets) if (q.seam === back && q.axis === st.axis && Math.abs(q.c - st.c) <= 0.5) s2 = q
        if (!s2) break
        put(1, null, s2, dir, s2.b - s2.a)
        st = s2
        lay = L2
        continue
      }
      const nd = lay.info
      const e = st.axis === 0 ? gen.edge(dir > 0 ? nd.i : nd.i - 1, nd.j, 0) : gen.edge(nd.i, dir > 0 ? nd.j : nd.j - 1, 1)
      if (!e || e.cls === CLS_DIRT) break
      put(0, e, null, dir, e.len)
      kind = 0
      edge = e
      st = null
      lay = null
    }
    return n
  }

  /**
   * The nearest thing ahead of car `c` in the lane `lat` (lanes across): another car on the same piece by distance
   * along it, one on the next piece or crossing a junction by a short straight look, or the player.
   */
  private ahead(c: Car, lat: number, out: Near): void {
    out.gap = Infinity
    out.v = 0
    out.car = null
    out.player = false
    const cars = this.cars
    const fx = -Math.sin(c.yaw)
    const fz = -Math.cos(c.yaw)
    const dEnd = c.len - c.s
    // A straight look: always as far as the car needs to stop from its speed at a firm brake, with a margin. Past the
    // end of this piece, and round junctions, it sees moving cars only a short way (stopped ones and the player fully).
    const full = Math.max(60, (c.speed * c.speed) / 12 + 2.5 * c.speed)
    const reach = Math.min(full, dEnd + 45)
    // The pieces we drive next, as far as a firm stop needs: cars on them by distance along the way.
    const nh = this.route(c, full)
    const hops = this.hops
    // Out round a hold-up: where our own lane is, toward the middle of the road from us (m).
    const passing = c.around === 1
    const wl = passing ? this.laneW(c) : 0
    const home = (c.lat - c.lane) * wl
    for (let i = 0; i < POOL; i++) {
      const o = cars[i]
      if (o === c || !o.active) continue
      if (o.mode === TC_DRIVE && nh > 0) {
        let h: Hop | null = null
        for (let q = 0; q < nh; q++) {
          const hq = hops[q]
          if (o.kind === hq.kind && o.dir === hq.dir && (hq.kind === 0 ? o.edge === hq.edge : o.st === hq.st)) {
            h = hq
            break
          }
        }
        if (h) {
          const ln = Math.min(lat, h.lanes - 1)
          if (h.kind === 2 || Math.abs(o.lat - ln) < 0.72 || Math.abs(o.lane - ln) < 0.45) {
            const g = h.at + o.s - c.halfLen - o.halfLen
            if (g < out.gap) {
              out.gap = g
              out.v = Math.max(0, o.speed)
              out.car = o
              out.player = false
            }
          }
          continue
        }
      }
      if (c.kind === 2 && o.mode === TC_DRIVE && o.st === c.st && o.dir === c.dir && (o.kind === 1 || o.kind === 2)) {
        // Crossing a junction: whoever is already in the street we are turning into, or nearer its start on another curve.
        const ds = o.kind === 1 ? c.len - c.s + o.s : c.len - c.s - (o.len - o.s)
        if (ds <= 0) continue
        const g = ds - c.halfLen - o.halfLen
        if (g < out.gap) {
          out.gap = g
          out.v = Math.max(0, o.speed)
          out.car = o
          out.player = false
        }
        continue
      }
      if (o.mode === TC_DRIVE && c.kind !== 2 && o.kind === c.kind && o.dir === c.dir && (c.kind === 0 ? o.edge === c.edge : o.st === c.st)) {
        // On our piece: by distance along it, in our lane (or moving into it).
        const ds = o.s - c.s
        // One behind us out round the hold-up we stand in keeps the place it will pull back into: we hold back from it.
        if (ds <= 0 && o.around === 1 && c.around === 0 && c.kind === 0 && Math.abs(o.lane - lat) < 0.45) {
          const g = o.aroundEnd - o.halfLen - 1.5 - c.s - c.halfLen
          if (g > -0.5 && g < out.gap) {
            out.gap = Math.max(0.1, g)
            out.v = 0
            out.car = o
            out.player = false
          }
        }
        if (ds <= 0) continue
        if (Math.abs(o.lat - lat) > 0.72 && Math.abs(o.lane - lat) > 0.45) continue
        const g = ds - c.halfLen - o.halfLen
        if (g < out.gap) {
          out.gap = g
          out.v = Math.max(0, o.speed)
          out.car = o
          out.player = false
        }
        continue
      }
      if (o.mode === TC_DRIVE && c.kind === 0 && o.kind === 0 && o.edge === c.edge && o.dir !== c.dir) {
        // On our piece, coming the other way: measured along the road (round its bends). Only in our way if it is in
        // the lane we drive in (out round a hold-up, its or ours); and one waiting to get round a hold-up on its
        // side: two drivers in three stop well short to let it out, for a while.
        const along = c.len - o.s - c.s
        if (along < 0.5) continue
        const ol = -1 - (o.lat + GIVE_L * o.give)
        if (o.want > 4 && o.want < 40 && c.around === 0 && c.politeT < 10 && c.id % 3 !== 0 && along < 220) {
          // (only if there is room to stop gently that far off; too near already, it drives on by)
          const g = along - c.halfLen - o.halfLen - o.wantPass - 65
          if (g > (c.speed * c.speed) / 6) {
            if (g < out.gap) {
              out.gap = g
              out.v = 0
              out.car = o
              out.player = false
            }
            continue
          }
        }
        if (Math.abs(ol - lat) > 0.72 || along > (o.around === 1 || passing ? 150 : full)) continue
        let g = along - c.halfLen - o.halfLen - Math.max(0, o.speed) * 1.5
        // (one out round a hold-up gets room to finish and pull back in before us)
        if (o.around === 1) g -= Math.max(0, o.aroundEnd - o.s) + 45
        if (g < out.gap) {
          out.gap = g
          out.v = 0
          out.car = o
          out.player = false
        }
        continue
      }
      // Anything else: a short straight look ahead.
      const rx = o.x - c.x
      const rz = o.z - c.z
      const along = rx * fx + rz * fz
      if (along < 0.5) continue
      // (a car out round a hold-up, coming at us, is seen a long way off: we slow for it early; and when we are the
      // one out there, whoever comes the other way is seen as far)
      const near = along <= (Math.abs(o.speed) < 3 ? full : reach)
      const out1 = o.mode === TC_DRIVE && o.around === 1
      if (!near && !((out1 || passing) && o.mode === TC_DRIVE && along <= 150)) continue
      const across = Math.abs(rx * fz - rz * fx)
      if (across > (out1 ? 0.9 * this.laneW(o) : 1.9)) continue
      const cosH = Math.sin(o.yaw) * Math.sin(c.yaw) + Math.cos(o.yaw) * Math.cos(c.yaw)
      const passer = out1 && cosH < -0.3
      if (!near && !(cosH < -0.3)) continue
      if (!passer && across > 1.9) continue
      // Someone coming the other way in the next lane is no obstacle; a car crossing in front is.
      if (o.mode === TC_DRIVE && cosH < -0.3 && c.around !== 1 && o.around !== 1) continue
      // Out round a hold-up: what stands in our own lane is what we are getting past (the creep out keeps us off it).
      if (passing && cosH > -0.3 && Math.abs(this.side * (rx * c.rdz - rz * c.rdx) - home) < 0.6 * wl) continue
      // (crossing cars only near: one coming at us head on counts as far as we look)
      if (o.mode === TC_DRIVE && cosH > -0.3 && cosH < 0.7 && along > 25) continue
      // (one coming at us, on the wrong side or because we are: nearer by the ground it covers while we stop)
      let g = along - c.halfLen - o.halfLen - (cosH < -0.3 ? Math.max(0, -(o.vx * fx + o.vz * fz)) * 1.5 : 0)
      // (and one out round a hold-up gets room to finish and pull back in before us)
      if (passer) g -= Math.max(0, o.aroundEnd - o.s) + 45
      if (g < out.gap) {
        out.gap = g
        out.v = Math.max(0, o.vx * fx + o.vz * fz)
        out.car = o
        out.player = false
      }
    }
    // The player: along the road on the open road, else a straight look.
    if (!Number.isNaN(this.pS)) {
      const ds = this.pS - c.s
      const w = LANE_W[(c.edge as Edge).cls] * this.gen.roadScale
      const mine = (lat + 0.5) * w
      if (ds > 0.5 && Math.abs(this.pOff - mine) < w * 0.5 + this.pHalfWid * 0.8) {
        const g = ds - c.halfLen - this.pHalfLen
        if (g < out.gap) {
          out.gap = g
          out.v = Math.max(0, this.pvx * fx + this.pvz * fz)
          out.car = null
          out.player = true
        }
      }
    } else {
      const rx = this.px - c.x
      const rz = this.pz - c.z
      const along = rx * fx + rz * fz
      const inHome = passing && Math.abs(this.side * (rx * c.rdz - rz * c.rdx) - home) < 0.6 * wl
      if (along > 0.5 && along < full && !inHome) {
        const across = Math.abs(rx * fz - rz * fx)
        if (across < 1.9 + this.pHalfWid * 0.4) {
          const g = along - c.halfLen - this.pHalfLen
          if (g < out.gap) {
            out.gap = g
            out.v = Math.max(0, this.pvx * fx + this.pvz * fz)
            out.car = null
            out.player = true
          }
        }
      }
    }
  }

  /** How far the player is behind car `c` in its own lane (bumper to bumper), or Infinity. */
  private playerBehind(c: Car): number {
    if (c.kind === 0 && c.edge) {
      if (Number.isNaN(this.pS)) return Infinity
      const ds = c.s - this.pS
      const w = LANE_W[c.edge.cls] * this.gen.roadScale
      if (ds <= 0.5 || Math.abs(this.pOff - (c.lat + 0.5) * w) > w * 0.55 + this.pHalfWid) return Infinity
      return ds - c.halfLen - this.pHalfLen
    }
    // On a street: a straight look back.
    const fx = -Math.sin(c.yaw)
    const fz = -Math.cos(c.yaw)
    const rx = this.px - c.x
    const rz = this.pz - c.z
    const back = -(rx * fx + rz * fz)
    if (back < 0.5 || back > 70) return Infinity
    if (Math.abs(rx * fz - rz * fx) > 1.8 + this.pHalfWid * 0.5) return Infinity
    // Going our way.
    if (this.pvx * fx + this.pvz * fz < 1) return Infinity
    return back - c.halfLen - this.pHalfLen
  }

  /** The nearest car behind `c` in lane `lat` on its own piece (to judge whether cutting in front of it is safe). */
  private behind(c: Car, lat: number, out: Near): void {
    out.gap = Infinity
    out.v = 0
    out.car = null
    out.player = false
    for (let i = 0; i < POOL; i++) {
      const o = this.cars[i]
      if (o === c || !o.active || o.mode !== TC_DRIVE || o.kind !== c.kind || o.dir !== c.dir || o.edge !== c.edge || o.st !== c.st || c.kind === 2) continue
      const ds = c.s - o.s
      if (ds <= 0) continue
      if (Math.abs(o.lat - lat) > 0.72 && Math.abs(o.lane - lat) > 0.45) continue
      const g = ds - c.halfLen - o.halfLen
      if (g < out.gap) {
        out.gap = g
        out.v = o.speed
        out.car = o
      }
    }
    this.look(c, lat, -1, 1.9, out)
    if (!Number.isNaN(this.pS) && c.kind === 0 && c.edge) {
      const ds = c.s - this.pS
      const w = LANE_W[c.edge.cls] * this.gen.roadScale
      if (ds > 0.5 && Math.abs(this.pOff - (lat + 0.5) * w) < w * 0.5 + this.pHalfWid * 0.8) {
        const g = ds - c.halfLen - this.pHalfLen
        if (g < out.gap) {
          out.gap = g
          out.v = this.pv
          out.car = null
          out.player = true
        }
      }
    }
  }

  /**
   * Lanes on a road with more than one each way: now and then the car weighs moving one lane over (MOBIL: it must
   * gain, and the car it would cut in front of must not have to brake hard), keeps to the outer lane when it has no
   * reason not to, moves over in good time where the road narrows ahead, and glides across with its indicator on.
   */
  private lanes(c: Car, dt: number, v0: number): void {
    const n = this.lanesHere(c)
    if (c.lane > n - 1) c.lane = n - 1
    c.lcHold += dt
    c.lcT -= dt
    // The player's horn behind a car in an inner lane: move over soon, not when it next suits.
    const yieldOut = c.ask > 0 && c.askT > 0.5 && c.lane < n - 1
    if (yieldOut && c.lcT > 0.3) c.lcT = 0.3
    // A super highway's third lane: how much of it is left, and whether this car is near its end, still in it.
    const base = c.kind === 0 && c.edge ? LANES[c.edge.cls] : n
    const left = this.fullLeft(c)
    const endLane = c.lane >= base && left > 0 && left < 110
    // Held up behind something standing still, or at the end of a lane: keen to get round it, from a standstill too.
    const stuck = (c.wait > 3 && this.nA.gap < 25 && this.nA.v < 0.5) || (endLane && c.speed < 8)
    if (c.kind === 0 && c.edge && n > 1 && c.lcT <= 0 && Math.abs(c.lat - c.lane) < 0.06 && (c.speed > 6 || stuck) && c.lcHold > (yieldOut ? 1.2 : 3)) {
      c.lcT = 0.8 + this.rng.next() * 0.6
      const dEnd = c.len - c.s
      const v = c.speed
      // Near the end of the road, only where the street beyond has fewer lanes: into the ones it has. And on a super
      // highway, out of its third lane well before the road narrows again (never into it when that is near).
      const narrowing = n > base && left < 320
      const mustLane = Math.min(narrowing ? base - 1 : n - 1, dEnd < 320 ? c.lanesEnd - 1 : n - 1)
      const merging = c.lane > mustLane
      // Keener, and readier to slow for it, the less lane is left.
      const keen = merging ? 1.5 + (narrowing ? 3 * Math.max(0, 1 - left / 250) : 0) : 0
      const here = this.idm(c, v, v0, this.nA.gap, this.nA.v)
      let best = 0
      let bestLane = c.lane
      for (let d = -1; d <= 1; d += 2) {
        const l = c.lane + d
        if (l < 0 || l >= n) continue
        if (merging && l !== mustLane && Math.abs(l - mustLane) >= Math.abs(c.lane - mustLane)) continue
        if (l >= base && left < Math.max(480, v * 14)) continue
        const lead = this.nB
        const back = this.nC
        this.aheadInLane(c, l, lead)
        const far = this.nD
        this.ahead(c, l, far)
        if (far.gap < lead.gap) {
          lead.gap = far.gap
          lead.v = far.v
          lead.car = far.car
          lead.player = far.player
        }
        this.behind(c, l, back)
        this.behindFar(c, l, back)
        // Room to move in at all, and not straight into braking behind someone there.
        if (lead.gap < c.s0 + v * 0.9 || back.gap < 3 + back.v * 0.7) continue
        const there = this.idm(c, v, v0, lead.gap, lead.v, lead.car ? lead.car.acc : 0)
        if (there < -c.bComf * (endLane ? 1.2 : 0.45)) continue
        // The car behind in that lane: how hard it would have to brake for us.
        let loss = 0
        if (back.car) {
          const f = back.car
          const fv0 = this.limit(f) * f.factor
          const after = this.idm(f, f.speed, fv0, back.gap, v, c.acc)
          // MOBIL's safety rule: the car behind must not have to brake harder than gently (a little harder for one
          // held up a while behind something standing).
          if (after < -f.bComf * (stuck ? 1 : 0.6)) continue
          const before = this.idm(f, f.speed, fv0, back.gap + c.halfLen * 2 + lead.gap, lead.v)
          loss = before - after
        } else if (back.player) {
          // Never cut in close in front of the player.
          if (back.gap < 12 + this.pv * 0.9) continue
        }
        // Keep to the outer lanes unless passing (lane 0 runs next to the middle of the road); never move in, in
        // front of a player wanting by, and move out for one.
        if (c.backT > 0.7 && d < 0) continue
        const bias = (d > 0 ? 0.16 : -0.16) + (yieldOut && d > 0 ? 1.4 : 0) + (stuck ? 1 : 0)
        const gain = there - here - 0.3 * loss + bias + keen
        if (gain > 0.18 && gain > best) {
          best = gain
          bestLane = l
        }
      }
      if (bestLane !== c.lane) {
        // Outward is to the right where traffic keeps right.
        c.signal = (bestLane > c.lane ? 1 : -1) * this.side
        c.lane = bestLane
        c.lcHold = 0
      }
    }
    // Edging out from a standstill and someone comes along that lane who could not stop for us: back in, for now.
    if (c.kind === 0 && c.around === 0 && c.speed < 6 && Math.abs(c.lane - c.lat) > 0.06) {
      const from = c.lane - Math.sign(c.lane - c.lat)
      // (never back into a lane that has ended)
      if (Math.abs(c.lat - from) < 0.55 && from < n) {
        const b = this.nD
        b.gap = Infinity
        b.car = null
        b.player = false
        this.behind(c, c.lane, b)
        this.behindFar(c, c.lane, b)
        const f = b.car as Car | null
        if (f && f.speed > 2 && b.gap < 4 + (f.speed * f.speed) / (2 * f.bComf) + f.speed) {
          c.lane = from
          c.lcHold = 0
        }
      }
    }
    // The glide: about three and a half seconds from one lane to the next, smooth at both ends.
    // (round a hold-up on a one-lane road: the middle of the other side's lane)
    const goal = c.around === 1 ? -1 : c.lane
    const err = goal - c.lat
    if (Math.abs(err) < 0.004 && Math.abs(c.latV) < 0.01) {
      c.lat = goal
      c.latV = 0
      c.latE = 0
      if (c.kind !== 2 && c.turn === 0 && c.lcHold > 0.5) c.signal = 0
      return
    }
    const a = 2.3 * err - 2.6 * c.latV
    const lv = c.heavy ? 0.32 : 0.42
    c.latV = clamp(c.latV + a * dt, -lv, lv)
    // A car all but stopped finishes moving over slowly, nose angled out, as a driver edges round a hold-up (a long
    // lorry or bus hardly at all: it must roll to turn).
    const still = c.heavy ? 0.15 : 0.35
    c.latE = c.latV * (still + (1 - still) * Math.min(1, c.speed / 5))
    c.lat += c.latE * dt
  }

  /**
   * Fast cars coming up from behind on the pieces before ours (the street or road we came by): found by their own
   * routes reaching our piece, as far back as they would need to stop. Tightens `out`.
   */
  private behindFar(c: Car, lat: number, out: Near): void {
    const fx = -Math.sin(c.yaw)
    const fz = -Math.cos(c.yaw)
    for (let i = 0; i < POOL; i++) {
      const o = this.cars[i]
      if (o === c || !o.active || o.mode !== TC_DRIVE || o.speed < 3) continue
      if (c.kind !== 2 && o.kind === c.kind && o.dir === c.dir && o.edge === c.edge && o.st === c.st) continue
      const rx = c.x - o.x
      const rz = c.z - o.z
      const d2 = rx * rx + rz * rz
      const need = 60 + (o.speed * o.speed) / 8
      if (d2 > need * need || rx * fx + rz * fz < 0) continue
      const nh = this.route(o, need + 40)
      for (let q = 0; q < nh; q++) {
        const h = this.hops[q]
        if (h.kind !== c.kind || h.dir !== c.dir || (h.kind === 0 ? h.edge !== c.edge : h.st !== c.st)) continue
        // Which lane it will be in by then: its own, as far as our road has it (any, where it comes from one lane).
        const from = this.lanesHere(o)
        if (from > 1 && Math.abs(Math.min(o.lane, h.lanes - 1) - lat) > 0.45) break
        const g = h.at + c.s - c.halfLen - o.halfLen
        if (g < out.gap) {
          out.gap = g
          out.v = o.speed
          out.car = o
          out.player = false
        }
        break
      }
    }
  }

  /** Lanes each way where a car is: a super highway has a third where it runs at full width. */
  private lanesHere(c: Car): number {
    if (c.kind === 0 && c.edge) return c.edge.sw && this.fullLeft(c) > 0 ? SUP_LANES : LANES[c.edge.cls]
    return c.st ? lanesOf(c.st) : 1
  }

  /** Where a super highway runs at full width (three lanes each way): metres along its edge, from and to. */
  private fullOf(e: Edge): [number, number] {
    const hit = this.fulls.get(e)
    if (hit) return hit
    let a = -1
    let b = -2
    const sw = e.sw
    if (sw) {
      for (let k = 0; k < e.n; k++) {
        if (sw[k] < 0.75) continue
        if (a < 0) a = k
        b = k
      }
    }
    const r: [number, number] = a < 0 ? [1, 0] : [a * e.step, b * e.step]
    this.fulls.set(e, r)
    return r
  }

  /**
   * How far a car on a super highway has three lanes ahead of it, metres; 0 where it has two. Where the road runs on
   * at full width through the node ahead, the third lane does not end there: as good as for ever.
   */
  private fullLeft(c: Car): number {
    const e = c.edge
    if (c.kind !== 0 || !e || !e.sw) return 0
    const f = this.fullOf(e)
    const sp = c.dir > 0 ? c.s : c.len - c.s
    if (sp < f[0] || sp > f[1]) return 0
    const on = c.dir > 0 ? (e.thru & 2) !== 0 && f[1] >= e.len - e.step : (e.thru & 1) !== 0 && f[0] <= e.step
    return Math.max(0.01, c.dir > 0 ? f[1] - sp : sp - f[0]) + (on ? 5000 : 0)
  }

  /** Lane width of the piece a car is on. */
  private laneW(c: Car): number {
    const cls = c.kind === 0 && c.edge ? c.edge.cls : c.st ? c.st.cls : 2
    return LANE_W[cls] * this.gen.roadScale
  }

  /**
   * Cars on other pieces of road (the street behind or ahead, a junction) going our way: a straight look, `fwd` 1
   * ahead or -1 behind, from where car `c` would be in lane `l`, within `wide` metres across. Tightens `out`.
   */
  private look(c: Car, l: number, fwd: number, wide: number, out: Near): void {
    const fx = -Math.sin(c.yaw)
    const fz = -Math.cos(c.yaw)
    const sh = this.side * (l - c.lat) * this.laneW(c)
    const tx = c.x - fz * sh
    const tz = c.z + fx * sh
    for (let i = 0; i < POOL; i++) {
      const o = this.cars[i]
      if (o === c || !o.active || o.mode !== TC_DRIVE) continue
      // On our own piece the searches by distance along it have it already.
      if (c.kind !== 2 && o.kind === c.kind && o.dir === c.dir && o.edge === c.edge && o.st === c.st) continue
      if (Math.sin(o.yaw) * Math.sin(c.yaw) + Math.cos(o.yaw) * Math.cos(c.yaw) < 0.7) continue
      const rx = o.x - tx
      const rz = o.z - tz
      const along = (rx * fx + rz * fz) * fwd
      if (along < 0.5 || along > 100) continue
      if (Math.abs(rx * fz - rz * fx) > wide) continue
      const g = along - c.halfLen - o.halfLen
      if (g < out.gap) {
        out.gap = g
        out.v = Math.max(0, o.vx * fx + o.vz * fz)
        out.car = o
        out.player = false
      }
    }
  }

  /** Like ahead(), but only cars on the same piece in lane `l` (for weighing a lane change). */
  private aheadInLane(c: Car, l: number, out: Near): void {
    out.gap = Infinity
    out.v = 0
    out.car = null
    out.player = false
    for (let i = 0; i < POOL; i++) {
      const o = this.cars[i]
      if (o === c || !o.active || o.mode !== TC_DRIVE || o.kind !== c.kind || o.dir !== c.dir || o.edge !== c.edge || o.st !== c.st || c.kind === 2) continue
      const ds = o.s - c.s
      if (ds <= -c.halfLen - o.halfLen) continue
      if (Math.abs(o.lat - l) > 0.72 && Math.abs(o.lane - l) > 0.45) continue
      // Side by side counts as no room at all.
      const g = ds <= 0 ? -1 : ds - c.halfLen - o.halfLen
      if (g < out.gap) {
        out.gap = g
        out.v = o.speed
        out.car = o
      }
    }
    this.look(c, l, 1, 1.9, out)
    if (!Number.isNaN(this.pS) && c.kind === 0 && c.edge) {
      const ds = this.pS - c.s
      const w = LANE_W[c.edge.cls] * this.gen.roadScale
      if (ds > -c.halfLen - this.pHalfLen && Math.abs(this.pOff - (l + 0.5) * w) < w * 0.5 + this.pHalfWid * 0.8) {
        const g = ds <= 0 ? -1 : ds - c.halfLen - this.pHalfLen
        if (g < out.gap) {
          out.gap = g
          out.v = this.pv
          out.car = null
          out.player = true
        }
      }
    }
  }

  /** Picks the way out of the junction ahead: mostly straight on, never back, never into a dead end if there is another way. */
  private choose(c: Car, j: Junction): void {
    const st = c.st as Street
    const L = c.lay as Layout
    const inArm = st.axis === 0 ? (c.dir > 0 ? 3 : 1) : c.dir > 0 ? 0 : 2
    const straight = (inArm + 2) % 4
    const open = (a: number): boolean => {
      if (a === inArm || j.st[a] < 0) return false
      const ex = L.streets[j.st[a]]
      const edir = a === 1 || a === 2 ? 1 : -1
      return !this.deadEnd(L, ex, edir)
    }
    // Mostly straight on, and on a motorway nearly always; too fast to turn, straight on it is.
    const sw = st.cls === CLS_HIGHWAY ? 10 : 3
    let total = 0
    for (let a = 0; a < 4; a++) if (open(a)) total += a === straight ? sw : 1
    c.out = -1
    if (c.speed > 18 && open(straight)) c.out = straight
    else if (total === 0) {
      // Nowhere good to go: any way out but back, else back.
      for (let a = 0; a < 4; a++) if (a !== inArm && j.st[a] >= 0) c.out = a
      if (c.out < 0) c.out = inArm
    } else {
      let r = this.rng.next() * total
      for (let a = 0; a < 4; a++) {
        if (!open(a)) continue
        r -= a === straight ? sw : 1
        if (r <= 0) {
          c.out = a
          break
        }
      }
      if (c.out < 0) c.out = straight
    }
    // Arms run clockwise seen from above (N, E, S, W): one on from straight ahead is a right turn (+1, the right
    // indicator), one back a left turn (-1).
    c.turn = c.out === straight ? 0 : c.out === (straight + 1) % 4 ? 1 : -1
    c.signal = c.turn
  }

  /** Whether a car crossing the junction ahead (on its own curve, across our way) is in the box now. */
  private boxBusy(c: Car, j: Junction): boolean {
    const L = c.lay as Layout
    const jx = L.info.x + j.u
    const jz = L.info.z + j.v
    const r = Math.max(j.hx, j.hz) + 3
    const fx = -Math.sin(c.yaw)
    const fz = -Math.cos(c.yaw)
    for (let i = 0; i < POOL; i++) {
      const o = this.cars[i]
      if (o === c || !o.active || o.kind !== 2 || o.lay !== L) continue
      if (Math.abs(o.x - jx) > r || Math.abs(o.z - jz) > r) continue
      // Going our way (the car-ahead search's business) or straight the other way past us: not crossing our path.
      const dot = -Math.sin(o.yaw) * fx + -Math.cos(o.yaw) * fz
      if (dot > 0.7 || (dot < -0.7 && o.turn === 0)) continue
      return true
    }
    return false
  }

  /** Whether traffic with the right of way (or the player) will reach junction `j` within a few seconds along its road. */
  private majorComing(L: Layout, j: Junction, axis: number): boolean {
    const jx = L.info.x + j.u
    const jz = L.info.z + j.v
    // Across a wide road (a super highway's six lanes) the side road needs more room, and a longer gap to cross in.
    const wide = axis === 0 ? j.hz : j.hx
    const reachOff = Math.max(14, wide + 4)
    const gapT = 5 * Math.max(1, (2 * wide + 6) / 23)
    const near = (x: number, z: number, vx: number, vz: number): boolean => {
      const rx = jx - x
      const rz = jz - z
      const along = axis === 0 ? rx * Math.sign(vx) : rz * Math.sign(vz)
      const v = axis === 0 ? Math.abs(vx) : Math.abs(vz)
      const off = axis === 0 ? Math.abs(rz) : Math.abs(rx)
      if (off > reachOff || along < -2 || v < 1) return false
      return along / v < gapT && along < 450 * (gapT / 5)
    }
    for (let i = 0; i < POOL; i++) {
      const o = this.cars[i]
      if (!o.active || o.mode !== TC_DRIVE || o.kind === 2) continue
      if (near(o.x, o.z, o.vx, o.vz)) return true
    }
    return near(this.px, this.pz, this.pvx, this.pvz)
  }

  /** May this car, `dEnd` metres from the line, go into the junction now? */
  private mayEnter(c: Car, j: Junction, dEnd: number, time: number): boolean {
    if (j.arms <= 2) return true
    const st = c.st as Street
    const v = c.speed
    const L0 = c.lay as Layout
    // Straight on along the road with the right of way, where it only crosses a country road or passes a village:
    // no stopping and no asking; the side roads wait for a gap.
    const major = !j.signal && j.prio !== 0 && (j.prio === 1) === (st.axis === 1)
    if (major && c.turn === 0 && (L0.info.kind === N_CROSS || L0.info.kind === N_VILLAGE)) return true
    if (!major && !j.signal && j.prio !== 0 && this.majorComing(L0, j, j.prio === 1 ? 1 : 0)) return false
    if (j.signal) {
      const g = signalState(j.seed, st.axis === 1 ? 0 : 1, time)
      if (g === SIG_RED) return false
      if (g === SIG_YELLOW && dEnd > (v * v) / 7 + 2) return false
    } else if (j.prio === 0 || (j.prio === 1) !== (st.axis === 1)) {
      // An all-way stop, or the minor road: come up to the line first.
      if (dEnd > 3.5 || v > 1.5) return false
    }
    // Ask for the junction only when close enough to need the answer.
    if (dEnd > Math.max(10, (v * v) / 5 + 5)) return false
    // Never into a junction with no room on the way out (the queue from the next junction reaching back to it).
    if (!this.roomOut(c, j)) return false
    const lay = c.lay as Layout
    const key = hash2(lay.info.i * 131 + j.id, lay.info.j, 0x7a11)
    let lock = this.locks.get(key)
    if (!lock) {
      if (this.locks.size > 600) {
        // Forget only junctions nobody is using.
        for (const [k, l] of this.locks) if (l.n === 0) this.locks.delete(k)
      }
      lock = { n: 0, axis: -1, excl: false }
      this.locks.set(key, lock)
    }
    // The turn that cuts across the oncoming lane needs the junction to itself.
    const crossing = c.turn !== 0 && (c.turn < 0) !== this.left
    const ok = lock.n === 0 || (!lock.excl && !crossing && lock.axis === st.axis) || c.wait > 22
    if (!ok) return false
    if (c.lock) c.lock.n = Math.max(0, c.lock.n - 1)
    lock.n++
    lock.axis = st.axis
    lock.excl = crossing
    c.lock = lock
    return true
  }

  /** Whether the street a car is about to turn into has room for it beyond the junction. */
  private roomOut(c: Car, j: Junction): boolean {
    const L = c.lay as Layout
    const si = j.st[c.out]
    if (si < 0) return true
    const exit = L.streets[si]
    const edir = c.out === 1 || c.out === 2 ? 1 : -1
    const need = c.halfLen * 2 + 5
    for (let i = 0; i < POOL; i++) {
      const o = this.cars[i]
      if (o === c || !o.active || o.st !== exit || o.dir !== edir) continue
      if (o.mode === TC_KNOCKED) {
        if (o.kind === 1 && o.s < need + o.halfLen) return false
        continue
      }
      if (o.mode !== TC_DRIVE) continue
      // Slow and close to the start of the exit, or still on its way across the junction into it.
      if (o.kind === 1 && o.s - o.halfLen < need && o.speed < 4) return false
      if (o.kind === 2 && o.speed < 2) return false
    }
    return true
  }

  /* ================================================================== */
  /* Letting the player by, and getting round hold-ups                  */
  /* ================================================================== */

  /**
   * The player's horn: the nearest car ahead in the player's way, going the same way, is asked to let the player by
   * (for a few seconds after the horn stops). A police car's siren asks every car ahead going that way.
   */
  private hear(p: PlayerProbe, fx: number, fz: number): void {
    const reach = Math.min(75, 28 + 1.6 * Math.abs(p.speed))
    let best: Car | null = null
    let bestD = reach
    for (let i = 0; i < POOL; i++) {
      const c = this.cars[i]
      if (!c.active || c.mode !== TC_DRIVE || c.leaving || c.kind === 2) continue
      const rx = c.x - p.x
      const rz = c.z - p.z
      const along = rx * fx + rz * fz
      if (along < 1 || along > reach) continue
      if (Math.abs(rx * fz - rz * fx) > (p.siren ? 6 : 2.6)) continue
      // Going the player's way.
      if (-Math.sin(c.yaw) * fx - Math.cos(c.yaw) * fz < 0.6) continue
      if (p.siren) c.ask = 6
      else if (along < bestD) {
        bestD = along
        best = c
      }
    }
    if (best) best.ask = 6
  }

  /**
   * The pull toward the verge (`give`, 0..1), as a driver steers it: it starts and ends gently, so the nose never
   * turns suddenly at either end; it goes only as the car rolls along (nothing moves sideways while it stands); and a
   * lorry or a bus takes its time.
   */
  private ease(c: Car, to: number, v: number, dt: number): void {
    const roll = Math.min(1, v / 4)
    const k = c.heavy ? 0.8 : 1.6
    const vMax = c.heavy ? 0.3 : 0.45
    const t = dt * roll
    c.giveV = clamp(c.giveV + (k * (to - c.give) - 2 * Math.sqrt(k) * c.giveV) * t, -vMax, vMax)
    c.give += c.giveV * t
    if (c.give <= 0) {
      c.give = 0
      if (c.giveV < 0) c.giveV = 0
    } else if (c.give >= 1) {
      c.give = 1
      if (c.giveV > 0) c.giveV = 0
    }
    c.giveE = c.giveV * roll
  }

  /**
   * What a car is held up behind, if it is something standing that will not soon move off by itself: 1 the player at
   * a standstill, 2 a knocked car (or a parked one shoved into the road), 3 a car on the open road far from its end
   * waiting to get round one of those itself. A queue at a junction or at the lights is none of these: 0.
   */
  private blocking(c: Car, a: Near): number {
    if (a.gap > 40 || a.v > 0.6) return 0
    if (a.player) return Math.abs(this.pv) < 1 ? 1 : 0
    const o = a.car
    if (!o) return 0
    if (o.mode === TC_KNOCKED || o.mode === TC_PARKED) return 2
    if (o.mode === TC_DRIVE && c.kind === 0 && o.kind === 0 && o.speed < 0.6 && o.around === 0 && o.want > 0 && !this.facing(c, o) && o.len - o.s > 70 && c.len - c.s > 90) return 3
    return 0
  }

  /** How far along our heading a car reaches from its middle, either way (a knocked one may stand at an angle). */
  private extent(o: Car, fx: number, fz: number): number {
    const ox = -Math.sin(o.yaw)
    const oz = -Math.cos(o.yaw)
    return Math.abs(ox * fx + oz * fz) * o.halfLen + Math.abs(ox * fz - oz * fx) * o.halfWid
  }

  /**
   * Metres from a car's middle to where its middle is clear past the hold-up ahead (all of it: things standing in
   * our lane close one behind another count as one), with room to pull back in; Infinity if that is too far to pass.
   * Leaves the widest half-width in it in passHalfW.
   */
  private passLength(c: Car, a: Near): number {
    const fx = c.rdx
    const fz = c.rdz
    const w = this.laneW(c)
    const edge = c.kind === 0 ? c.edge : null
    let far = c.halfLen + a.gap + 2 * (a.player ? this.pHalfLen : a.car ? this.extent(a.car, fx, fz) : 2)
    this.passHalfW = a.player ? this.pHalfWid : a.car ? a.car.halfWid : 1
    // (anything standing with less than our own length and some room between it and the last is part of it: there is
    // no pulling back in there)
    const join = 2 * c.halfLen + 7
    for (let round = 0; round < 8; round++) {
      let grew = false
      for (let i = 0; i < POOL; i++) {
        const o = this.cars[i]
        if (o === c || !o.active) continue
        // (a queue creeping up behind it counts as part of it too)
        if (o.mode === TC_DRIVE && (o.speed > 3 || o.around !== 0)) continue
        const rx = o.x - c.x
        const rz = o.z - c.z
        let along = rx * fx + rz * fz
        if (along < 0 || along > far + 40) continue
        // In our lane: not parked at the kerb out of the way, nor on the other side. (Measured along the road, round
        // its bends.)
        let ol = c.lane - (this.side * (rx * fz - rz * fx)) / w
        if (edge) {
          if (!this.locate(c, o.x, o.z, far + 60)) continue
          along = this.qS - c.s
          ol = this.qOff / w - 0.5
          if (along < 0 || along > far + 40) continue
        }
        if (Math.abs(ol - c.lane) > 0.55 + o.halfWid / (2 * w)) continue
        const ext = this.extent(o, fx, fz)
        if (along - ext > far + join) continue
        if (along + ext > far + 0.01) {
          far = along + ext
          grew = true
        }
        if (o.halfWid > this.passHalfW) this.passHalfW = o.halfWid
      }
      // The player standing in our lane.
      if (Math.abs(this.pv) < 1 && !(edge && Number.isNaN(this.pS))) {
        const rx = this.px - c.x
        const rz = this.pz - c.z
        const along = edge ? this.pS - c.s : rx * fx + rz * fz
        const ol = edge ? this.pOff / w - 0.5 : c.lane - (this.side * (rx * fz - rz * fx)) / w
        if (along > 0 && Math.abs(ol - c.lane) < 0.55 + this.pHalfWid / (2 * w) && along - this.pHalfLen <= far + join && along + this.pHalfLen > far + 0.01) {
          far = along + this.pHalfLen
          grew = true
          if (this.pHalfWid > this.passHalfW) this.passHalfW = this.pHalfWid
        }
      }
      if (!grew) break
    }
    const pass = far + c.halfLen + 3.5
    return pass > 75 ? Infinity : pass
  }

  /**
   * Whether the other side of the road is clear far enough ahead to get past the hold-up and back in, `pass` metres
   * on. To `start` it asks for a wide margin; carrying on, only that nobody gets there first, so a pass is not
   * called off a moment after it starts.
   */
  private otherSideClear(c: Car, pass: number, start: boolean): boolean {
    const fx = c.rdx
    const fz = c.rdz
    const w = this.laneW(c)
    // Seconds out there: pulling out slowly, past, and back in.
    const T = pass / ((c.heavy ? 6.5 : 9) * 0.6) + (start ? 3 : 1)
    // Everyone is measured along the road and across it, in lanes as this car counts them (-1 the other side's).
    const edge = c.kind === 0 ? c.edge : null
    const far = start ? 260 : 200
    for (let i = 0; i < POOL; i++) {
      const o = this.cars[i]
      if (o === c || !o.active) continue
      let along: number
      let ol: number
      let toward: boolean
      if (edge && o.mode === TC_DRIVE && o.kind === 0 && o.edge === edge) {
        toward = o.dir !== c.dir
        along = (toward ? c.len - o.s : o.s) - c.s
        const lat = o.lat + GIVE_L * o.give
        ol = toward ? -1 - lat : lat
      } else {
        const rx = o.x - c.x
        const rz = o.z - c.z
        if (rx * rx + rz * rz > far * far || rx * fx + rz * fz < -15) continue
        toward = -Math.sin(o.yaw) * fx - Math.cos(o.yaw) * fz < -0.3
        if (edge) {
          if (!this.locate(c, o.x, o.z, far)) continue
          along = this.qS - c.s
          ol = this.qOff / w - 0.5
        } else {
          along = rx * fx + rz * fz
          ol = c.lat - (this.side * (rx * fz - rz * fx)) / w
        }
      }
      if (along < -15 || along > far) continue
      // (one going round the same hold-up, out there with us, is not in the way: we follow it; see below)
      const mate = o.mode === TC_DRIVE && !toward && (o.around === 1 || (!start && o.around === 2))
      if (o.mode !== TC_DRIVE || (Math.abs(o.speed) < 0.5 && !toward && !mate)) {
        // Standing in the other side's lane, beside us or within the stretch we need.
        if (Math.abs(ol + 1) < 0.55 + o.halfWid / (2 * w) && along > -(c.halfLen + o.halfLen + 1) && along < pass + 8) return false
        continue
      }
      if (ol > 0.6 || ol < -2.2) continue
      if (toward) {
        // Coming the other way: it must not reach us before we are back in, unless it has room to slow and let us
        // finish (gently, to start; carrying on, so long as it can still stop firmly). One standing soon comes on.
        const v = start ? Math.max(o.speed, 8) : o.speed
        if (along < (start ? pass + 25 + Math.min(v * T * 1.25, (v * v) / 4 + v * 1.5) : pass + (v < 0.5 ? c.halfLen + o.halfLen + 3 : 12 + Math.min(v * T, (v * v) / 6 + v)))) return false
      } else if (along > 0) {
        // Going our way, out there ahead: one standing or driving there, or one gone round some way ahead. One just
        // setting off round right in front of us we follow out (as a queue gets past a hold-up, one after another).
        const follow = o.around === 1 && along < c.halfLen + o.halfLen + 22
        if (along < pass + 12 && (start ? (ol < -0.3 || o.around === 1) && !follow : ol < -0.3 && o.around !== 1)) return false
      } else if (start && o.around === 1 && ol < -0.3 && along > -(c.halfLen + o.halfLen + 3 + o.speed * 1.5)) return false // one coming past
    }
    // The player on the other side.
    let along: number
    let ol: number
    if (edge) {
      if (Number.isNaN(this.pS)) return true
      along = this.pS - c.s
      ol = this.pOff / w - 0.5
    } else {
      const rx = this.px - c.x
      const rz = this.pz - c.z
      along = rx * fx + rz * fz
      ol = c.lat - (this.side * (rx * fz - rz * fx)) / w
    }
    if (along > -15 && ol < -0.3 && ol > -2.2) {
      const toward = -(this.pvx * fx + this.pvz * fz)
      if (along < pass + 20 + Math.max(0, toward) * T) return false
    }
    return true
  }

  /** Whether car `o` faces the other way from car `c`. */
  private facing(c: Car, o: Car): boolean {
    return Math.sin(o.yaw) * Math.sin(c.yaw) + Math.cos(o.yaw) * Math.cos(c.yaw) < -0.3
  }

  /**
   * Held up behind something standing in a one-lane road: once the car has waited a moment, and the other side is
   * clear far enough ahead to get past and back in before the end of this piece of road, it goes round.
   */
  private tryAround(c: Car, a: Near, nLanes: number): void {
    if (nLanes !== 1 || c.kind === 2 || c.turn !== 0 || c.aroundT > 0 || c.speed > 1 || c.leaving || a.gap > 14) return
    const blk = this.blocking(c, a)
    if (blk === 0 || c.wait < (blk === 1 ? 2.5 : blk === 2 ? 1.5 : 2)) return
    const pass = this.passLength(c, a)
    // (well short of the end of the road, too: who comes in at the far junction cannot be seen in time)
    if (pass === Infinity || c.s + pass + 45 > c.len) {
      c.aroundT = 2
      return
    }
    if (!this.otherSideClear(c, pass, true)) {
      c.aroundT = 0.6
      c.want = c.wait
      c.wantPass = pass
      return
    }
    c.around = 1
    c.want = 0
    c.outHold = false
    // (the time spent waiting behind it is over: the clock now counts any hold-up out there)
    c.wait = 0
    c.aroundS0 = c.s + c.halfLen + a.gap
    c.aroundEnd = c.s + pass
    c.aroundW = c.halfWid + this.passHalfW + 0.35
    c.signal = -this.side
  }

  /** Out round a hold-up: back in once past it; called off if someone comes the other way before we are level with it. */
  private keepAround(c: Car, a: Near): void {
    if (c.around === 1) {
      if (c.s >= c.aroundEnd || c.outHold) {
        // Back in only where there is room in our own lane. Else get past that too, once the other side is clear far
        // enough (it waits out there meanwhile; whoever is coming gives it room).
        const b = this.nE
        this.inLane(c, b)
        if (b.gap >= 2 + 0.15 * c.speed) {
          c.around = 2
          c.outHold = false
          return
        }
        const more = this.passLength(c, b)
        if (more !== Infinity && c.s + more + 20 < c.len) {
          if (c.aroundEnd < c.s + more) c.aroundEnd = c.s + more
          c.outHold = !this.otherSideClear(c, more, false)
        } else c.outHold = true
        // (should it be shut in out there for good, it goes)
        if (c.outHold && c.wait > 25) this.vanish(c)
        return
      }
      // Until level with it, the other side must stay clear (one car out there at a time): else call it off,
      // back in behind the hold-up, and try again later. Once level, it carries on; anyone coming stops for it.
      // (level: its nose beside the hold-up, it can no longer pull back in behind it)
      const level = c.s + c.halfLen > c.aroundS0 - 0.3
      if (!level && ((a.gap < 32 + 2 * c.speed && (a.player || (a.car !== null && this.facing(c, a.car)))) || !this.otherSideClear(c, c.aroundEnd - c.s, false))) {
        c.around = 2
        c.aroundT = 4
        return
      }
      // Something out there that does not clear: back in all the same (while still behind the hold-up), and try again later.
      if (!level && c.wait > 8) {
        c.around = 2
        c.aroundT = 5
      }
    } else if (Math.abs(c.lat - c.lane) < 0.05) c.around = 0
  }

  /**
   * What is next in a car's own lane ahead of it (or beside it) on its open road, measured along the road, into `out`:
   * for one out round a hold-up, whether it has room to pull back in.
   */
  private inLane(c: Car, out: Near): void {
    out.gap = Infinity
    out.v = 0
    out.car = null
    out.player = false
    const edge = c.kind === 0 ? c.edge : null
    if (!edge) return
    const w = this.laneW(c)
    for (let i = 0; i < POOL; i++) {
      const o = this.cars[i]
      if (o === c || !o.active) continue
      let along: number
      let ext: number
      if (o.mode === TC_DRIVE) {
        if (o.kind !== 0 || o.edge !== edge || o.dir !== c.dir || Math.abs(o.lat - c.lane) > 0.7) continue
        along = o.s - c.s
        ext = o.halfLen
      } else {
        if (!this.locate(c, o.x, o.z, 70)) continue
        along = this.qS - c.s
        if (Math.abs(this.qOff / w - 0.5 - c.lane) > 0.55 + o.halfWid / (2 * w)) continue
        ext = this.extent(o, c.rdx, c.rdz)
      }
      if (along < -(c.halfLen + ext)) continue
      const g = along - c.halfLen - ext
      if (g < out.gap) {
        out.gap = g
        out.v = o.mode === TC_DRIVE ? Math.max(0, o.speed) : 0
        out.car = o
      }
    }
    if (!Number.isNaN(this.pS)) {
      const ds = this.pS - c.s
      if (ds > -(c.halfLen + this.pHalfLen) && Math.abs(this.pOff - (c.lane + 0.5) * w) < w * 0.55 + this.pHalfWid * 0.5) {
        const g = ds - c.halfLen - this.pHalfLen
        if (g < out.gap) {
          out.gap = g
          out.v = Math.max(0, this.pv)
          out.car = null
          out.player = true
        }
      }
    }
  }

  /**
   * Puts a knocked car that has come to rest back on the road it is by, going the way it faces: from where it stands
   * (it glides into the nearest lane that way as it drives off, its nose coming round as it goes). False, and a
   * while before it looks again, if no road is close enough.
   */
  private rejoin(c: Car): boolean {
    const fx = -Math.sin(c.yaw)
    const fz = -Math.cos(c.yaw)
    let best = Infinity
    let bEdge: Edge | null = null
    let bLay: Layout | null = null
    let bSt: Street | null = null
    let bDir = 1
    let bS = 0
    let bLat = 0
    let bLanes = 1
    const seen = new Set<object>()
    for (const sp of this.spots) {
      if (sp.edge) {
        const e = sp.edge
        if (seen.has(e)) continue
        seen.add(e)
        // The nearest point of the road's middle line.
        let kb = -1
        let tb = 0
        let db = 40 * 40
        for (let k = 0; k < e.n - 1; k++) {
          const ax = e.px[k]
          const az = e.pz[k]
          const sx = e.px[k + 1] - ax
          const sz = e.pz[k + 1] - az
          const l2 = sx * sx + sz * sz || 1
          let t = ((c.x - ax) * sx + (c.z - az) * sz) / l2
          t = t < 0 ? 0 : t > 1 ? 1 : t
          const dx = c.x - ax - sx * t
          const dz = c.z - az - sz * t
          const d2 = dx * dx + dz * dz
          if (d2 < db) {
            db = d2
            kb = k
            tb = t
          }
        }
        if (kb < 0) continue
        let tx = e.tx[kb] + (e.tx[kb + 1] - e.tx[kb]) * tb
        let tz = e.tz[kb] + (e.tz[kb + 1] - e.tz[kb]) * tb
        const l = Math.hypot(tx, tz) || 1
        tx /= l
        tz /= l
        const dir = fx * tx + fz * tz >= 0 ? 1 : -1
        const sp0 = (kb + tb) * e.step
        const s = dir > 0 ? sp0 : e.len - sp0
        if (s < 3 || s > e.len - 3) continue
        const bx = e.px[kb] + (e.px[kb + 1] - e.px[kb]) * tb
        const bz = e.pz[kb] + (e.pz[kb + 1] - e.pz[kb]) * tb
        // Across from the middle line, on the side this way keeps to (see place()).
        const off = ((c.x - bx) * -tz * dir + (c.z - bz) * tx * dir) * this.side
        const w = LANE_W[e.cls] * this.gen.roadScale
        const n = LANES[e.cls]
        const lat = (off - medAt(e, kb, tb)) / w - 0.5 - c.wob
        // Off the road by how much (0 on it), and how far the car is turned from the road's way.
        const outBy = Math.max(0, -0.5 - lat, lat - (n - 0.5)) * w
        const score = outBy + 3 * (1 - Math.abs(fx * tx + fz * tz))
        if (outBy < 6 && score < best) {
          best = score
          bEdge = e
          bLay = null
          bSt = null
          bDir = dir
          bS = s
          bLat = lat
          bLanes = n
        }
      } else if (sp.st && sp.lay) {
        const st = sp.st
        if (seen.has(st)) continue
        seen.add(st)
        const nd = sp.lay.info
        const along = st.axis === 0 ? c.x - nd.x : c.z - nd.z
        if (along < st.a + 3 || along > st.b - 3) continue
        const dir = (st.axis === 0 ? fx : fz) >= 0 ? 1 : -1
        const off = (st.axis === 0 ? (c.z - nd.z - st.c) * dir : -(c.x - nd.x - st.c) * dir) * this.side
        const w = LANE_W[st.cls] * this.gen.roadScale
        const n = lanesOf(st)
        const lat = (off - st.med) / w - 0.5 - c.wob
        const s = dir > 0 ? along - st.a : st.b - along
        if (s < 3 || s > st.b - st.a - 8) continue
        const outBy = Math.max(0, -0.5 - lat, lat - (n - 0.5)) * w
        const score = outBy + 3 * (1 - Math.abs(st.axis === 0 ? fx : fz))
        if (outBy < 6 && score < best) {
          best = score
          bEdge = null
          bLay = sp.lay
          bSt = st
          bDir = dir
          bS = s
          bLat = lat
          bLanes = n
        }
      }
    }
    if (best === Infinity) {
      c.restT = -4
      return false
    }
    const yaw0 = c.yaw
    c.mode = TC_DRIVE
    c.lane = Math.max(0, Math.min(bLanes - 1, Math.round(bLat)))
    if (bEdge) this.onEdge(c, bEdge, bDir, bS)
    else if (bLay && bSt) this.onStreet(c, bLay, bSt, bDir, bS)
    c.lat = bLat
    c.latV = 0
    c.latE = 0
    c.speed = 0
    c.acc = 0
    c.give = 0
    c.giveV = 0
    c.giveE = 0
    c.ask = 0
    c.around = 0
    c.aroundT = 0
    c.want = 0
    c.outHold = false
    c.politeT = 0
    c.backT = 0
    c.wait = 0
    c.hornT = 0
    c.lcHold = 0
    c.lcT = 1.5
    c.restT = 0
    c.yawRate = 0
    c.yawOff = 0
    this.place(c)
    // Its heading stays as it is; the difference from the road's eases out as it drives (drive()).
    c.yawOff = angDiff(yaw0, c.yaw)
    c.yaw = yaw0
    return true
  }

  /** A shoved car: slides, scrubs off speed sideways fast and lengthwise slowly, and stops. */
  private slide(c: Car, dt: number): void {
    const fx = -Math.sin(c.yaw)
    const fz = -Math.cos(c.yaw)
    let vf = c.vx * fx + c.vz * fz
    let vr = c.vx * fz - c.vz * fx
    const df = 4 * dt
    const dr = 10 * dt
    vf = vf > df ? vf - df : vf < -df ? vf + df : 0
    vr = vr > dr ? vr - dr : vr < -dr ? vr + dr : 0
    c.vx = fx * vf + fz * vr
    c.vz = fz * vf - fx * vr
    c.x += c.vx * dt
    c.z += c.vz * dt
    c.yaw += c.yawRate * dt
    c.yawRate *= Math.exp(-2.4 * dt)
    c.speed = vf
    c.spin += (vf / c.wheelR) * dt
    this.gen.ground(c.x, c.z, c.y + 1, G)
    c.y += (G.h - c.y) * Math.min(1, dt * 10)
    c.life += dt
    c.braking = true
  }

  /**
   * Gathers the road pieces within reach of the player, and the places along each a car may be set down (every 8 m):
   * the open roads between the nodes and every street of the nodes' squares, a metropolis's included.
   */
  private gather(px: number, pz: number): void {
    const gen = this.gen
    this.spots.length = 0
    this.spotW = 0
    this.spotX = px
    this.spotZ = pz
    this.spotT = 2.5
    // In a city or a metropolis the streets are many and the view short: the same traffic over less ground.
    const home = gen.nodeAt(px, pz)
    const urban = home.kind >= N_CITY && Math.abs(px - home.x) < home.R + 60 && Math.abs(pz - home.z) < home.R + 60
    this.popR = urban ? 470 : POP_R
    const R = this.popR
    const R2 = R * R
    const i0 = Math.floor((px - R) / CELL) - 1
    const i1 = Math.floor((px + R) / CELL) + 1
    const j0 = Math.floor((pz - R) / CELL) - 1
    const j1 = Math.floor((pz + R) / CELL) + 1
    // Two rings: the places within NEAR_R count double, so the roads the player can see are the busiest.
    const NEAR_R2 = 330 * 330
    let streetW = 0
    const bufN = new Float32Array(400)
    const bufF = new Float32Array(400)
    let nN = 0
    let nF = 0
    const put = (x: number, z: number, at: number): void => {
      const d2 = (x - px) * (x - px) + (z - pz) * (z - pz)
      if (d2 < NEAR_R2) {
        if (nN < 400) bufN[nN++] = at
      } else if (d2 < R2 && nF < 400) bufF[nF++] = at
    }
    const add = (edge: Edge | null, lay: Layout | null, st: Street | null, w: number): void => {
      for (let ring = 0; ring < 2; ring++) {
        const n = ring === 0 ? nN : nF
        if (n === 0) continue
        const sp: Spot = { edge, lay, st, at: (ring === 0 ? bufN : bufF).slice(0, n), n, w: n * w * (ring === 0 ? 2 : 1) }
        this.spots.push(sp)
        this.spotW += sp.w
        if (st) streetW += sp.w
      }
      nN = 0
      nF = 0
    }
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const nd = gen.node(i, j)
        if (Math.abs(nd.x - px) < nd.R + R && Math.abs(nd.z - pz) < nd.R + R) {
          const L = gen.layout(i, j)
          for (const st of L.streets) {
            if (st.cls === CLS_DIRT || st.b - st.a < 24) continue
            for (let a = st.a + 6; a < st.b - 6; a += 8) put(st.axis === 0 ? nd.x + a : nd.x + st.c, st.axis === 0 ? nd.z + st.c : nd.z + a, a - st.a)
            // Busy avenues, quieter side streets.
            add(null, L, st, lanesOf(st) * (st.cls === CLS_STREET ? 0.55 : st.cls === CLS_HIGHWAY ? 1 : 0.8))
          }
        }
        for (let dir = 0; dir < 2; dir++) {
          const e = gen.edge(i, j, dir)
          if (!e || e.cls === CLS_DIRT || e.maxX < px - R || e.minX > px + R || e.maxZ < pz - R || e.minZ > pz + R) continue
          for (let k = 1; k < e.n - 1; k++) put(e.px[k], e.pz[k], k * e.step)
          // (The open road is where the player mostly drives and looks: it gets a fuller share than a town's grid.)
          add(e, null, null, LANES[e.cls] * (e.cls === CLS_HIGHWAY ? (e.sw ? 2.7 : 2) : 1.6))
        }
      }
    }
    this.streetShare = this.spotW > 0 ? streetW / this.spotW : 0
  }

  /**
   * Tries to set one new car down: somewhere on the roads near the player (chosen by length, so every road gets its
   * share), already moving, never in sight close by. In sight it must be beyond FADE_D (it dissolves in); behind or
   * beside the player, 70 m off will do. True when a car was set down.
   */
  private spawn(p: PlayerProbe, fx: number, fz: number): boolean {
    const rng = this.rng
    let c: Car | null = null
    for (let i = 0; i < MOVING; i++) {
      if (!this.cars[i].active) {
        c = this.cars[i]
        break
      }
    }
    if (!c || this.pick.length === 0 || this.spotW <= 0) return false
    let r = rng.next() * this.spotW
    let sp = this.spots[this.spots.length - 1]
    for (const o of this.spots) {
      r -= o.w
      if (r <= 0) {
        sp = o
        break
      }
    }
    const at = sp.at[rng.int(sp.n)] + (rng.next() - 0.5) * 7
    c.lane = 0
    c.lat = 0
    if (sp.st && sp.lay) {
      const L = sp.lay
      const st = sp.st
      const len = st.b - st.a
      let dir = rng.next() < 0.5 ? 1 : -1
      // Not driving straight into a dead end.
      if (this.deadEnd(L, st, dir) && !this.deadEnd(L, st, -dir)) dir = -dir
      c.lane = rng.int(lanesOf(st))
      c.lat = c.lane
      const s = Math.max(4, Math.min(len - 12, dir > 0 ? at : len - at))
      this.onStreet(c, L, st, dir, s)
    } else if (sp.edge) {
      const e = sp.edge
      const dir = rng.next() < 0.5 ? 1 : -1
      const s0 = Math.max(4, Math.min(e.len - 4, at))
      this.onEdge(c, e, dir, dir > 0 ? s0 : e.len - s0)
      // Mostly in the outer lane, as drivers keep (on a super highway's three, only with room to stay in it).
      const n = this.fullLeft(c) > Math.max(480, this.openSpeed(e.cls) * 15) ? SUP_LANES : LANES[e.cls]
      c.lane = n > 1 && rng.next() < 0.5 ? n - 1 : rng.int(n)
      c.lat = c.lane
    } else return false
    c.latV = 0
    c.latE = 0
    c.speed = 0
    c.wob = 0
    c.give = 0
    c.giveV = 0
    c.giveE = 0
    c.yawOff = 0
    c.around = 0
    this.place(c)
    const dx = c.x - p.x
    const dz = c.z - p.z
    const d2 = dx * dx + dz * dz
    const d = Math.sqrt(d2)
    const warm = this.warm > 0
    if (d < (warm ? 45 : 70)) return false
    // In sight: ahead of the player (a wide cone; near ones beside the player count too).
    const cosA = (dx * fx + dz * fz) / Math.max(1, d)
    const inView = cosA > (d < 170 ? -0.1 : 0.28)
    if (inView && d < (warm ? 110 : FADE_D)) return false
    // Far behind is where cars are let go (step()): no use setting one down there.
    if (cosA < -0.2 && d > 480) return false
    for (let i = 0; i < POOL; i++) {
      const o = this.cars[i]
      if (o !== c && o.active && (o.x - c.x) * (o.x - c.x) + (o.z - c.z) * (o.z - c.z) < 14 * 14) return false
    }
    // When traffic runs at 200 and up, the open road belongs to the ultra cars (each in its own livery).
    const fastRoad = c.kind === 0 && this.cruise >= 200 && this.fast.length > 0
    const type = fastRoad ? this.fast[rng.int(this.fast.length)] : this.pick[rng.int(this.pick.length)]
    this.dress(c, type, fastRoad ? VEHICLES[type].paint : TRAFFIC_PAINTS[rng.int(TRAFFIC_PAINTS.length)])
    c.mode = TC_DRIVE
    this.tune(c)
    // Fast traffic keeps close to the speed asked for; ordinary traffic drives at its own pace.
    c.factor = this.quick ? 0.95 + rng.next() * 0.09 : 0.88 + rng.next() * 0.22
    // Already going at what the road allows here.
    const v0 = this.limit(c) * c.factor
    c.speed = v0 * 0.95
    let need = this.plan(c, c.speed)
    for (let q = 0; q < 6 && need > c.bComf * 0.8; q++) {
      c.speed *= 0.75
      need = this.plan(c, c.speed)
    }
    // On a street into a junction: slow enough to stop short of it, should it have to wait there.
    if (c.kind === 1 && c.st && (c.dir > 0 ? c.st.jb : c.st.ja) >= 0) c.speed = Math.min(c.speed, Math.sqrt(2 * c.bComf * 0.6 * Math.max(0, c.len - c.s - 3)))
    // Never set down closing on a queue it could not stop for, nor just in front of a car that could not stop for it.
    this.pS = NaN
    if (c.kind === 0 && c.edge) this.findPlayer(c)
    // (Our lane, then a wider look that also takes in cars changing lanes: each on its own, the slower speed wins.)
    const near = this.nA
    for (let q = 0; q < 5; q++) {
      near.gap = Infinity
      near.v = 0
      near.car = null
      near.player = false
      if (q === 0) this.ahead(c, c.lat, near)
      else if (q === 1) this.look(c, c.lat, 1, 3.2, near)
      else if (q === 2) this.behind(c, c.lat, near)
      else if (q === 3) this.look(c, c.lat, -1, 3.2, near)
      else this.behindFar(c, c.lat, near)
      if (near.gap >= 1e8) continue
      if (q < 2) {
        if (near.gap < 7) {
          c.active = false
          return false
        }
        // Slow enough that the driver would not brake more than gently for what is ahead.
        for (let k = 0; k < 12 && c.speed > 0.5 && this.idm(c, c.speed, v0, near.gap, near.v) < -c.bComf * 0.5; k++) c.speed *= 0.85
      } else {
        // Nor so slow, or so close, that the car behind would have to brake more than gently for it.
        const nc = near.car as Car | null
        const hard = nc ? this.idm(nc, nc.speed, this.limit(nc) * nc.factor, near.gap, c.speed) < -nc.bComf * 0.5 : near.v > c.speed + Math.sqrt(2 * 3 * 0.6 * Math.max(0, near.gap - 5))
        if (near.gap < 9 || hard) {
          c.active = false
          return false
        }
      }
    }
    this.place(c)
    c.vx = -Math.sin(c.yaw) * c.speed
    c.vz = -Math.cos(c.yaw) * c.speed
    return true
  }

  /* ================================================================== */
  /* Parked cars, collisions and shoves                                 */
  /* ================================================================== */

  taken(key: number): boolean {
    return this.parked.has(key) || this.knockedSlots.has(key)
  }

  syncParked(src: Float32Array, n: number): void {
    const cars = this.cars
    for (let i = MOVING; i < POOL; i++) cars[i].seen = false
    for (let q = 0; q < n; q++) {
      const o = q * 5
      if (!parkedKeep(src[o + 4] | 0, this.parkedShare)) continue
      const key = parkedKey(src[o], src[o + 2])
      if (this.knockedSlots.has(key)) continue
      const have = this.parked.get(key)
      if (have !== undefined) {
        cars[have].seen = true
        continue
      }
      let slot = -1
      for (let i = MOVING; i < POOL; i++) {
        if (!cars[i].active) {
          slot = i
          break
        }
      }
      if (slot < 0 || PARK_TYPES.length === 0) break
      const c = cars[slot]
      const seed = src[o + 4] | 0
      this.dress(c, parkedType(seed), TRAFFIC_PAINTS[(seed >> 3) % TRAFFIC_PAINTS.length])
      c.mode = TC_PARKED
      c.fade = 1
      c.x = src[o]
      c.y = src[o + 1]
      c.z = src[o + 2]
      c.yaw = src[o + 3] + (this.left ? Math.PI : 0)
      c.speed = 0
      c.vx = 0
      c.vz = 0
      c.key = key
      c.seen = true
      this.parked.set(key, slot)
    }
    for (let i = MOVING; i < POOL; i++) {
      const c = cars[i]
      if (c.active && c.mode === TC_PARKED && !c.seen) this.retire(c)
    }
  }

  fillColliders(col: Colliders): void {
    const max = col.cars.length / CARBOX_SIZE
    let n = col.nCars
    for (let i = 0; i < POOL && n < max; i++) {
      const c = this.cars[i]
      if (!c.active) continue
      const o = n++ * CARBOX_SIZE
      const s = Math.sin(c.yaw)
      const k = Math.cos(c.yaw)
      const d = col.cars
      d[o] = c.x + s * c.centreZ
      d[o + 1] = c.z + k * c.centreZ
      d[o + 2] = c.halfWid
      d[o + 3] = c.halfLen
      d[o + 4] = k
      d[o + 5] = -s
      d[o + 6] = c.y
      d[o + 7] = c.y + VEHICLES[c.type].hgt
      d[o + 8] = c.vx
      d[o + 9] = c.vz
      d[o + 10] = c.mass
      d[o + 11] = c.id
    }
    col.nCars = n
  }

  applyHits(col: Colliders, ev: EventBuf): void {
    for (let q = 0; q < col.nHits; q++) {
      const o = q * HIT_SIZE
      const id = col.hits[o]
      let c: Car | null = null
      for (let i = 0; i < POOL; i++) {
        if (this.cars[i].active && this.cars[i].id === id) {
          c = this.cars[i]
          break
        }
      }
      if (!c) continue
      const jx = col.hits[o + 1]
      const jz = col.hits[o + 2]
      const dv = Math.hypot(jx, jz) / c.mass
      if (c.mode === TC_DRIVE && dv < 1.4) {
        // A touch: the driver just loses a little speed.
        c.speed = Math.max(0, c.speed + (jx * -Math.sin(c.yaw) + jz * -Math.cos(c.yaw)) / c.mass)
        continue
      }
      if (c.mode === TC_PARKED) {
        if (dv < 0.5) continue
        this.parked.delete(c.key)
        this.knockedSlots.add(c.key)
      }
      if (c.lock) {
        c.lock.n = Math.max(0, c.lock.n - 1)
        c.lock = null
      }
      if (c.mode !== TC_KNOCKED) {
        c.life = 0
        // (a car that was driving gets going again once it has come to rest: see rejoin())
        c.drove = c.mode === TC_DRIVE
        ev.push(EV_KNOCK, c.x, c.y, c.z, dv, 0)
      }
      c.mode = TC_KNOCKED
      c.restT = 0
      c.around = 0
      c.ask = 0
      c.yawOff = 0
      c.hazard = true
      c.signal = 0
      c.vx += jx / c.mass
      c.vz += jz / c.mass
      const torque = (col.hits[o + 3] - c.x) * jz - (col.hits[o + 4] - c.z) * jx
      const inertia = (c.mass * (4 * c.halfLen * c.halfLen + 4 * c.halfWid * c.halfWid)) / 12
      // A turn of +x toward +z is clockwise from above, so it lowers the heading.
      c.yawRate -= torque / inertia
    }
  }
}
