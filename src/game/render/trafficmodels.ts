/**
 * The traffic copies of the real cars (tools/trafficpack.mjs writes them as
 * cars/<id>.dvt): each a car in the built cars' format, so the traffic and the
 * parked cars can be the real models at the cost of the built shapes. All of
 * them are read once at start from inside the app (about 1.6 MB together);
 * until one has arrived, or if it never does, that car keeps its built shape
 * in the traffic.
 */
import type { CarMesh, CarModel } from '../engine/types'
import { VEHICLES } from '../engine/vehicles'
import { roundWheel } from './wheelfix'

let FILES: Record<string, string> = {}
try {
  FILES = import.meta.glob('../cars/*.dvt', { query: '?url', import: 'default', eager: true }) as Record<string, string>
} catch {
  FILES = {}
}


interface DvtHeader {
  v: number
  id: string
  halfW: number
  height: number
  noseZ: number
  tailZ: number
  head: number[]
  tail: number[]
  exhausts: number[]
  meshes: Record<'body' | 'bodyLow' | 'wheel' | 'wheelLow', [number, number, number, number]>
}

async function gunzip(raw: ArrayBuffer): Promise<ArrayBuffer> {
  const b = new Uint8Array(raw, 0, 2)
  if (b[0] !== 0x1f || b[1] !== 0x8b) return raw
  const DS = (globalThis as { DecompressionStream?: typeof DecompressionStream }).DecompressionStream
  if (!DS) throw new Error('no DecompressionStream')
  return new Response(new Blob([raw]).stream().pipeThrough(new DS('gzip'))).arrayBuffer()
}

/** Reads an unzipped .dvt into a car model; throws if it is not one. */
export function parseTraffic(buf: ArrayBuffer): { id: string; model: CarModel } {
  const b = new Uint8Array(buf)
  if (b.length < 8 || String.fromCharCode(b[0], b[1], b[2], b[3]) !== 'DVT1') throw new Error('not a traffic car file')
  const len = new DataView(buf).getUint32(4, true)
  const h = JSON.parse(new TextDecoder().decode(b.subarray(8, 8 + len))) as DvtHeader
  if (h.v !== 1) throw new Error('unknown traffic car file version')
  const bin = buf.slice(8 + len)
  const part = (k: keyof DvtHeader['meshes']): CarMesh => {
    const [vo, nv, io, ni] = h.meshes[k]
    return { vtx: bin.slice(vo, vo + nv * 24), idx: new Uint16Array(bin.slice(io, io + ni * 2)), nv }
  }
  // Its wheels made round again, at the size of the hub height they are drawn at (wheelfix.ts).
  const hubR = VEHICLES.find((v) => v.id === h.id)?.wheelR ?? 0
  return {
    id: h.id,
    model: {
      body: part('body'),
      bodyLow: part('bodyLow'),
      wheel: roundWheel(part('wheel'), hubR, 28),
      wheelLow: roundWheel(part('wheelLow'), hubR, 14),
      seams: Float32Array.from([99, 99, 99, 0, 0]),
      headlights: Float32Array.from(h.head),
      taillights: Float32Array.from(h.tail),
      halfW: h.halfW,
      height: h.height,
      noseZ: h.noseZ,
      tailZ: h.tailZ,
      parts: [],
      exhausts: Float32Array.from(h.exhausts),
    },
  }
}

/** Copies handed in directly (tests), by id. */
const injected = new Map<string, CarModel>()

/** Hands in a traffic copy's unzipped bytes directly (tests and tools). */
export function injectTraffic(buf: ArrayBuffer): void {
  const { id, model } = parseTraffic(buf)
  injected.set(id, model)
}

export class TrafficModels {
  private readonly models = new Map<string, CarModel>()
  private started = false
  /** Bumped whenever another model has arrived. */
  version = 0

  get(id: string): CarModel | undefined {
    return this.models.get(id) ?? injected.get(id)
  }

  /** Reads every traffic copy, once. */
  load(): void {
    if (this.started) return
    this.started = true
    for (const url of Object.values(FILES)) void this.one(url)
  }

  private async one(url: string): Promise<void> {
    try {
      const res = await fetch(url)
      if (!res.ok) return
      const { id, model } = parseTraffic(await gunzip(await res.arrayBuffer()))
      this.models.set(id, model)
      this.version++
    } catch {
      /* that car keeps its built shape in the traffic */
    }
  }
}
