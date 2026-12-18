/**
 * The title screen. The world turns slowly round your car behind it; the
 * logo sits on the left, and on the right are the ways on: Drive (back into
 * the world you were in), New world, Settings and Credits, the car in your
 * garage, and two quick choices — graphics and the time of day.
 *
 * "New world" opens its own page with every choice a world is made from, and
 * a live map of the seed that redraws as you change them; on a phone on its
 * side it all fits on one screen, Make this world at the top. It starts from
 * the usual settings. There is one world at a time: a new one replaces the
 * map and the places found; cars, paints, goals and time played are kept.
 */
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'

import emblem from '../../branding/emblem-512.png'
import wordmark from '../../branding/wordmark.svg'
import { canFullscreen, setFullscreen, useBack, useFullscreen } from '../app/platform'
import { DEFAULT_WORLD, LANDSCAPES, ROAD_WIDTHS, type WorldSettings } from './engine/consts'
import { WorldGen } from './engine/gen'
import { MAP_LEGEND } from './engine/mapcolor'
import { VEHICLES } from './engine/vehicles'
import { MapTiles } from './maptiles'
import { drawMap } from './minimap'

/** One line under the logo, a different one each visit: what there is to find. */
const TIPS = [
  'Every road goes somewhere. None of them end.',
  'Ten ultra cars wait in every garage.',
  'Hold the N₂O button for nitro in the ultra cars.',
  'Tap the little map to plan a route.',
  'Rain, fog and storms come and go.',
  'Tilt steering: Menu, Controls, Tilt.',
  'Every seed makes a new world.',
  'Drive into a town to find its garage.',
  'Finish goals to open special paints.',
]

/** The landscapes' colours on the map, for the chips. */
const SWATCH: Record<string, string> = {
  plains: 'Plains', forest: 'Forest', desert: 'Desert', snow: 'Snow', savanna: 'Savanna', blossom: 'Blossom', autumn: 'Autumn woods',
  jungle: 'Dark jungle', mountains: 'Mountains', lakes: 'Water', gorge: 'Gorges', metro: 'Metropolis',
}
const swatch = (id: string): string => {
  const l = MAP_LEGEND.find((m) => m.name === SWATCH[id])
  return l ? `rgb(${l.rgb[0]} ${l.rgb[1]} ${l.rgb[2]})` : '#888'
}

export interface HomeProps {
  seed: number
  world: WorldSettings
  /** Minutes played in all, the car in the garage, and how many places have been found. */
  minutes: number
  carName: string
  places: number
  accent: string
  onContinue: () => void
  onNewWorld: (seed: number, world: WorldSettings) => void
  onSettings: () => void
  onCredits: () => void
  /** The car in the garage, shown on its own card. */
  car: { name: string; kind: string; power: number; top: number; ultra: boolean }
  units: 'kmh' | 'mph'
  /** Quick settings on the title screen: graphics and the time of day. */
  quality: number
  clock: 'cycle' | 'day' | 'sunset' | 'night'
  onQuality: (q: number) => void
  onClock: (c: 'cycle' | 'day' | 'sunset' | 'night') => void
  /** First visit: nothing played yet. Its first drive starts on the new-world page. */
  fresh: boolean
}

/** Any text makes a seed: digits as they are, anything else hashed to a number. */
function seedOf(text: string): number {
  const t = text.trim()
  if (/^-?\d+$/.test(t)) return Number(t) | 0
  let h = 2166136261
  for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 16777619)
  return h | 0
}

function Seg<T extends string | number>({ label, value, items, onPick }: { label: string; value: T; items: [T, string][]; onPick: (v: T) => void }) {
  return (
    <div className="dvhome__field">
      <span>{label}</span>
      <div className="dvhome__seg" role="group" aria-label={label}>
        {items.map(([v, t]) => (
          <button key={String(v)} type="button" aria-pressed={v === value} className={v === value ? 'dvhome__opt dvhome__opt--on' : 'dvhome__opt'} onClick={() => onPick(v)}>{t}</button>
        ))}
      </div>
    </div>
  )
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="dvhome__card">
      <h3>{title}</h3>
      {children}
    </section>
  )
}

/** A live map of the world a seed and its settings make: the land, the roads and the towns round the start. */
function Preview({ seed, world, accent }: { seed: number; world: WorldSettings; accent: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = ref.current
    if (!c) return
    const gen = new WorldGen(seed, world)
    const tiles = new MapTiles(seed, gen.world)
    let raf = 0
    const draw = (): void => {
      raf = 0
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      const W = Math.max(1, Math.round(c.clientWidth * dpr))
      const H = Math.max(1, Math.round(c.clientHeight * dpr))
      if (c.width !== W || c.height !== H) {
        c.width = W
        c.height = H
      }
      const ctx = c.getContext('2d')
      if (!ctx) return
      drawMap(ctx, W, H, gen, { x: 640, z: 640, yaw: 0, span: 9000, rotate: false, round: false, accent, labels: null, tiles, unit: dpr })
    }
    const again = (): void => {
      if (!raf) raf = requestAnimationFrame(draw)
    }
    tiles.onTile = again
    again()
    return () => {
      if (raf) cancelAnimationFrame(raf)
      tiles.onTile = null
      tiles.dispose()
    }
  }, [seed, world, accent])
  return <canvas ref={ref} className="dvhome__preview" aria-label="A map of this world round where it starts" />
}

const I_PLAY = 'M8 5v14l11-7z'
const I_GLOBE = 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M3 12h18 M12 3c3 3 3 15 0 18 M12 3c-3 3-3 15 0 18'
const I_GEAR = 'M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z M4 12h2 M18 12h2 M12 4v2 M12 18v2 M6.3 6.3l1.4 1.4 M16.3 16.3l1.4 1.4 M6.3 17.7l1.4-1.4 M16.3 7.7l1.4-1.4'
const I_HEART = 'M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21.2l8.8-8.8a5.5 5.5 0 0 0 0-7.8z'
const I_FULL = 'M4 9V4h5 M20 9V4h-5 M4 15v5h5 M20 15v5h-5'
const I_SMALL = 'M9 4v5H4 M15 4v5h5 M9 20v-5H4 M15 20v-5h5'

function Glyph({ d, fill }: { d: string; fill?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill={fill ? 'currentColor' : 'none'} stroke={fill ? 'none' : 'currentColor'} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} />
    </svg>
  )
}

export function Home(p: HomeProps) {
  const [page, setPage] = useState<'title' | 'create'>('title')
  const full = useFullscreen()
  const tip = useMemo(() => TIPS[Math.floor(Math.random() * TIPS.length)], [])
  const [seedText, setSeedText] = useState(() => String((Math.random() * 0x7fffffff) | 0))
  // A new world starts from the usual settings (and always gets the usual share of super highways: no setting for it).
  const [w, setW] = useState<WorldSettings>(() => ({ ...DEFAULT_WORLD, off: [] }))
  // The preview follows the form a moment after it settles, so typing a seed does not rebuild it on every key.
  const [shown, setShown] = useState(() => ({ seed: seedOf(seedText), world: w }))
  useEffect(() => {
    const t = window.setTimeout(() => setShown({ seed: seedOf(seedText), world: w }), 280)
    return () => window.clearTimeout(t)
  }, [seedText, w])
  const climates = LANDSCAPES.filter((l) => l.climate && !w.off.includes(l.id)).length
  const set = (patch: Partial<WorldSettings>): void => setW((o) => ({ ...o, ...patch }))
  const toggle = (id: string): void => setW((o) => ({ ...o, off: o.off.includes(id) ? o.off.filter((x) => x !== id) : [...o.off, id] }))
  const first = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    first.current?.focus({ preventScroll: true })
  }, [page])
  // On the new-world page the back button returns to the title.
  useBack(() => setPage('title'), page === 'create')

  if (page === 'create') {
    return (
      <div key="create" className="dvhome dvhome--create" role="dialog" aria-label="Make a new world">
        <div className="dvhome__head">
          <button type="button" className="dvhome__back" onClick={() => setPage('title')} aria-label="Back to the title screen">
            <Glyph d="M15 5l-7 7 7 7" />
          </button>
          <div className="dvhome__headtext">
            <h2>{p.fresh ? 'Make your world' : 'New world'}</h2>
            <p className="dvhome__note">
              {p.fresh
                ? 'Choose its roads, towns, hills and landscapes. You can make another one any time from the title screen.'
                : 'Replaces the world you are in and its places. Cars, paints, goals and time played are kept.'}
            </p>
          </div>
          <div className="dvhome__actions">
            <button type="button" className="dvhome__btn" onClick={() => setPage('title')}>{p.fresh ? 'Back' : 'Cancel'}</button>
            <button type="button" ref={first} className="dvhome__btn dvhome__btn--go" disabled={climates === 0} onClick={() => p.onNewWorld(seedOf(seedText), w)}>
              {p.fresh ? <><Glyph d={I_PLAY} fill />Start driving</> : <><Glyph d={I_GLOBE} />Make this world</>}
            </button>
          </div>
        </div>
        <div className="dvhome__grid">
          <section className="dvhome__card dvhome__card--form" aria-label="Seed and settings">
            <h3>Settings</h3>
            <div className="dvhome__field">
              <span>Seed <small>· same seed, same world</small></span>
              <div className="dvhome__seed">
                <input value={seedText} onChange={(e) => setSeedText(e.currentTarget.value.slice(0, 24))} aria-label="World seed" spellCheck={false} autoComplete="off" />
                <button type="button" className="dvhome__small" onClick={() => setSeedText(String((Math.random() * 0x7fffffff) | 0))}>Random</button>
              </div>
            </div>
            <Seg label="Road width" value={w.roads} items={ROAD_WIDTHS} onPick={(roads) => set({ roads })} />
            <Seg label="Villages, towns and cities" value={w.towns} items={[[0, 'Few'], [1, 'Normal'], [2, 'Many']]} onPick={(towns) => set({ towns })} />
            <Seg label="Hills" value={w.hills} items={[[0, 'Flat'], [1, 'Rolling'], [2, 'Hilly']]} onPick={(hills) => set({ hills })} />
            <Seg label="Size of each landscape" value={w.size} items={[[0, 'Small'], [1, 'Normal'], [2, 'Large']]} onPick={(size) => set({ size })} />
          </section>
          <Card title="Landscapes">
            <div className="dvhome__chips" role="group" aria-label="Landscapes">
              {LANDSCAPES.map((l) => {
                const on = !w.off.includes(l.id)
                return (
                  <button key={l.id} type="button" aria-pressed={on} className={on ? 'dvhome__chip dvhome__chip--on' : 'dvhome__chip'} onClick={() => toggle(l.id)}>
                    <i style={{ background: swatch(l.id) }} />
                    <span>{l.name}</span>
                  </button>
                )
              })}
            </div>
            {climates === 0 && <p className="dvhome__warn">Keep at least one of the first eight: they are the ground everything else stands on.</p>}
          </Card>
          <figure className="dvhome__map">
            <Preview seed={shown.seed} world={shown.world} accent={p.accent} />
            <figcaption className="dvhome__note">About 9 km round the first garage</figcaption>
          </figure>
        </div>
      </div>
    )
  }

  const hours = Math.floor(p.minutes / 60)
  const played = hours > 0 ? `${hours} h ${p.minutes % 60} min` : `${p.minutes} min`
  return (
    <div key="title" className="dvhome" role="dialog" aria-label="Wandercar">
      <div className="dvhome__brand">
        <img className="dvhome__emblem" src={emblem} alt="" />
        <img className="dvhome__word" src={wordmark} alt="Wandercar" />
        <p className="dvhome__tag">{tip}</p>
      </div>
      <div className="dvhome__menu">
        {/* The first drive starts by making the world: nobody is dropped into one they did not choose. */}
        <button type="button" ref={first} className="dvhome__drive" onClick={p.fresh ? () => setPage('create') : p.onContinue}>
          <span className="dvhome__drivelabel"><Glyph d={I_PLAY} fill />{p.fresh ? 'Start driving' : 'Drive'}</span>
          <small>
            {p.fresh ? 'Make your own world, then pick a car in the garage' : `${played} driven · ${p.places} ${p.places === 1 ? 'place' : 'places'} found · World ${p.seed}`}
          </small>
        </button>
        <div className="dvhome__row">
          <button type="button" className="dvhome__btn" onClick={() => setPage('create')}><Glyph d={I_GLOBE} />New world</button>
          <button type="button" className="dvhome__btn" onClick={p.onSettings}><Glyph d={I_GEAR} />Settings</button>
          <button type="button" className="dvhome__btn" onClick={p.onCredits}><Glyph d={I_HEART} />Credits</button>
        </div>
        <div className="dvhome__car">
          <div>
            <small>In your garage</small>
            <b>{p.car.name}</b>
            <span>{p.car.kind}{p.car.ultra ? ' · Ultra' : ''}</span>
          </div>
          <dl>
            <div><dt>Power</dt><dd>{p.car.power} kW</dd></div>
            <div><dt>Top speed</dt><dd>{p.units === 'mph' ? `${Math.round(p.car.top / 1.609)} mph` : `${p.car.top} km/h`}</dd></div>
          </dl>
        </div>
        <div className="dvhome__quick">
          <Seg label="Graphics" value={p.quality} items={[[-1, 'Auto'], [0, 'Low'], [1, 'Med'], [2, 'High']]} onPick={p.onQuality} />
          <Seg label="Time of day" value={p.clock} items={[['cycle', 'Cycle'], ['day', 'Day'], ['sunset', 'Dusk'], ['night', 'Night']]} onPick={p.onClock} />
        </div>
      </div>
      <div className="dvhome__corner">{VEHICLES.length} cars · endless worlds · v{__APP_VERSION__}</div>
      {canFullscreen && (
        <button type="button" className="dvhome__fs" onClick={() => void setFullscreen(!full)}>
          <Glyph d={full ? I_SMALL : I_FULL} />{full ? 'Exit full screen' : 'Full screen'}
        </button>
      )}
    </div>
  )
}
