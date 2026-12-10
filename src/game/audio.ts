/**
 * The sound of the car, all synthesised: an engine whose pitch follows the
 * revs and whose bite follows the throttle, road and wind noise that grow
 * with speed, tyre squeal, a horn or a siren, and the thumps of crashes and
 * landings.
 *
 * The engine is each car's own (enginevoices.ts): its cylinders firing in
 * their real order into its own exhaust, made on the audio thread by an
 * AudioWorklet (engineworklet.ts). Where a browser has no worklets, or the
 * module will not load, a plain three-oscillator engine stands in.
 *
 * It owns the game's one AudioContext — the menus' clicks and chimes and the
 * other cars' horns are played through it too (beep, ui) — honours the
 * player's volume, and falls silent when told to: on pause and whenever the
 * app is in the background.
 */
import type { AudioFrame, EngineVoice } from './engine/types'
import type { VehicleSpec } from './engine/vehicles'
import { ENGINE_PROCESSOR, type EngineMessage, type EngineTone } from './enginedsp'
import { engineTone } from './enginevoices'
import engineWorklet from './engineworklet?worker&url'

type Ctx = AudioContext

/** The real engine's level into the mix: about the old stand-in's loudness on a phone's speaker, with its lows. */
const ENGINE_GAIN = 0.7

export class DriveAudio {
  private ctx: Ctx | null = null
  private master: GainNode | null = null
  private o1: OscillatorNode | null = null
  private o2: OscillatorNode | null = null
  private o3: OscillatorNode | null = null
  private engFilter: BiquadFilterNode | null = null
  private engGain: GainNode | null = null
  /** The real engine once its worklet is running, and the tone it plays. */
  private engine: AudioWorkletNode | null = null
  private tone: EngineTone | null = null
  private roadGain: GainNode | null = null
  private roadFilter: BiquadFilterNode | null = null
  private windGain: GainNode | null = null
  private skidGain: GainNode | null = null
  private skidFilter: BiquadFilterNode | null = null
  private hornGain: GainNode | null = null
  private rainGain: GainNode | null = null
  private boostGain: GainNode | null = null
  private h1: OscillatorNode | null = null
  private h2: OscillatorNode | null = null
  private noise: AudioBuffer | null = null
  private volume = 0.7
  private silenced = false
  private voice: EngineVoice = { cyl: 4, idle: 800, redline: 6500, mass: 1400, power: 120 }
  private sirenT = 0
  /** The real engine's controls, looked up once. */
  private engP: { rpm?: AudioParam; throttle?: AudioParam; speed?: AudioParam; cabin?: AudioParam; gain?: AudioParam } | null = null
  /** What each parameter was last sent each frame (value, glide time; -1 for a set value), so a steady one is not sent again. */
  private readonly sent = new Map<AudioParam, Float64Array>()

  /**
   * setTargetAtTime, unless the parameter is already gliding to this same target at this same rate: from wherever
   * it is now, that glide traces the very curve it is on (an exponential has no memory), so sending it again would
   * only lengthen the audio thread's list of events. Most of the sounds sit still most of the time (the horn, the
   * tyres, the rain, a car standing).
   */
  private glide(p: AudioParam, v: number, t: number, tau: number): void {
    let s = this.sent.get(p)
    if (!s) this.sent.set(p, (s = new Float64Array(2)))
    else if (s[0] === v && s[1] === tau) return
    s[0] = v
    s[1] = tau
    p.setTargetAtTime(v, t, tau)
  }

  /** setValueAtTime, unless the parameter already holds this value from the last one. */
  private hold(p: AudioParam | undefined, v: number, t: number): void {
    if (!p) return
    let s = this.sent.get(p)
    if (!s) this.sent.set(p, (s = new Float64Array(2)))
    else if (s[0] === v && s[1] === -1) return
    s[0] = v
    s[1] = -1
    p.setValueAtTime(v, t)
  }

  /** Call from a user gesture; safe to call again. */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended' && !this.silenced) void this.ctx.resume()
      return
    }
    try {
      const Ctor: typeof AudioContext = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      this.ctx = new Ctor()
    } catch {
      this.ctx = null
      return
    }
    const c = this.ctx
    const limit = c.createDynamicsCompressor()
    limit.threshold.value = -10
    limit.ratio.value = 12
    limit.connect(c.destination)
    this.master = c.createGain()
    this.master.gain.value = this.silenced ? 0 : this.volume
    this.master.connect(limit)

    // Two seconds of noise, looped, feeds road, wind and tyres.
    const len = c.sampleRate * 2
    this.noise = c.createBuffer(1, len, c.sampleRate)
    const d = this.noise.getChannelData(0)
    let s = 12345
    for (let i = 0; i < len; i++) {
      s = (Math.imul(s, 1103515245) + 12345) | 0
      d[i] = ((s >>> 8) & 0xffff) / 32768 - 1
    }
    const src = c.createBufferSource()
    src.buffer = this.noise
    src.loop = true
    src.start()

    // Engine: a saw at the firing frequency, a square an octave down and a faint octave up.
    this.engFilter = c.createBiquadFilter()
    this.engFilter.type = 'lowpass'
    this.engFilter.frequency.value = 400
    this.engFilter.Q.value = 1.2
    this.engGain = c.createGain()
    this.engGain.gain.value = 0
    this.engFilter.connect(this.engGain)
    this.engGain.connect(this.master)
    const osc = (type: OscillatorType, gain: number): OscillatorNode => {
      const o = c.createOscillator()
      o.type = type
      const g = c.createGain()
      g.gain.value = gain
      o.connect(g)
      g.connect(this.engFilter as BiquadFilterNode)
      o.start()
      return o
    }
    this.o1 = osc('sawtooth', 0.55)
    this.o2 = osc('square', 0.4)
    this.o3 = osc('sawtooth', 0.14)

    const band = (type: BiquadFilterType, freq: number, q: number): [BiquadFilterNode, GainNode] => {
      const f = c.createBiquadFilter()
      f.type = type
      f.frequency.value = freq
      f.Q.value = q
      const g = c.createGain()
      g.gain.value = 0
      src.connect(f)
      f.connect(g)
      g.connect(this.master as GainNode)
      return [f, g]
    }
    ;[this.roadFilter, this.roadGain] = band('lowpass', 320, 0.5)
    this.windGain = band('bandpass', 900, 0.5)[1]
    ;[this.skidFilter, this.skidGain] = band('bandpass', 1500, 6)
    // Rain on the roof: a soft hiss, high and wide.
    this.rainGain = band('bandpass', 3200, 0.35)[1]
    // Nitro: a rushing roar, low and broad.
    this.boostGain = band('bandpass', 700, 0.7)[1]

    this.hornGain = c.createGain()
    this.hornGain.gain.value = 0
    this.hornGain.connect(this.master)
    this.h1 = c.createOscillator()
    this.h2 = c.createOscillator()
    this.h1.type = 'square'
    this.h2.type = 'square'
    this.h1.frequency.value = 415
    this.h2.frequency.value = 523
    const hf = c.createBiquadFilter()
    hf.type = 'lowpass'
    hf.frequency.value = 2200
    this.h1.connect(hf)
    this.h2.connect(hf)
    hf.connect(this.hornGain)
    this.h1.start()
    this.h2.start()
    void this.loadEngine(c)
  }

  /** The real engine: until (and unless) it runs, the oscillators play. */
  private async loadEngine(c: Ctx): Promise<void> {
    try {
      if (!c.audioWorklet || typeof AudioWorkletNode === 'undefined') return
      await c.audioWorklet.addModule(engineWorklet)
      if (this.ctx !== c || !this.master) return
      const node = new AudioWorkletNode(c, ENGINE_PROCESSOR, {
        numberOfInputs: 0,
        numberOfOutputs: 1,
        outputChannelCount: [2],
        processorOptions: { tone: this.tone },
      })
      node.onprocessorerror = () => this.dropEngine()
      node.connect(this.master)
      this.engine = node
      const p = node.parameters
      this.engP = { rpm: p.get('rpm'), throttle: p.get('throttle'), speed: p.get('speed'), cabin: p.get('cabin'), gain: p.get('gain') }
      // The stand-in falls quiet and stops.
      for (const o of [this.o1, this.o2, this.o3]) o?.stop()
      this.o1 = this.o2 = this.o3 = null
    } catch {
      /* no worklet here: the oscillators carry on */
    }
  }

  /** A worklet that failed mid-drive: off it goes, and the oscillators come back. */
  private dropEngine(): void {
    const c = this.ctx
    this.engine?.disconnect()
    this.engine = null
    this.engP = null
    if (!c || !this.engFilter || this.o1) return
    const osc = (type: OscillatorType, gain: number): OscillatorNode => {
      const o = c.createOscillator()
      o.type = type
      const g = c.createGain()
      g.gain.value = gain
      o.connect(g)
      g.connect(this.engFilter as BiquadFilterNode)
      o.start()
      return o
    }
    this.o1 = osc('sawtooth', 0.55)
    this.o2 = osc('square', 0.4)
    this.o3 = osc('sawtooth', 0.14)
  }

  private post(node: AudioWorkletNode, m: EngineMessage): void {
    node.port.postMessage(m)
  }

  /** 0..1 — the player's effects volume (already 0 when muted). */
  setVolume(v: number): void {
    this.volume = Math.max(0, Math.min(1, v))
    if (this.ctx && this.master && !this.silenced) this.master.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.05)
  }

  /** Paused, hidden or an advert up: fade out fast and stop the clock; fade back on false. */
  setSilenced(on: boolean): void {
    this.silenced = on
    const c = this.ctx
    if (!c || !this.master) return
    if (on) {
      this.master.gain.setTargetAtTime(0, c.currentTime, 0.02)
      window.setTimeout(() => {
        if (this.silenced && this.ctx && this.ctx.state === 'running') void this.ctx.suspend()
      }, 160)
    } else {
      if (c.state === 'suspended') void c.resume()
      this.master.gain.setTargetAtTime(this.volume, c.currentTime, 0.05)
    }
  }

  /** One shaped note through the master (so it follows the volume and the pause). */
  beep(freq: number, duration = 0.1, type: OscillatorType = 'square', gain = 0.25, delay = 0, slideTo?: number): void {
    const c = this.ctx
    if (!c || !this.master || this.silenced) return
    const t0 = c.currentTime + delay
    const o = c.createOscillator()
    const g = c.createGain()
    o.type = type
    o.frequency.setValueAtTime(Math.max(20, freq), t0)
    if (slideTo !== undefined) o.frequency.exponentialRampToValueAtTime(Math.max(20, slideTo), t0 + duration)
    g.gain.setValueAtTime(0.0001, t0)
    g.gain.exponentialRampToValueAtTime(Math.max(0.0001, gain * 0.5), t0 + 0.008)
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + duration)
    o.connect(g)
    g.connect(this.master)
    o.start(t0)
    o.stop(t0 + duration + 0.02)
  }

  /** The menus' sounds: soft, short and in tune with each other. */
  ui(name: 'click' | 'select' | 'chime' | 'go'): void {
    if (name === 'click') this.beep(620, 0.045, 'triangle', 0.22)
    else if (name === 'select') this.beep(880, 0.06, 'triangle', 0.24)
    else if (name === 'chime') {
      this.beep(988, 0.08, 'sine', 0.3)
      this.beep(1319, 0.16, 'sine', 0.3, 0.08)
    } else {
      this.beep(392, 0.09, 'triangle', 0.3)
      this.beep(587, 0.16, 'triangle', 0.3, 0.09)
    }
  }

  setVoice(v: VehicleSpec): void {
    this.voice = { cyl: v.cyl, idle: v.idle, redline: v.redline, mass: v.mass, power: v.power }
    this.tone = engineTone(v)
    if (this.engine) this.post(this.engine, { tone: this.tone })
  }

  update(dt: number, f: AudioFrame): void {
    const c = this.ctx
    if (!c || this.silenced || !this.engFilter || !this.engGain) return
    if (!Number.isFinite(f.rpm + f.throttle + f.speed + f.slip + f.rough)) return
    const t = c.currentTime
    const v = this.voice
    const rpm = v.idle + (v.redline - v.idle) * f.rpm
    const e = this.engP
    if (e) {
      this.hold(e.rpm, rpm, t)
      this.hold(e.throttle, f.throttle, t)
      this.hold(e.speed, f.speed, t)
      this.hold(e.cabin, f.inside ? 1 : 0, t)
      this.hold(e.gain, ENGINE_GAIN, t)
    } else if (this.o1 && this.o2 && this.o3) {
      // Firing frequency of a four-stroke: half the cylinders fire each turn.
      const f0 = (rpm / 60) * (v.cyl / 2)
      const heavy = v.mass > 5000 ? 1 : 0
      this.glide(this.o1.frequency, f0, t, 0.03)
      this.glide(this.o2.frequency, f0 / 2, t, 0.03)
      this.glide(this.o3.frequency, f0 * (heavy ? 1.5 : 2), t, 0.03)
      this.glide(this.engFilter.frequency, 260 + f.rpm * 1700 + f.throttle * 1500, t, 0.05)
      this.glide(this.engGain.gain, 0.05 + 0.03 * f.rpm + 0.1 * f.throttle + (f.airborne ? 0.02 : 0), t, 0.06)
    }
    const sp = Math.min(1, f.speed / 60)
    if (this.roadGain && this.roadFilter) {
      this.glide(this.roadGain.gain, f.airborne ? 0 : sp * (0.1 + 0.16 * f.rough), t, 0.1)
      this.glide(this.roadFilter.frequency, 260 + 500 * f.rough + 300 * sp, t, 0.1)
    }
    if (this.windGain) this.glide(this.windGain.gain, sp * sp * 0.11, t, 0.15)
    if (this.skidGain && this.skidFilter) {
      const sk = f.airborne ? 0 : f.slip
      this.glide(this.skidGain.gain, sk > 0.25 ? (sk - 0.25) * (f.loose ? 0.1 : 0.2) : 0, t, 0.04)
      this.glide(this.skidFilter.frequency, f.loose ? 500 : 1300 + sk * 500, t, 0.05)
      this.glide(this.skidFilter.Q, f.loose ? 0.7 : 6, t, 0.05)
    }
    if (this.hornGain && this.h1 && this.h2) {
      this.glide(this.hornGain.gain, f.horn || f.siren ? 0.13 : 0, t, 0.015)
      if (f.siren) {
        this.sirenT += dt
        const w = 650 + 500 * (0.5 + 0.5 * Math.sin(this.sirenT * 3.6))
        this.glide(this.h1.frequency, w, t, 0.02)
        this.glide(this.h2.frequency, w * 1.005, t, 0.02)
      } else {
        this.glide(this.h1.frequency, 415, t, 0.01)
        this.glide(this.h2.frequency, 523, t, 0.01)
      }
    }
  }

  /** A burst of filtered noise and a falling thump. */
  private thump(noiseGain: number, noiseTime: number, lowpass: number, toneFrom: number, toneGain: number): void {
    const c = this.ctx
    if (!c || !this.master || !this.noise || this.silenced) return
    if (!Number.isFinite(noiseGain + noiseTime + lowpass + toneGain)) return
    const t = c.currentTime
    const src = c.createBufferSource()
    src.buffer = this.noise
    const f = c.createBiquadFilter()
    f.type = 'lowpass'
    f.frequency.value = lowpass
    const g = c.createGain()
    g.gain.setValueAtTime(noiseGain, t)
    g.gain.exponentialRampToValueAtTime(0.001, t + noiseTime)
    src.connect(f)
    f.connect(g)
    g.connect(this.master)
    src.start(t, Math.random() * 1.5, noiseTime + 0.05)
    const o = c.createOscillator()
    o.type = 'sine'
    o.frequency.setValueAtTime(toneFrom, t)
    o.frequency.exponentialRampToValueAtTime(Math.max(30, toneFrom * 0.4), t + 0.18)
    const og = c.createGain()
    og.gain.setValueAtTime(toneGain, t)
    og.gain.exponentialRampToValueAtTime(0.001, t + 0.22)
    o.connect(og)
    og.connect(this.master)
    o.start(t)
    o.stop(t + 0.25)
  }

  /** How hard it is raining, 0..1. */
  setRain(rain: number): void {
    const c = this.ctx
    if (!c || !this.rainGain || this.silenced || !Number.isFinite(rain)) return
    this.glide(this.rainGain.gain, rain * 0.09, c.currentTime, 0.4)
  }

  /** Nitro firing, 0..1. */
  setBoost(b: number): void {
    const c = this.ctx
    if (!c || !this.boostGain || this.silenced || !Number.isFinite(b)) return
    this.glide(this.boostGain.gain, b * 0.32, c.currentTime, 0.06)
  }

  /** A long, low roll of thunder. */
  thunder(): void {
    this.thump(0.55, 2.6, 240, 46, 0.35)
  }

  /** A hit; `strength` is the speed change in m/s. */
  crash(strength: number): void {
    const k = Math.max(0, Math.min(1, strength / 14)) || 0
    this.thump(0.12 + 0.5 * k, 0.12 + 0.3 * k, 900 + 2600 * k, 110, 0.2 + 0.4 * k)
  }

  land(strength: number): void {
    const k = Math.max(0, Math.min(1, strength / 9)) || 0
    this.thump(0.06 + 0.2 * k, 0.12, 500, 80, 0.15 + 0.35 * k)
  }

  splash(): void {
    this.thump(0.35, 0.5, 2400, 60, 0.1)
  }

  /** A gear change: the ignition is cut for a moment (the stand-in's note dips). */
  shift(): void {
    const c = this.ctx
    if (!c || !this.engGain || this.silenced) return
    if (this.engine) {
      this.post(this.engine, { shift: true })
      return
    }
    const t = c.currentTime
    this.engGain.gain.cancelScheduledValues(t)
    this.engGain.gain.setTargetAtTime(0.03, t, 0.015)
    // (the next frame's level must go out again, whatever it is)
    this.sent.delete(this.engGain.gain)
  }

  dispose(): void {
    const c = this.ctx
    this.ctx = null
    this.master = null
    this.engine = null
    this.engP = null
    this.sent.clear()
    if (c) void c.close().catch(() => undefined)
  }
}
