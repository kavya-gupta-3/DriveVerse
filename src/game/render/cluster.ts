/**
 * The art of the instrument cluster: dial faces, the little screen between
 * them and the warning lamps, painted on a canvas that the cockpit uploads as
 * a texture. The needles are not here — they are geometry, so the art only
 * has to be repainted when something printed on it changes.
 *
 * Art space: x runs 0..layout.aspect, y runs 0..1 (down). A gauge's angle is
 * measured clockwise from straight up.
 *
 * Five families of face, chosen by the layout's `look`: modern, sport, race,
 * classic (cream faces in chrome rings) and truck (with a green economy
 * band). Lamps and marks are drawn as paths, never as font glyphs.
 */
import { AID_ABS, AID_ESC, AID_TC, type ClusterLayout, type CockpitView, type FrameView, type GaugeSpec } from '../engine/types'

const W = 1024
const H = 512

export class ClusterArt {
  readonly canvas: HTMLCanvasElement
  private readonly ctx: CanvasRenderingContext2D | null
  private sig = -1
  private face: ClusterLayout | null = null

  constructor() {
    this.canvas = document.createElement('canvas')
    this.canvas.width = W
    this.canvas.height = H
    this.ctx = this.canvas.getContext('2d')
  }

  /**
   * Repaints the art if anything printed on it has changed since the last
   * call. Returns true when the canvas holds new pixels to upload.
   */
  update(layout: ClusterLayout, v: FrameView, ck: CockpitView): boolean {
    const blink = (v.time * 1.5) % 1 < 0.5 ? 1 : 0
    const left = (v.signal < 0 || v.signal === 2) && blink ? 1 : 0
    const right = (v.signal > 0 || v.signal === 2) && blink ? 1 : 0
    const minute = Math.floor(v.tod * 60)
    // Everything printed, folded into one number: no string is built on frames where nothing changed.
    let s = ck.gear + 2
    s = s * 31 + (ck.units === 'mph' ? 1 : 0)
    s = s * 31 + (v.headlights ? 1 : 0)
    s = s * 31 + left * 2 + right
    s = s * 31 + (ck.handbrake ? 1 : 0)
    s = s * 31 + (ck.aids & 7)
    s = s * 31 + (ck.fuel < 0.12 ? 1 : 0)
    s = s * 31 + (ck.temp > 0.85 ? 1 : 0)
    s = (s * 1441 + minute) % 2147483647
    s = (s * 100003 + Math.floor(ck.odo * 10)) % 2147483647
    s = (s * 100003 + Math.floor(ck.trip * 10)) % 2147483647
    if (s === this.sig && layout === this.face) return false
    this.sig = s
    this.face = layout
    this.paint(layout, v, ck, left === 1, right === 1, minute)
    return true
  }

  private paint(L: ClusterLayout, v: FrameView, ck: CockpitView, left: boolean, right: boolean, minute: number): void {
    const g = this.ctx
    if (!g) return
    const P = PALETTE[L.look]
    g.setTransform(1, 0, 0, 1, 0, 0)
    g.fillStyle = P.back
    g.fillRect(0, 0, W, H)
    g.setTransform(W / L.aspect, 0, 0, H, 0, 0)
    if (L.look === 'race') {
      // A carbon backdrop: fine diagonal weave.
      g.strokeStyle = 'rgba(255,255,255,0.035)'
      g.lineWidth = 0.006
      for (let x = -1; x < L.aspect; x += 0.03) {
        g.beginPath()
        g.moveTo(x, 0)
        g.lineTo(x + 1, 1)
        g.stroke()
      }
    }
    for (const q of L.gauges) this.dial(g, L, q, ck, P)

    // The screen: gear, distances, the time.
    const [u0, v0, u1, v1] = L.display
    const x0 = u0 * L.aspect
    const x1 = u1 * L.aspect
    const cx = (x0 + x1) / 2
    const dh = v1 - v0
    g.fillStyle = 'rgba(0,0,0,0.55)'
    g.strokeStyle = P.ring
    g.lineWidth = 0.006
    g.beginPath()
    g.rect(x0, v0, x1 - x0, dh)
    g.fill()
    g.stroke()
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    g.fillStyle = ck.gear < 0 ? '#ff6b5e' : '#f4f6f9'
    g.font = `700 ${dh * 0.56}px ${FONT}`
    g.fillText(ck.gear < 0 ? 'R' : ck.gear === 0 ? 'N' : String(ck.gear), cx, v0 + dh * 0.36)
    const mph = ck.units === 'mph'
    const k = mph ? 0.621371 : 1
    g.font = `600 ${dh * 0.13}px ${FONT}`
    g.fillStyle = '#c3cad3'
    g.fillText(`${(ck.odo * k).toFixed(1)} ${mph ? 'mi' : 'km'}`, cx, v0 + dh * 0.7)
    g.fillStyle = '#8a929c'
    g.font = `500 ${dh * 0.105}px ${FONT}`
    const hh = Math.floor(minute / 60) % 24
    const mm = minute % 60
    g.fillText(`${hh < 10 ? '0' : ''}${hh}:${mm < 10 ? '0' : ''}${mm}  ·  trip ${(ck.trip * k).toFixed(1)}`, cx, v0 + dh * 0.88)

    // The warning lamps: lit in their colour, otherwise a ghost of themselves.
    const [a0, b0, a1, b1] = L.lamps
    const hot = ck.temp > 0.85
    const lamps: [boolean, string, (x: number, y: number, r: number) => void][] = [
      [left, '#35d86a', (x, y, r) => arrow(g, x, y, r, -1)],
      [v.headlights, '#46c2ff', (x, y, r) => lampIcon(g, x, y, r)],
      [ck.handbrake, '#ff4a3a', (x, y, r) => ringed(g, x, y, r, '!')],
      [(ck.aids & AID_ABS) !== 0, '#ffb020', (x, y, r) => ringed(g, x, y, r, 'ABS')],
      [(ck.aids & (AID_TC | AID_ESC)) !== 0, '#ffb020', (x, y, r) => skid(g, x, y, r)],
      [ck.fuel < 0.12, '#ffb020', (x, y, r) => pump(g, x, y, r)],
      [hot, '#ff4a3a', (x, y, r) => thermo(g, x, y, r)],
      [right, '#35d86a', (x, y, r) => arrow(g, x, y, r, 1)],
    ]
    const r = (b1 - b0) * 0.42
    for (let i = 0; i < lamps.length; i++) {
      const [on, colour, draw] = lamps[i]
      g.fillStyle = g.strokeStyle = on ? colour : 'rgba(255,255,255,0.07)'
      g.lineWidth = r * 0.22
      draw((a0 + ((i + 0.5) / lamps.length) * (a1 - a0)) * L.aspect, (b0 + b1) / 2, r)
    }
  }

  private dial(g: CanvasRenderingContext2D, L: ClusterLayout, q: GaugeSpec, ck: CockpitView, P: Palette): void {
    const cx = q.u * L.aspect
    const cy = q.v
    const R = q.r
    const big = q.kind === 'speed' || q.kind === 'revs'
    const mph = ck.units === 'mph'
    const at = (frac: number): number => q.a0 + (q.a1 - q.a0) * frac
    const arc = (f0: number, f1: number, rad: number, width: number, colour: string): void => {
      const A = at(f0) - Math.PI / 2
      const B = at(f1) - Math.PI / 2
      g.strokeStyle = colour
      g.lineWidth = width
      g.beginPath()
      g.arc(cx, cy, rad, Math.min(A, B), Math.max(A, B))
      g.stroke()
    }
    g.lineCap = 'butt'
    if (!big) {
      // Fuel and temperature: a short arc with its ends named and its danger end coloured.
      const fuel = q.kind === 'fuel'
      arc(0, 1, R * 0.86, R * 0.07, P.tick)
      if (fuel) arc(0, 0.14, R * 0.86, R * 0.09, '#ffb020')
      else arc(0.84, 1, R * 0.86, R * 0.09, P.red)
      for (let i = 0; i <= 4; i++) {
        const a = at(i / 4)
        g.strokeStyle = P.tick
        g.lineWidth = R * 0.045
        g.beginPath()
        g.moveTo(cx + Math.sin(a) * R * 0.7, cy - Math.cos(a) * R * 0.7)
        g.lineTo(cx + Math.sin(a) * R * 0.86, cy - Math.cos(a) * R * 0.86)
        g.stroke()
      }
      g.fillStyle = P.text
      g.font = `700 ${R * 0.3}px ${FONT}`
      g.textAlign = 'center'
      g.textBaseline = 'middle'
      const lab = (frac: number, t: string): void => {
        const a = at(frac)
        g.fillText(t, cx + Math.sin(a) * R * 1.12, cy - Math.cos(a) * R * 1.12)
      }
      lab(0, fuel ? 'E' : 'C')
      lab(1, fuel ? 'F' : 'H')
      g.fillStyle = g.strokeStyle = P.dim
      g.lineWidth = R * 0.05
      const am = at(0.5)
      if (fuel) pump(g, cx + Math.sin(am) * R * 0.42, cy - Math.cos(am) * R * 0.42, R * 0.16)
      else thermo(g, cx + Math.sin(am) * R * 0.42, cy - Math.cos(am) * R * 0.42, R * 0.16)
      hub(g, cx, cy, R * 0.13, P)
      return
    }
    // The face in its ring.
    const grad = g.createRadialGradient(cx, cy - R * 0.2, R * 0.1, cx, cy, R)
    grad.addColorStop(0, P.face1)
    grad.addColorStop(1, P.face0)
    g.fillStyle = grad
    g.beginPath()
    g.arc(cx, cy, R, 0, Math.PI * 2)
    g.fill()
    g.strokeStyle = P.ring
    g.lineWidth = R * (L.look === 'classic' ? 0.07 : 0.035)
    g.beginPath()
    g.arc(cx, cy, R * (L.look === 'classic' ? 0.965 : 0.982), 0, Math.PI * 2)
    g.stroke()
    // What is printed: the needle always follows km/h, so an mph face prints its numbers where those speeds fall.
    const speed = q.kind === 'speed'
    const unit = speed ? (mph ? 1.609344 : 1) : 1000
    const top = q.max / unit
    let step = 1
    if (speed) {
      step = 10
      for (const c of [10, 20, 30, 40, 50, 60]) {
        step = c
        if (top / c <= 9.5) break
      }
    } else if (top <= 4) step = 0.5
    const minor = speed ? (step >= 40 ? 4 : 2) : top <= 4 ? 5 : 5
    if (!speed) {
      // The red zone, and on a working engine the green band where it pulls best for least.
      arc(L.redline / q.max, 1, R * 0.9, R * 0.085, P.red)
      if (L.look === 'truck') arc(0.38, 0.62, R * 0.9, R * 0.05, '#2fae5a')
    }
    const n = Math.round((top / step) * minor)
    for (let i = 0; i <= n; i++) {
      const val = (i * step) / minor
      if (val > top + 1e-6) break
      const major = i % minor === 0
      const a = at(val / top)
      const sx = Math.sin(a)
      const sy = -Math.cos(a)
      const red = !speed && val * 1000 >= L.redline - 1
      g.strokeStyle = red ? P.red : P.tick
      g.lineWidth = R * (major ? 0.032 : 0.014)
      g.beginPath()
      g.moveTo(cx + sx * R * (major ? 0.79 : 0.86), cy + sy * R * (major ? 0.79 : 0.86))
      g.lineTo(cx + sx * R * 0.945, cy + sy * R * 0.945)
      g.stroke()
      if (major) {
        g.fillStyle = red ? P.red : P.text
        g.font = `${L.look === 'classic' ? 500 : 700} ${R * (top / step > 8 ? 0.135 : 0.16)}px ${L.look === 'classic' ? SERIF : FONT}`
        g.textAlign = 'center'
        g.textBaseline = 'middle'
        g.fillText(step < 1 ? val.toFixed(1) : String(Math.round(val)), cx + sx * R * 0.63, cy + sy * R * 0.63)
      }
    }
    g.fillStyle = P.dim
    g.font = `600 ${R * 0.1}px ${FONT}`
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    // On a racing face the gear sits under the hub of the rev counter, so its legend goes above.
    g.fillText(speed ? (mph ? 'mph' : 'km/h') : 'r/min × 1000', cx, cy + R * (!speed && L.look === 'race' ? -0.34 : 0.36))
    hub(g, cx, cy, R * 0.1, P)
  }
}

const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif'
const SERIF = 'Georgia, "Times New Roman", serif'

interface Palette {
  back: string
  face0: string
  face1: string
  ring: string
  tick: string
  text: string
  dim: string
  red: string
}

const PALETTE: Record<ClusterLayout['look'], Palette> = {
  modern: { back: '#050608', face0: '#07090c', face1: '#11151b', ring: '#343b45', tick: '#e9edf2', text: '#f2f4f7', dim: '#8b939c', red: '#ff3b30' },
  sport: { back: '#040405', face0: '#070708', face1: '#17120f', ring: '#5a5f66', tick: '#ffffff', text: '#ffffff', dim: '#a39a90', red: '#ff2a1a' },
  race: { back: '#050506', face0: '#060607', face1: '#101013', ring: '#ff5a1f', tick: '#f4f4f4', text: '#ffffff', dim: '#9aa0a8', red: '#ff3d00' },
  classic: { back: '#0a0806', face0: '#ded3b6', face1: '#f3ecd8', ring: '#c9cdd3', tick: '#1e1b16', text: '#1e1b16', dim: '#5d5648', red: '#b3261e' },
  truck: { back: '#060807', face0: '#080b09', face1: '#121812', ring: '#3a443c', tick: '#e2e9e2', text: '#eef3ee', dim: '#8d998e', red: '#ff3b30' },
}

/* ---- small drawn marks (never font glyphs: those differ between devices) ---- */

function hub(g: CanvasRenderingContext2D, x: number, y: number, r: number, P: Palette): void {
  g.fillStyle = '#16181c'
  g.beginPath()
  g.arc(x, y, r, 0, Math.PI * 2)
  g.fill()
  g.strokeStyle = P.ring
  g.lineWidth = r * 0.25
  g.stroke()
}

function arrow(g: CanvasRenderingContext2D, x: number, y: number, r: number, dir: number): void {
  g.beginPath()
  g.moveTo(x + dir * r, y)
  g.lineTo(x, y - r * 0.9)
  g.lineTo(x, y - r * 0.38)
  g.lineTo(x - dir * r, y - r * 0.38)
  g.lineTo(x - dir * r, y + r * 0.38)
  g.lineTo(x, y + r * 0.38)
  g.lineTo(x, y + r * 0.9)
  g.closePath()
  g.fill()
}

/** A headlamp: the lens and its beams. */
function lampIcon(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  g.beginPath()
  g.arc(x + r * 0.15, y, r * 0.75, -Math.PI / 2, Math.PI / 2)
  g.closePath()
  g.fill()
  for (let i = -1; i <= 1; i++) {
    g.beginPath()
    g.moveTo(x - r * 0.1, y + i * r * 0.5)
    g.lineTo(x - r, y + i * r * 0.5 + r * 0.12)
    g.stroke()
  }
}

/** A ring with a word or a mark in it: the brake and anti-lock lamps. */
function ringed(g: CanvasRenderingContext2D, x: number, y: number, r: number, t: string): void {
  g.beginPath()
  g.arc(x, y, r * 0.88, 0, Math.PI * 2)
  g.stroke()
  g.font = `800 ${r * (t.length > 1 ? 0.62 : 1.2)}px ${FONT}`
  g.textAlign = 'center'
  g.textBaseline = 'middle'
  g.fillText(t, x, y + r * 0.04)
}

/** A car over two wavy tracks: the tyres are slipping. */
function skid(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  g.fillRect(x - r * 0.7, y - r * 0.75, r * 1.4, r * 0.7)
  for (const s of [-1, 1]) {
    g.beginPath()
    g.moveTo(x + s * r * 0.45, y + r * 0.1)
    g.quadraticCurveTo(x + s * r * 0.45 + r * 0.3, y + r * 0.4, x + s * r * 0.45, y + r * 0.6)
    g.quadraticCurveTo(x + s * r * 0.45 - r * 0.3, y + r * 0.8, x + s * r * 0.45, y + r)
    g.stroke()
  }
}

function pump(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  g.fillRect(x - r * 0.6, y - r * 0.9, r * 0.9, r * 1.8)
  g.beginPath()
  g.moveTo(x + r * 0.3, y - r * 0.4)
  g.lineTo(x + r * 0.75, y - r * 0.1)
  g.lineTo(x + r * 0.75, y + r * 0.7)
  g.stroke()
}

function thermo(g: CanvasRenderingContext2D, x: number, y: number, r: number): void {
  g.beginPath()
  g.moveTo(x, y - r)
  g.lineTo(x, y + r * 0.3)
  g.stroke()
  g.beginPath()
  g.arc(x, y + r * 0.55, r * 0.38, 0, Math.PI * 2)
  g.fill()
  for (let i = 0; i < 2; i++) {
    g.beginPath()
    g.moveTo(x + r * 0.1, y - r * 0.7 + i * r * 0.45)
    g.lineTo(x + r * 0.6, y - r * 0.7 + i * r * 0.45)
    g.stroke()
  }
}
