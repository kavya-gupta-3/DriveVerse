/**
 * Builds the map off the main thread, with its own copy of the world
 * generator: tiles of the land (engine/mapcolor.ts) and squares of roads and
 * towns (engine/mapcell.ts). Everything goes back by transfer.
 */
import type { WorldSettings } from './engine/consts'
import { WorldGen } from './engine/gen'
import { cellBuffers, mapCell, type MapCell } from './engine/mapcell'
import { mapTile } from './engine/mapcolor'

export type MapRequest =
  | { t: 'seed'; seed: number; world: WorldSettings }
  | { t: 'tile'; id: number; level: number; tx: number; tz: number }
  /** Squares (i, j), as pairs. */
  | { t: 'cells'; id: number; ij: number[] }

export interface MapReply {
  id: number
  px?: Uint8ClampedArray | null
  cells?: MapCell[]
}

let gen: WorldGen | null = null

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<MapRequest>) => void) | null
  postMessage(m: MapReply, transfer: ArrayBuffer[]): void
}

scope.onmessage = (e) => {
  const m = e.data
  if (m.t === 'seed') {
    gen = new WorldGen(m.seed, m.world)
    return
  }
  if (!gen) return
  if (m.t === 'cells') {
    const cells: MapCell[] = []
    const transfer: ArrayBuffer[] = []
    for (let q = 0; q + 1 < m.ij.length; q += 2) {
      const c = mapCell(gen, m.ij[q], m.ij[q + 1])
      cells.push(c)
      cellBuffers(c, transfer)
    }
    scope.postMessage({ id: m.id, cells }, transfer)
    return
  }
  try {
    const px = mapTile(gen, m.level, m.tx, m.tz)
    scope.postMessage({ id: m.id, px }, [px.buffer as ArrayBuffer])
  } catch {
    scope.postMessage({ id: m.id, px: null }, [])
  }
}
