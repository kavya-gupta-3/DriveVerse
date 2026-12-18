/**
 * Everything drawn over the 3D view: the HUD with its touch controls, the
 * garage, the menu, the big map and the "cannot draw" notice.
 *
 * The HUD's fast readouts (speed, revs, gear) are written straight into the
 * DOM through HudHandle — never through a React render — and skip the write
 * when the shown value has not changed.
 */
import { forwardRef, useEffect, useImperativeHandle, useRef, useState, type ReactNode } from 'react'

import { openAdPrivacy, useAdPrivacyNeeded } from '../app/ads'
import { canFullscreen, isNative, setFullscreen, useFullscreen, type Settings } from '../app/platform'
import type { WorldSettings } from './engine/consts'
import { TRAFFIC_SPEEDS } from './engine/save'
import { DEFAULT_OPTIONS, type GameOptions, type GoalView, type HudHandle, type PadLayout, type PlaceView, type Toast, type UiAction } from './engine/types'
import { REAL_CARS } from './engine/realcars'
import { FACTORY, liveryChoices, PAINTS, PICKABLE_PAINTS, VEHICLES, vehicleStats, wornPaint, type Paint, type VehicleSpec } from './engine/vehicles'
import type { Input } from './input'
import { silhouette } from './silhouette'
import { PadPicture, PADS, padHint, TouchPad } from './touchpad'

/* ---------------------------------------------------------------------- */
/* Icons                                                                  */
/* ---------------------------------------------------------------------- */

function Icon({ d, fill }: { d: string; fill?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill={fill ? 'currentColor' : 'none'} stroke={fill ? 'none' : 'currentColor'} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  )
}

const I_CAMERA = 'M4 8h3l2-3h6l2 3h3v11H4z M12 17a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z'
const I_LIGHTS = 'M9 5a7 7 0 0 0 0 14h1V5z M14 8l6-2 M14 12h6 M14 16l6 2'
const I_MAP = 'M9 4L3 6v14l6-2 6 2 6-2V4l-6 2z M9 4v14 M15 6v14'
const I_MENU = 'M4 7h16 M4 12h16 M4 17h16'
const I_LEFT = 'M15.5 5l-7 7 7 7'
const I_RIGHT = 'M8.5 5l7 7-7 7'
const I_CLOSE = 'M6 6l12 12 M18 6L6 18'
const I_LOCK = 'M7 11V8a5 5 0 0 1 10 0v3 M6 11h12v9H6z'
const I_CLOCK = 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M12 7v5l3 2'
const I_CAR = 'M5 16v-4l2-5h10l2 5v4z M3 16h18v3H3z M7.5 13.5h.01 M16.5 13.5h.01'
const I_FLAG = 'M5 21V4 M5 4h11l-2 4 2 4H5'
const I_PIN = 'M12 21s-7-6-7-11a7 7 0 0 1 14 0c0 5-7 11-7 11z M12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z'
const I_GLOBE = 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M3 12h18 M12 3c3 3 3 15 0 18 M12 3c-3 3-3 15 0 18'
const I_PAD = 'M4 6h16a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z M7 10v4 M5 12h4 M16 11h.01 M18 13h.01'
const I_GO = 'M5 12h14 M13 6l6 6-6 6'

/* ---------------------------------------------------------------------- */
/* HUD                                                                    */
/* ---------------------------------------------------------------------- */

export interface HudProps {
  input: Input
  touch: boolean
  units: 'kmh' | 'mph'
  prompt: { text: string; action: UiAction } | null
  toasts: Toast[]
  hint: boolean
  lightsOn: boolean
  /** The touch layout in use ('tilt' only while tilt steering is on), the hand that steers, and the look of the controls. */
  pad: PadLayout
  hand: 'left' | 'right'
  padSize: number
  padAlpha: number
  /** The car drives on by itself on the touch screen. */
  autoGas: boolean
  /** The car has nitro (and it is switched on): a ring in the dial and, on touch, a button. */
  nitro: boolean
  onAction: (a: UiAction) => void
  /** Makes the way the device is held now straight ahead. */
  onCentre: () => void
}

export const Hud = forwardRef<HudHandle, HudProps>(function Hud(p, ref) {
  const speedEl = useRef<HTMLSpanElement>(null)
  const gearEl = useRef<HTMLSpanElement>(null)
  const revEl = useRef<SVGCircleElement>(null)
  const placeEl = useRef<HTMLSpanElement>(null)
  const clockEl = useRef<HTMLSpanElement>(null)
  const mapEl = useRef<HTMLCanvasElement>(null)
  const rootEl = useRef<HTMLDivElement>(null)
  const pinEl = useRef<HTMLSpanElement>(null)
  const tiltEl = useRef<HTMLSpanElement>(null)
  const nitroEl = useRef<SVGCircleElement>(null)
  const nitroBtn = useRef<HTMLButtonElement>(null)
  const shown = useRef({ speed: -1, rev: -1, gear: -99, seat: false, map: true, tilt: 99, nitro: -1, firing: false })

  useImperativeHandle(ref, () => ({
    frame(speed: number, rpm01: number, gear: number): void {
      const s = shown.current
      const sp = Math.round(speed)
      if (sp !== s.speed && speedEl.current) {
        s.speed = sp
        speedEl.current.textContent = String(sp)
      }
      const rv = Math.round(rpm01 * 60)
      if (rv !== s.rev && revEl.current) {
        // The revs run round three quarters of the dial (75 of the circle's 100).
        s.rev = rv
        revEl.current.setAttribute('stroke-dasharray', `${(rv * 1.25).toFixed(2)} 100`)
        revEl.current.setAttribute('class', rv > 51 ? 'dvh__arc dvh__arc--hot' : 'dvh__arc')
      }
      if (gear !== s.gear && gearEl.current) {
        s.gear = gear
        gearEl.current.textContent = gear < 0 ? 'R' : gear === 0 ? 'N' : String(gear)
      }
    },
    setPlace(line: string): void {
      if (placeEl.current && placeEl.current.textContent !== line) placeEl.current.textContent = line
    },
    setClock(line: string): void {
      if (clockEl.current && clockEl.current.textContent !== line) clockEl.current.textContent = line
    },
    setMap(on: boolean): void {
      if (on === shown.current.map || !mapEl.current) return
      shown.current.map = on
      mapEl.current.style.visibility = on ? 'visible' : 'hidden'
    },
    setSeat(on: boolean): void {
      if (on === shown.current.seat || !rootEl.current) return
      shown.current.seat = on
      rootEl.current.classList.toggle('dvh--seat', on)
    },
    get map(): HTMLCanvasElement | null {
      return mapEl.current
    },
    setPin(line: string): void {
      const el = pinEl.current
      if (!el || el.textContent === line) return
      el.textContent = line
      ;(el.parentElement as HTMLElement).hidden = line === ''
    },
    setNitro(level: number | null, firing: boolean): void {
      const s = shown.current
      const n = level === null ? -1 : Math.round(level * 100)
      if (n === s.nitro && firing === s.firing) return
      s.nitro = n
      s.firing = firing
      if (nitroEl.current && n >= 0) {
        nitroEl.current.setAttribute('stroke-dasharray', `${(n * 0.75).toFixed(1)} 100`)
        nitroEl.current.setAttribute('class', firing ? 'dvh__nitro dvh__nitro--on' : n >= 99 ? 'dvh__nitro dvh__nitro--full' : 'dvh__nitro')
      }
      const b = nitroBtn.current
      if (b && n >= 0) {
        b.style.setProperty('--n', `${n}%`)
        b.classList.toggle('dvt__nitro--on', firing)
        b.classList.toggle('dvt__nitro--empty', n < 3)
      }
    },
    setTilt(v: number | null): void {
      const t = v === null ? 99 : Math.round(v * 40)
      if (t === shown.current.tilt || !tiltEl.current) return
      shown.current.tilt = t
      if (v !== null) tiltEl.current.style.transform = `translateX(-50%) rotate(${(t / 40) * 70}deg)`
    },
  }))

  // A new touch layout brings a new nitro button and tilt needle: write their readouts afresh.
  useEffect(() => {
    shown.current.nitro = -1
    shown.current.tilt = 99
  }, [p.pad, p.hand, p.nitro])

  // The minimap's backing store follows its CSS size.
  useEffect(() => {
    const c = mapEl.current
    if (!c) return
    const fit = (): void => {
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      const size = Math.max(1, Math.round(c.clientWidth * dpr))
      if (c.width !== size) {
        c.width = size
        c.height = size
      }
    }
    fit()
    const ro = new ResizeObserver(fit)
    ro.observe(c)
    return () => ro.disconnect()
  }, [])

  return (
    <div className="dvh" ref={rootEl}>
      <div className="dvh__tl">
        <button type="button" className="dvh__mapframe" aria-label="Open the map" title="Map (M)" onClick={() => p.onAction('map')}>
          <canvas ref={mapEl} className="dvh__map" aria-hidden="true" />
        </button>
        <div className="dvh__where">
          <span ref={placeEl} className="dvh__place" />
          <span className="dvh__clockrow"><Icon d={I_CLOCK} /><span ref={clockEl} className="dvh__clock" /></span>
          <span className="dvh__pinrow" hidden><Icon d={I_PIN} /><span ref={pinEl} /></span>
        </div>
      </div>

      <div className="dvh__btns">
        <button type="button" className="dvr" aria-label="Change camera" title="Camera (C)" onClick={() => p.onAction('camera')}><Icon d={I_CAMERA} /></button>
        <button type="button" className={`dvr${p.lightsOn ? ' dvr--on' : ''}`} aria-label="Headlights" title="Lights (L)" aria-pressed={p.lightsOn} onClick={() => p.onAction('lights')}><Icon d={I_LIGHTS} /></button>
        <button type="button" className="dvr" aria-label="Open the map" title="Map (M)" onClick={() => p.onAction('map')}><Icon d={I_MAP} /></button>
        <button type="button" className="dvr" aria-label="Menu" title="Menu (O)" onClick={() => p.onAction('menu')}><Icon d={I_MENU} /></button>
      </div>

      <div className="dvh__toasts" aria-live="polite">
        {p.toasts.map((t) => (
          <div key={t.id} className={`dvh__toast dvh__toast--${t.tone}`}>{t.text}</div>
        ))}
      </div>

      {p.hint && (
        <div className="dvh__hint">
          {p.touch
            ? padHint(p.pad, p.autoGas)
            : `W A S D or arrows to drive · Space handbrake${p.nitro ? ' · Shift nitro' : ''} · C camera · R back on the road · L lights · M map · Esc menu`}
        </div>
      )}

      {p.prompt && (
        <button type="button" className="dvh__prompt" onClick={() => p.onAction((p.prompt as { action: UiAction }).action)}>
          {p.prompt.text}
          {!p.touch && <kbd>E</kbd>}
        </button>
      )}

      <div className="dvh__speed" aria-hidden="true">
        <svg className="dvh__dial" viewBox="0 0 120 120">
          <circle className="dvh__ring" cx="60" cy="60" r="51" pathLength="100" strokeDasharray="75 100" transform="rotate(135 60 60)" />
          <circle className="dvh__red" cx="60" cy="60" r="51" pathLength="100" strokeDasharray="0 64 11 100" transform="rotate(135 60 60)" />
          <circle ref={revEl} className="dvh__arc" cx="60" cy="60" r="51" pathLength="100" strokeDasharray="0 100" transform="rotate(135 60 60)" />
          {p.nitro && (
            <>
              <circle className="dvh__nitrotrack" cx="60" cy="60" r="43" pathLength="100" strokeDasharray="75 100" transform="rotate(135 60 60)" />
              <circle ref={nitroEl} className="dvh__nitro dvh__nitro--full" cx="60" cy="60" r="43" pathLength="100" strokeDasharray="75 100" transform="rotate(135 60 60)" />
            </>
          )}
        </svg>
        <span ref={speedEl} className="dvh__num">0</span>
        <span className="dvh__unit">{p.units === 'mph' ? 'mph' : 'km/h'}</span>
        <span ref={gearEl} className="dvh__gear">N</span>
      </div>

      {p.touch && (
        <TouchPad
          input={p.input}
          layout={p.pad}
          hand={p.hand}
          size={p.padSize}
          alpha={p.padAlpha}
          nitro={p.nitro}
          autoGas={p.autoGas}
          nitroRef={nitroBtn}
          tiltRef={tiltEl}
          onReset={() => p.onAction('reset')}
          onCentre={p.onCentre}
        />
      )}
    </div>
  )
})

/* ---------------------------------------------------------------------- */
/* Garage                                                                 */
/* ---------------------------------------------------------------------- */

export interface GarageProps {
  place: string
  type: number
  paint: number
  paintsOpen: boolean[]
  /** km driven in each vehicle. */
  driven: number[]
  units: 'kmh' | 'mph'
  onType: (i: number) => void
  onPaint: (i: number) => void
  onDrive: () => void
}

function Bar({ label, value }: { label: string; value: number }) {
  return (
    <div className="dvg__bar">
      <span>{label}</span>
      <span className="dvg__track"><i style={{ width: `${Math.round(value * 100)}%` }} /></span>
    </div>
  )
}

/** The garage's shelves: every vehicle sits on one, the ultra cars on their own. */
const GROUPS: { id: string; name: string; ids: string[] }[] = [
  { id: 'city', name: 'City', ids: ['pebble', 'larkspur', 'cab', 'heritage'] },
  { id: 'off', name: 'Off-road', ids: ['summit', 'hauler', 'ridge', 'rallye', 'dunerat', 'colossus'] },
  { id: 'work', name: 'Big & work', ids: ['warden', 'packhorse', 'townliner', 'bulwark'] },
  { id: 'ultra', name: 'Ultra', ids: [] },
]
/** Each shelf's vehicles as indices into VEHICLES; anything not placed above goes to the first (or, if ultra, the last). */
const SHELVES: number[][] = (() => {
  const out = GROUPS.map((g) => g.ids.map((id) => VEHICLES.findIndex((v) => v.id === id)).filter((i) => i >= 0))
  VEHICLES.forEach((v, i) => {
    if (out.some((l) => l.includes(i))) return
    out[v.ultra ? GROUPS.length - 1 : 0].push(i)
  })
  return out
})()
const shelfOf = (type: number): number => Math.max(0, SHELVES.findIndex((l) => l.includes(type)))

const I_STAR = 'M12 3l2.7 5.6 6.2.9-4.5 4.4 1 6.1L12 17.1 6.6 20l1-6.1L3.1 9.5l6.2-.9z'

const rgb = (c: [number, number, number]): string => `rgb(${c[0]} ${c[1]} ${c[2]})`
/** A livery's swatch: a colour-shift paint's sweep, or the body colour beside its second tone (a theme's, else the car's trim). */
const swatch = (c: Paint, trim: [number, number, number]): string =>
  c.flip ? `linear-gradient(135deg, ${rgb(c.rgb)} 20%, ${rgb(c.mid ?? c.rgb)} 55%, ${rgb(c.flip)} 90%)` : `linear-gradient(135deg, ${rgb(c.rgb)} 52%, ${rgb(c.tone?.rgb ?? trim)} 52%)`

/** A printed livery's swatch: its body colour with its band across. */
const ownSwatch = (o: NonNullable<VehicleSpec['own']>): string =>
  `linear-gradient(180deg, ${rgb(o.rgb)} 50%, ${rgb(o.band)} 50%, ${rgb(o.band)} 68%, ${rgb(o.rgb)} 68%)`

/** A vehicle's side view in its colours: the chosen paint, its showroom paint, or an ultra car's two-tone livery. */
function CarSide({ type, paint }: { type: number; paint: number }) {
  const v = VEHICLES[type]
  const sil = silhouette(v)
  const id = `dv-liv-${v.id}`
  const worn = wornPaint(type, paint)
  const pt = PAINTS[worn] ?? PAINTS[0]
  const own = worn === FACTORY ? v.own : undefined
  const main = rgb(own ? own.rgb : pt.rgb)
  return (
    <svg className="dvg__sil" viewBox={sil.box} preserveAspectRatio="xMidYMax meet" aria-hidden="true">
      {own && (
        <defs>
          {/* Its printed livery: the body colour with its band along the side. */}
          <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0.5" stopColor={main} />
            <stop offset="0.5" stopColor={rgb(own.band)} />
            <stop offset="0.66" stopColor={rgb(own.band)} />
            <stop offset="0.66" stopColor={main} />
          </linearGradient>
        </defs>
      )}
      {v.ultra && (
        <defs>
          {pt.flip ? (
            // A colour-shift paint: gold over copper into violet low down.
            <linearGradient id={id} x1="0" y1="0" x2="0.3" y2="1">
              <stop offset="0.15" stopColor={main} />
              <stop offset="0.6" stopColor={rgb(pt.mid ?? pt.rgb)} />
              <stop offset="0.95" stopColor={rgb(pt.flip)} />
            </linearGradient>
          ) : (
            <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0.58" stopColor={main} />
              <stop offset="0.58" stopColor={rgb(v.trim)} />
            </linearGradient>
          )}
        </defs>
      )}
      <path d={sil.body} fill={v.ultra || own ? `url(#${id})` : main} stroke="rgba(0,0,0,0.45)" strokeWidth={0.03} />
      {sil.glass && <path d={sil.glass} fill="rgba(12, 18, 26, 0.88)" />}
      {sil.wheels.map((w, i) => (
        <g key={i}>
          <circle cx={w.x} cy={w.y} r={w.r} fill="#121417" />
          <circle cx={w.x} cy={w.y} r={w.r * 0.62} fill="#9aa1aa" />
          <circle cx={w.x} cy={w.y} r={w.r * 0.2} fill="#2a2e33" />
        </g>
      ))}
    </svg>
  )
}

export function Garage(p: GarageProps) {
  const v = VEHICLES[p.type]
  const st = vehicleStats(v)
  const shelf = shelfOf(p.type)
  const list = SHELVES[shelf]
  const at = Math.max(0, list.indexOf(p.type))
  const mph = p.units === 'mph'
  const strip = useRef<HTMLDivElement>(null)
  const driveEl = useRef<HTMLButtonElement>(null)
  const step = (d: number): void => p.onType(list[(at + d + list.length) % list.length])
  const toShelf = (g: number): void => {
    if (g !== shelf) p.onType(SHELVES[g][0])
  }
  // Ready to drive off with Enter, without scrolling the sheet down to the button (autoFocus would).
  useEffect(() => {
    driveEl.current?.focus({ preventScroll: true })
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.code === 'ArrowLeft') step(-1)
      else if (e.code === 'ArrowRight') step(1)
      else if (e.code === 'ArrowUp') toShelf((shelf + GROUPS.length - 1) % GROUPS.length)
      else if (e.code === 'ArrowDown') toShelf((shelf + 1) % GROUPS.length)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  useEffect(() => {
    // Centre the chosen car in the strip by scrolling the strip alone: scrollIntoView would scroll the sheet too.
    const el = strip.current
    const card = el?.children[at] as HTMLElement | undefined
    if (el && card) el.scrollTo({ left: card.offsetLeft - el.offsetLeft - (el.clientWidth - card.clientWidth) / 2, behavior: 'smooth' })
  }, [at, shelf])

  const km = p.driven[p.type] ?? 0
  const paint = PAINTS[wornPaint(p.type, p.paint)]
  const choices = liveryChoices(p.type)
  return (
    <div className={v.ultra ? 'dvg dvg--ultra' : 'dvg'} role="dialog" aria-label="Garage">
      <p className="dvg__eyebrow"><Icon d={I_CAR} />{p.place ? `${p.place} garage` : 'Garage'}<span>{VEHICLES.length} vehicles</span></p>
      <div className="dvg__tabs" role="tablist" aria-label="Kind of vehicle">
        {GROUPS.map((g, i) => (
          <button
            key={g.id}
            type="button"
            role="tab"
            aria-selected={i === shelf}
            className={`dvg__tab${i === shelf ? ' dvg__tab--on' : ''}${g.id === 'ultra' ? ' dvg__tab--ultra' : ''}`}
            onClick={() => toShelf(i)}
          >
            {g.id === 'ultra' && <Icon d={I_STAR} fill />}
            {g.name}
            <small>{SHELVES[i].length}</small>
          </button>
        ))}
      </div>
      <div className="dvg__strip" ref={strip} role="listbox" aria-label="Vehicles">
        {list.map((i) => {
          const x = VEHICLES[i]
          const on = i === p.type
          return (
            <button key={x.id} type="button" role="option" aria-selected={on} className={`dvg__card${on ? ' dvg__card--on' : ''}${x.ultra ? ' dvg__card--ultra' : ''}`} onClick={() => p.onType(i)}>
              <CarSide type={i} paint={on ? p.paint : x.paint} />
              <b>{x.name}</b>
              <span>{x.kind}</span>
            </button>
          )
        })}
      </div>
      <div className="dvg__head">
        <button type="button" className="dvb" aria-label="Previous vehicle" onClick={() => step(-1)}><Icon d={I_LEFT} /></button>
        <div className="dvg__title">
          <h2>{v.name}</h2>
          <span className="dvg__chips">
            {v.ultra && <span className="dvg__chip dvg__chip--ultra"><Icon d={I_STAR} fill />Ultra</span>}
            <span className="dvg__chip">{v.kind}</span>
            <span className="dvg__count">{at + 1} / {list.length}</span>
          </span>
        </div>
        <button type="button" className="dvb" aria-label="Next vehicle" onClick={() => step(1)}><Icon d={I_RIGHT} /></button>
      </div>
      <p className="dvg__blurb">{v.blurb}</p>
      <div className="dvg__facts">
        <div><b>{mph ? Math.round(v.topSpeed * 0.621371) : v.topSpeed}</b><span>{mph ? 'mph top' : 'km/h top'}</span></div>
        <div><b>{v.power}</b><span>kW</span></div>
        <div><b>{(v.mass / 1000).toFixed(v.mass < 10000 ? 2 : 1)}</b><span>tonnes</span></div>
        <div><b>{v.drive.toUpperCase()}</b><span>drive</span></div>
      </div>
      <div className="dvg__bars">
        <Bar label="Top speed" value={st.speed} />
        <Bar label="Acceleration" value={st.accel} />
        <Bar label="Handling" value={st.handling} />
        <Bar label="Off-road" value={st.offroad} />
      </div>
      {km >= 0.1 && <p className="dvg__driven">Driven {mph ? `${(km * 0.621371).toFixed(1)} mi` : `${km.toFixed(1)} km`} in this one</p>}
      {v.ultra ? (
        <div className="dvg__livery">
          <span className="dvg__swatch" style={{ background: swatch(paint, v.trim) }} />
          <div>
            <b>{choices.length > 1 ? paint.name : 'Factory livery'}</b>
            <span>{choices.length <= 1 ? `${v.livName ?? paint.name} · every ultra car wears its own colours` : paint === PAINTS[v.paint] ? v.livName : paint.flip ? 'Colour-shift paint' : 'Two-tone theme'}</span>
          </div>
          {choices.length > 1 && (
            <span className="dvg__liveries" role="group" aria-label="Livery">
              {choices.map((i) => {
                const c = PAINTS[i]
                return (
                  <button
                    key={c.id}
                    type="button"
                    className={`dvg__paint${PAINTS[i] === paint ? ' dvg__paint--on' : ''}`}
                    style={{ background: swatch(c, v.trim) }}
                    aria-label={c.name}
                    title={c.name}
                    aria-pressed={PAINTS[i] === paint}
                    onClick={() => p.onPaint(i)}
                  />
                )
              })}
            </span>
          )}
        </div>
      ) : null}
      {!v.ultra && (
        <div className="dvg__paints" role="group" aria-label="Paint">
          {v.own && (
            // Its own printed livery first; every paint after it goes over the body colour and leaves the band.
            <button
              type="button"
              className={`dvg__paint${p.paint === FACTORY ? ' dvg__paint--on' : ''}`}
              style={{ background: ownSwatch(v.own) }}
              aria-label={`${v.own.name} (factory)`}
              title={`${v.own.name} (factory)`}
              aria-pressed={p.paint === FACTORY}
              onClick={() => p.onPaint(FACTORY)}
            />
          )}
          {PAINTS.slice(0, PICKABLE_PAINTS).map((c, i) => {
            const open = p.paintsOpen[i]
            return (
              <button
                key={c.id}
                type="button"
                className={`dvg__paint${i === p.paint ? ' dvg__paint--on' : ''}`}
                style={{ background: rgb(c.rgb) }}
                aria-label={open ? c.name : `${c.name} — finish a goal to open it`}
                title={open ? c.name : `${c.name} — finish a goal to open it`}
                aria-pressed={i === p.paint}
                disabled={!open}
                onClick={() => p.onPaint(i)}
              >
                {!open && <Icon d={I_LOCK} />}
              </button>
            )
          })}
        </div>
      )}
      <div className="dvg__dock">
        <button type="button" ref={driveEl} className="dvg__drive" onClick={p.onDrive}>Drive<Icon d={I_GO} /></button>
      </div>
    </div>
  )
}

/* ---------------------------------------------------------------------- */
/* Menu                                                                   */
/* ---------------------------------------------------------------------- */

export interface MenuProps {
  options: GameOptions
  onOption: (patch: Partial<GameOptions>) => void
  goals: GoalView[]
  stats: { label: string; value: string }[]
  places: PlaceView[]
  seed: number
  /** How the current world was made: the form starts from it. */
  world: WorldSettings
  onTravel: (p: PlaceView) => void
  onHome: () => void
  /** A touch screen: the Controls tab, with the touch layouts, is shown. */
  touch: boolean
  /** Whether tilt steering can be offered: a touch device with a motion sensor. */
  tiltOk: boolean
  /** Why tilt steering did not start, or empty. */
  tiltNote: string
  /** Back to the title screen. */
  onTitle: () => void
  onCentreTilt: () => void
  onClose: () => void
  /** Sound, vibration and display: the app's own settings. */
  settings: Settings
  onSettings: (patch: Partial<Settings>) => void
  /** The tab to open on. */
  start?: MenuTab
  /** The car being driven and its paint, for My car. */
  car: { type: number; paint: number }
}


/** A 0..100 slider, with a word for where it stands and the number. */
function Slider({ label, value, words, onChange }: { label: string; value: number; words: [number, string][]; onChange: (v: number) => void }) {
  // Each word covers values up to its number.
  const word = (words.find(([top]) => value <= top) ?? words[words.length - 1])[1]
  return (
    <label className="dvm__row dvm__slide">
      <span>{label}<b>{word} · {value}%</b></span>
      <input
        type="range"
        min={0}
        max={100}
        step={1}
        value={value}
        style={{ ['--v' as string]: `${value}%` }}
        onChange={(e) => onChange(Number(e.currentTarget.value))}
      />
    </label>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="dvm__section">
      <h3>{title}</h3>
      {children}
    </section>
  )
}

function Choice<T extends string | number | boolean>({ label, value, items, onPick }: { label: string; value: T; items: [T, string][]; onPick: (v: T) => void }) {
  return (
    <div className="dvm__row">
      <span>{label}</span>
      {/* Up to six in one row; more go in two even rows (seven weathers: four over three). */}
      <div className="dvm__seg" role="group" aria-label={label} style={{ ['--n' as string]: items.length <= 6 ? items.length : Math.ceil(items.length / 2) }}>
        {items.map(([v, text]) => (
          <button key={String(v)} type="button" className={v === value ? 'dvm__opt dvm__opt--on' : 'dvm__opt'} aria-pressed={v === value} onClick={() => onPick(v)}>{text}</button>
        ))}
      </div>
    </div>
  )
}

/** The car being driven: its side view, what it is, its figures. Changing it is done in a garage. */
function YourCar({ type, paint, mph }: { type: number; paint: number; mph: boolean }) {
  const v = VEHICLES[type]
  return (
    <section className="dvm__section dvm__car">
      <h3>Your car</h3>
      <div className="dvm__carhead">
        <CarSide type={type} paint={paint} />
        <div>
          <b>{v.name}</b>
          <span className="dvg__chips">
            {v.ultra && <span className="dvg__chip dvg__chip--ultra"><Icon d={I_STAR} fill />Ultra</span>}
            <span className="dvg__chip">{v.kind}</span>
          </span>
        </div>
      </div>
      <div className="dvg__facts">
        <div><b>{mph ? Math.round(v.topSpeed * 0.621371) : v.topSpeed}</b><span>{mph ? 'mph top' : 'km/h top'}</span></div>
        <div><b>{v.power}</b><span>kW</span></div>
        <div><b>{(v.mass / 1000).toFixed(v.mass < 10000 ? 2 : 1)}</b><span>tonnes</span></div>
        <div><b>{v.drive.toUpperCase()}</b><span>drive</span></div>
      </div>
      <p className="dvm__note">Change car or paint in any garage.</p>
    </section>
  )
}

/**
 * A tab's boxes in two columns side by side, or one under the other on a narrow screen. Each column's last box
 * stretches to the foot of the tab, so the two end level with no gap below them.
 */
function Cols({ left, right }: { left: ReactNode; right: ReactNode }) {
  return (
    <div className="dvm__cols">
      <div className="dvm__col">{left}</div>
      <div className="dvm__col">{right}</div>
    </div>
  )
}

function dist(m: number, mph: boolean): string {
  return mph ? `${(m / 1609.344).toFixed(1)} mi` : `${(m / 1000).toFixed(1)} km`
}

/** Each licence's own page: CC BY and BY-SA ask that the credit point to the licence itself. */
const LICENCE_URL: Record<string, string> = {
  'CC BY 4.0': 'https://creativecommons.org/licenses/by/4.0/',
  'CC BY-SA 4.0': 'https://creativecommons.org/licenses/by-sa/4.0/',
}

/** The makers of the car models, as their licences ask. */
function Credits() {
  return (
    <Section title="Credits">
      <p className="dvm__note">
        Some cars are built from 3D models made by the artists below and shared under the{' '}
        <a href="https://creativecommons.org/licenses/" target="_blank" rel="noopener noreferrer">Creative Commons</a>{' '}
        licence named beside each (BY: credit the artist; BY-SA: also share changes alike, so this game's changed copy of
        that model is offered under the same licence), provided as they are, without warranty. Each was changed for this
        game: converted, simplified, recoloured, with all badges and logos removed. The cars' names and liveries are this
        game's own.
      </p>
      <ul className="dvm__credits">
        {VEHICLES.filter((v) => REAL_CARS[v.id]).map((v) => (
          <li key={v.id}>
            <b>{v.name}</b> · model by {REAL_CARS[v.id].credit.author} ·{' '}
            <a href={REAL_CARS[v.id].credit.url} target="_blank" rel="noopener noreferrer">source</a> ·{' '}
            {LICENCE_URL[REAL_CARS[v.id].credit.license] ? (
              <a href={LICENCE_URL[REAL_CARS[v.id].credit.license]} target="_blank" rel="noopener noreferrer">{REAL_CARS[v.id].credit.license}</a>
            ) : (
              REAL_CARS[v.id].credit.license
            )}
          </li>
        ))}
      </ul>
      <p className="dvm__note">
        Ground, road and building textures and the nature models: Poly Haven (
        <a href="https://polyhaven.com" target="_blank" rel="noopener noreferrer">polyhaven.com</a>), CC0.
      </p>
      <p className="dvm__note">
        Typeface: Barlow and Barlow Condensed, © 2017 The Barlow Project Authors, under the{' '}
        <a href="https://openfontlicense.org" target="_blank" rel="noopener noreferrer">SIL Open Font License 1.1</a>.
      </p>
    </Section>
  )
}

/** The version, and what the game keeps about the player: nothing beyond this device. */
function About() {
  return (
    <Section title="About">
      <p className="dvm__note">
        Wandercar {__APP_VERSION__}.{' '}
        {isNative ? 'Everything is built into the app: it plays without an internet connection.' : 'Playing in your browser: the game loads from the web, then runs on this device.'}
      </p>
      {isNative && (
        <p className="dvm__note">
          Ads: now and then a full-screen ad from Google AdMob, after you make a new world or drive off in a different
          car. Google may use your device's advertising ID and approximate location (from its internet address) to
          choose and measure ads; in Europe and the UK it asks you first.
        </p>
      )}
      <p className="dvm__note">
        Privacy: Wandercar itself collects no personal data. Your car, your world and your settings are stored only
        on this device{isNative ? " (and in your phone's own backup, if you use one)" : ', in this browser'}. Privacy policy:
        driveverse-tau.vercel.app/privacy.html
      </p>
    </Section>
  )
}

/** Full screen, in a browser. */
function FullscreenToggle() {
  const full = useFullscreen()
  return <Toggle label="Full screen" note="Hides the browser's bars" on={full} onChange={(on) => void setFullscreen(on)} />
}

function Toggle({ label, note, on, onChange }: { label: string; note?: string; on: boolean; onChange: (on: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={on} className="dvm__switch" onClick={() => onChange(!on)}>
      <span>
        {label}
        {note && <small>{note}</small>}
      </span>
      <i aria-hidden="true" />
    </button>
  )
}

/** The keyboard, mouse and gamepad, for play on a computer. */
const KEYS: [string, string][] = [
  ['W  ↑', 'Accelerate'],
  ['S  ↓', 'Brake, then reverse'],
  ['A D  ← →', 'Steer'],
  ['Space', 'Handbrake'],
  ['Shift  N', 'Nitro (ultra cars)'],
  ['H', 'Horn'],
  ['V', 'Look back'],
  ['C', 'Change camera'],
  ['R', 'Back on the road'],
  ['L', 'Lights'],
  ['M', 'Map'],
  ['E  Enter', 'Open a garage'],
  ['Esc  O', 'Menu'],
  ['Mouse drag', 'Look around'],
]
const PAD_KEYS: [string, string][] = [
  ['Left stick', 'Steer'],
  ['RT', 'Accelerate'],
  ['LT', 'Brake, then reverse'],
  ['A', 'Handbrake'],
  ['X', 'Nitro (ultra cars)'],
  ['Left stick click', 'Horn'],
  ['LB', 'Look back'],
  ['Right stick', 'Look around'],
  ['Y', 'Change camera'],
  ['B', 'Back on the road'],
  ['RB', 'Lights'],
  ['View / Back', 'Map'],
  ['Menu / Start', 'Menu'],
]

function KeyGuide({ nitro }: { nitro: boolean }) {
  const list = (rows: [string, string][]) => (
    <dl className="dvm__keys">
      {rows.filter(([, what]) => nitro || !what.startsWith('Nitro')).map(([keys, what]) => (
        <div key={what}>
          <dt>{keys.split('  ').map((k) => <kbd key={k}>{k}</kbd>)}</dt>
          <dd>{what}</dd>
        </div>
      ))}
    </dl>
  )
  return (
    <Cols
      left={<Section title="Keyboard and mouse">{list(KEYS)}</Section>}
      right={
        <Section title="Gamepad">
          {list(PAD_KEYS)}
          <p className="dvm__note">Any standard controller works: plug it in or pair it, then press a button.</p>
        </Section>
      }
    />
  )
}

export type MenuTab = 'world' | 'car' | 'controls' | 'goals' | 'places' | 'settings' | 'credits'

const I_GEAR = 'M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z'
const I_HEART = 'M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21.2l8.8-8.8a5.5 5.5 0 0 0 0-7.8z'

const TAB_NAME: Record<MenuTab, string> = { world: 'World', car: 'My car', controls: 'Controls', goals: 'Goals', places: 'Places', settings: 'Settings', credits: 'Credits' }
const TAB_ICON: Record<MenuTab, string> = { world: I_GLOBE, car: I_CAR, controls: I_PAD, goals: I_FLAG, places: I_PIN, settings: I_GEAR, credits: I_HEART }

export function Menu(p: MenuProps) {
  const [tab, setTab] = useState<MenuTab>(p.start ?? 'world')
  const adPrivacy = useAdPrivacyNeeded()
  const o = p.options
  const st = p.settings
  const mph = o.units === 'mph'
  const done = p.goals.filter((g) => g.done).length
  const speedWord = (k: number): string => (k === 0 ? 'Normal' : mph ? `${Math.round(k / 1.609 / 5) * 5}` : `${k}`)
  const tabs: MenuTab[] = ['world', 'car', 'controls', 'goals', 'places', 'settings', 'credits']
  const pads = PADS.filter((d) => d.id !== 'tilt' || p.tiltOk)
  const pickPad = (pad: PadLayout): void => p.onOption(pad === 'tilt' ? { pad, tilt: true } : { pad, tilt: false })
  const line: Record<MenuTab, string> = {
    world: 'Picture, traffic, time and weather',
    car: 'Your car, the view and how it drives',
    controls: p.touch ? 'Pick a layout and fit it to your hands: it changes at once' : 'Keyboard, mouse and gamepad',
    goals: `${done} of ${p.goals.length} done`,
    places: p.places.length === 0 ? 'None found yet' : `${p.places.length} found · the nearest first`,
    settings: 'Sound, display and your drive',
    credits: 'Who made the car models, and about this app',
  }
  return (
    <div className="dvp" role="dialog" aria-label="Menu">
      <div className="dvp__card dvm">
        <div className="dvm__nav" role="tablist" aria-label="Menu">
          <h2 className="dvm__brand">Menu</h2>
          {tabs.map((t) => (
            <button key={t} type="button" role="tab" aria-selected={tab === t} className={tab === t ? 'dvm__tab dvm__tab--on' : 'dvm__tab'} onClick={() => setTab(t)}>
              <Icon d={TAB_ICON[t]} />
              <span>{TAB_NAME[t]}</span>
              {t === 'goals' && <small>{done}/{p.goals.length}</small>}
            </button>
          ))}
        </div>
        <div className="dvm__main">
          <div className="dvm__head">
            <div>
              <h2>{TAB_NAME[tab]}</h2>
              <p>{line[tab]}</p>
            </div>
            {tab === 'controls' && p.touch && (
              <button type="button" className="dvm__reset" onClick={() => p.onOption({ pad: DEFAULT_OPTIONS.pad, tilt: false, hand: DEFAULT_OPTIONS.hand, padSize: DEFAULT_OPTIONS.padSize, padAlpha: DEFAULT_OPTIONS.padAlpha, autoGas: false })}>
                Usual controls
              </button>
            )}
            <button type="button" className="dvb dvm__close" aria-label="Close" onClick={p.onClose}><Icon d={I_CLOSE} /></button>
          </div>
          <div className="dvm__body" role="tabpanel" key={tab}>
            {tab === 'world' && (
              <Cols
                left={
                  <>
                    <Section title="Traffic">
                      <Slider label="How busy" value={o.traffic} words={[[0, 'Empty roads'], [34, 'Quiet'], [74, 'Ordinary day'], [94, 'Busy'], [100, 'Rush hour']]} onChange={(traffic) => p.onOption({ traffic })} />
                      <Choice label={`Speed on the open road (${mph ? 'mph' : 'km/h'})`} value={o.tspeed} items={TRAFFIC_SPEEDS.map((k) => [k, speedWord(k)] as [number, string])} onPick={(tspeed) => p.onOption({ tspeed })} />
                      {o.tspeed >= 200 && <p className="dvm__note">This fast, the motorways fill with ultra cars. Town streets keep to a town pace.</p>}
                      <Choice label="Traffic drives on the" value={o.leftHand} items={[[false, 'Right'], [true, 'Left']]} onPick={(leftHand) => p.onOption({ leftHand })} />
                      <Slider label="Parked cars" value={o.parked} words={[[0, 'None'], [30, 'A few'], [65, 'About half'], [95, 'Most spaces'], [100, 'Every space']]} onChange={(parked) => p.onOption({ parked })} />
                    </Section>
                    <Section title="Picture">
                      <Choice label="Graphics" value={o.quality} items={[[-1, 'Auto'], [0, 'Low'], [1, 'Medium'], [2, 'High']]} onPick={(quality) => p.onOption({ quality })} />
                    </Section>
                  </>
                }
                right={
                  <>
                    <Section title="Time and weather">
                      <Choice label="Time of day" value={o.clock} items={[['cycle', 'Day & night'], ['day', 'Day'], ['sunset', 'Sunset'], ['night', 'Night']]} onPick={(clock) => p.onOption({ clock })} />
                      <Choice label="Weather" value={o.weather} items={[['change', 'Changing'], ['clear', 'Clear'], ['cloudy', 'Cloudy'], ['rain', 'Rain'], ['heavy', 'Heavy rain'], ['storm', 'Storm'], ['fog', 'Fog']]} onPick={(weather) => p.onOption({ weather })} />
                      <Choice label="A day lasts" value={o.pace} items={[[0, 'Long'], [1, 'Normal'], [2, 'Short']]} onPick={(pace) => p.onOption({ pace })} />
                    </Section>
                    <Section title="Map">
                      <Choice label="Little map" value={o.map} items={[[0, 'Turns'], [1, 'North up'], [2, 'Hidden']]} onPick={(map) => p.onOption({ map })} />
                    </Section>
                  </>
                }
              />
            )}
            {tab === 'car' && (
              <Cols
                left={
                  <>
                    <YourCar type={p.car.type} paint={p.car.paint} mph={mph} />
                    <Section title="In the car">
                      <Choice label="Speed in" value={o.units} items={[['kmh', 'km/h'], ['mph', 'mph']]} onPick={(units) => p.onOption({ units })} />
                      <Choice label="Steering wheel in the seat view" value={o.wheel} items={[[true, 'Shown'], [false, 'Hidden']]} onPick={(wheel) => p.onOption({ wheel })} />
                      <Choice label={p.touch ? 'Nitro on the ultra cars (the N₂O button)' : 'Nitro on the ultra cars (Shift, N or the N₂O button)'} value={o.nitro} items={[[true, 'On'], [false, 'Off']]} onPick={(nitro) => p.onOption({ nitro })} />
                    </Section>
                  </>
                }
                right={
                  <>
                    <Section title="View">
                      <Choice label="View from" value={o.camera} items={[[0, 'Chase'], [1, 'Far'], [2, 'Bonnet'], [3, 'Seat']]} onPick={(camera) => p.onOption({ camera })} />
                      <Choice label="Field of view" value={o.view} items={[[0, 'Narrow'], [1, 'Normal'], [2, 'Wide']]} onPick={(view) => p.onOption({ view })} />
                    </Section>
                    <Section title="Driving">
                      <Choice label="Handling" value={o.feel} items={[[0, 'Easy'], [1, 'Sporty'], [2, 'Real']]} onPick={(feel) => p.onOption({ feel })} />
                      {o.feel === 0 && <p className="dvm__note">Easy: more grip and a firm helping hand that keeps the car pointing where you steer.</p>}
                      {o.feel === 1 && <p className="dvm__note">Sporty: a little extra grip and a lighter helping hand than Easy: the tail can step out under power.</p>}
                      {o.feel === 2 && <p className="dvm__note">Real: the bare tyres and only a light helping hand — the car slides if you ask too much of it.</p>}
                      <Choice label="Steering" value={o.steer} items={[[0, 'Gentle'], [1, 'Normal'], [2, 'Quick']]} onPick={(steer) => p.onOption({ steer })} />
                    </Section>
                  </>
                }
              />
            )}
            {tab === 'controls' && !p.touch && <KeyGuide nitro={o.nitro} />}
            {tab === 'controls' && p.touch && (
              <>
                <div className="dvm__pads" role="radiogroup" aria-label="Touch controls">
                  {pads.map((d) => (
                    <button key={d.id} type="button" role="radio" aria-checked={o.pad === d.id} className={o.pad === d.id ? 'dvm__pad dvm__pad--on' : 'dvm__pad'} onClick={() => pickPad(d.id)}>
                      <PadPicture layout={d.id} hand={o.hand} />
                      <b>{d.name}</b>
                      <span>{d.line}</span>
                    </button>
                  ))}
                </div>
                {o.pad === 'tilt' && p.tiltNote && !o.tilt && <p className="dvm__warn">{p.tiltNote}</p>}
                <Cols
                  left={
                    <>
                      <Section title="Fit">
                        {o.pad !== 'sides' && <Choice label="Steer with my" value={o.hand} items={[['left', 'Left hand'], ['right', 'Right hand']]} onPick={(hand) => p.onOption({ hand })} />}
                        <Slider label="Size" value={o.padSize} words={[[20, 'Small'], [40, 'Compact'], [60, 'Normal'], [80, 'Large'], [100, 'Huge']]} onChange={(padSize) => p.onOption({ padSize })} />
                      </Section>
                      {o.pad === 'tilt' && o.tilt && (
                        <Section title="Tilt">
                          <Slider label="Tilt sensitivity" value={o.tiltSens} words={[[20, 'Gentle'], [40, 'Relaxed'], [60, 'Normal'], [85, 'Sharp'], [100, 'Very sharp']]} onChange={(tiltSens) => p.onOption({ tiltSens })} />
                          <button type="button" className="dvm__go dvm__go--plain" onClick={p.onCentreTilt}>Make the way I hold it straight ahead</button>
                        </Section>
                      )}
                    </>
                  }
                  right={
                    <Section title="Look and drive">
                      <Slider label="Solid" value={o.padAlpha} words={[[25, 'Faint'], [60, 'See-through'], [90, 'Clear'], [100, 'Solid']]} onChange={(padAlpha) => p.onOption({ padAlpha })} />
                      {o.pad === 'sides'
                        ? <p className="dvm__note">With Hold the sides the car always drives on by itself.</p>
                        : o.pad === 'thumb'
                          ? <p className="dvm__note">One thumb: push the stick up to go, down to brake.</p>
                          : <Choice label="Drive on by itself (no go pedal)" value={o.autoGas} items={[[false, 'Off'], [true, 'On']]} onPick={(autoGas) => p.onOption({ autoGas })} />}
                    </Section>
                  }
                />
              </>
            )}
            {tab === 'goals' && (
              <div className="dvm__grid">
                {p.goals.map((g) => (
                  <div key={g.id} className={g.done ? 'dvm__goal dvm__goal--done' : 'dvm__goal'}>
                    <div className="dvm__goalhead">
                      <b>{g.title}</b>
                      <span>{g.done ? 'Done' : `${Math.floor(g.progress * 100)}%`}</span>
                    </div>
                    <p>{g.detail}{g.reward ? ` Opens ${g.reward}.` : ''}</p>
                    <span className="dvg__track"><i style={{ width: `${Math.round(g.progress * 100)}%` }} /></span>
                  </div>
                ))}
              </div>
            )}
            {tab === 'places' && (
              p.places.length === 0
                ? (
                  <div className="dvm__empty">
                    <Icon d={I_PIN} />
                    <b>No places yet</b>
                    <p>Drive into a village, town or city and it is listed here. Places with a garage can be travelled to.</p>
                  </div>
                )
                : (
                  <div className="dvm__grid">
                    {p.places.map((pl) => (
                      <div key={`${pl.i},${pl.j}`} className="dvm__place">
                        <div>
                          <b>{pl.name}</b>
                          <span>{pl.kind} · {dist(pl.distance, mph)} away</span>
                        </div>
                        {pl.hasGarage && <button type="button" className="dvm__go" onClick={() => p.onTravel(pl)}>Go</button>}
                      </div>
                    ))}
                  </div>
                )
            )}
            {tab === 'settings' && (
              <>
                <Cols
                  left={
                    <>
                      <Section title="Sound and feel">
                        <Slider label="Volume" value={Math.round(st.volume * 100)} words={[[0, 'Off'], [30, 'Quiet'], [70, 'Normal'], [100, 'Loud']]} onChange={(v) => p.onSettings({ volume: v / 100 })} />
                        <Toggle label="Vibration" note="Bumps, crashes and taps" on={st.haptics} onChange={(haptics) => p.onSettings({ haptics })} />
                      </Section>
                      <Section title="Game">
                        <div className="dvm__actions">
                          <button type="button" className="dvm__go" onClick={p.onTitle}>Title screen</button>
                          <button type="button" className="dvm__go dvm__go--plain" onClick={p.onHome}>First garage</button>
                          {adPrivacy && <button type="button" className="dvm__go dvm__go--plain dvm__whole" onClick={() => void openAdPrivacy()}>Ad privacy choices</button>}
                        </div>
                        <p className="dvm__note">To make a new world, go to the title screen: New world.</p>
                      </Section>
                    </>
                  }
                  right={
                    <Section title="Display">
                      <Toggle label="Reduce motion" note="No camera shake or moving screens" on={st.reduceMotion} onChange={(reduceMotion) => p.onSettings({ reduceMotion })} />
                      <Toggle label="High contrast" note="Darker panels and stronger edges" on={st.highContrast} onChange={(highContrast) => p.onSettings({ highContrast })} />
                      <Toggle label="Larger text" note="Everything on screen a size up" on={st.largeText} onChange={(largeText) => p.onSettings({ largeText })} />
                      {canFullscreen && <FullscreenToggle />}
                    </Section>
                  }
                />
                <Section title="Your drive">
                  <dl className="dvm__stats">
                    {p.stats.map((s) => (
                      <div key={s.label}><dt>{s.label}</dt><dd>{s.value}</dd></div>
                    ))}
                    <div className="dvm__seedstat"><dt>World seed</dt><dd>{p.seed}</dd></div>
                  </dl>
                </Section>
              </>
            )}
            {tab === 'credits' && (
              <>
                <Credits />
                <About />
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

/* ---------------------------------------------------------------------- */
/* Notice                                                                 */
/* ---------------------------------------------------------------------- */

export function Notice({ title, text, action }: { title: string; text: string; action?: { label: string; onClick: () => void } }) {
  return (
    <div className="dvp">
      <div className="dvp__card dvp__card--note">
        <h2>{title}</h2>
        <p>{text}</p>
        {action && <button type="button" className="dvm__go" onClick={action.onClick}>{action.label}</button>}
      </div>
    </div>
  )
}
