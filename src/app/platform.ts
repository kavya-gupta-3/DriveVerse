/**
 * Driveverse's own platform layer: the few things the game needs from the
 * device, with no shell around it.
 *
 *   settings   sound, vibration and accessibility, kept on the device
 *   saves      the one saved game, kept on the device
 *   haptics    short vibrations (Android only; silent elsewhere)
 *   lifecycle  the app going to the background and coming back
 *   back       the Android back button (and Escape on a keyboard), routed to
 *              whatever screen is on top
 *
 * Nothing here talks to a network. Everything is stored in the app's own
 * private storage and stays on the device.
 */
import { useEffect, useRef, useSyncExternalStore } from 'react'
import { App } from '@capacitor/app'
import { Capacitor, type PluginListenerHandle } from '@capacitor/core'

/* ---------------------------------------------------------------------- */
/* Settings                                                               */
/* ---------------------------------------------------------------------- */

export interface Settings {
  /** Effects volume, 0..1. */
  volume: number
  /** Vibration on bumps, crashes and taps. */
  haptics: boolean
  /** No camera shake, no animated UI. Starts from the system setting. */
  reduceMotion: boolean
  highContrast: boolean
  largeText: boolean
}

const SETTINGS_KEY = 'driveverse.settings.v1'

function systemReducedMotion(): boolean {
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches
  } catch {
    return false
  }
}

const DEFAULTS: Settings = { volume: 0.8, haptics: true, reduceMotion: false, highContrast: false, largeText: false }

function loadSettings(): Settings {
  const base = { ...DEFAULTS, reduceMotion: systemReducedMotion() }
  try {
    const raw = localStorage.getItem(SETTINGS_KEY)
    if (!raw) return base
    const s = JSON.parse(raw) as Partial<Settings>
    return {
      volume: typeof s.volume === 'number' ? Math.max(0, Math.min(1, s.volume)) : base.volume,
      haptics: typeof s.haptics === 'boolean' ? s.haptics : base.haptics,
      reduceMotion: typeof s.reduceMotion === 'boolean' ? s.reduceMotion : base.reduceMotion,
      highContrast: typeof s.highContrast === 'boolean' ? s.highContrast : base.highContrast,
      largeText: typeof s.largeText === 'boolean' ? s.largeText : base.largeText,
    }
  } catch {
    return base
  }
}

let current: Settings = loadSettings()
const listeners = new Set<() => void>()

export const settingsStore = {
  get(): Settings {
    return current
  },
  set(patch: Partial<Settings>): void {
    current = { ...current, ...patch }
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(current))
    } catch {
      /* storage full or unavailable: the change holds for this session */
    }
    listeners.forEach((l) => l())
  },
  subscribe(fn: () => void): () => void {
    listeners.add(fn)
    return () => listeners.delete(fn)
  },
}

export function useSettings(): Settings {
  return useSyncExternalStore(settingsStore.subscribe, settingsStore.get, settingsStore.get)
}

/* ---------------------------------------------------------------------- */
/* The saved game                                                         */
/* ---------------------------------------------------------------------- */

const SAVE_KEY = 'driveverse.save.v1'

export async function loadSave(): Promise<unknown> {
  try {
    const raw = localStorage.getItem(SAVE_KEY)
    return raw ? (JSON.parse(raw) as unknown) : null
  } catch {
    return null
  }
}

export function writeSave(data: unknown): void {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(data))
  } catch {
    /* storage full: the last good save stays */
  }
}

/* ---------------------------------------------------------------------- */
/* Haptics                                                                */
/* ---------------------------------------------------------------------- */

function buzz(p: number | number[]): void {
  if (!current.haptics) return
  try {
    navigator.vibrate?.(p)
  } catch {
    /* no vibrator */
  }
}

export const haptics = {
  tap: (): void => buzz(10),
  select: (): void => buzz(16),
  success: (): void => buzz([14, 40, 24]),
  heavy: (): void => buzz(42),
}

/* ---------------------------------------------------------------------- */
/* Lifecycle                                                              */
/* ---------------------------------------------------------------------- */

export const isNative = Capacitor.isNativePlatform()

/**
 * Calls back with false when the app leaves the front and true when it is in
 * front again. Each change is reported once.
 *
 * On Android the activity's pause is the signal: going home first only pauses
 * it, and it may be a while before it is stopped (when Capacitor's
 * appStateChange fires) or the page is marked hidden, while the game would
 * go on driving and playing its sound behind the home screen.
 */
export function onActiveChange(fn: (active: boolean) => void): () => void {
  let last = document.visibilityState === 'visible'
  const report = (on: boolean): void => {
    if (on === last) return
    last = on
    fn(on)
  }
  const onVis = (): void => report(document.visibilityState === 'visible')
  document.addEventListener('visibilitychange', onVis)
  const handles: Promise<PluginListenerHandle>[] = []
  if (isNative) {
    handles.push(
      App.addListener('pause', () => report(false)),
      App.addListener('resume', () => report(true)),
      App.addListener('appStateChange', (s) => report(s.isActive)),
    )
  }
  return () => {
    document.removeEventListener('visibilitychange', onVis)
    for (const h of handles) void h.then((x) => x.remove())
  }
}

/** Sends the app to the background, as the back button does on Android's home screen. */
export function leaveApp(): void {
  if (isNative) void App.minimizeApp()
}

/* ---------------------------------------------------------------------- */
/* Back                                                                   */
/* ---------------------------------------------------------------------- */

/** Handlers, newest last. A handler returns false to pass the press down to the one below. */
const backStack: { fn: () => boolean | void }[] = []

function pressBack(): void {
  for (let i = backStack.length - 1; i >= 0; i--) {
    if (backStack[i].fn() !== false) return
  }
  leaveApp()
}

let backWired = false

/** Wires the Android back button and the Escape key to the stack, once. */
export function wireBack(): void {
  if (backWired) return
  backWired = true
  if (isNative) void App.addListener('backButton', () => pressBack())
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !e.repeat) {
      e.preventDefault()
      pressBack()
    }
  })
}

/**
 * While `active`, the back button goes to `handler` (latest one wins). Return
 * false from it to let the screen underneath handle the press instead.
 */
export function useBack(handler: () => boolean | void, active = true): void {
  const ref = useRef(handler)
  ref.current = handler
  useEffect(() => {
    if (!active) return
    const entry = { fn: () => ref.current() }
    backStack.push(entry)
    return () => {
      const i = backStack.indexOf(entry)
      if (i >= 0) backStack.splice(i, 1)
    }
  }, [active])
}

/* ---------------------------------------------------------------------- */
/* In a browser                                                           */
/* ---------------------------------------------------------------------- */

/** Playing in a web browser (the PC and mobile web version), not the Android app or an installed home-screen app. */
export const inBrowser = !isNative && typeof window !== 'undefined' && !window.matchMedia('(display-mode: fullscreen), (display-mode: standalone)').matches

/** The browser can put the game full screen (phones' browsers hide their bars; iPhones cannot). */
export const canFullscreen = inBrowser && typeof document !== 'undefined' && !!document.fullscreenEnabled

const onFullscreen = (cb: () => void): (() => void) => {
  document.addEventListener('fullscreenchange', cb)
  return () => document.removeEventListener('fullscreenchange', cb)
}

/** Whether the game is full screen now, kept current. */
export function useFullscreen(): boolean {
  return useSyncExternalStore(onFullscreen, () => !!document.fullscreenElement, () => false)
}

/** Full screen on or off. On a phone, full screen also turns the game sideways where the browser allows it. */
export async function setFullscreen(on: boolean): Promise<void> {
  try {
    if (on && !document.fullscreenElement) {
      await document.documentElement.requestFullscreen({ navigationUI: 'hide' })
      const o = screen.orientation as ScreenOrientation & { lock?: (o: string) => Promise<void> }
      if (window.matchMedia('(pointer: coarse)').matches && o?.lock) await o.lock('landscape').catch(() => undefined)
    } else if (!on && document.fullscreenElement) {
      await document.exitFullscreen()
    }
  } catch {
    // The browser said no (not from a tap, or not allowed): the game carries on as it is.
  }
}
