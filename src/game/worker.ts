/**
 * Builds tiles off the main thread, so generating the world never costs a
 * frame. It keeps its own copy of the world generator (the world is only its
 * seed) and hands every array back by transfer, not by copy.
 */
import { buildChunk, type ChunkData } from './engine/chunk'
import type { WorldSettings } from './engine/consts'
import { WorldGen } from './engine/gen'
import { buildHorizon, type HorizonData } from './engine/horizon'

export type TileRequest =
  | { t: 'seed'; seed: number; world: WorldSettings }
  | { t: 'build'; id: number; cx: number; cz: number; lod: number; veg: number; cards: boolean }
  | { t: 'horizon'; id: number; x: number; z: number; extent: number }

export interface TileReply {
  id: number
  /** Null when the tile could not be built. */
  data: ChunkData | null
  /** The far land, in answer to a 'horizon' request. */
  horizon?: HorizonData | null
}

/** Every buffer of a tile, for the transfer list. */
export function tileBuffers(d: ChunkData): ArrayBuffer[] {
  const out: ArrayBuffer[] = [d.terrain.vtx, d.terrain.idx.buffer as ArrayBuffer]
  for (const m of [d.road, d.struct, d.veg, d.vegI, d.imp]) {
    if (m) out.push(m.vtx, m.idx.buffer as ArrayBuffer)
  }
  if (d.water) out.push(d.water.vtx.buffer as ArrayBuffer, d.water.idx.buffer as ArrayBuffer)
  for (const a of [d.circles, d.boxes, d.lamps, d.signals, d.parked, d.rails, d.trees, d.impRanks]) {
    if (a.byteLength > 0) out.push(a.buffer as ArrayBuffer)
  }
  return out
}

let gen: WorldGen | null = null

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<TileRequest>) => void) | null
  postMessage(m: TileReply, transfer: ArrayBuffer[]): void
}

scope.onmessage = (e) => {
  const m = e.data
  if (m.t === 'seed') {
    gen = new WorldGen(m.seed, m.world)
    return
  }
  if (!gen) return
  if (m.t === 'horizon') {
    try {
      const h = buildHorizon(gen, m.x, m.z, m.extent)
      scope.postMessage({ id: m.id, data: null, horizon: h }, [h.vtx, h.idx.buffer as ArrayBuffer])
    } catch {
      scope.postMessage({ id: m.id, data: null, horizon: null }, [])
    }
    return
  }
  try {
    const data = buildChunk(gen, m.cx, m.cz, m.lod, { veg: m.veg, cards: m.cards })
    scope.postMessage({ id: m.id, data }, tileBuffers(data))
  } catch {
    scope.postMessage({ id: m.id, data: null }, [])
  }
}
