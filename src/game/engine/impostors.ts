/**
 * Which trees and bushes are real 3D trees (engine/trees.ts): near the camera
 * each is drawn whole, further off as an impostor card showing its template
 * photographed from 8 sides (render/trees.ts builds that atlas at start-up).
 * A "look" is one template; each kind of plant the world places has a few
 * looks to pick from, chosen per place so a forest is not one tree repeated.
 *
 * The tile builder writes one card and one 3D instance per plant (see
 * chunk.ts) and keeps the old mesh too, so the world looks as it did until
 * the leaves have loaded, and on Low.
 */
import {
  T_ACACIA, T_BIRCH, T_BLOSSOM, T_BUSH, T_DRYBUSH, T_GOLD, T_JUNGLE, T_MAPLE, T_OAK, T_PINE, T_SNOWPINE, T_UNDER,
} from './mesh'
import { TREE_SPECS } from './trees'

export interface ImpLook {
  /** Height of the plant at scale 1, metres. */
  h: number
  /** Multiplies the whole plant's colour (written into each card and instance with the plant's own shade). */
  tint: [number, number, number]
}

/** One look per tree template (engine/trees.ts TREE_SPECS, same order). */
export const LOOKS: ImpLook[] = TREE_SPECS.map((s) => ({ h: s.height, tint: [1, 1, 1] }))

/** The looks each kind of plant may wear; kinds not listed keep their built shapes. */
export const KIND_LOOKS: Record<number, readonly number[]> = {
  [T_PINE]: [0, 1, 2],
  [T_SNOWPINE]: [3, 4, 5],
  [T_OAK]: [6, 7, 22],
  [T_BIRCH]: [8],
  [T_MAPLE]: [9, 10],
  [T_GOLD]: [11, 23],
  [T_BLOSSOM]: [12, 13],
  [T_ACACIA]: [14],
  [T_JUNGLE]: [15],
  [T_UNDER]: [16],
  [T_BUSH]: [17, 18],
  [T_DRYBUSH]: [19, 20],
}

/** A dead tree in the desert is a quiver tree; in the snow it keeps its built shape. */
export const DESERT_DEAD = 21

/** Bytes per card corner: base position (3 x f32), corner x, corner y, look, yaw (4 x u8), tint rgb, scale (4 x u8), rank, dy (0.25 m from 128), plant class, spare (4 x u8). */
export const IMP_STRIDE = 24
