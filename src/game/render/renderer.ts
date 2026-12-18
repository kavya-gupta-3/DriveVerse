/**
 * Draws the world: WebGL 1, forward shading straight to the back buffer.
 *
 * A frame runs:
 *   1. the light: computeEnv() for the time of day; the sun or moon, sky,
 *      fog and exposure become uniforms shared by every program;
 *   2. the shadow map (Medium and High): one directional depth map fitted
 *      round the ground in front of the camera, snapped to whole texels so it
 *      does not swim; structures and plants cast into it (cars slot in at
 *      castCars);
 *   3. the opaque world, tile by tile from near to far, one program at a
 *      time: terrain, roads, structures, plants (cars slot in at drawCars);
 *   4. the sky, at the far plane, only where nothing was drawn;
 *   5. water, blended over the lake beds (particles and glows slot in at
 *      drawEffects).
 *
 * The world is endless, so it is drawn relative to the camera: each tile's
 * corner minus the eye is worked out in doubles on the CPU and handed to the
 * vertex shader, and the view matrix holds rotation only. Texture phases
 * that must line up across tiles are wrapped on the CPU per tile.
 *
 * Nothing in render() allocates: matrices, plane lists, the sort and every
 * uniform value live in arrays made once.
 */
import { CHUNK } from '../engine/consts'
import type { ChunkData } from '../engine/chunk'
import { HZ_STEP, type HorizonData } from '../engine/horizon'
import { celestial, computeEnv, newEnv } from '../engine/env'
import { QUALITY, type Env, type FrameView, type WorldRenderer } from '../engine/types'
import {
  AttrState, bindMesh, boxVisible, createContext, createMesh, deleteMesh, frustumPlanes, mul4, perspective, program, unbindMesh, viewFromBasis,
  type GLX, type Layout, type Mesh, type Prog,
} from './gl'
import { NLOOK, worldShaders, type ShaderOptions } from './shaders'
import { TREE_RANGE, TreeSystem, type TileTrees } from './trees'
import { createNoiseTexture, createShadowTarget, deleteShadowTarget, type ShadowTarget } from './textures'
import { loadWorldPack, WorldTex } from './worldtex'

/* ---------------------------------------------------------------------- */
/* Vertex layouts (see chunk.ts and mesh.ts)                              */
/* ---------------------------------------------------------------------- */

const FLOAT = 0x1406
const BYTE = 0x1400
const UBYTE = 0x1401

const L_TERRAIN: Layout = {
  stride: 36,
  attrs: [
    { size: 3, type: FLOAT, norm: false, offset: 0 },
    { size: 4, type: BYTE, norm: false, offset: 12 },
    { size: 4, type: UBYTE, norm: true, offset: 16 },
    // What the next coarser level shows here (chunk.ts T_STRIDE).
    { size: 1, type: FLOAT, norm: false, offset: 20 },
    { size: 4, type: BYTE, norm: false, offset: 24 },
    { size: 4, type: UBYTE, norm: true, offset: 28 },
    { size: 4, type: UBYTE, norm: true, offset: 32 },
  ],
}
const L_ROAD: Layout = {
  stride: 36,
  attrs: [
    { size: 3, type: FLOAT, norm: false, offset: 0 },
    { size: 2, type: FLOAT, norm: false, offset: 12 },
    { size: 2, type: FLOAT, norm: false, offset: 20 },
    { size: 4, type: BYTE, norm: false, offset: 28 },
    { size: 4, type: UBYTE, norm: false, offset: 32 },
  ],
}
const L_STRUCT: Layout = {
  stride: 28,
  attrs: [
    { size: 3, type: FLOAT, norm: false, offset: 0 },
    { size: 2, type: FLOAT, norm: false, offset: 12 },
    { size: 4, type: BYTE, norm: false, offset: 20 },
    { size: 4, type: UBYTE, norm: true, offset: 24 },
  ],
}
const L_VEG: Layout = {
  stride: 28,
  attrs: [
    { size: 3, type: FLOAT, norm: false, offset: 0 },
    { size: 4, type: BYTE, norm: false, offset: 20 },
    { size: 4, type: UBYTE, norm: true, offset: 24 },
  ],
}
const L_WATER: Layout = { stride: 12, attrs: [{ size: 3, type: FLOAT, norm: false, offset: 0 }] }
/** Impostor cards (engine/impostors.ts IMP_STRIDE): foot, corner / look / yaw, tint / scale, rank / dy / class. */
const L_IMP: Layout = {
  stride: 24,
  attrs: [
    { size: 3, type: FLOAT, norm: false, offset: 0 },
    { size: 4, type: UBYTE, norm: false, offset: 12 },
    { size: 4, type: UBYTE, norm: true, offset: 16 },
    { size: 4, type: UBYTE, norm: false, offset: 20 },
  ],
}
/** Seconds a tile takes to dissolve from one detail level's buildings and built plants into the next one's. */
const XFADE = 0.5
/** Metres over which a tile's ground blends into the next coarser level, at the outer edge of its range. */
const MORPH_BAND = 64
const L_SKY: Layout = { stride: 8, attrs: [{ size: 2, type: FLOAT, norm: false, offset: 0 }] }
/** The far land (engine/horizon.ts H_STRIDE): position, normal and kind, colour. */
const L_HORIZON: Layout = {
  stride: 20,
  attrs: [
    { size: 3, type: FLOAT, norm: false, offset: 0 },
    { size: 4, type: BYTE, norm: false, offset: 12 },
    { size: 4, type: UBYTE, norm: true, offset: 16 },
  ],
}
/** Tiles across the loaded-tile mask the far land reads (wider than any quality's loaded square). */
const MASK = 64

/** How far structures, plants and roads may reach outside their tile. */
const OVERHANG = 56
/** Detail-texture periods in metres (terrain): macro, mid, fine. */
const P_MACRO = 173
const P_MID = 23.7
const P_FINE = 4.9
/** Ripple periods (water), metres. */
const P_RIP1 = 17
const P_RIP2X = 6.3
const P_RIP2Z = 5.1
/** How far shadows reach before they fade out, metres. */
const SHADOW_FADE0 = 84
const SHADOW_FADE1 = 104
/** Shadow casters as far as this toward the light (tall towers at a low sun). */
const SHADOW_REACH = 520
/** How far below a caster's foot its shadow is looked for (the ground beside it may be lower), metres. */
const SHADOW_DROP = 30
/**
 * The real textures each layer samples (render/worldtex.ts), bound to units 2.. in this order
 * before the layer is drawn: terrain, roads, structures, plants.
 */
const LAYER_TEX: readonly (readonly [string, 'Forest' | 'Meadow' | 'RS' | 'SG' | 'AP' | 'Brick' | 'PC' | 'TI'])[][] = [
  [['uTxForest', 'Forest'], ['uTxMeadow', 'Meadow'], ['uTxRS', 'RS'], ['uTxSG', 'SG']],
  [['uTxAP', 'AP'], ['uTxSG', 'SG'], ['uTxForest', 'Forest']],
  [['uTxBrick', 'Brick'], ['uTxPC', 'PC'], ['uTxTI', 'TI'], ['uTxAP', 'AP'], ['uTxForest', 'Forest']],
]

class GpuTile {
  cx: number
  cz: number
  lod: number
  terrain: Mesh | null = null
  road: Mesh | null = null
  struct: Mesh | null = null
  veg: Mesh | null = null
  /** The built shapes of the plants that have impostors, and their cards (the wild trees first, `impTrees` of them). */
  vegI: Mesh | null = null
  imp: Mesh | null = null
  impTrees = 0
  impRanks: Uint16Array | null = null
  /** Dissolving from the build it replaced (whose meshes, if any, are prevStruct/prevVeg). */
  fading = false
  /** The build this one replaced, still dissolving: its buildings and built plants, and when it began to go. */
  prevStruct: Mesh | null = null
  prevVeg: Mesh | null = null
  fadeT0 = 0
  /** The same plants as 3D trees: the tile's list, and its instance buffer once drawn. */
  treeData: Float32Array
  trees: TileTrees | null = null
  water: Mesh | null = null
  minY: number
  maxY: number
  /** Street-lamp bulbs and signal heads, world positions, for glows drawn later. */
  lamps: Float32Array
  signals: Float32Array
  /** Cars parked at the kerb: x, y, z, yaw, seed (5 each). */
  parked: Float32Array
  /** Elevated metro stretches: axis, fixed, from, to, rail height (5 each). */
  rails: Float32Array
  /** Detail-texture phases, wrapped: macro.xy, mid.xy, fine.xy. */
  tex = new Float32Array(6)
  /** Ripple base phases, wrapped: layer 1 xy, layer 2 xy. */
  rip = new Float32Array(4)
  /** The corner wrapped to a few hundred metres, for per-tree wind phases. */
  windX: number
  windZ: number
  /** Distance from the eye to the tile's middle this frame, for sorting. */
  dist = 0

  constructor(d: ChunkData) {
    this.cx = d.cx
    this.cz = d.cz
    this.lod = d.lod
    this.minY = d.minY
    this.maxY = d.maxY
    this.lamps = d.lamps
    this.signals = d.signals
    this.parked = d.parked
    this.rails = d.rails
    this.treeData = d.trees
    this.impTrees = d.impTrees ?? 0
    this.impRanks = d.impRanks ?? null
    const ox = d.cx * CHUNK
    const oz = d.cz * CHUNK
    const fr = (x: number): number => x - Math.floor(x)
    this.tex[0] = fr(ox / P_MACRO)
    this.tex[1] = fr(oz / P_MACRO)
    this.tex[2] = fr(ox / P_MID)
    this.tex[3] = fr(oz / P_MID)
    this.tex[4] = fr(ox / P_FINE)
    this.tex[5] = fr(oz / P_FINE)
    this.rip[0] = fr(ox / P_RIP1)
    this.rip[1] = fr(oz / P_RIP1)
    this.rip[2] = fr(ox / P_RIP2X)
    this.rip[3] = fr(oz / P_RIP2Z)
    this.windX = ((ox % 896) + 896) % 896
    this.windZ = ((oz % 896) + 896) % 896
  }
}

function tileKey(cx: number, cz: number): number {
  return (cx + 32768) * 65536 + (cz + 32768)
}

function fract(x: number): number {
  return x - Math.floor(x)
}

function smoothstep(e0: number, e1: number, x: number): number {
  let t = (x - e0) / (e1 - e0)
  t = t < 0 ? 0 : t > 1 ? 1 : t
  return t * t * (3 - 2 * t)
}

interface Programs {
  terrain: Prog | null
  road: Prog | null
  struct: Prog | null
  veg: Prog | null
  water: Prog | null
  sky: Prog | null
  depth: Prog | null
  depthVeg: Prog | null
  imp: Prog | null
  depthImp: Prog | null
  tree: Prog | null
  depthTree: Prog | null
  treeAtlas: Prog | null
  horizon: Prog | null
}

/**
 * Per-frame values every world program reads, kept public so later passes
 * (cars, effects) can light, fog and place their own geometry the same way.
 */
export interface FrameState {
  /** Projection × rotation-only view: takes eye-relative world positions. */
  viewProj: Float32Array
  /** The light's clip matrix for the shadow pass (eye-relative positions in). */
  lightVP: Float32Array
  /** Eye-relative position to shadow-map coordinates 0..1. */
  shadowMat: Float32Array
  /** True when the shadow map holds this frame's shadows. */
  shadowed: boolean
  eye: Float64Array
  env: Env
}

export class Renderer implements WorldRenderer {
  lost = false
  draws = 0
  tris = 0
  /** Shader compile and link messages; empty when every program built cleanly. */
  readonly logs: string[] = []
  readonly frame: FrameState

  private canvas: HTMLCanvasElement
  protected x: GLX
  protected gl: WebGLRenderingContext
  protected q = 0
  protected shOpt: ShaderOptions = { deriv: false, shadow: 0, quality: 0 }
  private P: Programs = { terrain: null, road: null, struct: null, veg: null, water: null, sky: null, depth: null, depthVeg: null, imp: null, depthImp: null, tree: null, depthTree: null, treeAtlas: null, horizon: null }
  /** The 3D trees and their impostor atlas, once the leaves have loaded. */
  private treeSys: TreeSystem | null = null
  /** Where 3D trees hand over to impostor cards: start (m), 1 / the band's width. */
  private readonly fade = new Float32Array([-1, 1e5])
  /** The player's car from the eye (x, z) and whether trees in between give way (w), so a tree never hides the car. */
  private readonly see = new Float32Array(4)
  /** Seconds since start (for the detail-level crossfades). */
  private lodClock = 0
  private lastNow = 0
  /** The car from the eye (x, z): the detail levels are chosen and blended by distance from it. */
  private readonly carRel = new Float32Array(2)
  /** Per detail level, where its ground starts blending into the next (Chebyshev metres from the car) and 1 / the band. */
  private readonly bands = new Float32Array([1e9, 0, 1e9, 0, 1e9, 0, 1e9, 0])
  /** The far land: its mesh, its centre in the world, and the mask of loaded tiles it gives way to. */
  private hz: Mesh | null = null
  private hzX = 0
  private hzZ = 0
  private mask: WebGLTexture | null = null
  private readonly maskPx = new Uint8Array(MASK * MASK)
  private maskCx = 1e9
  private maskCz = 1e9
  private maskDirty = true
  /** Plant density with distance (IMP_VS uDens, uDens2). */
  private readonly dens = new Float32Array([400, 1200, 0.3, 0])
  private readonly dens2 = new Float32Array([110, 160, 220, 270])
  private treeR1 = 0
  /** The impostor looks as uniforms (see shaders.ts IMP_VS), filled when the atlas arrives. */
  private readonly impA = new Float32Array(NLOOK * 4)
  private readonly impB = new Float32Array(NLOOK * 4)
  private readonly impC = new Float32Array(NLOOK * 4)
  private readonly face = new Float32Array(4)
  private noise: WebGLTexture | null
  /** The real ground, road, wall and tree textures, once they have loaded. */
  protected wt: WorldTex | null = null
  private wtLoading = false
  /** Which loads of the world's textures were started (each once: a load that fails is not tried again). */
  private readonly wtTried = { leaf: false, full: false }
  private wtWait: (() => void)[] = []
  private disposed = false
  private shadow: ShadowTarget | null = null
  private sky: Mesh | null
  protected attrs = new AttrState()
  private readonly tiles = new Map<number, GpuTile>()
  private readonly list: GpuTile[] = []
  /** Visible tiles this frame, nearest first, and the casters of the shadow pass. */
  private vis: GpuTile[] = []
  private nVis = 0
  private cast: GpuTile[] = []
  protected nCast = 0

  /* scratch, made once */
  private readonly env: Env = newEnv()
  private readonly sunReal = new Float32Array(3)
  private readonly moon = new Float32Array(3)
  private readonly proj = new Float32Array(16)
  protected readonly view = new Float32Array(16)
  private readonly vp = new Float32Array(16)
  protected readonly planes = new Float32Array(24)
  private readonly lightVP = new Float32Array(16)
  private readonly lightPlanes = new Float32Array(24)
  private readonly shadowMat = new Float32Array(16)
  private readonly eye = new Float64Array(3)
  private readonly u = {
    glowDir: new Float32Array(3),
    glowCol: new Float32Array(3),
    fogP: new Float32Array(4),
    misc: new Float32Array(4),
    /** x wet, y rain, z flash, w unused. */
    weather: new Float32Array(4),
    /** How far the white water of a fall has run, 0..1, wrapping. */
    fallT: 0,
    headPos: new Float32Array(3),
    headDir: new Float32Array(3),
    headCol: new Float32Array(3),
    wind: new Float32Array(4),
    windDir: new Float32Array(4),
    shadowP: new Float32Array(4),
    shadowNrm: new Float32Array(2),
    shadowBias: 0,
    accent: new Float32Array(3),
    cloud: new Float32Array(4),
    cloudLit: new Float32Array(3),
    cloudDark: new Float32Array(3),
    sunDisc: new Float32Array(3),
    moonCol: new Float32Array(3),
    tanH: new Float32Array(2),
    rip: new Float32Array(4),
  }
  private fogEnd = 512
  /** Where the tiles end (the loaded square's half-width), metres: their contents fade out just inside it. */
  private edge = 768
  private readonly edgeU = new Float32Array(2)
  protected width = 1
  protected height = 1

  private readonly onLost = (): void => {
    this.lost = true
  }

  constructor(canvas: HTMLCanvasElement, quality: number) {
    this.canvas = canvas
    this.x = createContext(canvas)
    this.gl = this.x.gl
    canvas.addEventListener('webglcontextlost', this.onLost)
    this.noise = createNoiseTexture(this.x)
    const tri = new Float32Array([-1, -1, 3, -1, -1, 3])
    this.sky = createMesh(this.x, tri, new Uint16Array([0, 1, 2]), L_SKY)
    this.frame = { viewProj: this.vp, lightVP: this.lightVP, shadowMat: this.shadowMat, shadowed: false, eye: this.eye, env: this.env }
    this.width = canvas.width || 1
    this.height = canvas.height || 1
    this.setQuality(quality)
  }

  /* ==================================================================== */
  /* Setup                                                                */
  /* ==================================================================== */

  resize(cssW: number, cssH: number, dpr: number): void {
    const w = Math.max(1, Math.round(cssW * dpr))
    const h = Math.max(1, Math.round(cssH * dpr))
    if (this.canvas.width !== w) this.canvas.width = w
    if (this.canvas.height !== h) this.canvas.height = h
    this.width = w
    this.height = h
  }

  setQuality(q: number): void {
    const qi = Math.max(0, Math.min(QUALITY.length - 1, q | 0))
    this.q = qi
    const spec = QUALITY[qi]
    this.edge = spec.radius * CHUNK
    this.fogFor()
    // Each level blends into the next over the last MORPH_BAND metres of its range; the coarsest never does.
    for (let L = 0; L < 3; L++) {
      this.bands[L * 2] = spec.lodD[L] - MORPH_BAND
      this.bands[L * 2 + 1] = 1 / MORPH_BAND
    }
    this.bands[6] = 1e9
    this.bands[7] = 0
    // Wild trees all stand out to a third of the loaded world, thinning to a share of them by its edge; small plants
    // and a town's plants fade well inside the ranges of the two finest levels, the only ones that carry them.
    const edge = spec.radius * CHUNK
    this.dens[0] = Math.max(spec.lodD[0] + 60, edge * 0.33)
    this.dens[1] = edge
    this.dens[2] = spec.treeFar
    this.dens2[0] = Math.min(110, spec.lodD[1] - 150)
    this.dens2[1] = Math.min(160, spec.lodD[1] - 100)
    this.dens2[2] = spec.lodD[1] - 110
    this.dens2[3] = spec.lodD[1] - 60
    this.edgeU[0] = this.edge - 190
    this.edgeU[1] = 1 / 130
    if (this.lost) return
    // The shadow map, if this level wants one and the device can make one.
    const want = Math.min(spec.shadow, (this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE) as number) || 2048)
    if (!this.shadow || this.shadow.size !== want) {
      deleteShadowTarget(this.x, this.shadow)
      this.shadow = want > 0 ? createShadowTarget(this.x, want) : null
      if (!this.shadow && want > 2048) this.shadow = createShadowTarget(this.x, 2048)
    }
    const shadowTaps = this.shadow ? (qi >= 2 ? 2 : 1) : 0
    // The real textures from Medium up: fetched the first time they are wanted, then the programs are built again.
    // Low takes only the leaves, so its trees are the same 3D trees and photographs of them as everywhere else.
    this.loadWorld(qi < 1)
    const tex = this.wt && this.wt.complete && qi >= 1 ? Math.min(qi, 3) : 0
    // Trees and bushes as 3D trees near the eye and impostors further off, once the leaves are here (until then,
    // or where the leaves cannot be had, the built shapes).
    const imp = !!this.wt && this.wt.tex.has('Leaf')
    const opt: ShaderOptions = { deriv: this.x.deriv, shadow: shadowTaps, quality: qi, tex, imp }
    const same = this.P.terrain && opt.deriv === this.shOpt.deriv && opt.shadow === this.shOpt.shadow && opt.quality === this.shOpt.quality && opt.tex === this.shOpt.tex && opt.imp === this.shOpt.imp
    if (same) return
    this.shOpt = opt
    this.buildPrograms()
    this.readyTrees(qi)
  }

  /** The tree templates and their impostor atlas, at the cell size this quality wants. */
  private readyTrees(qi: number): void {
    const R = TREE_RANGE[Math.min(qi, TREE_RANGE.length - 1)]
    const leaf = this.wt?.tex.get('Leaf')
    if (!this.shOpt.imp || !leaf || !this.P.treeAtlas) {
      this.fade[0] = -1
      this.fade[1] = 1e5
      return
    }
    if (!this.treeSys) this.treeSys = new TreeSystem(this.x)
    if (this.treeSys.atlasWant !== R.cell) {
      if (!this.treeSys.buildAtlas(this.P.treeAtlas, leaf, this.noise, R.cell, this.attrs)) this.logs.push('tree atlas: could not be built')
      this.impA.set(this.treeSys.impA)
      this.impB.set(this.treeSys.impB)
      this.impC.set(this.treeSys.impC)
      this.gl.viewport(0, 0, this.gl.drawingBufferWidth, this.gl.drawingBufferHeight)
    }
    // Without instancing (or a tree program) the cards stand everywhere.
    const live = !!this.x.inst && !!this.P.tree && !!this.treeSys.atlas
    this.treeR1 = live ? R.r1 : 0
    this.fade[0] = live ? R.r0 : -1
    this.fade[1] = live ? 1 / (R.r1 - R.r0) : 1e5
  }

  /** Starts loading the world's textures (once); when they are on the GPU the shaders that use them are built. */
  private loadWorld(leafOnly: boolean): void {
    // Done when what is there serves (the leaves alone serve Low; Medium and up want everything).
    if ((this.wt && (leafOnly || this.wt.complete)) || this.wtLoading || this.lost || this.disposed) return
    if (this.wtTried.full || (leafOnly && this.wtTried.leaf)) return
    this.wtTried[leafOnly ? 'leaf' : 'full'] = true
    this.wtLoading = true
    void loadWorldPack()
      .then(async (buf) => {
        if (!buf || this.lost || this.disposed) return
        const wt = await WorldTex.create(this.x, buf, this.q < 2, leafOnly)
        if (!wt) return
        if (this.lost || this.disposed) {
          wt.dispose()
          return
        }
        // Moving up from Low: the full set replaces the leaves alone.
        const old = this.wt
        this.wt = wt
        this.setQuality(this.q)
        if (old && old !== wt) old.dispose()
      })
      .catch((e: unknown) => {
        this.logs.push(`world textures: ${(e as Error).message}`)
      })
      .finally(() => {
        this.wtLoading = false
        for (const f of this.wtWait.splice(0)) f()
      })
  }

  /** Settles when the world's textures have loaded or failed to (tests and tools wait on it). */
  whenTextures(): Promise<void> {
    if ((this.wt && (this.q < 1 || this.wt.complete)) || !this.wtLoading) return Promise.resolve()
    return new Promise((res) => this.wtWait.push(res))
  }

  /** True once the real textures are in use. */
  get texReady(): boolean {
    return !!this.shOpt.tex
  }

  /** Binds the real textures a layer's program samples, to units 2 and up. */
  private bindLayerTex(p: Prog, layer: number): void {
    const wt = this.wt
    if (!wt || !this.shOpt.tex) return
    const list = LAYER_TEX[layer]
    if (!list) return
    const gl = this.gl
    for (let i = 0; i < list.length; i++) {
      const loc = p.u[list[i][0]]
      const t = wt.tex.get(list[i][1])
      if (!loc || !t) continue
      gl.activeTexture(gl.TEXTURE2 + i)
      gl.bindTexture(gl.TEXTURE_2D, t)
      gl.uniform1i(loc, 2 + i)
    }
    gl.activeTexture(gl.TEXTURE0)
  }

  private buildPrograms(): void {
    const gl = this.gl
    const P = this.P
    for (const k of Object.keys(P) as (keyof Programs)[]) {
      const p = P[k]
      if (p) gl.deleteProgram(p.p)
      P[k] = null
    }
    const src = worldShaders(this.shOpt)
    P.terrain = program(gl, 'terrain', src.terrain.vs, src.terrain.fs, src.terrain.attribs, this.logs)
    P.road = program(gl, 'road', src.road.vs, src.road.fs, src.road.attribs, this.logs)
    P.struct = program(gl, 'struct', src.struct.vs, src.struct.fs, src.struct.attribs, this.logs)
    P.veg = program(gl, 'veg', src.veg.vs, src.veg.fs, src.veg.attribs, this.logs)
    P.water = program(gl, 'water', src.water.vs, src.water.fs, src.water.attribs, this.logs)
    P.sky = program(gl, 'sky', src.sky.vs, src.sky.fs, src.sky.attribs, this.logs)
    P.horizon = program(gl, 'horizon', src.horizon.vs, src.horizon.fs, src.horizon.attribs, this.logs)
    this.fogFor()
    if (this.shOpt.imp) {
      P.imp = program(gl, 'imp', src.imp.vs, src.imp.fs, src.imp.attribs, this.logs)
      P.treeAtlas = program(gl, 'treeAtlas', src.treeAtlas.vs, src.treeAtlas.fs, src.treeAtlas.attribs, this.logs)
      if (this.x.inst) P.tree = program(gl, 'tree', src.tree.vs, src.tree.fs, src.tree.attribs, this.logs)
    }
    if (this.shadow) {
      P.depth = program(gl, 'depth', src.depth.vs, src.depth.fs, src.depth.attribs, this.logs)
      P.depthVeg = program(gl, 'depthVeg', src.depthVeg.vs, src.depthVeg.fs, src.depthVeg.attribs, this.logs)
      if (this.shOpt.imp) {
        P.depthImp = program(gl, 'depthImp', src.depthImp.vs, src.depthImp.fs, src.depthImp.attribs, this.logs)
        if (this.x.inst) P.depthTree = program(gl, 'depthTree', src.depthTree.vs, src.depthTree.fs, src.depthTree.attribs, this.logs)
      }
    }
  }

  /* ==================================================================== */
  /* Tiles                                                                */
  /* ==================================================================== */

  /** Trees and bushes are drawn as impostor cards: their built shapes are not needed. */
  get cards(): boolean {
    return !!this.shOpt.imp && !!this.P.imp
  }

  setHorizon(h: HorizonData): void {
    if (this.lost) return
    deleteMesh(this.x, this.hz)
    this.hz = createMesh(this.x, h.vtx, h.idx, L_HORIZON)
    unbindMesh(this.x)
    this.hzX = h.x
    this.hzZ = h.z
    this.fogFor()
  }

  clearHorizon(): void {
    if (!this.lost) deleteMesh(this.x, this.hz)
    this.hz = null
    this.fogFor()
  }

  /**
   * Where the fog closes: at the far land's reach while there is far land (less the most it can lag behind the car
   * before it is built round a new centre), else at the edge of the loaded tiles, which it must then hide.
   */
  private fogFor(): void {
    const spec = QUALITY[this.q]
    this.fogEnd = this.hz && this.P.horizon ? (spec.horizon - HZ_STEP - CHUNK) * 0.95 : spec.radius * CHUNK
  }

  addChunk(d: ChunkData): void {
    if (this.lost) return
    const x = this.x
    const t = new GpuTile(d)
    this.maskDirty = true
    t.terrain = createMesh(x, d.terrain.vtx, d.terrain.idx, L_TERRAIN)
    if (d.road) t.road = createMesh(x, d.road.vtx, d.road.idx, L_ROAD)
    if (d.struct) t.struct = createMesh(x, d.struct.vtx, d.struct.idx, L_STRUCT)
    if (d.veg) t.veg = createMesh(x, d.veg.vtx, d.veg.idx, L_VEG)
    // The built shapes of card plants only until the cards can be drawn.
    if (d.vegI && !this.cards) t.vegI = createMesh(x, d.vegI.vtx, d.vegI.idx, L_VEG)
    if (d.imp) t.imp = createMesh(x, d.imp.vtx, d.imp.idx, L_IMP)
    if (d.water) t.water = createMesh(x, d.water.vtx, d.water.idx, L_WATER)
    unbindMesh(x)
    const key = tileKey(d.cx, d.cz)
    const old = this.tiles.get(key)
    // Swap in place: the new detail level is drawn from the next frame on,
    // with no frame in which the tile is missing.
    if (old) {
      const i = this.list.indexOf(old)
      if (i >= 0) this.list[i] = t
      // Its buildings and built plants dissolve into the new build's (the ground blends by itself, see MORPH_BAND).
      if (old.lod !== t.lod && (old.struct || old.veg || t.struct || t.veg)) {
        t.prevStruct = old.struct
        t.prevVeg = old.veg
        t.fadeT0 = this.lodClock
        t.fading = true
        old.struct = null
        old.veg = null
      }
      this.freeTile(old)
    } else {
      this.list.push(t)
      if (this.vis.length < this.list.length) {
        this.vis.push(t)
        this.cast.push(t)
      }
    }
    this.tiles.set(key, t)
  }

  dropChunk(cx: number, cz: number): void {
    const key = tileKey(cx, cz)
    const t = this.tiles.get(key)
    if (!t) return
    this.maskDirty = true
    this.tiles.delete(key)
    const i = this.list.indexOf(t)
    if (i >= 0) {
      this.list[i] = this.list[this.list.length - 1]
      this.list.pop()
    }
    this.freeTile(t)
  }

  chunkLod(cx: number, cz: number): number {
    const t = this.tiles.get(tileKey(cx, cz))
    return t ? t.lod : -1
  }

  private freeTile(t: GpuTile): void {
    if (this.lost) return
    deleteMesh(this.x, t.terrain)
    deleteMesh(this.x, t.road)
    deleteMesh(this.x, t.struct)
    deleteMesh(this.x, t.veg)
    deleteMesh(this.x, t.vegI)
    deleteMesh(this.x, t.imp)
    t.trees = null
    deleteMesh(this.x, t.water)
    deleteMesh(this.x, t.prevStruct)
    deleteMesh(this.x, t.prevVeg)
    t.terrain = t.road = t.struct = t.veg = t.vegI = t.imp = t.water = null
    t.prevStruct = t.prevVeg = null
  }

  /** Every loaded tile, for passes that draw per-tile extras (lamp glows, signals). */
  get loadedTiles(): readonly GpuTile[] {
    return this.list
  }

  /* ==================================================================== */
  /* Vehicles and effects (the cars and particles are drawn by a later    */
  /* pass; these keep the contract working until then)                    */
  /* ==================================================================== */

  prepareCar(_type: number): void {}

  emit(_kind: number, _x: number, _y: number, _z: number, _vx: number, _vy: number, _vz: number, _size: number, _mat: number): void {}

  skid(_wheel: number, _x: number, _y: number, _z: number, _strength: number, _width: number): void {}

  clearEffects(): void {}

  /** Cars into the shadow map (light clip matrix in frame.lightVP). */
  protected castCars(_v: FrameView): void {}

  /** Cars among the opaque world, before the sky. */
  protected drawCars(_v: FrameView): void {}

  /** Blended extras after the water: particles, skid marks, lamp glows. */
  protected drawEffects(_v: FrameView): void {}

  /** Whatever sits in front of the whole world, drawn last with depth writes on: the driver's cabin. */
  protected drawOverlay(_v: FrameView): void {}

  /* ==================================================================== */
  /* The frame                                                            */
  /* ==================================================================== */

  render(v: FrameView): void {
    if (this.lost) return
    const gl = this.gl
    if (gl.isContextLost()) {
      this.lost = true
      return
    }
    this.draws = 0
    this.tris = 0
    this.eye[0] = v.eye[0]
    this.eye[1] = v.eye[1]
    this.eye[2] = v.eye[2]
    const pc = v.player
    this.see[0] = pc ? pc.rpos[0] - v.eye[0] : 0
    this.see[1] = pc ? pc.rpos[2] - v.eye[2] : 0
    this.carRel[0] = this.see[0]
    this.carRel[1] = this.see[1]
    const now = performance.now() / 1000
    this.lodClock += this.lastNow > 0 ? Math.min(0.1, Math.max(0, now - this.lastNow)) : 0
    this.lastNow = now
    this.see[3] = pc && !v.cockpit && !v.calm ? 1 : 0
    this.setupLight(v)
    this.setupCamera(v)
    this.cullMain()

    const sh = this.shadow
    const sunOn = !!sh && !!this.P.depth && this.env.sunDir[1] > 0.07
    // The light's box first: the trees picked for the sun's pass are only those that can shadow something in view.
    if (sh && sunOn) this.fitShadow(v, sh.size)
    this.pickTrees(sunOn)
    this.frame.shadowed = false
    if (sh && sunOn) {
      this.drawShadow(v, sh)
      this.frame.shadowed = true
    }
    const u = this.u
    if (this.frame.shadowed) {
      u.shadowP[2] = SHADOW_FADE0
      u.shadowP[3] = SHADOW_FADE1
    } else {
      // Fade starts below zero: every fragment is lit, whatever the map holds.
      u.shadowP[2] = -2
      u.shadowP[3] = -1
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, this.width, this.height)
    gl.colorMask(true, true, true, true)
    const fc = this.env.fog
    gl.clearColor(Math.sqrt(fc[0]), Math.sqrt(fc[1]), Math.sqrt(fc[2]), 1)
    gl.depthMask(true)
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT)
    gl.enable(gl.DEPTH_TEST)
    gl.depthFunc(gl.LESS)
    gl.disable(gl.BLEND)
    gl.activeTexture(gl.TEXTURE0)
    gl.bindTexture(gl.TEXTURE_2D, this.noise)
    gl.activeTexture(gl.TEXTURE1)
    gl.bindTexture(gl.TEXTURE_2D, sh ? sh.depth : null)
    gl.activeTexture(gl.TEXTURE0)

    // Opaque world, near to far, one program at a time.
    gl.disable(gl.CULL_FACE)
    this.drawLayer(this.P.terrain, 0)
    gl.enable(gl.CULL_FACE)
    gl.cullFace(gl.BACK)
    // Roads lie a hair above the ground they are cut into; pull them forward.
    gl.enable(gl.POLYGON_OFFSET_FILL)
    gl.polygonOffset(-1, -2)
    this.drawLayer(this.P.road, 1)
    gl.disable(gl.POLYGON_OFFSET_FILL)
    this.drawLayer(this.P.struct, 2)
    this.drawLayer(this.P.veg, 3)
    // Trees and bushes: as impostor cards (both sides, no culling) or, without them, as built shapes.
    if (this.P.imp) {
      gl.disable(gl.CULL_FACE)
      this.drawLayer(this.P.imp, 6)
      this.drawTrees(this.P.tree, false)
      gl.enable(gl.CULL_FACE)
    } else this.drawLayer(this.P.veg, 5)
    this.drawCars(v)

    // The far land beyond the tiles, then the sky behind everything.
    gl.disable(gl.CULL_FACE)
    this.drawHorizon()
    this.drawSky(v)

    // Water, blended, depth-tested but not written.
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA)
    gl.depthMask(false)
    this.drawLayer(this.P.water, 4)
    this.drawEffects(v)
    gl.depthMask(true)
    gl.disable(gl.BLEND)
    this.drawOverlay(v)
    unbindMesh(this.x)
  }

  /**
   * What the weather does to the light: cloud dims the sun and turns the
   * light flat and grey, rain darkens it further, a lightning flash lights
   * everything for a moment.
   */
  private weatherLight(wv: FrameView['weather']): void {
    const env = this.env
    const c = wv.cloud
    if (c < 0.01 && wv.flash < 0.01 && wv.fog < 0.01) return
    const grey = (a: Float32Array, keep: number, scale: number): void => {
      const l = 0.3 * a[0] + 0.59 * a[1] + 0.11 * a[2]
      for (let k = 0; k < 3; k++) a[k] = (a[k] * keep + l * (1 - keep)) * scale
    }
    const sunL = 0.3 * env.sunColor[0] + 0.59 * env.sunColor[1] + 0.11 * env.sunColor[2]
    // Under a full cloud the day is dull; under rain, gloomy.
    const dim = 1 - 0.22 * c - 0.3 * wv.rain
    // The sun's light goes into the cloud, and some of it comes out of the whole sky.
    for (let k = 0; k < 3; k++) env.sunColor[k] *= 1 - 0.88 * c
    grey(env.ambSky, 1 - 0.75 * c, dim)
    for (let k = 0; k < 3; k++) env.ambSky[k] += sunL * 0.08 * c * dim
    grey(env.ambGround, 1 - 0.6 * c, dim)
    const sky = 1 - 0.3 * c - 0.28 * wv.rain
    grey(env.zenith, 1 - 0.8 * c, sky)
    grey(env.horizon, 1 - 0.75 * c, sky + 0.06)
    grey(env.fog, 1 - 0.75 * c, sky + 0.06)
    // Thick fog: the sky itself turns the fog's pale grey, so the world fades into it and not into blue.
    const f = wv.fog * wv.fog
    if (f > 0.001) {
      const g = (0.3 * env.horizon[0] + 0.59 * env.horizon[1] + 0.11 * env.horizon[2]) * 1.04
      for (let k = 0; k < 3; k++) {
        env.zenith[k] += (g - env.zenith[k]) * 0.92 * f
        env.horizon[k] += (g - env.horizon[k]) * 0.92 * f
        env.fog[k] += (g - env.fog[k]) * 0.92 * f
      }
    }
    if (wv.flash > 0.01) {
      const f = wv.flash * (0.35 + 0.65 * env.night)
      for (let k = 0; k < 3; k++) {
        env.ambSky[k] += f * 1.6
        env.zenith[k] += f * 0.9
        env.horizon[k] += f * 0.7
      }
    }
  }

  /** Light, sky, fog and wind for this frame. */
  private setupLight(v: FrameView): void {
    const env = this.env
    const u = this.u
    computeEnv(v.tod, env)
    celestial(v.tod, this.sunReal, this.moon)
    const h = this.sunReal[1]
    const wv = v.weather
    this.weatherLight(wv)

    // The glow round the sun (or, at night, a faint one round the moon).
    if (h > -0.2) {
      const air = 1 / (Math.max(h, 0) * 0.95 + 0.05)
      const k = 0.55 * smoothstep(-0.2, 0.0, h) * (0.3 + 0.7 * (1 - smoothstep(0.0, 0.5, h)))
      u.glowDir.set(this.sunReal)
      u.glowCol[0] = k * Math.exp(-0.032 * air) * 1.2
      u.glowCol[1] = k * Math.exp(-0.072 * air)
      u.glowCol[2] = k * Math.exp(-0.165 * air) * 0.85
      u.sunDisc[0] = 42 * Math.exp(-0.032 * air)
      u.sunDisc[1] = 42 * Math.exp(-0.072 * air)
      u.sunDisc[2] = 42 * Math.exp(-0.165 * air)
    } else {
      u.glowDir.set(this.moon)
      u.glowCol[0] = 0.006
      u.glowCol[1] = 0.008
      u.glowCol[2] = 0.012
      u.sunDisc.fill(0)
    }
    // Behind cloud (and in a thick fog) the sun's disc and glow, the moon and the stars fade away.
    const clear = (1 - 0.96 * wv.cloud) * (1 - 0.95 * wv.fog * wv.fog)
    for (let k = 0; k < 3; k++) {
      u.glowCol[k] *= clear
      u.sunDisc[k] *= clear * clear
    }
    const mup = smoothstep(-0.05, 0.05, this.moon[1]) * clear
    u.moonCol[0] = 0.95 * mup * (0.35 + 0.65 * env.night)
    u.moonCol[1] = 0.93 * mup * (0.35 + 0.65 * env.night)
    u.moonCol[2] = 0.88 * mup * (0.35 + 0.65 * env.night)

    // Fog: a light haze that grows with distance, then a steep wall that
    // reaches 98.5% at the edge of the loaded world, so it dissolves.
    const E = this.fogEnd
    const a = 0.0003
    const total = 4.2
    // Rain and fog close the distance right down; a real fog (weather Fog, near 1) to a hundred metres or so.
    u.fogP[0] = a * (1 + 9 * wv.fog + 3.5 * wv.rain) + 0.018 * wv.fog * wv.fog * wv.fog
    u.fogP[1] = Math.cbrt(Math.max(0.5, total - E * a)) / E
    u.fogP[2] = env.night
    u.fogP[3] = env.exposure * (v.highContrast ? 1 + 0.35 * env.night : 1)

    // Lit windows: most in the evening, fewer late at night, a few at dawn.
    const t = v.tod
    let share = 0.5
    if (t >= 23 || t < 1) share = 0.5 - 0.3 * fract((t + 1) / 24 * 12)
    if (t >= 1 && t < 5) share = 0.2
    else if (t >= 5 && t < 8) share = 0.3
    u.misc[0] = v.highContrast ? 1 : 0
    u.misc[1] = share
    u.misc[2] = (2 * Math.tan(v.fov / 2)) / Math.max(1, this.height)
    u.misc[3] = t / 24

    // Headlamps: one cone from the front of the player's car, a little down.
    u.headCol.fill(0)
    const p = v.player
    if (p && v.headlights) {
      const q = p.rquat
      const qx = q[0]
      const qy = q[1]
      const qz = q[2]
      const qw = q[3]
      const fx = -2 * (qx * qz + qw * qy)
      const fy = -2 * (qy * qz - qw * qx)
      const fz = -(1 - 2 * (qx * qx + qy * qy))
      const ux = 2 * (qx * qy - qw * qz)
      const uy = 1 - 2 * (qx * qx + qz * qz)
      const uz = 2 * (qy * qz + qw * qx)
      const reach = p.spec.len * 0.5 - 0.2
      u.headPos[0] = p.rpos[0] - this.eye[0] + fx * reach + ux * 0.75
      u.headPos[1] = p.rpos[1] - this.eye[1] + fy * reach + uy * 0.75
      u.headPos[2] = p.rpos[2] - this.eye[2] + fz * reach + uz * 0.75
      let dx = fx - ux * 0.06
      let dy = fy - uy * 0.06
      let dz = fz - uz * 0.06
      const l = Math.hypot(dx, dy, dz) || 1
      dx /= l
      dy /= l
      dz /= l
      u.headDir[0] = dx
      u.headDir[1] = dy
      u.headDir[2] = dz
      const I = 14 * (0.25 + 0.75 * env.night)
      u.headCol[0] = I
      u.headCol[1] = I * 0.95
      u.headCol[2] = I * 0.86
    }

    // Wind: sines of two frequencies, advanced in doubles here so the shader
    // never sees a large time.
    const tm = v.time
    u.fallT = (tm * 0.4) % 1
    u.wind[0] = Math.sin(tm * 1.13)
    u.wind[1] = Math.cos(tm * 1.13)
    u.wind[2] = Math.sin(tm * 2.9)
    u.wind[3] = Math.cos(tm * 2.9)
    const wa = 0.8 + 0.4 * Math.sin(tm * 0.013)
    const gust = v.calm ? 0 : 0.18 + 0.12 * Math.sin(tm * 0.21) * Math.sin(tm * 0.077)
    u.windDir[0] = Math.cos(wa)
    u.windDir[1] = gust
    u.windDir[2] = Math.sin(wa)
    u.windDir[3] = v.calm ? 0 : 0.05

    // Clouds drift with the wind.
    u.cloud[0] = fract(tm * 0.0021 * Math.cos(wa))
    u.cloud[1] = fract(tm * 0.0021 * Math.sin(wa))
    // The more cloud, the lower the threshold: at full cover the sky is one grey roof.
    u.cloud[2] = 0.5 - 0.46 * wv.cloud
    u.weather[0] = wv.wet
    u.weather[1] = wv.rain
    u.weather[2] = wv.flash
    u.cloud[3] = env.night * 0.9 * (1 - wv.cloud) * (1 - wv.fog * wv.fog)
    const sc = env.sunColor
    const as = env.ambSky
    const ag = env.ambGround
    const day = smoothstep(-0.1, 0.1, h)
    u.cloudLit[0] = (sc[0] * 0.3 + as[0] * 1.1) * day + as[0] * 0.8 * (1 - day)
    u.cloudLit[1] = (sc[1] * 0.3 + as[1] * 1.1) * day + as[1] * 0.8 * (1 - day)
    u.cloudLit[2] = (sc[2] * 0.3 + as[2] * 1.1) * day + as[2] * 0.8 * (1 - day)
    u.cloudDark[0] = as[0] * 0.6 + ag[0] * 0.4
    u.cloudDark[1] = as[1] * 0.6 + ag[1] * 0.4
    u.cloudDark[2] = as[2] * 0.6 + ag[2] * 0.4
    // In a thick fog the clouds are lost in it.
    const lost = 0.92 * wv.fog * wv.fog
    for (let k = 0; k < 3; k++) {
      u.cloudLit[k] += (env.horizon[k] - u.cloudLit[k]) * lost
      u.cloudDark[k] += (env.horizon[k] - u.cloudDark[k]) * lost
    }

    // Ripples scroll in two directions.
    u.rip[0] = tm * 0.011
    u.rip[1] = tm * 0.017
    u.rip[2] = -tm * 0.023
    u.rip[3] = tm * 0.019

    u.accent[0] = v.accent[0]
    u.accent[1] = v.accent[1]
    u.accent[2] = v.accent[2]
  }

  private setupCamera(v: FrameView): void {
    const aspect = this.width / this.height
    const far = this.fogEnd * 1.6 + 600
    perspective(this.proj, v.fov, aspect, 0.3, far)
    viewFromBasis(this.view, v.basis)
    mul4(this.vp, this.proj, this.view)
    frustumPlanes(this.planes, this.vp)
    const ty = Math.tan(v.fov / 2)
    this.u.tanH[0] = ty * aspect
    this.u.tanH[1] = ty
  }

  /** Finds the tiles in view and sorts them nearest first. */
  /** Distance at which the fog (as it is this frame, rain and weather included) reaches 98%: nothing past it shows. */
  private fogCut(): number {
    const a = this.u.fogP[0]
    const y = this.u.fogP[1]
    const K = 3.91
    let d = this.fogEnd
    // Newton on a*d + (y*d)^3 = K, which only grows with d.
    for (let i = 0; i < 8; i++) {
      const y3 = y * y * y
      const f = a * d + y3 * d * d * d - K
      const g = a + 3 * y3 * d * d
      if (g <= 0) break
      d = Math.max(50, d - f / g)
    }
    return Math.min(d, this.fogEnd)
  }

  private cullMain(): void {
    const ex = this.eye[0]
    const ey = this.eye[1]
    const ez = this.eye[2]
    const reach = this.fogCut() + 96
    let n = 0
    for (let i = 0; i < this.list.length; i++) {
      const t = this.list[i]
      const x0 = t.cx * CHUNK - ex
      const z0 = t.cz * CHUNK - ez
      // nearest point of the tile, flat
      const nx = x0 > 0 ? x0 : x0 + CHUNK < 0 ? x0 + CHUNK : 0
      const nz = z0 > 0 ? z0 : z0 + CHUNK < 0 ? z0 + CHUNK : 0
      if (nx * nx + nz * nz > reach * reach) continue
      if (!boxVisible(this.planes, x0 - OVERHANG, t.minY - ey, z0 - OVERHANG, x0 + CHUNK + OVERHANG, t.maxY - ey, z0 + CHUNK + OVERHANG)) continue
      const mx = x0 + CHUNK / 2
      const mz = z0 + CHUNK / 2
      t.dist = mx * mx + mz * mz
      // insertion into the sorted list
      let j = n++
      while (j > 0 && this.vis[j - 1].dist > t.dist) {
        this.vis[j] = this.vis[j - 1]
        j--
      }
      this.vis[j] = t
    }
    this.nVis = n
  }

  /* ==================================================================== */
  /* Shadows                                                              */
  /* ==================================================================== */

  /**
   * Whether anything in an eye-relative box, or the shadow it throws, can be in view: the box swept away from the sun
   * down to well below its foot (the ground round it may fall away), as one box against the view frustum. Generous,
   * so no shadow in view is ever lost; a box beside or behind the camera casting away from the view is left out.
   */
  private shadowInView(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): boolean {
    const L = this.env.sunDir
    const drop = (y1 - y0 + SHADOW_DROP) / Math.max(0.05, L[1])
    const dx = -L[0] * drop
    const dz = -L[2] * drop
    return boxVisible(this.planes, dx < 0 ? x0 + dx : x0, y0 - SHADOW_DROP, dz < 0 ? z0 + dz : z0, dx > 0 ? x1 + dx : x1, y1, dz > 0 ? z1 + dz : z1)
  }

  /**
   * Fits the light's orthographic box round the stretch of view the shadows
   * cover: the bounding sphere of the view cone cut off at the fade distance,
   * whose size depends only on the field of view, so turning the camera never
   * changes it; its centre is snapped to whole texels in world space so the
   * edges of shadows stay still as the camera moves.
   */
  private fitShadow(v: FrameView, size: number): void {
    const L = this.env.sunDir
    const b = v.basis
    // light axes
    let rx: number
    let ry: number
    let rz: number
    if (Math.abs(L[1]) < 0.99) {
      rx = L[2]
      ry = 0
      rz = -L[0]
    } else {
      rx = 1
      ry = 0
      rz = 0
    }
    let rl = Math.hypot(rx, ry, rz)
    rx /= rl
    ry /= rl
    rz /= rl
    const ux = L[1] * rz - L[2] * ry
    const uy = L[2] * rx - L[0] * rz
    const uz = L[0] * ry - L[1] * rx
    rl = Math.hypot(ux, uy, uz)
    // sphere round the view cone out to the fade distance
    const D = SHADOW_FADE1
    const ty = Math.tan(v.fov / 2)
    const tx = ty * (this.width / this.height)
    const cosT = 1 / Math.sqrt(1 + tx * tx + ty * ty)
    let c = D / (2 * cosT)
    let r = c
    if (c > D) {
      c = D
      const along = D * cosT
      const lat = D * Math.sqrt(1 - cosT * cosT)
      r = Math.max(c, Math.hypot(along - c, lat))
    }
    r = Math.ceil(r / 8) * 8
    const fx = -b[6]
    const fy = -b[7]
    const fz = -b[8]
    // absolute centre in doubles, then light-space coordinates snapped to texels
    const cwx = this.eye[0] + fx * c
    const cwy = this.eye[1] + fy * c
    const cwz = this.eye[2] + fz * c
    const texel = (2 * r) / size
    const ax = Math.round((rx * cwx + ry * cwy + rz * cwz) / texel) * texel - (rx * this.eye[0] + ry * this.eye[1] + rz * this.eye[2])
    const ay = Math.round(((ux * cwx + uy * cwy + uz * cwz) / rl) / texel) * texel - (ux * this.eye[0] + uy * this.eye[1] + uz * this.eye[2]) / rl
    const az = L[0] * (cwx - this.eye[0]) + L[1] * (cwy - this.eye[1]) + L[2] * (cwz - this.eye[2])
    const zN = SHADOW_REACH
    const zF = r + 40
    const m = this.lightVP
    const ir = 1 / r
    const k = -2 / (zN + zF)
    // column-major: element (row, col) at m[col * 4 + row]
    m[0] = rx * ir
    m[4] = ry * ir
    m[8] = rz * ir
    m[12] = -ax * ir
    m[1] = (ux / rl) * ir
    m[5] = (uy / rl) * ir
    m[9] = (uz / rl) * ir
    m[13] = -ay * ir
    m[2] = L[0] * k
    m[6] = L[1] * k
    m[10] = L[2] * k
    m[14] = (2 * (az + zN)) / (zN + zF) - 1
    m[3] = 0
    m[7] = 0
    m[11] = 0
    m[15] = 1
    const s = this.shadowMat
    for (let col = 0; col < 4; col++) {
      for (let row = 0; row < 3; row++) s[col * 4 + row] = 0.5 * m[col * 4 + row] + 0.5 * m[col * 4 + 3]
      s[col * 4 + 3] = m[col * 4 + 3]
    }
    frustumPlanes(this.lightPlanes, m)
    const u = this.u
    u.shadowP[0] = size
    u.shadowP[1] = 1 / size
    u.shadowNrm[0] = texel * 0.6
    u.shadowNrm[1] = texel * 1.2
    // depth bias of about a texel and a half, in the map's depth units
    u.shadowBias = (texel * 1.5 + 0.03) / (zN + zF)
  }

  private drawShadow(v: FrameView, sh: ShadowTarget): void {
    const gl = this.gl
    gl.bindFramebuffer(gl.FRAMEBUFFER, sh.fbo)
    gl.viewport(0, 0, sh.size, sh.size)
    gl.colorMask(false, false, false, false)
    gl.depthMask(true)
    gl.enable(gl.DEPTH_TEST)
    gl.depthFunc(gl.LESS)
    gl.disable(gl.BLEND)
    gl.disable(gl.CULL_FACE)
    gl.clear(gl.DEPTH_BUFFER_BIT)
    gl.enable(gl.POLYGON_OFFSET_FILL)
    gl.polygonOffset(1.5, 3)
    // casters: tiles whose box touches the light's box
    const ex = this.eye[0]
    const ey = this.eye[1]
    const ez = this.eye[2]
    let n = 0
    for (let i = 0; i < this.list.length; i++) {
      const t = this.list[i]
      if (!t.struct && !t.veg && !t.vegI && !t.imp) continue
      const x0 = t.cx * CHUNK - ex
      const z0 = t.cz * CHUNK - ez
      if (!boxVisible(this.lightPlanes, x0 - OVERHANG, t.minY - ey, z0 - OVERHANG, x0 + CHUNK + OVERHANG, t.maxY - ey, z0 + CHUNK + OVERHANG)) continue
      // Nor a tile beside or behind the view whose shadows cannot reach anything in it.
      if (!this.shadowInView(x0 - OVERHANG, t.minY - ey, z0 - OVERHANG, x0 + CHUNK + OVERHANG, t.maxY - ey, z0 + CHUNK + OVERHANG)) continue
      this.cast[n++] = t
    }
    this.nCast = n
    const P = this.P
    const x = this.x
    if (P.depth) {
      gl.useProgram(P.depth.p)
      gl.uniformMatrix4fv(P.depth.u.uViewProj, false, this.lightVP)
      const lo = P.depth.u.uOff
      for (let i = 0; i < n; i++) {
        const t = this.cast[i]
        if (!t.struct) continue
        gl.uniform3f(lo, t.cx * CHUNK - ex, -ey, t.cz * CHUNK - ez)
        bindMesh(x, t.struct, this.attrs)
        gl.drawElements(gl.TRIANGLES, t.struct.count, t.struct.itype, 0)
        this.draws++
      }
    }
    if (P.depthVeg) {
      const p = P.depthVeg
      gl.useProgram(p.p)
      gl.uniformMatrix4fv(p.u.uViewProj, false, this.lightVP)
      this.setWind(p)
      const built = !P.depthImp
      for (let i = 0; i < n; i++) {
        const t = this.cast[i]
        gl.uniform3f(p.u.uOff, t.cx * CHUNK - ex, -ey, t.cz * CHUNK - ez)
        gl.uniform2f(p.u.uTileW, t.windX, t.windZ)
        for (let j = 0; j < 2; j++) {
          const m = j === 0 ? t.veg : built ? t.vegI : null
          if (!m) continue
          bindMesh(x, m, this.attrs)
          gl.drawElements(gl.TRIANGLES, m.count, m.itype, 0)
          this.draws++
        }
      }
    }
    if (P.depthImp && this.wt) {
      // The cards cast as they are seen from the sun.
      const p = P.depthImp
      gl.useProgram(p.p)
      gl.uniformMatrix4fv(p.u.uViewProj, false, this.lightVP)
      this.setWind(p)
      this.setImpUniforms(p)
      const L = this.env.sunDir
      const hl = Math.hypot(L[0], L[2]) || 1
      this.face[0] = -L[0] / hl
      this.face[1] = 0
      this.face[2] = -L[2] / hl
      this.face[3] = 1
      gl.uniform4fv(p.u.uFace, this.face)
      const tx = this.treeSys?.atlas
      if (tx && p.u.uTxImp) {
        gl.activeTexture(gl.TEXTURE2)
        gl.bindTexture(gl.TEXTURE_2D, tx)
        gl.uniform1i(p.u.uTxImp, 2)
        gl.activeTexture(gl.TEXTURE0)
      }
      for (let i = 0; i < n; i++) {
        const t = this.cast[i]
        if (!t.imp) continue
        gl.uniform3f(p.u.uOff, t.cx * CHUNK - ex, -ey, t.cz * CHUNK - ez)
        gl.uniform2f(p.u.uTileW, t.windX, t.windZ)
        if (p.u.uMorph) gl.uniform2f(p.u.uMorph, this.bands[t.lod * 2], this.bands[t.lod * 2 + 1])
        bindMesh(x, t.imp, this.attrs)
        gl.drawElements(gl.TRIANGLES, t.imp.count, t.imp.itype, 0)
        this.draws++
      }
    }
    // The 3D trees near the eye cast as they are.
    if (P.depthTree) {
      gl.disable(gl.CULL_FACE)
      this.drawTrees(P.depthTree, true)
      gl.enable(gl.CULL_FACE)
    }
    this.castCars(v)
    gl.disable(gl.POLYGON_OFFSET_FILL)
    gl.colorMask(true, true, true, true)
  }

  /* ==================================================================== */
  /* Drawing                                                              */
  /* ==================================================================== */

  /** The impostor look tables, and cards facing the eye. */
  private setImpUniforms(p: Prog): void {
    const gl = this.gl
    const U = p.u
    if (U.uImpA) gl.uniform4fv(U.uImpA, this.impA)
    if (U.uImpB) gl.uniform4fv(U.uImpB, this.impB)
    if (U.uImpC) gl.uniform4fv(U.uImpC, this.impC)
    if (U.uFade) gl.uniform2fv(U.uFade, this.fade)
    if (U.uSee) gl.uniform4fv(U.uSee, this.see)
    if (U.uCar) gl.uniform2fv(U.uCar, this.carRel)
    if (U.uDens) gl.uniform4fv(U.uDens, this.dens)
    if (U.uDens2) gl.uniform4fv(U.uDens2, this.dens2)
    this.face[3] = 0
    if (U.uFace) gl.uniform4fv(U.uFace, this.face)
    const tx = this.treeSys?.atlas
    if (tx && U.uTxImp) {
      gl.activeTexture(gl.TEXTURE2)
      gl.bindTexture(gl.TEXTURE_2D, tx)
      gl.uniform1i(U.uTxImp, 2)
      gl.activeTexture(gl.TEXTURE0)
    }
  }

  /** The tiles' tree lists handed to the tree picker, reused each frame. */
  private readonly treeTiles: (TileTrees | null)[] = []

  /** Picks this frame's 3D trees: those within reach of the eye, in view, and (when the sun casts) for its pass. */
  private pickTrees(sunOn: boolean): void {
    const ts = this.treeSys
    if (!ts || this.treeR1 <= 0 || !this.P.tree) return
    const ex = this.eye[0]
    const ey = this.eye[1]
    const ez = this.eye[2]
    const reach = this.treeR1 + 4
    let n = 0
    for (let i = 0; i < this.list.length; i++) {
      const t = this.list[i]
      if (t.treeData.length === 0) continue
      const x0 = t.cx * CHUNK - ex
      const z0 = t.cz * CHUNK - ez
      const dx = x0 > 0 ? x0 : x0 + CHUNK < 0 ? -(x0 + CHUNK) : 0
      const dz = z0 > 0 ? z0 : z0 + CHUNK < 0 ? -(z0 + CHUNK) : 0
      if (dx * dx + dz * dz > reach * reach) continue
      if (!t.trees) t.trees = ts.tile(t.treeData, t.cx, t.cz, CHUNK)
      this.treeTiles[n++] = t.trees
    }
    const sun = sunOn && !!this.P.depthTree
    ts.select(this.treeTiles, n, ex, ey, ez, this.treeR1, this.planes, sun, this.lightPlanes, this.env.sunDir)
  }

  /** Draws the picked 3D trees: the colour pass, or with `shadow` the sun's depth pass. */
  private drawTrees(p: Prog | null, shadow: boolean): void {
    const ts = this.treeSys
    const leaf = this.wt?.tex.get('Leaf')
    if (!p || !ts || !leaf || this.treeR1 <= 0) return
    const gl = this.gl
    gl.useProgram(p.p)
    if (shadow) {
      gl.uniformMatrix4fv(p.u.uViewProj, false, this.lightVP)
      this.setWind(p)
    } else this.applyFrameUniforms(p)
    if (p.u.uFade) gl.uniform2fv(p.u.uFade, this.fade)
    if (p.u.uSee) gl.uniform4fv(p.u.uSee, this.see)
    // The 3D trees stand on the finest level's tiles.
    if (p.u.uMorph) gl.uniform2f(p.u.uMorph, this.bands[0], this.bands[1])
    if (p.u.uCar) gl.uniform2fv(p.u.uCar, this.carRel)
    gl.activeTexture(gl.TEXTURE2)
    gl.bindTexture(gl.TEXTURE_2D, leaf)
    if (p.u.uTxLeaf) gl.uniform1i(p.u.uTxLeaf, 2)
    gl.activeTexture(gl.TEXTURE0)
    // positions come eye-relative across, absolute up; the wind's phase from the eye's own wrapped place
    gl.uniform3f(p.u.uOff, 0, -this.eye[1], 0)
    if (p.u.uTileW) gl.uniform2f(p.u.uTileW, ((this.eye[0] % 896) + 896) % 896, ((this.eye[2] % 896) + 896) % 896)
    this.draws += ts.draw(this.attrs, shadow)
    if (!shadow) this.tris += ts.tris
  }

  private setWind(p: Prog): void {
    const u = this.u
    const U = p.u
    if (U.uWind) this.gl.uniform4fv(U.uWind, u.wind)
    if (U.uWindDir) this.gl.uniform4fv(U.uWindDir, u.windDir)
  }

  /** Sets every per-frame uniform a world program declares. */
  applyFrameUniforms(p: Prog): void {
    const gl = this.gl
    const U = p.u
    const e = this.env
    const u = this.u
    if (U.uViewProj) gl.uniformMatrix4fv(U.uViewProj, false, this.vp)
    if (U.uShadowMat) gl.uniformMatrix4fv(U.uShadowMat, false, this.shadowMat)
    if (U.uShadowNrm) gl.uniform2fv(U.uShadowNrm, u.shadowNrm)
    if (U.uShadowP) gl.uniform4fv(U.uShadowP, u.shadowP)
    if (U.uShadowBias) gl.uniform1f(U.uShadowBias, u.shadowBias)
    if (U.uShadowTex) gl.uniform1i(U.uShadowTex, 1)
    if (U.uNoise) gl.uniform1i(U.uNoise, 0)
    if (U.uSunDir) gl.uniform3fv(U.uSunDir, e.sunDir)
    if (U.uSunCol) gl.uniform3fv(U.uSunCol, e.sunColor)
    if (U.uAmbSky) gl.uniform3fv(U.uAmbSky, e.ambSky)
    if (U.uAmbGround) gl.uniform3fv(U.uAmbGround, e.ambGround)
    if (U.uZenith) gl.uniform3fv(U.uZenith, e.zenith)
    if (U.uHorizon) gl.uniform3fv(U.uHorizon, e.horizon)
    if (U.uFogCol) gl.uniform3fv(U.uFogCol, e.fog)
    if (U.uGlowDir) gl.uniform3fv(U.uGlowDir, u.glowDir)
    if (U.uGlowCol) gl.uniform3fv(U.uGlowCol, u.glowCol)
    if (U.uFogP) gl.uniform4fv(U.uFogP, u.fogP)
    if (U.uMisc) gl.uniform4fv(U.uMisc, u.misc)
    if (U.uHeadPos) gl.uniform3fv(U.uHeadPos, u.headPos)
    if (U.uHeadDir) gl.uniform3fv(U.uHeadDir, u.headDir)
    if (U.uHeadCol) gl.uniform3fv(U.uHeadCol, u.headCol)
    if (U.uAccent) gl.uniform3fv(U.uAccent, u.accent)
    if (U.uFallT) gl.uniform1f(U.uFallT, u.fallT)
    if (U.uWeather) gl.uniform4fv(U.uWeather, u.weather)
    if (U.uCar) gl.uniform2fv(U.uCar, this.carRel)
    if (U.uDens) gl.uniform4fv(U.uDens, this.dens)
    if (U.uDens2) gl.uniform4fv(U.uDens2, this.dens2)
    if (U.uXFade) gl.uniform2f(U.uXFade, -1, 0)
    if (U.uEdge) gl.uniform2fv(U.uEdge, this.edgeU)
    this.setWind(p)
  }

  /**
   * Draws one layer of every visible tile, nearest first.
   * layer: 0 terrain, 1 road, 2 structures, 3 plants, 4 water, 5 built shapes of the
   * impostor plants, 6 their cards.
   */
  private drawLayer(p: Prog | null, layer: number): void {
    if (!p) return
    const gl = this.gl
    const x = this.x
    gl.useProgram(p.p)
    this.applyFrameUniforms(p)
    this.bindLayerTex(p, layer === 6 ? 3 : layer)
    if (layer === 6) this.setImpUniforms(p)
    const U = p.u
    const ex = this.eye[0]
    const ey = this.eye[1]
    const ez = this.eye[2]
    const u = this.u
    for (let i = 0; i < this.nVis; i++) {
      const t = this.vis[i]
      const m = layer === 0 ? t.terrain : layer === 1 ? t.road : layer === 2 ? t.struct : layer === 3 ? t.veg : layer === 4 ? t.water : layer === 5 ? t.vegI : t.imp
      if (!m && !((layer === 2 || layer === 3) && t.fading)) continue
      const ox = t.cx * CHUNK - ex
      const oz = t.cz * CHUNK - ez
      // the terrain stays inside its tile: a tighter box culls more
      if (layer === 0 && !boxVisible(this.planes, ox, t.minY - ey, oz, ox + CHUNK, t.maxY - ey, oz + CHUNK)) continue
      // A tile's contents are gone (edgeFade) past the edge band: no draw for them at all out there. (Not its water:
      // the far land gives way over every loaded tile, so the tile's own water must stay.)
      if (layer !== 0 && layer !== 4) {
        const nx = ox > 0 ? ox : ox + CHUNK < 0 ? -(ox + CHUNK) : 0
        const nz = oz > 0 ? oz : oz + CHUNK < 0 ? -(oz + CHUNK) : 0
        if (nx * nx + nz * nz > (this.edgeU[0] + 1 / this.edgeU[1]) ** 2) continue
      }
      gl.uniform3f(U.uOff, ox, -ey, oz)
      if (U.uMorph) gl.uniform2f(U.uMorph, this.bands[t.lod * 2], this.bands[t.lod * 2 + 1])
      if (layer === 0) {
        gl.uniform4f(U.uTexA, t.tex[0], t.tex[1], t.tex[2], t.tex[3])
        gl.uniform4f(U.uTexB, t.tex[4], t.tex[5], 0, 0)
      } else if (layer === 3 || layer >= 5) {
        gl.uniform2f(U.uTileW, t.windX, t.windZ)
      } else if (layer === 4) {
        gl.uniform4f(U.uTexA, fract(t.rip[0] + u.rip[0]), fract(t.rip[1] + u.rip[1]), fract(t.rip[2] + u.rip[2]), fract(t.rip[3] + u.rip[3]))
      }
      // Buildings and built plants of a tile that has just changed level: the old build dissolves into the new one.
      let xf = -1
      if ((layer === 2 || layer === 3) && t.fading) {
        const f = (this.lodClock - t.fadeT0) / XFADE
        if (f >= 1) {
          deleteMesh(x, t.prevStruct)
          deleteMesh(x, t.prevVeg)
          t.prevStruct = t.prevVeg = null
          t.fading = false
        } else {
          xf = Math.max(0.001, f)
          const pm = layer === 2 ? t.prevStruct : t.prevVeg
          if (pm && U.uXFade) {
            gl.uniform2f(U.uXFade, xf, 1)
            bindMesh(x, pm, this.attrs)
            gl.drawElements(gl.TRIANGLES, pm.count, pm.itype, 0)
            this.draws++
          }
        }
      }
      if (U.uXFade) gl.uniform2f(U.uXFade, xf, 0)
      if (!m) continue
      // Cards: the wild trees come first, by rank; a far tile needs only those whose rank is under the share still
      // standing at its nearest point (counted exactly from the tile's rank table).
      let count = m.count
      if (layer === 6 && t.impTrees > 0) {
        const nx = ox > 0 ? ox : ox + CHUNK < 0 ? -(ox + CHUNK) : 0
        const nz = oz > 0 ? oz : oz + CHUNK < 0 ? -(oz + CHUNK) : 0
        const near = Math.hypot(nx, nz)
        if (near > this.dens2[3]) {
          const dn = this.dens
          const share = Math.max(dn[2], Math.min(1, 1 - ((near - dn[0]) / Math.max(1, dn[1] - dn[0])) * (1 - dn[2])))
          const k = Math.min(32, Math.ceil((share + 1 / 16) * 32))
          const n = t.impRanks ? t.impRanks[k] : Math.ceil(t.impTrees * Math.min(1, share + 0.07))
          count = Math.min(m.count, n * 6)
        }
      }
      bindMesh(x, m, this.attrs)
      gl.drawElements(gl.TRIANGLES, count, m.itype, 0)
      this.draws++
      this.tris += count / 3
    }
  }

  /** The far land, where no tile is loaded (see HORIZON_FS). */
  private drawHorizon(): void {
    const p = this.P.horizon
    const m = this.hz
    if (!p || !m) return
    const gl = this.gl
    const x = this.x
    // The mask of loaded tiles, centred on the car's tile, kept up to date as tiles come and go.
    const ccx = Math.floor((this.eye[0] + this.carRel[0]) / CHUNK) - MASK / 2
    const ccz = Math.floor((this.eye[2] + this.carRel[1]) / CHUNK) - MASK / 2
    if (!this.mask) {
      this.mask = gl.createTexture()
      if (!this.mask) return
      gl.activeTexture(gl.TEXTURE7)
      gl.bindTexture(gl.TEXTURE_2D, this.mask)
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, MASK, MASK, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, null)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
      this.maskDirty = true
    }
    gl.activeTexture(gl.TEXTURE7)
    gl.bindTexture(gl.TEXTURE_2D, this.mask)
    if (this.maskDirty || ccx !== this.maskCx || ccz !== this.maskCz) {
      this.maskDirty = false
      this.maskCx = ccx
      this.maskCz = ccz
      const px = this.maskPx
      px.fill(0)
      for (const t of this.list) {
        const i = t.cx - ccx
        const j = t.cz - ccz
        if (i >= 0 && j >= 0 && i < MASK && j < MASK) px[j * MASK + i] = 255
      }
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, MASK, MASK, gl.LUMINANCE, gl.UNSIGNED_BYTE, px)
    }
    gl.useProgram(p.p)
    this.applyFrameUniforms(p)
    if (p.u.uMask) gl.uniform1i(p.u.uMask, 7)
    if (p.u.uMaskO) gl.uniform4f(p.u.uMaskO, this.eye[0] / CHUNK, this.eye[2] / CHUNK, ccx, ccz)
    if (p.u.uMaskInv) gl.uniform1f(p.u.uMaskInv, 1 / MASK)
    gl.uniform3f(p.u.uOff, this.hzX - this.eye[0], -this.eye[1], this.hzZ - this.eye[2])
    bindMesh(x, m, this.attrs)
    gl.drawElements(gl.TRIANGLES, m.count, m.itype, 0)
    this.draws++
    this.tris += m.count / 3
    gl.activeTexture(gl.TEXTURE0)
  }

  private drawSky(v: FrameView): void {
    const p = this.P.sky
    const m = this.sky
    if (!p || !m) return
    const gl = this.gl
    gl.depthFunc(gl.LEQUAL)
    gl.depthMask(false)
    gl.useProgram(p.p)
    this.applyFrameUniforms(p)
    const U = p.u
    const u = this.u
    const b = v.basis
    gl.uniform3f(U.uRight, b[0], b[1], b[2])
    gl.uniform3f(U.uUp, b[3], b[4], b[5])
    gl.uniform3f(U.uBack, b[6], b[7], b[8])
    gl.uniform2fv(U.uTanH, u.tanH)
    if (U.uSunReal) gl.uniform3fv(U.uSunReal, this.sunReal)
    if (U.uSunDisc) gl.uniform3fv(U.uSunDisc, u.sunDisc)
    if (U.uMoonDir) gl.uniform3fv(U.uMoonDir, this.moon)
    if (U.uMoonCol) gl.uniform3fv(U.uMoonCol, u.moonCol)
    if (U.uCloud) gl.uniform4fv(U.uCloud, u.cloud)
    if (U.uCloudLit) gl.uniform3fv(U.uCloudLit, u.cloudLit)
    if (U.uCloudDark) gl.uniform3fv(U.uCloudDark, u.cloudDark)
    bindMesh(this.x, m, this.attrs)
    gl.drawElements(gl.TRIANGLES, 3, m.itype, 0)
    this.draws++
    this.tris++
    gl.depthMask(true)
    gl.depthFunc(gl.LESS)
  }

  dispose(): void {
    this.disposed = true
    this.canvas.removeEventListener('webglcontextlost', this.onLost)
    if (this.lost) return
    const gl = this.gl
    this.wt?.dispose()
    this.wt = null
    this.treeSys?.dispose()
    this.treeSys = null
    for (let i = 0; i < this.list.length; i++) this.freeTile(this.list[i])
    this.list.length = 0
    this.tiles.clear()
    deleteMesh(this.x, this.sky)
    this.sky = null
    const P = this.P
    for (const k of Object.keys(P) as (keyof Programs)[]) {
      const p = P[k]
      if (p) gl.deleteProgram(p.p)
      P[k] = null
    }
    if (this.noise) gl.deleteTexture(this.noise)
    this.noise = null
    deleteMesh(this.x, this.hz)
    this.hz = null
    if (this.mask) gl.deleteTexture(this.mask)
    this.mask = null
    deleteShadowTarget(this.x, this.shadow)
    this.shadow = null
  }
}
