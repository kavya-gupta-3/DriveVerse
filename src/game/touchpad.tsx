/**
 * The on-screen controls on a phone or tablet, in the layout the player picks
 * (Menu → Controls). Each control follows its own finger, so a thumb can steer
 * while the other holds a pedal. The steering sits on the side of the hand
 * that steers and the pedals on the other; the whole set can be made larger
 * or smaller and more or less see-through.
 *
 * Steering is handed to Input as -1..1 (the car's own steering rate smooths a
 * button's full lock as it does a key's); gas and brake as 0..1.
 */
import { useLayoutEffect, useRef, useState, type PointerEvent as RPointer, type ReactNode, type RefObject } from 'react'

import { haptics } from '../app/platform'
import type { PadLayout } from './engine/types'
import type { Input } from './input'

export interface PadInfo {
  id: PadLayout
  name: string
  line: string
}

/** The layouts as the menu lists them. */
export const PADS: PadInfo[] = [
  { id: 'pedals', name: 'Slider & pedals', line: 'Slide one thumb to steer; pedals under the other.' },
  { id: 'arrows', name: 'Arrow buttons', line: 'Left and right buttons under one thumb, go and brake under the other.' },
  { id: 'wheel', name: 'Steering wheel', line: 'Turn a wheel with your thumb; it springs back when you let go.' },
  { id: 'stick', name: 'Joystick', line: 'A stick appears where your thumb lands; push it to steer.' },
  { id: 'thumb', name: 'One thumb', line: 'One stick does it all: sideways steers, up goes, down brakes.' },
  { id: 'drag', name: 'Drag to steer', line: 'Drag a thumb sideways anywhere on your side of the screen.' },
  { id: 'sides', name: 'Hold the sides', line: 'The car drives itself on; hold a side to turn, both to brake.' },
  { id: 'tilt', name: 'Tilt', line: 'Tip the device like a wheel; pedals under your thumb.' },
]

/** The short line shown at the start of a drive. */
export function padHint(layout: PadLayout, autoGas: boolean): string {
  const go = autoGas ? 'The car drives on by itself; brake to slow and reverse.' : 'Pedals: go and brake.'
  switch (layout) {
    case 'arrows': return `Arrow buttons steer. ${autoGas ? go : 'Up to go, down to brake.'}`
    case 'wheel': return `Turn the wheel to steer. ${go}`
    case 'stick': return `Push the stick to steer. ${go}`
    case 'thumb': return 'One stick: sideways steers, up goes, down brakes and reverses.'
    case 'drag': return `Drag sideways on your side of the screen to steer. ${go}`
    case 'sides': return 'The car drives on by itself. Hold the left or right half to turn, both halves to brake.'
    case 'tilt': return `Tilt the device to steer. ${go} Tap the tilt gauge to set straight ahead.`
    default: return `Slide the pad to steer. ${go} Drag the view to look around.`
  }
}

/* ---- icons ------------------------------------------------------------- */

function Icon({ d, size = 22 }: { d: string; size?: number }) {
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  )
}
const I_LEFT = 'M15.5 5l-7 7 7 7'
const I_RIGHT = 'M8.5 5l7 7-7 7'
const I_UP = 'M5 15l7-7 7 7'
const I_DOWN = 'M5 9l7 7 7-7'
const I_RESET = 'M4 12a8 8 0 1 0 2.6-5.9 M4 4v5h5'
const I_HORN = 'M4 10v4h3l6 4V6l-6 4z M17 9a4 4 0 0 1 0 6'

/* ---- the layouts -------------------------------------------------------- */

export interface TouchPadProps {
  input: Input
  layout: PadLayout
  hand: 'left' | 'right'
  /** 0..100. */
  size: number
  /** 0..100. */
  alpha: number
  /** The car has nitro (switched on): a button for it. */
  nitro: boolean
  /** The car drives on by itself: the go pedal is not needed. */
  autoGas: boolean
  nitroRef: RefObject<HTMLButtonElement>
  tiltRef: RefObject<HTMLSpanElement>
  onReset: () => void
  onCentre: () => void
}

const clamp1 = (v: number): number => (v < -1 ? -1 : v > 1 ? 1 : v)

interface Box {
  l: number
  t: number
  r: number
  b: number
}
const hits = (a: Box, b: Box, gap: number): boolean => a.l < b.r + gap && b.l < a.r + gap && a.t < b.b + gap && b.t < a.b + gap

/** Smallest scale the controls are ever squeezed to, whatever the screen. */
const K_MIN = 0.7

/**
 * The largest scale, up to `want`, at which the control groups (bottom corners, growing from them) clear each other
 * and the HUD round them: the minimap and place box top left, the button rail top right and, when it sits low, the
 * speedometer. Groups are measured at their own size (offsetWidth ignores the scale). Sets the HUD's `--pad-top`
 * (how high the controls reach in the middle of the screen, for the prompt and hints) and lifts the speedometer over
 * them when there is no room for it beside them.
 */
function fitPad(wrap: HTMLElement, want: number): number {
  const hud = wrap.parentElement
  if (!hud) return want
  const W = hud.clientWidth
  const H = hud.clientHeight
  if (W < 50 || H < 50) return want
  const hr = hud.getBoundingClientRect()
  const box = (el: Element | null): Box | null => {
    if (!el) return null
    const r = el.getBoundingClientRect()
    if (r.width < 1 || r.height < 1) return null
    return { l: r.left - hr.left, t: r.top - hr.top, r: r.right - hr.left, b: r.bottom - hr.top }
  }
  const speedEl = hud.querySelector<HTMLElement>('.dvh__speed')
  if (speedEl) speedEl.style.bottom = ''
  const tops = [box(hud.querySelector('.dvh__tl')), box(hud.querySelector('.dvh__btns'))].filter((b): b is Box => b !== null)
  const speed = box(speedEl)
  const groups = Array.from(wrap.children).filter((e): e is HTMLElement => e instanceof HTMLElement && e.classList.contains('dvt'))
  // Each group as it stands at scale k, from its own corner (16 px up, 12 px in).
  const at = (g: HTMLElement, k: number): Box => {
    const w = g.offsetWidth * k
    const h = g.offsetHeight * k
    const left = g.classList.contains('dvt--left')
    const l = left ? 12 : W - 12 - w
    return { l, t: H - 16 - h, r: l + w, b: H - 16 }
  }
  const fits = (k: number, withSpeed: boolean): boolean => {
    const bs = groups.map((g) => at(g, k))
    for (let i = 0; i < bs.length; i++) {
      if (bs[i].t < 4) return false
      for (let j = i + 1; j < bs.length; j++) if (hits(bs[i], bs[j], 10)) return false
      for (const o of tops) if (hits(bs[i], o, 8)) return false
      if (withSpeed && speed && hits(bs[i], speed, 6)) return false
    }
    return true
  }
  let k = want
  let lifted = false
  while (k > K_MIN && !fits(k, true)) k = Math.max(K_MIN, k - 0.025)
  if (!fits(k, true) && speed) {
    // No room for the speedometer between the groups at any size: keep the size the player chose (as far as the
    // rest allows) and stand the speedometer over the controls instead.
    k = want
    while (k > K_MIN && !fits(k, false)) k = Math.max(K_MIN, k - 0.025)
    lifted = true
  }
  // How high the controls reach where they cross the middle third of the screen (the prompt and hints live there):
  // each button and slider at size k, not its group's box, which is mostly air over the pedals.
  let mid = 0
  let under = 0
  for (const g of groups) {
    const b = at(g, k)
    if (speed && b.r > speed.l - 6 && b.l < speed.r + 6) under = Math.max(under, H - b.t)
    const gr = g.getBoundingClientRect()
    const s = k / Math.max(0.01, gr.width / Math.max(1, g.offsetWidth))
    for (const c of Array.from(g.querySelectorAll('button, [role="slider"]'))) {
      const cr = c.getBoundingClientRect()
      if (cr.width < 1 || cr.height < 1) continue
      const l = b.l + (cr.left - gr.left) * s
      const t = b.t + (cr.top - gr.top) * s
      if (l + cr.width * s > W / 3 && l < (W * 2) / 3) mid = Math.max(mid, H - t)
    }
  }
  hud.style.setProperty('--pad-top', `${Math.round(mid)}px`)
  if (lifted && speedEl && speed && under > 0) speedEl.style.bottom = `${Math.round(under + 8)}px`
  return k
}
/** A dead zone, then the rest stretched back over 0..1. */
const dead = (v: number, z: number): number => (Math.abs(v) <= z ? 0 : (Math.sign(v) * (Math.abs(v) - z)) / (1 - z))

export function TouchPad(p: TouchPadProps) {
  const { input } = p
  const want = 0.75 + (p.size / 100) * 0.6
  // The size the player chose, as far as the screen has room for it (see fitPad).
  const wrap = useRef<HTMLDivElement>(null)
  const [k, setK] = useState(want)
  useLayoutEffect(() => {
    const el = wrap.current
    const hud = el?.parentElement
    if (!el || !hud) return
    const fit = (): void => {
      const next = fitPad(el, want)
      setK((old) => (Math.abs(old - next) > 0.004 ? next : old))
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(hud)
    for (const c of Array.from(el.children)) ro.observe(c)
    const top = hud.querySelector('.dvh__tl')
    if (top) ro.observe(top)
    return () => {
      ro.disconnect()
      hud.style.removeProperty('--pad-top')
      const sp = hud.querySelector<HTMLElement>('.dvh__speed')
      if (sp) sp.style.bottom = ''
    }
  }, [want, p.layout, p.hand, p.nitro, p.autoGas])
  const look = { ['--pad-k' as string]: k, opacity: 0.3 + (p.alpha / 100) * 0.7 }
  const steerSide = p.hand
  const driveSide = p.hand === 'left' ? 'right' : 'left'

  // A held button: the car hears it the moment the finger lands, the button shows it pressed then (not through
  // CSS :active, which follows one finger only and comes late on a phone), and a short tick says it took.
  const hold = (set: (on: boolean) => void) => {
    const off = (e: RPointer<HTMLElement>): void => {
      if (!e.currentTarget.hasAttribute('data-held')) return
      e.currentTarget.removeAttribute('data-held')
      set(false)
    }
    return {
      onPointerDown: (e: RPointer<HTMLElement>) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        set(true)
        e.currentTarget.setAttribute('data-held', '')
        haptics.tap()
      },
      onPointerUp: off,
      onPointerCancel: off,
      onLostPointerCapture: off,
      onContextMenu: (e: { preventDefault(): void }) => e.preventDefault(),
    }
  }
  // A tapped button (back on the road): pressed while the finger is on it; it acts as the finger lifts.
  const tap = {
    onPointerDown: (e: RPointer<HTMLElement>) => {
      e.currentTarget.setAttribute('data-held', '')
      haptics.tap()
    },
    onPointerUp: (e: RPointer<HTMLElement>) => e.currentTarget.removeAttribute('data-held'),
    onPointerCancel: (e: RPointer<HTMLElement>) => e.currentTarget.removeAttribute('data-held'),
    onPointerLeave: (e: RPointer<HTMLElement>) => e.currentTarget.removeAttribute('data-held'),
  }

  /* Arrow buttons: both held cancel out. */
  const arrows = useRef({ l: false, r: false })
  const arrow = (side: 'l' | 'r', on: boolean): void => {
    const a = arrows.current
    a[side] = on
    input.setTouchSteer(a.l || a.r ? (a.r ? 1 : 0) - (a.l ? 1 : 0) : null)
  }

  /* The halves of the screen, for Hold the sides: the fingers on each, so a second thumb on one half is not lost. */
  const sides = useRef({ l: new Set<number>(), r: new Set<number>() })
  const sideSet = (): void => {
    const l = sides.current.l.size > 0
    const r = sides.current.r.size > 0
    input.setTouchBrake(l && r)
    input.setTouchSteer(l === r ? null : r ? 0.85 : -0.85)
  }
  const half = (s: 'l' | 'r') => {
    const off = (e: RPointer<HTMLDivElement>): void => {
      sides.current[s].delete(e.pointerId)
      sideSet()
    }
    return {
      onPointerDown: (e: RPointer<HTMLDivElement>) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        sides.current[s].add(e.pointerId)
        sideSet()
      },
      onPointerUp: off,
      onPointerCancel: off,
      onLostPointerCapture: off,
      onContextMenu: (e: { preventDefault(): void }) => e.preventDefault(),
    }
  }

  /* The slider. */
  const knob = useRef<HTMLSpanElement>(null)
  const slide = (e: RPointer<HTMLDivElement>): void => {
    const r = e.currentTarget.getBoundingClientRect()
    const v = dead(clamp1((e.clientX - (r.left + r.width / 2)) / (r.width * 0.42)), 0.06)
    input.setTouchSteer(v)
    if (knob.current) knob.current.style.left = `${50 + v * 38}%`
  }
  const slideEnd = (): void => {
    input.setTouchSteer(null)
    if (knob.current) knob.current.style.left = '50%'
  }

  /* The wheel: turned by the finger's angle round its middle, up to 125 degrees either way. */
  const wheelEl = useRef<HTMLDivElement>(null)
  const wheel = useRef({ a: 0, turn: 0 })
  const LOCK = 2.2
  const angle = (e: RPointer<HTMLDivElement>): number | null => {
    const r = e.currentTarget.getBoundingClientRect()
    const x = e.clientX - (r.left + r.width / 2)
    const y = e.clientY - (r.top + r.height / 2)
    return x * x + y * y < (r.width * 0.12) ** 2 ? null : Math.atan2(y, x)
  }
  const wheelDown = (e: RPointer<HTMLDivElement>): void => {
    e.currentTarget.setPointerCapture(e.pointerId)
    wheel.current.a = angle(e) ?? wheel.current.a
    if (wheelEl.current) wheelEl.current.style.transition = 'none'
  }
  const wheelMove = (e: RPointer<HTMLDivElement>): void => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
    const a = angle(e)
    if (a === null) return
    const w = wheel.current
    let d = a - w.a
    if (d > Math.PI) d -= Math.PI * 2
    else if (d < -Math.PI) d += Math.PI * 2
    w.a = a
    w.turn = Math.max(-LOCK, Math.min(LOCK, w.turn + d))
    input.setTouchSteer(dead(w.turn / LOCK, 0.03))
    if (wheelEl.current) wheelEl.current.style.transform = `rotate(${w.turn}rad)`
  }
  const wheelEnd = (): void => {
    wheel.current.turn = 0
    input.setTouchSteer(null)
    if (wheelEl.current) {
      wheelEl.current.style.transition = 'transform 0.18s ease-out'
      wheelEl.current.style.transform = 'rotate(0rad)'
    }
  }

  /* The stick: its base comes to where the thumb lands. */
  const base = useRef<HTMLSpanElement>(null)
  const nub = useRef<HTMLSpanElement>(null)
  const stick = useRef({ x: 0, y: 0, r: 50 })
  const stickDown = (e: RPointer<HTMLDivElement>): void => {
    e.currentTarget.setPointerCapture(e.pointerId)
    const z = e.currentTarget.getBoundingClientRect()
    const b = base.current
    const rad = b ? b.offsetWidth / 2 : 60
    // The base stays whole inside the zone.
    const x = Math.max(z.left + rad, Math.min(z.right - rad, e.clientX))
    const y = Math.max(z.top + rad, Math.min(z.bottom - rad, e.clientY))
    stick.current = { x, y, r: rad * 0.72 }
    if (b) {
      b.style.left = `${x - z.left}px`
      b.style.top = `${y - z.top}px`
      b.classList.add('dvs__base--on')
    }
    stickMove(e, true)
  }
  const stickMove = (e: RPointer<HTMLDivElement>, force = false): void => {
    if (!force && !e.currentTarget.hasPointerCapture(e.pointerId)) return
    const s = stick.current
    let dx = (e.clientX - s.x) / s.r
    let dy = (e.clientY - s.y) / s.r
    const len = Math.hypot(dx, dy)
    if (len > 1) {
      dx /= len
      dy /= len
    }
    if (nub.current) nub.current.style.transform = `translate(${dx * s.r}px, ${dy * s.r}px)`
    const sx = dead(dx, 0.1)
    input.setTouchSteer(Math.sign(sx) * Math.abs(sx) * (0.55 + 0.45 * Math.abs(sx)))
    if (p.layout === 'thumb') {
      // Up goes, down brakes; a little dead band so steering alone does not creep.
      const g = dead(-dy, 0.18)
      input.setTouchGas(g > 0 ? Math.min(1, g * 1.25) : 0)
      input.setTouchBrake(g < 0 ? Math.min(1, -g * 1.25) : 0)
    }
  }
  const stickEnd = (): void => {
    input.setTouchSteer(null)
    if (p.layout === 'thumb') {
      input.setTouchGas(0)
      input.setTouchBrake(0)
    }
    if (nub.current) nub.current.style.transform = ''
    const b = base.current
    if (b) {
      b.style.left = ''
      b.style.top = ''
      b.classList.remove('dvs__base--on')
    }
  }

  /* Drag to steer: how far sideways from where the thumb went down; dragging past full lock moves that place along. */
  const drag = useRef({ x0: 0 })
  const mark = useRef<HTMLSpanElement>(null)
  const dragDown = (e: RPointer<HTMLDivElement>): void => {
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current.x0 = e.clientX
    const m = mark.current
    if (m) {
      const z = e.currentTarget.getBoundingClientRect()
      m.style.left = `${e.clientX - z.left}px`
      m.style.top = `${e.clientY - z.top}px`
      m.style.setProperty('--d', '0px')
      m.hidden = false
    }
    input.setTouchSteer(0)
  }
  const dragMove = (e: RPointer<HTMLDivElement>): void => {
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
    const full = 80 * k
    const d = drag.current
    let off = e.clientX - d.x0
    if (off > full) {
      d.x0 = e.clientX - full
      off = full
    } else if (off < -full) {
      d.x0 = e.clientX + full
      off = -full
    }
    input.setTouchSteer(dead(off / full, 0.05))
    const m = mark.current
    if (m) {
      const z = e.currentTarget.getBoundingClientRect()
      m.style.left = `${d.x0 - z.left}px`
      m.style.setProperty('--d', `${off}px`)
    }
  }
  const dragEnd = (): void => {
    input.setTouchSteer(null)
    if (mark.current) mark.current.hidden = true
  }

  /* ---- the pieces ------------------------------------------------------ */

  const nitroBtn = p.nitro ? (
    <button type="button" ref={p.nitroRef} className="dvt__nitro" aria-label="Nitro (hold)" {...hold((on) => input.setTouchBoost(on))}>N₂O</button>
  ) : null
  const handBtn = <button type="button" className="dvb dvt__small" aria-label="Handbrake" {...hold((on) => input.setTouchHandbrake(on))}>P</button>
  const resetBtn = <button type="button" className="dvb dvt__small" aria-label="Back on the road" onClick={p.onReset} {...tap}><Icon d={I_RESET} /></button>
  const hornBtn = <button type="button" className="dvb dvt__small" aria-label="Horn" {...hold((on) => input.setHorn(on))}><Icon d={I_HORN} /></button>

  /** Brake and go, with the handbrake and back-on-the-road above them, and the nitro inside. */
  const pedals = (
    <div className={`dvt dvt--${driveSide} dvt--drive`} style={look}>
      {nitroBtn && <div className="dvt__col dvt__col--nitro">{nitroBtn}</div>}
      <div className="dvt__col">
        {handBtn}
        <button type="button" className="dvt__pedal dvt__pedal--brake" aria-label="Brake and reverse" {...hold((on) => input.setTouchBrake(on))}><Icon d={I_DOWN} /></button>
      </div>
      <div className="dvt__col">
        {resetBtn}
        {p.autoGas
          ? <span className="dvt__auto" aria-hidden="true">AUTO</span>
          : <button type="button" className="dvt__pedal dvt__pedal--gas" aria-label="Accelerate" {...hold((on) => input.setTouchGas(on))}><Icon d={I_UP} /></button>}
      </div>
    </div>
  )

  let steer: ReactNode = null
  let drive: ReactNode = pedals
  let zones: ReactNode = null

  switch (p.layout) {
    case 'arrows':
      steer = (
        <div className={`dvt dvt--${steerSide}`} style={look}>
          <button type="button" className="dvt__arrow" aria-label="Steer left" {...hold((on) => arrow('l', on))}><Icon d={I_LEFT} size={34} /></button>
          <button type="button" className="dvt__arrow" aria-label="Steer right" {...hold((on) => arrow('r', on))}><Icon d={I_RIGHT} size={34} /></button>
          <div className="dvt__col dvt__col--mini">{hornBtn}</div>
        </div>
      )
      drive = (
        <div className={`dvt dvt--${driveSide} dvt--drive`} style={look}>
          <div className="dvt__col">
            {nitroBtn}
            {handBtn}
            {resetBtn}
          </div>
          <div className="dvt__col">
            {p.autoGas
              ? <span className="dvt__auto dvt__auto--round" aria-hidden="true">AUTO</span>
              : <button type="button" className="dvt__arrow dvt__arrow--go" aria-label="Accelerate" {...hold((on) => input.setTouchGas(on))}><Icon d={I_UP} size={34} /></button>}
            <button type="button" className="dvt__arrow" aria-label="Brake and reverse" {...hold((on) => input.setTouchBrake(on))}><Icon d={I_DOWN} size={34} /></button>
          </div>
        </div>
      )
      break
    case 'wheel':
      steer = (
        <div className={`dvt dvt--${steerSide} dvt--out`} style={look}>
          <div
            className="dvt__wheelzone"
            role="slider"
            aria-label="Steering wheel"
            aria-valuemin={-1}
            aria-valuemax={1}
            aria-valuenow={0}
            onPointerDown={wheelDown}
            onPointerMove={wheelMove}
            onPointerUp={wheelEnd}
            onPointerCancel={wheelEnd}
            onLostPointerCapture={wheelEnd}
          >
            <div ref={wheelEl} className="dvt__wheel">
              <svg viewBox="0 0 100 100" aria-hidden="true">
                <circle cx="50" cy="50" r="42" fill="none" stroke="currentColor" strokeWidth="9" />
                <circle cx="50" cy="50" r="11" fill="currentColor" />
                <path d="M8 52 L39 52 M61 52 L92 52 M50 61 L50 92" stroke="currentColor" strokeWidth="8" strokeLinecap="round" />
                <path d="M44 8.5 L56 8.5" stroke="var(--dv-accent)" strokeWidth="9" />
              </svg>
            </div>
          </div>
          <div className="dvt__col dvt__col--mini">{hornBtn}</div>
        </div>
      )
      break
    case 'stick':
    case 'thumb':
      steer = (
        <div
          className={`dvs dvs--${steerSide}`}
          style={look}
          role="slider"
          aria-label={p.layout === 'thumb' ? 'Stick: steer, go and brake' : 'Steering stick'}
          aria-valuemin={-1}
          aria-valuemax={1}
          aria-valuenow={0}
          onPointerDown={stickDown}
          onPointerMove={stickMove}
          onPointerUp={stickEnd}
          onPointerCancel={stickEnd}
          onLostPointerCapture={stickEnd}
        >
          <span ref={base} className="dvs__base">
            {p.layout === 'thumb' && <><i className="dvs__tick dvs__tick--up" /><i className="dvs__tick dvs__tick--down" /></>}
            <span ref={nub} className="dvs__nub" />
          </span>
        </div>
      )
      if (p.layout === 'thumb') {
        drive = (
          <div className={`dvt dvt--${driveSide} dvt--drive`} style={look}>
            {nitroBtn && <div className="dvt__col dvt__col--nitro">{nitroBtn}</div>}
            <div className="dvt__col">
              {hornBtn}
              {handBtn}
              {resetBtn}
            </div>
          </div>
        )
      }
      break
    case 'drag':
      zones = (
        <div
          className={`dvz dvz--${steerSide}`}
          onPointerDown={dragDown}
          onPointerMove={dragMove}
          onPointerUp={dragEnd}
          onPointerCancel={dragEnd}
          onLostPointerCapture={dragEnd}
          aria-label="Drag sideways to steer"
        >
          <span className="dvz__hint" style={{ opacity: look.opacity }}>
            <Icon d={I_LEFT} /> drag to steer <Icon d={I_RIGHT} />
          </span>
          <span ref={mark} className="dvz__mark" hidden />
        </div>
      )
      steer = <div className={`dvt dvt--${steerSide} dvt--stack`} style={look}>{hornBtn}</div>
      break
    case 'sides':
      zones = (
        <>
          <div className="dvz dvz--half dvz--left" aria-label="Hold to turn left" {...half('l')}>
            <span className="dvz__hint" style={{ opacity: look.opacity }}><Icon d={I_LEFT} /> hold to turn left</span>
          </div>
          <div className="dvz dvz--half dvz--right" aria-label="Hold to turn right" {...half('r')}>
            <span className="dvz__hint" style={{ opacity: look.opacity }}>hold to turn right <Icon d={I_RIGHT} /></span>
          </div>
        </>
      )
      steer = (
        <div className="dvt dvt--left" style={look}>
          {hornBtn}
          <button type="button" className="dvb dvt__small dvt__small--brake" aria-label="Brake and reverse" {...hold((on) => input.setTouchBrake(on))}><Icon d={I_DOWN} /></button>
        </div>
      )
      drive = (
        <div className="dvt dvt--right dvt--drive" style={look}>
          {nitroBtn}
          {handBtn}
          {resetBtn}
        </div>
      )
      break
    case 'tilt':
      steer = (
        <div className={`dvt dvt--${steerSide} dvt--stack`} style={look}>
          {hornBtn}
          <button type="button" className="dvt__tilt" aria-label="Tilt steering: tap to make this straight ahead" onClick={p.onCentre}>
            <span className="dvt__tiltdial"><span ref={p.tiltRef} className="dvt__tiltneedle" /></span>
            <span className="dvt__tilttext">Tilt to steer · tap to centre</span>
          </button>
        </div>
      )
      break
    default:
      steer = (
        <div className={`dvt dvt--${steerSide} dvt--stack`} style={look}>
          {hornBtn}
          <div
            className="dvt__steer"
            role="slider"
            aria-label="Steering"
            aria-valuemin={-1}
            aria-valuemax={1}
            aria-valuenow={0}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId)
              slide(e)
            }}
            onPointerMove={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId)) slide(e)
            }}
            onPointerUp={slideEnd}
            onPointerCancel={slideEnd}
            onLostPointerCapture={slideEnd}
          >
            <Icon d={I_LEFT} />
            <span ref={knob} className="dvt__knob" />
            <Icon d={I_RIGHT} />
          </div>
        </div>
      )
  }

  return (
    <div ref={wrap} className="dvt-set">
      {zones}
      {steer}
      {drive}
    </div>
  )
}

/* ---- a small picture of each layout, for the menu ------------------------ */

type Shape = ['c', number, number, number] | ['r', number, number, number, number] | ['d', number, number, number, number] | ['p', string]

/** Drawn for the left hand steering, in a 72 x 40 screen; mirrored for the right. */
const PICTURE: Record<PadLayout, Shape[]> = {
  pedals: [['r', 5, 29, 22, 7], ['c', 16, 32.5, 3], ['r', 54, 24, 7, 12], ['r', 63, 21, 7, 15]],
  arrows: [['c', 10, 32, 4.6], ['c', 21, 32, 4.6], ['p', 'M11.5 30 L9 32 L11.5 34 M19.5 30 L22 32 L19.5 34'], ['c', 63, 22, 4.6], ['c', 63, 33, 4.6], ['p', 'M61 23 L63 21 L65 23 M61 32 L63 34 L65 32'], ['c', 54, 30, 2.4]],
  wheel: [['c', 15, 28, 8], ['p', 'M7 28.5 H23 M15 28.5 V36'], ['r', 54, 24, 7, 12], ['r', 63, 21, 7, 15]],
  stick: [['c', 15, 29, 8], ['c', 18, 29, 3.6], ['r', 54, 24, 7, 12], ['r', 63, 21, 7, 15]],
  thumb: [['c', 15, 28, 8.5], ['c', 15, 24.5, 3.6], ['p', 'M13 18.5 L15 16.5 L17 18.5 M13 37.5 L15 39.5 L17 37.5'], ['c', 60, 33, 2.6], ['c', 66, 28, 2.6], ['c', 66, 35, 2.6]],
  drag: [['d', 3, 15, 31, 23], ['p', 'M9 27 H28 M12 24 L9 27 L12 30 M25 24 L28 27 L25 30'], ['r', 54, 24, 7, 12], ['r', 63, 21, 7, 15]],
  sides: [['d', 3, 13, 31, 25], ['d', 38, 13, 31, 25], ['p', 'M22 26 H11 M14 23 L11 26 L14 29 M50 26 H61 M58 23 L61 26 L58 29']],
  tilt: [['p', 'M6 33 A11 11 0 0 1 28 33'], ['p', 'M17 33 L23 25'], ['r', 54, 24, 7, 12], ['r', 63, 21, 7, 15]],
}

export function PadPicture({ layout, hand }: { layout: PadLayout; hand: 'left' | 'right' }) {
  const flip = hand === 'right' && layout !== 'sides'
  return (
    <svg className="dvm__padpic" viewBox="0 0 72 40" aria-hidden="true">
      <rect x="0.75" y="0.75" width="70.5" height="38.5" rx="5" fill="rgba(255,255,255,0.05)" stroke="currentColor" strokeOpacity="0.35" strokeWidth="1.5" />
      <g transform={flip ? 'translate(72 0) scale(-1 1)' : undefined} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        {PICTURE[layout].map((s, i) =>
          s[0] === 'c' ? <circle key={i} cx={s[1]} cy={s[2]} r={s[3]} />
            : s[0] === 'r' ? <rect key={i} x={s[1]} y={s[2]} width={s[3]} height={s[4]} rx="2" />
              : s[0] === 'd' ? <rect key={i} x={s[1]} y={s[2]} width={s[3]} height={s[4]} rx="3" strokeDasharray="2.5 2" strokeOpacity="0.7" />
                : <path key={i} d={s[1]} />,
        )}
      </g>
    </svg>
  )
}
