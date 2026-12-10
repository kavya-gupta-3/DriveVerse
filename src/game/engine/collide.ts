/**
 * Footprint collision in the ground plane for the player's car.
 *
 * The car is an oriented rectangle (its footprint) tested against upright
 * circles (trunks, posts) and oriented boxes (walls, other cars). Each test
 * also looks at where the car was at the start of the physics step, so the
 * side it came in from decides the push-out direction: a fast car that has
 * sunk deep into a thin wall in one step is pushed back the way it came,
 * never out through the far side.
 *
 * Nothing here allocates; results go into a reused Contact2.
 */

/** The car's rectangle: centre, unit right and back axes, half width and half length. */
export class Footprint {
  x = 0
  z = 0
  rx = 1
  rz = 0
  bx = 0
  bz = 1
  hw = 1
  hl = 2

  set(x: number, z: number, rx: number, rz: number, hw: number, hl: number): void {
    this.x = x
    this.z = z
    this.rx = rx
    this.rz = rz
    // Back is the right axis turned a quarter to the right: (-rz, rx) is "right of right".
    this.bx = -rz
    this.bz = rx
    this.hw = hw
    this.hl = hl
  }

  copy(o: Footprint): void {
    this.x = o.x
    this.z = o.z
    this.rx = o.rx
    this.rz = o.rz
    this.bx = o.bx
    this.bz = o.bz
    this.hw = o.hw
    this.hl = o.hl
  }

  /** Radius of the circle that holds the whole rectangle. */
  reach(): number {
    return Math.sqrt(this.hw * this.hw + this.hl * this.hl)
  }
}

/** One contact: unit normal from the obstacle toward the car, depth, and the point. */
export class Contact2 {
  nx = 0
  nz = 0
  depth = 0
  px = 0
  pz = 0
}

/**
 * The car against an upright circle. `pre` is the car at the start of the
 * step. Returns true and fills `out` when they overlap.
 */
export function hitCircle(cur: Footprint, pre: Footprint, cx: number, cz: number, r: number, out: Contact2): boolean {
  const ux = cx - cur.x
  const uz = cz - cur.z
  const lx = ux * cur.rx + uz * cur.rz
  const lz = ux * cur.bx + uz * cur.bz
  const hw = cur.hw
  const hl = cur.hl
  const qx = lx < -hw ? -hw : lx > hw ? hw : lx
  const qz = lz < -hl ? -hl : lz > hl ? hl : lz
  const dx = lx - qx
  const dz = lz - qz
  const d2 = dx * dx + dz * dz
  if (d2 >= r * r) return false
  let nlx = 0
  let nlz = 0
  let cpx = qx
  let cpz = qz
  if (d2 > 1e-10) {
    const d = Math.sqrt(d2)
    nlx = -dx / d
    nlz = -dz / d
    out.depth = r - d
  } else {
    // The centre is inside the rectangle: find the face it came in through.
    const vx = cx - pre.x
    const vz = cz - pre.z
    const plx = vx * pre.rx + vz * pre.rz
    const plz = vx * pre.bx + vz * pre.bz
    const ox = Math.abs(plx) - pre.hw
    const oz = Math.abs(plz) - pre.hl
    let useX: boolean
    let sx: number
    let sz: number
    if (ox > 0 || oz > 0) {
      useX = ox > oz
      sx = plx >= 0 ? 1 : -1
      sz = plz >= 0 ? 1 : -1
    } else {
      useX = hw - Math.abs(lx) < hl - Math.abs(lz)
      sx = lx >= 0 ? 1 : -1
      sz = lz >= 0 ? 1 : -1
    }
    if (useX) {
      nlx = -sx
      out.depth = r + hw - sx * lx
      cpx = sx * hw
    } else {
      nlz = -sz
      out.depth = r + hl - sz * lz
      cpz = sz * hl
    }
  }
  out.nx = nlx * cur.rx + nlz * cur.bx
  out.nz = nlx * cur.rz + nlz * cur.bz
  out.px = cur.x + cpx * cur.rx + cpz * cur.bx
  out.pz = cur.z + cpx * cur.rz + cpz * cur.bz
  return true
}

/* Scratch for the box test: the four axes and the overlaps on them. */
const AX = new Float64Array(4)
const AZ = new Float64Array(4)
const END = new Float64Array(4)
const DEND = new Float64Array(4)
const START = new Float64Array(4)
const DSTART = new Float64Array(4)
const CX = new Float64Array(4)
const CZ = new Float64Array(4)

function project(f: Footprint, ax: number, az: number): number {
  return f.hw * Math.abs(f.rx * ax + f.rz * az) + f.hl * Math.abs(f.bx * ax + f.bz * az)
}

/**
 * The car against an oriented box: centre (bx, bz) now and (sbx, sbz) at the
 * start of the step, half sizes (hx, hz) along its own x axis (c, s) and z
 * axis (-s, c). Returns true and fills `out` when they overlap.
 */
export function hitBox(
  cur: Footprint, pre: Footprint,
  bx: number, bz: number, sbx: number, sbz: number, hx: number, hz: number, c: number, s: number,
  out: Contact2,
): boolean {
  AX[0] = cur.rx
  AZ[0] = cur.rz
  AX[1] = cur.bx
  AZ[1] = cur.bz
  AX[2] = c
  AZ[2] = s
  AX[3] = -s
  AZ[3] = c
  for (let i = 0; i < 4; i++) {
    const ax = AX[i]
    const az = AZ[i]
    const rb = hx * Math.abs(c * ax + s * az) + hz * Math.abs(-s * ax + c * az)
    const d = (cur.x - bx) * ax + (cur.z - bz) * az
    const e = project(cur, ax, az) + rb - Math.abs(d)
    if (e <= 0) return false
    END[i] = e
    DEND[i] = d
    const d0 = (pre.x - sbx) * ax + (pre.z - sbz) * az
    START[i] = project(pre, ax, az) + rb - Math.abs(d0)
    DSTART[i] = d0
  }
  // The axis that closed last during the step is the face that was struck.
  let best = -1
  let bestT = -1
  for (let i = 0; i < 4; i++) {
    if (START[i] < 0) {
      const t = -START[i] / (END[i] - START[i])
      if (t > bestT) {
        bestT = t
        best = i
      }
    }
  }
  let sign: number
  if (best >= 0) {
    sign = DSTART[best] >= 0 ? 1 : -1
  } else {
    best = 0
    for (let i = 1; i < 4; i++) if (END[i] < END[best]) best = i
    sign = DEND[best] >= 0 ? 1 : -1
  }
  const nx = AX[best] * sign
  const nz = AZ[best] * sign
  out.nx = nx
  out.nz = nz
  out.depth = END[best]
  // Contact point: the car's deepest corner against a box face, or the box's
  // deepest corner against a car face.
  if (best >= 2) {
    for (let k = 0; k < 4; k++) {
      const sx = k & 1 ? 1 : -1
      const sz = k & 2 ? 1 : -1
      CX[k] = cur.x + sx * cur.hw * cur.rx + sz * cur.hl * cur.bx
      CZ[k] = cur.z + sx * cur.hw * cur.rz + sz * cur.hl * cur.bz
    }
    supportAvg(nx, nz, out)
  } else {
    for (let k = 0; k < 4; k++) {
      const sx = k & 1 ? 1 : -1
      const sz = k & 2 ? 1 : -1
      CX[k] = bx + sx * hx * c - sz * hz * s
      CZ[k] = bz + sx * hx * s + sz * hz * c
    }
    supportAvg(-nx, -nz, out)
  }
  return true
}

/** Averages the corners in CX/CZ that reach furthest against (nx, nz). */
function supportAvg(nx: number, nz: number, out: Contact2): void {
  let lo = Infinity
  for (let k = 0; k < 4; k++) {
    const p = CX[k] * nx + CZ[k] * nz
    if (p < lo) lo = p
  }
  let sx = 0
  let sz = 0
  let n = 0
  for (let k = 0; k < 4; k++) {
    if (CX[k] * nx + CZ[k] * nz < lo + 0.08) {
      sx += CX[k]
      sz += CZ[k]
      n++
    }
  }
  out.px = sx / n
  out.pz = sz / n
}
