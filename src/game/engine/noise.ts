/** Seeded 2D gradient noise and the fractal sums the terrain is made of. */

const GX = new Float32Array(16)
const GZ = new Float32Array(16)
for (let i = 0; i < 16; i++) {
  const a = (i / 16) * Math.PI * 2 + 0.19
  GX[i] = Math.cos(a)
  GZ[i] = Math.sin(a)
}

function lat(x: number, z: number, seed: number): number {
  let h = (Math.imul(x, 0x8da6b343) ^ Math.imul(z, 0xd8163841) ^ seed) | 0
  h = Math.imul(h ^ (h >>> 13), 0x5bd1e995)
  return (h ^ (h >>> 15)) & 15
}

/** Gradient noise, about -1..1, smooth to the second derivative. */
export function noise2(x: number, z: number, seed: number): number {
  const xf = Math.floor(x)
  const zf = Math.floor(z)
  const fx = x - xf
  const fz = z - zf
  const u = fx * fx * fx * (fx * (fx * 6 - 15) + 10)
  const v = fz * fz * fz * (fz * (fz * 6 - 15) + 10)
  const a = lat(xf, zf, seed)
  const b = lat(xf + 1, zf, seed)
  const c = lat(xf, zf + 1, seed)
  const d = lat(xf + 1, zf + 1, seed)
  const n00 = GX[a] * fx + GZ[a] * fz
  const n10 = GX[b] * (fx - 1) + GZ[b] * fz
  const n01 = GX[c] * fx + GZ[c] * (fz - 1)
  const n11 = GX[d] * (fx - 1) + GZ[d] * (fz - 1)
  const top = n00 + (n10 - n00) * u
  const bot = n01 + (n11 - n01) * u
  return (top + (bot - top) * v) * 1.5
}

/** Fractal sum of `oct` octaves, normalised back to about -1..1. */
export function fbm(x: number, z: number, seed: number, oct: number): number {
  let sum = 0
  let amp = 1
  let norm = 0
  for (let i = 0; i < oct; i++) {
    sum += amp * noise2(x, z, seed + i * 1013)
    norm += amp
    amp *= 0.5
    x = x * 2.03 + 17.3
    z = z * 2.03 - 9.1
  }
  return sum / norm
}

/** Ridged fractal, 0..1 — sharp crests, for mountains and dunes. */
export function ridged(x: number, z: number, seed: number, oct: number): number {
  let sum = 0
  let amp = 1
  let norm = 0
  let prev = 1
  for (let i = 0; i < oct; i++) {
    let n = 1 - Math.abs(noise2(x, z, seed + i * 733))
    n *= n
    sum += n * amp * prev
    norm += amp
    prev = n
    amp *= 0.5
    x = x * 2.07 + 31.7
    z = z * 2.07 + 11.9
  }
  return sum / norm
}
