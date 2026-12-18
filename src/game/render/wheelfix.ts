/**
 * The traffic copies' wheels were thinned along with the rest of each car, and
 * a tyre left with seven corners rolls like a stone: with every turn its foot
 * lifts off the road and drops back, which shows most as a car slows down. So
 * each wheel gets a true round tyre laid over the old one (the rim inside is
 * kept as it is), loose bits that would orbit the hub are dropped (brake parts
 * thinned into slivers, stray faces outside the tyre), and the wheel is sized
 * to the hub height it is drawn at, so it stands on the road.
 */
import type { CarMesh } from '../engine/types'

/** Floats per vertex (24 bytes: position, u (packed colour), v (gloss * 8 + metal), then 4 bytes of normal and material). */
const F = 6
const BINS = 24
const C_BAKED = 20

export function roundWheel(m: CarMesh, hubR: number, seg: number): CarMesh {
  const nv = m.nv
  const src = new Float32Array(m.vtx)
  const idx = m.idx
  if (nv === 0 || idx.length < 3) return m

  // Pieces: faces that share a corner (corners at the same place count as one).
  const weld = new Int32Array(nv)
  const at = new Map<string, number>()
  for (let i = 0; i < nv; i++) {
    const k = `${Math.round(src[i * F] * 5000)},${Math.round(src[i * F + 1] * 5000)},${Math.round(src[i * F + 2] * 5000)}`
    const w = at.get(k)
    if (w === undefined) at.set(k, i)
    weld[i] = w ?? i
  }
  const up = Int32Array.from({ length: nv }, (_, i) => i)
  const root = (a: number): number => {
    while (up[a] !== a) a = up[a] = up[up[a]]
    return a
  }
  // A face reaching well past the hub height is a stray, wherever it hangs.
  const cap = hubR > 0 ? hubR * 1.12 : Infinity
  const far = (v: number): boolean => Math.hypot(src[v * F + 1], src[v * F + 2]) > cap
  const live = (t: number): boolean => !far(idx[t]) && !far(idx[t + 1]) && !far(idx[t + 2])
  for (let t = 0; t < idx.length; t += 3) {
    if (!live(t)) continue
    const a = root(weld[idx[t]])
    up[root(weld[idx[t + 1]])] = a
    up[root(weld[idx[t + 2]])] = a
  }
  interface Piece { verts: number[]; cy: number; cz: number; rMax: number; x0: number; x1: number; bins: number; round: boolean }
  const byRoot = new Map<number, Piece>()
  const seen = new Uint8Array(nv)
  for (let t = 0; t < idx.length; t++) {
    const v = idx[t]
    if (seen[v] || !live(t - (t % 3))) continue
    seen[v] = 1
    const r = root(weld[v])
    let p = byRoot.get(r)
    if (!p) byRoot.set(r, (p = { verts: [], cy: 0, cz: 0, rMax: 0, x0: Infinity, x1: -Infinity, bins: 0, round: false }))
    p.verts.push(v)
  }
  for (const p of byRoot.values()) {
    const bins = new Set<number>()
    for (const v of p.verts) {
      const x = src[v * F]
      const y = src[v * F + 1]
      const z = src[v * F + 2]
      p.cy += y
      p.cz += z
      p.rMax = Math.max(p.rMax, Math.hypot(y, z))
      p.x0 = Math.min(p.x0, x)
      p.x1 = Math.max(p.x1, x)
      bins.add(Math.floor(((Math.atan2(z, y) + Math.PI) / (2 * Math.PI)) * BINS) % BINS)
    }
    p.cy /= p.verts.length
    p.cz /= p.verts.length
    p.bins = bins.size
    // The wheel proper (tyre, rim, what is left of either) goes round the axle.
    p.round = p.bins >= 5 || Math.hypot(p.cy, p.cz) < 0.3 * p.rMax
  }
  let r0 = 0
  for (const p of byRoot.values()) if (p.round) r0 = Math.max(r0, p.rMax)
  if (r0 < 0.05) return m

  // The tyre: how wide it is, where the rim ends (the last bright metal), and its colour.
  let tx0 = Infinity
  let tx1 = -Infinity
  let rim = 0
  const greys: number[] = []
  for (const p of byRoot.values()) {
    if (!p.round) continue
    for (const v of p.verts) {
      const r = Math.hypot(src[v * F + 1], src[v * F + 2])
      const x = src[v * F]
      const u = src[v * F + 3]
      const lum = (Math.floor(u / 65536) + Math.floor((u % 65536) / 256) + (u % 256)) / 3
      if (r > 0.8 * r0) {
        tx0 = Math.min(tx0, x)
        tx1 = Math.max(tx1, x)
      }
      if (r > 0.88 * r0) greys.push(lum)
      if (lum > 80 && r < 0.97 * r0) rim = Math.max(rim, r)
    }
  }
  if (!(tx1 > tx0)) return m
  if (rim < 0.45 * r0 || rim > 0.86 * r0) rim = 0.66 * r0
  greys.sort((a, b) => a - b)
  const grey = Math.round(Math.max(14, Math.min(46, greys.length ? greys[greys.length >> 1] : 26)))

  // Loose bits: anything reaching past the tyre, and off-centre scraps wholly inboard or outboard of it.
  const drop = new Uint8Array(nv)
  for (const p of byRoot.values()) {
    if (p.round) continue
    const off = Math.hypot(p.cy, p.cz) > 0.3 * r0 && p.bins <= 4
    const outside = p.x1 < tx0 - 0.005 || p.x0 > tx1 + 0.005
    if (p.rMax > 1.03 * r0 || (off && outside)) for (const v of p.verts) drop[v] = 1
  }

  // Sized to the hub height, when the two are close (they are, but for a few centimetres).
  const k = hubR / r0 > 0.9 && hubR / r0 < 1.1 ? hubR / r0 : 1
  const R = r0 * k + 0.0015
  const rIn = rim * k + 0.004
  const x0 = tx0 - 0.002
  const x1 = tx1 + 0.002
  const w = x1 - x0

  // The new tyre's profile, inboard to outboard: side wall, shoulder, tread, shoulder, side wall.
  const prof: [number, number][] = [
    [x0, rIn], [x0, R * 0.93], [x0 + 0.14 * w, R], [x1 - 0.14 * w, R], [x1, R * 0.93], [x1, rIn],
  ]
  const edges = prof.length - 1
  const add = edges * 2 * (seg + 1)
  const out = new ArrayBuffer((nv + add) * F * 4)
  const f = new Float32Array(out)
  const b = new Int8Array(out)
  f.set(src)
  if (k !== 1) for (let i = 0; i < nv; i++) {
    f[i * F + 1] *= k
    f[i * F + 2] *= k
  }
  const colour = grey * 65536 + grey * 256 + grey
  let n = nv
  const tris: number[] = []
  for (let t = 0; t < idx.length; t += 3) {
    if (!live(t) || drop[idx[t]] || drop[idx[t + 1]] || drop[idx[t + 2]]) continue
    tris.push(idx[t], idx[t + 1], idx[t + 2])
  }
  for (let e = 0; e < edges; e++) {
    const [xa, ra] = prof[e]
    const [xb, rb] = prof[e + 1]
    // Outward: the profile turned a quarter (it runs inboard to outboard over the top).
    let nx = -(rb - ra)
    let nr = xb - xa
    const l = Math.hypot(nx, nr)
    nx /= l
    nr /= l
    const first = n
    for (let i = 0; i <= seg; i++) {
      const a = (i / seg) * Math.PI * 2
      const c = Math.cos(a)
      const s = Math.sin(a)
      for (const [x, r] of [[xa, ra], [xb, rb]]) {
        f[n * F] = x
        f[n * F + 1] = c * r
        f[n * F + 2] = s * r
        f[n * F + 3] = colour
        f[n * F + 4] = 8
        b[n * F * 4 + 20] = Math.round(nx * 127)
        b[n * F * 4 + 21] = Math.round(c * nr * 127)
        b[n * F * 4 + 22] = Math.round(s * nr * 127)
        b[n * F * 4 + 23] = C_BAKED
        n++
      }
    }
    for (let i = 0; i < seg; i++) {
      const A = first + i * 2
      const B = A + 1
      const C = A + 3
      const D = A + 2
      // Wound to face outward (as CB.quadN does): the corners' cross product against the normal.
      const ax = f[A * F], ay = f[A * F + 1], az = f[A * F + 2]
      const ux = f[B * F] - ax, uy = f[B * F + 1] - ay, uz = f[B * F + 2] - az
      const vx = f[D * F] - ax, vy = f[D * F + 1] - ay, vz = f[D * F + 2] - az
      const gx = uy * vz - uz * vy
      const gy = uz * vx - ux * vz
      const gz = ux * vy - uy * vx
      const a = ((i + 0.5) / seg) * Math.PI * 2
      if (gx * nx + (gy * Math.cos(a) + gz * Math.sin(a)) * nr >= 0) tris.push(A, B, C, A, C, D)
      else tris.push(A, C, B, A, D, C)
    }
  }
  return { vtx: out, idx: Uint16Array.from(tris), nv: n }
}
