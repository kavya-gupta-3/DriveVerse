/**
 * What stands on one node of the road graph: its streets, junctions, blocks
 * and garage, all axis-aligned in the node's own coordinates (u east, v south).
 *
 * A crossroads is one junction with up to four arms. A village adds four
 * ground-level lots. Towns and cities are a lattice of streets whose shape
 * comes from which blocks exist; the two main axes carry the roads that
 * leave the node, in whatever class they arrive.
 */
import {
  B_GARAGE, B_HOUSES, B_LOW, B_MID, B_PARK, B_PARKING, B_PLAZA, B_TOWER, B_VILLAGE,
  CLS_HIGHWAY, CLS_RANK, CLS_STREET, FLY_TOP, HALF_W, METRO_LINE, METRO_N, N_CITY, N_CROSS, N_METRO, N_TOWN, N_VILLAGE, PITCH_CITY, PITCH_METRO, PITCH_TOWN,
  SUP_ADD, SUP_MED, SUP_NOSE,
  type Block, type Junction, type Layout, type LayoutGrid, type NodeInfo, type Pad, type Street,
} from './consts'
import { fbm } from './noise'
import { hash2, rnd2 } from './mathx'
import { placeName } from './names'

const A_N = 0
const A_E = 1
const A_S = 2
const A_W = 3

export function buildLayout(info: NodeInfo, seed: number): Layout {
  const kind = info.kind
  const R = info.R
  const ns = hash2(info.i, info.j, seed ^ 0x51f1c3)
  const metro = kind === N_METRO
  // Half the width of a road of each class, in this world.
  const W = (cls: number): number => HALF_W[cls] * info.rs
  const n = metro ? METRO_N : kind === N_CITY ? 4 : kind === N_TOWN ? 2 : 0
  // A super highway running on through the node: the main line on its axis (line 0, which carries the roads that
  // arrive) is that much wider, with a median down the middle; in a town it is the main street, a boulevard. A
  // metropolis carries one on through it on a main avenue (north-south, that is the one on the flyover in each square).
  const supW = (HALF_W[CLS_HIGHWAY] + SUP_ADD) * info.rs
  const supAxis = (axis: number): boolean => info.sup[axis === 0 ? A_E : A_S] === 1
  /** Half the width of a lattice line (axis 0 runs along u at v = line·P), whose class is cls. */
  const lineW = (axis: number, line: number, cls: number): number => (line === 0 && supAxis(axis) ? supW : W(cls))
  const P = metro ? PITCH_METRO : kind === N_CITY ? PITCH_CITY : PITCH_TOWN
  const S = 2 * n + 1
  const arm = info.arm
  const acls = (a: number) => (arm[a] ? info.armCls[a] : CLS_STREET)

  /* ---- which blocks exist ------------------------------------------- */
  const bN = 2 * n
  const blockOn = new Uint8Array(Math.max(1, bN * bN))
  const bAt = (bx: number, bz: number): number =>
    bx < -n || bx >= n || bz < -n || bz >= n ? 0 : blockOn[(bx + n) + (bz + n) * bN]
  if (n > 0) {
    for (let bz = -n; bz < n; bz++) {
      for (let bx = -n; bx < n; bx++) {
        const cx = (bx + 0.5) * P
        const cz = (bz + 0.5) * P
        const ring = Math.max(Math.abs(bx + 0.5), Math.abs(bz + 0.5))
        let on = false
        if (ring < 1 || metro) on = true
        else if (kind === N_TOWN) on = rnd2(bx * 7 + 3, bz * 5 + 1, ns) < 0.62
        else {
          const ang = Math.atan2(cz, cx)
          const reach = 300 + 120 * fbm(Math.cos(ang) * 1.3 + 5, Math.sin(ang) * 1.3 - 2, ns & 0xffff, 2)
          on = Math.hypot(cx, cz) < reach
        }
        if (on) blockOn[(bx + n) + (bz + n) * bN] = 1
      }
    }
  }

  /* ---- lattice segments --------------------------------------------- */
  // hOn(k, m): the piece of line v = m·P between u = k·P and (k + 1)·P.
  const hOn = (k: number, m: number): boolean => {
    if (k < -n || k >= n || m < -n || m > n) return false
    if (bAt(k, m - 1) || bAt(k, m)) return true
    return m === 0 && (k >= 0 ? arm[A_E] === 1 : arm[A_W] === 1)
  }
  const vOn = (k: number, m: number): boolean => {
    if (k < -n || k > n || m < -n || m >= n) return false
    if (bAt(k - 1, m) || bAt(k, m)) return true
    return k === 0 && (m >= 0 ? arm[A_S] === 1 : arm[A_N] === 1)
  }
  // In a metropolis every second line is a four-lane avenue; the others are two-lane streets.
  const side = (line: number): number => (metro && line % 2 === 0 ? CLS_HIGHWAY : CLS_STREET)
  // The main axes carry the roads that arrive, in their own class; a metropolis makes them avenues end to end.
  const hCls = (k: number, m: number): number => (m === 0 ? (metro ? CLS_HIGHWAY : k >= 0 ? acls(A_E) : acls(A_W)) : side(m))
  const vCls = (k: number, m: number): number => (k === 0 ? (metro ? CLS_HIGHWAY : m >= 0 ? acls(A_S) : acls(A_N)) : side(k))
  // The pieces from the outermost lattice line to the edge of the square, on a side: the main axis where a
  // road leaves through that arm, and every line where the square touches another of the metropolis.
  const seam = info.seam
  const stubCls = (a: number, line: number): number => {
    if (seam[a]) return line === 0 ? CLS_HIGHWAY : side(line)
    return line === 0 && arm[a] ? acls(a) : -1
  }

  // Arms at a lattice point, as a road class or -1.
  const armAt = (k: number, m: number, a: number): number => {
    if (a === A_N) return vOn(k, m - 1) ? vCls(k, m - 1) : m === -n ? stubCls(A_N, k) : -1
    if (a === A_S) return vOn(k, m) ? vCls(k, m) : m === n ? stubCls(A_S, k) : -1
    if (a === A_W) return hOn(k - 1, m) ? hCls(k - 1, m) : k === -n ? stubCls(A_W, m) : -1
    return hOn(k, m) ? hCls(k, m) : k === n ? stubCls(A_E, m) : -1
  }

  /* ---- junctions ----------------------------------------------------- */
  const junctions: Junction[] = []
  const jid = new Int32Array(S * S).fill(-1)
  for (let m = -n; m <= n; m++) {
    for (let k = -n; k <= n; k++) {
      const cN = armAt(k, m, A_N)
      const cE = armAt(k, m, A_E)
      const cS = armAt(k, m, A_S)
      const cW = armAt(k, m, A_W)
      const count = (cN >= 0 ? 1 : 0) + (cE >= 0 ? 1 : 0) + (cS >= 0 ? 1 : 0) + (cW >= 0 ? 1 : 0)
      if (count === 0) continue
      // In a metropolis the two main avenues do not meet: the north-south one flies over the other.
      if (metro && k === 0 && m === 0) continue
      const straightNS = count === 2 && cN >= 0 && cS >= 0
      const straightEW = count === 2 && cE >= 0 && cW >= 0
      // A straight run with no change of class needs no junction at all.
      if ((straightNS && cN === cS) || (straightEW && cE === cW)) continue
      const hwNS = Math.max(cN >= 0 ? lineW(1, k, cN) : 0, cS >= 0 ? lineW(1, k, cS) : 0)
      const hwEW = Math.max(cE >= 0 ? lineW(0, m, cE) : 0, cW >= 0 ? lineW(0, m, cW) : 0)
      const rankNS = Math.max(cN >= 0 ? CLS_RANK[cN] : -1, cS >= 0 ? CLS_RANK[cS] : -1)
      const rankEW = Math.max(cE >= 0 ? CLS_RANK[cE] : -1, cW >= 0 ? CLS_RANK[cW] : -1)
      const js = hash2(k + 40, m + 40, ns)
      let signal = false
      if (count >= 3) {
        if (metro) signal = true
        // Two super highways crossing: lights, not a stop sign.
        else if (k === 0 && m === 0 && supAxis(0) && supAxis(1)) signal = true
        else if (kind === N_CITY) signal = k === 0 || m === 0 || (count === 4 && (js & 255) < 80)
        else if (kind === N_TOWN) signal = k === 0 && m === 0
      }
      const id = junctions.length
      jid[(k + n) + (m + n) * S] = id
      junctions.push({
        id,
        u: k * P,
        v: m * P,
        hx: hwNS > 0 ? hwNS : 3,
        hz: hwEW > 0 ? hwEW : 3,
        st: new Int32Array([-1, -1, -1, -1]),
        arms: count,
        signal,
        prio: count < 3 ? 0 : rankNS > rankEW ? 1 : rankEW > rankNS ? 2 : 0,
        seed: js,
      })
    }
  }
  const jAt = (k: number, m: number): number =>
    k < -n || k > n || m < -n || m > n ? -1 : jid[(k + n) + (m + n) * S]

  /* ---- streets: runs of segments between junctions ------------------ */
  const streets: Street[] = []
  const lit = kind >= N_TOWN
  // axis 0: along u on line m. Pieces are indexed -n-1 (west stub) .. n (east stub).
  for (let axis = 0; axis < 2; axis++) {
    for (let line = -n; line <= n; line++) {
      const on = (k: number): boolean => {
        if (k === -n - 1) return stubCls(axis === 0 ? A_W : A_N, line) >= 0
        if (k === n) return stubCls(axis === 0 ? A_E : A_S, line) >= 0
        return axis === 0 ? hOn(k, line) : vOn(line, k)
      }
      const cls = (k: number): number => {
        if (k === -n - 1) return stubCls(axis === 0 ? A_W : A_N, line)
        if (k === n) return stubCls(axis === 0 ? A_E : A_S, line)
        return axis === 0 ? hCls(k, line) : vCls(line, k)
      }
      const junc = (k: number): number => (axis === 0 ? jAt(k, line) : jAt(line, k))
      let k = -n - 1
      while (k <= n) {
        if (!on(k)) {
          k++
          continue
        }
        // Piece k runs from lattice point k to k + 1; extend while nothing interrupts.
        let end = k
        while (end + 1 <= n && on(end + 1) && junc(end + 1) < 0 && cls(end + 1) === cls(k)) end++
        const jA = k === -n - 1 ? -1 : junc(k)
        const jB = end === n ? -1 : junc(end + 1)
        const c = cls(k)
        const half = (j: number): number => (j < 0 ? 0 : axis === 0 ? junctions[j].hx : junctions[j].hz)
        const a = k === -n - 1 ? -R : k * P + half(jA)
        const b = end === n ? R : (end + 1) * P - half(jB)
        const id = streets.length
        const s: Street = {
          id,
          axis,
          c: line * P,
          a,
          b,
          cls: c,
          hw: lineW(axis, line, c),
          ja: jA,
          jb: jB,
          arm: k === -n - 1 && !seam[axis === 0 ? A_W : A_N] ? (axis === 0 ? A_W : A_N) : end === n && !seam[axis === 0 ? A_E : A_S] ? (axis === 0 ? A_E : A_S) : -1,
          lit,
          fly: metro && axis === 1 && line === 0 && a < 0 && b > 0 ? FLY_TOP : 0,
          // (over the east-west avenue, as wide as that is)
          deck: lineW(0, 0, CLS_HIGHWAY) + 3.1,
          med: line === 0 && supAxis(axis) ? SUP_MED * info.rs : 0,
          seam: k === -n - 1 && seam[axis === 0 ? A_W : A_N] ? (axis === 0 ? A_W : A_N) : end === n && seam[axis === 0 ? A_E : A_S] ? (axis === 0 ? A_E : A_S) : -1,
        }
        streets.push(s)
        if (jA >= 0) junctions[jA].st[axis === 0 ? A_E : A_S] = id
        if (jB >= 0) junctions[jB].st[axis === 0 ? A_W : A_N] = id
        k = end + 1
      }
    }
  }

  /* ---- blocks -------------------------------------------------------- */
  const blocks: Block[] = []
  let pad: Pad | null = null
  let garage: Layout['garage'] = null
  const gbx = kind >= N_CITY ? 1 : 0
  const gbz = 0
  if (n > 0) {
    for (let bz = -n; bz < n; bz++) {
      for (let bx = -n; bx < n; bx++) {
        if (!bAt(bx, bz)) continue
        const u0 = bx * P + lineW(1, bx, vCls(bx, bz))
        const u1 = (bx + 1) * P - lineW(1, bx + 1, vCls(bx + 1, bz))
        const v0 = bz * P + lineW(0, bz, hCls(bx, bz))
        const v1 = (bz + 1) * P - lineW(0, bz + 1, hCls(bx, bz + 1))
        const ring = Math.max(Math.abs(bx + 0.5), Math.abs(bz + 0.5))
        const bs = hash2(bx + 90, bz + 90, ns)
        const r = (bs & 1023) / 1024
        let type: number
        if (bx === gbx && bz === gbz) type = B_GARAGE
        else if (kind === N_TOWN) {
          if (ring < 1) type = B_LOW
          else type = r < 0.62 ? B_HOUSES : r < 0.78 ? B_PARK : r < 0.9 ? B_LOW : B_PARKING
        } else if (metro) {
          // Towers through the middle, offices and flats round them, a park or a square now and then.
          if (ring < 2) type = r < 0.74 ? B_TOWER : r < 0.88 ? B_PLAZA : B_PARK
          else if (ring < 4) type = r < 0.5 ? B_TOWER : r < 0.84 ? B_MID : r < 0.93 ? B_PARK : B_PARKING
          else type = r < 0.3 ? B_TOWER : r < 0.78 ? B_MID : r < 0.88 ? B_LOW : r < 0.95 ? B_PARK : B_PARKING
        } else if (ring < 1) type = r < 0.86 ? B_TOWER : B_PLAZA
        else if (ring < 2) type = r < 0.62 ? B_MID : r < 0.8 ? B_TOWER : r < 0.9 ? B_PARK : r < 0.95 ? B_PLAZA : B_PARKING
        else if (ring < 3) type = r < 0.36 ? B_MID : r < 0.68 ? B_LOW : r < 0.8 ? B_PARK : r < 0.9 ? B_PARKING : B_HOUSES
        else type = r < 0.56 ? B_HOUSES : r < 0.8 ? B_LOW : r < 0.9 ? B_PARK : B_PARKING
        blocks.push({ u0, v0, u1, v1, type, raised: true, seed: bs, ring, big: metro })
        if (type === B_GARAGE) {
          // Forecourt on the main street, the building behind it.
          garage = { u0: u0 + 5, v0: v0 + 19, u1: u0 + 45, v1: v0 + 39 }
          pad = { u: u0 + 25, v: v0 + 10.5, yaw: 0 }
        }
      }
    }
    if (metro) {
      // The band between the outer ring street and the edge of the square is built up too, so the city
      // runs on to the next square with no field between.
      const inner = n * P + W(side(n)) + 2
      // Where it meets the next square the band stops short, leaving an alley along the seam.
      const outer = R - 2.5
      const sideArm = [A_N, A_E, A_S, A_W]
      for (let sideI = 0; sideI < 4; sideI++) {
        const sa = sideArm[sideI === 0 ? 0 : sideI === 1 ? 3 : sideI === 2 ? 2 : 1]
        // (the north and south bands are cut by the north-south lines, the west and east ones by the east-west lines:
        // each as wide as it really is, a super highway on the main avenue included)
        const lax = sideI % 2 === 0 ? 1 : 0
        for (let k = -n - 1; k <= n; k++) {
          // Along the side: from lattice line k to k + 1, the corners included. Where the square runs on into the
          // next, every line is a street through the band; otherwise only the main avenue, with alleys between.
          const gap = (line: number): number =>
            seam[sa] ? lineW(lax, line, line === 0 ? CLS_HIGHWAY : side(line)) + 2 : line === 0 ? lineW(lax, 0, CLS_HIGHWAY) + 2 : Math.abs(line) === METRO_LINE ? 7 : 2.5
          let a0 = k === -n - 1 ? -outer : k * P + gap(k)
          let a1 = k === n ? outer : (k + 1) * P - gap(k + 1)
          if (k === -n - 1) a1 = -inner
          if (k === n) a0 = inner
          if (a1 - a0 < 14) continue
          if ((k === -n - 1 || k === n) && sideI % 2 === 1) continue
          const bs = hash2(k + 300, sideI + 300, ns)
          const r = (bs & 1023) / 1024
          const type = r < 0.38 ? B_MID : r < 0.6 ? B_TOWER : r < 0.8 ? B_LOW : r < 0.9 ? B_PARKING : B_PARK
          const sgn = sideI < 2 ? -1 : 1
          const lo = sgn < 0 ? -outer : inner
          const hi = sgn < 0 ? -inner : outer
          if (sideI % 2 === 0) blocks.push({ u0: a0, v0: lo, u1: a1, v1: hi, type, raised: true, seed: bs, ring: n + 1, big: true })
          else blocks.push({ u0: lo, v0: a0, u1: hi, v1: a1, type, raised: true, seed: bs, ring: n + 1, big: true })
        }
      }
    }
  } else if (kind === N_VILLAGE) {
    // The lots keep clear of the road: the crossing's size, or where the road runs straight through, its width.
    const j = junctions[0]
    let hx = j ? j.hx : 4.4
    let hz = j ? j.hz : 4.4
    if (!j) {
      for (const st of streets) {
        if (st.axis === 0) hz = Math.max(hz, st.hw)
        else hx = Math.max(hx, st.hw)
      }
    }
    const far = R - 18
    const quads = [
      [hx + 3, -far, far, -hz - 3],
      [-far, -far, -hx - 3, -hz - 3],
      [hx + 3, hz + 3, far, far],
      [-far, hz + 3, -hx - 3, far],
    ]
    for (let q = 0; q < 4; q++) {
      const [u0, v0, u1, v1] = quads[q]
      blocks.push({ u0, v0, u1, v1, type: B_VILLAGE, raised: false, seed: hash2(q, 17, ns), ring: 1, big: false })
    }
  }

  return {
    info,
    pitch: P,
    streets,
    junctions,
    blocks,
    pad,
    garage,
    name: kind === N_CROSS ? '' : placeName(ns, kind),
    fly: streets.find((s) => s.fly > 0) ?? null,
    grid: null,
  }
}

/**
 * How far a local point is inside the median of a super highway running through the node (metres from its kerb),
 * or a negative number where there is none. The median stops SUP_NOSE short of each crossing.
 */
export function medianDepth(L: Layout, u: number, v: number): number {
  const ss = L.streets
  for (let q = 0; q < ss.length; q++) {
    const s = ss[q]
    // (on a flyover the median is up on the deck, and the ground beneath is the avenue it crosses)
    if (s.med <= 0 || s.fly > 0) continue
    const along = s.axis === 0 ? u : v
    const lat = Math.abs(s.axis === 0 ? v - s.c : u - s.c)
    if (lat >= s.med || along < s.a + (s.ja >= 0 ? SUP_NOSE : 0) || along > s.b - (s.jb >= 0 ? SUP_NOSE : 0)) continue
    return s.med - lat
  }
  return -1
}

/** True when a local point lies on one of the node's streets or junctions. */
export function onStreet(L: Layout, u: number, v: number, grow: number): boolean {
  const js = L.junctions
  for (let q = 0; q < js.length; q++) {
    const j = js[q]
    if (Math.abs(u - j.u) <= j.hx + grow && Math.abs(v - j.v) <= j.hz + grow) return true
  }
  const ss = L.streets
  for (let q = 0; q < ss.length; q++) {
    const s = ss[q]
    if (s.axis === 0) {
      if (u >= s.a && u <= s.b && Math.abs(v - s.c) <= s.hw + grow) return true
    } else if (v >= s.a && v <= s.b && Math.abs(u - s.c) <= s.hw + grow) return true
  }
  return false
}

/** How far from a street a lookup still needs the true distance; beyond it, "far" will do. */
const NEAR = 12
const CELL_G = 32

function buildGrid(L: Layout): LayoutGrid {
  const R = L.info.R + NEAR
  const n = Math.ceil((2 * R) / CELL_G)
  const lists: number[][][] = [[], [], []]
  for (let k = 0; k < 3; k++) for (let i = 0; i < n * n; i++) lists[k].push([])
  const add = (k: number, id: number, u0: number, v0: number, u1: number, v1: number): void => {
    const i0 = Math.max(0, Math.floor((u0 + R) / CELL_G))
    const i1 = Math.min(n - 1, Math.floor((u1 + R) / CELL_G))
    const j0 = Math.max(0, Math.floor((v0 + R) / CELL_G))
    const j1 = Math.min(n - 1, Math.floor((v1 + R) / CELL_G))
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) lists[k][j * n + i].push(id)
  }
  L.streets.forEach((s, id) => {
    const w = s.hw + NEAR
    if (s.axis === 0) add(0, id, s.a - NEAR, s.c - w, s.b + NEAR, s.c + w)
    else add(0, id, s.c - w, s.a - NEAR, s.c + w, s.b + NEAR)
  })
  L.junctions.forEach((j, id) => add(1, id, j.u - j.hx - NEAR, j.v - j.hz - NEAR, j.u + j.hx + NEAR, j.v + j.hz + NEAR))
  L.blocks.forEach((b, id) => add(2, id, b.u0, b.v0, b.u1, b.v1))
  const items: number[] = []
  const heads = [new Int32Array(n * n * 2), new Int32Array(n * n * 2), new Int32Array(n * n * 2)]
  for (let k = 0; k < 3; k++) {
    for (let i = 0; i < n * n; i++) {
      heads[k][i * 2] = items.length
      heads[k][i * 2 + 1] = lists[k][i].length
      for (const id of lists[k][i]) items.push(id)
    }
  }
  return { cell: CELL_G, n, st: heads[0], jn: heads[1], bl: heads[2], items: Int32Array.from(items) }
}

/** The grid cell a local point falls in, or -1 off the grid. */
function gridCell(L: Layout, u: number, v: number): number {
  const g = L.grid ?? (L.grid = buildGrid(L))
  const R = L.info.R + NEAR
  const i = Math.floor((u + R) / g.cell)
  const j = Math.floor((v + R) / g.cell)
  return i < 0 || j < 0 || i >= g.n || j >= g.n ? -1 : j * g.n + i
}

/**
 * Distance from a local point to the nearest paved edge (negative on the road).
 * Exact within NEAR metres of a street; further off it may answer just "far".
 */
export function streetDistance(L: Layout, u: number, v: number): number {
  let best = 1e9
  const cellI = gridCell(L, u, v)
  if (cellI < 0) return best
  const g = L.grid as LayoutGrid
  const it = g.items
  const js = L.junctions
  for (let q = g.jn[cellI * 2], e = q + g.jn[cellI * 2 + 1]; q < e; q++) {
    const j = js[it[q]]
    const du = Math.abs(u - j.u) - j.hx
    const dv = Math.abs(v - j.v) - j.hz
    const d = du > 0 && dv > 0 ? Math.hypot(du, dv) : Math.max(du, dv)
    if (d < best) best = d
  }
  const ss = L.streets
  for (let q = g.st[cellI * 2], e = q + g.st[cellI * 2 + 1]; q < e; q++) {
    const s = ss[it[q]]
    const along = s.axis === 0 ? u : v
    const across = Math.abs((s.axis === 0 ? v : u) - s.c) - s.hw
    const out = along < s.a ? s.a - along : along > s.b ? along - s.b : 0
    const d = out > 0 ? (across > 0 ? Math.hypot(out, across) : out) : across
    if (d < best) best = d
  }
  return best
}

export function blockAt(L: Layout, u: number, v: number): Block | null {
  const cellI = gridCell(L, u, v)
  if (cellI < 0) return null
  const g = L.grid as LayoutGrid
  const bs = L.blocks
  for (let q = g.bl[cellI * 2], e = q + g.bl[cellI * 2 + 1]; q < e; q++) {
    const b = bs[g.items[q]]
    if (u >= b.u0 && u <= b.u1 && v >= b.v0 && v <= b.v1) return b
  }
  return null
}
