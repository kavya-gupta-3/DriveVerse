/**
 * Wandercar.
 *
 * A free-roam driving game in an endless world made from one seed: plains,
 * forest, desert, snow, mountains and lakes, joined by a road network of
 * highways, country roads and tracks through villages, towns and cities, with
 * traffic on all of it. Every vehicle is open from the start; the garage on
 * the spot where the game begins — and one in every town — swaps car and
 * paint. Nothing can be lost: there is no way to die.
 *
 * This file is the glue. The world, the car and the traffic live in engine/
 * (plain TypeScript); render/ draws them with WebGL; tiles.ts streams the
 * world in from a worker; ui.tsx is the HUD and panels, home.tsx the title
 * screen. ../app/platform.ts is everything the game asks of the device.
 */
import { useEffect, useRef, useState } from 'react'
import { adBreak, adOnScreen } from '../app/ads'
import { haptics, loadSave, onActiveChange, settingsStore, useBack, useSettings, writeSave } from '../app/platform'

import './styles.css'
import { DriveAudio } from './audio'
import { ChaseCamera } from './camera'
import { M_ASPHALT, M_PAVE, type WorldSettings } from './engine/consts'
import { freshSave, readSave } from './engine/save'
import { Sim } from './engine/sim'
import {
  EV_HONK, EV_IMPACT, EV_LAND, EV_SCRAPE, EV_SHIFT, EV_SPLASH,
  FX_DEBRIS, FX_DUST, FX_SMOKE, FX_SPARK, FX_SPLASH,
  P_CAMERA, P_INTERACT, P_LIGHTS, P_MAP, P_MENU, P_RESET,
  QUALITY,
  type AudioFrame, type CockpitView, type FrameView, type GameOptions, type HudHandle, type PlaceView, type Toast, type UiAction,
} from './engine/types'
import { hasNitro, VEHICLES, wornPaint } from './engine/vehicles'
import { Input } from './input'
import { MapTiles } from './maptiles'
import { bearing, MapView } from './mapview'
import { drawMap, LAYER_GARAGES, LAYER_LAND, type MapPoint } from './minimap'
import { GameRenderer } from './render/cars'
import { Tilt } from './tilt'
import { Tiles } from './tiles'
import { Home } from './home'
import { Garage, Hud, Menu, Notice, type MenuTab } from './ui'

type Panel = null | 'garage' | 'menu' | 'map'

const CAMERA_NAME = ['Chase camera', 'Far camera', 'Bonnet camera', "Driver's seat"]
/** The tank is only a gauge: it falls with the work the engine does, about this many kilometres to a tank, and is full again at every garage. */
const TANK_KM = 420
/** The player's choice of lens, as a factor on every camera's field of view. */
const LENS = [0.86, 1, 1.16]
/** A phone or a tablet: a touch screen first, or a small screen. */
const PHONE = typeof window !== 'undefined' && (window.matchMedia('(pointer: coarse)').matches || Math.min(window.screen.width, window.screen.height) < 700)
/**
 * The sharpest the picture is drawn on a phone at each level, in device pixels per screen pixel (a computer's are
 * QUALITY's own). A phone's screen packs two or three device pixels into each: drawn at one, the picture is soft.
 */
const PHONE_DPR = [1.25, 1.5, 2]
/** The least the frame-rate governor softens the picture to: three quarters of the level's own sharpness. */
const SCALE_FLOOR = 0.75

/** The graphics chip's name as the browser gives it (Adreno (TM) 610, Mali-G52 MC2, PowerVR Rogue GE8320...), or ''. */
function gpuName(): string {
  try {
    const gl = document.createElement('canvas').getContext('webgl')
    if (!gl) return ''
    const info = gl.getExtension('WEBGL_debug_renderer_info')
    const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? '')
    gl.getExtension('WEBGL_lose_context')?.loseContext()
    return name
  } catch {
    return ''
  }
}

/**
 * How much a phone's graphics chip can draw, by its family and generation (and for Mali its core count, MCn):
 * 0 a budget phone's, 1 a mid-range one's, 2 a flagship's; -1 when the name does not say.
 */
function gpuTier(name: string): number {
  const n = name.toLowerCase()
  let m = /adreno\D*(\d{3})/.exec(n)
  if (m) {
    const v = +m[1]
    if (v >= 700) return v >= 730 ? 2 : 1
    if (v >= 600) return v >= 640 ? 2 : v >= 616 ? 1 : 0
    if (v >= 530) return 1
    return 0
  }
  if (/immortalis|xclipse|apple/.test(n)) return 2
  m = /mali-g(\d+)/.exec(n)
  if (m) {
    const g = +m[1]
    const mc = +(/m[cp](\d+)/.exec(n)?.[1] ?? 0)
    if (g >= 700) return 2
    if (g >= 600) return g === 610 && mc >= 6 ? 2 : 1
    if (g >= 300 && g < 400) return 0
    if (g >= 78) return 2
    if (g === 77) return mc >= 9 ? 2 : 1
    if (g === 76) return mc >= 8 ? 1 : 0
    if (g === 72) return mc >= 12 ? 1 : 0
    if (g === 68) return 1
    if (g === 57) return mc >= 3 ? 1 : 0
    return 0
  }
  if (/mali|powervr|img bxm|img bxe|vivante|videocore/.test(n)) return 0
  if (/tegra|nvidia/.test(n)) return 1
  return -1
}

function pickQuality(): number {
  const nav = navigator as Navigator & { deviceMemory?: number }
  const cores = nav.hardwareConcurrency || 4
  const mem = nav.deviceMemory || 4
  // On a phone the graphics chip decides: nearly every phone has eight cores, a budget one as much as a flagship.
  // Browsers report memory in powers of two up to 8 (a 6 GB phone says 4). The frame-rate governor steps down by
  // itself if a level does not hold.
  if (PHONE) {
    const tier = gpuTier(gpuName())
    if (tier >= 0) return tier
    return cores >= 8 && mem >= 8 ? 2 : cores >= 8 && mem >= 4 ? 1 : 0
  }
  return cores >= 4 ? 2 : 1
}

/** The save's format. Bump when SaveData changes shape: older saves are then read as new games. */
const SAVE_VERSION = 1
/** The game's accent: the warm amber of headlights and street lamps. Also --dv-accent in styles.css. */
export const ACCENT = '#ffb547'
/** The same, as linear RGB for the renderer (the garage sign, the map's marks). */
const ACCENT_LIN = new Float32Array([0xff, 0xb5, 0x47].map((v) => Math.pow(v / 255, 2.2)))

let toastId = 1

export interface DriveverseProps {
  /** Called once, when the first picture is ready (or when the game cannot run): the loading screen may go. */
  onReady: () => void
  /** How much of the world round the car has been built while loading, 0..1. */
  onProgress?: (p: number) => void
}

export default function Driveverse({ onReady, onProgress }: DriveverseProps) {
  const settings = useSettings()
  /** The app is in front (not in the background). */
  const [active, setActive] = useState(true)
  /** The frame loop is running: otherwise a resize draws one frame by itself. */
  const loopOn = useRef(false)
  const stageRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const hudRef = useRef<HudHandle>(null)

  const [panel, setPanelState] = useState<Panel>(null)
  /** The menu's first tab, by where it was opened from. */
  const [menuStart, setMenuStart] = useState<MenuTab>('world')
  const [fail, setFail] = useState<'' | 'webgl' | 'lost'>('')
  const [booted, setBooted] = useState(false)
  /** The title screen is up: the world turns slowly behind it and nothing runs. */
  const [titleUp, setTitleState] = useState(false)
  const homeRef = useRef(false)
  const homeAngle = useRef(0)
  const [warping, setWarping] = useState(false)
  const [touch, setTouch] = useState(() => typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches)
  /** The same, for the frame loop. */
  const touchRef = useRef(touch)
  touchRef.current = touch
  const [options, setOptionsState] = useState<GameOptions | null>(null)
  const [prompt, setPrompt] = useState<{ text: string; action: UiAction } | null>(null)
  const [toasts, setToasts] = useState<Toast[]>([])
  const [hint, setHint] = useState(false)
  const [lightsOn, setLightsOn] = useState(false)
  const [garage, setGarage] = useState({ type: 0, paint: 0, place: '' })
  const [, setTick] = useState(0)

  const simRef = useRef<Sim | null>(null)
  const rendRef = useRef<GameRenderer | null>(null)
  const tilesRef = useRef<Tiles | null>(null)
  const mapTilesRef = useRef<MapTiles | null>(null)
  const tiltRef = useRef<Tilt | null>(null)
  if (!tiltRef.current) tiltRef.current = new Tilt()
  /** The waypoint set on the big map. */
  const pinRef = useRef<MapPoint | null>(null)
  /** The car the player had when the garage opened: driving off in another one is a break for an ad. */
  const garageFrom = useRef(-1)
  const [pin, setPinState] = useState<MapPoint | null>(null)
  /** Why tilt steering could not start, for the menu (a toast would sit behind it). */
  const [tiltNote, setTiltNote] = useState('')
  /** Seconds since tilt steering started without a reading, to notice a sensor that is not there. */
  const tiltWait = useRef(0)
  /** Nitro firing, eased 0..1: flames, the camera's kick and the roar follow it. */
  const boostEase = useRef(0)
  const inputRef = useRef<Input | null>(null)
  if (!inputRef.current) inputRef.current = new Input()
  const audioRef = useRef<DriveAudio | null>(null)
  const camRef = useRef<ChaseCamera | null>(null)
  if (!camRef.current) camRef.current = new ChaseCamera()
  const panelRef = useRef<Panel>(null)
  const loaded = useRef(false)
  const sizeRef = useRef({ w: 1, h: 1 })
  const scale = useRef(1)
  const quality = useRef(1)
  /**
   * The frame-rate governor's state: real frame intervals (ms) of the current window and when it began, the screen's
   * own frame interval as learned, seconds of grace left after a change, and runs of slow and quick windows.
   */
  const perf = useRef({ iv: [] as number[], t0: 0, last: 0, cur: 0, ref: 16.7, grace: 9, low: 0, good: 0, changed: 0, ceil: 99 })
  const picked = useRef(1)
  const failed = useRef(false)
  const clocks = useRef({ map: 0, text: 0, save: 0, hint: 0, warp: 0 })
  const padKey = useRef('')
  const dustAcc = useRef(new Float32Array(4))
  const timers = useRef<number[]>([])
  const drag = useRef({ id: -1, x: 0, y: 0 })
  const view = useRef<FrameView | null>(null)
  /** The dashboard's own state: the gauges that are not the car's, and the view handed to the renderer. */
  const dash = useRef({
    fuel: 1, temp: 0.12, trip0: 0, stamp: 0,
    view: { rhd: false, showWheel: true, steer: 0, kmh: 0, units: 'kmh', rpm: 0, fuel: 1, temp: 0.12, gear: 0, odo: 0, trip: 0, handbrake: false, aids: 0, screen: null, screenStamp: 0 } as CockpitView,
  })
  const sound = useRef<AudioFrame>({ rpm: 0, throttle: 0, speed: 0, slip: 0, loose: false, rough: 0, airborne: false, horn: false, siren: false, inside: false })

  /* ====================================================================== */
  /* Small helpers                                                          */
  /* ====================================================================== */

  function setPanel(p: Panel, tab: MenuTab = 'world'): void {
    if (p === 'menu') setMenuStart(tab)
    panelRef.current = p
    setPanelState(p)
    inputRef.current?.release()
  }

  function toast(text: string, tone: Toast['tone'] = 'info'): void {
    const id = toastId++
    setToasts((t) => [...t.slice(-2), { id, text, tone }])
    timers.current.push(window.setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 3400))
  }

  function minutes(): number {
    return Math.floor((simRef.current?.seconds ?? 0) / 60)
  }

  function save(): void {
    const sim = simRef.current
    // Never write before the save has been read: that would replace it with a blank one.
    if (!sim || !loaded.current) return
    sim.dirty = false
    writeSave(sim.toSave(SAVE_VERSION))
  }

  function applySize(): void {
    const r = rendRef.current
    const { w, h } = sizeRef.current
    if (!r) return
    const dpr = Math.min(window.devicePixelRatio || 1, PHONE ? PHONE_DPR[quality.current] : QUALITY[quality.current].dpr) * scale.current
    r.resize(w, h, dpr)
  }

  function setQuality(q: number): void {
    quality.current = q
    rendRef.current?.setQuality(q)
    tilesRef.current?.setQuality(q)
    simRef.current?.setTrafficMax(QUALITY[q].traffic)
    scale.current = 1
    applySize()
  }

  /** After a jump across the map: hold a veil up until the ground is there. */
  function warp(): void {
    camRef.current?.snap()
    rendRef.current?.clearEffects()
    clocks.current.warp = 5
    setWarping(true)
  }

  /** Draws one frame outside the loop — behind the start card, after a resize while paused. */
  function drawOnce(): void {
    const sim = simRef.current
    const r = rendRef.current
    const cam = camRef.current
    if (!sim || !r || !cam || r.lost) return
    const { w, h } = sizeRef.current
    cam.snap()
    cam.update(0, sim.car, sim.options.camera, true, 0, 0, false, w / h, sim.gen, true, sim.time, sim.options.leftHand, LENS[sim.options.view])
    fillView(sim, 0)
    r.render(view.current as FrameView)
  }

  function fillView(sim: Sim, dt: number): void {
    const cam = camRef.current as ChaseCamera
    if (!view.current) {
      view.current = {
        time: 0, dt: 0, tod: 12, eye: cam.eye, basis: cam.basis, fov: 1, player: null, playerType: 0, playerPaint: 0,
        headlights: false, signal: 0, traffic: sim.traffic.cars, accent: new Float32Array(3), beacons: sim.beacons, nBeacons: 0,
        calm: false, highContrast: false, cockpit: null, parked: null, weather: sim.weather, boost: 0,
      }
    }
    const v = view.current
    v.time = sim.time
    v.dt = dt
    v.tod = sim.tod
    v.fov = cam.fov
    v.player = sim.car
    v.playerType = sim.carType
    v.playerPaint = wornPaint(sim.carType, sim.carPaint)
    v.headlights = sim.headlights
    v.signal = 0
    v.traffic = sim.traffic.cars
    v.parked = sim.traffic
    v.weather = sim.weather
    v.boost = boostEase.current
    v.beacons = sim.beacons
    v.nBeacons = sim.nBeacons
    const st = settingsStore.get()
    v.calm = st.reduceMotion
    v.highContrast = st.highContrast
    v.accent.set(ACCENT_LIN)

    // The dashboard. The gauges run whatever the camera, so they are right the moment the player sits down.
    const car = sim.car
    const spec = car.spec
    const d = dash.current
    const ck = d.view
    const kmh = Math.abs(car.speed) * 3.6
    if (sim.mode === 'garage') {
      d.fuel = 1
      d.trip0 = sim.stats.dist
    } else {
      // Fuel goes with the work done, never below the reserve: running dry is not part of this game.
      d.fuel = Math.max(0.06, d.fuel - (dt * (0.25 + car.gas * (0.4 + kmh / 160))) / (TANK_KM * 36))
      // The engine warms to its working heat, and a little past it when it is worked hard for long.
      const load = car.gas * (car.rpm / spec.redline)
      const want = 0.5 + Math.max(0, load - 0.75) * 0.5
      d.temp += (want - d.temp) * Math.min(1, dt * (d.temp < 0.48 ? 0.03 : 0.012))
    }
    ck.rhd = sim.options.leftHand
    ck.showWheel = sim.options.wheel
    // The wheel follows the road wheels, counter-steer and all.
    ck.steer = (car.wheelSteer[0] + car.wheelSteer[1]) * 0.5
    ck.kmh = kmh
    ck.units = sim.options.units
    ck.rpm = car.rpm
    ck.fuel = d.fuel
    ck.temp = d.temp
    ck.gear = car.gear
    ck.odo = sim.stats.dist / 1000
    ck.trip = Math.max(0, sim.stats.dist - d.trip0) / 1000
    ck.handbrake = (inputRef.current as Input).drive.handbrake
    ck.aids = car.aids
    ck.screen = hudRef.current ? hudRef.current.map : null
    ck.screenStamp = d.stamp
    v.cockpit = cam.inCockpit ? ck : null
    ck.frame = cam.seatQ
  }

  function openGarage(): void {
    const sim = simRef.current
    if (!sim || !sim.pad) return
    sim.enterGarage(sim.pad)
    camRef.current?.snap()
    garageFrom.current = sim.carType
    setGarage({ type: sim.carType, paint: sim.carPaint, place: sim.pad.name })
    setPanel('garage')
    audioRef.current?.ui('click')
  }

  function act(a: UiAction): void {
    const sim = simRef.current
    if (!sim) return
    if (a === 'camera') {
      const camera = (sim.options.camera + 1) % CAMERA_NAME.length
      sim.setOptions({ camera })
      setOptionsState({ ...sim.options })
      toast(CAMERA_NAME[camera])
    } else if (a === 'reset') {
      sim.resetToRoad()
      camRef.current?.snap()
      rendRef.current?.clearEffects()
      toast('Back on the road.')
    } else if (a === 'lights') {
      toast(sim.cycleLights())
    } else if (a === 'map') {
      setPanel('map')
    } else if (a === 'menu') {
      setPanel('menu')
    } else if (a === 'garage') {
      openGarage()
    } else if (a === 'horn-down') {
      inputRef.current?.setHorn(true)
    } else if (a === 'horn-up') {
      inputRef.current?.setHorn(false)
    }
  }

  /* ====================================================================== */
  /* Lifecycle                                                              */
  /* ====================================================================== */

  // The renderer, the saved game and the world round the car; then the title screen.
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    let dead = false
    let pump = 0
    let r: GameRenderer
    const pickedNow = pickQuality()
    try {
      r = new GameRenderer(canvas, pickedNow)
    } catch {
      setFail('webgl')
      onReady()
      return
    }
    rendRef.current = r
    const onLost = (e: Event): void => {
      e.preventDefault()
      setFail('lost')
    }
    canvas.addEventListener('webglcontextlost', onLost)

    void loadSave().then((raw) => {
      if (dead) return
      const data = readSave(raw, SAVE_VERSION) ?? freshSave(SAVE_VERSION, (Math.random() * 0x7fffffff) | 0)
      const q = data.options.quality >= 0 ? data.options.quality : pickedNow
      picked.current = pickedNow
      quality.current = q
      r.setQuality(q)
      const sim = new Sim(data, QUALITY[q].traffic)
      const tiles = new Tiles(data.seed, r, q, data.world)
      sim.setTiles(tiles)
      simRef.current = sim
      tilesRef.current = tiles
      mapTilesRef.current = new MapTiles(data.seed, sim.gen.world)
      if (sim.options.tilt) {
        tiltRef.current?.setSensitivity(sim.options.tiltSens)
        tiltRef.current?.start()
      }
      loaded.current = true
      setOptionsState({ ...sim.options })
      audioRef.current?.setVoice(VEHICLES[sim.carType])
      r.prepareCar(sim.carType)
      applySize()
      const t0 = performance.now()
      const x = sim.car.pos[0]
      const z = sim.car.pos[2]
      const step = (): void => {
        if (dead) return
        tiles.update(x, z, 0, 0, true)
        const got = tiles.progress(x, z)
        onProgress?.(got)
        if (got >= 1 || performance.now() - t0 > 9000) {
          // Every visit opens on the title screen, the world turning slowly behind it.
          homeRef.current = true
          setTitleState(true)
          camRef.current?.snap()
          setBooted(true)
          drawOnce()
          onReady()
        } else {
          pump = window.setTimeout(step, 30)
        }
      }
      step()
    })

    return () => {
      dead = true
      window.clearTimeout(pump)
      canvas.removeEventListener('webglcontextlost', onLost)
      save()
      loaded.current = false
      tilesRef.current?.dispose()
      tilesRef.current = null
      mapTilesRef.current?.dispose()
      mapTilesRef.current = null
      tiltRef.current?.stop()
      simRef.current = null
      r.dispose()
      rendRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Size: the stage in CSS pixels, the canvas in device pixels (capped and scaled).
  useEffect(() => {
    const stage = stageRef.current
    if (!stage) return
    const apply = (): void => {
      const rect = stage.getBoundingClientRect()
      sizeRef.current = { w: Math.max(1, Math.round(rect.width)), h: Math.max(1, Math.round(rect.height)) }
      applySize()
      if (!loopOn.current) drawOnce()
    }
    apply()
    const ro = new ResizeObserver(apply)
    ro.observe(stage)
    window.addEventListener('orientationchange', apply)
    return () => {
      ro.disconnect()
      window.removeEventListener('orientationchange', apply)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Controls, and which kind the player is using.
  useEffect(() => {
    const input = inputRef.current as Input
    const stop = input.attach(window)
    const onPointer = (e: PointerEvent): void => {
      if (e.pointerType === 'touch') setTouch(true)
      // Sound may only start from a tap: any tap wakes it.
      audioRef.current?.unlock()
    }
    const onKey = (): void => setTouch(false)
    window.addEventListener('pointerdown', onPointer)
    window.addEventListener('keydown', onKey)
    return () => {
      stop()
      window.removeEventListener('pointerdown', onPointer)
      window.removeEventListener('keydown', onKey)
    }
  }, [])

  useEffect(() => {
    // Made here, not at render: development mounts twice, and each mount needs its own.
    const audio = new DriveAudio()
    audioRef.current = audio
    audio.setVolume(settingsStore.get().volume)
    const sim0 = simRef.current
    if (sim0) audio.setVoice(VEHICLES[sim0.carType])
    const offSettings = settingsStore.subscribe(() => audio.setVolume(settingsStore.get().volume))
    const offActive = onActiveChange((on) => {
      setActive(on)
      if (!on) {
        // To the background: quiet, controls let go, and the game written down.
        audio.setSilenced(true)
        inputRef.current?.release()
        save()
      } else {
        perf.current.grace = 6
        // Back in front while driving: the menu is up as a pause, so nothing happens before the player is ready.
        // Not after an ad: the player chose the break (a new world, a new car) and carries straight on.
        if (simRef.current && loaded.current && !homeRef.current && panelRef.current === null && !adOnScreen()) setPanel('menu')
        audio.setSilenced(false)
      }
    })
    const pending = timers.current
    return () => {
      offSettings()
      offActive()
      pending.forEach((t) => window.clearTimeout(t))
      pending.length = 0
      audio.dispose()
      audioRef.current = null
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  /* ====================================================================== */
  /* The frame                                                              */
  /* ====================================================================== */

  const frame = (dt: number): void => {
    // The frame's interval, from start to start (before any of this frame's work, so uneven work is not mistaken
    // for an uneven screen).
    {
      const pf = perf.current
      const t = performance.now()
      pf.cur = t - pf.last
      pf.last = t
    }
    const sim = simRef.current
    const r = rendRef.current
    const tiles = tilesRef.current
    const input = inputRef.current as Input
    const cam = camRef.current as ChaseCamera
    const audio = audioRef.current
    if (!sim || !r || !tiles || r.lost) return
    const c = clocks.current
    const open = panelRef.current
    const atHome = homeRef.current
    const running = open !== 'menu' && open !== 'map' && !atHome

    // Tilt steering: the device's tip, while it is on and the sensor answers.
    const tilt = tiltRef.current as Tilt
    const tiltOn = sim.options.tilt && tilt.running
    input.setTilt(tiltOn && tilt.live ? tilt.value : null)
    if (tiltOn && !tilt.live && open === null) {
      tiltWait.current += dt
      if (tiltWait.current > 2.5) {
        tiltWait.current = -1e9
        toast('No tilt reading yet. Tap the tilt gauge to allow motion access.', 'warn')
      }
    }
    const nitroCar = sim.options.nitro && hasNitro(sim.car.spec)
    input.nitroAllowed = nitroCar && sim.mode === 'drive' && running
    // Driving on by itself, on a touch screen, while the player is out on the road.
    const o = sim.options
    input.autoGas = touchRef.current && o.pad !== 'thumb' && (o.autoGas || o.pad === 'sides') && open === null && !atHome && sim.mode === 'drive'
    input.poll(dt)
    const presses = input.takePresses()
    if (open === null && !atHome) {
      if (presses & P_CAMERA) act('camera')
      if (presses & P_RESET) act('reset')
      if (presses & P_LIGHTS) act('lights')
      if (presses & P_MAP) act('map')
      if (presses & P_MENU) act('menu')
      if (presses & P_INTERACT && sim.pad) act('garage')
    }

    sim.horn = input.horn
    sim.step(dt, input.drive, running)
    boostEase.current += ((sim.car.boosting && running ? 1 : 0) - boostEase.current) * (1 - Math.exp(-dt * 8))
    const car = sim.car
    const spec = car.spec
    const px = car.pos[0]
    const pz = car.pos[2]
    // (the camera's look from last frame: what is in front of it is built first)
    const cb = cam.basis
    const fl = Math.hypot(cb[6], cb[8]) || 1
    tiles.update(px, pz, car.vel[0], car.vel[2], c.warp > 0, -cb[6] / fl, -cb[8] / fl)
    if (c.warp > 0) {
      c.warp -= dt
      if (tiles.progress(px, pz) >= 1 || c.warp <= 0) {
        c.warp = 0
        setWarping(false)
      }
    }

    /* ---- what the car is doing: marks, dust, sound, jolts ------------- */
    const speedAbs = Math.abs(car.speed)
    const calm = settingsStore.get().reduceMotion
    let slip = 0
    let looseWheels = 0
    let slipLoose = false
    if (running) {
      const yaw = car.yaw
      const bx = Math.sin(yaw)
      const bz = Math.cos(yaw)
      for (let w = 0; w < 4; w++) {
        const on = car.wheelOn[w] === 1
        const s = car.wheelSlip[w]
        const mat = car.wheelMat[w]
        const hard = mat === M_ASPHALT || mat === M_PAVE
        const hx = car.wheelHit[w * 3]
        const hy = car.wheelHit[w * 3 + 1]
        const hz = car.wheelHit[w * 3 + 2]
        if (on && !hard) looseWheels++
        if (on && s > slip) {
          slip = s
          slipLoose = !hard
        }
        if (on && hard && s > 0.3) {
          r.skid(w, hx, hy, hz, s, spec.wheelW)
          dustAcc.current[w] += dt * s * 14
          if (dustAcc.current[w] >= 1) {
            dustAcc.current[w] = 0
            r.emit(FX_SMOKE, hx, hy + 0.1, hz, bx * 1.5, 0.8, bz * 1.5, 0.7 + s * 0.6, 0)
          }
        } else {
          r.skid(w, hx, hy, hz, 0, 0)
          // Spray thrown up from a wet road.
          if (on && hard && sim.weather.wet > 0.3 && speedAbs > 10 && w >= 2) {
            dustAcc.current[w] += dt * sim.weather.wet * Math.min(18, speedAbs * 0.4)
            if (dustAcc.current[w] >= 1) {
              dustAcc.current[w] = 0
              r.emit(FX_SMOKE, hx, hy + 0.15, hz, bx * speedAbs * 0.22, 0.5, bz * speedAbs * 0.22, 0.45 + speedAbs * 0.02, 0)
            }
          }
          if (on && !hard && speedAbs > 3) {
            dustAcc.current[w] += dt * Math.min(26, speedAbs * 0.45 + s * 22)
            if (dustAcc.current[w] >= 1) {
              dustAcc.current[w] = 0
              r.emit(FX_DUST, hx, hy + 0.1, hz, bx * speedAbs * 0.18, 0.9 + s, bz * speedAbs * 0.18, 0.6 + speedAbs * 0.03, mat)
            }
          }
        }
      }
      const ev = sim.ev
      for (let i = 0; i < ev.n; i++) {
        const t = ev.type(i)
        const a = ev.a(i)
        if (t === EV_IMPACT) {
          audio?.crash(a)
          if (!calm) cam.kick(a)
          if (a > 6) haptics.heavy()
          else if (a > 2) haptics.tap()
          const n = Math.min(10, Math.floor(a * 1.4))
          for (let q = 0; q < n; q++) {
            r.emit(ev.b(i) === 2 ? FX_DUST : FX_SPARK, ev.x(i), ev.y(i) + 0.5, ev.z(i), (Math.random() - 0.5) * 7, 1 + Math.random() * 4, (Math.random() - 0.5) * 7, 0.2, 0)
          }
          if (a > 5) for (let q = 0; q < 5; q++) r.emit(FX_DEBRIS, ev.x(i), ev.y(i) + 0.6, ev.z(i), (Math.random() - 0.5) * 6, 2 + Math.random() * 3, (Math.random() - 0.5) * 6, 0.25, 0)
        } else if (t === EV_LAND) {
          audio?.land(ev.b(i))
          if (!calm) cam.kick(ev.b(i) * 0.5)
          if (ev.b(i) > 3) haptics.tap()
        } else if (t === EV_SPLASH) {
          audio?.splash()
          for (let q = 0; q < 14; q++) r.emit(FX_SPLASH, px + (Math.random() - 0.5) * 2, 0.1, pz + (Math.random() - 0.5) * 2, (Math.random() - 0.5) * 5, 3 + Math.random() * 4, (Math.random() - 0.5) * 5, 0.6, 0)
        } else if (t === EV_SHIFT) {
          audio?.shift()
        } else if (t === EV_SCRAPE) {
          if (Math.random() < 0.3) r.emit(FX_SPARK, ev.x(i), ev.y(i) + 0.3, ev.z(i), (Math.random() - 0.5) * 4, 1 + Math.random() * 2, (Math.random() - 0.5) * 4, 0.15, 0)
        } else if (t === EV_HONK) {
          const d = Math.hypot(ev.x(i) - px, ev.z(i) - pz)
          const gain = 0.09 / (1 + d * 0.06)
          audio?.beep(415, 0.32, 'square', gain)
          audio?.beep(520, 0.32, 'square', gain * 0.8)
        }
      }
    }
    if (audio) {
      const f = sound.current
      f.rpm = Math.max(0, Math.min(1, (car.rpm - spec.idle) / (spec.redline - spec.idle)))
      f.throttle = running && sim.mode === 'drive' ? car.gas : 0
      f.speed = speedAbs
      f.slip = running ? slip : 0
      f.loose = slipLoose
      f.rough = looseWheels / 4
      f.airborne = car.grounded === 0
      const horn = running && sim.mode === 'drive' && input.horn
      f.horn = horn && spec.livery !== 'police'
      f.siren = horn && spec.livery === 'police'
      f.inside = cam.inCockpit
      audio.update(dt, f)
      audio.setRain(sim.weather.rain)
      audio.setBoost(boostEase.current)
      if (sim.weather.thunder) audio.thunder()
    }

    /* ---- picture ------------------------------------------------------- */
    const { w, h } = sizeRef.current
    // Nitro widens the view a touch, so the world seems to rush at you.
    const lens = LENS[sim.options.view] * (1 + (calm ? 0 : 0.1) * boostEase.current)
    if (atHome) {
      // The title screen's slow circle round the car.
      homeAngle.current += dt * (calm ? 0.03 : 0.09)
      cam.titleOrbit(car.rpos[0], car.rpos[1], car.rpos[2], homeAngle.current, 8.6, 2.5, w / h)
    } else cam.update(dt, car, sim.options.camera, sim.mode === 'garage', input.lookYaw, input.lookPitch, input.lookBack, w / h, sim.gen, calm, sim.time, sim.options.leftHand, lens)
    fillView(sim, dt)
    // The big map covers the whole view with its own solid page: nothing drawn behind it would be seen.
    if (open !== 'map' || !mapTilesRef.current) r.render(view.current as FrameView)

    /* ---- HUD ----------------------------------------------------------- */
    const hud = hudRef.current
    const mph = sim.options.units === 'mph'
    if (hud) {
      hud.setSeat(cam.inCockpit)
      hud.setMap(sim.options.map !== 2)
      hud.setTilt(tiltOn ? tilt.value : null)
      hud.setNitro(nitroCar ? car.nitro : null, car.boosting)
      hud.frame(speedAbs * (mph ? 2.23694 : 3.6), Math.max(0, Math.min(1, (car.rpm - spec.idle) / (spec.redline - spec.idle))), car.gear)
      c.map -= dt
      if (c.map <= 0 && hud.map && open === null) {
        c.map = 0.085
        const ctx = hud.map.getContext('2d')
        if (ctx) {
          drawMap(ctx, hud.map.width, hud.map.height, sim.gen, {
            x: px, z: pz, yaw: car.yaw, span: 300 + speedAbs * 4, rotate: sim.options.map !== 1, round: true, accent: ACCENT, labels: null,
            tiles: mapTilesRef.current, layers: sim.options.layers & (LAYER_LAND | LAYER_GARAGES), pin: pinRef.current,
          })
          dash.current.stamp++
        }
      }
      c.text -= dt
      if (c.text <= 0) {
        c.text = 0.5
        hud.setPlace(sim.placeName ? `${sim.placeName} · ${sim.biome}` : sim.biome)
        const hh = Math.floor(sim.tod)
        const mm = Math.floor((sim.tod - hh) * 60)
        hud.setClock(`${hh < 10 ? '0' : ''}${hh}:${mm < 10 ? '0' : ''}${mm} · ${sim.weather.name}`)
        const pn = pinRef.current
        if (pn && Math.hypot(pn.x - px, pn.z - pz) < 35) {
          setPin(null)
          toast('You reached your waypoint.', 'good')
          audio?.ui('chime')
        }
        hud.setPin(pinRef.current ? bearing(px, pz, pinRef.current.x, pinRef.current.z, mph) : '')
      }
    }
    if (sim.headlights !== lightsOn) setLightsOn(sim.headlights)
    // The world's seed is part of it, so a new world's first garage is offered afresh.
    const key = sim.pad && sim.mode === 'drive' ? `${sim.seed}:${sim.pad.i},${sim.pad.j}` : ''
    if (key !== padKey.current) {
      padKey.current = key
      setPrompt(sim.pad && key ? { text: `Open ${sim.pad.name} garage`, action: 'garage' } : null)
    }
    if (sim.notes.length) {
      for (const n of sim.notes) {
        toast(n.text, n.tone)
        if (n.tone === 'good') {
          audio?.ui('chime')
          haptics.success()
        }
      }
      sim.notes.length = 0
    }
    if (c.hint > 0) {
      c.hint -= dt
      if (c.hint <= 0) setHint(false)
    }

    /* ---- saving, and keeping the frame rate ----------------------------- */
    c.save += dt
    if (c.save > 25 || (sim.dirty && c.save > 3)) {
      c.save = 0
      save()
    }
    // The frame rate, judged as a player feels it: real frame intervals (not the step the game is clamped to)
    // over two-second windows, against 60 frames a second (or a 30 Hz battery saver's rate), by the middle frame and
    // the slow ones. A 90 or 120 Hz screen is not chased: holding 60 is the aim, and a sharp picture. Too slow: on
    // Auto the world is drawn at a lower level first, at full sharpness; at the lowest level (or one the player
    // chose) the picture softens a step at a time, never below SCALE_FLOOR. Comfortably quick for a while: back up,
    // one step at a time.
    const p = perf.current
    const nowMs = p.last
    const iv = p.cur
    if (c.warp > 0 || iv <= 0 || iv > 400 || open !== null || atHome) {
      // Loading, a hidden tab, a pause, a panel over the world or the title screen: not a measure of driving.
      p.iv.length = 0
      p.t0 = nowMs
    } else {
      p.iv.push(iv)
      if (nowMs - p.t0 >= 2000 && p.iv.length >= 10) {
        const a = p.iv.slice().sort((x, y) => x - y)
        p.iv.length = 0
        p.t0 = nowMs
        const med = a[a.length >> 1]
        const p90 = a[Math.floor(a.length * 0.9)]
        // The screen's interval: the quickest frames that come often (a quarter of them), snapped to a known rate.
        const q10 = a[Math.floor(a.length * 0.25)]
        const rates = [1000 / 144, 1000 / 120, 1000 / 90, 1000 / 75, 1000 / 60, 1000 / 30]
        let ref = rates[0]
        for (const r of rates) if (Math.abs(r - q10) < Math.abs(ref - q10)) ref = r
        // Learn it at once downward, and upward at once only when the frames are as steady as a capped screen's
        // (a battery saver's 30 Hz); otherwise slowly (a struggling device's frames are not its screen's).
        // A rate is the screen's only if the quickest frames sit right on it (a device at 25 fps is not a 30 Hz screen).
        // A faster rate is taken at once; a slower one (a 30 Hz battery saver) only once there is nothing left to
        // lower and the frames still sit exactly on it, so a device that merely manages 30 fps still gets help.
        const auto0 = sim.options.quality < 0
        const floored = scale.current <= SCALE_FLOOR + 0.01 && (!auto0 || quality.current === 0)
        if (Math.abs(q10 - ref) < ref * 0.04 && (ref <= p.ref || (floored && p90 < q10 * 1.06))) p.ref = ref
        const target = Math.max(p.ref, 1000 / 60)
        const slow = med > target * 1.15 || p90 > target * 1.9
        const quick = med < target * 1.08 && p90 < target * 1.4
        const auto = sim.options.quality < 0
        if (p.grace > 0) p.grace -= 2
        else if (slow) {
          p.good = 0
          if (auto && quality.current > 0) {
            // Slow twice running: draw less world, at full sharpness. Programs are rebuilt, so wait a moment before
            // judging again. That level failed here: it is not tried again this session.
            if (++p.low >= 2) {
              p.low = 0
              p.changed = nowMs
              p.ceil = quality.current - 1
              setQuality(quality.current - 1)
              p.grace = 4
            }
          } else if (scale.current > SCALE_FLOOR + 0.01) {
            scale.current = Math.max(SCALE_FLOOR, scale.current - (med > target * 1.8 ? 0.1 : 0.05))
            applySize()
          }
        } else if (quick) {
          p.low = 0
          if (++p.good >= 4) {
            p.good = 0
            if (scale.current < 1) {
              scale.current = Math.min(1, scale.current + 0.05)
              applySize()
            } else if (auto && quality.current < Math.min(picked.current, p.ceil) && nowMs - p.changed > 30000) {
              p.changed = nowMs
              setQuality(quality.current + 1)
              p.grace = 4
            }
          }
        } else {
          p.good = 0
        }
      }
    }
  }

  // The frame loop: runs once the world is built, while the app is in front and the display works.
  const frameRef = useRef(frame)
  frameRef.current = frame
  const looping = booted && active && !fail
  useEffect(() => {
    if (!looping) return
    loopOn.current = true
    let raf = 0
    let last = performance.now()
    let prev = last
    let vsync = 1000 / 60
    const tick = (now: number): void => {
      // The screen's own interval, smoothed. A phone whose screen refreshes 120 times a second or more draws every
      // other refresh: a steady 60 frames a second for half the work, so it stays cooler and keeps its speed.
      const raw = now - prev
      prev = now
      if (raw > 3 && raw < 50) vsync += (raw - vsync) * 0.05
      if (PHONE && vsync < 9.6 && now - last < 12) {
        raf = requestAnimationFrame(tick)
        return
      }
      // Seconds since the last frame, never more than a tenth: a long stall must not become one enormous step.
      const dt = Math.min((now - last) / 1000, 0.1)
      last = now
      // One bad frame must not stop the game: the loop only carries on if this returns.
      try {
        frameRef.current(dt)
      } catch (err) {
        if (!failed.current) {
          failed.current = true
          console.error('[driveverse] frame failed', err)
        }
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => {
      loopOn.current = false
      cancelAnimationFrame(raf)
    }
  }, [looping])

  // The back button, by what is on screen. (The title screen's own pages take it first.)
  useBack(() => {
    const p = panelRef.current
    if (p === 'menu' || p === 'map') {
      setPanel(null)
      setTick((t) => t + 1)
      return
    }
    if (p === 'garage') {
      drive()
      return
    }
    // On the title screen the back button leaves the app.
    if (homeRef.current) return false
    if (simRef.current) setPanel('menu')
  }, booted && !fail)

  /* ====================================================================== */
  /* Looking around by dragging the view                                    */
  /* ====================================================================== */

  function onViewDown(e: React.PointerEvent<HTMLCanvasElement>): void {
    if (drag.current.id !== -1 || panelRef.current === 'menu' || panelRef.current === 'map') return
    drag.current = { id: e.pointerId, x: e.clientX, y: e.clientY }
    e.currentTarget.setPointerCapture(e.pointerId)
  }

  function onViewMove(e: React.PointerEvent<HTMLCanvasElement>): void {
    const d = drag.current
    if (d.id !== e.pointerId) return
    inputRef.current?.dragLook(e.clientX - d.x, e.clientY - d.y)
    d.x = e.clientX
    d.y = e.clientY
  }

  function onViewUp(e: React.PointerEvent<HTMLCanvasElement>): void {
    if (drag.current.id !== e.pointerId) return
    drag.current.id = -1
    inputRef.current?.endLook()
  }

  /* ====================================================================== */
  /* Panels                                                                 */
  /* ====================================================================== */

  const sim = simRef.current
  const cls =
    'dv' +
    (settings.reduceMotion ? ' dv--calm' : '') +
    (settings.highContrast ? ' dv--contrast' : '') +
    (settings.largeText ? ' dv--large' : '') +
    (touch ? ' dv--touch' : '')

  function pickVehicle(i: number): void {
    if (!sim) return
    sim.setVehicle(i)
    rendRef.current?.prepareCar(i)
    audioRef.current?.setVoice(VEHICLES[i])
    // A model's own colour comes with it until the player chooses another.
    setGarage((g) => ({ ...g, type: sim.carType, paint: sim.carPaint }))
    audioRef.current?.ui('select')
    haptics.select()
  }

  function pickPaint(i: number): void {
    if (!sim) return
    sim.setPaint(i)
    setGarage((g) => ({ ...g, paint: sim.carPaint }))
    audioRef.current?.ui('click')
  }

  function showTitle(on: boolean): void {
    homeRef.current = on
    setTitleState(on)
    inputRef.current?.release()
  }

  /** "Continue" on the title screen: into the car, or into the first garage on a first visit. */
  function leaveHome(): void {
    const sim = simRef.current
    if (!sim) return
    // The tap that starts the drive also starts the sound.
    audioRef.current?.unlock()
    audioRef.current?.setSilenced(false)
    showTitle(false)
    if (!sim.started) {
      sim.enterHomeGarage()
      garageFrom.current = sim.carType
      setGarage({ type: sim.carType, paint: sim.carPaint, place: sim.pad?.name ?? '' })
      setPanel('garage')
    } else {
      setPanel(null)
    }
    camRef.current?.snap()
    if (sim.hints < 3) {
      sim.hints++
      clocks.current.hint = 14
      setHint(true)
    }
    audioRef.current?.ui('go')
  }

  function drive(): void {
    if (!sim) return
    const changed = sim.carType !== garageFrom.current
    sim.leaveGarage()
    camRef.current?.snap()
    setPanel(null)
    save()
    audioRef.current?.ui('go')
    haptics.success()
    // A break in play: driving off in a different car (Android app only).
    if (changed) adBreak()
  }

  function setPin(p: MapPoint | null): void {
    pinRef.current = p
    setPinState(p)
  }

  /** Tilt steering on: the browser may first ask for motion access (it must be asked from a tap). */
  function startTilt(): void {
    const tilt = tiltRef.current
    if (!tilt || !sim) return
    void Tilt.ask().then((ok) => {
      if (!ok) {
        const msg = 'This browser did not allow motion access, so tilt steering cannot start. Allow motion for this site, then try again.'
        setTiltNote(msg)
        if (panelRef.current !== 'menu') toast(msg, 'warn')
        return
      }
      setTiltNote('')
      tilt.setSensitivity(sim.options.tiltSens)
      tilt.start()
      tiltWait.current = 0
      if (!sim.options.tilt) changeOptions({ tilt: true })
    })
  }

  function centreTilt(): void {
    const tilt = tiltRef.current
    if (!tilt) return
    if (!tilt.live) startTilt()
    else {
      tilt.centre()
      toast('Straight ahead is set.')
    }
  }

  function changeOptions(patch: Partial<GameOptions>): void {
    if (!sim) return
    if (patch.tilt === true && !tiltRef.current?.running) {
      // Tilt switches itself on once the browser allows the sensor; the rest of the change goes ahead now.
      startTilt()
      const { tilt: _ask, ...rest } = patch
      patch = rest
      if (Object.keys(patch).length === 0) return
    }
    if (patch.tilt === false) tiltRef.current?.stop()
    if (patch.tiltSens !== undefined) tiltRef.current?.setSensitivity(patch.tiltSens)
    sim.setOptions(patch)
    setOptionsState({ ...sim.options })
    if (patch.quality !== undefined) {
      setQuality(patch.quality >= 0 ? patch.quality : pickQuality())
      // The player's own choice: the governor starts afresh (no level remembered as failed).
      perf.current.ceil = 99
      perf.current.grace = 4
    }
    save()
  }

  function travel(p: PlaceView): void {
    if (!sim) return
    sim.travel(p.i, p.j)
    setPanel(null)
    warp()
    toast(`Arrived in ${p.name}`)
  }

  function home(): void {
    if (!sim) return
    sim.travel(0, 0)
    setPanel(null)
    warp()
  }

  function newWorld(seed: number, world: WorldSettings): void {
    const tiles = tilesRef.current
    if (!sim || !tiles) return
    sim.newWorld(seed, world)
    tiles.reset(seed, sim.gen.world)
    mapTilesRef.current?.reset(seed, sim.gen.world)
    setPin(null)
    setPanel(null)
    warp()
    save()
    if (sim.started) toast('A new world.', 'good')
  }

  return (
    <div className="dv-stage">
      <div ref={stageRef} className={cls}>
        <canvas
          ref={canvasRef}
          className="dv__view"
          onPointerDown={onViewDown}
          onPointerMove={onViewMove}
          onPointerUp={onViewUp}
          onPointerCancel={onViewUp}
        />
        {fail === 'webgl' && (
          <Notice
            title="This phone cannot draw the game"
            text="Wandercar needs 3D graphics (WebGL), which this phone's Android System WebView does not offer. Updating Android System WebView from the Play Store usually fixes it."
          />
        )}
        {fail === 'lost' && (
          <Notice
            title="The display was reset"
            text="The phone took the graphics away from the game for a moment. Your car and your progress are saved."
            action={{ label: 'Start again', onClick: () => window.location.reload() }}
          />
        )}
        {!fail && booted && sim && options && (
          <div className="dv__safe">
            {titleUp && panel !== 'menu' && (
              <Home
                seed={sim.seed}
                world={sim.gen.world}
                minutes={minutes()}
                carName={VEHICLES[sim.carType].name}
                places={sim.placeViews().length}
                accent={ACCENT}
                onContinue={leaveHome}
                onNewWorld={(seed, world) => {
                  const first = !sim.started
                  newWorld(seed, world)
                  leaveHome()
                  // A break in play while the new world loads (Android app only); never before the first drive.
                  if (!first) adBreak()
                }}
                onSettings={() => setPanel('menu', 'settings')}
                onCredits={() => setPanel('menu', 'credits')}
                fresh={!sim.started}
                car={{ name: VEHICLES[sim.carType].name, kind: VEHICLES[sim.carType].kind, power: VEHICLES[sim.carType].power, top: VEHICLES[sim.carType].topSpeed, ultra: !!VEHICLES[sim.carType].ultra }}
                units={options.units}
                quality={options.quality}
                clock={options.clock}
                onQuality={(quality) => changeOptions({ quality })}
                onClock={(clock) => changeOptions({ clock })}
              />
            )}
            {panel !== 'garage' && !titleUp && (
              <Hud
                ref={hudRef}
                input={inputRef.current as Input}
                touch={touch}
                units={options.units}
                prompt={panel === null ? prompt : null}
                toasts={toasts}
                hint={hint && panel === null}
                lightsOn={lightsOn}
                pad={options.pad === 'tilt' && !options.tilt ? 'pedals' : options.pad}
                hand={options.hand}
                padSize={options.padSize}
                padAlpha={options.padAlpha}
                autoGas={options.pad !== 'thumb' && (options.autoGas || options.pad === 'sides')}
                nitro={options.nitro && hasNitro(VEHICLES[sim.carType])}
                onAction={act}
                onCentre={centreTilt}
              />
            )}
            {panel === 'garage' && (
              <Garage
                place={garage.place}
                type={garage.type}
                paint={garage.paint}
                paintsOpen={sim.paintsOpen}
                driven={VEHICLES.map((v) => (sim.stats.byCar[v.id] ?? 0) / 1000)}
                units={options.units}
                onType={pickVehicle}
                onPaint={pickPaint}
                onDrive={drive}
              />
            )}
            {panel === 'menu' && (
              <Menu
                options={options}
                onOption={changeOptions}
                goals={sim.goals()}
                stats={sim.statLines()}
                places={sim.placeViews()}
                seed={sim.seed}
                world={sim.gen.world}
                onTravel={travel}
                onHome={home}
                onTitle={() => {
                  setPanel(null)
                  showTitle(true)
                }}
                touch={touch}
                tiltOk={touch && Tilt.supported()}
                tiltNote={tiltNote}
                onCentreTilt={centreTilt}
                settings={settings}
                onSettings={(patch) => settingsStore.set(patch)}
                start={menuStart}
                car={{ type: sim.carType, paint: sim.carPaint }}
                onClose={() => {
                  setPanel(null)
                  setTick((t) => t + 1)
                }}
              />
            )}
            {panel === 'map' && mapTilesRef.current && (
              <MapView
                gen={sim.gen}
                tiles={mapTilesRef.current}
                car={{ x: sim.car.pos[0], z: sim.car.pos[2], yaw: sim.car.yaw }}
                places={sim.placeViews()}
                units={options.units}
                accent={ACCENT}
                layers={options.layers}
                mini={options.map}
                pin={pin}
                onLayers={(layers) => changeOptions({ layers })}
                onMini={(map) => changeOptions({ map })}
                onPin={setPin}
                onTravel={travel}
                onClose={() => setPanel(null)}
              />
            )}
          </div>
        )}
        {warping && <div className="dv__veil" aria-hidden="true" />}
      </div>
    </div>
  )
}
