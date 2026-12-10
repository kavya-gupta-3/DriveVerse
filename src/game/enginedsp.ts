/**
 * An engine's sound, made sample by sample the way an engine makes it.
 *
 * Each cylinder fires at its own place in the 720° cycle (its firing order and bank, enginevoices.ts) and blows
 * a pulse of hot gas into its bank's exhaust: a quick rise and a longer fall that lasts a share of the cycle, so the
 * pulses shorten as the revs climb. Each pulse is a little stronger or weaker than the last (more so at idle), and
 * each cylinder a little different from the others, which is what turns a buzz into an engine. A bank's pulses ring
 * its header and its tail pipe (feedback combs: quarter-wave pipes), pass its silencer (a low-pass with its own
 * boom), and leave the tail as sound (a gentle lift of the highs, as an open pipe end radiates). Because the pulses
 * are timed by the firing order, a cross-plane V8's banks burble, a flat-plane V8 or a V12 screams, unequal
 * headers rumble and a three-cylinder thrums, with no recording anywhere.
 *
 * On top: the rasp of combustion riding each pulse, a diesel's knock, the roar of the intake, a turbo's whistle,
 * whoosh and blow-off (or flutter), a supercharger's whine, a hybrid's electric motor, straight-cut gears, the pops
 * of a lift-off on the overrun, the ignition cut of a gear change and the rev limiter's bounce.
 *
 * Plain TypeScript with no browser in it: the audio worklet (engineworklet.ts) runs it on the audio thread, and
 * node renders it to files and spectra in the tests.
 */

/** How one engine sounds (enginevoices.ts has one per vehicle). Frequencies in Hz, lengths in metres. */
export interface EngineTone {
  /** Firing offsets of the cylinders in the 720° cycle, in firing order (0..1), and the exhaust bank each feeds. */
  fire: number[]
  bank: number[]
  /** Idle and redline, rev/min (the game's revs arrive in rev/min too). */
  idle: number
  redline: number
  /** How different the cylinders are from each other (0..0.3), and each pulse from the last at idle and at work. */
  spread: number
  jitterIdle: number
  jitterLoad: number
  /** A pulse lasts this share of the cycle, peaking this share into it. */
  pulse: number
  peak: number
  /** The header (one per bank) and the tail pipes (per bank), and how much they ring (0..0.85). */
  header: number
  pipe: [number, number]
  ring: number
  /** The silencer: its cut-off and resonance, and its boom (a peak, in dB). */
  muffler: number
  q: number
  boom: number
  boomDb: number
  /** How bright the tail is: 0 dull (a long silencer), 1 open pipes. */
  bright: number
  /** Combustion rasp riding each pulse (0..1) and its pitch; a diesel's knock (0..1) and its ring. */
  rasp: number
  raspHz: number
  knock: number
  knockHz: number
  /** Intake roar (0..1) and its pitch. */
  intake: number
  intakeHz: number
  /** Turbo (0 none .. 1), its whistle at full boost, its lag (s), and its blow-off: 0 none, 1 a hiss, 2 a flutter. */
  turbo: number
  turboHz: number
  lag: number
  bov: number
  /** Supercharger whine (0..1) and its pitch as a multiple of the crank's turning. */
  blower: number
  blowerRatio: number
  /** Electric motor whine (0..1) and its pitch per m/s. */
  motor: number
  motorHz: number
  /** Straight-cut gear whine (0..1) and its pitch per m/s. */
  gears: number
  gearHz: number
  /** Pops and crackles on a lift-off (0..1). */
  crackle: number
  /** Lumpy cams: the idle hunts and lopes (0..1). */
  lope: number
  /** Valve gear and injectors ticking (0..1): what an idling engine sounds like up close. */
  mech: number
  /** How much of each bank reaches the other side (0 apart .. 0.5 one pipe). */
  pan: number
  /** How hard the sound is driven into saturation (0..1), and the overall level. */
  drive: number
  level: number
}

/** What the game asks of the engine this block; each is eased toward, never jumped to. */
export interface EngineInput {
  /** rev/min */
  rpm: number
  /** 0..1 */
  throttle: number
  /** m/s */
  speed: number
  /** 0 outside the car .. 1 in the driver's seat */
  cabin: number
  /** 0..1 */
  gain: number
}

/** The worklet's registered name, and what audio.ts posts to it (engineworklet.ts). */
export const ENGINE_PROCESSOR = 'driveverse-engine'
export type EngineMessage = { tone: EngineTone } | { shift: true }

const C_SOUND = 343
const MAX_PULSES = 24
const TWO_PI = Math.PI * 2

/** A biquad, transposed direct form II. */
class Biquad {
  b0 = 1
  b1 = 0
  b2 = 0
  a1 = 0
  a2 = 0
  private z1 = 0
  private z2 = 0
  lowpass(sr: number, f: number, q: number): this {
    const w = (TWO_PI * Math.min(f, sr * 0.45)) / sr
    const al = Math.sin(w) / (2 * q)
    const c = Math.cos(w)
    const a0 = 1 + al
    this.b0 = (1 - c) / 2 / a0
    this.b1 = (1 - c) / a0
    this.b2 = this.b0
    this.a1 = (-2 * c) / a0
    this.a2 = (1 - al) / a0
    return this
  }
  highpass(sr: number, f: number, q: number): this {
    const w = (TWO_PI * Math.min(f, sr * 0.45)) / sr
    const al = Math.sin(w) / (2 * q)
    const c = Math.cos(w)
    const a0 = 1 + al
    this.b0 = (1 + c) / 2 / a0
    this.b1 = -(1 + c) / a0
    this.b2 = this.b0
    this.a1 = (-2 * c) / a0
    this.a2 = (1 - al) / a0
    return this
  }
  bandpass(sr: number, f: number, q: number): this {
    const w = (TWO_PI * Math.min(f, sr * 0.45)) / sr
    const al = Math.sin(w) / (2 * q)
    const c = Math.cos(w)
    const a0 = 1 + al
    this.b0 = al / a0
    this.b1 = 0
    this.b2 = -al / a0
    this.a1 = (-2 * c) / a0
    this.a2 = (1 - al) / a0
    return this
  }
  peak(sr: number, f: number, q: number, db: number): this {
    const A = Math.pow(10, db / 40)
    const w = (TWO_PI * Math.min(f, sr * 0.45)) / sr
    const al = Math.sin(w) / (2 * q)
    const c = Math.cos(w)
    const a0 = 1 + al / A
    this.b0 = (1 + al * A) / a0
    this.b1 = (-2 * c) / a0
    this.b2 = (1 - al * A) / a0
    this.a1 = (-2 * c) / a0
    this.a2 = (1 - al / A) / a0
    return this
  }
  run(x: number): number {
    const y = this.b0 * x + this.z1
    this.z1 = this.b1 * x - this.a1 * y + this.z2
    this.z2 = this.b2 * x - this.a2 * y
    return y
  }
  reset(): void {
    this.z1 = 0
    this.z2 = 0
  }
}

/** A pipe that rings: a feedback comb through a gentle low-pass (the loss of each trip), its round trip in samples. */
class Pipe {
  private buf: Float32Array
  private i = 0
  private lp = 0
  constructor(
    len: number,
    private readonly g: number,
    private readonly damp: number,
  ) {
    this.buf = new Float32Array(Math.max(2, Math.round(len)))
  }
  run(x: number): number {
    const d = this.buf[this.i]
    this.lp += (d - this.lp) * this.damp
    const y = x + this.g * this.lp
    this.buf[this.i] = y
    this.i = this.i + 1 === this.buf.length ? 0 : this.i + 1
    return y
  }
}

/** One exhaust bank: its pulses in flight, its pipes, its silencer and its rasp. */
/** The blowdown pulse over its life (0..1) and the rasp's opening burst, tabulated for one peak position. */
const LUT = 512
function pulseTable(peak: number): Float32Array {
  const tb = new Float32Array((LUT + 1) * 2)
  for (let i = 0; i <= LUT; i++) {
    const u = i / LUT
    const v = u / peak
    tb[i * 2] = v * Math.exp(1 - v) * (1 - u)
    tb[i * 2 + 1] = Math.exp(-u * 18)
  }
  return tb
}

class Bank {
  readonly age = new Float32Array(MAX_PULSES)
  readonly dur = new Float32Array(MAX_PULSES)
  readonly amp = new Float32Array(MAX_PULSES)
  n = 0
  header: Pipe
  tail: Pipe
  readonly muff1 = new Biquad()
  readonly muff2 = new Biquad()
  readonly boom = new Biquad()
  readonly rasp = new Biquad()
  readonly cabin = new Biquad()
  prev = 0
  constructor(sr: number, t: EngineTone, b: number) {
    const ring = Math.max(0, Math.min(0.85, t.ring))
    // Round trips: a pipe closed at the engine and open at the tail rings at c / 4L and its odd multiples.
    this.header = new Pipe(((2 * t.header) / C_SOUND) * sr, -ring * 0.6, 0.55)
    this.tail = new Pipe(((2 * t.pipe[b]) / C_SOUND) * sr, -ring, 0.35 + 0.4 * t.bright)
    this.muff1.lowpass(sr, t.muffler, t.q)
    this.muff2.lowpass(sr, t.muffler * (1.6 + 2 * t.bright), 0.6)
    this.boom.peak(sr, t.boom, 1.4, t.boomDb)
    this.rasp.bandpass(sr, t.raspHz, 0.9)
    this.cabin.lowpass(sr, 700, 0.7)
  }
  add(age: number, dur: number, amp: number): void {
    if (this.n >= MAX_PULSES) return
    this.age[this.n] = age
    this.dur[this.n] = dur
    this.amp[this.n] = amp
    this.n++
  }
}

export class EngineDSP {
  private t: EngineTone | null = null
  private banks: Bank[] = []
  private nb = 1
  /** The cycle's phase (0..1 over two turns of the crank), and the eased inputs. */
  private phase = 0
  private rpm = 800
  private thr = 0
  private load = 0
  private speed = 0
  private cabin = 0
  private gain = 0
  /** Each cylinder's own strength. */
  private cylAmp: Float32Array = new Float32Array(1)
  private seed = 0x2545f491
  private spool = 0
  private bovEnv = 0
  private bovT = 0
  private thrSlow = 0
  private popEnv = 0
  private popAmp = 0
  private cut = 0
  private limiter = 0
  private hunt = 0
  private wPh = 0
  private bPh = 0
  private mPh = 0
  private gPh = 0
  private knockEnv = 0
  private tickEnv = 0
  private table: Float32Array = pulseTable(0.12)
  private dc1 = 0
  private dc2 = 0
  private dcL = 0
  private dcR = 0
  private readonly knock = new Biquad()
  private readonly tick = new Biquad()
  private readonly intakeBp = new Biquad()
  private readonly intakeEnv = { v: 0 }
  private readonly whoosh = new Biquad()
  private readonly bovBp = new Biquad()
  private readonly popHp = new Biquad()
  private readonly popLow = new Biquad()

  constructor(readonly sr: number) {}

  setTone(t: EngineTone): void {
    const keep = this.t !== null
    this.t = t
    this.nb = Math.max(1, ...t.bank.map((b) => b + 1))
    this.banks = []
    for (let b = 0; b < this.nb; b++) this.banks.push(new Bank(this.sr, t, Math.min(1, b)))
    // Every cylinder a little different, the same way every time for this engine.
    this.cylAmp = new Float32Array(t.fire.length)
    let s = 0x9e3779b9 ^ (t.fire.length * 7919 + Math.round(t.idle))
    for (let i = 0; i < t.fire.length; i++) {
      s ^= s << 13
      s ^= s >>> 17
      s ^= s << 5
      this.cylAmp[i] = 1 + t.spread * (((s >>> 0) / 4294967296) * 2 - 1)
    }
    this.table = pulseTable(t.peak)
    this.knock.bandpass(this.sr, t.knockHz, 5)
    this.tick.bandpass(this.sr, 3400, 2.5)
    this.intakeBp.bandpass(this.sr, t.intakeHz, 1.3)
    this.whoosh.bandpass(this.sr, 1500, 0.8)
    this.bovBp.bandpass(this.sr, 3200, 1.2)
    this.popHp.highpass(this.sr, 300, 0.7)
    this.popLow.lowpass(this.sr, 160, 0.9)
    if (!keep) {
      this.rpm = t.idle
      this.phase = 0
    }
    this.spool = 0
    this.bovEnv = 0
    this.popEnv = 0
  }

  /** A gear change: the ignition is cut for a moment (and a sporty exhaust may pop). */
  shift(): void {
    const t = this.t
    if (!t) return
    this.cut = 0.07 + 0.05 * (1 - t.crackle)
    if (t.crackle > 0.3 && this.noise() > 0.2 - t.crackle) this.pop(0.6 + 0.4 * t.crackle)
  }

  private noise(): number {
    let s = this.seed
    s ^= s << 13
    s ^= s >>> 17
    s ^= s << 5
    this.seed = s
    return (s >>> 0) / 2147483648 - 1
  }

  private pop(strength: number): void {
    this.popEnv = 1
    this.popAmp = strength * (0.7 + 0.3 * this.noise())
  }

  /** Fills outL/outR (n samples) eased toward `inp`. */
  render(outL: Float32Array, outR: Float32Array, n: number, inp: EngineInput): void {
    const t = this.t
    if (!t) {
      outL.fill(0, 0, n)
      outR.fill(0, 0, n)
      return
    }
    const sr = this.sr
    const dt = 1 / sr
    // Easing per sample: revs follow in about 15 ms, the pedal in 25 ms, the seat change in 120 ms.
    const kR = 1 - Math.exp(-dt / 0.015)
    const kT = 1 - Math.exp(-dt / 0.025)
    const kS = 1 - Math.exp(-dt / 0.12)
    const kG = 1 - Math.exp(-dt / 0.05)
    const span = Math.max(1, t.redline - t.idle)
    const cyl = t.fire.length
    const banks = this.banks
    const nb = this.nb
    const wantRpm = Math.max(t.idle * 0.5, Math.min(t.redline * 1.03, inp.rpm || t.idle))
    const wantThr = Math.max(0, Math.min(1, inp.throttle || 0))
    // Spool: boost builds with revs and pedal, lagging; it falls faster than it rises.
    const lagUp = 1 - Math.exp(-dt / Math.max(0.05, t.lag))
    const lagDn = 1 - Math.exp(-dt / 0.25)
    for (let i = 0; i < n; i++) {
      this.rpm += (wantRpm - this.rpm) * kR
      this.thr += (wantThr - this.thr) * kT
      this.speed += ((inp.speed || 0) - this.speed) * kS
      this.cabin += ((inp.cabin || 0) - this.cabin) * kS
      this.gain += ((inp.gain || 0) - this.gain) * kG
      // The slow pedal: lifting off sharply from boost lets the blow-off valve go.
      this.thrSlow += (this.thr - this.thrSlow) * (1 - Math.exp(-dt / 0.12))
      const rn = Math.max(0, Math.min(1.05, (this.rpm - t.idle) / span))
      // At idle a lumpy cam lopes, and any idle hunts a little.
      let rpm = this.rpm
      if (rn < 0.12) {
        this.hunt += dt * (0.8 + 0.9 * t.lope)
        const lope = (0.012 + 0.03 * t.lope) * (1 - rn / 0.12)
        rpm *= 1 + lope * Math.sin(TWO_PI * this.hunt)
      }
      // The ignition: cut for a gear change, and bounced off the limiter.
      if (this.cut > 0) this.cut -= dt
      if (this.rpm > t.redline * 0.985 && this.thr > 0.5) this.limiter += dt
      else this.limiter = 0
      const bounce = this.limiter > 0 && (this.limiter * 16) % 1 < 0.45
      const firing = this.cut <= 0 && !bounce
      this.load += ((firing ? this.thr : 0) - this.load) * kT
      const dPh = rpm / 120 / sr
      const cycle = 120 / Math.max(60, rpm) * sr
      const before = this.phase
      let after = before + dPh
      if (after >= 1) after -= 1
      this.phase = after
      // Cylinders whose turn came between the last sample and this one.
      for (let c = 0; c < cyl; c++) {
        let d = t.fire[c] - before
        if (d < 0) d += 1
        if (d < dPh) {
          const age = (1 - d / dPh)
          const jit = t.jitterIdle + (t.jitterLoad - t.jitterIdle) * Math.min(1, rn * 1.5)
          let a = this.cylAmp[c] * (1 + jit * this.noise())
          // Pulse strength: the work done. Idling still takes some (near half), the overrun at high revs very little.
          const floor = 0.46 - 0.32 * Math.min(1, rn * 2)
          a *= (firing ? floor + (1 - floor) * this.load : 0.08) * (0.75 + 0.25 * rn)
          // The valves and injectors tick with every firing.
          if (t.mech > 0) this.tickEnv += t.mech * (0.6 + 0.4 * this.noise())
          // Less gas blows down quicker: light work makes short, sharp pulses (the putter of an idle).
          banks[t.bank[c]].add(age, cycle * t.pulse * (0.55 + 0.45 * Math.max(this.load, Math.min(1, rn * 1.5))), a)
          // A diesel knocks as each cylinder fires, hardest at idle and light work.
          if (t.knock > 0 && firing) this.knockEnv += t.knock * (1 - 0.55 * this.load) * (0.8 + 0.4 * this.noise())
          // On the overrun, unburnt fuel pops in the hot pipe now and then.
          if (t.crackle > 0 && this.thr < 0.08 && rn > 0.3 && this.noise() > 1 - 0.09 * t.crackle * rn) this.pop(0.35 + 0.65 * rn)
        }
      }
      // The exhaust, bank by bank.
      let L = 0
      let R = 0
      let pls = 0
      for (let b = 0; b < nb; b++) {
        const bk = banks[b]
        let x = 0
        let ras = 0
        for (let k = 0; k < bk.n; k++) {
          const dur = bk.dur[k]
          const u = bk.age[k] / dur
          if (u >= 1) {
            // Done: the last one in flight takes its place.
            bk.n--
            bk.age[k] = bk.age[bk.n]
            bk.dur[k] = bk.dur[bk.n]
            bk.amp[k] = bk.amp[bk.n]
            k--
            continue
          }
          // Blowdown: up fast, down slower, to nothing by the end (tabulated).
          const f = u * LUT
          const j = f | 0
          const w = f - j
          const tb = this.table
          x += bk.amp[k] * (tb[j * 2] + (tb[j * 2 + 2] - tb[j * 2]) * w)
          ras += bk.amp[k] * (tb[j * 2 + 1] + (tb[j * 2 + 3] - tb[j * 2 + 1]) * w)
          bk.age[k] += 1
        }
        pls += x
        // Combustion rasp: noise riding the pulse's opening.
        const r = bk.rasp.run(this.noise() * ras) * t.rasp * 1.5
        let y = bk.header.run(x + r)
        y = bk.tail.run(y)
        y = bk.muff2.run(bk.muff1.run(y))
        y = bk.boom.run(y)
        // Out of an open end, the highs rise: a gentle difference.
        const rad = y - (0.55 - 0.35 * t.bright) * bk.prev
        bk.prev = y
        // From the seat the exhaust is far behind the bulkhead: dulled.
        const cab = bk.cabin.run(rad)
        const o = rad + (cab - rad) * this.cabin * 0.8
        if (nb === 1) {
          L += o
          R += o
        } else if (b === 0) {
          L += o * (1 - t.pan)
          R += o * t.pan
        } else {
          L += o * t.pan
          R += o * (1 - t.pan)
        }
      }
      let mono = 0
      // The intake breathes with the firing, louder from the seat and with the pedal down.
      this.intakeEnv.v += (pls - this.intakeEnv.v) * 0.02
      if (t.intake > 0) mono += this.intakeBp.run(this.noise()) * t.intake * (0.25 + 0.75 * this.load) * (0.3 + 0.7 * rn) * (0.4 + 0.6 * Math.min(2, Math.abs(this.intakeEnv.v) * 3)) * (1 + 0.8 * this.cabin)
      // Ticks: the valve gear, close up; from the seat behind the bulkhead, less.
      if (this.tickEnv > 1e-4) {
        mono += this.tick.run(this.noise() * this.tickEnv) * 0.35 * (1 - 0.5 * this.cabin)
        this.tickEnv *= 1 - 900 * dt
      }
      // A diesel's knock: a short ring of the block at each firing.
      if (t.knock > 0) {
        mono += this.knock.run(this.noise() * this.knockEnv) * 0.9 * (1 + 0.5 * this.cabin)
        this.knockEnv *= 1 - 300 * dt
      }
      // The turbo: whistle and whoosh with the boost, and a hiss or a flutter when the pedal lifts off boost.
      if (t.turbo > 0) {
        const want = Math.max(0, Math.min(1, (rn - 0.08) / 0.55)) * this.thr
        this.spool += (want - this.spool) * (want > this.spool ? lagUp : lagDn)
        const sp = this.spool
        this.wPh += (t.turboHz * (0.25 + 0.75 * sp)) / sr
        if (this.wPh >= 1) this.wPh -= 1
        mono += Math.sin(TWO_PI * this.wPh) * t.turbo * sp * sp * 0.05
        mono += this.whoosh.run(this.noise()) * t.turbo * sp * (0.3 + 0.7 * this.thr) * 0.12
        if (t.bov > 0 && sp > 0.35 && this.thrSlow - this.thr > 0.35 && this.bovEnv < 0.05) {
          this.bovEnv = sp
          this.bovT = 0
          this.spool *= 0.4
        }
        if (this.bovEnv > 0.001) {
          this.bovT += dt
          const flutter = t.bov > 1.5 ? (Math.sin(TWO_PI * 15 * this.bovT) > 0 ? 1 : 0.25) : 1
          mono += this.bovBp.run(this.noise()) * this.bovEnv * flutter * t.turbo * 0.35
          this.bovEnv *= 1 - dt / (t.bov > 1.5 ? 0.18 : 0.12)
        }
      }
      // A supercharger whines with the crank.
      if (t.blower > 0) {
        this.bPh += ((rpm / 60) * t.blowerRatio) / sr
        if (this.bPh >= 1) this.bPh -= 1
        mono += (Math.sin(TWO_PI * this.bPh) + 0.3 * Math.sin(2 * TWO_PI * this.bPh)) * t.blower * (0.25 + 0.75 * this.thr) * (0.2 + 0.8 * rn) * 0.035
      }
      // A hybrid's motor sings with the wheels, plainest when slow.
      if (t.motor > 0) {
        this.mPh += (t.motorHz * this.speed) / sr
        if (this.mPh >= 1) this.mPh -= 1
        const m = Math.min(1, this.speed / 3) * (1 - 0.6 * Math.min(1, this.speed / 50))
        mono += (Math.sin(TWO_PI * this.mPh) + 0.4 * Math.sin(3 * TWO_PI * this.mPh)) * t.motor * m * (0.4 + 0.6 * this.thr) * 0.03
      }
      // Straight-cut gears whine with the road speed.
      if (t.gears > 0) {
        this.gPh += (t.gearHz * this.speed) / sr
        if (this.gPh >= 1) this.gPh -= 1
        mono += Math.sin(TWO_PI * this.gPh) * t.gears * Math.min(1, this.speed / 8) * (0.35 + 0.65 * this.thr) * 0.025
      }
      // A pop: a crack of noise and a thump, out of the tail.
      if (this.popEnv > 0.001) {
        const nz = this.noise()
        const p = (this.popHp.run(nz) * 1.6 + this.popLow.run(nz) * 3) * this.popEnv * this.popAmp * t.crackle * (1 - 0.6 * this.cabin)
        L += p
        R += p
        this.popEnv *= 1 - dt / 0.006
      }
      L += mono
      R += mono
      // Off the DC (the pulses are all one way), drive, level.
      this.dc1 += (L - this.dc1) * 0.004
      this.dc2 += (R - this.dc2) * 0.004
      let l = (L - this.dc1) * t.level
      let r = (R - this.dc2) * t.level
      const dr = 1 + 3 * t.drive
      l = Math.tanh(l * dr) / dr
      r = Math.tanh(r * dr) / dr
      // A last block of the very lowest (below hearing, and what phone speakers cannot move).
      this.dcL += (l - this.dcL) * 0.0025
      this.dcR += (r - this.dcR) * 0.0025
      outL[i] = (l - this.dcL) * this.gain
      outR[i] = (r - this.dcR) * this.gain
    }
  }
}
