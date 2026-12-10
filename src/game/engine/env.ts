/**
 * The sky and the light at any time of day.
 *
 * The sun rides a tilted circle: it rises in the east at 06:00, stands high
 * in the south at noon and sets in the west at 18:30, then runs under the
 * world through the night. The moon rides the opposite side of a slightly
 * different circle, so it is high around midnight. Everything else — the
 * colour of the light, the sky gradient, fog, ambient light and exposure —
 * follows from the sun's height, blended between a few hand-tuned keys
 * (day, golden hour, dusk, blue hour, night). All colours are linear RGB.
 *
 * Pure TypeScript with no allocation in computeEnv: it runs every frame.
 */
import type { Env } from './types'
import { smooth } from './mathx'

/** Highest the sun climbs, as the tilt of its circle from the horizon. */
const SUN_TILT = (62 * Math.PI) / 180
const MOON_TILT = (54 * Math.PI) / 180

export function newEnv(): Env {
  return {
    sunDir: new Float32Array([0, 1, 0]),
    sunColor: new Float32Array(3),
    ambSky: new Float32Array(3),
    ambGround: new Float32Array(3),
    zenith: new Float32Array(3),
    horizon: new Float32Array(3),
    fog: new Float32Array(3),
    night: 0,
    sunHeight: 1,
    exposure: 1,
  }
}

/**
 * Angle of the sun round its circle: 0 at sunrise (06:00), π/2 at noon,
 * π at sunset (18:30) and 2π at the next sunrise. The morning and the
 * afternoon run at different rates so noon stays at 12:00.
 */
function sunAngle(tod: number): number {
  const t = ((tod % 24) + 24) % 24
  if (t >= 6 && t < 12) return ((t - 6) / 6) * (Math.PI / 2)
  if (t >= 12 && t < 18.5) return Math.PI / 2 + ((t - 12) / 6.5) * (Math.PI / 2)
  const n = t >= 18.5 ? t - 18.5 : t + 5.5
  return Math.PI + (n / 11.5) * Math.PI
}

/** Unit vectors toward the real sun and the moon at a time of day. */
export function celestial(tod: number, sun: Float32Array, moon: Float32Array): void {
  const th = sunAngle(tod)
  sun[0] = Math.cos(th)
  sun[1] = Math.sin(th) * Math.sin(SUN_TILT)
  sun[2] = Math.sin(th) * Math.cos(SUN_TILT)
  // A little short of opposite, so moonrise trails sunset.
  const tm = th + Math.PI * 0.94
  moon[0] = Math.cos(tm)
  moon[1] = Math.sin(tm) * Math.sin(MOON_TILT)
  moon[2] = Math.sin(tm) * Math.cos(MOON_TILT)
}

const sunV = new Float32Array(3)
const moonV = new Float32Array(3)

/* Sky keys: zenith and horizon for each phase of the day. */
const Z_DAY = [0.065, 0.19, 0.6]
const H_DAY = [0.47, 0.66, 0.9]
const Z_GOLD = [0.12, 0.2, 0.44]
const H_GOLD = [0.86, 0.66, 0.46]
const Z_DUSK = [0.07, 0.09, 0.21]
const H_DUSK = [0.62, 0.36, 0.25]
const Z_BLUE = [0.018, 0.03, 0.085]
const H_BLUE = [0.07, 0.075, 0.13]
const Z_NIGHT = [0.0022, 0.0036, 0.0095]
const H_NIGHT = [0.0085, 0.0125, 0.024]

/** out = mix of two keys by t. */
function mix3(out: Float32Array, a: number[], b: number[], t: number): void {
  out[0] = a[0] + (b[0] - a[0]) * t
  out[1] = a[1] + (b[1] - a[1]) * t
  out[2] = a[2] + (b[2] - a[2]) * t
}

/** Picks the sky colour for sun height h from the keys above. */
function skyKey(out: Float32Array, h: number, day: number[], gold: number[], dusk: number[], blue: number[], night: number[]): void {
  if (h >= 0.3) mix3(out, day, day, 0)
  else if (h >= 0.08) mix3(out, gold, day, smooth(0.08, 0.3, h))
  else if (h >= -0.02) mix3(out, dusk, gold, smooth(-0.02, 0.08, h))
  else if (h >= -0.12) mix3(out, blue, dusk, smooth(-0.12, -0.02, h))
  else mix3(out, night, blue, smooth(-0.24, -0.12, h))
}

export function computeEnv(tod: number, out: Env): void {
  celestial(tod, sunV, moonV)
  const h = sunV[1]
  out.sunHeight = h
  out.night = 1 - smooth(-0.15, 0.03, h)

  skyKey(out.zenith, h, Z_DAY, Z_GOLD, Z_DUSK, Z_BLUE, Z_NIGHT)
  skyKey(out.horizon, h, H_DAY, H_GOLD, H_DUSK, H_BLUE, H_NIGHT)

  // Distant ground fades to the horizon colour, a shade darker and greyer,
  // so far hills read as land under the sky rather than as more sky.
  const hz = out.horizon
  const grey = (hz[0] + hz[1] + hz[2]) / 3
  out.fog[0] = (hz[0] * 0.8 + grey * 0.2) * 0.9
  out.fog[1] = (hz[1] * 0.8 + grey * 0.2) * 0.9
  out.fog[2] = (hz[2] * 0.8 + grey * 0.2) * 0.9

  const sc = out.sunColor
  const sd = out.sunDir
  if (h > -0.035) {
    // Sunlight through the air: the lower the sun, the longer its path and
    // the more blue is scattered away, leaving gold, then orange, then red.
    const air = 1 / (Math.max(h, 0) * 0.95 + 0.05)
    const fade = smooth(-0.035, 0.1, h)
    const I = 3.5 * fade
    sc[0] = I * Math.exp(-0.032 * air)
    sc[1] = I * Math.exp(-0.072 * air)
    sc[2] = I * Math.exp(-0.165 * air)
    sd[0] = sunV[0]
    sd[1] = sunV[1]
    sd[2] = sunV[2]
  } else {
    // The moon takes over once the sun is down: cool, faint, never zero
    // while it is up, so the land keeps its shape at night.
    const up = smooth(-0.03, 0.25, moonV[1])
    const I = 0.3 * up * smooth(-0.035, -0.14, h)
    sc[0] = I * 0.6
    sc[1] = I * 0.72
    sc[2] = I * 1.0
    sd[0] = moonV[0]
    sd[1] = Math.max(moonV[1], 0.05)
    sd[2] = moonV[2]
    const l = Math.hypot(sd[0], sd[1], sd[2])
    sd[0] /= l
    sd[1] /= l
    sd[2] /= l
  }

  // Skylight: the sky dome's colour, brighter by day, with a floor at night
  // so shadows are never pure black.
  const day = smooth(-0.1, 0.35, h)
  const zn = out.zenith
  const k = 0.5 + 0.48 * day
  out.ambSky[0] = (zn[0] * 0.55 + hz[0] * 0.45) * k + 0.02
  out.ambSky[1] = (zn[1] * 0.55 + hz[1] * 0.45) * k + 0.026
  out.ambSky[2] = (zn[2] * 0.55 + hz[2] * 0.45) * k + 0.045
  // Light bounced off the ground: warm, a fraction of the direct light.
  const bounce = 0.075 * day + 0.012
  out.ambGround[0] = bounce * 1.05 + sc[0] * 0.035
  out.ambGround[1] = bounce * 0.98 + sc[1] * 0.035
  out.ambGround[2] = bounce * 0.82 + sc[2] * 0.035

  // Open up at night like an eye does, but not so far that night looks
  // like a grey day: lamps and lit windows should still stand out.
  out.exposure = 2.7 + (0.92 - 2.7) * smooth(-0.2, 0.12, h)
}
