/** Scalar helpers, integer hashing and a small seeded generator. No DOM, no allocation. */

export const TAU = Math.PI * 2

export function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v
}

export function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t
}

/** Hermite step between two edges; the edges may be given in either order. */
export function smooth(e0: number, e1: number, x: number): number {
  let t = (x - e0) / (e1 - e0)
  t = t < 0 ? 0 : t > 1 ? 1 : t
  return t * t * (3 - 2 * t)
}

export function smooth01(t: number): number {
  t = t < 0 ? 0 : t > 1 ? 1 : t
  return t * t * (3 - 2 * t)
}

/** Shortest signed difference between two angles, in (-π, π]. */
export function angDiff(a: number, b: number): number {
  let d = (a - b) % TAU
  if (d > Math.PI) d -= TAU
  else if (d <= -Math.PI) d += TAU
  return d
}

/** Moves `v` toward `target` by at most `step`. */
export function approach(v: number, target: number, step: number): number {
  return v < target ? Math.min(target, v + step) : Math.max(target, v - step)
}

/** Frame-rate independent smoothing factor for an exponential follow. */
export function damp(rate: number, dt: number): number {
  return 1 - Math.exp(-rate * dt)
}

/** A well-mixed 32-bit hash of two integers and a seed. */
export function hash2(x: number, z: number, seed: number): number {
  let h = (Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(z | 0, 0x165667b1) ^ Math.imul(seed | 0, 0x9e3779b1)) | 0
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return (h ^ (h >>> 16)) >>> 0
}

/** hash2 as a float in [0, 1). */
export function rnd2(x: number, z: number, seed: number): number {
  return hash2(x, z, seed) / 4294967296
}

export function hash1(x: number, seed: number): number {
  return hash2(x, 0x51ed, seed)
}

/** mulberry32 — small, fast, good enough for placement. */
export class Rng {
  private s: number
  constructor(seed: number) {
    this.s = seed >>> 0
  }
  reseed(seed: number): void {
    this.s = seed >>> 0
  }
  next(): number {
    this.s = (this.s + 0x6d2b79f5) | 0
    let t = Math.imul(this.s ^ (this.s >>> 15), 1 | this.s)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
  range(a: number, b: number): number {
    return a + (b - a) * this.next()
  }
  int(n: number): number {
    return Math.floor(this.next() * n)
  }
  chance(p: number): boolean {
    return this.next() < p
  }
  pick<T>(list: readonly T[]): T {
    return list[Math.floor(this.next() * list.length)]
  }
}

/** Packs two signed 21-bit integers into one exact double, for Map keys. */
export function key2(a: number, b: number): number {
  return (a + 1048576) * 2097152 + (b + 1048576)
}
