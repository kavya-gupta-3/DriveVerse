/**
 * Thin WebGL 1 helpers: the context and its extensions, shader programs with
 * cached uniform locations, static meshes (vertex + index buffers behind a
 * vertex array object when the extension is there), and the small matrix
 * maths the renderer needs. Every helper that runs per frame writes into
 * arrays it is given and allocates nothing.
 */

export interface GLX {
  gl: WebGLRenderingContext
  /** Instanced drawing, for the cars and effects that come later. */
  inst: ANGLE_instanced_arrays | null
  /** 32-bit indices are allowed. */
  uint: boolean
  depthTex: WEBGL_depth_texture | null
  /** dFdx / fwidth in fragment shaders. */
  deriv: boolean
  vao: OES_vertex_array_object | null
  aniso: number
  /** The fragment shader may use highp. */
  fragHigh: boolean
}

/** Opens a WebGL 1 context with the attributes the game wants; throws if none. */
export function createContext(canvas: HTMLCanvasElement): GLX {
  const attrs: WebGLContextAttributes = {
    antialias: true,
    alpha: false,
    depth: true,
    stencil: false,
    premultipliedAlpha: true,
    preserveDrawingBuffer: false,
    powerPreference: 'high-performance',
  }
  const gl = (canvas.getContext('webgl', attrs) || canvas.getContext('experimental-webgl', attrs)) as WebGLRenderingContext | null
  if (!gl) throw new Error('WebGL is not available')
  const inst = gl.getExtension('ANGLE_instanced_arrays')
  const uint = !!gl.getExtension('OES_element_index_uint')
  const depthTex = gl.getExtension('WEBGL_depth_texture')
  const deriv = !!gl.getExtension('OES_standard_derivatives')
  const vao = gl.getExtension('OES_vertex_array_object')
  const an = gl.getExtension('EXT_texture_filter_anisotropic')
  let aniso = 0
  if (an) aniso = Math.min(8, gl.getParameter(an.MAX_TEXTURE_MAX_ANISOTROPY_EXT) as number)
  const hp = gl.getShaderPrecisionFormat(gl.FRAGMENT_SHADER, gl.HIGH_FLOAT)
  const fragHigh = !!hp && hp.precision > 0
  cacheUniforms(gl)
  return { gl, inst, uint, depthTex, deriv, vao, aniso, fragHigh }
}

/** A uniform's location, carrying the last value sent to it. */
type Loc = WebGLUniformLocation & { _v?: Float64Array }

/** The location's remembered value, made fresh (and so unequal to anything) when it has none of this size. */
function memo(loc: Loc, n: number): Float64Array {
  let v = loc._v
  if (v === undefined || v.length !== n) {
    v = loc._v = new Float64Array(n)
    v.fill(NaN)
  }
  return v
}

/**
 * Sends a uniform only when its value differs from the last one sent to that location. A program keeps its
 * uniforms from draw to draw, so a repeat changes nothing on screen, yet every call still goes through the
 * browser's checks and across to its GPU process; per tile most of them do repeat (the level band, the
 * cross-fade, the textures of a land, the wind of a still tile), about two in five of a frame's uniform calls.
 * Each location belongs to one program and remembers its own value; a program is never linked again (a new build
 * of the shaders makes new programs, with new locations), so the memory never goes stale.
 */
function cacheUniforms(gl: WebGLRenderingContext): void {
  const g = gl as unknown as Record<string, unknown>
  // Once per context: a canvas hands back the same context to a renderer made again on it (a remount), and a
  // second layer would find the value the first had just remembered and send nothing at all.
  if (g._uniformCache) return
  g._uniformCache = true
  const scalar = (name: string, n: 1 | 2 | 3 | 4): void => {
    const raw = (g[name] as (...a: unknown[]) => void).bind(gl)
    if (n === 1) {
      g[name] = (loc: Loc | null, a: number): void => {
        if (loc) {
          const v = memo(loc, 1)
          if (v[0] === a) return
          v[0] = a
        }
        raw(loc, a)
      }
    } else if (n === 2) {
      g[name] = (loc: Loc | null, a: number, b: number): void => {
        if (loc) {
          const v = memo(loc, 2)
          if (v[0] === a && v[1] === b) return
          v[0] = a
          v[1] = b
        }
        raw(loc, a, b)
      }
    } else if (n === 3) {
      g[name] = (loc: Loc | null, a: number, b: number, c: number): void => {
        if (loc) {
          const v = memo(loc, 3)
          if (v[0] === a && v[1] === b && v[2] === c) return
          v[0] = a
          v[1] = b
          v[2] = c
        }
        raw(loc, a, b, c)
      }
    } else {
      g[name] = (loc: Loc | null, a: number, b: number, c: number, d: number): void => {
        if (loc) {
          const v = memo(loc, 4)
          if (v[0] === a && v[1] === b && v[2] === c && v[3] === d) return
          v[0] = a
          v[1] = b
          v[2] = c
          v[3] = d
        }
        raw(loc, a, b, c, d)
      }
    }
  }
  // The array forms: the whole array is compared (it is often one the caller fills again in place).
  const same = (loc: Loc, d: ArrayLike<number>): boolean => {
    const n = d.length
    const v = memo(loc, n)
    let eq = true
    for (let i = 0; i < n; i++) {
      if (v[i] !== d[i]) {
        eq = false
        v[i] = d[i]
      }
    }
    return eq
  }
  const vector = (name: string): void => {
    const raw = (g[name] as (...a: unknown[]) => void).bind(gl)
    g[name] = (loc: Loc | null, d: ArrayLike<number>): void => {
      if (loc && same(loc, d)) return
      raw(loc, d)
    }
  }
  const matrix = (name: string): void => {
    const raw = (g[name] as (...a: unknown[]) => void).bind(gl)
    g[name] = (loc: Loc | null, transpose: boolean, d: ArrayLike<number>): void => {
      if (loc && same(loc, d)) return
      raw(loc, transpose, d)
    }
  }
  for (const n of [1, 2, 3, 4] as const) {
    scalar(`uniform${n}f`, n)
    scalar(`uniform${n}i`, n)
    vector(`uniform${n}fv`)
    vector(`uniform${n}iv`)
  }
  matrix('uniformMatrix2fv')
  matrix('uniformMatrix3fv')
  matrix('uniformMatrix4fv')
}

/* ---------------------------------------------------------------------- */
/* Programs                                                               */
/* ---------------------------------------------------------------------- */

export interface Prog {
  p: WebGLProgram
  /** Every active uniform by name, looked up once at link time. */
  u: { [name: string]: WebGLUniformLocation }
  /** How many attributes it binds, in the order given to program(). */
  attribs: number
}

function shader(gl: WebGLRenderingContext, type: number, src: string, name: string, logs: string[]): WebGLShader | null {
  const s = gl.createShader(type)
  if (!s) return null
  gl.shaderSource(s, src)
  gl.compileShader(s)
  const log = (gl.getShaderInfoLog(s) || '').trim()
  const ok = gl.getShaderParameter(s, gl.COMPILE_STATUS) as boolean
  if (log || !ok) logs.push(`${name} ${type === gl.VERTEX_SHADER ? 'vertex' : 'fragment'}${ok ? '' : ' FAILED'}: ${log}`)
  if (!ok) {
    gl.deleteShader(s)
    return null
  }
  return s
}

/**
 * Compiles and links a program. Attributes are bound to locations 0.. in the
 * order given, so a mesh layout can name them by index. Problems go to
 * `logs`; returns null only when the program cannot be used at all.
 */
export function program(gl: WebGLRenderingContext, name: string, vs: string, fs: string, attribs: readonly string[], logs: string[]): Prog | null {
  const v = shader(gl, gl.VERTEX_SHADER, vs, name, logs)
  const f = shader(gl, gl.FRAGMENT_SHADER, fs, name, logs)
  if (!v || !f) return null
  const p = gl.createProgram()
  if (!p) return null
  gl.attachShader(p, v)
  gl.attachShader(p, f)
  for (let i = 0; i < attribs.length; i++) gl.bindAttribLocation(p, i, attribs[i])
  gl.linkProgram(p)
  gl.deleteShader(v)
  gl.deleteShader(f)
  const log = (gl.getProgramInfoLog(p) || '').trim()
  const ok = gl.getProgramParameter(p, gl.LINK_STATUS) as boolean
  if (log || !ok) logs.push(`${name} link${ok ? '' : ' FAILED'}: ${log}`)
  if (!ok) {
    gl.deleteProgram(p)
    return null
  }
  const u: { [name: string]: WebGLUniformLocation } = {}
  const n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS) as number
  for (let i = 0; i < n; i++) {
    const info = gl.getActiveUniform(p, i)
    if (!info) continue
    const nm = info.name.replace(/\[0\]$/, '')
    const loc = gl.getUniformLocation(p, nm)
    if (loc) u[nm] = loc
  }
  return { p, u, attribs: attribs.length }
}

/* ---------------------------------------------------------------------- */
/* Meshes                                                                 */
/* ---------------------------------------------------------------------- */

export interface Attr {
  size: number
  type: number
  norm: boolean
  offset: number
}

export interface Layout {
  stride: number
  attrs: Attr[]
}

export interface Mesh {
  vbo: WebGLBuffer
  ibo: WebGLBuffer
  vao: WebGLVertexArrayObjectOES | null
  layout: Layout
  count: number
  itype: number
  /** Bytes on the GPU, for the tuning readout. */
  bytes: number
}

/** Tracks which attribute arrays are switched on when there are no VAOs. */
export class AttrState {
  enabled = 0
}

function setupAttrs(gl: WebGLRenderingContext, L: Layout): void {
  for (let i = 0; i < L.attrs.length; i++) {
    const a = L.attrs[i]
    gl.enableVertexAttribArray(i)
    gl.vertexAttribPointer(i, a.size, a.type, a.norm, L.stride, a.offset)
  }
}

/**
 * Uploads one static mesh. Returns null when it cannot be drawn here: no
 * indices, or 32-bit indices on a device without the extension (skipping it
 * is better than drawing it wrong).
 */
export function createMesh(x: GLX, vtx: ArrayBuffer | ArrayBufferView, idx: Uint16Array | Uint32Array, L: Layout): Mesh | null {
  const gl = x.gl
  if (idx.length === 0) return null
  const wide = idx instanceof Uint32Array
  if (wide && !x.uint) return null
  const vbo = gl.createBuffer()
  const ibo = gl.createBuffer()
  if (!vbo || !ibo) return null
  let vao: WebGLVertexArrayObjectOES | null = null
  if (x.vao) {
    vao = x.vao.createVertexArrayOES()
    x.vao.bindVertexArrayOES(vao)
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, vbo)
  gl.bufferData(gl.ARRAY_BUFFER, vtx, gl.STATIC_DRAW)
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo)
  gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW)
  if (vao && x.vao) {
    setupAttrs(gl, L)
    x.vao.bindVertexArrayOES(null)
  }
  const vb = vtx instanceof ArrayBuffer ? vtx.byteLength : vtx.byteLength
  return { vbo, ibo, vao, layout: L, count: idx.length, itype: wide ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, bytes: vb + idx.byteLength }
}

/** Makes a mesh current for drawing. */
export function bindMesh(x: GLX, m: Mesh, st: AttrState): void {
  const gl = x.gl
  if (m.vao && x.vao) {
    x.vao.bindVertexArrayOES(m.vao)
    return
  }
  gl.bindBuffer(gl.ARRAY_BUFFER, m.vbo)
  gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.ibo)
  const L = m.layout
  for (let i = 0; i < L.attrs.length; i++) {
    const a = L.attrs[i]
    gl.vertexAttribPointer(i, a.size, a.type, a.norm, L.stride, a.offset)
  }
  const n = L.attrs.length
  for (let i = st.enabled; i < n; i++) gl.enableVertexAttribArray(i)
  for (let i = n; i < st.enabled; i++) gl.disableVertexAttribArray(i)
  st.enabled = n
}

/** Leaves no VAO bound, so plain buffer binds do not disturb a mesh. */
export function unbindMesh(x: GLX): void {
  if (x.vao) x.vao.bindVertexArrayOES(null)
}

export function deleteMesh(x: GLX, m: Mesh | null): void {
  if (!m) return
  const gl = x.gl
  if (m.vao && x.vao) x.vao.deleteVertexArrayOES(m.vao)
  gl.deleteBuffer(m.vbo)
  gl.deleteBuffer(m.ibo)
}

/* ---------------------------------------------------------------------- */
/* Matrices (column-major, as GL wants them)                              */
/* ---------------------------------------------------------------------- */

export function perspective(out: Float32Array, fovY: number, aspect: number, near: number, far: number): void {
  const f = 1 / Math.tan(fovY / 2)
  out.fill(0)
  out[0] = f / aspect
  out[5] = f
  out[10] = (far + near) / (near - far)
  out[11] = -1
  out[14] = (2 * far * near) / (near - far)
}

/** A rotation-only view matrix from camera axes right, up, back (9 numbers). */
export function viewFromBasis(out: Float32Array, b: Float32Array): void {
  out[0] = b[0]
  out[4] = b[1]
  out[8] = b[2]
  out[1] = b[3]
  out[5] = b[4]
  out[9] = b[5]
  out[2] = b[6]
  out[6] = b[7]
  out[10] = b[8]
  out[3] = 0
  out[7] = 0
  out[11] = 0
  out[12] = 0
  out[13] = 0
  out[14] = 0
  out[15] = 1
}

/** out = a × b. `out` must not be `a` or `b`. */
export function mul4(out: Float32Array, a: Float32Array, b: Float32Array): void {
  for (let c = 0; c < 4; c++) {
    const b0 = b[c * 4]
    const b1 = b[c * 4 + 1]
    const b2 = b[c * 4 + 2]
    const b3 = b[c * 4 + 3]
    out[c * 4] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3
    out[c * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3
    out[c * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3
    out[c * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3
  }
}

/**
 * The six clip planes of a view-projection matrix as (nx, ny, nz, d) with
 * inward normals: a point p is inside when n·p + d ≥ 0 for all six.
 */
export function frustumPlanes(out: Float32Array, m: Float32Array): void {
  for (let i = 0; i < 6; i++) {
    const row = i >> 1
    const s = i & 1 ? -1 : 1
    out[i * 4] = m[3] + s * m[row]
    out[i * 4 + 1] = m[7] + s * m[4 + row]
    out[i * 4 + 2] = m[11] + s * m[8 + row]
    out[i * 4 + 3] = m[15] + s * m[12 + row]
  }
}

/** Whether an axis-aligned box touches the frustum (conservative). */
export function boxVisible(pl: Float32Array, x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): boolean {
  for (let i = 0; i < 6; i++) {
    const nx = pl[i * 4]
    const ny = pl[i * 4 + 1]
    const nz = pl[i * 4 + 2]
    const d = nx * (nx > 0 ? x1 : x0) + ny * (ny > 0 ? y1 : y0) + nz * (nz > 0 ? z1 : z0) + pl[i * 4 + 3]
    if (d < 0) return false
  }
  return true
}
