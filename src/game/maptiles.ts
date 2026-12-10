/**
 * The map's picture of the land, as a cache of small tiles (see
 * engine/mapcolor.ts) shared by the little map in the HUD and the big map.
 *
 * Tiles are asked for from their own worker, the ones nearest the middle of
 * the view first. Until a tile arrives the same place is drawn from a coarser
 * tile already held, so the map is never blank where it has been before. If
 * the worker cannot start, tiles are painted on the page, one per call.
 *
 * The big map's roads and towns come from a second cache, MapCells, filled by
 * a second worker: a wide view covers a thousand squares, far too many to
 * build on the page while the map is zoomed.
 */
import { CELL, type WorldSettings } from './engine/consts'
import { WorldGen } from './engine/gen'
import { mapCell, type MapCell, type MapLayout, type MapNode, type MapRoad, type MapSource } from './engine/mapcell'
import { MAP_LEVELS, MAP_TILE, mapSpacing, mapTile } from './engine/mapcolor'
import { key2 } from './engine/mathx'
import type { MapReply, MapRequest } from './mapworker'

interface Tile {
  canvas: HTMLCanvasElement
  used: number
}

/** Tiles kept: each is 16 kB of pixels. */
const KEEP = 420
/** Requests out at once. */
const PIPE = 3

export class MapTiles {
  private tiles = new Map<string, Tile>()
  private flights = new Map<number, { key: string; sent: number }>()
  private wanted: { key: string; level: number; tx: number; tz: number; d: number }[] = []
  private worker: Worker | null = null
  private gen: WorldGen | null = null
  private nextId = 1
  private clock = 0
  private seed: number
  private world: WorldSettings
  /** Called when a tile or a square of roads arrives, so a still view can redraw. */
  onTile: (() => void) | null = null
  /** The big map's roads and towns. */
  readonly cells: MapCells

  constructor(seed: number, world: WorldSettings) {
    this.seed = seed
    this.world = world
    this.cells = new MapCells(seed, world, () => this.onTile?.())
    this.worker = spawnMapWorker((r) => this.onReply(r), () => this.fallBack())
    this.send({ t: 'seed', seed, world })
  }

  private send(m: MapRequest): void {
    this.worker?.postMessage(m)
  }

  private fallBack(): void {
    this.worker?.terminate()
    this.worker = null
    this.flights.clear()
  }

  /** A new world: every tile goes. */
  reset(seed: number, world: WorldSettings): void {
    this.seed = seed
    this.world = world
    this.tiles.clear()
    this.flights.clear()
    this.gen = null
    this.send({ t: 'seed', seed, world })
    this.cells.reset(seed, world)
  }

  dispose(): void {
    this.worker?.terminate()
    this.worker = null
    this.tiles.clear()
    this.cells.dispose()
  }

  private put(key: string, px: Uint8ClampedArray): void {
    const c = document.createElement('canvas')
    c.width = MAP_TILE
    c.height = MAP_TILE
    const ctx = c.getContext('2d')
    if (!ctx) return
    const img = ctx.createImageData(MAP_TILE, MAP_TILE)
    img.data.set(px)
    ctx.putImageData(img, 0, 0)
    this.tiles.set(key, { canvas: c, used: this.clock })
    if (this.tiles.size > KEEP) {
      // Let go of the least recently drawn quarter.
      const all = [...this.tiles.entries()].sort((a, b) => a[1].used - b[1].used)
      for (let i = 0; i < KEEP / 4; i++) this.tiles.delete(all[i][0])
    }
  }

  private onReply(r: MapReply): void {
    const f = this.flights.get(r.id)
    if (!f) return
    this.flights.delete(r.id)
    if (r.px) this.put(f.key, r.px)
    this.onTile?.()
  }

  /** The level whose samples are about `pxPerSample` device pixels wide at `s` pixels a metre. */
  static level(s: number, pxPerSample = 3.5): number {
    const m = pxPerSample / s
    let L = Math.ceil(Math.log2(m / 4))
    if (L < 0) L = 0
    if (L > MAP_LEVELS) L = MAP_LEVELS
    return L
  }

  /**
   * Draws the land over the world-space box [x0, x1] x [z0, z1] into a context
   * already transformed to world metres, at `s` device pixels a metre.
   */
  paint(ctx: CanvasRenderingContext2D, x0: number, z0: number, x1: number, z1: number, s: number, level = MapTiles.level(s)): void {
    this.clock++
    const m = mapSpacing(level)
    const T = MAP_TILE * m
    const cx = (x0 + x1) / 2
    const cz = (z0 + z1) / 2
    const i0 = Math.floor(x0 / T)
    const i1 = Math.floor(x1 / T)
    const j0 = Math.floor(z0 / T)
    const j1 = Math.floor(z1 / T)
    // Tiles overlap by about a pixel so no hairline shows between them.
    const pad = 1.2 / s
    ctx.imageSmoothingEnabled = true
    this.wanted.length = 0
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const key = `${level}:${i}:${j}`
        const t = this.tiles.get(key)
        if (t) {
          t.used = this.clock
          ctx.drawImage(t.canvas, i * T, j * T, T + pad, T + pad)
          continue
        }
        if (![...this.flights.values()].some((f) => f.key === key)) {
          const d = Math.hypot((i + 0.5) * T - cx, (j + 0.5) * T - cz)
          this.wanted.push({ key, level, tx: i, tz: j, d })
        }
        // Meanwhile, the same ground from a coarser tile, if one is held.
        for (let up = 1; up <= 4 && level + up <= MAP_LEVELS; up++) {
          const L2 = level + up
          const f = 2 ** up
          const pi = Math.floor(i / f)
          const pj = Math.floor(j / f)
          const p = this.tiles.get(`${L2}:${pi}:${pj}`)
          if (!p) continue
          p.used = this.clock
          const sub = MAP_TILE / f
          ctx.drawImage(p.canvas, (i - pi * f) * sub, (j - pj * f) * sub, sub, sub, i * T, j * T, T + pad, T + pad)
          break
        }
      }
    }
    this.pump()
  }

  /** Asks for the nearest wanted tiles. */
  private pump(): void {
    if (this.wanted.length === 0) return
    this.wanted.sort((a, b) => a.d - b.d)
    const now = performance.now()
    // A request that never came back is forgotten after a few seconds.
    for (const [id, f] of this.flights) if (now - f.sent > 4000) this.flights.delete(id)
    if (this.worker) {
      for (const w of this.wanted) {
        if (this.flights.size >= PIPE) break
        const id = this.nextId++
        this.flights.set(id, { key: w.key, sent: now })
        this.send({ t: 'tile', id, level: w.level, tx: w.tx, tz: w.tz })
      }
      return
    }
    // No worker: one tile per call, on the page.
    const w = this.wanted[0]
    if (!this.gen) this.gen = new WorldGen(this.seed, this.world)
    try {
      this.put(w.key, mapTile(this.gen, w.level, w.tx, w.tz))
    } catch {
      /* leave it blank */
    }
  }
}

/** Starts a map worker (mapworker.ts), or answers null if it cannot. */
function spawnMapWorker(onReply: (r: MapReply) => void, onFail: () => void): Worker | null {
  try {
    const w = new Worker(new URL('./mapworker.ts', import.meta.url), { type: 'module' })
    w.onmessage = (e: MessageEvent<MapReply>) => onReply(e.data)
    w.onerror = onFail
    return w
  } catch {
    return null
  }
}

/** Squares kept: about twice the widest view on a usual screen (a few kB each); squares in view are never let go. */
const KEEP_CELLS = 3000
/** Squares asked for in one message, and messages out at once. */
const BATCH = 12
const CELL_PIPE = 3
/**
 * How long one draw may spend building squares on the page (ms), and how near the car they must be (metres): those
 * are already in the game's caches, so the view the map opens on is whole at once and the game's caches see nothing new.
 */
const BUDGET = 4
const NEAR = 3 * CELL

/**
 * The roads and towns of the big map, square by square (engine/mapcell.ts).
 * Before each draw, prepare() builds the missing squares near the car on the
 * page, within a few milliseconds, so the view the map opens on is whole at
 * once, and asks the worker for the rest, nearest the middle first. A square
 * not held yet reads as undefined and is left out of that draw.
 */
export class MapCells implements MapSource {
  private held = new Map<number, { c: MapCell; used: number }>()
  /** Squares asked of the worker and not back yet. */
  private asked = new Set<number>()
  private flights = new Map<number, { keys: number[]; sent: number }>()
  private worker: Worker | null = null
  private broken = false
  /** With no worker: a generator of its own for the squares away from the middle. */
  private own: WorldGen | null = null
  private nextId = 1
  private clock = 0
  private later = 0
  private seed: number
  private world: WorldSettings
  private notify: () => void

  constructor(seed: number, world: WorldSettings, notify: () => void) {
    this.seed = seed
    this.world = world
    this.notify = notify
  }

  reset(seed: number, world: WorldSettings): void {
    this.seed = seed
    this.world = world
    this.own = null
    this.held.clear()
    this.asked.clear()
    this.flights.clear()
    this.worker?.postMessage({ t: 'seed', seed, world } satisfies MapRequest)
  }

  dispose(): void {
    this.worker?.terminate()
    this.worker = null
    this.broken = true
    this.own = null
    this.held.clear()
    this.asked.clear()
    this.flights.clear()
    clearTimeout(this.later)
  }

  /** The worker, started the first time the big map needs it. */
  private spawn(): Worker | null {
    if (this.worker || this.broken) return this.worker
    this.worker = spawnMapWorker((r) => this.onReply(r), () => this.fallBack())
    if (!this.worker) {
      this.broken = true
      return null
    }
    this.worker.postMessage({ t: 'seed', seed: this.seed, world: this.world } satisfies MapRequest)
    return this.worker
  }

  private fallBack(): void {
    this.worker?.terminate()
    this.worker = null
    this.broken = true
    this.asked.clear()
    this.flights.clear()
    this.notify()
  }

  private onReply(r: MapReply): void {
    const f = this.flights.get(r.id)
    if (!f) return
    this.flights.delete(r.id)
    for (const k of f.keys) this.asked.delete(k)
    if (r.cells) for (const c of r.cells) this.put(c)
    this.notify()
  }

  private put(c: MapCell): void {
    this.held.set(key2(c.i, c.j), { c, used: this.clock })
  }

  private get(i: number, j: number): MapCell | undefined {
    const h = this.held.get(key2(i, j))
    if (!h) return undefined
    h.used = this.clock
    return h.c
  }

  edge(i: number, j: number, dir: number): MapRoad | null | undefined {
    const c = this.get(i, j)
    return c ? c.e[dir] : undefined
  }

  node(i: number, j: number): MapNode | undefined {
    return this.get(i, j)?.node ?? undefined
  }

  layout(i: number, j: number): MapLayout | undefined {
    return this.get(i, j)?.layout ?? undefined
  }

  /**
   * Before a draw over squares [i0, i1] x [j0, j1] whose middle is (x, z). `gen` is the game's: it builds the
   * squares near the car at (cx, cz).
   */
  prepare(i0: number, i1: number, j0: number, j1: number, x: number, z: number, gen: WorldGen, cx: number, cz: number): void {
    this.clock++
    const now = performance.now()
    // A request that never came back is forgotten after a while.
    for (const [id, f] of this.flights) {
      if (now - f.sent < 8000) continue
      this.flights.delete(id)
      for (const k of f.keys) this.asked.delete(k)
    }
    const miss: { i: number; j: number; k: number; d: number }[] = []
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const k = key2(i, j)
        const h = this.held.get(k)
        if (h) h.used = this.clock
        else if (!this.asked.has(k)) miss.push({ i, j, k, d: Math.hypot((i + 0.5) * CELL - x, (j + 0.5) * CELL - z) })
      }
    }
    if (miss.length === 0) return
    miss.sort((a, b) => a.d - b.d)
    const w = this.spawn()
    if (!w && !this.own) this.own = new WorldGen(this.seed, this.world)
    // On the page: the squares near the car, or with no worker any square (always at least one, so it gets there).
    const rest: typeof miss = []
    let built = 0
    for (const m of miss) {
      const near = Math.hypot((m.i + 0.5) * CELL - cx, (m.j + 0.5) * CELL - cz) < NEAR
      if ((near || !w) && ((!w && built === 0) || performance.now() - now < BUDGET)) {
        this.put(mapCell(near ? gen : (this.own as WorldGen), m.i, m.j))
        built++
      } else rest.push(m)
    }
    let q = 0
    while (w && q < rest.length && this.flights.size < CELL_PIPE) {
      const id = this.nextId++
      const ij: number[] = []
      const keys: number[] = []
      for (; q < rest.length && keys.length < BATCH; q++) {
        ij.push(rest[q].i, rest[q].j)
        keys.push(rest[q].k)
        this.asked.add(rest[q].k)
      }
      this.flights.set(id, { keys, sent: now })
      w.postMessage({ t: 'cells', id, ij } satisfies MapRequest)
    }
    // With no worker, the page builds a few more every frame until the view is whole.
    if (!w && rest.length && !this.later) {
      this.later = window.setTimeout(() => {
        this.later = 0
        this.notify()
      }, 0)
    }
    this.trim()
  }

  private trim(): void {
    if (this.held.size <= KEEP_CELLS) return
    // Let go of the least recently drawn quarter; the squares in view were all drawn just now.
    const all = [...this.held.entries()].sort((a, b) => a[1].used - b[1].used)
    for (let n = 0; n < KEEP_CELLS / 4 && all[n][1].used !== this.clock; n++) this.held.delete(all[n][0])
  }
}
