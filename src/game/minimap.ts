/**
 * The map, drawn on a 2D canvas straight from the world generator: the land
 * (maptiles.ts), open roads with an outline so they read on any ground, the
 * streets and blocks of towns, garages, place names, a grid, the waypoint and
 * the player. The same routine draws the small round map in the HUD (heading
 * up or north up) and the big north-up map.
 */
import { CELL, CLS_DIRT, CLS_HIGHWAY, N_VILLAGE, SUP_ADD } from './engine/consts'
import type { WorldGen } from './engine/gen'
import type { MapSource } from './engine/mapcell'
import type { PlaceView } from './engine/types'
import type { MapCells, MapTiles } from './maptiles'

/* Layers the big map can turn off (GameOptions.layers). */
export const LAYER_LAND = 1
export const LAYER_NAMES = 2
export const LAYER_GARAGES = 4
export const LAYER_GRID = 8
export const LAYERS_DEFAULT = LAYER_LAND | LAYER_NAMES | LAYER_GARAGES

export interface MapPoint {
  x: number
  z: number
}

export interface MapOptions {
  /** The middle of the view. */
  x: number
  z: number
  /** Which way the car faces (radians); the heading-up map turns by it. */
  yaw: number
  /** Metres across the shorter side. */
  span: number
  /** Heading-up when true, north-up when false. */
  rotate: boolean
  /** Clip to a circle. */
  round: boolean
  /** A CSS colour for the player and the garages. */
  accent: string
  /** Places whose names are written, or null. */
  labels: PlaceView[] | null
  /** The land, or null for a plain dark ground. */
  tiles?: MapTiles | null
  /**
   * Where the roads and towns come from, built off the page (the big map, whose wide views cover a thousand squares).
   * Left out, they are read from the world generator itself, as the small map in the HUD does.
   */
  cells?: MapCells | null
  /** LAYER_* bits; all of the default ones when left out. */
  layers?: number
  /** Where the car is, when the view is not centred on it. */
  car?: { x: number; z: number; yaw: number } | null
  /** The waypoint. */
  pin?: MapPoint | null
  /** A point picked on the big map. */
  pick?: MapPoint | null
  /** Device pixels per CSS pixel for markers and text (the small map sizes them from the canvas). */
  unit?: number
}

const CASE = 'rgba(14, 17, 22, 0.85)'
const HIGHWAY = 'rgb(255, 205, 96)'
/** Super highway stretches. */
const SUPER = 'rgb(128, 208, 255)'
const ROAD = 'rgb(240, 242, 246)'
const DIRT = 'rgb(196, 168, 128)'

/** A nice round grid step near `target` metres. */
function gridStep(target: number): number {
  const steps = [100, 250, 500, 1000, 2000, 5000, 10000]
  for (const s of steps) if (s >= target) return s
  return 20000
}

export function drawMap(ctx: CanvasRenderingContext2D, w: number, h: number, gen: WorldGen, o: MapOptions): void {
  const s = Math.min(w, h) / o.span
  const u = o.unit ?? Math.max(1, Math.min(w, h) / 120)
  const layers = o.layers ?? LAYERS_DEFAULT
  const rot = o.rotate ? o.yaw : 0
  const cr = Math.cos(rot)
  const sr = Math.sin(rot)
  // World to canvas pixels: translate to the middle, turn, scale, then the view's centre.
  const toScreen = (x: number, z: number, out: number[]): void => {
    const dx = (x - o.x) * s
    const dz = (z - o.z) * s
    out[0] = w / 2 + dx * cr - dz * sr
    out[1] = h / 2 + dx * sr + dz * cr
  }
  ctx.save()
  ctx.clearRect(0, 0, w, h)
  if (o.round) {
    ctx.beginPath()
    ctx.arc(w / 2, h / 2, Math.min(w, h) / 2, 0, Math.PI * 2)
    ctx.clip()
  }
  ctx.fillStyle = 'rgb(20, 26, 30)'
  ctx.fillRect(0, 0, w, h)
  ctx.translate(w / 2, h / 2)
  if (rot) ctx.rotate(rot)
  ctx.scale(s, s)
  ctx.translate(-o.x, -o.z)
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'

  // Everything within reach of the view.
  const reach = Math.hypot(w, h) / 2 / s + 60
  const hx = o.rotate ? reach : w / 2 / s + 60
  const hz = o.rotate ? reach : h / 2 / s + 60
  if (o.tiles && layers & LAYER_LAND) {
    o.tiles.paint(ctx, o.x - hx, o.z - hz, o.x + hx, o.z + hz, s)
    // A veil keeps the roads the brightest thing on the map.
    ctx.fillStyle = 'rgba(10, 14, 18, 0.22)'
    ctx.fillRect(o.x - hx, o.z - hz, hx * 2, hz * 2)
  }

  if (layers & LAYER_GRID) {
    const step = gridStep(o.span / 6)
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.13)'
    ctx.lineWidth = u / s
    ctx.beginPath()
    for (let gx = Math.ceil((o.x - hx) / step) * step; gx <= o.x + hx; gx += step) {
      ctx.moveTo(gx, o.z - hz)
      ctx.lineTo(gx, o.z + hz)
    }
    for (let gz = Math.ceil((o.z - hz) / step) * step; gz <= o.z + hz; gz += step) {
      ctx.moveTo(o.x - hx, gz)
      ctx.lineTo(o.x + hx, gz)
    }
    ctx.stroke()
  }

  const i0 = Math.floor((o.x - hx) / CELL) - 1
  const i1 = Math.floor((o.x + hx) / CELL)
  const j0 = Math.floor((o.z - hz) / CELL) - 1
  const j1 = Math.floor((o.z + hz) / CELL)
  const detail = s > 0.06
  // Far out, the towns are dots and only known places are looked at closely.
  const towns = s > 0.012
  const known = new Set<string>()
  if (o.labels) for (const p of o.labels) known.add(`${p.i},${p.j}`)
  const stride = detail ? 2 : s > 0.02 ? 6 : 12
  const src: MapSource = o.cells ?? gen
  o.cells?.prepare(i0, i1 + 1, j0, j1 + 1, o.x, o.z, gen, o.car ? o.car.x : o.x, o.car ? o.car.z : o.z)
  const roads: [Path2D, Path2D, Path2D] = [new Path2D(), new Path2D(), new Path2D()]
  const roadW = [0, 0, 0]
  const supers = new Path2D()
  let superW = 0
  const streets = new Path2D()
  const mains = new Path2D()
  let streetW = 0
  let mainW = 0
  const blocks: number[] = []
  const pads: number[] = []
  const dots: number[] = []
  for (let j = j0; j <= j1 + 1; j++) {
    for (let i = i0; i <= i1 + 1; i++) {
      for (let dir = 0; dir < 2; dir++) {
        const e = src.edge(i, j, dir)
        if (!e || e.maxX < o.x - hx || e.minX > o.x + hx || e.maxZ < o.z - hz || e.minZ > o.z + hz) continue
        const k = e.cls === CLS_HIGHWAY ? 0 : e.cls === CLS_DIRT ? 2 : 1
        // Dirt tracks drop out when the map is far out.
        if (k === 2 && s < 0.02) continue
        const P = roads[k]
        P.moveTo(e.px[0], e.pz[0])
        for (let q = stride; q < e.n - 1; q += stride) P.lineTo(e.px[q], e.pz[q])
        P.lineTo(e.px[e.n - 1], e.pz[e.n - 1])
        if (e.hw * 2 > roadW[k]) roadW[k] = e.hw * 2
        // A super highway stretch, wherever it is more than half widened, over the highway.
        const sw = e.sw
        if (sw) {
          let on = false
          for (let q = 0; q < e.n; q++) {
            const w = sw[q] > 0.5
            if (w && !on) supers.moveTo(e.px[q], e.pz[q])
            else if (w && (q % stride === 0 || q === e.n - 1 || sw[q + 1] <= 0.5)) supers.lineTo(e.px[q], e.pz[q])
            on = w
          }
          superW = Math.max(superW, (e.hw + SUP_ADD * e.rs) * 2)
        }
      }
      const nd = src.node(i, j)
      if (!nd || nd.x + nd.R < o.x - hx || nd.x - nd.R > o.x + hx || nd.z + nd.R < o.z - hz || nd.z - nd.R > o.z + hz) continue
      // A super highway running on through a crossroads or a village stays light blue across it.
      if (nd.sup[1]) {
        supers.moveTo(nd.x - nd.R, nd.z)
        supers.lineTo(nd.x + nd.R, nd.z)
      }
      if (nd.sup[2]) {
        supers.moveTo(nd.x, nd.z - nd.R)
        supers.lineTo(nd.x, nd.z + nd.R)
      }
      if (!towns && !known.has(`${i},${j}`)) {
        if (nd.kind >= N_VILLAGE) dots.push(nd.x, nd.z, nd.kind)
        continue
      }
      const L = src.layout(i, j)
      if (!L) continue
      if (detail) for (const b of L.blocks) if (b.raised) blocks.push(nd.x + b.u0, nd.z + b.v0, b.u1 - b.u0, b.v1 - b.v0)
      for (const st of L.streets) {
        const P = st.cls === CLS_HIGHWAY ? mains : streets
        if (st.axis === 0) {
          P.moveTo(nd.x + st.a - st.hw, nd.z + st.c)
          P.lineTo(nd.x + st.b + st.hw, nd.z + st.c)
        } else {
          P.moveTo(nd.x + st.c, nd.z + st.a - st.hw)
          P.lineTo(nd.x + st.c, nd.z + st.b + st.hw)
        }
        if (st.cls === CLS_HIGHWAY) mainW = Math.max(mainW, st.hw * 2)
        else streetW = Math.max(streetW, st.hw * 2)
      }
      if (L.pad) pads.push(nd.x + L.pad.u, nd.z + L.pad.v)
    }
  }

  // Town blocks, faintly.
  if (blocks.length) {
    ctx.fillStyle = 'rgba(206, 210, 220, 0.2)'
    for (let q = 0; q < blocks.length; q += 4) ctx.fillRect(blocks[q], blocks[q + 1], blocks[q + 2], blocks[q + 3])
  }
  // Roads: every outline first, then every road over them, so crossings join cleanly.
  const big = o.unit !== undefined ? 1.35 : 1
  const wDirt = Math.max(1.1 * u * big / s, roadW[2])
  const wRoad = Math.max(1.6 * u * big / s, roadW[1])
  const wHigh = Math.max(2.4 * u * big / s, roadW[0])
  const wStreet = Math.max(1.3 * u * big / s, streetW)
  const wMain = Math.max(2.4 * u * big / s, mainW)
  const wSuper = Math.max(3.4 * u * big / s, superW)
  const edge = (1.6 * u) / s
  ctx.strokeStyle = CASE
  for (const [P, lw] of [[roads[2], wDirt], [streets, wStreet], [roads[1], wRoad], [mains, wMain], [roads[0], wHigh], [supers, wSuper]] as [Path2D, number][]) {
    ctx.lineWidth = lw + edge
    ctx.stroke(P)
  }
  ctx.strokeStyle = DIRT
  ctx.lineWidth = wDirt
  ctx.stroke(roads[2])
  ctx.strokeStyle = ROAD
  ctx.lineWidth = wStreet
  ctx.stroke(streets)
  ctx.lineWidth = wRoad
  ctx.stroke(roads[1])
  ctx.strokeStyle = HIGHWAY
  ctx.lineWidth = wMain
  ctx.stroke(mains)
  ctx.lineWidth = wHigh
  ctx.stroke(roads[0])
  ctx.strokeStyle = SUPER
  ctx.lineWidth = wSuper
  ctx.stroke(supers)

  // From here on markers are drawn upright in canvas pixels.
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  const pt = [0, 0]
  // Towns far out: dots, bigger for bigger places.
  for (let q = 0; q < dots.length; q += 3) {
    toScreen(dots[q], dots[q + 1], pt)
    ctx.fillStyle = 'rgba(236, 238, 244, 0.85)'
    ctx.beginPath()
    ctx.arc(pt[0], pt[1], (1.4 + dots[q + 2] * 0.7) * u, 0, Math.PI * 2)
    ctx.fill()
  }
  if (layers & LAYER_GARAGES) {
    const r = 5 * u
    for (let q = 0; q < pads.length; q += 2) {
      toScreen(pads[q], pads[q + 1], pt)
      ctx.fillStyle = CASE
      ctx.beginPath()
      ctx.arc(pt[0], pt[1], r + 1.4 * u, 0, Math.PI * 2)
      ctx.fill()
      ctx.fillStyle = o.accent
      ctx.beginPath()
      ctx.arc(pt[0], pt[1], r, 0, Math.PI * 2)
      ctx.fill()
      // A little car roof in the middle: a garage.
      ctx.fillStyle = 'rgba(8, 10, 14, 0.92)'
      ctx.fillRect(pt[0] - r * 0.5, pt[1] - r * 0.05, r, r * 0.42)
      ctx.fillRect(pt[0] - r * 0.3, pt[1] - r * 0.38, r * 0.6, r * 0.4)
    }
  }

  // Place names.
  if (o.labels && layers & LAYER_NAMES) {
    ctx.textAlign = 'center'
    ctx.textBaseline = 'bottom'
    ctx.lineJoin = 'round'
    for (const p of o.labels) {
      const nd = gen.node(p.i, p.j)
      if (Math.abs(nd.x - o.x) > hx || Math.abs(nd.z - o.z) > hz) continue
      toScreen(nd.x, nd.z - nd.R, pt)
      const size = (p.kind === 'Metropolis' ? 16 : p.kind === 'City' ? 14 : 12.5) * u
      ctx.font = `700 ${size}px system-ui, sans-serif`
      ctx.lineWidth = 3.5 * u
      ctx.strokeStyle = 'rgba(8, 10, 14, 0.88)'
      ctx.strokeText(p.name, pt[0], pt[1] - 4 * u)
      ctx.fillStyle = '#fff'
      ctx.fillText(p.name, pt[0], pt[1] - 4 * u)
    }
  }

  const R = Math.min(w, h) / 2
  // A marker that is off a round map sits on its rim, pointing the way to it.
  const onRim = (x: number, z: number): { x: number; y: number; out: boolean; a: number } => {
    toScreen(x, z, pt)
    const dx = pt[0] - w / 2
    const dy = pt[1] - h / 2
    const d = Math.hypot(dx, dy)
    const lim = R - 9 * u
    if (o.round && d > lim) return { x: w / 2 + (dx / d) * lim, y: h / 2 + (dy / d) * lim, out: true, a: Math.atan2(dy, dx) }
    return { x: pt[0], y: pt[1], out: false, a: 0 }
  }

  if (o.pick) {
    toScreen(o.pick.x, o.pick.z, pt)
    ctx.lineWidth = 2.5 * u
    ctx.strokeStyle = '#fff'
    ctx.beginPath()
    ctx.arc(pt[0], pt[1], 9 * u, 0, Math.PI * 2)
    ctx.stroke()
    ctx.strokeStyle = CASE
    ctx.lineWidth = 1.2 * u
    ctx.beginPath()
    ctx.arc(pt[0], pt[1], 10.8 * u, 0, Math.PI * 2)
    ctx.stroke()
  }

  if (o.pin) {
    const m = onRim(o.pin.x, o.pin.z)
    if (m.out) {
      // On the rim: a dot with an arrow pointing out to the pin.
      ctx.save()
      ctx.translate(m.x, m.y)
      ctx.rotate(m.a)
      ctx.fillStyle = '#ff4f7a'
      ctx.strokeStyle = CASE
      ctx.lineWidth = 1.4 * u
      ctx.beginPath()
      ctx.moveTo(7 * u, 0)
      ctx.lineTo(-3 * u, -6 * u)
      ctx.lineTo(-3 * u, 6 * u)
      ctx.closePath()
      ctx.fill()
      ctx.stroke()
      ctx.restore()
    } else {
      // A pin standing on the spot.
      const r = 6.5 * u
      ctx.save()
      ctx.translate(m.x, m.y)
      ctx.beginPath()
      ctx.moveTo(0, 0)
      ctx.bezierCurveTo(-r * 0.4, -r * 1.1, -r * 1.15, -r * 1.5, -r, -r * 2.2)
      ctx.arc(0, -r * 2.2, r, Math.PI, 0)
      ctx.bezierCurveTo(r * 1.15, -r * 1.5, r * 0.4, -r * 1.1, 0, 0)
      ctx.closePath()
      ctx.fillStyle = '#ff4f7a'
      ctx.fill()
      ctx.lineWidth = 1.5 * u
      ctx.strokeStyle = CASE
      ctx.stroke()
      ctx.fillStyle = '#fff'
      ctx.beginPath()
      ctx.arc(0, -r * 2.2, r * 0.38, 0, Math.PI * 2)
      ctx.fill()
      ctx.restore()
    }
  }

  // The player: an arrow pointing the way the car faces.
  const car = o.car ?? { x: o.x, z: o.z, yaw: o.yaw }
  {
    const m = onRim(car.x, car.z)
    ctx.save()
    ctx.translate(m.x, m.y)
    ctx.rotate(rot - car.yaw)
    const a = 7 * u
    ctx.beginPath()
    ctx.moveTo(0, -a * 1.25)
    ctx.lineTo(a * 0.85, a)
    ctx.lineTo(0, a * 0.5)
    ctx.lineTo(-a * 0.85, a)
    ctx.closePath()
    ctx.fillStyle = o.accent
    ctx.fill()
    ctx.lineWidth = 1.6 * u
    ctx.strokeStyle = 'rgba(8, 10, 14, 0.92)'
    ctx.stroke()
    ctx.restore()
  }

  // North, on the rim of a map that turns.
  if (o.round && o.rotate) {
    const nx = w / 2 + Math.sin(rot) * (R - 8 * u)
    const ny = h / 2 - Math.cos(rot) * (R - 8 * u)
    ctx.fillStyle = 'rgba(8, 10, 14, 0.85)'
    ctx.beginPath()
    ctx.arc(nx, ny, 6.5 * u, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#fff'
    ctx.font = `800 ${8.5 * u}px system-ui, sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('N', nx, ny + 0.5 * u)
  }
  ctx.restore()
}
