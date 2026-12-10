/**
 * The weather: how cloudy it is, how hard it rains, how thick the fog is, how
 * wet the roads are, and the lightning of a storm.
 *
 * Each value eases toward the target of the weather of the moment. Left to
 * change by itself, a different kind of weather comes every two to four
 * minutes (never the same one twice running) and takes about half a minute to
 * arrive; picked from the menu, it arrives in a few seconds. The roads stay
 * wet a while after the rain stops. Deserts mostly stay dry.
 */
import type { WeatherKind, WeatherView } from './types'

type Kind = Exclude<WeatherKind, 'change'>

interface Target {
  cloud: number
  rain: number
  fog: number
  storm: number
}

const KINDS: Record<Kind, Target> = {
  clear: { cloud: 0.08, rain: 0, fog: 0, storm: 0 },
  cloudy: { cloud: 0.8, rain: 0, fog: 0.12, storm: 0 },
  rain: { cloud: 0.9, rain: 0.45, fog: 0.22, storm: 0 },
  heavy: { cloud: 1, rain: 1, fog: 0.42, storm: 0 },
  storm: { cloud: 1, rain: 1, fog: 0.36, storm: 1 },
  fog: { cloud: 0.55, rain: 0, fog: 1, storm: 0 },
}

const NAME: Record<Kind, string> = {
  clear: 'Clear', cloudy: 'Cloudy', rain: 'Rain', heavy: 'Heavy rain', storm: 'Thunderstorm', fog: 'Fog',
}

const NEWS: Record<Kind, string> = {
  clear: 'The sky is clearing.',
  cloudy: 'Clouds are rolling in.',
  rain: 'Rain is setting in.',
  heavy: 'Heavy rain is on its way.',
  storm: 'A storm is coming.',
  fog: 'Fog is coming down.',
}

/** How likely each kind is when the weather changes by itself. */
const CHANCE: [Kind, number][] = [['clear', 24], ['cloudy', 20], ['rain', 20], ['heavy', 12], ['storm', 10], ['fog', 14]]

export class Weather implements WeatherView {
  cloud = 0.08
  rain = 0
  fog = 0
  storm = 0
  wet = 0
  flash = 0
  name = 'Clear'
  /** The weather under way (or held). */
  private kind: Kind = 'clear'
  /** Seconds until the weather changes by itself. */
  private left = 50
  private bolt = 6
  /** Seconds until the thunder of the last flash arrives, or -1. */
  private thunderIn = -1
  private mode: WeatherKind = 'change'
  private seed = 1

  /** Set when the weather has just changed by itself: what to tell the player. */
  news = ''
  /** True on the step the thunder of a flash arrives. */
  thunder = false

  constructor(seed: number) {
    this.seed = (seed | 0) || 1
    this.left = 45 + this.rnd() * 30
  }

  private rnd(): number {
    let s = this.seed
    s ^= s << 13
    s ^= s >>> 17
    s ^= s << 5
    this.seed = s
    return (s >>> 0) / 4294967296
  }

  /** A different kind of weather from the one under way; deserts mostly stay dry. */
  private pick(dry: number): Kind {
    for (let tries = 0; tries < 8; tries++) {
      let total = 0
      for (const [, w] of CHANCE) total += w
      let r = this.rnd() * total
      let next: Kind = 'clear'
      for (const [k, w] of CHANCE) {
        r -= w
        if (r <= 0) {
          next = k
          break
        }
      }
      if (dry > 0.5 && (next === 'rain' || next === 'heavy' || next === 'storm') && this.rnd() < 0.8) next = 'cloudy'
      if (next !== this.kind) return next
    }
    return this.kind === 'clear' ? 'cloudy' : 'clear'
  }

  /** Advances the weather by dt seconds. `dry` 0..1 is how dry the land is. */
  step(dt: number, mode: WeatherKind, dry: number): void {
    this.news = ''
    this.thunder = false
    if (mode !== this.mode) {
      // Back to changing by itself: it carries on from what was held, and changes again before long.
      if (mode === 'change') this.left = 45 + this.rnd() * 30
      else this.kind = mode
      this.mode = mode
    }
    if (mode === 'change') {
      this.left -= dt
      if (this.left <= 0) {
        this.left = 120 + this.rnd() * 120
        this.kind = this.pick(dry)
        this.news = NEWS[this.kind]
      }
    }
    const T = KINDS[this.kind]
    // Picked by hand it comes at once; changing by itself it takes half a minute or so.
    const k = 1 - Math.exp(-dt / (mode === 'change' ? 12 : 1.2))
    this.cloud += (T.cloud - this.cloud) * k
    this.rain += (T.rain - this.rain) * k
    this.fog += (T.fog - this.fog) * k
    this.storm += (T.storm - this.storm) * k
    // The roads get wet in a few seconds of rain and take a couple of minutes to dry.
    this.wet += this.rain > this.wet ? (this.rain - this.wet) * (1 - Math.exp(-dt / 8)) : (this.rain - this.wet) * (1 - Math.exp(-dt / 120))
    // Lightning, now and then in a storm; its thunder a moment later.
    this.flash *= Math.exp(-dt * 7)
    if (this.storm > 0.6) {
      this.bolt -= dt
      if (this.bolt <= 0) {
        this.bolt = 4 + this.rnd() * 12
        this.flash = 0.7 + 0.3 * this.rnd()
        this.thunderIn = 0.6 + this.rnd() * 2.6
      }
    }
    if (this.thunderIn >= 0) {
      this.thunderIn -= dt
      if (this.thunderIn < 0) this.thunder = true
    }
    this.name = NAME[this.kind]
  }
}
