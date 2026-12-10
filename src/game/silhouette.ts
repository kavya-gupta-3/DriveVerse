/**
 * Side views of the vehicles for the garage's cards, drawn from the very
 * curves their 3D bodies are lofted from (engine/carmesh.ts): the outline, the
 * glasshouse and the wheels, as SVG paths in metres (x along the car, nose
 * left; y down from the roof).
 */
import { bodyCurves } from './engine/carmesh'
import type { VehicleSpec } from './engine/vehicles'

export interface Silhouette {
  /** viewBox: "x y w h". */
  box: string
  body: string
  glass: string
  wheels: { x: number; y: number; r: number }[]
}

const cache = new Map<string, Silhouette>()

export function silhouette(s: VehicleSpec): Silhouette {
  const hit = cache.get(s.id)
  if (hit) return hit
  const c = bodyCurves(s)
  const N = 44
  const top: string[] = []
  const bot: string[] = []
  // y grows downward in SVG: draw height above the ground as -y.
  const f = (v: number): string => v.toFixed(3)
  for (let i = 0; i <= N; i++) {
    const t = i / N
    const z = c.zAt(t)
    top.push(`${f(z)} ${f(-Math.max(c.roof(t), c.top(t)))}`)
    bot.push(`${f(z)} ${f(-c.bottom(t))}`)
  }
  const body = `M${top.join(' L')} L${bot.reverse().join(' L')} Z`
  // The side glass: between the waist and the roof wherever the cabin stands tall enough.
  const sh = c.sh
  let glass = ''
  if (c.cabin && !c.roofless) {
    const g0: string[] = []
    const g1: string[] = []
    const n = 18
    for (let i = 0; i <= n; i++) {
      const t = sh.hood + 0.03 + ((sh.deck - 0.03 - (sh.hood + 0.03)) * i) / n
      const hi = c.roof(t) - 0.04
      const lo = c.top(t) + 0.035
      if (hi - lo < 0.04) continue
      g0.push(`${f(c.zAt(t))} ${f(-hi)}`)
      g1.push(`${f(c.zAt(t))} ${f(-lo)}`)
    }
    if (g0.length > 1) glass = `M${g0.join(' L')} L${g1.reverse().join(' L')} Z`
  }
  const wheels = [-s.wheelbase / 2, s.wheelbase / 2].map((x) => ({ x, y: -s.wheelR, r: s.wheelR }))
  const pad = 0.08
  const out: Silhouette = {
    box: `${f(c.noseZ - pad)} ${f(-s.hgt - pad)} ${f(s.len + pad * 2)} ${f(s.hgt + pad * 2)}`,
    body,
    glass,
    wheels,
  }
  cache.set(s.id, out)
  return out
}
