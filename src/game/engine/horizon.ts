/**
 * The land beyond the tiles: one wide, coarse grid of the real terrain round
 * the player, coloured as the tiles colour their ground (and darker where a
 * forest stands, since its trees are not drawn out there), so the mountains
 * and valleys a few kilometres off are in view for one draw call.
 *
 * The grid is finest in the middle and coarser further out: 64 m cells
 * within 2 km of its centre (where the tiles end, so its lines meet theirs),
 * 128 m to 4 km, 256 m beyond. The renderer draws it only where no tile is
 * loaded (a mask of the loaded tiles, sampled per pixel), so the two never
 * overlap. It is built in the tile worker, rarely: when the player has
 * travelled about a kilometre from its centre.
 */
import { groundColor, groundRGB } from './chunk'
import { CHUNK, WATER } from './consts'
import { newFields, type Sample, type WorldGen } from './gen'

/** The far land is built again round a new centre once the car is this far (Chebyshev, metres) from its last one. */
export const HZ_STEP = 4 * CHUNK

/** Bytes per vertex: position from the centre (3 x f32), normal (3 x i8) and a spare byte, colour (4 x u8). */
export const H_STRIDE = 20

export interface HorizonData {
  /** Centre of the grid in the world (a multiple of the recentre step). */
  x: number
  z: number
  /** Half the width of the grid, metres. */
  extent: number
  vtx: ArrayBuffer
  idx: Uint16Array
  nv: number
  minY: number
  maxY: number
}

/** Where the grid's lines run, from -extent to +extent: 64 m to 2 km out, 128 m to 4 km, 256 m beyond. */
export function horizonLines(extent: number): number[] {
  const pos: number[] = [0]
  let x = 0
  while (x < extent) {
    x = Math.min(extent, x + (x < 2048 ? 64 : x < 4096 ? 128 : 256))
    pos.push(x)
  }
  const out: number[] = []
  for (let i = pos.length - 1; i > 0; i--) out.push(-pos[i])
  return out.concat(pos)
}

/** Forest canopy, seen from afar: the woods' own dark green, autumn's rust, the jungle's deep green. */
function canopy(S: Sample, out: number[]): number {
  const f = Math.max(0, Math.min(1, S.f * 1.15))
  if (f <= 0.02) return 0
  const jg = S.jg
  const au = S.au
  const r = 40 * (1 - jg - au) + 24 * jg + 118 * au
  const g = 70 * (1 - jg - au) + 58 * jg + 78 * au
  const b = 42 * (1 - jg - au) + 34 * jg + 40 * au
  out[0] = r
  out[1] = g
  out[2] = b
  return f * 0.78
}

/**
 * Builds the grid centred on (cx, cz), `extent` metres each way. `exact` samples the ground as the tiles do
 * (towns' flat squares and the ground pulled to the roads); otherwise the land as it lies, which is faster.
 */
export function buildHorizon(g: WorldGen, cx: number, cz: number, extent: number, exact = true): HorizonData {
  const lines = horizonLines(extent)
  const n = lines.length
  const S = newFields()
  const hs = new Float32Array(n * n)
  const nv = n * n
  const buf = new ArrayBuffer(nv * H_STRIDE)
  const f = new Float32Array(buf)
  const b = new Uint8Array(buf)
  const i8 = new Int8Array(buf)
  const cc = [0, 0, 0]
  let minY = Infinity
  let maxY = -Infinity
  // Heights first (normals need the neighbours), with the colour of each point as the tiles would give it.
  const cols = new Uint8Array(nv * 3)
  const kinds = new Uint8Array(nv)
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const x = cx + lines[i]
      const z = cz + lines[j]
      if (exact) g.sample(x, z, 28, S)
      else {
        g.fields(x, z, S)
        S.h = S.nat
        S.a = 0
        S.rd = 1e9
        S.flat = 0
      }
      const k = j * n + i
      // Water lies flat at its own level.
      const h = S.h < WATER ? WATER - 0.4 : S.h
      hs[k] = h
      kinds[k] = S.h < WATER ? 1 : 0
      // A first colour, without the slope (the slope comes after, once the neighbours are known).
      groundColor(S, 0, x, z, g.seed)
      const rgb = groundRGB()
      let r = rgb[0]
      let gg = rgb[1]
      let bb = rgb[2]
      if (S.h < WATER) {
        const deep = Math.min(1, (WATER - S.h) / 6)
        r = 38 - 16 * deep
        gg = 88 - 34 * deep
        bb = 130 - 38 * deep
      } else {
        const w = canopy(S, cc)
        r += (cc[0] - r) * w
        gg += (cc[1] - gg) * w
        bb += (cc[2] - bb) * w
      }
      cols[k * 3] = r
      cols[k * 3 + 1] = gg
      cols[k * 3 + 2] = bb
      if (h < minY) minY = h
      if (h > maxY) maxY = h
    }
  }
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const k = j * n + i
      const i0 = i > 0 ? i - 1 : i
      const i1 = i < n - 1 ? i + 1 : i
      const j0 = j > 0 ? j - 1 : j
      const j1 = j < n - 1 ? j + 1 : j
      const dx = (hs[j * n + i1] - hs[j * n + i0]) / (lines[i1] - lines[i0])
      const dz = (hs[j1 * n + i] - hs[j0 * n + i]) / (lines[j1] - lines[j0])
      const l = 1 / Math.sqrt(dx * dx + dz * dz + 1)
      f[k * 5] = lines[i]
      f[k * 5 + 1] = hs[k]
      f[k * 5 + 2] = lines[j]
      const bo = k * H_STRIDE + 12
      i8[bo] = Math.round(-dx * l * 127)
      i8[bo + 1] = Math.round(l * 127)
      i8[bo + 2] = Math.round(-dz * l * 127)
      i8[bo + 3] = kinds[k]
      // Steep ground shows its rock, as the tiles' ground does.
      const slope = Math.sqrt(dx * dx + dz * dz)
      const rock = kinds[k] ? 0 : Math.max(0, Math.min(1, (slope - 0.55) / 0.5))
      b[bo + 4] = cols[k * 3] + (112 - cols[k * 3]) * rock
      b[bo + 5] = cols[k * 3 + 1] + (106 - cols[k * 3 + 1]) * rock
      b[bo + 6] = cols[k * 3 + 2] + (98 - cols[k * 3 + 2]) * rock
      b[bo + 7] = 255
    }
  }
  const idx = new Uint16Array((n - 1) * (n - 1) * 6)
  let t = 0
  for (let j = 0; j < n - 1; j++) {
    for (let i = 0; i < n - 1; i++) {
      const a = j * n + i
      const c = a + n
      // The same diagonal as the tiles' terrain, so the shapes agree where they meet.
      idx[t++] = a
      idx[t++] = c
      idx[t++] = c + 1
      idx[t++] = a
      idx[t++] = c + 1
      idx[t++] = a + 1
    }
  }
  return { x: cx, z: cz, extent, vtx: buf, idx, nv, minY, maxY }
}

/** The centre a horizon should have for a player at (x, z): a multiple of `step` (itself a multiple of the tile). */
export function horizonCentre(x: number, z: number, step = 8 * CHUNK): [number, number] {
  return [Math.round(x / step) * step, Math.round(z / step) * step]
}
