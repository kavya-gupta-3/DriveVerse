/**
 * Keeps the world loaded round the player.
 *
 * Tiles within reach are asked for from the worker — the nearest first, at
 * the detail their distance deserves — uploaded to the renderer a couple per
 * frame, swapped for a finer or coarser build as the player moves, and let go
 * once they are far behind. Their colliders stay here for the physics.
 *
 * If a worker cannot be started the same builder runs on the page instead,
 * one tile per frame: slower to fill in, but everything still works.
 */
import { buildChunk, type ChunkData } from './engine/chunk'
import { CHUNK, DEFAULT_WORLD, type WorldSettings } from './engine/consts'
import { WorldGen } from './engine/gen'
import { key2 } from './engine/mathx'
import type { TileSource } from './engine/sim'
import { HZ_STEP, horizonCentre } from './engine/horizon'
import { BOX_SIZE, CIRCLE_SIZE, QUALITY, type Colliders, type QualitySpec, type WorldRenderer } from './engine/types'
import type { TileReply, TileRequest } from './worker'

interface Tile {
  cx: number
  cz: number
  lod: number
  circles: Float32Array
  boxes: Float32Array
  parked: Float32Array
}

interface Flight {
  key: number
  lod: number
  epoch: number
  /** When it was sent, to notice a worker that has stopped answering. */
  at: number
}

/**
 * Tiles being built or waiting to be uploaded, at most. The pipe is kept this
 * short on purpose: whatever is nearest the car is always the next thing in
 * it, and a tile is never asked for twice.
 */
const PIPE = 4
/** Finished tiles handed to the GPU per frame, and the time they may take (ms). */
const UPLOADS = 6
const UPLOAD_MS = 4

export class Tiles implements TileSource {
  private worker: Worker | null = null
  private inline: WorldGen | null = null
  private seed: number
  private renderer: WorldRenderer | null
  private q: QualitySpec
  private readonly tiles = new Map<number, Tile>()
  /** Detail asked for and not yet on the GPU, by tile — being built, or built and waiting. */
  private readonly asked = new Map<number, number>()
  private readonly flights = new Map<number, Flight>()
  private readonly arrived: ChunkData[] = []
  private readonly bad = new Set<number>()
  private nextId = 1
  private epoch = 0
  private tick = 0
  /** The far land: the centre it was built round (or asked for), its size, and the request in flight. */
  private hzX = NaN
  private hzZ = NaN
  private hzExtent = 0
  private hzId = 0

  private world: WorldSettings

  constructor(seed: number, renderer: WorldRenderer | null, quality: number, world: WorldSettings = DEFAULT_WORLD) {
    this.seed = seed
    this.world = world
    this.renderer = renderer
    this.q = QUALITY[quality]
    this.startWorker()
  }

  private startWorker(): void {
    try {
      const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' })
      w.onmessage = (e: MessageEvent<TileReply>) => this.onReply(e.data)
      w.onerror = () => this.fallBack()
      this.worker = w
      this.send({ t: 'seed', seed: this.seed, world: this.world })
    } catch {
      this.fallBack()
    }
  }

  /** The worker is gone: build on the page from now on. */
  private fallBack(): void {
    this.worker?.terminate()
    this.worker = null
    this.inline = new WorldGen(this.seed, this.world)
    this.asked.clear()
    this.flights.clear()
  }

  private send(m: TileRequest): void {
    this.worker?.postMessage(m)
  }

  private onReply(r: TileReply): void {
    if (r.id === this.hzId) {
      this.hzId = 0
      if (r.horizon) this.renderer?.setHorizon(r.horizon)
      else this.hzX = NaN
      return
    }
    const f = this.flights.get(r.id)
    if (!f) return
    this.flights.delete(r.id)
    if (f.epoch !== this.epoch) return
    if (r.data) {
      // It stays "asked" until it is on the GPU, so it is not asked for again meanwhile.
      this.arrived.push(r.data)
    } else {
      // A tile that could not be built is left out rather than tried for ever.
      if (this.asked.get(f.key) === f.lod) this.asked.delete(f.key)
      this.bad.add(f.key)
    }
  }

  setRenderer(r: WorldRenderer | null): void {
    this.renderer = r
  }

  setQuality(quality: number): void {
    this.q = QUALITY[quality]
  }

  /** A new world: forget every tile. */
  reset(seed: number, world: WorldSettings = DEFAULT_WORLD): void {
    this.seed = seed
    this.world = world
    this.epoch++
    for (const t of this.tiles.values()) this.renderer?.dropChunk(t.cx, t.cz)
    this.tiles.clear()
    this.asked.clear()
    this.flights.clear()
    this.bad.clear()
    this.arrived.length = 0
    this.hzX = NaN
    this.hzId = 0
    this.renderer?.clearHorizon()
    if (this.worker) this.send({ t: 'seed', seed, world })
    else this.inline = new WorldGen(seed, world)
  }

  /** Metres (Chebyshev) from (x, z) to the nearest point of tile (cx, cz); 0 inside it. */
  private static gap(cx: number, cz: number, x: number, z: number): number {
    const x0 = cx * CHUNK
    const z0 = cz * CHUNK
    const dx = x < x0 ? x0 - x : x > x0 + CHUNK ? x - x0 - CHUNK : 0
    const dz = z < z0 ? z0 - z : z > z0 + CHUNK ? z - z0 - CHUNK : 0
    return dx > dz ? dx : dz
  }

  /** The detail level for a tile `d` metres (Chebyshev) from the car: see QualitySpec.lodD. */
  private lodAt(d: number): number {
    const D = this.q.lodD
    return d < D[0] ? 0 : d < D[1] ? 1 : d < D[2] ? 2 : 3
  }

  /**
   * Call every frame with the player's position and velocity. `burst` lets a
   * loading screen take everything at once.
   */
  /**
   * `fx`, `fz`: where the camera looks, flat (0, 0 for no preference). What is in front of it is built and handed
   * over first, so the view fills in before the sides and the back; every tile round the car is still built, to the
   * same level by distance whichever way the camera turns, so turning never shows anything appearing.
   */
  update(x: number, z: number, vx: number, vz: number, burst = false, fx = 0, fz = 0): void {
    const r = this.renderer
    const cx0 = Math.floor(x / CHUNK)
    const cz0 = Math.floor(z / CHUNK)
    const R = this.q.radius
    const now = performance.now()

    // 1. Hand finished tiles to the GPU, the nearest first, within a few milliseconds.
    let done = 0
    while (this.arrived.length > 0) {
      let bi = 0
      let bd = Infinity
      for (let i = 0; i < this.arrived.length; i++) {
        const a = this.arrived[i]
        const ex = (a.cx + 0.5) * CHUNK - x
        const ez = (a.cz + 0.5) * CHUNK - z
        const d2 = (ex * ex + ez * ez) * Tiles.ahead(ex, ez, fx, fz)
        if (d2 < bd) {
          bd = d2
          bi = i
        }
      }
      const d = this.arrived[bi]
      this.arrived[bi] = this.arrived[this.arrived.length - 1]
      this.arrived.pop()
      const key = key2(d.cx, d.cz)
      const newer = this.asked.has(key) && this.asked.get(key) !== d.lod
      if (!newer) this.asked.delete(key)
      const cheb = Math.max(Math.abs(d.cx - cx0), Math.abs(d.cz - cz0))
      // Left behind while it was being built, or already superseded: let it go.
      if (cheb > R + 1 || (newer && this.tiles.has(key))) continue
      r?.addChunk(d)
      this.tiles.set(key, { cx: d.cx, cz: d.cz, lod: d.lod, circles: d.circles, boxes: d.boxes, parked: d.parked })
      if (!burst && (++done >= UPLOADS || performance.now() - now > UPLOAD_MS)) break
    }

    // 2. Every so often: let go of tiles left far behind, and notice a worker that has gone quiet.
    if ((this.tick++ & 31) === 0) {
      for (const [key, t] of this.tiles) {
        if (Math.max(Math.abs(t.cx - cx0), Math.abs(t.cz - cz0)) > R + 1) {
          r?.dropChunk(t.cx, t.cz)
          this.tiles.delete(key)
        }
      }
      if (this.worker) {
        for (const f of this.flights.values()) {
          if (now - f.at > 9000) {
            this.fallBack()
            break
          }
        }
      }
    }

    // 3. The far land beyond the tiles: built again once the car is a kilometre from where it was built round.
    const D = this.q.lodD
    // (The first one after a new world goes straight in; later ones wait for a quiet moment in the tile pipe.)
    if (this.worker && this.hzId === 0 && (this.flights.size <= 1 || Number.isNaN(this.hzX))) {
      const [hx, hz] = horizonCentre(x, z, HZ_STEP)
      if (hx !== this.hzX || hz !== this.hzZ || this.hzExtent !== this.q.horizon) {
        const far = Number.isNaN(this.hzX) || Math.max(Math.abs(x - this.hzX), Math.abs(z - this.hzZ)) > HZ_STEP || this.hzExtent !== this.q.horizon
        if (far) {
          this.hzX = hx
          this.hzZ = hz
          this.hzExtent = this.q.horizon
          this.hzId = this.nextId++
          this.send({ t: 'horizon', id: this.hzId, x: hx, z: hz, extent: this.q.horizon })
        }
      }
    }

    // 4. Ask for the most useful missing tiles. A tile's level is chosen by metres from the car and from where the car
    // will be in a second (so a finer build arrives before its ground needs to blend), and it coarsens only once it is
    // well out of a level's range, so driving along a border does not thrash.
    const pipe = burst ? PIPE * 2 : PIPE
    const room = this.worker ? pipe - this.flights.size - this.arrived.length : this.arrived.length === 0 ? 1 : 0
    if (room <= 0) return
    const ax = x + vx * 1.0
    const az = z + vz * 1.0
    const cards = this.renderer?.cards ?? false
    for (let pick = 0; pick < room; pick++) {
      let best = Infinity
      let bcx = 0
      let bcz = 0
      let blod = 0
      for (let dz = -R; dz <= R; dz++) {
        for (let dx = -R; dx <= R; dx++) {
          const cx = cx0 + dx
          const cz = cz0 + dz
          const g = Math.min(Tiles.gap(cx, cz, x, z), Tiles.gap(cx, cz, ax, az))
          const want = this.lodAt(g)
          const key = key2(cx, cz)
          const have = this.tiles.get(key)
          if (have) {
            if (have.lod === want) continue
            if (want > have.lod && g < D[Math.min(2, have.lod)] + 32) continue
          }
          if (this.asked.get(key) === want || this.bad.has(key)) continue
          const ex = (cx + 0.5) * CHUNK - ax
          const ez = (cz + 0.5) * CHUNK - az
          // Nearest first, whether missing or due a finer build; coarsening last.
          const score = (ex * ex + ez * ez) * Tiles.ahead(ex, ez, fx, fz) + (have && want > have.lod ? 6e6 : 0)
          if (score < best) {
            best = score
            bcx = cx
            bcz = cz
            blod = want
          }
        }
      }
      if (best === Infinity) return
      const key = key2(bcx, bcz)
      this.asked.set(key, blod)
      if (this.worker) {
        const id = this.nextId++
        this.flights.set(id, { key, lod: blod, epoch: this.epoch, at: now })
        this.send({ t: 'build', id, cx: bcx, cz: bcz, lod: blod, veg: this.q.veg, cards })
      } else if (this.inline) {
        try {
          this.arrived.push(buildChunk(this.inline, bcx, bcz, blod, { veg: this.q.veg, cards }))
        } catch {
          this.asked.delete(key)
          this.bad.add(key)
        }
        return
      }
    }
  }

  /** Weight on a tile's distance (squared) for build order: a tile in front of the camera counts as much nearer. */
  private static ahead(ex: number, ez: number, fx: number, fz: number): number {
    const d = Math.hypot(ex, ez)
    if (d < CHUNK || (fx === 0 && fz === 0)) return 1
    const c = (ex * fx + ez * fz) / d
    return c > 0.35 ? 0.3 : c > -0.2 ? 0.65 : 1
  }

  /** Share of the tiles right round a point that are loaded, 0..1 — for the loading screen. */
  progress(x: number, z: number): number {
    const cx0 = Math.floor(x / CHUNK)
    const cz0 = Math.floor(z / CHUNK)
    const span = Math.min(2, this.q.radius)
    let have = 0
    let all = 0
    for (let dz = -span; dz <= span; dz++) {
      for (let dx = -span; dx <= span; dx++) {
        all++
        if (this.tiles.has(key2(cx0 + dx, cz0 + dz))) have++
      }
    }
    return have / all
  }

  /* ---- TileSource ---------------------------------------------------- */

  gather(col: Colliders, x: number, z: number, r: number): void {
    const cx0 = Math.floor(x / CHUNK)
    const cz0 = Math.floor(z / CHUNK)
    const maxC = col.circles.length / CIRCLE_SIZE
    const maxB = col.boxes.length / BOX_SIZE
    let nc = col.nCircles
    let nb = col.nBoxes
    for (let dz = -1; dz <= 1; dz++) {
      for (let dx = -1; dx <= 1; dx++) {
        const t = this.tiles.get(key2(cx0 + dx, cz0 + dz))
        if (!t) continue
        const c = t.circles
        for (let i = 0; i < c.length && nc < maxC; i += CIRCLE_SIZE) {
          const ex = c[i] - x
          const ez = c[i + 1] - z
          const reach = r + c[i + 2]
          if (ex * ex + ez * ez > reach * reach) continue
          const o = nc++ * CIRCLE_SIZE
          col.circles[o] = c[i]
          col.circles[o + 1] = c[i + 1]
          col.circles[o + 2] = c[i + 2]
          col.circles[o + 3] = c[i + 3]
          col.circles[o + 4] = c[i + 4]
        }
        const b = t.boxes
        for (let i = 0; i < b.length && nb < maxB; i += BOX_SIZE) {
          const reach = r + b[i + 2] + b[i + 3]
          if (Math.abs(b[i] - x) > reach || Math.abs(b[i + 1] - z) > reach) continue
          const o = nb++ * BOX_SIZE
          for (let q = 0; q < BOX_SIZE; q++) col.boxes[o + q] = b[i + q]
        }
      }
    }
    col.nCircles = nc
    col.nBoxes = nb
  }

  parked(out: Float32Array, x: number, z: number, r: number): number {
    const cx0 = Math.floor(x / CHUNK)
    const cz0 = Math.floor(z / CHUNK)
    const span = Math.ceil(r / CHUNK)
    const max = Math.floor(out.length / 5)
    let n = 0
    for (let dz = -span; dz <= span; dz++) {
      for (let dx = -span; dx <= span; dx++) {
        const t = this.tiles.get(key2(cx0 + dx, cz0 + dz))
        if (!t) continue
        const p = t.parked
        for (let i = 0; i < p.length; i += 5) {
          const ex = p[i] - x
          const ez = p[i + 2] - z
          const d2 = ex * ex + ez * ez
          if (d2 > r * r) continue
          let o: number
          if (n < max) o = n++ * 5
          else {
            // Full: the nearest win, so the cars next to the player are always among them.
            let far = -1
            let fd = d2
            for (let q = 0; q < max; q++) {
              const qx = out[q * 5] - x
              const qz = out[q * 5 + 2] - z
              if (qx * qx + qz * qz > fd) {
                fd = qx * qx + qz * qz
                far = q
              }
            }
            if (far < 0) continue
            o = far * 5
          }
          out[o] = p[i]
          out[o + 1] = p[i + 1]
          out[o + 2] = p[i + 2]
          out[o + 3] = p[i + 3]
          out[o + 4] = p[i + 4]
        }
      }
    }
    return n
  }

  dispose(): void {
    this.worker?.terminate()
    this.worker = null
    this.inline = null
    this.epoch++
    this.tiles.clear()
    this.asked.clear()
    this.flights.clear()
    this.arrived.length = 0
  }
}
