/**
 * The saved game. The world itself is never stored — it is its seed — so a
 * save is small: where the car is, what it is, what the player has found and
 * done, and how long they have played.
 */
import { fixStats, newStats, type Stats } from './goals'
import { DEFAULT_WORLD, cleanWorld, type WorldSettings } from './consts'
import { DEFAULT_OPTIONS, PAD_LAYOUTS, type GameOptions } from './types'
import { VEHICLES } from './vehicles'

export interface SaveData {
  version: number
  seed: number
  options: GameOptions
  /** Vehicle and paint ids. */
  car: string
  paint: string
  /** Where the car stands, and its heading. */
  x: number
  z: number
  yaw: number
  /** Time of day, hours. */
  tod: number
  /** Seconds played, in all. */
  seconds: number
  stats: Stats
  /** Places found, as "i,j" node keys. */
  places: string[]
  /** Goals done. */
  done: string[]
  /** Times the controls reminder has been shown. */
  hints: number
  /** False until the player has first driven out of the garage. */
  started: boolean
  /** Which version of the world generator laid out this save's world (WORLD_GEN). */
  gen: number
  /** How this world was made. */
  world: WorldSettings
  /** The set of default options this save's options were chosen against (OPTIONS_REV). */
  optionsRev: number
}

/**
 * Raised when the default options change in a way every player should get: the options of an older save are then
 * set to the new defaults once (the car, the world and the progress are kept).
 */
export const OPTIONS_REV = 2

/**
 * Raised whenever the generator changes where things are. A save from an older
 * world keeps its car, paint, options, time, stats and goals, but the car goes
 * back to the first garage (its old spot may now be in a lake or a wall) and
 * the list of places found starts again.
 */
/** The traffic speeds the settings offer, km/h (0: each road's own limit). */
export const TRAFFIC_SPEEDS = [0, 100, 150, 200, 250, 300]

export const WORLD_GEN = 4

const MAX_PLACES = 4000

export function freshSave(version: number, seed: number, world: WorldSettings = DEFAULT_WORLD): SaveData {
  return {
    version,
    seed,
    options: { ...DEFAULT_OPTIONS },
    car: VEHICLES[1].id,
    paint: 'silver',
    x: 0,
    z: 0,
    yaw: 0,
    tod: 8.5,
    seconds: 0,
    stats: newStats(),
    places: [],
    done: [],
    hints: 0,
    started: false,
    gen: WORLD_GEN,
    world: { ...world, off: [...world.off] },
    optionsRev: OPTIONS_REV,
  }
}

function num(v: unknown, fallback: number): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback
}

function strings(v: unknown, max: number): string[] {
  if (!Array.isArray(v)) return []
  const out: string[] = []
  for (const s of v) {
    if (typeof s === 'string' && s.length < 40) out.push(s)
    if (out.length >= max) break
  }
  return out
}

/** Reads whatever was stored into a complete save, or null when it cannot be used. */
export function readSave(raw: unknown, version: number): SaveData | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (r.version !== version || typeof r.seed !== 'number' || !Number.isFinite(r.seed)) return null
  const o = (r.options && typeof r.options === 'object' && r.optionsRev === OPTIONS_REV ? r.options : {}) as Record<string, unknown>
  const options: GameOptions = {
    units: o.units === 'mph' ? 'mph' : 'kmh',
    camera: Math.max(0, Math.min(3, Math.round(num(o.camera, DEFAULT_OPTIONS.camera)))),
    // Older saves kept four steps (0..3) where the slider now runs 0..100.
    traffic: Math.max(0, Math.min(100, Math.round(typeof o.traffic === 'number' && o.traffic <= 3 && o.parked === undefined && Number.isInteger(o.traffic) ? [0, 35, 60, 92][o.traffic] : num(o.traffic, DEFAULT_OPTIONS.traffic)))),
    parked: Math.max(0, Math.min(100, Math.round(num(o.parked, DEFAULT_OPTIONS.parked)))),
    clock: o.clock === 'day' || o.clock === 'sunset' || o.clock === 'night' ? o.clock : 'cycle',
    // There were four levels once (3 was Ultra): a save that chose it gets High.
    quality: Math.max(-1, Math.min(2, Math.round(num(o.quality, DEFAULT_OPTIONS.quality)))),
    leftHand: o.leftHand === true,
    feel: Math.max(0, Math.min(2, Math.round(num(o.feel, DEFAULT_OPTIONS.feel)))),
    steer: Math.max(0, Math.min(2, Math.round(num(o.steer, DEFAULT_OPTIONS.steer)))),
    view: Math.max(0, Math.min(2, Math.round(num(o.view, DEFAULT_OPTIONS.view)))),
    wheel: o.wheel !== false,
    map: Math.max(0, Math.min(2, Math.round(num(o.map, DEFAULT_OPTIONS.map)))),
    pace: Math.max(0, Math.min(2, Math.round(num(o.pace, DEFAULT_OPTIONS.pace)))),
    // A save that held the old snow weather goes back to changing.
    weather: (['change', 'clear', 'cloudy', 'rain', 'heavy', 'storm', 'fog'] as const).find((w) => w === o.weather) ?? 'change',
    layers: Math.max(0, Math.min(15, Math.round(num(o.layers, DEFAULT_OPTIONS.layers)))),
    nitro: o.nitro !== false,
    tilt: o.tilt === true,
    tiltSens: Math.max(0, Math.min(100, Math.round(num(o.tiltSens, DEFAULT_OPTIONS.tiltSens)))),
    tspeed: TRAFFIC_SPEEDS.includes(num(o.tspeed, 0)) ? num(o.tspeed, 0) : 0,
    // A save from before the layouts steered by tilt with the pedals, or by the slider.
    pad: PAD_LAYOUTS.find((k) => k === o.pad) ?? (o.tilt === true ? 'tilt' : DEFAULT_OPTIONS.pad),
    hand: o.hand === 'right' || o.hand === 'left' ? o.hand : DEFAULT_OPTIONS.hand,
    padSize: Math.max(0, Math.min(100, Math.round(num(o.padSize, DEFAULT_OPTIONS.padSize)))),
    padAlpha: Math.max(0, Math.min(100, Math.round(num(o.padAlpha, DEFAULT_OPTIONS.padAlpha)))),
    autoGas: o.autoGas === true,
  }
  let tod = num(r.tod, 8.5) % 24
  if (tod < 0) tod += 24
  return {
    version,
    seed: r.seed | 0,
    options,
    car: typeof r.car === 'string' ? r.car : VEHICLES[1].id,
    paint: typeof r.paint === 'string' ? r.paint : 'silver',
    x: num(r.x, 0),
    z: num(r.z, 0),
    yaw: num(r.yaw, 0),
    tod,
    seconds: Math.max(0, num(r.seconds, 0)),
    stats: fixStats(r.stats as Partial<Stats> | undefined),
    places: r.gen === WORLD_GEN ? strings(r.places, MAX_PLACES) : [],
    done: strings(r.done, 200),
    hints: Math.max(0, num(r.hints, 0)),
    started: r.started === true && r.gen === WORLD_GEN,
    gen: WORLD_GEN,
    world: cleanWorld(r.world),
    optionsRev: OPTIONS_REV,
  }
}

export { MAX_PLACES }
