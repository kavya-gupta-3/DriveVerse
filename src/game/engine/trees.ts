/**
 * Real 3D trees: a trunk and branches as tapered tubes, and a crown of
 * leaf cards, each showing a cluster of real foliage (or fir needles, or
 * blossom) from the leaf sprites (tools/world/leaves.mjs). The cards face
 * every way, so the crown has depth from any side, and their normals point
 * out from the crown's middle, so it is lit as one rounded mass.
 *
 * One template per "look" (engine/impostors.ts LOOKS), built once on the page
 * and drawn instanced at every tree near the camera; further off the same
 * templates, photographed from 8 sides at start-up, stand in as impostor
 * cards. Pure data: no DOM, no GL.
 *
 * Vertex (TREE_STRIDE bytes): position (3 x f32), uv (2 x f32: leaf atlas, or
 * bark metres), normal (3 x i8) and part (i8: 0 bark, 1 leaf, 2 snowy leaf),
 * colour (4 x u8: rgb sRGB, a = sway weight), extra (4 x u8: ao, recolour,
 * 0, 0).
 */
import { Rng } from './mathx'

export const TREE_STRIDE = 32

/** Leaf sprites in the atlas (a 4 x 4 grid), as tools/world/leaves.mjs lays them out. */
const SP = {
  broadA: 0, broadB: 1, broadC: 2, broadD: 3, smallA: 4, smallB: 5, needleA: 6, needleB: 7,
  blossomA: 8, blossomB: 9, rosette: 10, twigs: 11, broadE: 12, smallC: 13, needleC: 14, needleD: 15,
} as const
const GRID = 4

type V3 = [number, number, number]
type RGB = readonly [number, number, number]

export interface TreeTemplate {
  vtx: ArrayBuffer
  idx: Uint16Array
  nv: number
  /** Height and the widest reach from the trunk's axis, metres at scale 1. */
  height: number
  reach: number
}

interface Spec {
  shape: 'round' | 'oval' | 'spread' | 'cone' | 'umbrella' | 'bush' | 'quiver'
  height: number
  /** Where the crown starts, as a share of the height. */
  base: number
  /** The crown's half-width. */
  r: number
  trunk: number
  bark: RGB
  birch?: boolean
  leaf: RGB
  /** How much the sprites' own colour gives way to `leaf` (0 keeps the photograph's green). */
  recolour: number
  sprites: number[]
  cards: number
  card: [number, number]
  snow?: boolean
  seed: number
}

const BARK: RGB = [92, 74, 60]
const BARK_DARK: RGB = [92, 74, 62]
const BIRCH: RGB = [222, 218, 206]
const G: RGB = [255, 255, 255]

/** The looks, in the order of engine/impostors.ts LOOKS. */
export const TREE_SPECS: Spec[] = [
  /* 0-2 pine */
  { shape: 'cone', height: 11, base: 0.18, r: 2.4, trunk: 0.26, bark: BARK_DARK, leaf: [168, 196, 150], recolour: 0.25, sprites: [SP.needleA, SP.needleB, SP.needleC, SP.needleD], cards: 0, card: [1.3, 1.9], seed: 11 },
  { shape: 'cone', height: 12, base: 0.22, r: 2.2, trunk: 0.27, bark: BARK_DARK, leaf: [150, 186, 140], recolour: 0.3, sprites: [SP.needleA, SP.needleC, SP.needleD], cards: 0, card: [1.3, 1.9], seed: 23 },
  { shape: 'cone', height: 10, base: 0.12, r: 2.6, trunk: 0.24, bark: BARK_DARK, leaf: [176, 200, 150], recolour: 0.2, sprites: [SP.needleB, SP.needleD], cards: 0, card: [1.3, 1.9], seed: 37 },
  /* 3-5 snowy pine */
  { shape: 'cone', height: 11, base: 0.18, r: 2.4, trunk: 0.26, bark: BARK_DARK, leaf: [140, 172, 140], recolour: 0.35, sprites: [SP.needleA, SP.needleB, SP.needleC, SP.needleD], cards: 0, card: [1.3, 1.9], snow: true, seed: 11 },
  { shape: 'cone', height: 12, base: 0.22, r: 2.2, trunk: 0.27, bark: BARK_DARK, leaf: [130, 166, 136], recolour: 0.35, sprites: [SP.needleA, SP.needleC, SP.needleD], cards: 0, card: [1.3, 1.9], snow: true, seed: 23 },
  { shape: 'cone', height: 10, base: 0.12, r: 2.6, trunk: 0.24, bark: BARK_DARK, leaf: [140, 172, 140], recolour: 0.35, sprites: [SP.needleB, SP.needleD], cards: 0, card: [1.3, 1.9], snow: true, seed: 37 },
  /* 6-7 oak */
  { shape: 'round', height: 8.4, base: 0.32, r: 3.4, trunk: 0.34, bark: BARK, leaf: [150, 196, 110], recolour: 0.3, sprites: [SP.broadA, SP.broadB, SP.broadC, SP.broadE], cards: 74, card: [1.7, 2.5], seed: 5 },
  { shape: 'round', height: 8, base: 0.3, r: 3.1, trunk: 0.32, bark: BARK, leaf: [136, 188, 104], recolour: 0.35, sprites: [SP.broadA, SP.broadC, SP.broadE], cards: 70, card: [1.7, 2.4], seed: 9 },
  /* 8 birch */
  { shape: 'oval', height: 8.5, base: 0.38, r: 2.1, trunk: 0.17, bark: BIRCH, birch: true, leaf: [176, 214, 112], recolour: 0.45, sprites: [SP.smallA, SP.smallB, SP.smallC], cards: 58, card: [1.3, 1.9], seed: 13 },
  /* 9-10 maple, red and orange */
  { shape: 'round', height: 8.2, base: 0.32, r: 3.0, trunk: 0.3, bark: BARK, leaf: [214, 46, 22], recolour: 0.92, sprites: [SP.broadA, SP.broadB, SP.broadC, SP.broadE], cards: 70, card: [1.6, 2.3], seed: 17 },
  { shape: 'round', height: 8, base: 0.3, r: 2.9, trunk: 0.3, bark: BARK, leaf: [236, 104, 22], recolour: 0.92, sprites: [SP.broadA, SP.broadC, SP.broadE], cards: 68, card: [1.6, 2.3], seed: 19 },
  /* 11 golden birch */
  { shape: 'oval', height: 8.5, base: 0.36, r: 2.2, trunk: 0.17, bark: BIRCH, birch: true, leaf: [246, 178, 34], recolour: 0.92, sprites: [SP.smallA, SP.smallB, SP.smallC], cards: 58, card: [1.3, 1.9], seed: 29 },
  /* 12-13 blossom */
  { shape: 'spread', height: 7.2, base: 0.32, r: 3.4, trunk: 0.28, bark: [70, 50, 46], leaf: G, recolour: 0, sprites: [SP.blossomA, SP.blossomB], cards: 70, card: [1.5, 2.2], seed: 31 },
  { shape: 'spread', height: 6.6, base: 0.28, r: 3.1, trunk: 0.26, bark: [70, 50, 46], leaf: G, recolour: 0, sprites: [SP.blossomB, SP.blossomA], cards: 64, card: [1.5, 2.2], seed: 41 },
  /* 14 acacia */
  { shape: 'umbrella', height: 6.4, base: 0.6, r: 3.8, trunk: 0.24, bark: [96, 80, 62], leaf: [156, 176, 92], recolour: 0.45, sprites: [SP.smallA, SP.smallB, SP.smallC], cards: 56, card: [1.5, 2.1], seed: 43 },
  /* 15 jungle giant */
  { shape: 'umbrella', height: 17, base: 0.55, r: 5.2, trunk: 0.5, bark: [84, 76, 62], leaf: [70, 124, 52], recolour: 0.55, sprites: [SP.broadA, SP.broadB, SP.broadE], cards: 92, card: [2.4, 3.4], seed: 47 },
  /* 16 jungle understorey */
  { shape: 'round', height: 7.5, base: 0.3, r: 2.6, trunk: 0.22, bark: [80, 70, 56], leaf: [72, 132, 56], recolour: 0.55, sprites: [SP.broadA, SP.broadC, SP.smallB], cards: 56, card: [1.5, 2.2], seed: 53 },
  /* 17-18 bush */
  { shape: 'bush', height: 1.7, base: 0, r: 1.15, trunk: 0.05, bark: BARK, leaf: [140, 186, 104], recolour: 0.3, sprites: [SP.smallA, SP.smallB, SP.smallC], cards: 22, card: [0.9, 1.3], seed: 59 },
  { shape: 'bush', height: 1.5, base: 0, r: 1.0, trunk: 0.05, bark: BARK, leaf: [128, 176, 96], recolour: 0.35, sprites: [SP.broadA, SP.broadC], cards: 20, card: [0.9, 1.2], seed: 61 },
  /* 19-20 dry bush */
  { shape: 'bush', height: 1.0, base: 0, r: 0.8, trunk: 0.04, bark: [120, 96, 70], leaf: [196, 168, 96], recolour: 0.7, sprites: [SP.twigs, SP.smallB], cards: 16, card: [0.7, 1.0], seed: 67 },
  { shape: 'bush', height: 0.9, base: 0, r: 0.75, trunk: 0.04, bark: [120, 96, 70], leaf: [186, 160, 92], recolour: 0.7, sprites: [SP.twigs], cards: 14, card: [0.7, 1.0], seed: 71 },
  /* 21 quiver tree */
  { shape: 'quiver', height: 5.2, base: 0.4, r: 2.2, trunk: 0.38, bark: [196, 176, 126], leaf: G, recolour: 0, sprites: [SP.rosette], cards: 0, card: [1.0, 1.3], seed: 73 },
  /* 22 oak, spreading */
  { shape: 'spread', height: 8.6, base: 0.3, r: 4.2, trunk: 0.4, bark: BARK, leaf: [140, 190, 104], recolour: 0.3, sprites: [SP.broadA, SP.broadB, SP.broadC, SP.broadE], cards: 86, card: [1.8, 2.6], seed: 79 },
  /* 23 golden, round */
  { shape: 'round', height: 8.2, base: 0.32, r: 3.0, trunk: 0.3, bark: BARK, leaf: [244, 186, 40], recolour: 0.92, sprites: [SP.broadA, SP.broadC, SP.broadE], cards: 70, card: [1.6, 2.3], seed: 83 },
]

/* ---------------------------------------------------------------------- */
/* The builder                                                            */
/* ---------------------------------------------------------------------- */

class TB {
  f: number[] = []
  b: number[] = []
  idx: number[] = []
  nv = 0
  reach = 0
  top = 0

  v(p: V3, u: number, w: number, n: V3, part: number, c: RGB, sway: number, ao: number, rec: number): number {
    const l = Math.hypot(n[0], n[1], n[2]) || 1
    this.f.push(p[0], p[1], p[2], u, w)
    this.b.push(Math.round((n[0] / l) * 127), Math.round((n[1] / l) * 127), Math.round((n[2] / l) * 127), part, c[0], c[1], c[2], Math.round(Math.min(1, Math.max(0, sway)) * 255), Math.round(Math.min(1, Math.max(0, ao)) * 255), Math.round(rec * 255), 0, 0)
    this.reach = Math.max(this.reach, Math.hypot(p[0], p[2]))
    this.top = Math.max(this.top, p[1])
    return this.nv++
  }

  finish(): TreeTemplate {
    const buf = new ArrayBuffer(this.nv * TREE_STRIDE)
    const F = new Float32Array(buf)
    const B = new Uint8Array(buf)
    const S = new Int8Array(buf)
    for (let i = 0; i < this.nv; i++) {
      for (let k = 0; k < 5; k++) F[i * 8 + k] = this.f[i * 5 + k]
      const o = i * TREE_STRIDE + 20
      for (let k = 0; k < 4; k++) S[o + k] = this.b[i * 12 + k]
      for (let k = 4; k < 12; k++) B[o + k] = this.b[i * 12 + k]
    }
    return { vtx: buf, idx: Uint16Array.from(this.idx), nv: this.nv, height: this.top, reach: this.reach }
  }
}

const add = (a: V3, b: V3, k = 1): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k]
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const len = (a: V3): number => Math.hypot(a[0], a[1], a[2])
const norm = (a: V3): V3 => {
  const l = len(a) || 1
  return [a[0] / l, a[1] / l, a[2] / l]
}
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]

/**
 * A tapered tube through `pts` (radius `r` at each), `sides` round, bark uv in metres. `sway0`/`sway1` the sway
 * weight at its ends.
 */
function tube(T: TB, pts: V3[], r: number[], sides: number, c: RGB, sway0: number, sway1: number, birch: boolean): void {
  let perim = 0
  let ring0 = -1
  let along = 0
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i]
    const dir = norm(sub(pts[Math.min(pts.length - 1, i + 1)], pts[Math.max(0, i - 1)]))
    const ref: V3 = Math.abs(dir[1]) < 0.95 ? [0, 1, 0] : [1, 0, 0]
    const a = norm(cross(dir, ref))
    const b = cross(dir, a)
    if (i > 0) along += len(sub(p, pts[i - 1]))
    const t = i / (pts.length - 1)
    const ring = T.nv
    perim = Math.max(perim, 2 * Math.PI * r[i])
    for (let s = 0; s <= sides; s++) {
      const th = (s / sides) * Math.PI * 2
      const n: V3 = add([a[0] * Math.cos(th), a[1] * Math.cos(th), a[2] * Math.cos(th)], b, Math.sin(th))
      // birch bark keeps its white; other bark darkens toward the ground
      const k = birch ? 1 : 0.85 + 0.15 * Math.min(1, p[1] / 2)
      T.v(add(p, n, r[i]), (s / sides) * Math.max(1, Math.round(perim / 0.6)), along, n, 0, [c[0] * k, c[1] * k, c[2] * k], sway0 + (sway1 - sway0) * t, 0.75 + 0.25 * Math.min(1, p[1] / 3), 0)
    }
    if (ring0 >= 0) {
      for (let s = 0; s < sides; s++) {
        const a0 = ring0 + s
        const b0 = ring + s
        T.idx.push(a0, b0, a0 + 1, a0 + 1, b0, b0 + 1)
      }
    }
    ring0 = ring
  }
}

/** A branch from `from` toward `to`, bending up a little, as a tube of a few segments. */
function branch(T: TB, R: Rng, from: V3, to: V3, r0: number, r1: number, sides: number, c: RGB, sway0: number, sway1: number, birch: boolean, droop = 0, n = 3): V3[] {
  const pts: V3[] = []
  const rs: number[] = []
  const d = sub(to, from)
  const L = len(d)
  for (let i = 0; i <= n; i++) {
    const t = i / n
    const bend = Math.sin(t * Math.PI) * L * 0.08
    const p: V3 = add(from, d, t)
    p[1] += bend * (1 - droop * 2) - droop * t * t * L * 0.25
    if (i > 0 && i < n) {
      p[0] += (R.next() - 0.5) * L * 0.06
      p[2] += (R.next() - 0.5) * L * 0.06
    }
    pts.push(p)
    rs.push(r0 + (r1 - r0) * t)
  }
  tube(T, pts, rs, sides, c, sway0, sway1, birch)
  return pts
}

/**
 * One leaf card: centred at `p`, `s` wide, facing `face`, its top toward `up` (approximately); corner normals lean
 * out from the crown's middle `cc` so the crown is lit as one mass. `rad` is the crown's radius (for the depth shade).
 */
function card(T: TB, p: V3, s: number, face: V3, up: V3, sprite: number, flip: boolean, cc: V3, rad: V3, spec: Spec, sway: number, part: number): void {
  const f = norm(face)
  let right = norm(cross(up, f))
  if (!Number.isFinite(right[0]) || len(cross(up, f)) < 1e-3) right = norm(cross([0, 0, 1], f))
  const top = cross(f, right)
  const h = s / 2
  const col = sprite % GRID
  const row = Math.floor(sprite / GRID)
  const u0 = col / GRID + 0.002
  const u1 = (col + 1) / GRID - 0.002
  const v0 = row / GRID + 0.002
  const v1 = (row + 1) / GRID - 0.002
  const corners: [number, number, number, number][] = [[-1, -1, flip ? u1 : u0, v1], [1, -1, flip ? u0 : u1, v1], [1, 1, flip ? u0 : u1, v0], [-1, 1, flip ? u1 : u0, v0]]
  const ids: number[] = []
  for (const [sx, sy, u, v] of corners) {
    const q = add(add(p, right, sx * h), top, sy * h)
    const out = norm([(q[0] - cc[0]) / rad[0], (q[1] - cc[1]) / rad[1], (q[2] - cc[2]) / rad[2]])
    const n = norm(add(out, f, 0.35))
    // deeper in the crown, and lower, is darker
    const depth = Math.min(1, Math.hypot((q[0] - cc[0]) / rad[0], (q[1] - cc[1]) / rad[1], (q[2] - cc[2]) / rad[2]))
    const ao = (0.5 + 0.5 * depth) * (0.82 + 0.18 * Math.min(1, Math.max(0, (q[1] - (cc[1] - rad[1])) / (2 * rad[1]))))
    ids.push(T.v(q, u, v, n, part, spec.leaf, sway + 0.1 * (q[1] / Math.max(1, spec.height)), ao, spec.recolour))
  }
  T.idx.push(ids[0], ids[1], ids[2], ids[0], ids[2], ids[3])
}

/** A point in a unit ball, thicker toward its surface. */
function shell(R: Rng, inner: number): V3 {
  for (;;) {
    const p: V3 = [R.next() * 2 - 1, R.next() * 2 - 1, R.next() * 2 - 1]
    const l = len(p)
    if (l > 1 || l < 0.05) continue
    const r = inner + (1 - inner) * Math.pow(R.next(), 0.6)
    return [(p[0] / l) * r, (p[1] / l) * r, (p[2] / l) * r]
  }
}

function broadleaf(T: TB, s: Spec, R: Rng): void {
  const H = s.height
  const crownY0 = H * s.base
  const spread = s.shape === 'spread'
  const oval = s.shape === 'oval'
  const umb = s.shape === 'umbrella'
  // the crown: an ellipsoid round cc with radii rad
  const ry = umb ? (H - crownY0) * 0.45 : (H - crownY0) / 2
  const cc: V3 = [0, umb ? H - ry : crownY0 + ry, 0]
  const rad: V3 = [s.r, ry, s.r * (oval ? 0.95 : 1)]
  // the trunk, leaning a little, up into the crown
  const lean: V3 = [(R.next() - 0.5) * 0.3, 0, (R.next() - 0.5) * 0.3]
  const trunkTop = spread || umb ? crownY0 + ry * 0.15 : cc[1] + ry * 0.35
  const tp: V3[] = []
  const tr: number[] = []
  const nseg = 5
  for (let i = 0; i <= nseg; i++) {
    const t = i / nseg
    tp.push([lean[0] * t * t * H * 0.3 + Math.sin(t * 3 + s.seed) * 0.05, trunkTop * t, lean[2] * t * t * H * 0.3])
    tr.push(s.trunk * (1.25 - 0.75 * t) * (i === 0 ? 1.25 : 1))
  }
  tube(T, tp, tr, 8, s.bark, 0, 0.15, !!s.birch)
  // main branches from the upper trunk out toward the crown's shell
  const nb = spread || umb ? 5 + R.int(2) : 4 + R.int(3)
  const tips: V3[] = []
  for (let k = 0; k < nb; k++) {
    const a = (k / nb) * Math.PI * 2 + R.next() * 0.8
    const t0 = spread || umb ? 0.85 + R.next() * 0.15 : 0.55 + R.next() * 0.4
    const from = tp[Math.min(nseg, Math.round(t0 * nseg))]
    const out = 0.5 + R.next() * 0.3
    const up = umb ? 0.55 + R.next() * 0.25 : spread ? 0.1 + R.next() * 0.5 : -0.2 + R.next() * 0.9
    const to: V3 = [cc[0] + Math.cos(a) * rad[0] * out, cc[1] + up * rad[1], cc[2] + Math.sin(a) * rad[2] * out]
    const pts = branch(T, R, from, to, s.trunk * 0.55, s.trunk * 0.16, 5, s.bark, 0.15, 0.55, !!s.birch)
    tips.push(pts[pts.length - 1])
    // a side branch or two
    for (let j = 0; j < 2; j++) {
      const at = pts[1 + j]
      const a2 = a + (R.next() - 0.5) * 1.6
      const to2: V3 = [cc[0] + Math.cos(a2) * rad[0] * (0.5 + R.next() * 0.25), cc[1] + (R.next() * 1.2 - 0.3) * rad[1] * 0.8, cc[2] + Math.sin(a2) * rad[2] * (0.5 + R.next() * 0.25)]
      const p2 = branch(T, R, at, to2, s.trunk * 0.2, s.trunk * 0.07, 3, s.bark, 0.4, 0.7, !!s.birch, 0, 2)
      tips.push(p2[p2.length - 1])
    }
  }
  // the leaf cards: on the crown's shell, many near the branch tips
  for (let k = 0; k < s.cards; k++) {
    let p: V3
    if (k < tips.length * 2) {
      const t = tips[k % tips.length]
      p = add(t, [(R.next() - 0.5) * 1.2, (R.next() - 0.3) * 0.9, (R.next() - 0.5) * 1.2])
    } else {
      const q = shell(R, umb ? 0.35 : 0.55)
      if (umb) q[1] *= 0.7
      p = [cc[0] + q[0] * rad[0], cc[1] + q[1] * rad[1], cc[2] + q[2] * rad[2]]
    }
    if (p[1] < crownY0 * 0.8) p[1] = crownY0 * 0.8 + R.next() * 0.5
    const out = norm(sub(p, cc))
    // facing out, turned a little at random; flatter near the top so the crown reads from above too
    const face = norm(add(out, [R.next() - 0.5, R.next() - 0.5, R.next() - 0.5], 0.9))
    const up = norm(add([0, 1, 0], [R.next() - 0.5, 0, R.next() - 0.5], 0.6))
    const sz = s.card[0] + (s.card[1] - s.card[0]) * R.next()
    card(T, p, sz, face, up, R.pick(s.sprites), R.chance(0.5), cc, rad, s, 0.55, 1)
  }
}

function conifer(T: TB, s: Spec, R: Rng): void {
  const H = s.height
  const y0 = H * s.base
  // the stem, all the way up
  const tp: V3[] = []
  const tr: number[] = []
  for (let i = 0; i <= 6; i++) {
    const t = i / 6
    tp.push([Math.sin(t * 2.3 + s.seed) * 0.06, H * 0.78 * t, Math.cos(t * 1.7 + s.seed) * 0.05])
    tr.push(s.trunk * (1.1 - 1.06 * t) * (i === 0 ? 1.3 : 1) + 0.008)
  }
  tube(T, tp, tr, 6, s.bark, 0, 0.25, false)
  const cc: V3 = [0, (y0 + H) / 2, 0]
  const rad: V3 = [s.r, (H - y0) / 2, s.r]
  // whorls of boughs, longest at the bottom; each bough a thin twig carrying needle sprays seen from above
  const whorls = Math.round((H - y0) / 0.62)
  for (let w = 0; w < whorls; w++) {
    const t = w / whorls
    const y = y0 + (H - y0) * t * 0.94
    const reach = s.r * Math.pow(1 - t, 0.95) * (0.9 + R.next() * 0.2) + 0.25
    const n = t > 0.8 ? 4 : 5 + R.int(2)
    for (let b = 0; b < n; b++) {
      const a = (b / n) * Math.PI * 2 + w * 0.9 + R.next() * 0.5
      const dir: V3 = [Math.cos(a), 0, Math.sin(a)]
      const from: V3 = [tp[0][0] * (1 - t), y, tp[0][2] * (1 - t)]
      const droop = 0.08 + 0.25 * (1 - t)
      const to: V3 = add(from, [dir[0] * reach, -droop * reach, dir[2] * reach])
      if (t < 0.4 && b % 2 === 0) branch(T, R, from, to, s.trunk * 0.18 * (1 - t), 0.012, 3, s.bark, 0.2, 0.6, false, 0.3, 2)
      // sprays along the bough, lying on it, their tips pointing out
      const k = reach > 1.4 ? 3 : 2
      for (let j = 0; j < k; j++) {
        const f = (j + 0.7) / (k + 0.2)
        const p = add(from, [dir[0] * reach * f, -droop * reach * f * f, dir[2] * reach * f])
        const sz = Math.min(s.card[1], Math.max(s.card[0] * 0.75, reach * 0.8)) * (0.85 + R.next() * 0.3)
        // face up, tipped down and out a little
        const face = norm([dir[0] * 0.35 + (R.next() - 0.5) * 0.3, 1, dir[2] * 0.35 + (R.next() - 0.5) * 0.3])
        card(T, p, sz, face, dir, R.pick(s.sprites), R.chance(0.5), cc, rad, s, 0.35 + 0.4 * f, s.snow ? 2 : 1)
        // and one upright across it, so the tree has a silhouette from the side
        if (j === 0 && t > 0.2) {
          // close to the stem, hiding it as a real spruce's foliage does
          const near = add(from, [dir[0] * Math.min(0.45, reach * 0.3), 0.15, dir[2] * Math.min(0.45, reach * 0.3)])
          card(T, near, Math.max(0.9, sz * 0.8), dir, [0, 1, 0], R.pick(s.sprites), R.chance(0.5), cc, rad, s, 0.3, s.snow ? 2 : 1)
        }
        if (j === k - 1 || R.chance(0.35)) {
          const side = norm(cross(dir, [0, 1, 0]))
          card(T, add(p, [0, sz * 0.12, 0]), sz * 0.85, side, [dir[0] * 0.4, 1, dir[2] * 0.4], R.pick(s.sprites), R.chance(0.5), cc, rad, s, 0.35 + 0.4 * f, s.snow ? 2 : 1)
        }
      }
    }
  }
  // the leader at the top, and the young growth under it
  for (let q = 0; q < 6; q++) {
    const a = q * 2.1 + (q > 2 ? 1 : 0)
    const y = q > 2 ? H * 0.86 : H * 0.95
    card(T, [0, y, 0], q > 2 ? 1.3 : 1.0, [Math.cos(a), 0.15, Math.sin(a)], [0, 1, 0], R.pick(s.sprites), q % 2 === 1, cc, rad, s, 0.9, s.snow ? 2 : 1)
  }
}

function bush(T: TB, s: Spec, R: Rng): void {
  const H = s.height
  const cc: V3 = [0, H * 0.5, 0]
  const rad: V3 = [s.r, H * 0.55, s.r]
  // a few stems from the ground
  for (let k = 0; k < 4; k++) {
    const a = R.next() * Math.PI * 2
    branch(T, R, [0, 0, 0], [Math.cos(a) * s.r * 0.6, H * (0.6 + R.next() * 0.3), Math.sin(a) * s.r * 0.6], s.trunk, s.trunk * 0.3, 3, s.bark, 0, 0.5, false)
  }
  for (let k = 0; k < s.cards; k++) {
    const q = shell(R, 0.45)
    if (q[1] < -0.55) q[1] = -0.55 + R.next() * 0.2
    const p: V3 = [q[0] * rad[0], cc[1] + q[1] * rad[1], q[2] * rad[2]]
    const out = norm(sub(p, cc))
    const face = norm(add(out, [R.next() - 0.5, R.next() - 0.5, R.next() - 0.5], 0.8))
    card(T, p, s.card[0] + (s.card[1] - s.card[0]) * R.next(), face, [0, 1, 0], R.pick(s.sprites), R.chance(0.5), cc, rad, s, 0.35, 1)
  }
}

function quiver(T: TB, s: Spec, R: Rng): void {
  const H = s.height
  const y0 = H * s.base
  tube(T, [[0, 0, 0], [0, y0 * 0.5, 0], [0.05, y0, 0]], [s.trunk * 1.3, s.trunk, s.trunk * 0.8], 8, s.bark, 0, 0.05, false)
  // forks, twice, ending in rosettes
  const cc: V3 = [0, (y0 + H) / 2, 0]
  const rad: V3 = [s.r, (H - y0) / 2, s.r]
  const grow = (from: V3, a: number, depth: number, r0: number): void => {
    const l = (H - y0) * (depth === 0 ? 0.45 : 0.32)
    const to: V3 = [from[0] + Math.cos(a) * l * 0.75, from[1] + l * 0.75, from[2] + Math.sin(a) * l * 0.75]
    branch(T, R, from, to, r0, r0 * 0.7, 6, s.bark, 0, 0.2, false)
    if (depth < 2) {
      grow(to, a + 0.7 + R.next() * 0.3, depth + 1, r0 * 0.7)
      grow(to, a - 0.7 - R.next() * 0.3, depth + 1, r0 * 0.7)
    } else {
      for (let q = 0; q < 2; q++) {
        const ang = a + q * 1.57
        card(T, add(to, [0, 0.3, 0]), 1.1 + R.next() * 0.3, [Math.cos(ang), 0, Math.sin(ang)], [0, 1, 0], SP.rosette, R.chance(0.5), cc, rad, s, 0.15, 1)
      }
    }
  }
  for (let k = 0; k < 2; k++) grow([0.05, y0, 0], k * Math.PI + R.next(), 0, s.trunk * 0.75)
}

/** The template for one look. */
export function buildTree(look: number): TreeTemplate {
  const s = TREE_SPECS[look]
  const T = new TB()
  const R = new Rng(s.seed * 7919 + 1)
  if (s.shape === 'cone') conifer(T, s, R)
  else if (s.shape === 'bush') bush(T, s, R)
  else if (s.shape === 'quiver') quiver(T, s, R)
  else broadleaf(T, s, R)
  return T.finish()
}

let built: TreeTemplate[] | null = null

/** Every look's template, built the first time they are wanted. */
export function treeTemplates(): TreeTemplate[] {
  if (!built) built = TREE_SPECS.map((_, i) => buildTree(i))
  return built
}
