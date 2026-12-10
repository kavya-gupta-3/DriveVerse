/**
 * The camera: a chase view that swings behind the car, a longer one, a
 * bonnet view, the driver's seat, and the slow circle round the car in the
 * garage.
 *
 * In the seat the head is not bolted to the car: it is pressed back under
 * power, tips forward under the brakes and leans out a little in a corner,
 * but, as a driver's neck does, it keeps the eyes level: the view turns with
 * the car at once, rides up and down the hills, and takes out most of the
 * body's roll and the jolts of its springs, so the road ahead holds still.
 * The cabin is drawn in that same steadied frame (`seatQ`), so it sits still
 * round the eye as a real cabin does round its driver: only the world outside
 * tips, gently, as the body leans. (Drawn with the body's whole lean while the
 * head took most of it out, a tall bus's cabin swung against every turn.)
 *
 * It follows a smoothed heading rather than the car itself, leans toward the
 * way the car is actually going when it slides, turns round when reversing,
 * widens its lens with speed, and never dips under the ground.
 */
import { buildCabin } from './engine/cabin'
import { bodyCurves } from './engine/carmesh'
import type { Ground } from './engine/consts'
import { angDiff, damp } from './engine/mathx'
import type { CabinModel, GroundSource, VehicleBody } from './engine/types'
import type { VehicleSpec } from './engine/vehicles'

const g: Ground = { h: 0, mat: 0, road: false }

/** The rotation whose columns are (rx ry rz), (ux uy uz) and (bx by bz), as a quaternion (x y z w) into `q`. */
function quatOf(rx: number, ry: number, rz: number, ux: number, uy: number, uz: number, bx: number, by: number, bz: number, q: Float64Array): void {
  const tr = rx + uy + bz
  if (tr > 0) {
    const s = 0.5 / Math.sqrt(tr + 1)
    q[3] = 0.25 / s
    q[0] = (uz - by) * s
    q[1] = (bx - rz) * s
    q[2] = (ry - ux) * s
  } else if (rx > uy && rx > bz) {
    const s = 2 * Math.sqrt(1 + rx - uy - bz)
    q[3] = (uz - by) / s
    q[0] = 0.25 * s
    q[1] = (ux + ry) / s
    q[2] = (bx + rz) / s
  } else if (uy > bz) {
    const s = 2 * Math.sqrt(1 + uy - rx - bz)
    q[3] = (bx - rz) / s
    q[0] = (ux + ry) / s
    q[1] = 0.25 * s
    q[2] = (by + uz) / s
  } else {
    const s = 2 * Math.sqrt(1 + bz - rx - uy)
    q[3] = (ry - ux) / s
    q[0] = (bx + rz) / s
    q[1] = (by + uz) / s
    q[2] = 0.25 * s
  }
  const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1
  for (let i = 0; i < 4; i++) q[i] /= l
}

export class ChaseCamera {
  /** Position in the world. */
  readonly eye = new Float64Array(3)
  /** Axes in the world: right, up, back. */
  readonly basis = new Float32Array(9)
  /** Vertical field of view, radians. */
  fov = 1
  private heading = 0
  private eyeY = 0
  private reverse = 0
  private orbit = 0.9
  private shake = 0
  private fresh = true
  /** True when the last update put the eye in the driver's seat, looking forward. */
  inCockpit = false
  /**
   * From the seat: the frame the player's car and its cabin are drawn in (a quaternion, as the body's): the car's
   * heading, the head's smoothed pitch and the share of the roll it keeps. The eye sits in it, so the cabin is
   * still round the eye.
   */
  readonly seatQ = new Float64Array([0, 0, 0, 1])
  private cab: CabinModel | null = null
  private cabSpec: VehicleSpec | null = null
  private cabRhd = false
  /** The car's velocity last frame, its smoothed acceleration, and where the head has swayed to (car frame). */
  private readonly pv = new Float64Array(3)
  private readonly acc = new Float64Array(3)
  private readonly sway = new Float64Array(3)
  /** The head's pitch (smoothed from the car's) and the share of the body's roll it keeps, radians. */
  private headPitch = 0
  private headRoll = 0
  /** Where the bonnet camera rides on this car: height and distance back from the model origin. */
  private hoodSpec: VehicleSpec | null = null
  private hoodY = 1
  private hoodZ = 0

  /** The next update jumps straight to its place instead of easing there. */
  snap(): void {
    this.fresh = true
  }

  /**
   * The title screen's view: a slow circle round (cx, cy, cz) at `dist` metres
   * and `height` above it, looking at a point a little over it. `angle` in radians.
   */
  titleOrbit(cx: number, cy: number, cz: number, angle: number, dist: number, height: number, aspect: number): void {
    const e = this.eye
    e[0] = cx + Math.sin(angle) * dist
    e[1] = cy + height
    e[2] = cz + Math.cos(angle) * dist
    let bx = e[0] - cx
    let by = e[1] - (cy + 0.7)
    let bz = e[2] - cz
    const l = Math.hypot(bx, by, bz) || 1
    bx /= l
    by /= l
    bz /= l
    let rx = bz
    let rz = -bx
    const rl = Math.hypot(rx, rz) || 1
    rx /= rl
    rz /= rl
    const b = this.basis
    b[0] = rx
    b[1] = 0
    b[2] = rz
    b[3] = by * rz
    b[4] = bz * rx - bx * rz
    b[5] = -by * rx
    b[6] = bx
    b[7] = by
    b[8] = bz
    this.fov = aspect < 1.2 ? Math.min(1.75, 2 * Math.atan(Math.tan(0.5) / Math.max(0.3, aspect))) : 0.9
    this.inCockpit = false
    this.fresh = true
  }

  /** A jolt from a crash or a landing; `strength` in m/s. */
  kick(strength: number): void {
    this.shake = Math.min(1, this.shake + strength * 0.06)
  }

  /**
   * @param mode 0 chase, 1 far chase, 2 bonnet, 3 the driver's seat
   * @param garage circle the car instead
   * @param lookYaw, lookPitch the player's look-around, radians
   * @param aspect width over height of the view
   * @param wide the player's choice of lens: under 1 narrower, over 1 wider
   */
  update(
    dt: number, car: VehicleBody, mode: number, garage: boolean, lookYaw: number, lookPitch: number, lookBack: boolean,
    aspect: number, ground: GroundSource, calm: boolean, time: number, rhd = false, wide = 1,
  ): void {
    const spec = car.spec
    const q = car.rquat
    const x = q[0]
    const y = q[1]
    const z = q[2]
    const w = q[3]
    // The car's own axes in the world: right, up and back.
    const rx = 1 - 2 * (y * y + z * z)
    const ry = 2 * (x * y + z * w)
    const rz = 2 * (x * z - y * w)
    const ux = 2 * (x * y - z * w)
    const uy = 1 - 2 * (x * x + z * z)
    const uz = 2 * (y * z + x * w)
    const bx = 2 * (x * z + y * w)
    const by = 2 * (y * z - x * w)
    const bz = 1 - 2 * (x * x + y * y)
    const px = car.rpos[0]
    const py = car.rpos[1]
    const pz = car.rpos[2]
    const speed = car.speed
    const fast = Math.min(1, Math.abs(speed) / 70)
    const b = this.basis
    this.shake *= Math.exp(-dt * 5)

    let fov = 0.98 + (calm ? 0.08 : 0.24) * fast
    this.inCockpit = false
    if (mode === 3 && !garage && !lookBack) {
      // In the seat. The cabin says where the driver's eye is.
      if (this.cabSpec !== spec || this.cabRhd !== rhd || !this.cab) {
        this.cab = buildCabin(spec, rhd)
        this.cabSpec = spec
        this.cabRhd = rhd
      }
      const seat = this.cab.eye
      const v = car.vel
      const pv = this.pv
      const acc = this.acc
      const sw = this.sway
      // The car's heading and pitch, and its roll about the way it points, against the level.
      const fl = Math.hypot(bx, bz)
      const hx = fl > 1e-6 ? -bx / fl : 0
      const hz = fl > 1e-6 ? -bz / fl : -1
      const pitch = Math.atan2(-by, fl)
      const roll = Math.atan2(ry, uy)
      if (this.fresh || calm || dt <= 1e-4) {
        acc[0] = acc[1] = acc[2] = 0
        sw[0] = sw[1] = sw[2] = 0
        this.headPitch = pitch
        this.headRoll = roll * 0.3
      } else {
        // What the body feels, in its own frame: to the right, upward, backward.
        const ax = (v[0] - pv[0]) / dt
        const ay = (v[1] - pv[1]) / dt
        const az = (v[2] - pv[2]) / dt
        const k = damp(7, dt)
        acc[0] += (ax * rx + ay * ry + az * rz - acc[0]) * k
        acc[1] += (ax * ux + ay * uy + az * uz - acc[1]) * k
        acc[2] += (ax * bx + ay * by + az * bz - acc[2]) * k
        const lim = (x: number, m: number): number => (x < -m ? -m : x > m ? m : x)
        const q = damp(5, dt)
        sw[0] += (lim(-acc[0] * 0.0035, 0.03) - sw[0]) * q
        sw[1] += (lim(-acc[1] * 0.0016, 0.014) - sw[1]) * q
        sw[2] += (lim(-acc[2] * 0.0042, 0.035) - sw[2]) * q
        // Up and down hills the eyes follow the car closely; the quicker nods of the springs are smoothed out.
        this.headPitch += (pitch - this.headPitch) * damp(9, dt)
        // A little of the body's roll is felt; the rest the neck takes out.
        this.headRoll += (lim(roll, 0.5) * 0.3 - this.headRoll) * damp(6, dt)
      }
      pv[0] = v[0]
      pv[1] = v[1]
      pv[2] = v[2]
      // The head's own frame: the car's heading at once, its pitch smoothed, its roll mostly taken out.
      const cp = Math.cos(this.headPitch)
      const sp = Math.sin(this.headPitch)
      // Back, then the level up and right across it, then those rolled by the share of the roll kept.
      const hbx = -hx * cp
      const hby = -sp
      const hbz = -hz * cp
      const lux = -hx * sp
      const luy = cp
      const luz = -hz * sp
      const lrx = luy * hbz - luz * hby
      const lry = luz * hbx - lux * hbz
      const lrz = lux * hby - luy * hbx
      const cr = Math.cos(this.headRoll)
      const sr = Math.sin(this.headRoll)
      const Rx = lrx * cr + lux * sr
      const Ry = lry * cr + luy * sr
      const Rz = lrz * cr + luz * sr
      const Ux = lux * cr - lrx * sr
      const Uy = luy * cr - lry * sr
      const Uz = luz * cr - lrz * sr
      // The cabin is drawn in this frame (right, up, back), and the eye sits in it: the seat, and the sway.
      quatOf(Rx, Ry, Rz, Ux, Uy, Uz, hbx, hby, hbz, this.seatQ)
      const lx = seat[0] + sw[0]
      let ly = seat[1] + sw[1]
      const lz = seat[2] + sw[2]
      if (!calm && this.shake > 0.002) ly += Math.sin(time * 53) * this.shake * 0.012
      this.eye[0] = px + Rx * lx + Ux * ly + hbx * lz
      this.eye[1] = py + Ry * lx + Uy * ly + hby * lz
      this.eye[2] = pz + Rz * lx + Uz * ly + hbz * lz
      // Turn the head about that up (looking round), then nod about the turned right.
      const turn = lookYaw
      const c = Math.cos(turn)
      const s = Math.sin(turn)
      // The eyes rest on the road: the rim of the wheel and the dials sit along the bottom of the picture
      // and never take more than about a quarter of it. A tall screen sees further down, so the head lifts a little.
      const tall = aspect < 1.2 ? Math.min(1, (1.2 - aspect) / 0.7) : 0
      // Low supercars look level over their long, high dash; the rest look down a touch.
      const sitLow = spec.style === 'super' || spec.style === 'hyper' || spec.style === 'track' || spec.style === 'wedge' || spec.style === 'gt' || spec.style === 'roadster'
      const nod = (sitLow ? -0.035 : -0.05) + 0.1 * tall - lookPitch * 0.95
      const cn = Math.cos(nod)
      const sn = Math.sin(nod)
      const kx = hbx * c + Rx * s
      const ky = hby * c + Ry * s
      const kz = hbz * c + Rz * s
      b[0] = Rx * c - hbx * s
      b[1] = Ry * c - hby * s
      b[2] = Rz * c - hbz * s
      b[3] = Ux * cn + kx * sn
      b[4] = Uy * cn + ky * sn
      b[5] = Uz * cn + kz * sn
      b[6] = kx * cn - Ux * sn
      b[7] = ky * cn - Uy * sn
      b[8] = kz * cn - Uz * sn
      // A low car's view is a touch narrower, so the road ahead fills more of it.
      fov = (sitLow ? 0.92 : 1.0) + (calm ? 0.03 : 0.1) * fast
      this.inCockpit = true
    } else if ((mode === 2 || mode === 3) && !garage) {
      // On the bonnet: ride with the car, looking where it points. It sits outside the body, over the middle of
      // the bonnet just ahead of the windscreen (on the nose of a bus or a van), so nothing of the car's inside
      // is ever in the picture. Looking back, from here or from the seat, is the view over the tail.
      if (this.hoodSpec !== spec) {
        const cv = bodyCurves(spec)
        const t = cv.cabin ? cv.sh.hood * 0.9 : cv.sh.hood * 0.55
        this.hoodSpec = spec
        this.hoodY = Math.max(cv.top(t), cv.mid(t)) + 0.3
        this.hoodZ = cv.zAt(t)
      }
      const tail = lookBack
      const up = tail ? spec.hgt * 0.78 : this.hoodY
      const back = tail ? spec.len - spec.wheelbase / 2 - spec.frontOver + 0.1 : this.hoodZ
      const ex = px + ux * up + bx * back
      const ey = py + uy * up + by * back
      const ez = pz + uz * up + bz * back
      this.eye[0] = ex
      this.eye[1] = ey
      this.eye[2] = ez
      const turn = lookYaw + (lookBack ? Math.PI : 0)
      const c = Math.cos(turn)
      const s = Math.sin(turn)
      // Turn the car's right and back about its up to look around.
      b[0] = rx * c - bx * s
      b[1] = ry * c - by * s
      b[2] = rz * c - bz * s
      b[3] = ux
      b[4] = uy
      b[5] = uz
      b[6] = bx * c + rx * s
      b[7] = by * c + ry * s
      b[8] = bz * c + rz * s
      fov += 0.1
    } else {
      const carYaw = Math.atan2(bx, bz)
      let want = carYaw
      if (garage) {
        if (!calm) this.orbit += dt * 0.22
        want = carYaw + this.orbit
      } else {
        // Lean toward the way the car is really going, and turn round to reverse.
        const vx = car.vel[0]
        const vz = car.vel[2]
        if (vx * vx + vz * vz > 16) {
          const lean = angDiff(Math.atan2(-vx, -vz), carYaw)
          if (Math.abs(lean) < 1.4) want += lean * 0.45
        }
        this.reverse = speed < -1.5 ? Math.min(1, this.reverse + dt * 2) : Math.max(0, this.reverse - dt * 3)
        if (this.reverse > 0.6) want += Math.PI
      }
      if (this.fresh) this.heading = want
      else this.heading += angDiff(want, this.heading) * damp(garage ? 3 : 5.5, dt)
      const h = this.heading + lookYaw + (lookBack && !garage ? Math.PI : 0)
      const far = mode === 1 && !garage
      let dist = garage ? spec.len * 1.02 + 3.6 : (spec.len * 0.62 + 4.5) * (far ? 1.6 : 1) + fast * 1.6
      let height = garage ? spec.hgt * 0.42 + 1.0 : (spec.hgt * 0.7 + 1.2) * (far ? 1.45 : 1)
      // A tall, narrow view needs to stand further back to keep the car in it.
      if (aspect < 1) {
        dist *= 1.18
        height *= 1.12
      }
      const tx = px
      const ty = py + spec.hgt * 0.62
      const tz = pz
      const ex = tx + Math.sin(h) * dist
      const ez = tz + Math.cos(h) * dist
      let ey = ty + height + lookPitch * dist * 0.6
      ground.ground(ex, ez, ey, g)
      if (ey < g.h + 0.9) ey = g.h + 0.9
      if (this.fresh) this.eyeY = ey
      else this.eyeY += (ey - this.eyeY) * damp(9, dt)
      if (this.eyeY < g.h + 0.7) this.eyeY = g.h + 0.7
      let sx = 0
      let sy = 0
      if (!calm && this.shake > 0.002) {
        sx = Math.sin(time * 61) * this.shake * 0.16
        sy = Math.sin(time * 47 + 1.3) * this.shake * 0.12
      }
      this.eye[0] = ex + sx
      this.eye[1] = this.eyeY + sy
      this.eye[2] = ez
      // Look a little ahead of the car, more at speed.
      const ahead = garage ? 0 : 1.5 + fast * 3.5
      const lx = tx - Math.sin(h) * ahead
      const ly = ty + (garage ? -0.1 : 0.35)
      const lz = tz - Math.cos(h) * ahead
      let kx = this.eye[0] - lx
      let ky = this.eye[1] - ly
      let kz = this.eye[2] - lz
      const kl = Math.hypot(kx, ky, kz) || 1
      kx /= kl
      ky /= kl
      kz /= kl
      // right = worldUp x back, up = back x right
      let ax = kz
      let az = -kx
      const al = Math.hypot(ax, az) || 1
      ax /= al
      az /= al
      b[0] = ax
      b[1] = 0
      b[2] = az
      b[3] = ky * az
      b[4] = kz * ax - kx * az
      b[5] = -ky * ax
      b[6] = kx
      b[7] = ky
      b[8] = kz
    }
    fov *= wide
    // Keep a sensible width of view on tall screens; from the seat a little less, or the cabin fills the picture.
    if (aspect < 1.2) fov = Math.max(fov, 2 * Math.atan(Math.tan(0.52) / Math.max(0.3, aspect)))
    this.fov = Math.min(this.inCockpit ? 1.5 : 1.75, fov)
    this.fresh = false
  }
}
