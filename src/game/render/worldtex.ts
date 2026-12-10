/**
 * The world's real textures (Poly Haven, CC0): ground, roads, walls and
 * roofs, and the tree impostor atlas. They come in one file, world/world.dvw,
 * bundled inside the app and read once at start.
 * Until it has arrived, or when it cannot, the world keeps its procedural look.
 *
 * Each material is a "detail" image: its colour over its own mean, stored as
 * sqrt(ratio / 4), so the shaders multiply it into the colour the world
 * already gives that place and every landscape keeps its tint. Grey materials
 * carry only luminance, two to a texture with their heights:
 *
 *   forest   rgb forest-floor detail, a height     (grass and woods, close up)
 *   meadow   rgb aerial meadow detail, a height    (grass, the larger scale)
 *   rs       rock L, rock H, beach sand L, H
 *   sg       snow L, H, gravel L, H                (dirt tracks, verges, town ground)
 *   ap       asphalt L, H, paving L, H             (roads, car parks, pavements, flat roofs)
 *   brick    rgb brick detail, a height
 *   pc       plaster L, H, cast concrete L, H      (walls, bridges)
 *   ti       slate tiles L, H, corrugated iron L, H (roofs, sheds)
 *   Leaf     the leaf sprites of the 3D trees: rgb colour, a coverage (engine/trees.ts)
 */
import type { GLX } from './gl'

let PACK_URL: string | null = null
try {
  const files = import.meta.glob('../world/*.dvw', { query: '?url', import: 'default', eager: true }) as Record<string, string>
  PACK_URL = Object.values(files)[0] ?? null
} catch {
  PACK_URL = null
}


export interface PackImage {
  id: string
  o: number
  b: number
  mime: string
}

export interface PackMat {
  id: string
  rgb: boolean
  size: number
  /** sRGB 0..255 mean colour of the source photo. */
  mean: number[]
}

/** One impostor: a model seen from `views` directions round it, in a row of square cells of the atlas. */
export interface PackImp {
  id: string
  /** The first view's cell, in atlas pixels from the top left; the other views follow to the right. */
  x: number
  y: number
  cell: number
  /** The cell's side in the model's metres, where the model's foot is (0..1 up the cell), its height and reach. */
  side: number
  base: number
  height: number
  r: number
}

export interface PackHead {
  v: number
  images: PackImage[]
  mats: PackMat[]
  imp?: { w: number; h: number; views: number; items: PackImp[] }
  /** The leaf sprites (tools/world/leaves.mjs): a grid of square cells. */
  leaf?: { w: number; h: number; cell: number; sprites: string[] }
}

export interface WorldPack {
  head: PackHead
  bin: Uint8Array
}

export function parseWorldPack(buf: ArrayBuffer): WorldPack {
  const b = new Uint8Array(buf)
  if (b[0] !== 0x44 || b[1] !== 0x56 || b[2] !== 0x57 || b[3] !== 0x31) throw new Error('not a world pack')
  const len = new DataView(buf).getUint32(4, true)
  const head = JSON.parse(new TextDecoder().decode(b.subarray(8, 8 + len))) as PackHead
  return { head, bin: b.subarray(8 + len) }
}

/** The pack's bytes, once per session; handed in directly by tests. */
let packBytes: ArrayBuffer | null = null
let packLoad: Promise<ArrayBuffer | null> | null = null

export function provideWorldPack(buf: ArrayBuffer): void {
  packBytes = buf
}

/** The pack, read once from inside the app. */
export function loadWorldPack(): Promise<ArrayBuffer | null> {
  if (packBytes) return Promise.resolve(packBytes)
  if (packLoad) return packLoad
  const url = PACK_URL
  if (!url) return Promise.resolve(null)
  packLoad = (async () => {
    const res = await fetch(url)
    if (!res.ok) throw new Error(`world pack ${res.status}`)
    packBytes = await res.arrayBuffer()
    return packBytes
  })().catch(() => {
    packLoad = null
    return null
  })
  return packLoad
}

/** The GL textures, by the name the shaders give their samplers (without the uTx). */
export type TexName = 'Forest' | 'Meadow' | 'RS' | 'SG' | 'AP' | 'Brick' | 'PC' | 'TI' | 'Leaf'

/** Which image fills each channel of each texture. */
const LAYOUT: [TexName, string, number][][] = [
  [['Forest', 'forest_d', 0], ['Forest', 'forest_d', 1], ['Forest', 'forest_d', 2], ['Forest', 'forest_h', 0]],
  [['Meadow', 'meadow_d', 0], ['Meadow', 'meadow_d', 1], ['Meadow', 'meadow_d', 2], ['Meadow', 'meadow_h', 0]],
  [['RS', 'rock_d', 0], ['RS', 'rock_h', 0], ['RS', 'sand_d', 0], ['RS', 'sand_h', 0]],
  [['SG', 'snow_d', 0], ['SG', 'snow_h', 0], ['SG', 'gravel_d', 0], ['SG', 'gravel_h', 0]],
  [['AP', 'asphalt_d', 0], ['AP', 'asphalt_h', 0], ['AP', 'paving_d', 0], ['AP', 'paving_h', 0]],
  [['Brick', 'brick_d', 0], ['Brick', 'brick_d', 1], ['Brick', 'brick_d', 2], ['Brick', 'brick_h', 0]],
  [['PC', 'plaster_d', 0], ['PC', 'plaster_h', 0], ['PC', 'concrete_d', 0], ['PC', 'concrete_h', 0]],
  [['TI', 'tiles_d', 0], ['TI', 'tiles_h', 0], ['TI', 'iron_d', 0], ['TI', 'iron_h', 0]],
]

function canvas2d(w: number, h: number): CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null {
  try {
    if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })
  } catch {
    /* fall through */
  }
  if (typeof document === 'undefined') return null
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  return c.getContext('2d', { willReadFrequently: true })
}

async function bitmap(pack: WorldPack, im: PackImage): Promise<ImageBitmap> {
  const blob = new Blob([pack.bin.slice(im.o, im.o + im.b)], { type: im.mime })
  return createImageBitmap(blob, { colorSpaceConversion: 'none', premultiplyAlpha: 'none' })
}

function setParams(x: GLX, repeat: boolean, aniso: number): void {
  const gl = x.gl
  gl.generateMipmap(gl.TEXTURE_2D)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, repeat ? gl.REPEAT : gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  if (x.aniso > 1 && aniso > 1) gl.texParameterf(gl.TEXTURE_2D, 0x84fe, Math.min(x.aniso, aniso))
}

export class WorldTex {
  readonly tex = new Map<TexName, WebGLTexture>()
  /** Linear mean colour of each material, by id. */
  readonly mean = new Map<string, Float32Array>()
  head: PackHead | null = null
  /** Bytes on the GPU (mip levels included), for the tuning readout. */
  bytes = 0
  private x: GLX

  private constructor(x: GLX) {
    this.x = x
  }

  /** Decodes the pack and uploads every texture; null if the context went away meanwhile. */
  /** `leafOnly`: just the leaf sprites, for the trees (Low draws its ground and buildings without textures). */
  static async create(x: GLX, buf: ArrayBuffer, impHalf: boolean, leafOnly = false): Promise<WorldTex | null> {
    const pack = parseWorldPack(buf)
    const w = new WorldTex(x)
    w.head = pack.head
    const lin = (v: number): number => {
      const c = v / 255
      return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
    }
    for (const m of pack.head.mats) w.mean.set(m.id, Float32Array.from(m.mean.map(lin)))
    const byId = new Map(pack.head.images.map((im) => [im.id, im]))
    // Every material image decoded to bytes once.
    const pixels = new Map<string, Uint8ClampedArray>()
    const size = pack.head.mats[0]?.size ?? 512
    const ctx = canvas2d(size, size)
    if (!ctx) return null
    const names = new Set<string>()
    if (!leafOnly) for (const t of LAYOUT) for (const c of t) names.add(c[1])
    const bmps = await Promise.all([...names].map(async (n) => {
      const im = byId.get(n)
      return [n, im ? await bitmap(pack, im) : null] as const
    }))
    for (const [n, b] of bmps) {
      if (!b) continue
      ctx.clearRect(0, 0, size, size)
      ctx.drawImage(b, 0, 0, size, size)
      pixels.set(n, ctx.getImageData(0, 0, size, size).data)
      b.close()
    }
    const gl = x.gl
    if (gl.isContextLost()) return null
    const px = new Uint8Array(size * size * 4)
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    for (const t of leafOnly ? [] : LAYOUT) {
      let ok = true
      for (let c = 0; c < 4; c++) {
        const src = pixels.get(t[c][1])
        if (!src) {
          ok = false
          break
        }
        const sc = t[c][2]
        for (let i = 0, n = size * size; i < n; i++) px[i * 4 + c] = src[i * 4 + sc]
      }
      if (!ok) continue
      const tex = gl.createTexture()
      if (!tex) continue
      gl.activeTexture(gl.TEXTURE2)
      gl.bindTexture(gl.TEXTURE_2D, tex)
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, px)
      setParams(x, true, 8)
      w.tex.set(t[0][0], tex)
      w.bytes += Math.round(size * size * 4 * 1.333)
    }
    // The leaf sprites: colour and coverage come as two pictures (JPEG keeps them small), joined here.
    // Medium and below take them at half size.
    const lf = pack.head.leaf
    const lc = byId.get('leaf_c')
    const la = byId.get('leaf_a')
    if (lf && lc && la) {
      const iw = impHalf ? lf.w >> 1 : lf.w
      const ih = impHalf ? lf.h >> 1 : lf.h
      const c2 = canvas2d(iw, ih)
      const [bc, ba] = await Promise.all([bitmap(pack, lc), bitmap(pack, la)])
      if (c2 && !gl.isContextLost()) {
        c2.drawImage(bc, 0, 0, iw, ih)
        const col = c2.getImageData(0, 0, iw, ih).data
        c2.clearRect(0, 0, iw, ih)
        c2.drawImage(ba, 0, 0, iw, ih)
        const cov = c2.getImageData(0, 0, iw, ih).data
        const out = new Uint8Array(iw * ih * 4)
        for (let i = 0, n = iw * ih; i < n; i++) {
          out[i * 4] = col[i * 4]
          out[i * 4 + 1] = col[i * 4 + 1]
          out[i * 4 + 2] = col[i * 4 + 2]
          out[i * 4 + 3] = cov[i * 4]
        }
        const tex = gl.createTexture()
        if (tex) {
          gl.activeTexture(gl.TEXTURE2)
          gl.bindTexture(gl.TEXTURE_2D, tex)
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, iw, ih, 0, gl.RGBA, gl.UNSIGNED_BYTE, out)
          setParams(x, false, 4)
          w.tex.set('Leaf', tex)
          w.bytes += Math.round(iw * ih * 4 * 1.333)
        }
      }
      bc.close()
      ba.close()
    }
    gl.bindTexture(gl.TEXTURE_2D, null)
    gl.activeTexture(gl.TEXTURE0)
    if (gl.isContextLost()) return null
    return w
  }

  /** Whether every ground, road and building texture is there. */
  get complete(): boolean {
    return this.tex.size >= LAYOUT.length
  }

  dispose(): void {
    const gl = this.x.gl
    for (const t of this.tex.values()) gl.deleteTexture(t)
    this.tex.clear()
  }
}
