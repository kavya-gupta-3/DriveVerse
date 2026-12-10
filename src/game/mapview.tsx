/**
 * The big map: the whole screen, north up. Drag to move it, pinch or scroll
 * to zoom, tap a spot to see what is there and drop a waypoint on it. A side
 * list finds the places already visited; a layers menu turns the land, names,
 * garages and a grid on and off and sets how the little map behaves; a key
 * explains the colours.
 *
 * The view lives in a ref and is redrawn on the next animation frame when it
 * changes, so dragging never goes through a React render.
 */
import { useEffect, useMemo, useRef, useState, type PointerEvent as RPointer } from 'react'

import { N_VILLAGE } from './engine/consts'
import type { WorldGen } from './engine/gen'
import { MAP_LEGEND } from './engine/mapcolor'
import type { PlaceView } from './engine/types'
import type { MapTiles } from './maptiles'
import { drawMap, LAYER_GARAGES, LAYER_GRID, LAYER_LAND, LAYER_NAMES, type MapPoint } from './minimap'

function Icon({ d }: { d: string }) {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  )
}

const I_CLOSE = 'M6 6l12 12 M18 6L6 18'
const I_PLUS = 'M12 5v14 M5 12h14'
const I_MINUS = 'M5 12h14'
const I_LOCATE = 'M12 3v3 M12 18v3 M3 12h3 M18 12h3 M12 7a5 5 0 1 0 0 10 5 5 0 0 0 0-10z M12 10.5a1.5 1.5 0 1 0 0 3 1.5 1.5 0 0 0 0-3z'
const I_LAYERS = 'M12 3l9 5-9 5-9-5z M3 13l9 5 9-5'
const I_LIST = 'M8 6h12 M8 12h12 M8 18h12 M4 6h.01 M4 12h.01 M4 18h.01'
const I_KEY = 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M12 11v6 M12 7.5h.01'
const I_PIN = 'M12 21s-7-6-7-11a7 7 0 0 1 14 0c0 5-7 11-7 11z M12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z'
const I_GO = 'M5 12h14 M13 6l6 6-6 6'
const I_SEARCH = 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14z M20 20l-4-4'

/** Metres across the shorter side: from a few streets to a whole region. */
const SPAN_MIN = 350
const SPAN_MAX = 26000
const clampSpan = (s: number): number => (s < SPAN_MIN ? SPAN_MIN : s > SPAN_MAX ? SPAN_MAX : s)

/** Kept between openings: where the map was and how far out. */
const remembered = { span: 3000 }

export interface MapViewProps {
  gen: WorldGen
  tiles: MapTiles
  car: { x: number; z: number; yaw: number }
  places: PlaceView[]
  units: 'kmh' | 'mph'
  accent: string
  layers: number
  /** The little map: 0 turns with the car, 1 north up, 2 hidden. */
  mini: number
  pin: MapPoint | null
  onLayers: (layers: number) => void
  onMini: (mini: number) => void
  onPin: (p: MapPoint | null) => void
  onTravel: (p: PlaceView) => void
  onClose: () => void
}

interface Pick extends MapPoint {
  biome: string
  place: PlaceView | null
  /** A town not visited yet, by kind. */
  unknown: string
}

const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west']

function far(m: number, mph: boolean): string {
  if (mph) {
    const mi = m / 1609.344
    return mi < 0.2 ? `${Math.round(m * 1.09361 / 10) * 10} yd` : `${mi.toFixed(mi < 10 ? 1 : 0)} mi`
  }
  return m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} km`
}

/** "2.4 km north-east" from the car to a point (north is -z). */
export function bearing(fromX: number, fromZ: number, x: number, z: number, mph: boolean): string {
  const d = Math.hypot(x - fromX, z - fromZ)
  if (d < 15) return 'Here'
  const a = Math.atan2(x - fromX, -(z - fromZ))
  const k = ((Math.round(a / (Math.PI / 4)) % 8) + 8) % 8
  return `${far(d, mph)} ${COMPASS[k]}`
}

const KIND = ['Crossroads', 'Village', 'Town', 'City', 'Metropolis']

export function MapView(p: MapViewProps) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const scaleBar = useRef<HTMLElement>(null)
  const scaleText = useRef<HTMLSpanElement>(null)
  const centreText = useRef<HTMLSpanElement>(null)
  const view = useRef({ x: p.car.x, z: p.car.z, span: remembered.span })
  const [pick, setPick] = useState<Pick | null>(null)
  const [drawer, setDrawer] = useState<null | 'places' | 'layers' | 'key'>(null)
  const [filter, setFilter] = useState('')
  const mph = p.units === 'mph'

  // Everything the drawing needs, read through a ref so the redraw never goes stale.
  const live = useRef({ p, pick })
  live.current = { p, pick }
  const queued = useRef(0)

  const draw = (): void => {
    queued.current = 0
    const c = canvas.current
    if (!c) return
    const { p: q, pick: pk } = live.current
    const dpr = Math.min(2, window.devicePixelRatio || 1)
    const W = Math.max(1, Math.round(c.clientWidth * dpr))
    const H = Math.max(1, Math.round(c.clientHeight * dpr))
    if (c.width !== W || c.height !== H) {
      c.width = W
      c.height = H
    }
    const ctx = c.getContext('2d')
    if (!ctx) return
    const v = view.current
    drawMap(ctx, W, H, q.gen, {
      x: v.x, z: v.z, yaw: q.car.yaw, span: v.span, rotate: false, round: false, accent: q.accent,
      labels: q.places, tiles: q.tiles, cells: q.tiles.cells, layers: q.layers, car: q.car, pin: q.pin, pick: pk, unit: dpr,
    })
    // The scale bar: a round length about a fifth of the shorter side.
    const cssPerM = Math.min(c.clientWidth, c.clientHeight) / v.span
    const want = (Math.min(c.clientWidth, c.clientHeight) * 0.22) / cssPerM
    const unitM = mph ? 1609.344 : 1000
    const nice = [0.05, 0.1, 0.2, 0.25, 0.5, 1, 2, 5, 10]
    let len = nice[0]
    for (const n of nice) if (n * unitM <= want) len = n
    if (scaleBar.current) scaleBar.current.style.width = `${Math.round(len * unitM * cssPerM)}px`
    if (scaleText.current) scaleText.current.textContent = len < 1 ? (mph ? `${Math.round(len * 1760)} yd` : `${Math.round(len * 1000)} m`) : `${len} ${mph ? 'mi' : 'km'}`
    if (centreText.current) centreText.current.textContent = q.gen.biomeName(v.x, v.z)
  }
  const redraw = (): void => {
    if (!queued.current) queued.current = requestAnimationFrame(draw)
  }

  useEffect(() => {
    p.tiles.onTile = redraw
    const c = canvas.current
    const ro = c ? new ResizeObserver(redraw) : null
    if (c && ro) ro.observe(c)
    redraw()
    return () => {
      p.tiles.onTile = null
      ro?.disconnect()
      if (queued.current) cancelAnimationFrame(queued.current)
      queued.current = 0
      remembered.span = view.current.span
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.tiles])
  useEffect(redraw)

  /* ---- what is at a point ---------------------------------------------- */
  const pickAt = (x: number, z: number): void => {
    const g = p.gen
    const nd = g.nodeAt(x, z)
    let place: PlaceView | null = null
    let unknown = ''
    if (nd.kind >= N_VILLAGE && Math.abs(x - nd.x) < nd.R + 160 && Math.abs(z - nd.z) < nd.R + 160) {
      place = p.places.find((pl) => pl.i === nd.i && pl.j === nd.j) ?? null
      if (!place) unknown = KIND[nd.kind]
    }
    setPick({ x, z, biome: g.biomeName(x, z), place, unknown })
  }

  const focus = (x: number, z: number, span?: number): void => {
    view.current.x = x
    view.current.z = z
    if (span) view.current.span = clampSpan(span)
    redraw()
  }

  /* ---- pointers: drag, pinch, tap ---------------------------------------- */
  const ptrs = useRef(new Map<number, { x: number; y: number }>())
  const gesture = useRef({ x: 0, y: 0, vx: 0, vz: 0, span: 0, dist: 0, moved: 0, t: 0, mx: 0, my: 0 })
  const metresPerCss = (): number => {
    const c = canvas.current
    return c ? view.current.span / Math.min(c.clientWidth, c.clientHeight) : 1
  }
  const worldAt = (cx: number, cy: number): MapPoint => {
    const c = canvas.current as HTMLCanvasElement
    const r = c.getBoundingClientRect()
    const k = metresPerCss()
    return { x: view.current.x + (cx - r.left - r.width / 2) * k, z: view.current.z + (cy - r.top - r.height / 2) * k }
  }
  const startGesture = (): void => {
    const g = gesture.current
    const pts = [...ptrs.current.values()]
    g.vx = view.current.x
    g.vz = view.current.z
    g.span = view.current.span
    if (pts.length >= 2) {
      g.mx = (pts[0].x + pts[1].x) / 2
      g.my = (pts[0].y + pts[1].y) / 2
      g.dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)
    } else if (pts.length === 1) {
      g.x = pts[0].x
      g.y = pts[0].y
    }
  }
  const onDown = (e: RPointer<HTMLCanvasElement>): void => {
    e.currentTarget.setPointerCapture(e.pointerId)
    ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (ptrs.current.size === 1) {
      gesture.current.moved = 0
      gesture.current.t = performance.now()
    } else gesture.current.moved = 99
    startGesture()
  }
  const onMove = (e: RPointer<HTMLCanvasElement>): void => {
    const pt = ptrs.current.get(e.pointerId)
    if (!pt) return
    pt.x = e.clientX
    pt.y = e.clientY
    const g = gesture.current
    const pts = [...ptrs.current.values()]
    const k = metresPerCss()
    if (pts.length >= 2) {
      const d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y)
      const mx = (pts[0].x + pts[1].x) / 2
      const my = (pts[0].y + pts[1].y) / 2
      const span = clampSpan(g.span * (g.dist / Math.max(1, d)))
      // Keep the ground under the fingers' midpoint where it was, then follow the midpoint.
      const c = canvas.current as HTMLCanvasElement
      const r = c.getBoundingClientRect()
      const k0 = g.span / Math.min(r.width, r.height)
      const k1 = span / Math.min(r.width, r.height)
      const ax = g.vx + (g.mx - r.left - r.width / 2) * k0
      const az = g.vz + (g.my - r.top - r.height / 2) * k0
      view.current.span = span
      view.current.x = ax - (mx - r.left - r.width / 2) * k1
      view.current.z = az - (my - r.top - r.height / 2) * k1
    } else {
      const dx = e.clientX - g.x
      const dy = e.clientY - g.y
      g.moved = Math.max(g.moved, Math.hypot(dx, dy))
      view.current.x = g.vx - dx * k
      view.current.z = g.vz - dy * k
    }
    redraw()
  }
  const onUp = (e: RPointer<HTMLCanvasElement>): void => {
    if (!ptrs.current.has(e.pointerId)) return
    ptrs.current.delete(e.pointerId)
    const g = gesture.current
    if (ptrs.current.size === 0 && g.moved < 7 && performance.now() - g.t < 600 && e.type === 'pointerup') {
      const w = worldAt(e.clientX, e.clientY)
      pickAt(w.x, w.z)
      setDrawer(null)
    }
    startGesture()
  }
  const zoomAt = (factor: number, cx?: number, cy?: number): void => {
    const v = view.current
    const span = clampSpan(v.span * factor)
    if (cx !== undefined && cy !== undefined) {
      const a = worldAt(cx, cy)
      const t = span / v.span
      v.x = a.x + (v.x - a.x) * t
      v.z = a.z + (v.z - a.z) * t
    }
    v.span = span
    redraw()
  }

  // Wheel zoom must be able to stop the page scrolling, so it is a native listener.
  useEffect(() => {
    const c = canvas.current
    if (!c) return
    const wheel = (e: WheelEvent): void => {
      e.preventDefault()
      zoomAt(Math.exp(Math.max(-1, Math.min(1, e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0018)))), e.clientX, e.clientY)
    }
    c.addEventListener('wheel', wheel, { passive: false })
    return () => c.removeEventListener('wheel', wheel)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Keys: + and - zoom, arrows move, C finds the car, Esc or M closes.
  useEffect(() => {
    const key = (e: KeyboardEvent): void => {
      const t = e.target as HTMLElement | null
      if (t && t.tagName === 'INPUT') {
        if (e.code === 'Escape') (t as HTMLInputElement).blur()
        return
      }
      const k = metresPerCss() * 80
      if (e.code === 'Escape' || e.code === 'KeyM') {
        if (drawer && e.code === 'Escape') setDrawer(null)
        else p.onClose()
      } else if (e.code === 'Equal' || e.code === 'NumpadAdd') zoomAt(0.7)
      else if (e.code === 'Minus' || e.code === 'NumpadSubtract') zoomAt(1 / 0.7)
      else if (e.code === 'ArrowLeft' || e.code === 'KeyA') focus(view.current.x - k, view.current.z)
      else if (e.code === 'ArrowRight' || e.code === 'KeyD') focus(view.current.x + k, view.current.z)
      else if (e.code === 'ArrowUp' || e.code === 'KeyW') focus(view.current.x, view.current.z - k)
      else if (e.code === 'ArrowDown' || e.code === 'KeyS') focus(view.current.x, view.current.z + k)
      else if (e.code === 'KeyC') focus(p.car.x, p.car.z)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  })

  const list = useMemo(() => {
    const f = filter.trim().toLowerCase()
    return f ? p.places.filter((pl) => pl.name.toLowerCase().includes(f) || pl.kind.toLowerCase().includes(f)) : p.places
  }, [filter, p.places])

  const toggle = (bit: number): void => p.onLayers(p.layers ^ bit)
  const pinHere = pick && p.pin && Math.hypot(pick.x - p.pin.x, pick.z - p.pin.z) < 1
  const pickTitle = pick ? (pick.place ? pick.place.name : pick.unknown ? `A ${pick.unknown.toLowerCase()} you have not visited` : pick.biome) : ''
  const pickSub = pick ? [pick.place ? pick.place.kind : '', pick.place || pick.unknown ? pick.biome : '', bearing(p.car.x, p.car.z, pick.x, pick.z, mph)].filter(Boolean).join(' · ') : ''

  return (
    <div className="dvmv" role="dialog" aria-label="Map">
      <canvas
        ref={canvas}
        className="dvmv__canvas"
        aria-label="Map of the world, north up. Drag to move, pinch or scroll to zoom, tap a place for details."
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onDoubleClick={(e) => zoomAt(0.5, e.clientX, e.clientY)}
      />

      <div className="dvmv__top">
        <div className="dvmv__title">
          <h2>Map</h2>
          <span ref={centreText} className="dvmv__centre" />
        </div>
        <div className="dvmv__tools">
          <button type="button" className={drawer === 'places' ? 'dvmv__tool dvmv__tool--on' : 'dvmv__tool'} aria-pressed={drawer === 'places'} onClick={() => setDrawer(drawer === 'places' ? null : 'places')}>
            <Icon d={I_LIST} /><span>Places</span>
          </button>
          <button type="button" className={drawer === 'layers' ? 'dvmv__tool dvmv__tool--on' : 'dvmv__tool'} aria-pressed={drawer === 'layers'} onClick={() => setDrawer(drawer === 'layers' ? null : 'layers')}>
            <Icon d={I_LAYERS} /><span>Layers</span>
          </button>
          <button type="button" className={drawer === 'key' ? 'dvmv__tool dvmv__tool--on' : 'dvmv__tool'} aria-pressed={drawer === 'key'} onClick={() => setDrawer(drawer === 'key' ? null : 'key')}>
            <Icon d={I_KEY} /><span>Key</span>
          </button>
          <button type="button" className="dvb" aria-label="Close the map" title="Close (M)" onClick={p.onClose}><Icon d={I_CLOSE} /></button>
        </div>
      </div>

      <div className="dvmv__side">
        <button type="button" className="dvb" aria-label="Zoom in" title="Zoom in (+)" onClick={() => zoomAt(0.6)}><Icon d={I_PLUS} /></button>
        <button type="button" className="dvb" aria-label="Zoom out" title="Zoom out (-)" onClick={() => zoomAt(1 / 0.6)}><Icon d={I_MINUS} /></button>
        <button type="button" className="dvb" aria-label="Show my car" title="My car (C)" onClick={() => focus(p.car.x, p.car.z)}><Icon d={I_LOCATE} /></button>
        {p.pin && <button type="button" className="dvb dvmv__pinbtn" aria-label="Show the waypoint" title="Waypoint" onClick={() => p.pin && focus(p.pin.x, p.pin.z)}><Icon d={I_PIN} /></button>}
      </div>

      <div className="dvmv__scale" aria-hidden="true">
        <span ref={scaleText} />
        <i ref={scaleBar} />
      </div>

      {drawer === 'places' && (
        <div className="dvmv__drawer" role="region" aria-label="Places">
          <h3>Places you have found</h3>
          <label className="dvmv__search">
            <Icon d={I_SEARCH} />
            <input value={filter} onChange={(e) => setFilter(e.currentTarget.value)} placeholder="Find a place" aria-label="Find a place" spellCheck={false} />
          </label>
          <div className="dvmv__list">
            {list.length === 0 && <p className="dvmv__empty">{p.places.length ? 'Nothing by that name.' : 'Drive into a village, town or city and it shows up here.'}</p>}
            {list.map((pl) => {
              const nd = p.gen.node(pl.i, pl.j)
              return (
                <div key={`${pl.i},${pl.j}`} className="dvmv__row">
                  <button
                    type="button"
                    className="dvmv__rowmain"
                    onClick={() => {
                      focus(nd.x, nd.z, Math.min(view.current.span, Math.max(1400, nd.R * 5)))
                      setPick({ x: nd.x, z: nd.z, biome: p.gen.biomeName(nd.x, nd.z), place: pl, unknown: '' })
                      if (window.innerWidth < 700) setDrawer(null)
                    }}
                  >
                    <b>{pl.name}</b>
                    <span>{pl.kind} · {bearing(p.car.x, p.car.z, nd.x, nd.z, mph)}</span>
                  </button>
                  {pl.hasGarage && <button type="button" className="dvmv__go" onClick={() => p.onTravel(pl)}>Go<Icon d={I_GO} /></button>}
                </div>
              )
            })}
          </div>
        </div>
      )}

      {drawer === 'layers' && (
        <div className="dvmv__drawer" role="region" aria-label="Layers">
          <h3>On the map</h3>
          {([[LAYER_LAND, 'Land and water', 'Colours for every landscape, with hills shaded'], [LAYER_NAMES, 'Place names', 'Villages, towns and cities you have found'], [LAYER_GARAGES, 'Garages', 'Where you can change car and travel from'], [LAYER_GRID, 'Grid', 'Lines a round distance apart']] as [number, string, string][]).map(([bit, name, note]) => (
            <button key={bit} type="button" className="dvmv__switch" role="switch" aria-checked={(p.layers & bit) !== 0} onClick={() => toggle(bit)}>
              <span><b>{name}</b><small>{note}</small></span>
              <i />
            </button>
          ))}
          <h3>Little map</h3>
          <div className="dvmv__seg" role="group" aria-label="Little map">
            {([[0, 'Turns'], [1, 'North up'], [2, 'Hidden']] as [number, string][]).map(([v, t]) => (
              <button key={v} type="button" className={p.mini === v ? 'dvmv__opt dvmv__opt--on' : 'dvmv__opt'} aria-pressed={p.mini === v} onClick={() => p.onMini(v)}>{t}</button>
            ))}
          </div>
          {p.pin && <button type="button" className="dvmv__wide" onClick={() => p.onPin(null)}>Remove the waypoint</button>}
        </div>
      )}

      {drawer === 'key' && (
        <div className="dvmv__drawer" role="region" aria-label="Key">
          <h3>Land</h3>
          <div className="dvmv__legend">
            {MAP_LEGEND.map((l) => (
              <span key={l.name}><i style={{ background: `rgb(${l.rgb[0]} ${l.rgb[1]} ${l.rgb[2]})` }} />{l.name}</span>
            ))}
          </div>
          <h3>Roads and marks</h3>
          <div className="dvmv__legend dvmv__legend--marks">
            <span><i className="dvmv__k dvmv__k--high" />Highway</span>
            <span><i className="dvmv__k dvmv__k--super" />Super highway</span>
            <span><i className="dvmv__k dvmv__k--road" />Road and street</span>
            <span><i className="dvmv__k dvmv__k--dirt" />Dirt track</span>
            <span><i className="dvmv__k dvmv__k--you" />You</span>
            <span><i className="dvmv__k dvmv__k--garage" />Garage</span>
            <span><i className="dvmv__k dvmv__k--pin" />Waypoint</span>
          </div>
          <p className="dvmv__help">Drag to move · pinch, scroll or +/− to zoom · tap anywhere for details and to set a waypoint.</p>
        </div>
      )}

      {pick && (
        <div className="dvmv__card" role="region" aria-label="Selected spot">
          <div className="dvmv__cardtext">
            <b>{pickTitle}</b>
            <span>{pickSub}</span>
          </div>
          <div className="dvmv__cardbtns">
            {pick.place?.hasGarage && <button type="button" className="dvmv__go" onClick={() => pick.place && p.onTravel(pick.place)}>Travel<Icon d={I_GO} /></button>}
            {pinHere
              ? <button type="button" className="dvmv__btn" onClick={() => p.onPin(null)}>Remove waypoint</button>
              : <button type="button" className="dvmv__btn dvmv__btn--pin" onClick={() => p.onPin({ x: pick.x, z: pick.z })}><Icon d={I_PIN} />Set waypoint</button>}
            <button type="button" className="dvb" aria-label="Close" onClick={() => setPick(null)}><Icon d={I_CLOSE} /></button>
          </div>
        </div>
      )}
    </div>
  )
}
