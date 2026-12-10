/**
 * What the game counts, and the goals built on those counts.
 *
 * Every vehicle is open from the start, so goals never lock a car away: the
 * ones with a reward open a special paint, the rest are just for the list.
 */
import type { GoalView } from './types'
import { PAINTS, VEHICLES } from './vehicles'

export interface Stats {
  /** Metres driven, in all and off the road. */
  dist: number
  off: number
  /** Fastest speed reached, m/s. */
  top: number
  /** Longest single jump, seconds in the air. */
  air: number
  /** Metres spent sliding sideways. */
  drift: number
  jumps: number
  crashes: number
  /** Metres driven in each vehicle, by vehicle id. */
  byCar: Record<string, number>
  /** Biomes seen, as bits (see BIOME_*). */
  biomes: number
  /** Places found, and how many of them are cities. */
  places: number
  cities: number
}

export const BIOME_PLAINS = 1
export const BIOME_FOREST = 2
export const BIOME_DESERT = 4
export const BIOME_SNOW = 8
export const BIOME_MOUNTAIN = 16
export const BIOME_SAVANNA = 32
export const BIOME_BLOSSOM = 64
export const BIOME_AUTUMN = 128
export const BIOME_GORGE = 256
export const BIOME_JUNGLE = 512
const ALL_BIOMES = BIOME_PLAINS | BIOME_FOREST | BIOME_DESERT | BIOME_SNOW | BIOME_MOUNTAIN | BIOME_SAVANNA | BIOME_BLOSSOM | BIOME_AUTUMN | BIOME_GORGE | BIOME_JUNGLE

export function newStats(): Stats {
  return { dist: 0, off: 0, top: 0, air: 0, drift: 0, jumps: 0, crashes: 0, byCar: {}, biomes: 0, places: 0, cities: 0 }
}

/** Fills in anything a stored record lacks, so old saves keep loading. */
export function fixStats(s: Partial<Stats> | undefined): Stats {
  const d = newStats()
  if (!s) return d
  const num = (v: unknown, fallback: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : fallback)
  d.dist = num(s.dist, 0)
  d.off = num(s.off, 0)
  d.top = num(s.top, 0)
  d.air = num(s.air, 0)
  d.drift = num(s.drift, 0)
  d.jumps = num(s.jumps, 0)
  d.crashes = num(s.crashes, 0)
  d.biomes = num(s.biomes, 0) | 0
  d.places = num(s.places, 0)
  d.cities = num(s.cities, 0)
  if (s.byCar && typeof s.byCar === 'object') {
    for (const v of VEHICLES) {
      const m = (s.byCar as Record<string, unknown>)[v.id]
      if (typeof m === 'number' && Number.isFinite(m)) d.byCar[v.id] = m
    }
  }
  return d
}

interface GoalDef {
  id: string
  title: string
  detail: string
  /** Paint id it opens, or ''. */
  reward: string
  target: number
  value: (s: Stats) => number
}

function bits(n: number): number {
  let c = 0
  for (let b = n & ALL_BIOMES; b; b >>= 1) c += b & 1
  return c
}

function carsDriven(s: Stats): number {
  let c = 0
  for (const v of VEHICLES) if ((s.byCar[v.id] ?? 0) >= 1000) c++
  return c
}

export const GOALS: GoalDef[] = [
  { id: 'first', title: 'Out of the garage', detail: 'Drive your first kilometre.', reward: '', target: 1000, value: (s) => s.dist },
  { id: 'drive25', title: 'Road trip', detail: 'Drive 25 km.', reward: 'matte', target: 25000, value: (s) => s.dist },
  { id: 'towns5', title: 'Tourist', detail: 'Find 5 villages, towns or cities.', reward: 'pearl', target: 5, value: (s) => s.places },
  { id: 'air2', title: 'Airborne', detail: 'Stay in the air for 2 seconds.', reward: 'teal', target: 2, value: (s) => s.air },
  { id: 'drift500', title: 'Sideways', detail: 'Slide for 500 m in all.', reward: 'candy', target: 500, value: (s) => s.drift },
  { id: 'fast250', title: 'Flat out', detail: 'Reach 250 km/h.', reward: 'chrome', target: 250 / 3.6, value: (s) => s.top },
  { id: 'drive100', title: 'Long hauler', detail: 'Drive 100 km.', reward: 'gold', target: 100000, value: (s) => s.dist },
  { id: 'allcars', title: 'Test driver', detail: `Drive every one of the ${VEHICLES.length} vehicles for a kilometre.`, reward: 'rose', target: VEHICLES.length, value: carsDriven },
  { id: 'city', title: 'Bright lights', detail: 'Find a city.', reward: '', target: 1, value: (s) => s.cities },
  { id: 'offroad10', title: 'Trailblazer', detail: 'Drive 10 km off the road.', reward: '', target: 10000, value: (s) => s.off },
  { id: 'biomes', title: 'Ten landscapes', detail: 'See plains, forest, desert, snow, mountains, savanna, a blossom valley, autumn woods, gorge country and the dark jungle.', reward: '', target: 10, value: (s) => bits(s.biomes) },
  { id: 'towns15', title: 'Cartographer', detail: 'Find 15 places.', reward: '', target: 15, value: (s) => s.places },
]

function paintName(id: string): string {
  for (const p of PAINTS) if (p.id === id) return p.name
  return ''
}

/** The goals as the menu shows them. */
export function goalViews(s: Stats, done: Set<string>): GoalView[] {
  return GOALS.map((g) => {
    const finished = done.has(g.id)
    const progress = finished ? 1 : Math.max(0, Math.min(1, g.value(s) / g.target))
    return {
      id: g.id,
      title: g.title,
      detail: g.detail,
      progress,
      done: finished,
      reward: g.reward ? `${paintName(g.reward)} paint` : '',
    }
  })
}

/** Goals reached now that were not done before, in list order. */
export function newlyDone(s: Stats, done: Set<string>): GoalDef[] {
  const out: GoalDef[] = []
  for (const g of GOALS) if (!done.has(g.id) && g.value(s) >= g.target) out.push(g)
  return out
}

/** Which paints are open: the free ones, and those whose goal is done. */
export function openPaints(done: Set<string>): boolean[] {
  return PAINTS.map((p) => p.unlock === '' || done.has(p.unlock))
}

export { paintName }
