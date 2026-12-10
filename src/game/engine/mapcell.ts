/**
 * What the map draws of one square of the road grid (CELL metres): its node,
 * the two roads leaving it east and south, and its town's streets, raised
 * blocks and garage pad. Only the few numbers the map reads are kept, so a
 * wide map can hold a thousand squares and the map worker can build them off
 * the page (mapworker.ts) and send them back by transfer.
 */
import type { WorldGen } from './gen'

/** A road as the map draws it. An Edge is one. */
export interface MapRoad {
  cls: number
  hw: number
  rs: number
  n: number
  px: ArrayLike<number>
  pz: ArrayLike<number>
  /** How far each sample has widened into a super highway, or null. */
  sw: ArrayLike<number> | null
  minX: number
  maxX: number
  minZ: number
  maxZ: number
}

/** A node as the map draws it. A NodeInfo is one. */
export interface MapNode {
  x: number
  z: number
  R: number
  kind: number
  sup: ArrayLike<number>
}

/** A town as the map draws it, in its node's own coordinates. A Layout is one. */
export interface MapLayout {
  blocks: readonly { raised: boolean; u0: number; v0: number; u1: number; v1: number }[]
  streets: readonly { axis: number; a: number; b: number; c: number; hw: number; cls: number }[]
  pad: { u: number; v: number } | null
}

/**
 * Where the map reads its roads and towns. The world generator itself is one;
 * so is the map's cache of squares (maptiles.ts), which answers undefined for
 * a square it does not hold yet.
 */
export interface MapSource {
  edge(i: number, j: number, dir: number): MapRoad | null | undefined
  node(i: number, j: number): MapNode | undefined
  layout(i: number, j: number): MapLayout | undefined
}

export interface CellRoad extends MapRoad {
  px: Float32Array
  pz: Float32Array
  sw: Float32Array | null
}

export interface MapCell {
  i: number
  j: number
  /** Null if the square could not be built: it is drawn empty. */
  node: MapNode | null
  e: [CellRoad | null, CellRoad | null]
  layout: MapLayout | null
}

function road(gen: WorldGen, i: number, j: number, dir: number): CellRoad | null {
  const e = gen.mapEdge(i, j, dir)
  if (!e) return null
  return {
    cls: e.cls, hw: e.hw, rs: e.rs, n: e.n,
    px: Float32Array.from(e.px), pz: Float32Array.from(e.pz), sw: e.sw ? Float32Array.from(e.sw) : null,
    minX: e.minX, maxX: e.maxX, minZ: e.minZ, maxZ: e.maxZ,
  }
}

/** Builds square (i, j) for the map. Never throws: a square that fails comes back empty. */
export function mapCell(gen: WorldGen, i: number, j: number): MapCell {
  try {
    const nd = gen.node(i, j)
    const L = gen.layout(i, j)
    const blocks: MapLayout['blocks'][number][] = []
    for (const b of L.blocks) if (b.raised) blocks.push({ raised: true, u0: b.u0, v0: b.v0, u1: b.u1, v1: b.v1 })
    return {
      i, j,
      node: { x: nd.x, z: nd.z, R: nd.R, kind: nd.kind, sup: Uint8Array.from(nd.sup) },
      e: [road(gen, i, j, 0), road(gen, i, j, 1)],
      layout: {
        blocks,
        streets: L.streets.map((s) => ({ axis: s.axis, a: s.a, b: s.b, c: s.c, hw: s.hw, cls: s.cls })),
        pad: L.pad ? { u: L.pad.u, v: L.pad.v } : null,
      },
    }
  } catch {
    return { i, j, node: null, e: [null, null], layout: null }
  }
}

/** The buffers of a square that can go by transfer. */
export function cellBuffers(c: MapCell, out: ArrayBuffer[]): void {
  for (const e of c.e) {
    if (!e) continue
    out.push(e.px.buffer as ArrayBuffer, e.pz.buffer as ArrayBuffer)
    if (e.sw) out.push(e.sw.buffer as ArrayBuffer)
  }
}
