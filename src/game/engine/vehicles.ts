/**
 * The garage: every vehicle in the game, and every paint.
 *
 * All of them are open from the first minute. The names are made up; none is
 * a real make or model. Sizes are in metres and are shared by the physics,
 * the car models and the traffic, so they are not to be changed lightly.
 */
import { ULTRA_PAINTS, ULTRAS } from './ultras'
import { THEME_PAINTS, THEMES } from './themes'

export type BodyStyle =
  | 'hatch' | 'sedan' | 'coupe' | 'super' | 'muscle' | 'suv' | 'pickup' | 'rugged'
  | 'van' | 'bus' | 'truck' | 'buggy' | 'monster' | 'classic'
  /* The supercars (engine/supercars.ts): a long-tailed hypercar, a front-engined grand tourer, a
     winged track car, a flat seventies wedge and an open-topped roadster. */
  | 'hyper' | 'gt' | 'track' | 'wedge' | 'roadster'

export interface VehicleSpec {
  id: string
  name: string
  /** Class shown in the garage: "City car". */
  kind: string
  /** One line that sells it. */
  blurb: string
  style: BodyStyle
  /** Extra dress: a police light bar and doors, or a taxi roof sign. */
  livery: 'none' | 'police' | 'taxi'

  /* ---- size (fixed) ---- */
  len: number
  wid: number
  hgt: number
  wheelbase: number
  /** Distance between the wheel centres across the car. */
  track: number
  wheelR: number
  wheelW: number
  /** Ground clearance under the sills. */
  clearance: number
  /** Nose to front axle. The tail overhang is len - wheelbase - frontOver. */
  frontOver: number
  /** The model's fixed second colour (C_TRIM), sRGB. */
  trim: [number, number, number]
  /** Paint it wears in the showroom and in traffic when nothing else is chosen. */
  paint: number

  /* ---- performance (fixed: the garage quotes them) ---- */
  /** kg */
  mass: number
  /** kW */
  power: number
  /** km/h on a level road. */
  topSpeed: number
  drive: 'fwd' | 'rwd' | 'awd'

  /* ---- feel (tuned by the physics) ---- */
  /** Tyre grip on dry tarmac (friction coefficient). */
  grip: number
  /** 0..1 — how little loose ground slows it and robs its grip. */
  offroad: number
  /** Hardest braking, in g. */
  brake: number
  /** Front wheel lock, degrees. */
  steerLock: number
  /** Bump travel of the suspension. */
  susTravel: number
  /** Ride frequency, Hz, and damping ratio. */
  susHz: number
  susDamp: number
  /** 0..1 — how much the body leans in a corner. */
  roll: number
  /** Height of the centre of mass over the ground at rest. */
  comH: number
  /** 0..1 — how readily the tail steps out under power. */
  slide: number
  gears: number
  redline: number
  idle: number
  /** Cylinders, for the engine note. */
  cyl: number

  /** How often it turns up in traffic; 0 never. */
  traffic: number

  /* ---- optional; the physics picks a value from the layout when one is left out ---- */
  /** Downforce at top speed as a share of the car's weight: 0 none, 0.5 a winged supercar, 1+ a track car. */
  downforce?: number
  /** Share of the weight on the front axle at rest: 0.4 mid-engined .. 0.62 nose-heavy. */
  frontWeight?: number
  /** Share of the drive sent to the front axle of an all-wheel-drive car. */
  frontDrive?: number
  /** Seconds a gear change takes. */
  shiftTime?: number
  /** Spokes on each rim (5 when left out). */
  spokes?: number
  /** An ultra car (ultras.ts): it always wears its own livery — `paint`, with `trim` as the second colour. */
  ultra?: boolean
  /** The livery's name, for the garage. */
  livName?: string
  /** An ultra car with a choice of factory liveries: their paint ids (the first is its own). */
  liveries?: string[]
  /** The one hero car: drawn with the most detail and its own moving parts. */
  hero?: boolean
  /** Colour of the rims and of their centre locks, sRGB (silver and grey when left out). */
  rims?: [number, number, number]
  hub?: [number, number, number]
  /** Brake calipers' colour, sRGB (red when left out; only cars with nitro show them). */
  calipers?: [number, number, number]
  /**
   * A livery printed on its model (a bus's, a taxi's, a patrol car's): the paints go over its body colour only, and
   * the garage offers the livery itself first (the FACTORY paint). Its name, body colour and band colour, sRGB.
   */
  own?: { name: string; rgb: [number, number, number]; band: [number, number, number] }
}

const GREY: [number, number, number] = [44, 46, 50]

const BASE: VehicleSpec[] = [
  {
    id: 'pebble', name: 'Pebble', kind: 'City car', blurb: 'Small, light and happy anywhere a road goes.',
    style: 'hatch', livery: 'none',
    len: 2.7, wid: 1.64, hgt: 1.51, wheelbase: 1.86, track: 1.29, wheelR: 0.272, wheelW: 0.19, clearance: 0.15, frontOver: 0.41,
    trim: GREY, paint: 10,
    mass: 1050, power: 62, topSpeed: 168, drive: 'fwd',
    grip: 0.98, offroad: 0.3, brake: 0.95, steerLock: 36, susTravel: 0.13, susHz: 1.7, susDamp: 0.5, roll: 0.6, comH: 0.52, slide: 0.1,
    gears: 5, redline: 6500, idle: 850, cyl: 3, traffic: 10,
  },
  {
    id: 'larkspur', name: 'Larkspur', kind: 'Saloon', blurb: 'The sensible one. Quiet, quick enough, never surprised.',
    style: 'sedan', livery: 'none',
    len: 4.75, wid: 1.75, hgt: 1.57, wheelbase: 2.95, track: 1.53, wheelR: 0.325, wheelW: 0.22, clearance: 0.14, frontOver: 0.82,
    trim: GREY, paint: 2,
    mass: 1520, power: 150, topSpeed: 228, drive: 'fwd',
    grip: 1.0, offroad: 0.3, brake: 1.0, steerLock: 35, susTravel: 0.13, susHz: 1.6, susDamp: 0.5, roll: 0.5, comH: 0.54, slide: 0.12,
    gears: 6, redline: 6500, idle: 800, cyl: 4, traffic: 10,
  },
  {
    id: 'summit', name: 'Summit', kind: 'SUV', blurb: 'Tall, calm and sure-footed when the tarmac runs out.',
    style: 'suv', livery: 'none',
    len: 4.85, wid: 2.03, hgt: 1.72, wheelbase: 3.01, track: 1.66, wheelR: 0.375, wheelW: 0.26, clearance: 0.22, frontOver: 0.87,
    trim: [38, 40, 44], paint: 3,
    mass: 2150, power: 220, topSpeed: 218, drive: 'awd',
    grip: 0.98, offroad: 0.7, brake: 0.95, steerLock: 35, susTravel: 0.2, susHz: 1.4, susDamp: 0.5, roll: 0.75, comH: 0.7, slide: 0.12,
    gears: 8, redline: 6000, idle: 750, cyl: 6, traffic: 8,
  },
  {
    id: 'hauler', name: 'Hauler', kind: 'Pickup', blurb: 'A working truck with a long bed and a short temper.',
    style: 'pickup', livery: 'none',
    len: 5.5, wid: 2.07, hgt: 2.13, wheelbase: 3.14, track: 1.51, wheelR: 0.394, wheelW: 0.27, clearance: 0.25, frontOver: 0.96,
    trim: [40, 42, 46], paint: 9,
    mass: 2350, power: 240, topSpeed: 190, drive: 'awd',
    grip: 0.92, offroad: 0.8, brake: 0.88, steerLock: 36, susTravel: 0.24, susHz: 1.35, susDamp: 0.48, roll: 0.8, comH: 0.76, slide: 0.25,
    gears: 6, redline: 5600, idle: 700, cyl: 8, traffic: 6,
  },
  {
    id: 'ridge', name: 'Ridge 4×4', kind: 'Off-roader', blurb: 'Short, square and unstoppable. Goes where the map is blank.',
    style: 'rugged', livery: 'none',
    len: 4.25, wid: 1.93, hgt: 1.81, wheelbase: 2.41, track: 1.43, wheelR: 0.36, wheelW: 0.28, clearance: 0.28, frontOver: 0.8,
    trim: [34, 36, 38], paint: 8,
    mass: 1900, power: 200, topSpeed: 165, drive: 'awd',
    grip: 0.9, offroad: 0.95, brake: 0.86, steerLock: 37, susTravel: 0.28, susHz: 1.3, susDamp: 0.5, roll: 0.85, comH: 0.78, slide: 0.15,
    gears: 5, redline: 5800, idle: 750, cyl: 6, traffic: 2,
  },
  {
    id: 'packhorse', name: 'Packhorse', kind: 'Van', blurb: 'A box on wheels. Slow, roomy and oddly good fun.',
    style: 'van', livery: 'none',
    len: 5.4, wid: 2.1, hgt: 2.27, wheelbase: 3.46, track: 1.8, wheelR: 0.385, wheelW: 0.23, clearance: 0.18, frontOver: 0.75,
    trim: [44, 46, 50], paint: 0,
    mass: 2300, power: 120, topSpeed: 165, drive: 'fwd',
    grip: 0.9, offroad: 0.35, brake: 0.85, steerLock: 38, susTravel: 0.16, susHz: 1.5, susDamp: 0.5, roll: 0.8, comH: 0.9, slide: 0.08,
    gears: 6, redline: 4600, idle: 750, cyl: 4, traffic: 7,
  },
  {
    id: 'dunerat', name: 'Dune Rat', kind: 'Buggy', blurb: 'Next to nothing between you and the sand. Light as a kite.',
    style: 'buggy', livery: 'none',
    len: 3.0, wid: 2.3, hgt: 1.45, wheelbase: 1.93, track: 2.15, wheelR: 0.378, wheelW: 0.27, clearance: 0.3, frontOver: 0.58,
    trim: [30, 30, 32], paint: 6,
    mass: 720, power: 115, topSpeed: 172, drive: 'rwd',
    grip: 0.95, offroad: 1.0, brake: 0.95, steerLock: 36, susTravel: 0.32, susHz: 1.5, susDamp: 0.55, roll: 0.6, comH: 0.56, slide: 0.5,
    gears: 5, redline: 7600, idle: 950, cyl: 4, traffic: 0,
  },
  {
    id: 'rallye', name: 'Rallye X', kind: 'Rally car', blurb: 'Four driven wheels and long legs. Quickest on the dirt.',
    style: 'hatch', livery: 'none',
    len: 4.05, wid: 1.48, hgt: 1.18, wheelbase: 2.44, track: 1.34, wheelR: 0.257, wheelW: 0.22, clearance: 0.19, frontOver: 0.73,
    trim: [236, 236, 232], paint: 9,
    mass: 1260, power: 235, topSpeed: 232, drive: 'awd',
    grip: 1.08, offroad: 0.85, brake: 1.15, steerLock: 35, susTravel: 0.2, susHz: 1.9, susDamp: 0.6, roll: 0.4, comH: 0.5, slide: 0.45,
    gears: 6, redline: 7800, idle: 950, cyl: 4, traffic: 0.6,
  },
  {
    id: 'heritage', name: "Heritage '58", kind: 'Classic', blurb: 'Soft springs, thin tyres and all the time in the world.',
    style: 'classic', livery: 'none',
    len: 4.6, wid: 1.74, hgt: 1.34, wheelbase: 2.79, track: 1.57, wheelR: 0.326, wheelW: 0.17, clearance: 0.17, frontOver: 0.65,
    trim: [232, 226, 210], paint: 11,
    mass: 1280, power: 70, topSpeed: 148, drive: 'rwd',
    grip: 0.85, offroad: 0.3, brake: 0.75, steerLock: 36, susTravel: 0.15, susHz: 1.4, susDamp: 0.4, roll: 0.9, comH: 0.6, slide: 0.4,
    gears: 4, redline: 5200, idle: 700, cyl: 6, traffic: 0.5,
  },
  {
    id: 'warden', name: 'Warden', kind: 'Patrol car', blurb: 'Lights, siren and a tuned saloon underneath. Hold the horn.',
    style: 'sedan', livery: 'police',
    len: 4.85, wid: 1.66, hgt: 1.51, wheelbase: 2.55, track: 1.41, wheelR: 0.281, wheelW: 0.24, clearance: 0.15, frontOver: 1.07,
    trim: [236, 236, 232], paint: 1,
    mass: 1680, power: 265, topSpeed: 252, drive: 'rwd',
    grip: 1.06, offroad: 0.35, brake: 1.1, steerLock: 35, susTravel: 0.13, susHz: 1.8, susDamp: 0.55, roll: 0.4, comH: 0.54, slide: 0.3,
    gears: 6, redline: 6600, idle: 800, cyl: 8, traffic: 0.35,
    own: { name: 'Patrol livery', rgb: [16, 16, 18], band: [238, 238, 236] },
  },
  {
    id: 'cab', name: 'City Cab', kind: 'Taxi', blurb: 'Knows every street. A big, soft saloon built to last.',
    style: 'sedan', livery: 'taxi',
    len: 4.8, wid: 1.82, hgt: 1.65, wheelbase: 2.89, track: 1.51, wheelR: 0.327, wheelW: 0.21, clearance: 0.15, frontOver: 0.79,
    trim: [26, 26, 28], paint: 6,
    mass: 1560, power: 112, topSpeed: 190, drive: 'rwd',
    grip: 0.96, offroad: 0.3, brake: 0.95, steerLock: 37, susTravel: 0.14, susHz: 1.5, susDamp: 0.5, roll: 0.6, comH: 0.56, slide: 0.15,
    gears: 5, redline: 5800, idle: 750, cyl: 4, traffic: 3,
    own: { name: 'Taxi livery', rgb: [214, 156, 30], band: [24, 24, 24] },
  },
  {
    id: 'townliner', name: 'Townliner', kind: 'City bus', blurb: 'Twelve metres and eleven tonnes. Mind the corners.',
    style: 'bus', livery: 'none',
    len: 10.0, wid: 2.4, hgt: 2.53, wheelbase: 6.07, track: 1.68, wheelR: 0.436, wheelW: 0.3, clearance: 0.3, frontOver: 1.93,
    trim: [236, 236, 232], paint: 0,
    mass: 11500, power: 215, topSpeed: 108, drive: 'rwd',
    grip: 0.85, offroad: 0.25, brake: 0.7, steerLock: 42, susTravel: 0.18, susHz: 1.25, susDamp: 0.55, roll: 0.7, comH: 1.25, slide: 0.05,
    gears: 6, redline: 2500, idle: 600, cyl: 6, traffic: 1.5,
    own: { name: 'City livery', rgb: [236, 236, 232], band: [22, 62, 150] },
  },
  {
    id: 'bulwark', name: 'Bulwark', kind: 'Box truck', blurb: 'Eight tonnes of freight. Slow to start, slower to stop.',
    style: 'truck', livery: 'none',
    len: 5.8, wid: 2.38, hgt: 2.75, wheelbase: 3.22, track: 1.72, wheelR: 0.359, wheelW: 0.3, clearance: 0.32, frontOver: 1.17,
    trim: [232, 232, 228], paint: 4,
    mass: 8200, power: 260, topSpeed: 128, drive: 'rwd',
    grip: 0.85, offroad: 0.35, brake: 0.72, steerLock: 40, susTravel: 0.2, susHz: 1.3, susDamp: 0.55, roll: 0.7, comH: 1.3, slide: 0.05,
    gears: 8, redline: 2800, idle: 600, cyl: 6, traffic: 2.5,
  },
  {
    id: 'colossus', name: 'Colossus', kind: 'Monster truck', blurb: 'Tyres taller than a hatchback. Nothing is in its way.',
    style: 'monster', livery: 'none',
    len: 5.0, wid: 3.49, hgt: 3.3, wheelbase: 3.17, track: 2.66, wheelR: 0.805, wheelW: 0.75, clearance: 1.0, frontOver: 0.98,
    trim: [30, 30, 34], paint: 7,
    mass: 4300, power: 520, topSpeed: 150, drive: 'awd',
    grip: 0.95, offroad: 1.0, brake: 0.85, steerLock: 30, susTravel: 0.6, susHz: 1.0, susDamp: 0.45, roll: 1.0, comH: 1.45, slide: 0.2,
    gears: 4, redline: 6800, idle: 900, cyl: 8, traffic: 0,
  },
]

/** Every vehicle, in garage order, the ultra cars last. Saves name a car by id, never by place (a car no longer here falls back to the first). */
export const VEHICLES: VehicleSpec[] = [...BASE, ...ULTRAS]

export interface Paint {
  id: string
  name: string
  /** sRGB 0..255. */
  rgb: [number, number, number]
  /** 0 flat colour .. 1 metal. */
  metal: number
  /** 0 matt .. 1 mirror-clear lacquer. */
  gloss: number
  /** The goal that opens it; empty for the ones open from the start. */
  unlock: string
  /** An ultra car's own livery: never offered in the garage. */
  fixed?: boolean
  /** A colour-shift paint: the colour as the body turns away (mid) and at its edges (flip), sRGB. */
  mid?: [number, number, number]
  flip?: [number, number, number]
  /**
   * A two-tone theme: a second colour (sRGB) over part of the body. 'roof': above `at` (m from the ground), the
   * pillars and the roof; 'lower': below `at`, the sills and the bottom of the bumpers; 'stripes': twin stripes
   * nose to tail over the top, each `at` m wide, `gap` m apart.
   */
  tone?: { rgb: [number, number, number]; part: 'roof' | 'lower' | 'stripes'; at: number; gap?: number }
}

export const PAINTS: Paint[] = [
  { id: 'white', name: 'Arctic White', rgb: [236, 236, 232], metal: 0.1, gloss: 0.9, unlock: '' },
  { id: 'black', name: 'Jet Black', rgb: [18, 18, 20], metal: 0.3, gloss: 0.95, unlock: '' },
  { id: 'silver', name: 'Silver', rgb: [176, 180, 186], metal: 0.9, gloss: 0.9, unlock: '' },
  { id: 'gunmetal', name: 'Gunmetal', rgb: [78, 84, 92], metal: 0.8, gloss: 0.9, unlock: '' },
  { id: 'red', name: 'Racing Red', rgb: [196, 26, 30], metal: 0.2, gloss: 0.95, unlock: '' },
  { id: 'orange', name: 'Sunset Orange', rgb: [232, 98, 26], metal: 0.5, gloss: 0.9, unlock: '' },
  { id: 'yellow', name: 'Signal Yellow', rgb: [240, 196, 30], metal: 0.1, gloss: 0.9, unlock: '' },
  { id: 'lime', name: 'Citrus Green', rgb: [130, 200, 40], metal: 0.3, gloss: 0.9, unlock: '' },
  { id: 'green', name: 'Forest Green', rgb: [22, 74, 48], metal: 0.5, gloss: 0.9, unlock: '' },
  { id: 'blue', name: 'Ocean Blue', rgb: [24, 84, 170], metal: 0.6, gloss: 0.9, unlock: '' },
  { id: 'sky', name: 'Sky Blue', rgb: [96, 170, 226], metal: 0.3, gloss: 0.9, unlock: '' },
  { id: 'cream', name: 'Old Cream', rgb: [228, 214, 178], metal: 0.05, gloss: 0.85, unlock: '' },
  { id: 'purple', name: 'Night Purple', rgb: [62, 34, 110], metal: 0.7, gloss: 0.95, unlock: '' },
  { id: 'burgundy', name: 'Burgundy', rgb: [110, 22, 36], metal: 0.6, gloss: 0.95, unlock: '' },
  { id: 'matte', name: 'Matt Black', rgb: [30, 30, 32], metal: 0, gloss: 0.04, unlock: 'drive25' },
  { id: 'pearl', name: 'Pearl White', rgb: [246, 242, 234], metal: 0.95, gloss: 1, unlock: 'towns5' },
  { id: 'teal', name: 'Electric Teal', rgb: [20, 190, 180], metal: 0.8, gloss: 1, unlock: 'air2' },
  { id: 'candy', name: 'Candy Apple', rgb: [170, 10, 30], metal: 1, gloss: 1, unlock: 'drift500' },
  { id: 'chrome', name: 'Chrome', rgb: [222, 226, 232], metal: 1, gloss: 1, unlock: 'fast250' },
  { id: 'gold', name: 'Gold', rgb: [214, 172, 62], metal: 1, gloss: 1, unlock: 'drive100' },
  { id: 'rose', name: 'Rose Gold', rgb: [226, 152, 142], metal: 1, gloss: 1, unlock: 'allcars' },
]
/** The paints a player can pick; the ultra cars' liveries follow them. */
export const PICKABLE_PAINTS = PAINTS.length
PAINTS.push(...ULTRA_PAINTS, ...THEME_PAINTS)
/** A printed livery as its model has it (VehicleSpec.own): no paint over it. Any other car wears its own paint for it. */
PAINTS.push({ id: 'factory', name: 'Factory livery', rgb: [236, 236, 232], metal: 0.2, gloss: 0.9, unlock: '', fixed: true })
export const FACTORY = PAINTS.length - 1
// Each ultra car wears the livery named after it, and offers its two-tone themes after it.
ULTRAS.forEach((v) => {
  const i = PAINTS.findIndex((p) => p.id === `u-${v.id}`)
  if (i >= 0) v.paint = i
  const more = THEMES[v.id]
  if (more) v.liveries = [...(v.liveries ?? [`u-${v.id}`]), ...more]
})

/** Supercars, the hypercars and every ultra car carry nitro. */
export function hasNitro(v: VehicleSpec): boolean {
  return v.ultra === true || v.style === 'super' || v.style === 'hyper' || v.style === 'gt' || v.style === 'track' || v.style === 'wedge' || v.style === 'roadster'
}

/** The paint a car is drawn in: its own livery for an ultra car, else the chosen one. */
export function wornPaint(type: number, paint: number): number {
  const v = VEHICLES[type]
  if (!v) return paint
  // An ultra car wears its livery, or the other factory livery it offers when that is the one chosen.
  if (v.ultra) return v.liveries && v.liveries.includes(PAINTS[paint]?.id) ? paint : v.paint
  // An ultra car's livery never carries over to an ordinary car; a printed livery is only its own car's.
  if (paint === FACTORY) return v.own ? FACTORY : v.paint
  return paint < PICKABLE_PAINTS ? paint : v.paint
}

/** The liveries an ultra car offers, as paint indices (just its own when it has no choice). */
export function liveryChoices(type: number): number[] {
  const v = VEHICLES[type]
  if (!v || !v.ultra) return []
  return (v.liveries ?? []).map((id) => PAINTS.findIndex((p) => p.id === id)).filter((i) => i >= 0)
}

/** Paints traffic may wear, weighted toward the dull ones real roads are full of. */
export const TRAFFIC_PAINTS = [0, 0, 0, 1, 1, 2, 2, 2, 3, 3, 4, 9, 9, 10, 8, 13, 11, 5, 6, 12]

export function vehicleIndex(id: string): number {
  for (let i = 0; i < VEHICLES.length; i++) if (VEHICLES[i].id === id) return i
  return 0
}

export function paintIndex(id: string): number {
  for (let i = 0; i < PAINTS.length; i++) if (PAINTS[i].id === id) return i
  return 0
}

/** Four bars for the garage card, each 0..1. */
export function vehicleStats(v: VehicleSpec): { speed: number; accel: number; handling: number; offroad: number } {
  const c = (x: number): number => (x < 0.04 ? 0.04 : x > 1 ? 1 : x)
  const kwPerTonne = v.power / (v.mass / 1000)
  return {
    // Scaled so the fastest, fiercest and stickiest car in the garage just fills its bar.
    speed: c((v.topSpeed - 90) / 330),
    accel: c(Math.sqrt(kwPerTonne / 660)),
    handling: c((v.grip - 0.78) / 0.64 - (v.comH - 0.42) * 0.22),
    offroad: c(v.offroad),
  }
}
