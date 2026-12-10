/**
 * The player's vehicle: a rigid body on four ray-cast wheels.
 *
 * The body is a 6-degree-of-freedom rigid body whose state lives at the
 * centre of mass; pos and quat are derived from it for the model origin.
 * step() runs fixed 1/120 s sub-steps from an accumulator and blends the last
 * two for drawing. Every sub-step:
 *  1. casts one ray per wheel along the body's down axis onto the ground
 *     (GroundSource), with a local slope from two nearby samples;
 *  2. applies gravity, aerodynamic drag and downforce, water, and the
 *     spring-damper force of each suspension along the ground normal;
 *  3. solves the tyres, the bump stops and the body's own corners against the
 *     ground together with a few sequential-impulse passes. A tyre is a soft
 *     lateral damper (a linear cornering stiffness) plus drive and brake
 *     impulses, clamped to its friction circle; a saturated tyre slides on a
 *     lower kinetic grip until it hooks up again;
 *  4. integrates, then pushes the footprint out of walls, posts and other
 *     cars with impulses at the height of the centre of mass;
 *  5. runs the gearbox, the wheel spin, water, the flip-back and the events.
 *
 * Driving aids keep it friendly with a keyboard: the steering lock shrinks
 * with speed so full lock asks for about what the front tyres can give (a
 * little less at speed, so a tap on the key cannot unsettle the car), a
 * little counter-steer follows the body's slip angle, traction control caps
 * the drive by spec.slide, and stability control turns the body back toward
 * where it is going once it slides further than the car's character allows.
 * The handbrake switches that last one off: a slide the driver asked for is
 * the driver's.
 *
 * Nothing allocates after the constructor.
 */
import { WATER, type Ground } from './consts'
import { Contact2, Footprint, hitBox, hitCircle } from './collide'
import {
  AID_ABS, AID_ESC, AID_TC, BOX_SIZE, CARBOX_SIZE, CIRCLE_SIZE, EV_FLIP, EV_IMPACT, EV_LAND, EV_SCRAPE, EV_SHIFT, EV_SPLASH, HIT_SIZE,
  type Colliders, type DriveInput, type EventBuf, type GroundSource, type VehicleBody,
} from './types'
import { hasNitro, type VehicleSpec } from './vehicles'

/** Fixed sub-step. */
const H = 1 / 120
const MAX_SUB = 8
const G = 9.81
/** Solver passes over all contacts per sub-step. */
const ITER = 4
/** Share of the engine's power that reaches the road. */
const EFF = 0.85
/** Seconds of nitro in a full bottle, seconds to fill an empty one, and how much harder it pulls. */
const NITRO_TIME = 3.6
const NITRO_REFILL = 16
const NITRO_POWER = 1.8
/** Below this speed the drive force stops growing (clutch and traction take over). */
const KNEE = 4
/** Rolling resistance on a hard road, times the normal load. */
const CRR = 0.013
/** Distance of the two slope samples from the contact. */
const GRAD = 0.35
/** Cornering stiffness, per radian of slip, times the normal load. */
const C_FRONT = 11
const C_REAR = 14
/** Rear tyres hold a little more than the fronts, so the car understeers at the limit. */
const REAR_MU = 1.05
const MAX_ANG = 14
const MAX_VEL = 340
const REVERSE_TOP = 11.5
/** The engine's pull at top speed in top gear (see the drive force): top gear runs to 1 / 1.06 of its range there. */
const PF_TOP = 1 - 1.8 * (1 / 1.06 - 0.88) * (1 / 1.06 - 0.88)

/* Surfaces, indexed by M_*: grip, whether loose, and rolling drag (c0 + c1 · speed) × load. */
const MU = [1.0, 0.72, 0.6, 0.52, 0.36, 0.8, 0.95, 0.4]
const LOOSE = [0, 1, 1, 1, 1, 0, 0, 1]
const DRAG0 = [0, 0.02, 0.05, 0.11, 0.07, 0.008, 0.002, 0.12]
const DRAG1 = [0, 0.0016, 0.011, 0.024, 0.017, 0, 0, 0.03]

/* Body points that touch the ground: four bottom and four top corners and the belly. */
const NB = 9

function clamp(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v
}

export class Vehicle implements VehicleBody {
  readonly spec: VehicleSpec
  readonly pos = new Float64Array(3)
  readonly quat = new Float64Array(4)
  readonly rpos = new Float64Array(3)
  readonly rquat = new Float64Array(4)
  readonly vel = new Float64Array(3)
  readonly angVel = new Float64Array(3)
  readonly wheelPos = new Float32Array(12)
  readonly wheelSteer = new Float32Array(4)
  readonly wheelSpin = new Float32Array(4)
  readonly wheelOn = new Uint8Array(4)
  readonly wheelSlip = new Float32Array(4)
  readonly wheelMat = new Uint8Array(4)
  readonly wheelHit = new Float32Array(12)
  yaw = 0
  speed = 0
  rpm: number
  gear = 1
  gas = 0
  braking = false
  grounded = 0
  airTime = 0
  slipAngle = 0
  flooded = false
  aids = 0
  wet = 0

  /* ---- fixed properties ---- */
  private readonly m: number
  private readonly im: number
  /** Inverse principal inertia in the body frame: about right, up, back. */
  private readonly iIb = new Float64Array(3)
  /** Centre of mass in the model frame: (0, comH, comZ). */
  private readonly comY: number
  private readonly comZ: number
  /** Wheel mounts relative to the centre of mass, body frame. */
  private readonly wx = new Float64Array(4)
  private readonly wz = new Float64Array(4)
  private readonly wTop: number
  private readonly rayLen: number
  private readonly droop: number
  private readonly sag: number
  private readonly kSpring = new Float64Array(4)
  private readonly cDamp = new Float64Array(4)
  private readonly nStatic = new Float64Array(4)
  /** Share of the drive each axle takes when both touch: front, rear. */
  private readonly driveF: number
  private readonly driveR: number
  private readonly gearTop: Float64Array
  private readonly cdk: number
  private readonly kdf: number
  private readonly lockMax: number
  private readonly shiftTime: number
  private kin = 0.9
  /** Body points relative to the centre of mass, body frame. */
  private readonly bpx = new Float64Array(NB)
  private readonly bpy = new Float64Array(NB)
  private readonly bpz = new Float64Array(NB)
  /** Footprint centre behind the centre of mass, along the body's back axis. */
  private readonly footZ: number

  /* ---- state ---- */
  private readonly c = new Float64Array(3)
  private readonly R = new Float64Array(9)
  private readonly ii = new Float64Array(9)
  private acc = 0
  private readonly prevPos = new Float64Array(3)
  private readonly prevQuat = new Float64Array(4)
  private readonly prevHub = new Float64Array(4)
  private readonly goodC = new Float64Array(3)
  private readonly goodQ = new Float64Array(4)
  private steerN = 0
  /** Seconds left before stability control comes back after the handbrake. */
  private hbT = 0
  private betaPrev = 0
  private betaRate = 0
  /* ---- how forgiving the car is (setFeel) ---- */
  /** Tyre grip is the spec's times this, and more again with speed, but never enough to tip the car over. */
  private gripK = 1
  private gripSpeed = 0
  private gripCap = 9
  /** The grip in use this step. */
  private gripNow = 1
  /** Stability control: scale of the slip it allows, and its strength. */
  private escB = 1
  private escGain = 1
  /** How far power may loosen the driven wheels, 0..1. */
  private loose = 1
  /** Steering speed, and how much of the front grip full lock asks for at speed. */
  private steerRate = 1
  private lockFast = 0.95
  /** Share of the throttle stability control lets through, and its lamp. */
  private escCut = 1
  private escOn = 0
  private steerAng = 0
  private shiftT = 0
  private flipT = 0
  private rightT = -1
  private readonly rightQ0 = new Float64Array(4)
  private readonly rightQ1 = new Float64Array(4)
  private rightY0 = 0
  private rightY1 = 0
  private floodT = 0
  private wasWet = false
  private splashCool = 0
  private readonly impMax = new Float64Array(3)
  private readonly impCool = new Float64Array(3)
  private scrape = 0
  private scrapeCool = 0
  private landV = 0
  private stuckT = 0
  private holding = false
  private pedalDrive = 0
  nitro = 1
  boosting = false
  private nitroShut = false
  private readonly nitroOK: boolean
  private pedalBrake = 0
  private dir = 1
  private sub = 0

  /* ---- per wheel ---- */
  private readonly s = new Float64Array(4)
  private readonly tPrev = new Float64Array(4)
  private readonly gh = new Float64Array(4)
  private readonly gsx = new Float64Array(4)
  private readonly gsz = new Float64Array(4)
  /** Where each wheel's slope was last measured. */
  private readonly slx = new Float64Array(4)
  private readonly slz = new Float64Array(4)
  private readonly ggx = new Float64Array(4)
  private readonly ggz = new Float64Array(4)
  private readonly gMat = new Uint8Array(4)
  private readonly on = new Uint8Array(4)
  private readonly nx = new Float64Array(4)
  private readonly ny = new Float64Array(4)
  private readonly nz = new Float64Array(4)
  /** Contact point relative to the centre of mass. */
  private readonly crx = new Float64Array(4)
  private readonly cry = new Float64Array(4)
  private readonly crz = new Float64Array(4)
  /** Where the tyre forces act: the contact raised toward the centre of mass. */
  private readonly arx = new Float64Array(4)
  private readonly ary = new Float64Array(4)
  private readonly arz = new Float64Array(4)
  private readonly fx = new Float64Array(4)
  private readonly fy = new Float64Array(4)
  private readonly fz = new Float64Array(4)
  private readonly lx = new Float64Array(4)
  private readonly ly = new Float64Array(4)
  private readonly lz = new Float64Array(4)
  private readonly kN = new Float64Array(4)
  private readonly kL = new Float64Array(4)
  private readonly kF = new Float64Array(4)
  private readonly N = new Float64Array(4)
  private readonly pen = new Float64Array(4)
  private readonly mu = new Float64Array(4)
  private readonly drive = new Float64Array(4)
  private readonly brakeF = new Float64Array(4)
  private readonly gam = new Float64Array(4)
  private readonly lamN = new Float64Array(4)
  private readonly lamL = new Float64Array(4)
  private readonly lamF = new Float64Array(4)
  private readonly lamB = new Float64Array(4)
  private readonly latPrev = new Float64Array(4)
  private readonly demand = new Float64Array(4)
  private readonly clampedF = new Uint8Array(4)
  private readonly sliding = new Uint8Array(4)
  private readonly locked = new Uint8Array(4)
  private readonly spinRate = new Float64Array(4)
  private readonly spinExtra = new Float64Array(4)

  /* ---- per body point ---- */
  private readonly brx = new Float64Array(NB)
  private readonly bry = new Float64Array(NB)
  private readonly brz = new Float64Array(NB)
  private readonly bnx = new Float64Array(NB)
  private readonly bny = new Float64Array(NB)
  private readonly bnz = new Float64Array(NB)
  private readonly bpen = new Float64Array(NB)
  private readonly bk = new Float64Array(NB)
  private readonly blam = new Float64Array(NB)
  private readonly bt1 = new Float64Array(NB)
  private readonly bt2 = new Float64Array(NB)
  private readonly bon = new Uint8Array(NB)
  private yLo = 0
  private yHi = 0

  /* ---- scratch ---- */
  private readonly gr: Ground = { h: 0, mat: 0, road: false }
  private readonly fp = new Footprint()
  private readonly fpPre = new Footprint()
  private readonly ct = new Contact2()
  private readonly tq = new Float64Array(4)

  constructor(spec: VehicleSpec) {
    this.nitroOK = hasNitro(spec)
    this.spec = spec
    const m = spec.mass
    this.m = m
    this.im = 1 / m
    const L = spec.len
    const W = spec.wid
    const Hb = spec.hgt - spec.clearance * 0.5
    this.iIb[0] = 1 / ((m / 12) * (L * L + Hb * Hb) * 0.8)
    this.iIb[1] = 1 / ((m / 12) * (L * L + W * W) * 0.85)
    this.iIb[2] = 1 / ((m / 12) * (W * W + Hb * Hb) * 0.8)
    // Weight split by layout: engines over the driven wheels.
    const front = spec.frontWeight ?? (spec.drive === 'fwd' ? 0.61 : spec.drive === 'awd' ? 0.55 : 0.52)
    const wb = spec.wheelbase
    this.comY = spec.comH
    this.comZ = -(front - 0.5) * wb
    const omega = 2 * Math.PI * spec.susHz
    this.sag = G / (omega * omega)
    this.droop = clamp(this.sag, spec.susTravel * 0.6, spec.susTravel * 1.1)
    this.wTop = spec.wheelR + spec.susTravel - spec.comH
    this.rayLen = spec.susTravel + this.droop + spec.wheelR
    for (let w = 0; w < 4; w++) {
      const isFront = w < 2
      this.wx[w] = (w & 1 ? 0.5 : -0.5) * spec.track
      this.wz[w] = (isFront ? -wb / 2 : wb / 2) - this.comZ
      const share = isFront ? front : 1 - front
      const corner = (m * share) / 2
      this.nStatic[w] = corner * G
      this.kSpring[w] = corner * omega * omega
      this.cDamp[w] = 2 * spec.susDamp * corner * omega
      this.s[w] = 0
      this.tPrev[w] = spec.susTravel + spec.wheelR
    }
    this.driveF = spec.drive === 'fwd' ? 1 : spec.drive === 'awd' ? spec.frontDrive ?? 0.42 : 0
    this.driveR = 1 - this.driveF
    // Gears: a geometric ladder whose top gear reaches the redline just past top speed.
    const n = spec.gears
    const vTop = spec.topSpeed / 3.6
    this.gearTop = new Float64Array(n + 1)
    const vMax = vTop * 1.06
    const v1 = (vMax * 1.6) / (n + 2.5)
    const qr = n > 1 ? Math.pow(vMax / v1, 1 / (n - 1)) : 1
    for (let g = 1; g <= n; g++) this.gearTop[g] = v1 * Math.pow(qr, g - 1)
    this.gearTop[0] = REVERSE_TOP
    // Drag sized so drive = drag + rolling exactly at the quoted top speed.
    const dfShare = spec.downforce ?? (spec.style === 'super' ? 0.5 : spec.style === 'coupe' ? 0.2 : 0)
    this.kdf = (dfShare * m * G) / (vTop * vTop)
    const pw = EFF * spec.power * 1000
    this.cdk = (pw / vTop - CRR * (m * G + this.kdf * vTop * vTop)) / (vTop * vTop)
    this.lockMax = (spec.steerLock * Math.PI) / 180
    this.shiftTime = spec.shiftTime ?? (spec.style === 'super' ? 0.09 : 0.13 + 0.25 * clamp((m - 1500) / 10000, 0, 1))
    this.setFeel(0, 1)
    // Body points: bottom corners sit a little above the sills at the ends (approach angles).
    const nose = -wb / 2 - spec.frontOver - this.comZ
    const tail = L - wb / 2 - spec.frontOver - this.comZ
    const hw = W / 2 - 0.04
    const lowEnd = spec.clearance + 0.1 - spec.comH
    const top = spec.hgt - spec.comH
    for (let k = 0; k < 8; k++) {
      this.bpx[k] = k & 1 ? hw : -hw
      this.bpz[k] = k & 2 ? tail : nose
      this.bpy[k] = k & 4 ? top : lowEnd
    }
    this.bpx[8] = 0
    this.bpy[8] = spec.clearance - spec.comH
    this.bpz[8] = (nose + tail) / 2
    this.footZ = (nose + tail) / 2
    this.rpm = spec.idle
    this.quat[3] = 1
    this.rquat[3] = 1
  }

  /**
   * How forgiving the car is. Easy gives every tyre more grip than it really
   * has, and more again with speed (as though every car wore wings), so a
   * fast bend can be taken by turning the wheel; the stability control steps
   * in early and power barely loosens the tail. Sporty is half of that. Real
   * is the tyres as they are, with only a light hand from the aids.
   */
  setFeel(feel: number, steer: number): void {
    const sp = this.spec
    const easy = feel <= 0
    const real = feel >= 2
    this.gripK = easy ? 1.22 : real ? 1 : 1.1
    this.gripSpeed = easy ? 0.42 : real ? 0 : 0.2
    // Grip past what would lift the inside wheels only rolls a tall vehicle over.
    this.gripCap = Math.max(sp.grip, (0.9 * sp.track) / (2 * sp.comH))
    this.escB = easy ? 0.75 : real ? 1.4 : 1
    this.escGain = (easy ? 1 - 0.55 * sp.slide : 1 - 0.8 * sp.slide) * (real ? 0.5 : 1)
    this.loose = easy ? 0.45 : 1
    // A sliding tyre gives up a little grip, more on a car meant to slide: a small step, so the limit is a slope and not a cliff.
    this.kin = easy ? 0.97 - 0.06 * sp.slide : 0.95 - 0.1 * sp.slide
    this.lockFast = easy ? 0.98 : 0.95
    this.steerRate = steer <= 0 ? 0.72 : steer >= 2 ? 1.4 : 1
  }

  /* ================================================================== */
  /* Placing                                                            */
  /* ================================================================== */

  place(x: number, z: number, yaw: number, ground: GroundSource): void {
    const sp = this.spec
    const sy = Math.sin(yaw)
    const cy = Math.cos(yaw)
    const gr = this.gr
    let hFL = 0
    let hFR = 0
    let hRL = 0
    let hRR = 0
    for (let w = 0; w < 4; w++) {
      const mx = this.wx[w]
      const mz = this.wz[w] + this.comZ
      ground.ground(x + mx * cy + mz * sy, z - mx * sy + mz * cy, 1e4, gr)
      if (w === 0) hFL = gr.h
      else if (w === 1) hFR = gr.h
      else if (w === 2) hRL = gr.h
      else hRR = gr.h
    }
    const pitch = Math.atan((hFL + hFR - hRL - hRR) / (2 * sp.wheelbase))
    const roll = Math.atan((hFR + hRR - hFL - hRL) / (2 * sp.track))
    const oy = (hFL + hFR + hRL + hRR) / 4
    // q = yaw · pitch (about right) · roll (about back).
    const ch = Math.cos(yaw / 2)
    const shh = Math.sin(yaw / 2)
    const cp = Math.cos(pitch / 2)
    const spp = Math.sin(pitch / 2)
    const cr = Math.cos(roll / 2)
    const srr = Math.sin(roll / 2)
    // yaw (0, sh, 0, ch) * pitch (sp, 0, 0, cp)
    const ax = ch * spp
    const ay = shh * cp
    const az = -shh * spp
    const aw = ch * cp
    // * roll (0, 0, sr, cr)
    const q = this.quat
    q[0] = ax * cr + ay * srr
    q[1] = ay * cr - ax * srr
    q[2] = aw * srr + az * cr
    q[3] = aw * cr - az * srr
    this.frame()
    const R = this.R
    const c = this.c
    c[0] = x + R[1] * this.comY + R[2] * this.comZ
    c[1] = oy + R[4] * this.comY + R[5] * this.comZ
    c[2] = z + R[7] * this.comY + R[8] * this.comZ
    this.vel.fill(0)
    this.angVel.fill(0)
    this.hbT = 0
    this.betaPrev = 0
    this.betaRate = 0
    this.escCut = 1
    this.escOn = 0
    this.aids = 0
    for (let w = 0; w < 4; w++) {
      this.s[w] = 0
      this.prevHub[w] = 0
      this.tPrev[w] = sp.susTravel + sp.wheelR
      this.sliding[w] = 0
      this.latPrev[w] = 0
      this.spinExtra[w] = 0
      this.spinRate[w] = 0
      this.wheelSlip[w] = 0
      this.ggx[w] = 0
      this.ggz[w] = 0
      this.slx[w] = 1e9
    }
    this.acc = 0
    this.steerN = 0
    this.steerAng = 0
    this.shiftT = 0
    this.flipT = 0
    this.rightT = -1
    this.floodT = 0
    this.flooded = false
    this.wasWet = false
    this.stuckT = 0
    this.gear = 1
    this.dir = 1
    this.rpm = sp.idle
    this.gas = 0
    this.airTime = 0
    this.yaw = yaw
    this.speed = 0
    this.slipAngle = 0
    this.goodC.set(c)
    this.goodQ.set(q)
    this.derive()
    this.prevPos.set(this.pos)
    this.prevQuat.set(q)
    this.blend(0)
  }

  /* ================================================================== */
  /* Stepping                                                           */
  /* ================================================================== */

  step(dt: number, ground: GroundSource, input: DriveInput, col: Colliders, ev: EventBuf): void {
    if (!(dt > 0)) return
    if (dt > 0.25) dt = 0.25
    // Nitro: it fires while held with something left in the bottle and the brake off, and refills slowly.
    // An empty bottle stays shut until the button is let go or a fifth has come back, so it never stutters.
    if (this.nitro <= 0.005) this.nitroShut = true
    if (this.nitroShut && (input.boost !== true || this.nitro >= 0.2)) this.nitroShut = false
    this.boosting = this.nitroOK && input.boost === true && !this.nitroShut && (input.brake || 0) < 0.1 && this.dir >= 0
    if (this.boosting) this.nitro = Math.max(0, this.nitro - dt / NITRO_TIME)
    else this.nitro = Math.min(1, this.nitro + dt / NITRO_REFILL)
    for (let k = 0; k < 3; k++) {
      this.impMax[k] = 0
      this.impCool[k] -= dt
    }
    this.scrape = 0
    this.scrapeCool -= dt
    this.splashCool -= dt
    this.acc += dt
    let n = 0
    while (this.acc >= H && n < MAX_SUB) {
      this.prevPos.set(this.pos)
      this.prevQuat.set(this.quat)
      for (let w = 0; w < 4; w++) this.prevHub[w] = this.s[w]
      this.subStep(ground, input, col, ev)
      this.acc -= H
      n++
    }
    // A long stall is dropped rather than caught up.
    if (this.acc >= H) this.acc -= Math.floor(this.acc / H) * H
    this.blend(this.acc / H)
    this.report(ev)
  }

  private subStep(ground: GroundSource, inp: DriveInput, col: Colliders, ev: EventBuf): void {
    this.sub++
    if (this.rightT >= 0) {
      this.righting(ground, ev)
      return
    }
    this.frame()
    this.controls(inp)
    this.wheels(ground)
    this.bodyPoints(ground)
    this.forces()
    this.solve()
    this.integrate()
    this.collide(col)
    this.after(ev)
  }

  /* ---- orientation -------------------------------------------------- */

  /** Rotation matrix (row-major, columns = right, up, back) and world inverse inertia. */
  private frame(): void {
    const q = this.quat
    const x = q[0]
    const y = q[1]
    const z = q[2]
    const w = q[3]
    const R = this.R
    R[0] = 1 - 2 * (y * y + z * z)
    R[1] = 2 * (x * y - z * w)
    R[2] = 2 * (x * z + y * w)
    R[3] = 2 * (x * y + z * w)
    R[4] = 1 - 2 * (x * x + z * z)
    R[5] = 2 * (y * z - x * w)
    R[6] = 2 * (x * z - y * w)
    R[7] = 2 * (y * z + x * w)
    R[8] = 1 - 2 * (x * x + y * y)
    const a = this.iIb
    const ii = this.ii
    for (let i = 0; i < 3; i++) {
      for (let j = i; j < 3; j++) {
        const v = R[i * 3] * a[0] * R[j * 3] + R[i * 3 + 1] * a[1] * R[j * 3 + 1] + R[i * 3 + 2] * a[2] * R[j * 3 + 2]
        ii[i * 3 + j] = v
        ii[j * 3 + i] = v
      }
    }
  }

  /* ---- impulse helpers ---------------------------------------------- */

  private apply(rx: number, ry: number, rz: number, jx: number, jy: number, jz: number): void {
    const v = this.vel
    const im = this.im
    v[0] += jx * im
    v[1] += jy * im
    v[2] += jz * im
    const tx = ry * jz - rz * jy
    const ty = rz * jx - rx * jz
    const tz = rx * jy - ry * jx
    const ii = this.ii
    const w = this.angVel
    w[0] += ii[0] * tx + ii[1] * ty + ii[2] * tz
    w[1] += ii[3] * tx + ii[4] * ty + ii[5] * tz
    w[2] += ii[6] * tx + ii[7] * ty + ii[8] * tz
  }

  /** Inverse effective mass of the body at r along d. */
  private kEff(rx: number, ry: number, rz: number, dx: number, dy: number, dz: number): number {
    const cx = ry * dz - rz * dy
    const cy = rz * dx - rx * dz
    const cz = rx * dy - ry * dx
    const ii = this.ii
    return this.im +
      cx * (ii[0] * cx + ii[1] * cy + ii[2] * cz) +
      cy * (ii[3] * cx + ii[4] * cy + ii[5] * cz) +
      cz * (ii[6] * cx + ii[7] * cy + ii[8] * cz)
  }

  /** Velocity of the body point at r, along d. */
  private vAt(rx: number, ry: number, rz: number, dx: number, dy: number, dz: number): number {
    const v = this.vel
    const w = this.angVel
    return (v[0] + w[1] * rz - w[2] * ry) * dx + (v[1] + w[2] * rx - w[0] * rz) * dy + (v[2] + w[0] * ry - w[1] * rx) * dz
  }

  /* ---- controls ----------------------------------------------------- */

  private controls(inp: DriveInput): void {
    const sp = this.spec
    const R = this.R
    const v = this.vel
    // Forward speed and body slip angle at the centre of mass.
    const vf = -(v[0] * R[2] + v[1] * R[5] + v[2] * R[8])
    const vr = v[0] * R[0] + v[1] * R[3] + v[2] * R[6]
    const av = Math.abs(vf)
    // Nitro means flat out.
    const thr = this.boosting ? 1 : clamp(inp.throttle || 0, 0, 1)
    const brk = clamp(inp.brake || 0, 0, 1)
    let drive = 0
    let brake = 0
    if (thr > 0.02 && brk > 0.02) {
      brake = Math.max(thr, brk)
    } else if (thr > 0.02) {
      if (vf < -0.5) brake = thr
      else {
        drive = thr
        this.dir = 1
      }
    } else if (brk > 0.02) {
      if (vf > 0.5) brake = brk
      else {
        drive = brk
        this.dir = -1
      }
    }
    this.holding = drive === 0 && brake === 0 && av < 0.3 && this.grounded > 0
    this.pedalDrive = drive
    this.pedalBrake = brake
    this.braking = brake > 0.05

    // Steering: rate-limited, then scaled to what the front tyres can use at this speed.
    // The grip the tyres have this step: the spec's, helped by the feel, and by speed.
    let gn = sp.grip * this.gripK * (1 + this.gripSpeed * clamp((av - 12) / 45, 0, 1))
    if (gn > this.gripCap) gn = this.gripCap
    this.gripNow = gn
    const want = clamp(inp.steer || 0, -1, 1)
    const back = want * this.steerN < 0 || Math.abs(want) < Math.abs(this.steerN)
    const rate = ((back ? 6 : 3.6) - clamp(av / 40, 0, 1) * (back ? 2 : 1.6)) * this.steerRate
    const d = want - this.steerN
    const stepN = rate * H
    this.steerN += d > stepN ? stepN : d < -stepN ? -stepN : d
    const muF = gn
    const v2 = av * av
    // Full lock asks a little more than the front tyres hold in town, a little less on the open road.
    const fit = ((sp.wheelbase * muF * G) / (v2 > 1 ? v2 : 1) + muF / C_FRONT) * (1.12 - (1.12 - this.lockFast) * clamp((av - 15) / 30, 0, 1))
    const lock = fit < this.lockMax ? fit : this.lockMax
    let ang = -this.steerN * lock
    // Counter-steer: turn the front wheels toward where the car is going.
    if (vf > 3) {
      const beta = Math.atan2(-vr, vf)
      const ab = Math.abs(beta)
      if (ab > 0.03) {
        const k = 0.55 * clamp((ab - 0.03) / 0.08, 0, 1)
        ang += beta * k
      }
    }
    this.steerAng = clamp(ang, -this.lockMax, this.lockMax)
    // Ackermann: the inner wheel turns tighter.
    const t = Math.tan(this.steerAng)
    if (Math.abs(t) > 1e-4) {
      const rad = sp.wheelbase / t
      const half = sp.track / 2
      this.wheelSteer[0] = Math.atan(sp.wheelbase / (rad - half))
      this.wheelSteer[1] = Math.atan(sp.wheelbase / (rad + half))
    } else {
      this.wheelSteer[0] = 0
      this.wheelSteer[1] = 0
    }
    this.wheelSteer[2] = 0
    this.wheelSteer[3] = 0
    const hb = inp.handbrake === true
    if (hb) this.hbT = 1.2
    else if (this.hbT > 0) this.hbT -= H
    // Stability control. beta is how far the car's travel is to the left of its nose; a body sliding
    // further than its character allows is turned back toward its travel by a yaw moment (what braking
    // one wheel gives), the turn-back is damped so it does not swing through, and the throttle eases.
    const beta = vf > 3 ? Math.atan2(-vr, vf) : 0
    this.betaRate += ((beta - this.betaPrev) / H - this.betaRate) * 0.2
    this.betaPrev = beta
    this.escCut = 1
    this.escOn = 0
    if (vf > 8 && this.grounded >= 2 && this.hbT <= 0) {
      // Past the slip a tyre runs at on the limit of a clean corner; much further on a car made to slide.
      const b0 = (0.13 + 0.15 * sp.slide + 0.4 * sp.slide * sp.slide) * this.escB
      const ab = Math.abs(beta)
      if (ab > b0 * 0.6) {
        const gain = this.escGain
        const ex = ab > b0 ? ab - b0 : 0
        const lim = 7 * gain
        const acc = clamp(((beta > 0 ? ex : -ex) * 30 + this.betaRate * 5 * clamp((ab - b0 * 0.6) / (b0 * 0.4), 0, 1)) * gain, -lim, lim)
        const w = this.angVel
        w[0] += R[1] * acc * H
        w[1] += R[4] * acc * H
        w[2] += R[7] * acc * H
        if (ex > 0.02) {
          this.escCut = 1 - 0.7 * gain * clamp(ex / 0.15, 0, 1)
          this.escOn = AID_ESC
        }
      }
    }
    this.locked[0] = 0
    this.locked[1] = 0
    this.locked[2] = hb ? 1 : 0
    this.locked[3] = hb ? 1 : 0
  }

  /* ---- wheels ------------------------------------------------------- */

  private wheels(ground: GroundSource): void {
    const sp = this.spec
    const R = this.R
    const c = this.c
    const gr = this.gr
    const ux = R[1]
    const uy = R[4]
    const uz = R[7]
    const rollK = clamp(sp.roll * 0.6, 0, 1)
    const pitchK = 0.5
    for (let w = 0; w < 4; w++) {
      // Ray from the top of the suspension travel along the body's down axis.
      const bx = this.wx[w]
      const by = this.wTop
      const bz = this.wz[w]
      const tx = c[0] + R[0] * bx + R[1] * by + R[2] * bz
      const ty = c[1] + R[3] * bx + R[4] * by + R[5] * bz
      const tz = c[2] + R[6] * bx + R[7] * by + R[8] * bz
      let tp = this.tPrev[w]
      if (tp > this.rayLen) tp = this.rayLen
      const sx = tx - ux * tp
      const sz = tz - uz * tp
      const sy = ty - uy * tp
      ground.ground(sx, sz, sy + sp.wheelR, gr)
      const h0 = gr.h
      this.gMat[w] = gr.mat
      // The slope is refreshed every other sub-step, alternating diagonals, or
      // at once if the wheel has moved far from where it was last measured.
      const ddx = sx - this.slx[w]
      const ddz = sz - this.slz[w]
      if (((this.sub + w + (w >> 1)) & 1) === 0 || ddx * ddx + ddz * ddz > 0.36) {
        ground.ground(sx + GRAD, sz, sy + sp.wheelR, gr)
        const hx = gr.h
        ground.ground(sx, sz + GRAD, sy + sp.wheelR, gr)
        this.ggx[w] = (hx - h0) / GRAD
        this.ggz[w] = (gr.h - h0) / GRAD
        this.slx[w] = sx
        this.slz[w] = sz
      }
      this.gh[w] = h0
      this.gsx[w] = sx
      this.gsz[w] = sz
      const gx = this.ggx[w]
      const gz = this.ggz[w]
      const il = 1 / Math.sqrt(gx * gx + 1 + gz * gz)
      const nx = -gx * il
      const ny = il
      const nz = -gz * il
      this.nx[w] = nx
      this.ny[w] = ny
      this.nz[w] = nz
      // Where the ray meets the ground plane.
      const den = nx * ux + ny * uy + nz * uz
      let hit = false
      let t = 0
      if (den > 0.25) {
        t = (nx * (tx - sx) + ny * (ty - h0) + nz * (tz - sz)) / den
        if (t < this.rayLen) hit = true
        if (t < 0) t = 0
      }
      this.on[w] = hit ? 1 : 0
      this.lamN[w] = 0
      this.lamL[w] = 0
      this.lamF[w] = 0
      this.lamB[w] = 0
      if (!hit) {
        this.tPrev[w] = this.rayLen
        this.s[w] += (-this.droop - this.s[w]) * 0.15
        this.N[w] = 0
        this.pen[w] = 0
        const hwx = tx - ux * (this.rayLen)
        const hwz = tz - uz * (this.rayLen)
        this.wheelHit[w * 3] = hwx
        this.wheelHit[w * 3 + 1] = ty - uy * this.rayLen
        this.wheelHit[w * 3 + 2] = hwz
        continue
      }
      this.tPrev[w] = t
      const comp = sp.susTravel + sp.wheelR - t
      this.s[w] = comp > sp.susTravel + 0.04 ? sp.susTravel + 0.04 : comp
      // Contact point relative to the centre of mass.
      const px = tx - ux * t
      const py = ty - uy * t
      const pz = tz - uz * t
      this.wheelHit[w * 3] = px
      this.wheelHit[w * 3 + 1] = py
      this.wheelHit[w * 3 + 2] = pz
      const rx = px - c[0]
      const ry = py - c[1]
      const rz = pz - c[2]
      this.crx[w] = rx
      this.cry[w] = ry
      this.crz[w] = rz
      // Spring and damper along the ground normal; digressive damping above 0.5 m/s.
      const sdot = -this.vAt(rx, ry, rz, nx, ny, nz)
      const cd = sdot > 0 ? this.cDamp[w] * 0.75 : this.cDamp[w] * 1.3
      const as = Math.abs(sdot)
      const dampF = as < 0.5 ? cd * sdot : cd * (0.5 + (as - 0.5) * 0.35) * (sdot > 0 ? 1 : -1)
      let f = this.kSpring[w] * (this.sag + comp) + dampF
      if (comp > sp.susTravel) f += this.kSpring[w] * 10 * (comp - sp.susTravel)
      if (f < 0) f = 0
      if (f > this.nStatic[w] * 12) f = this.nStatic[w] * 12
      this.N[w] = f
      this.pen[w] = comp - sp.susTravel - 0.02
      this.kN[w] = this.kEff(rx, ry, rz, nx, ny, nz)
      // Tyre directions in the ground plane.
      const st = this.wheelSteer[w]
      const sn = Math.sin(st)
      const cs = Math.cos(st)
      let fx = -(R[0] * sn + R[2] * cs)
      let fy = -(R[3] * sn + R[5] * cs)
      let fz = -(R[6] * sn + R[8] * cs)
      const dn = fx * nx + fy * ny + fz * nz
      fx -= nx * dn
      fy -= ny * dn
      fz -= nz * dn
      const fl = Math.sqrt(fx * fx + fy * fy + fz * fz) || 1
      fx /= fl
      fy /= fl
      fz /= fl
      this.fx[w] = fx
      this.fy[w] = fy
      this.fz[w] = fz
      // Lateral = forward × normal (points right).
      this.lx[w] = fy * nz - fz * ny
      this.ly[w] = fz * nx - fx * nz
      this.lz[w] = fx * ny - fy * nx
      // Tyre forces act part-way up toward the centre of mass (lean and dive, but no tripping).
      const ru = rx * ux + ry * uy + rz * uz
      const lift = ru * (1 - rollK)
      this.arx[w] = rx - ux * lift
      this.ary[w] = ry - uy * lift
      this.arz[w] = rz - uz * lift
      const la = this.lx[w]
      const lb = this.ly[w]
      const lc = this.lz[w]
      this.kL[w] = this.kEff(this.arx[w], this.ary[w], this.arz[w], la, lb, lc)
      const liftF = ru * (1 - pitchK)
      this.kF[w] = this.kEff(rx - ux * liftF, ry - uy * liftF, rz - uz * liftF, fx, fy, fz)
    }
  }

  /* ---- body against the ground -------------------------------------- */

  private bodyPoints(ground: GroundSource): void {
    const R = this.R
    const c = this.c
    let lo = Infinity
    let hi = -Infinity
    for (let k = 0; k < NB; k++) {
      const bx = this.bpx[k]
      const by = this.bpy[k]
      const bz = this.bpz[k]
      const rx = R[0] * bx + R[1] * by + R[2] * bz
      const ry = R[3] * bx + R[4] * by + R[5] * bz
      const rz = R[6] * bx + R[7] * by + R[8] * bz
      const px = c[0] + rx
      const py = c[1] + ry
      const pz = c[2] + rz
      if (k < 8) {
        if (py < lo) lo = py
        if (py > hi) hi = py
      }
      // Ground under the point: the plane measured by the nearest wheel.
      const w = (bz < 0 ? 0 : 2) + (bx < 0 ? 0 : 1)
      let gx = this.ggx[w]
      let gz = this.ggz[w]
      let h = this.gh[w] + gx * (px - this.gsx[w]) + gz * (pz - this.gsz[w])
      if (k === 8 && py < h + 0.6) {
        ground.ground(px, pz, py + 0.3, this.gr)
        h = this.gr.h
        gx = (this.ggx[0] + this.ggx[1] + this.ggx[2] + this.ggx[3]) * 0.25
        gz = (this.ggz[0] + this.ggz[1] + this.ggz[2] + this.ggz[3]) * 0.25
      }
      const pen = h - py
      this.blam[k] = 0
      this.bt1[k] = 0
      this.bt2[k] = 0
      if (pen < -0.02) {
        this.bon[k] = 0
        continue
      }
      this.bon[k] = 1
      const il = 1 / Math.sqrt(gx * gx + 1 + gz * gz)
      const nx = -gx * il
      const ny = il
      const nz = -gz * il
      this.brx[k] = rx
      this.bry[k] = ry
      this.brz[k] = rz
      this.bnx[k] = nx
      this.bny[k] = ny
      this.bnz[k] = nz
      this.bpen[k] = pen * ny
      this.bk[k] = this.kEff(rx, ry, rz, nx, ny, nz)
      // A hard landing on the body is an impact.
      const vn = -this.vAt(rx, ry, rz, nx, ny, nz)
      if (vn > this.impMax[2]) this.impMax[2] = vn
    }
    this.yLo = lo
    this.yHi = hi
  }

  /* ---- forces ------------------------------------------------------- */

  private forces(): void {
    const sp = this.spec
    const R = this.R
    const v = this.vel
    const w = this.angVel
    const m = this.m
    v[1] -= G * H
    // Aerodynamic drag at the centre of mass.
    const sp2 = v[0] * v[0] + v[1] * v[1] + v[2] * v[2]
    const vm = Math.sqrt(sp2)
    if (vm > 0.01) {
      const k = (this.cdk * vm * H) / m
      const f = k < 0.5 ? 1 - k : 0.5
      v[0] *= f
      v[1] *= f
      v[2] *= f
    }
    // Downforce on the axles, along the body's down axis, only once a wheel touches.
    const vf = -(v[0] * R[2] + v[1] * R[5] + v[2] * R[8])
    if (this.kdf > 0 && this.grounded > 0) {
      const df = this.kdf * vf * vf * H
      const ux = R[1]
      const uy = R[4]
      const uz = R[7]
      for (let a = 0; a < 2; a++) {
        const share = a === 0 ? 0.45 : 0.55
        const bz = a === 0 ? this.wz[0] : this.wz[2]
        this.apply(R[2] * bz, R[5] * bz, R[8] * bz, -ux * df * share, -uy * df * share, -uz * df * share)
      }
    }
    // Suspension.
    for (let i = 0; i < 4; i++) {
      if (!this.on[i]) continue
      const j = this.N[i] * H
      this.apply(this.crx[i], this.cry[i], this.crz[i], this.nx[i] * j, this.ny[i] * j, this.nz[i] * j)
    }
    // Water: buoyancy and drag on the part of the body under the surface.
    const sill = this.c[1] - sp.comH + sp.clearance
    const depth = WATER - sill
    if (depth > 0 || this.yLo < WATER) {
      const bodyH = sp.hgt - sp.clearance
      const sub = clamp(depth / bodyH, 0, 1)
      v[1] += 0.6 * G * sub * H
      const area = sp.wid * clamp(depth, 0, bodyH) + 0.6 * sp.wid * clamp(WATER - this.yLo, 0, 0.6)
      const kq = (0.5 * 1000 * 0.45 * area * vm * H) / m
      const f = 1 / (1 + kq)
      v[0] *= f
      v[1] *= f
      v[2] *= f
      const wf = 1 / (1 + 2.5 * sub * H)
      w[0] *= wf
      w[1] *= wf
      w[2] *= wf
    }
    // In the air the body slowly levels itself and its tumbling is damped a little.
    if (this.grounded === 0) {
      let anyBody = false
      for (let k = 0; k < NB; k++) if (this.bon[k]) anyBody = true
      if (!anyBody) {
        // up × world-up gives the axis that brings the body upright.
        const ex = -R[7]
        const ez = R[1]
        const lv = 2.2
        const tx = ex * lv
        const tz = ez * lv
        // Expressed as an angular acceleration, independent of the inertia.
        w[0] += tx * H
        w[2] += tz * H
        const up = w[0] * R[1] + w[1] * R[4] + w[2] * R[7]
        const dmp = 1 - 0.9 * H
        w[0] = (w[0] - R[1] * up) * dmp + R[1] * up
        w[1] = (w[1] - R[4] * up) * dmp + R[4] * up
        w[2] = (w[2] - R[7] * up) * dmp + R[7] * up
      }
    }
  }

  /* ---- the contact solver ------------------------------------------- */

  private solve(): void {
    const sp = this.spec
    const R = this.R
    const v = this.vel
    const m = this.m
    const vf = -(v[0] * R[2] + v[1] * R[5] + v[2] * R[8])
    const av = Math.abs(vf)
    const rearSlide = sp.slide
    // Drive force: constant power above the knee speed, cut while shifting
    // and by the limiter at the top of the last gear or of reverse.
    let D = 0
    if (this.pedalDrive > 0) {
      const pw = EFF * sp.power * 1000 * this.pedalDrive * this.escCut
      D = pw / (av > KNEE ? av : KNEE)
      // The engine pulls hardest near the top of its revs, so each gear builds and the next begins lower
      // down; off the line the clutch slips to hold the revs up.
      let x = av / this.gearTop[this.dir < 0 ? 0 : this.gear < 1 ? 1 : this.gear]
      if ((this.gear <= 1 || this.dir < 0) && x < 0.62) x = 0.62
      const dx = x - 0.88
      const pf = 1 - 1.8 * dx * dx
      D *= (pf > 0.6 ? pf : 0.6) / PF_TOP
      if (this.shiftT > 0) D *= 0.2
      if (this.boosting && this.dir > 0) D *= NITRO_POWER
      const g = this.dir < 0 ? 0 : sp.gears
      // On nitro the limiter lets the car run a tenth past its usual top speed.
      const top = this.gearTop[g] * (this.boosting && this.dir > 0 ? 1.1 : 1)
      if (this.dir < 0 || this.gear === sp.gears) D *= clamp((top - av) / (top * 0.03), 0, 1)
      if (this.dir < 0) D *= 0.6
      D *= this.dir
    }
    // Spread it over the driven wheels on the ground by load.
    let nF = 0
    let nR = 0
    for (let w = 0; w < 4; w++) {
      if (!this.on[w]) continue
      if (w < 2) nF += this.N[w]
      else nR += this.N[w]
    }
    let shF = this.driveF
    let shR = this.driveR
    if (nF <= 0) {
      shR = shR > 0 ? 1 : 0
      shF = 0
    }
    if (nR <= 0) {
      shF = shF > 0 ? 1 : 0
      shR = 0
    }
    let dWant = 0
    let dGot = 0
    let nAll = 0
    let nDrv = 0
    for (let w = 0; w < 4; w++) {
      if (!this.on[w]) continue
      nAll += this.N[w]
      if (w < 2 ? this.driveF > 0 : this.driveR > 0) nDrv += this.N[w]
    }
    // Engine braking while coasting in gear, shared by the driven wheels.
    const engB = this.pedalDrive === 0 && this.pedalBrake === 0 && nDrv > 0
      ? (0.035 * m * G * clamp((this.rpm - sp.idle) / (sp.redline - sp.idle), 0.2, 1)) / nDrv
      : 0
    const bTotal = this.pedalBrake * sp.brake * this.gripK * m * G
    for (let w = 0; w < 4; w++) {
      this.drive[w] = 0
      this.brakeF[w] = 0
      if (!this.on[w]) continue
      const isFront = w < 2
      const Nw = this.N[w]
      // Grip of the surface; loose ground is forgiven by spec.offroad.
      const mat = this.gMat[w]
      const base = MU[mat]
      let mu = base
      if (LOOSE[mat]) {
        const target = base + 0.4 < 0.9 ? base + 0.4 : 0.9
        mu = base + (target - base) * sp.offroad
      }
      mu *= this.gripNow
      // A wet road gives up some grip; loose ground, a little.
      if (this.wet > 0) mu *= 1 - (LOOSE[mat] ? 0.06 : 0.16) * this.wet
      // Grip falls a little as the load rises past the static load.
      const ratio = Nw / this.nStatic[w]
      mu *= clamp(1.06 - 0.06 * ratio, 0.8, 1.06)
      if (!isFront) mu *= REAR_MU
      if (!isFront && this.driveR > 0) mu *= 1 - 0.12 * rearSlide * this.pedalDrive * this.loose
      if (this.sliding[w]) mu *= this.kin
      this.mu[w] = mu
      // Drive, capped by traction control unless the car is allowed to slide.
      let d = 0
      if (D !== 0) {
        const axleN = isFront ? nF : nR
        const sh = isFront ? shF : shR
        if (sh > 0 && axleN > 0) d = (D * sh * Nw) / axleN
      }
      if (d !== 0) {
        const lat = this.latPrev[w] / H
        const lim = mu * Nw
        const room = Math.sqrt(Math.max(0, lim * lim - lat * lat))
        const capK = isFront ? 0.95 + 0.3 * rearSlide * this.loose : 0.95 + 1.6 * rearSlide * this.loose
        const cap = room * capK
        dWant += Math.abs(d)
        if (Math.abs(d) > cap) d = d > 0 ? cap : -cap
        dGot += Math.abs(d)
      }
      if (this.locked[w]) d = 0
      this.drive[w] = d
      // Brakes by load, rolling drag, loose-ground drag, engine braking and the hold.
      const vw = this.vAt(this.crx[w], this.cry[w], this.crz[w], this.fx[w], this.fy[w], this.fz[w])
      const avw = Math.abs(vw)
      let b = nAll > 0 ? (bTotal * Nw) / nAll : 0
      let drag = CRR + DRAG0[mat] + DRAG1[mat] * avw
      if (LOOSE[mat]) drag = CRR + (drag - CRR) * (1 - 0.92 * sp.offroad)
      b += drag * Nw
      if (engB > 0 && (isFront ? this.driveF > 0 : this.driveR > 0)) b += engB * Nw
      if (this.holding) b += mu * Nw
      this.brakeF[w] = b
      // Lateral stiffness as a damper: cornering stiffness over rolling speed.
      const vl = this.vAt(this.arx[w], this.ary[w], this.arz[w], this.lx[w], this.ly[w], this.lz[w])
      if (avw < 0.6 && Math.abs(vl) < 0.6) this.gam[w] = 0
      else {
        const cl = ((isFront ? C_FRONT : C_REAR) * (Nw > 0 ? Nw : 1)) / (avw > 1 ? avw : 1)
        this.gam[w] = 1 / (cl * H)
      }
    }
    this.gas = this.pedalDrive * (dWant > 0 ? dGot / dWant : 1) * (this.shiftT > 0 ? 0.2 : 1)
    this.aids = this.escOn | (this.pedalDrive > 0.3 && dWant > 0 && dGot < dWant * 0.92 ? AID_TC : 0)

    // Sequential impulses: bump stops, tyres, then the body's corners.
    for (let it = 0; it < ITER; it++) {
      const last = it === ITER - 1
      for (let w = 0; w < 4; w++) {
        if (!this.on[w]) continue
        const rx = this.crx[w]
        const ry = this.cry[w]
        const rz = this.crz[w]
        const nx = this.nx[w]
        const ny = this.ny[w]
        const nz = this.nz[w]
        if (this.pen[w] > 0) {
          const vn = this.vAt(rx, ry, rz, nx, ny, nz)
          const bias = Math.min((this.pen[w] * 0.3) / H, 2)
          const old = this.lamN[w]
          let nl = old + (bias - vn) / this.kN[w]
          if (nl < 0) nl = 0
          this.lamN[w] = nl
          const d = nl - old
          if (d !== 0) this.apply(rx, ry, rz, nx * d, ny * d, nz * d)
        }
        const lim = this.mu[w] * (this.N[w] * H + this.lamN[w])
        const ax = this.arx[w]
        const ay = this.ary[w]
        const az = this.arz[w]
        const lx = this.lx[w]
        const ly = this.ly[w]
        const lz = this.lz[w]
        const fx = this.fx[w]
        const fy = this.fy[w]
        const fz = this.fz[w]
        const vl = this.vAt(ax, ay, az, lx, ly, lz)
        const vfw = this.vAt(rx, ry, rz, fx, fy, fz)
        const oldL = this.lamL[w]
        const oldF = this.lamF[w]
        let nL: number
        let nF2: number
        if (this.locked[w]) {
          // A locked wheel only slides: kinetic friction against its whole motion.
          nL = oldL - vl / this.kL[w]
          nF2 = oldF - vfw / this.kF[w]
          const mg = Math.sqrt(nL * nL + nF2 * nF2)
          const lk = lim * this.kin * 0.92
          if (mg > lk) {
            nL *= lk / mg
            nF2 *= lk / mg
          }
          if (last) {
            this.demand[w] = mg
            this.clampedF[w] = mg > lk ? 1 : 0
          }
        } else {
          const g = this.gam[w]
          nL = oldL - (vl + g * oldL) / (this.kL[w] + g)
          const bl = this.brakeF[w] * H
          let nb = this.lamB[w] - vfw / this.kF[w]
          nb = nb > bl ? bl : nb < -bl ? -bl : nb
          const dd = this.drive[w] * H
          nF2 = dd + nb
          const mg = Math.sqrt(nL * nL + nF2 * nF2)
          let cl = 0
          if (mg > lim) {
            const sc = lim / mg
            nL *= sc
            nF2 *= sc
            nb = nF2 - dd
            cl = 1
          }
          this.lamB[w] = nb
          if (last) {
            this.demand[w] = mg
            this.clampedF[w] = cl
            // The circle clamped a braked wheel: that is the anti-lock at work.
            if (cl === 1 && this.pedalBrake > 0.5 && av > 3) this.aids |= AID_ABS
          }
        }
        this.lamL[w] = nL
        this.lamF[w] = nF2
        const dl = nL - oldL
        const df = nF2 - oldF
        if (dl !== 0) this.apply(ax, ay, az, lx * dl, ly * dl, lz * dl)
        if (df !== 0) {
          // Drive and brake act half-way up toward the centre of mass.
          const ux = R[1]
          const uy = R[4]
          const uz = R[7]
          const lift = (rx * ux + ry * uy + rz * uz) * 0.5
          this.apply(rx - ux * lift, ry - uy * lift, rz - uz * lift, fx * df, fy * df, fz * df)
        }
      }
      // Body corners on the ground: no sinking, scraping friction.
      for (let k = 0; k < NB; k++) {
        if (!this.bon[k]) continue
        const rx = this.brx[k]
        const ry = this.bry[k]
        const rz = this.brz[k]
        const nx = this.bnx[k]
        const ny = this.bny[k]
        const nz = this.bnz[k]
        const vn = this.vAt(rx, ry, rz, nx, ny, nz)
        const pen = this.bpen[k]
        const bias = pen > 0.01 ? Math.min(((pen - 0.01) * 0.25) / H, 3) : 0
        const old = this.blam[k]
        let nl = old + (bias - vn) / this.bk[k]
        if (nl < 0) nl = 0
        this.blam[k] = nl
        const d = nl - old
        if (d !== 0) this.apply(rx, ry, rz, nx * d, ny * d, nz * d)
        if (nl <= 0) continue
        // Friction on two tangents: along the body's back axis and across it.
        let t1x = R[2]
        let t1y = R[5]
        let t1z = R[8]
        const dn = t1x * nx + t1y * ny + t1z * nz
        t1x -= nx * dn
        t1y -= ny * dn
        t1z -= nz * dn
        let tl = Math.sqrt(t1x * t1x + t1y * t1y + t1z * t1z)
        if (tl < 0.1) {
          t1x = R[0] - nx * (R[0] * nx + R[3] * ny + R[6] * nz)
          t1y = R[3] - ny * (R[0] * nx + R[3] * ny + R[6] * nz)
          t1z = R[6] - nz * (R[0] * nx + R[3] * ny + R[6] * nz)
          tl = Math.sqrt(t1x * t1x + t1y * t1y + t1z * t1z) || 1
        }
        t1x /= tl
        t1y /= tl
        t1z /= tl
        const t2x = ny * t1z - nz * t1y
        const t2y = nz * t1x - nx * t1z
        const t2z = nx * t1y - ny * t1x
        const v1 = this.vAt(rx, ry, rz, t1x, t1y, t1z)
        const v2 = this.vAt(rx, ry, rz, t2x, t2y, t2z)
        const o1 = this.bt1[k]
        const o2 = this.bt2[k]
        let a1 = o1 - v1 / this.kEff(rx, ry, rz, t1x, t1y, t1z)
        let a2 = o2 - v2 / this.kEff(rx, ry, rz, t2x, t2y, t2z)
        const fl = 0.45 * nl
        const mg = Math.sqrt(a1 * a1 + a2 * a2)
        if (mg > fl) {
          a1 *= fl / mg
          a2 *= fl / mg
          if (last && mg > 0.5 * m * H) this.scrape = Math.max(this.scrape, Math.min(1, Math.sqrt(v1 * v1 + v2 * v2) / 12))
        }
        this.bt1[k] = a1
        this.bt2[k] = a2
        const e1 = a1 - o1
        const e2 = a2 - o2
        this.apply(rx, ry, rz, t1x * e1 + t2x * e2, t1y * e1 + t2y * e2, t1z * e1 + t2z * e2)
      }
    }
    for (let w = 0; w < 4; w++) this.latPrev[w] = this.on[w] ? this.lamL[w] : 0
  }

  /* ---- integration -------------------------------------------------- */

  private integrate(): void {
    const v = this.vel
    const w = this.angVel
    const vm = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2])
    if (vm > MAX_VEL) {
      const k = MAX_VEL / vm
      v[0] *= k
      v[1] *= k
      v[2] *= k
    }
    const wm = Math.sqrt(w[0] * w[0] + w[1] * w[1] + w[2] * w[2])
    if (wm > MAX_ANG) {
      const k = MAX_ANG / wm
      w[0] *= k
      w[1] *= k
      w[2] *= k
    }
    // Store where the footprint was before moving, for the collision tests.
    this.footprint(this.fpPre)
    const c = this.c
    c[0] += v[0] * H
    c[1] += v[1] * H
    c[2] += v[2] * H
    const q = this.quat
    const qx = q[0]
    const qy = q[1]
    const qz = q[2]
    const qw = q[3]
    const hh = 0.5 * H
    q[0] = qx + hh * (w[0] * qw + w[1] * qz - w[2] * qy)
    q[1] = qy + hh * (w[1] * qw + w[2] * qx - w[0] * qz)
    q[2] = qz + hh * (w[2] * qw + w[0] * qy - w[1] * qx)
    q[3] = qw - hh * (w[0] * qx + w[1] * qy + w[2] * qz)
    const ql = 1 / Math.sqrt(q[0] * q[0] + q[1] * q[1] + q[2] * q[2] + q[3] * q[3])
    q[0] *= ql
    q[1] *= ql
    q[2] *= ql
    q[3] *= ql
  }

  /** The footprint rectangle from the current pose. */
  private footprint(f: Footprint): void {
    const R = this.R
    const c = this.c
    // Heading from the body's back axis; fall back to the up axis when it points straight down.
    let bx = R[2]
    let bz = R[8]
    let bl = Math.sqrt(bx * bx + bz * bz)
    if (bl < 0.2) {
      bx = -R[1] * Math.sign(R[5] || 1)
      bz = -R[7] * Math.sign(R[5] || 1)
      bl = Math.sqrt(bx * bx + bz * bz) || 1
    }
    bx /= bl
    bz /= bl
    const fz = this.footZ
    // Right is the back axis turned a quarter to the left: back = right of right.
    f.set(c[0] + R[2] * fz, c[2] + R[8] * fz, bz, -bx, this.spec.wid / 2, this.spec.len / 2)
  }

  /* ---- walls, posts and other cars ---------------------------------- */

  private collide(col: Colliders): void {
    this.frame()
    const fp = this.fp
    this.footprint(fp)
    const pre = this.fpPre
    const ct = this.ct
    const v = this.vel
    const reach = fp.reach() + Math.sqrt(v[0] * v[0] + v[2] * v[2]) * H + 0.5
    // Height of the body this step (sills to roof), moved with the step.
    const lo = this.yLo + v[1] * H + 0.05
    const hi = this.yHi + v[1] * H
    const ci = col.circles
    for (let i = 0; i < col.nCircles; i++) {
      const o = i * CIRCLE_SIZE
      const r = ci[o + 2]
      if (ci[o + 4] <= lo || ci[o + 3] >= hi) continue
      const dx = ci[o] - fp.x
      const dz = ci[o + 1] - fp.z
      const rr = reach + r
      if (dx * dx + dz * dz > rr * rr) continue
      if (hitCircle(fp, pre, ci[o], ci[o + 1], r, ct)) this.resolve(fp, ct, 0, 0, 0, -1, col)
    }
    const bo = col.boxes
    for (let i = 0; i < col.nBoxes; i++) {
      const o = i * BOX_SIZE
      if (bo[o + 7] <= lo || bo[o + 6] >= hi) continue
      const dx = bo[o] - fp.x
      const dz = bo[o + 1] - fp.z
      const hx = bo[o + 2]
      const hz = bo[o + 3]
      const rr = reach + Math.sqrt(hx * hx + hz * hz)
      if (dx * dx + dz * dz > rr * rr) continue
      if (hitBox(fp, pre, bo[o], bo[o + 1], bo[o], bo[o + 1], hx, hz, bo[o + 4], bo[o + 5], ct)) {
        this.resolve(fp, ct, 0, 0, 0, -1, col)
      }
    }
    const ca = col.cars
    for (let i = 0; i < col.nCars; i++) {
      const o = i * CARBOX_SIZE
      if (ca[o + 7] <= lo || ca[o + 6] >= hi) continue
      const dx = ca[o] - fp.x
      const dz = ca[o + 1] - fp.z
      const hx = ca[o + 2]
      const hz = ca[o + 3]
      const rr = reach + Math.sqrt(hx * hx + hz * hz)
      if (dx * dx + dz * dz > rr * rr) continue
      const ovx = ca[o + 8]
      const ovz = ca[o + 9]
      if (hitBox(fp, pre, ca[o], ca[o + 1], ca[o] - ovx * H, ca[o + 1] - ovz * H, hx, hz, ca[o + 4], ca[o + 5], ct)) {
        this.resolve(fp, ct, ovx, ovz, ca[o + 10], ca[o + 11], col)
      }
    }
  }

  /**
   * Pushes the car out along the contact normal and exchanges an impulse at
   * the height of the centre of mass. `mass` is 0 for fixed objects.
   */
  private resolve(fp: Footprint, ct: Contact2, ovx: number, ovz: number, mass: number, id: number, col: Colliders): void {
    const c = this.c
    const v = this.vel
    const w = this.angVel
    const nx = ct.nx
    const nz = ct.nz
    // Against a car only our share of the overlap is ours to undo; the rest
    // goes with the impulse they receive. A small skin keeps contact stable.
    const share = mass > 0 ? clamp(mass / (mass + this.m), 0.5, 1) : 1
    const push = ct.depth * share + 0.002
    c[0] += nx * push
    c[2] += nz * push
    fp.x += nx * push
    fp.z += nz * push
    const rx = ct.px - c[0]
    const rz = ct.pz - c[2]
    // Velocity of the contact point (horizontal lever only), relative to the other body.
    const vx = v[0] - w[1] * rz - ovx
    const vz = v[2] + w[1] * rx - ovz
    const vn = vx * nx + vz * nz
    if (vn >= 0) return
    const io = mass > 0 ? 1 / mass : 0
    const kn = this.kEff(rx, 0, rz, nx, 0, nz) + io
    const e = 0.15
    const jn = (-(1 + e) * vn) / kn
    let jx = nx * jn
    let jz = nz * jn
    const tx = vx - vn * nx
    const tz = vz - vn * nz
    const vt = Math.sqrt(tx * tx + tz * tz)
    if (vt > 1e-5) {
      const ux = tx / vt
      const uz = tz / vt
      const kt = this.kEff(rx, 0, rz, ux, 0, uz) + io
      let jt = vt / kt
      if (jt > 0.3 * jn) jt = 0.3 * jn
      jx -= ux * jt
      jz -= uz * jt
      if (mass === 0 && vt > 1.5) this.scrape = Math.max(this.scrape, Math.min(1, vt / 20))
    }
    this.apply(rx, 0, rz, jx, 0, jz)
    const dv = Math.sqrt(jx * jx + jz * jz) * this.im
    const kind = mass > 0 ? 1 : 0
    if (dv > this.impMax[kind]) this.impMax[kind] = dv
    if (mass > 0) {
      // Record the shove the other car receives: equal and opposite.
      const hs = col.hits
      let slot = -1
      for (let i = 0; i < col.nHits; i++) {
        if (hs[i * HIT_SIZE] === id) {
          slot = i
          break
        }
      }
      if (slot < 0 && col.nHits * HIT_SIZE < hs.length) {
        slot = col.nHits++
        const o = slot * HIT_SIZE
        hs[o] = id
        hs[o + 1] = 0
        hs[o + 2] = 0
      }
      if (slot >= 0) {
        const o = slot * HIT_SIZE
        hs[o + 1] -= jx
        hs[o + 2] -= jz
        hs[o + 3] = ct.px
        hs[o + 4] = ct.pz
      }
    }
  }

  /* ---- after the step ----------------------------------------------- */

  private after(ev: EventBuf): void {
    const sp = this.spec
    const R = this.R
    const v = this.vel
    const w = this.angVel
    // Numerical safety: fall back to the last good pose at rest.
    const c = this.c
    const q = this.quat
    if (!(Number.isFinite(c[0] + c[1] + c[2] + v[0] + v[1] + v[2] + w[0] + w[1] + w[2] + q[0] + q[1] + q[2] + q[3]))) {
      c.set(this.goodC)
      q.set(this.goodQ)
      v.fill(0)
      w.fill(0)
      this.frame()
    } else {
      this.goodC.set(c)
      this.goodQ.set(q)
    }
    this.derive()
    const vf = this.speed
    const av = Math.abs(vf)
    // Wheels on the ground, landing, and the air clock.
    let on = 0
    for (let i = 0; i < 4; i++) on += this.on[i]
    if (on > 0) {
      if (this.grounded === 0 && this.airTime > 0.25) ev.push(EV_LAND, this.pos[0], this.pos[1], this.pos[2], this.airTime, this.landV)
      this.airTime = 0
    } else {
      this.airTime += H
      this.landV = -v[1]
    }
    this.grounded = on
    for (let i = 0; i < 4; i++) {
      this.wheelOn[i] = this.on[i]
      this.wheelMat[i] = this.gMat[i]
    }
    this.gearbox(ev, av)
    this.spin()

    // Upside down or on its side and slow: turn it back over.
    const upY = R[4]
    const vm = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2])
    if (upY < 0.25 && vm < 2) {
      this.flipT += H
      if (this.flipT > 1.5) this.startRighting()
    } else this.flipT = 0

    // High-centred with the wheels hanging: let the tyres scrabble it off.
    let bodyLoad = 0
    for (let k = 0; k < NB; k++) bodyLoad += this.blam[k]
    let wheelLoad = 0
    for (let i = 0; i < 4; i++) wheelLoad += this.N[i]
    const pedal = this.pedalDrive
    if (upY > 0.5 && pedal > 0 && av < 1.5 && bodyLoad > 0.35 * this.m * G * H && wheelLoad < 0.6 * this.m * G) {
      this.stuckT += H
      if (this.stuckT > 0.6) {
        const k = 0.45 * G * H * this.dir * pedal
        v[0] -= R[2] * k
        v[2] -= R[8] * k
      }
    } else this.stuckT = 0

    // Water.
    const sill = c[1] - sp.comH + sp.clearance
    const depth = WATER - sill
    const wet = depth > 0
    if (wet && !this.wasWet && vm > 3 && this.splashCool <= 0) {
      ev.push(EV_SPLASH, this.pos[0], WATER, this.pos[2], vm, 0)
      this.splashCool = 0.8
    }
    this.wasWet = wet
    if (depth > 0.7) {
      this.floodT += H
      if (this.floodT > 0.4) this.flooded = true
    } else this.floodT = 0
  }

  /** pos, yaw, speed and slip angle from the centre of mass. */
  private derive(): void {
    const R = this.R
    const c = this.c
    const v = this.vel
    const cy = this.comY
    const cz = this.comZ
    this.pos[0] = c[0] - R[1] * cy - R[2] * cz
    this.pos[1] = c[1] - R[4] * cy - R[5] * cz
    this.pos[2] = c[2] - R[7] * cy - R[8] * cz
    // Forward is -back. Heading from forward; when the nose points up or down use the up axis.
    let fx = -R[2]
    let fz = -R[8]
    if (fx * fx + fz * fz < 0.04) {
      fx = R[1] * (R[5] > 0 ? 1 : -1)
      fz = R[7] * (R[5] > 0 ? 1 : -1)
    }
    this.yaw = Math.atan2(-fx, -fz)
    const vf = -(v[0] * R[2] + v[1] * R[5] + v[2] * R[8])
    const vr = v[0] * R[0] + v[1] * R[3] + v[2] * R[6]
    this.speed = vf
    this.slipAngle = vf * vf + vr * vr > 1 ? Math.atan2(-vr, Math.abs(vf)) : 0
  }

  /* ---- gearbox ------------------------------------------------------ */

  private gearbox(ev: EventBuf, av: number): void {
    const sp = this.spec
    const n = sp.gears
    if (this.shiftT > 0) this.shiftT -= H
    if (this.dir < 0 && this.pedalDrive > 0) {
      this.gear = -1
    } else if (this.gear < 1) {
      if (this.pedalDrive > 0 || this.speed > 0.5) this.gear = 1
    } else {
      // Up near the redline at full throttle, early when cruising; down with hysteresis.
      const g = this.gear
      const up = 0.55 + 0.37 * this.pedalDrive
      const down = 0.3 + 0.18 * this.pedalDrive
      if (g < n && av / this.gearTop[g] > up) {
        this.gear = g + 1
        this.shiftT = this.shiftTime
        ev.push(EV_SHIFT, this.pos[0], this.pos[1], this.pos[2], this.gear, 0)
      } else if (g > 1 && av / this.gearTop[g] < down) {
        this.gear = g - 1
        if (this.pedalDrive > 0) this.shiftT = this.shiftTime * 0.6
        ev.push(EV_SHIFT, this.pos[0], this.pos[1], this.pos[2], this.gear, 0)
      }
    }
    // Engine speed from the driven wheels, so it flares with wheelspin; the
    // clutch slips off the line.
    let ws = 0
    let nw = 0
    for (let w = 0; w < 4; w++) {
      const driven = w < 2 ? this.driveF > 0 : this.driveR > 0
      if (!driven) continue
      ws += Math.abs(this.spinRate[w]) * sp.wheelR
      nw++
    }
    ws = nw > 0 ? ws / nw : av
    const gt = this.gear < 0 ? this.gearTop[0] : this.gearTop[this.gear < 1 ? 1 : this.gear]
    let target = (ws / gt) * sp.redline
    const slip = sp.idle + (sp.redline - sp.idle) * 0.42 * this.gas
    if (this.gear <= 1 && target < slip) target = slip
    if (this.shiftT > 0) target *= 0.92
    if (target < sp.idle) target = sp.idle
    if (target > sp.redline) target = sp.redline
    this.rpm += (target - this.rpm) * 0.12
  }

  /* ---- wheel spin and slip ------------------------------------------ */

  private spin(): void {
    const sp = this.spec
    const r = sp.wheelR
    for (let w = 0; w < 4; w++) {
      let rate: number
      const driven = w < 2 ? this.driveF > 0 : this.driveR > 0
      let slip = 0
      if (this.on[w]) {
        const vfw = this.vAt(this.crx[w], this.cry[w], this.crz[w], this.fx[w], this.fy[w], this.fz[w])
        const vl = this.vAt(this.arx[w], this.ary[w], this.arz[w], this.lx[w], this.ly[w], this.lz[w])
        // Wheelspin: the share of the drive the tyre could not put down.
        let ex = 0
        if (driven && this.clampedF[w] && this.drive[w] !== 0) {
          const want = Math.abs(this.drive[w] * H) + 1e-9
          const got = Math.abs(this.lamF[w])
          ex = clamp((want - got) / want, 0, 1) * (8 + Math.abs(vfw) * 0.3) * (this.drive[w] > 0 ? 1 : -1)
        }
        this.spinExtra[w] += (ex - this.spinExtra[w]) * 0.1
        if (this.locked[w]) {
          rate = 0
          slip = clamp(Math.abs(vfw) / 3, 0, 1)
        } else rate = (vfw + this.spinExtra[w]) / r
        const lim = this.mu[w] * (this.N[w] * H + this.lamN[w]) + 1e-9
        const util = this.demand[w] / lim
        // A saturated tyre slides on kinetic grip until the demand falls back.
        if (this.sliding[w]) {
          if (util < 0.92) this.sliding[w] = 0
        } else if (util > 1.04) this.sliding[w] = 1
        const latS = this.sliding[w] ? clamp(0.25 + (Math.abs(vl) - 1) / 5, 0.25, 1) : clamp((util - 0.85) / 0.15, 0, 1) * 0.2
        const lonS = clamp(Math.abs(this.spinExtra[w]) / 6, 0, 1)
        if (latS > slip) slip = latS
        if (lonS > slip) slip = lonS
        // Smooth sliding is not a skid at walking pace.
        const sp2 = Math.abs(vfw) + Math.abs(vl)
        if (sp2 < 2) slip *= sp2 / 2
      } else {
        this.sliding[w] = 0
        this.spinExtra[w] = 0
        const tgt = driven && this.pedalDrive > 0 ? (this.dir * this.gas * this.gearTop[this.gear > 0 ? this.gear : 1]) / r : 0
        rate = this.locked[w] ? 0 : this.spinRate[w] + (tgt !== 0 ? (tgt - this.spinRate[w]) * 0.05 : -this.spinRate[w] * 0.004)
      }
      this.spinRate[w] = rate
      let a = this.wheelSpin[w] + rate * H
      if (a > Math.PI) a -= 2 * Math.PI
      else if (a < -Math.PI) a += 2 * Math.PI
      this.wheelSpin[w] = a
      this.wheelSlip[w] = slip
    }
  }

  /* ---- getting back on the wheels ----------------------------------- */

  private startRighting(): void {
    this.flipT = 0
    this.rightT = 0
    this.rightQ0.set(this.quat)
    const h = this.yaw / 2
    this.rightQ1[0] = 0
    this.rightQ1[1] = Math.sin(h)
    this.rightQ1[2] = 0
    this.rightQ1[3] = Math.cos(h)
    // Take the shorter way round.
    const q0 = this.rightQ0
    const q1 = this.rightQ1
    if (q0[0] * q1[0] + q0[1] * q1[1] + q0[2] * q1[2] + q0[3] * q1[3] < 0) {
      for (let i = 0; i < 4; i++) q1[i] = -q1[i]
    }
    this.rightY0 = this.c[1]
    this.rightY1 = NaN
    this.vel.fill(0)
    this.angVel.fill(0)
  }

  private righting(ground: GroundSource, ev: EventBuf): void {
    const sp = this.spec
    const c = this.c
    if (!(this.rightY1 === this.rightY1)) {
      ground.ground(c[0], c[2], c[1] + 2, this.gr)
      this.rightY1 = Math.max(this.gr.h, WATER - 0.3) + sp.comH + sp.susTravel * 0.5 + 0.25
      if (this.rightY1 < this.rightY0) this.rightY1 = this.rightY0
    }
    this.rightT += H
    const T = 0.6
    const u = clamp(this.rightT / T, 0, 1)
    const k = u * u * (3 - 2 * u)
    // Normalised lerp: close enough to a slerp for one smooth half-turn and allocation-free.
    const q = this.quat
    const a = this.rightQ0
    const b = this.rightQ1
    const tq = this.tq
    for (let i = 0; i < 4; i++) tq[i] = a[i] + (b[i] - a[i]) * k
    const l = Math.sqrt(tq[0] * tq[0] + tq[1] * tq[1] + tq[2] * tq[2] + tq[3] * tq[3]) || 1
    for (let i = 0; i < 4; i++) q[i] = tq[i] / l
    // Lift first, then lower onto the wheels.
    const lift = Math.sin(u * Math.PI) * 0.6
    c[1] = this.rightY0 + (this.rightY1 - this.rightY0) * k + lift
    this.vel.fill(0)
    this.angVel.fill(0)
    this.frame()
    this.derive()
    if (u >= 1) {
      this.rightT = -1
      for (let w = 0; w < 4; w++) {
        this.tPrev[w] = this.rayLen
        this.sliding[w] = 0
      }
      this.goodC.set(c)
      this.goodQ.set(q)
      ev.push(EV_FLIP, this.pos[0], this.pos[1], this.pos[2], 0, 0)
    }
  }

  /* ---- drawing and events ------------------------------------------- */

  private blend(t: number): void {
    const a = this.prevPos
    const b = this.pos
    for (let i = 0; i < 3; i++) this.rpos[i] = a[i] + (b[i] - a[i]) * t
    const qa = this.prevQuat
    const qb = this.quat
    const sg = qa[0] * qb[0] + qa[1] * qb[1] + qa[2] * qb[2] + qa[3] * qb[3] < 0 ? -1 : 1
    let l = 0
    for (let i = 0; i < 4; i++) {
      const v = qa[i] + (qb[i] * sg - qa[i]) * t
      this.rquat[i] = v
      l += v * v
    }
    l = 1 / Math.sqrt(l)
    for (let i = 0; i < 4; i++) this.rquat[i] *= l
    const sp = this.spec
    for (let w = 0; w < 4; w++) {
      const s = this.prevHub[w] + (this.s[w] - this.prevHub[w]) * t
      this.wheelPos[w * 3] = this.wx[w]
      this.wheelPos[w * 3 + 1] = sp.wheelR + s
      this.wheelPos[w * 3 + 2] = this.wz[w] + this.comZ
    }
  }

  private report(ev: EventBuf): void {
    const p = this.pos
    for (let k = 0; k < 3; k++) {
      const s = this.impMax[k]
      if (s > 0.8 && this.impCool[k] <= 0) {
        ev.push(EV_IMPACT, p[0], p[1], p[2], s, k)
        this.impCool[k] = 0.25
      }
    }
    if (this.scrape > 0.05 && this.scrapeCool <= 0) {
      ev.push(EV_SCRAPE, p[0], p[1], p[2], this.scrape, 0)
      this.scrapeCool = 0.1
    }
  }
}
