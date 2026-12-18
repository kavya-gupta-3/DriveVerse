/**
 * The game itself, with no drawing and no DOM: one world, the player's car,
 * the traffic round it, the clock, and everything the player has found and
 * done. The page feeds it controls and reads it back to draw, to sound and to
 * fill the HUD; the same code runs headless in tests.
 */
import { CURB, LANE_W, M_ASPHALT, medAt, type WorldSettings, M_DIRT, M_PAVE, N_CITY, N_CROSS, N_TOWN } from './consts'
import { computeEnv, newEnv } from './env'
import { newFields, WorldGen } from './gen'
import {
  BIOME_AUTUMN, BIOME_BLOSSOM, BIOME_DESERT, BIOME_FOREST, BIOME_GORGE, BIOME_JUNGLE, BIOME_MOUNTAIN, BIOME_PLAINS, BIOME_SAVANNA, BIOME_SNOW,
  goalViews, newlyDone, openPaints, paintName, type Stats,
} from './goals'
import { Vehicle } from './physics'
import { Weather } from './weather'
import { MAX_PLACES, type SaveData, WORLD_GEN, OPTIONS_REV } from './save'
import { Traffic } from './traffic'
import {
  EV_FLIP, EV_IMPACT, EV_LAND, EventBuf, newColliders,
  type Colliders, type DriveInput, type Env, type GameOptions, type GoalView, type PlaceView, type PlayerProbe,
} from './types'
import { PAINTS, VEHICLES, paintIndex, vehicleIndex } from './vehicles'

/** The loaded tiles, as the simulation needs them. */
export interface TileSource {
  /** Copies the colliders within `r` of (x, z) into col.circles and col.boxes. */
  gather(col: Colliders, x: number, z: number, r: number): void
  /** Writes the parked cars within `r` into `out` (x, y, z, yaw, seed); returns how many. */
  parked(out: Float32Array, x: number, z: number, r: number): number
}

export interface Note {
  text: string
  tone: 'info' | 'good' | 'warn'
}

/** A garage pad close enough to use. */
export interface PadRef {
  i: number
  j: number
  x: number
  y: number
  z: number
  yaw: number
  name: string
}

const KIND_NAME = ['Crossroads', 'Village', 'Town', 'City', 'Metropolis']
/** Traffic density for the slider's value, 0..100: about 1 (an ordinary day) at 60, 1.6 (rush hour) at 100. */
function density(pct: number): number {
  return (pct / 100) * 1.6
}
const MAX_BEACONS = 12
const IDLE: DriveInput = { steer: 0, throttle: 0, brake: 0, handbrake: true }

export class Sim {
  gen: WorldGen
  seed: number
  readonly options: GameOptions
  car: Vehicle
  carType: number
  carPaint: number
  traffic: Traffic
  readonly col: Colliders = newColliders()
  readonly ev = new EventBuf(64)
  readonly env: Env = newEnv()
  readonly weather: Weather
  /** How dry the land under the player is: deserts mostly stay dry. */
  private dry = 0
  readonly probe: PlayerProbe = { x: 0, y: 0, z: 0, yaw: 0, vx: 0, vz: 0, speed: 0, halfLen: 2, halfWid: 1, horn: false, siren: false }
  /** The player is holding the horn (set by the game each frame before step()). */
  horn = false
  /** Simulation clock, seconds. It only runs while the game does. */
  time = 0
  /** Time of day, hours. */
  tod: number
  /** Seconds played, in all — the score is this in minutes. */
  seconds: number
  mode: 'drive' | 'garage' = 'drive'
  readonly stats: Stats
  /** Places found, by "i,j". */
  readonly places = new Set<string>()
  readonly done = new Set<string>()
  paintsOpen: boolean[]
  hints: number
  started: boolean
  /** Messages for the player; the page drains them each frame. */
  readonly notes: Note[] = []
  /** True when something worth saving has changed since the last save. */
  dirty = false
  headlights = false
  /** 0 automatic, 1 on, 2 off. */
  lightsMode = 0
  /** The garage pad the car is on or beside, if any. */
  pad: PadRef | null = null
  readonly beacons = new Float32Array(MAX_BEACONS * 3)
  nBeacons = 0
  placeName = ''
  biome = ''

  private tiles: TileSource | null = null
  private trafficMax: number
  private readonly parkedBuf = new Float32Array(5 * 64)
  private readonly pads: PadRef[] = []
  private readonly F = newFields()
  private slow = 0
  private parkT = 0
  private centreZ = 0

  constructor(save: SaveData, trafficMax: number) {
    this.seed = save.seed
    this.gen = new WorldGen(save.seed, save.world)
    this.options = { ...save.options }
    this.weather = new Weather(save.seed ^ 0x77e7)
    this.tod = save.tod
    this.seconds = save.seconds
    this.stats = save.stats
    this.hints = save.hints
    this.started = save.started
    for (const d of save.done) this.done.add(d)
    for (const p of save.places) this.places.add(p)
    this.paintsOpen = openPaints(this.done)
    this.carType = vehicleIndex(save.car)
    this.carPaint = paintIndex(save.paint)
    if (!this.paintsOpen[this.carPaint]) this.carPaint = VEHICLES[this.carType].paint
    this.trafficMax = trafficMax
    this.traffic = new Traffic(this.gen, { leftHand: this.options.leftHand, max: trafficMax, seed: save.seed ^ 0x5eed })
    this.traffic.parkedShare = this.options.parked / 100
    this.traffic.density = density(this.options.traffic)
    this.traffic.cruise = this.options.tspeed
    this.car = new Vehicle(VEHICLES[this.carType])
    this.car.setFeel(this.options.feel, this.options.steer)
    this.fitCar()
    if (save.started) this.car.place(save.x, save.z, save.yaw, this.gen)
    else this.toPad(0, 0)
    computeEnv(this.tod, this.env)
    this.lookAround()
  }

  setTiles(t: TileSource | null): void {
    this.tiles = t
  }

  setTrafficMax(n: number): void {
    this.trafficMax = n
    this.traffic.max = n
  }

  /* ================================================================== */
  /* One frame                                                          */
  /* ================================================================== */

  /** Advances the world by `dt` seconds. `run` is false while a panel holds the game still. */
  step(dt: number, input: DriveInput, run: boolean): void {
    this.ev.clear()
    if (!run || dt <= 0) return
    this.time += dt
    this.seconds += dt
    const car = this.car
    const col = this.col

    // Collisions: the tiles' walls and trunks, then every other car.
    col.nCircles = 0
    col.nBoxes = 0
    col.nCars = 0
    col.nHits = 0
    const sp = Math.abs(car.speed)
    if (this.tiles) this.tiles.gather(col, car.pos[0], car.pos[2], 16 + sp * 0.3 + car.spec.len)
    this.traffic.fillColliders(col)
    this.weather.step(dt, this.options.weather, this.dry)
    if (this.weather.news) this.note(this.weather.news, 'info')
    car.wet = this.weather.wet
    car.step(dt, this.gen, this.mode === 'garage' ? IDLE : input, col, this.ev)
    this.traffic.applyHits(col, this.ev)

    const p = this.probe
    const yaw = car.yaw
    p.x = car.pos[0] + Math.sin(yaw) * this.centreZ
    p.y = car.pos[1]
    p.z = car.pos[2] + Math.cos(yaw) * this.centreZ
    p.yaw = yaw
    p.vx = car.vel[0]
    p.vz = car.vel[2]
    p.speed = car.speed
    p.horn = this.horn && this.mode === 'drive'
    p.siren = p.horn && car.spec.livery === 'police'
    this.parkT -= dt
    if (this.parkT <= 0 && this.tiles) {
      // Only the parked cars the player could touch soon are taken up; the renderer draws the rest from the tiles.
      this.parkT = 0.25
      this.traffic.syncParked(this.parkedBuf, this.tiles.parked(this.parkedBuf, p.x, p.z, 26 + Math.min(40, Math.abs(car.speed) * 1.2)))
    }
    this.traffic.step(dt, this.time, p, col, this.ev)

    this.clock(dt)
    this.count(dt)

    // A car in the lake, or one that has somehow left the world, is put back on a road.
    if (car.flooded) {
      this.resetToRoad()
      this.note('Pulled out of the water.', 'info')
    } else if (!(car.pos[1] > -80 && car.pos[1] < 3000)) {
      this.resetToRoad()
    }

    this.findPad()
    this.slow -= dt
    if (this.slow <= 0) {
      this.slow = 1
      this.lookAround()
    }
  }

  private clock(dt: number): void {
    const mode = this.options.clock
    if (mode === 'cycle') {
      // At the usual pace, twenty minutes of day and three of night.
      const night = this.tod > 20.5 || this.tod < 4.5
      this.tod += dt * (night ? 0.044 : 0.0133) * (this.options.pace === 0 ? 0.5 : this.options.pace === 2 ? 2 : 1)
    } else {
      const want = mode === 'day' ? 13 : mode === 'sunset' ? 18.2 : 23.5
      let d = want - this.tod
      if (d > 12) d -= 24
      else if (d < -12) d += 24
      const stepH = dt * 2.5
      this.tod += d > stepH ? stepH : d < -stepH ? -stepH : d
    }
    if (this.tod >= 24) this.tod -= 24
    else if (this.tod < 0) this.tod += 24
    computeEnv(this.tod, this.env)
    this.headlights = this.lightsMode === 1 || (this.lightsMode === 0 && this.env.night > 0.3)
    // Fewer people are out at night.
    this.traffic.density = density(this.options.traffic) * (1 - 0.3 * this.env.night)
  }

  private count(dt: number): void {
    const car = this.car
    const st = this.stats
    const sp = Math.abs(car.speed)
    if (this.mode === 'drive' && car.grounded > 0 && sp > 0.5) {
      const d = sp * dt
      st.dist += d
      const id = car.spec.id
      st.byCar[id] = (st.byCar[id] ?? 0) + d
      let loose = 0
      for (let w = 0; w < 4; w++) {
        const m = car.wheelMat[w]
        if (car.wheelOn[w] && m !== M_ASPHALT && m !== M_PAVE && m !== M_DIRT) loose++
      }
      if (loose >= 3) st.off += d
      if (sp > 8 && Math.abs(car.slipAngle) > 0.35) st.drift += d
    }
    if (sp > st.top) st.top = sp
    const ev = this.ev
    for (let i = 0; i < ev.n; i++) {
      const t = ev.type(i)
      if (t === EV_LAND) {
        if (ev.a(i) > st.air) st.air = ev.a(i)
        if (ev.a(i) > 0.6) st.jumps++
      } else if (t === EV_IMPACT) {
        if (ev.a(i) > 3) st.crashes++
      } else if (t === EV_FLIP) {
        this.note('Back on your wheels.', 'info')
      }
    }
  }

  /** Once a second: where are we, what is near, and has a goal been reached? */
  private lookAround(): void {
    const gen = this.gen
    const x = this.car.pos[0]
    const z = this.car.pos[2]
    const here = gen.nodeAt(x, z)

    // Garage pads of the nodes round here, for the beacons and the prompt.
    this.pads.length = 0
    this.nBeacons = 0
    for (let dj = -1; dj <= 1; dj++) {
      for (let di = -1; di <= 1; di++) {
        const nd = gen.node(here.i + di, here.j + dj)
        if (nd.kind < N_TOWN) continue
        const L = gen.layout(nd.i, nd.j)
        if (!L.pad || this.nBeacons >= MAX_BEACONS) continue
        const pad: PadRef = { i: nd.i, j: nd.j, x: nd.x + L.pad.u, y: nd.h + CURB, z: nd.z + L.pad.v, yaw: L.pad.yaw, name: L.name }
        this.pads.push(pad)
        const o = this.nBeacons++ * 3
        this.beacons[o] = pad.x
        this.beacons[o + 1] = pad.y
        this.beacons[o + 2] = pad.z
      }
    }

    // The place we are in, and whether it is new to us.
    if (here.kind !== N_CROSS && Math.abs(x - here.x) <= here.R + 24 && Math.abs(z - here.z) <= here.R + 24) {
      const L = gen.layout(here.i, here.j)
      this.placeName = L.name
      const key = `${here.i},${here.j}`
      if (!this.places.has(key) && this.places.size < MAX_PLACES) {
        this.places.add(key)
        this.stats.places++
        if (here.kind >= N_CITY) this.stats.cities++
        if (this.started) this.note(`Welcome to ${L.name}`, 'good')
        this.dirty = true
      }
    } else {
      this.placeName = ''
    }

    const F = this.F
    gen.fields(x, z, F)
    this.dry = F.d
    let bit = 0
    if (F.gz > 0.6) bit = BIOME_GORGE
    else if (F.mtn > 0.6) bit = BIOME_MOUNTAIN
    else if (F.s > 0.6) bit = BIOME_SNOW
    else if (F.d > 0.6) bit = BIOME_DESERT
    else if (F.f > 0.6) bit = F.jg > 0.5 * F.f ? BIOME_JUNGLE : F.au > 0.5 * F.f ? BIOME_AUTUMN : BIOME_FOREST
    else if (F.p > 0.6) bit = F.sv > 0.5 * F.p ? BIOME_SAVANNA : F.bl > 0.5 * F.p ? BIOME_BLOSSOM : BIOME_PLAINS
    this.stats.biomes |= bit
    this.biome = gen.biomeName(x, z)

    for (const g of newlyDone(this.stats, this.done)) {
      this.done.add(g.id)
      this.note(`Goal reached: ${g.title}`, 'good')
      if (g.reward) this.note(`New paint: ${paintName(g.reward)}`, 'good')
      this.dirty = true
    }
    this.paintsOpen = openPaints(this.done)
  }

  private findPad(): void {
    const car = this.car
    this.pad = null
    if (this.mode !== 'drive' || Math.abs(car.speed) > 5) return
    const x = car.pos[0]
    const z = car.pos[2]
    for (let q = 0; q < this.pads.length; q++) {
      const p = this.pads[q]
      const dx = p.x - x
      const dz = p.z - z
      if (dx * dx + dz * dz < 36) {
        this.pad = p
        return
      }
    }
  }

  private note(text: string, tone: Note['tone']): void {
    if (this.notes.length < 6) this.notes.push({ text, tone })
  }

  /* ================================================================== */
  /* Moving the car about                                               */
  /* ================================================================== */

  private fitCar(): void {
    const s = this.car.spec
    this.probe.halfLen = s.len / 2
    this.probe.halfWid = s.wid / 2
    // The body's middle sits this far behind the model origin.
    this.centreZ = s.len / 2 - s.wheelbase / 2 - s.frontOver
  }

  /** Sets the car on the garage pad of a node, or in the middle of it if it has none. */
  private toPad(i: number, j: number): void {
    const L = this.gen.layout(i, j)
    const nd = L.info
    if (L.pad) this.car.place(nd.x + L.pad.u, nd.z + L.pad.v, L.pad.yaw, this.gen)
    else this.car.place(nd.x + (this.options.leftHand ? -1.8 : 1.8), nd.z + 14, 0, this.gen)
  }

  /** Puts the car back on the nearest road, facing the way it was heading. */
  resetToRoad(): void {
    const gen = this.gen
    const car = this.car
    const x = car.pos[0]
    const z = car.pos[2]
    const yaw = car.yaw
    const fx = -Math.sin(yaw)
    const fz = -Math.cos(yaw)
    const side = this.options.leftHand ? -1 : 1
    let bx = x
    let bz = z
    let byaw = yaw
    let best = Infinity
    const nd = gen.nodeAt(x, z)
    const u = x - nd.x
    const v = z - nd.z
    if (Math.abs(u) <= nd.R + 40 && Math.abs(v) <= nd.R + 40) {
      const L = gen.layout(nd.i, nd.j)
      for (const s of L.streets) {
        const mid = (s.a + s.b) / 2
        const lo = s.b - s.a > 14 ? s.a + 6 : mid
        const hi = s.b - s.a > 14 ? s.b - 6 : mid
        const want = s.axis === 0 ? u : v
        const along = want < lo ? lo : want > hi ? hi : want
        const cu = s.axis === 0 ? along : s.c
        const cv = s.axis === 0 ? s.c : along
        const d = Math.hypot(u - cu, v - cv)
        if (d >= best) continue
        best = d
        const dir = (s.axis === 0 ? fx : fz) >= 0 ? 1 : -1
        const dx = s.axis === 0 ? dir : 0
        const dz = s.axis === 0 ? 0 : dir
        const off = side * (s.med + Math.min(LANE_W[s.cls] * 0.5 * gen.roadScale, s.hw - s.med - 1.2))
        bx = nd.x + cu - dz * off
        bz = nd.z + cv + dx * off
        byaw = Math.atan2(-dx, -dz)
      }
    }
    const hit = gen.nearestRoad(x, z)
    if (hit.edge && hit.d < best) {
      const e = hit.edge
      const k = hit.k
      let dx = e.tx[k]
      let dz = e.tz[k]
      if (dx * fx + dz * fz < 0) {
        dx = -dx
        dz = -dz
      }
      const off = side * (medAt(e, k, hit.t) + Math.min(LANE_W[e.cls] * 0.5 * gen.roadScale, e.hw - 1.2))
      bx = e.px[k] + (e.px[k + 1] - e.px[k]) * hit.t - dz * off
      bz = e.pz[k] + (e.pz[k + 1] - e.pz[k]) * hit.t + dx * off
      byaw = Math.atan2(-dx, -dz)
    }
    car.place(bx, bz, byaw, gen)
    // Never set the car down inside someone else's.
    const cars = this.traffic.cars
    for (let q = 0; q < cars.length; q++) {
      const c = cars[q]
      if (c.active && (c.x - bx) * (c.x - bx) + (c.z - bz) * (c.z - bz) < 100) {
        this.traffic.reset()
        break
      }
    }
  }

  /** Fast travel to a place's garage. */
  travel(i: number, j: number): void {
    this.mode = 'drive'
    this.toPad(i, j)
    this.traffic.reset()
    this.lookAround()
    this.dirty = true
  }

  /* ================================================================== */
  /* The garage                                                         */
  /* ================================================================== */

  /** Rolls the car onto a pad and opens the garage there. */
  enterGarage(pad: PadRef): void {
    this.mode = 'garage'
    this.car.place(pad.x, pad.z, pad.yaw, this.gen)
    this.pad = pad
  }

  /** Opens the garage of the node the car is in — the first time the game is played. */
  enterHomeGarage(): void {
    const L = this.gen.layout(0, 0)
    if (!L.pad) return
    const nd = L.info
    this.enterGarage({ i: 0, j: 0, x: nd.x + L.pad.u, y: nd.h + CURB, z: nd.z + L.pad.v, yaw: L.pad.yaw, name: L.name })
  }

  leaveGarage(): void {
    this.mode = 'drive'
    this.started = true
    this.dirty = true
  }

  /** Swaps the car for another, standing where this one stands. */
  setVehicle(type: number): void {
    if (type === this.carType || type < 0 || type >= VEHICLES.length) return
    const old = this.car
    const x = old.pos[0]
    const z = old.pos[2]
    const yaw = old.yaw
    this.carType = type
    this.car = new Vehicle(VEHICLES[type])
    this.car.setFeel(this.options.feel, this.options.steer)
    this.fitCar()
    this.car.place(x, z, yaw, this.gen)
    this.dirty = true
  }

  setPaint(paint: number): void {
    if (paint < 0 || paint >= PAINTS.length || !this.paintsOpen[paint]) return
    this.carPaint = paint
    this.dirty = true
  }

  /** Lamps: automatic, on, off, round again. Returns what the HUD should say. */
  cycleLights(): string {
    this.lightsMode = (this.lightsMode + 1) % 3
    return this.lightsMode === 0 ? 'Headlights: automatic' : this.lightsMode === 1 ? 'Headlights: on' : 'Headlights: off'
  }

  /* ================================================================== */
  /* Options and worlds                                                 */
  /* ================================================================== */

  setOptions(patch: Partial<GameOptions>): void {
    const side = this.options.leftHand
    Object.assign(this.options, patch)
    this.traffic.parkedShare = this.options.parked / 100
    if (this.options.leftHand !== side) this.newTraffic()
    this.car.setFeel(this.options.feel, this.options.steer)
    this.traffic.density = density(this.options.traffic)
    this.traffic.cruise = this.options.tspeed
    this.dirty = true
  }

  private newTraffic(): void {
    this.traffic = new Traffic(this.gen, { leftHand: this.options.leftHand, max: this.trafficMax, seed: this.seed ^ 0x5eed })
    this.traffic.parkedShare = this.options.parked / 100
    this.traffic.density = density(this.options.traffic)
    this.traffic.cruise = this.options.tspeed
  }

  /** A fresh world: the map and the places found go, everything else stays. */
  newWorld(seed: number, world: WorldSettings): void {
    this.seed = seed | 0
    this.gen = new WorldGen(this.seed, world)
    this.places.clear()
    this.newTraffic()
    this.mode = 'drive'
    this.toPad(0, 0)
    this.lookAround()
    this.dirty = true
  }

  /* ================================================================== */
  /* For the menu and the save                                          */
  /* ================================================================== */

  goals(): GoalView[] {
    return goalViews(this.stats, this.done)
  }

  /** The places found, nearest first. */
  placeViews(): PlaceView[] {
    const out: PlaceView[] = []
    const x = this.car.pos[0]
    const z = this.car.pos[2]
    for (const key of this.places) {
      const c = key.indexOf(',')
      const i = Number(key.slice(0, c))
      const j = Number(key.slice(c + 1))
      if (!Number.isInteger(i) || !Number.isInteger(j)) continue
      const L = this.gen.layout(i, j)
      if (!L.name) continue
      out.push({
        name: L.name,
        kind: KIND_NAME[L.info.kind],
        distance: Math.hypot(L.info.x - x, L.info.z - z),
        hasGarage: L.pad !== null,
        i,
        j,
      })
    }
    out.sort((a, b) => a.distance - b.distance)
    return out
  }

  statLines(): { label: string; value: string }[] {
    const st = this.stats
    const mph = this.options.units === 'mph'
    const dist = (m: number): string => (mph ? `${(m / 1609.344).toFixed(1)} mi` : `${(m / 1000).toFixed(1)} km`)
    const h = Math.floor(this.seconds / 3600)
    const min = Math.floor((this.seconds % 3600) / 60)
    return [
      { label: 'Time played', value: h > 0 ? `${h} h ${min} min` : `${min} min` },
      { label: 'Distance driven', value: dist(st.dist) },
      { label: 'Off the road', value: dist(st.off) },
      { label: 'Top speed', value: mph ? `${Math.round(st.top * 2.23694)} mph` : `${Math.round(st.top * 3.6)} km/h` },
      { label: 'Longest jump', value: `${st.air.toFixed(1)} s` },
      { label: 'Sliding', value: mph ? `${Math.round(st.drift * 3.28084)} ft` : `${Math.round(st.drift)} m` },
      { label: 'Places found', value: String(st.places) },
      { label: 'Bumps and scrapes', value: String(st.crashes) },
    ]
  }

  toSave(version: number): SaveData {
    return {
      version,
      seed: this.seed,
      options: { ...this.options },
      car: VEHICLES[this.carType].id,
      paint: PAINTS[this.carPaint].id,
      x: this.car.pos[0],
      z: this.car.pos[2],
      yaw: this.car.yaw,
      tod: this.tod,
      seconds: this.seconds,
      stats: this.stats,
      places: Array.from(this.places),
      done: Array.from(this.done),
      hints: this.hints,
      started: this.started,
      gen: WORLD_GEN,
      world: this.gen.world,
      optionsRev: OPTIONS_REV,
    }
  }
}
