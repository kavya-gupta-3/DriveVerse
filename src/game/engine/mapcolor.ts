/**
 * The colours of the map: one square tile of the land as RGBA pixels, made
 * straight from the world generator's climate fields — water, plains, forest,
 * jungle, autumn woods, blossom, savanna, desert, snow, bare rock, gorge
 * country and the metropolis — lit from the north-west so hills and
 * mountains stand out.
 *
 * Tiles come in levels: a sample is 4 m across at level 0 and twice as wide at
 * each level above. They are made in the map worker (mapworker.ts).
 */
import { WATER } from './consts'
import type { Fields, WorldGen } from './gen'

/** Samples along each side of a tile. */
export const MAP_TILE = 64
/** The coarsest level: a sample is 4 * 2^MAP_LEVELS m across. */
export const MAP_LEVELS = 8

/** Metres across one sample at a level. */
export function mapSpacing(level: number): number {
  return 4 * 2 ** level
}

type RGB = [number, number, number]

const C_PLAINS: RGB = [86, 118, 66]
const C_SAVANNA: RGB = [150, 136, 74]
const C_BLOSSOM: RGB = [132, 112, 124]
const C_FOREST: RGB = [48, 86, 52]
const C_JUNGLE: RGB = [30, 66, 42]
const C_AUTUMN: RGB = [138, 92, 46]
const C_DESERT: RGB = [190, 160, 108]
const C_SNOW: RGB = [214, 222, 230]
const C_ROCK: RGB = [116, 110, 104]
const C_GORGE: RGB = [150, 98, 70]
const C_CITY: RGB = [88, 92, 100]
const C_WATER: RGB = [38, 88, 130]
const C_DEEP: RGB = [22, 54, 92]
const C_SHORE: RGB = [178, 164, 120]

const SNOW_LINE = 232

/** The colour of the land at one point, before the light. Written into out. */
function landColour(F: Fields, out: RGB): void {
  const pp = Math.max(0, F.p - F.sv - F.bl)
  const ff = Math.max(0, F.f - F.jg - F.au)
  let r = 0
  let g = 0
  let b = 0
  const add = (w: number, c: RGB): void => {
    r += w * c[0]
    g += w * c[1]
    b += w * c[2]
  }
  add(pp, C_PLAINS)
  add(F.sv, C_SAVANNA)
  add(F.bl, C_BLOSSOM)
  add(ff, C_FOREST)
  add(F.jg, C_JUNGLE)
  add(F.au, C_AUTUMN)
  add(F.d, C_DESERT)
  add(F.s, C_SNOW)
  const total = pp + F.sv + F.bl + ff + F.jg + F.au + F.d + F.s
  if (total > 1e-4) {
    r /= total
    g /= total
    b /= total
  } else {
    r = C_PLAINS[0]
    g = C_PLAINS[1]
    b = C_PLAINS[2]
  }
  const mix = (t: number, c: RGB): void => {
    if (t <= 0) return
    if (t > 1) t = 1
    r += (c[0] - r) * t
    g += (c[1] - g) * t
    b += (c[2] - b) * t
  }
  // High ground: bare rock above the trees, then snow on the peaks.
  const above = F.nat - F.road
  mix(F.mtn * Math.min(1, Math.max(0, (above - 40) / 60)), C_ROCK)
  mix(Math.min(1, Math.max(0, (F.nat - (SNOW_LINE - 20)) / 40)), C_SNOW)
  mix(F.gz * 0.65, C_GORGE)
  mix(F.mt * 0.9, C_CITY)
  // Shores: a band of sand where the land meets a lake.
  if (F.lake > 0.04 && F.nat < 3) mix(0.7, C_SHORE)
  out[0] = r
  out[1] = g
  out[2] = b
}

/**
 * One tile: MAP_TILE x MAP_TILE samples, row by row from its north-west
 * corner, as RGBA. `level` sets the spacing; (tx, tz) counts tiles from the
 * origin.
 */
export function mapTile(gen: WorldGen, level: number, tx: number, tz: number): Uint8ClampedArray {
  const N = MAP_TILE
  const m = mapSpacing(level)
  const x0 = tx * N * m
  const z0 = tz * N * m
  // Heights on a grid one sample wider, for the light.
  const W = N + 1
  const nat = new Float32Array(W * W)
  const water = new Uint8Array(W * W)
  const col = new Float32Array(N * N * 3)
  const F = {} as Fields
  const c: RGB = [0, 0, 0]
  for (let j = 0; j < W; j++) {
    for (let i = 0; i < W; i++) {
      gen.fields(x0 + (i + 0.5) * m, z0 + (j + 0.5) * m, F)
      const k = j * W + i
      nat[k] = F.nat
      water[k] = F.nat < WATER - 0.2 ? 1 : 0
      if (i < N && j < N) {
        landColour(F, c)
        const q = (j * N + i) * 3
        col[q] = c[0]
        col[q + 1] = c[1]
        col[q + 2] = c[2]
      }
    }
  }
  const px = new Uint8ClampedArray(N * N * 4)
  // Coarse tiles smooth the slopes away, so their relief is drawn a little steeper.
  const lift = 1 + level * 0.35
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const k = j * W + i
      const q = (j * N + i) * 3
      const o = (j * N + i) * 4
      if (water[k]) {
        // Deeper water is darker.
        const t = Math.min(1, Math.max(0, (-nat[k] - 1) / 9))
        px[o] = C_WATER[0] + (C_DEEP[0] - C_WATER[0]) * t
        px[o + 1] = C_WATER[1] + (C_DEEP[1] - C_WATER[1]) * t
        px[o + 2] = C_WATER[2] + (C_DEEP[2] - C_WATER[2]) * t
        px[o + 3] = 255
        continue
      }
      const sx = ((nat[k + 1] - nat[k]) / m) * lift
      const sz = ((nat[k + W] - nat[k]) / m) * lift
      // Light from the north-west and above: slopes facing it are brighter.
      let shade = (sx + sz + 1.4) / (1.4 * Math.sqrt(1 + sx * sx + sz * sz))
      shade = shade < 0.5 ? 0.5 : shade > 1.45 ? 1.45 : shade
      // Height lifts the colour a touch, so a range reads as high ground even where it is flat on top.
      const hi = 1 + Math.min(0.16, Math.max(0, nat[k] / 1500))
      const f = shade * hi
      px[o] = col[q] * f
      px[o + 1] = col[q + 1] * f
      px[o + 2] = col[q + 2] * f
      px[o + 3] = 255
    }
  }
  return px
}

/** The legend: what each colour means. */
export const MAP_LEGEND: { name: string; rgb: RGB }[] = [
  { name: 'Plains', rgb: C_PLAINS },
  { name: 'Forest', rgb: C_FOREST },
  { name: 'Dark jungle', rgb: C_JUNGLE },
  { name: 'Autumn woods', rgb: C_AUTUMN },
  { name: 'Blossom', rgb: C_BLOSSOM },
  { name: 'Savanna', rgb: C_SAVANNA },
  { name: 'Desert', rgb: C_DESERT },
  { name: 'Snow', rgb: C_SNOW },
  { name: 'Mountains', rgb: C_ROCK },
  { name: 'Gorges', rgb: C_GORGE },
  { name: 'Metropolis', rgb: C_CITY },
  { name: 'Water', rgb: C_WATER },
]
