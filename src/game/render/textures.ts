/**
 * Procedural textures, made once at start-up: no image files.
 *
 * One 256 × 256 RGBA noise texture that tiles seamlessly, four kinds of
 * noise in its four channels so one fetch serves several uses:
 *   R  fine fractal noise (eight cells across, five octaves): ground grain,
 *      tarmac, bark, water ripples
 *   G  soft, large fractal noise (four cells, four octaves): clouds, patches
 *      of colour, wind gusts
 *   B  cellular noise (distance to the nearest of 12 × 12 scattered points):
 *      pebbles, stones, cracked earth
 *   A  very fine noise (64 cells): grit, sparkle in snow and sand
 * It is mipmapped and wrapped, so the shaders sample it at two or more
 * unrelated scales and the repeat never shows.
 */
import type { GLX } from './gl'

/** Integer hash of a lattice point, 0..1. */
function hash(x: number, y: number, s: number): number {
  let h = Math.imul(x, 0x27d4eb2d) ^ Math.imul(y, 0x165667b1) ^ Math.imul(s, 0x9e3779b9)
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  h ^= h >>> 16
  return (h >>> 0) / 4294967296
}

/** Value noise on a lattice of `p` cells that wraps at the edges; u, v in cells. */
function vnoise(u: number, v: number, p: number, s: number): number {
  const x0 = Math.floor(u)
  const y0 = Math.floor(v)
  let fx = u - x0
  let fy = v - y0
  // quintic fade: no creases where cells meet
  fx = fx * fx * fx * (fx * (fx * 6 - 15) + 10)
  fy = fy * fy * fy * (fy * (fy * 6 - 15) + 10)
  const xa = ((x0 % p) + p) % p
  const ya = ((y0 % p) + p) % p
  const xb = (xa + 1) % p
  const yb = (ya + 1) % p
  const a = hash(xa, ya, s)
  const b = hash(xb, ya, s)
  const c = hash(xa, yb, s)
  const d = hash(xb, yb, s)
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy
}

/** Fractal sum of octaves; x, y in 0..1 of the texture. Result about 0..1. */
function fbm(x: number, y: number, cells: number, octaves: number, s: number): number {
  let sum = 0
  let amp = 0.5
  let norm = 0
  let p = cells
  for (let o = 0; o < octaves; o++) {
    sum += amp * vnoise(x * p, y * p, p, s + o * 101)
    norm += amp
    amp *= 0.5
    p *= 2
  }
  return sum / norm
}

/** Distance to the nearest feature point of a wrapping cellular grid, in cells (0..~1). */
function worley(x: number, y: number, cells: number, s: number): number {
  const u = x * cells
  const v = y * cells
  const cx = Math.floor(u)
  const cy = Math.floor(v)
  let best = 9
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      const gx = cx + dx
      const gy = cy + dy
      const wx = ((gx % cells) + cells) % cells
      const wy = ((gy % cells) + cells) % cells
      const px = gx + 0.15 + 0.7 * hash(wx, wy, s)
      const py = gy + 0.15 + 0.7 * hash(wx, wy, s + 7)
      const d = Math.hypot(px - u, py - v)
      if (d < best) best = d
    }
  }
  return best
}

/** Stretches a noise value so its usual range fills the byte. */
function contrast(v: number, lo: number, hi: number): number {
  const t = (v - lo) / (hi - lo)
  return t < 0 ? 0 : t > 1 ? 255 : Math.round(t * 255)
}

/** The noise texture's pixels (pure; also used by tests). */
export function noisePixels(size = 256): Uint8Array {
  const px = new Uint8Array(size * size * 4)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size
      const v = y / size
      const o = (y * size + x) * 4
      px[o] = contrast(fbm(u, v, 8, 5, 11), 0.2, 0.8)
      px[o + 1] = contrast(fbm(u, v, 4, 4, 23), 0.22, 0.78)
      px[o + 2] = contrast(worley(u, v, 12, 37), 0, 0.85)
      px[o + 3] = contrast(fbm(u, v, 64, 2, 41), 0.15, 0.85)
    }
  }
  return px
}

/** Uploads the noise texture: repeat-wrapped, mipmapped, anisotropic where possible. */
export function createNoiseTexture(x: GLX): WebGLTexture | null {
  const gl = x.gl
  const size = 256
  const t = gl.createTexture()
  if (!t) return null
  gl.bindTexture(gl.TEXTURE_2D, t)
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, size, size, 0, gl.RGBA, gl.UNSIGNED_BYTE, noisePixels(size))
  gl.generateMipmap(gl.TEXTURE_2D)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.REPEAT)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  if (x.aniso > 1) {
    // 0x84fe is TEXTURE_MAX_ANISOTROPY_EXT; the extension object is not kept.
    gl.texParameterf(gl.TEXTURE_2D, 0x84fe, x.aniso)
  }
  return t
}

/**
 * The shadow map: a depth texture and the framebuffer that renders into it.
 * Null without WEBGL_depth_texture, or if the device will not accept the
 * framebuffer even with a colour buffer added — the game then has no shadows.
 */
export interface ShadowTarget {
  fbo: WebGLFramebuffer
  depth: WebGLTexture
  color: WebGLRenderbuffer | null
  size: number
}

export function createShadowTarget(x: GLX, size: number): ShadowTarget | null {
  const gl = x.gl
  if (!x.depthTex || size <= 0) return null
  const depth = gl.createTexture()
  const fbo = gl.createFramebuffer()
  if (!depth || !fbo) return null
  gl.bindTexture(gl.TEXTURE_2D, depth)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.DEPTH_COMPONENT, size, size, 0, gl.DEPTH_COMPONENT, gl.UNSIGNED_INT, null)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.bindFramebuffer(gl.FRAMEBUFFER, fbo)
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, depth, 0)
  let color: WebGLRenderbuffer | null = null
  if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
    // Some drivers want a colour attachment even when only depth is drawn.
    color = gl.createRenderbuffer()
    if (color) {
      gl.bindRenderbuffer(gl.RENDERBUFFER, color)
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.RGBA4, size, size)
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, color)
    }
  }
  const ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE
  gl.bindFramebuffer(gl.FRAMEBUFFER, null)
  if (!ok) {
    gl.deleteFramebuffer(fbo)
    gl.deleteTexture(depth)
    if (color) gl.deleteRenderbuffer(color)
    return null
  }
  return { fbo, depth, color, size }
}

export function deleteShadowTarget(x: GLX, s: ShadowTarget | null): void {
  if (!s) return
  const gl = x.gl
  gl.deleteFramebuffer(s.fbo)
  gl.deleteTexture(s.depth)
  if (s.color) gl.deleteRenderbuffer(s.color)
}
