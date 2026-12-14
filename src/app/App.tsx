/**
 * The app: the game, and the loading screen over it until the first picture
 * of the world is ready.
 */
import { lazy, Suspense, useEffect, useState, useSyncExternalStore } from 'react'

import emblem from '../../branding/emblem-512.png'
import wordmark from '../../branding/wordmark.svg'
import { startAds } from './ads'
import { canFullscreen, inBrowser, setFullscreen, useSettings, wireBack } from './platform'

// The 3D engine is the big part of the app: the loading screen is up while it is read in.
const Game = lazy(() => import('../game/game'))

/** The loading screen: the logo, and a road that fills in as the world is built. */
function Boot({ progress, leaving }: { progress: number; leaving: boolean }) {
  const pct = Math.round(Math.max(0.04, Math.min(1, progress)) * 100)
  return (
    <div className={leaving ? 'dv-boot dv-boot--out' : 'dv-boot'} role="status" aria-live="polite" aria-label={`Loading, ${pct}%`}>
      <div className="dv-boot__brand">
        <img className="dv-boot__emblem" src={emblem} alt="" />
        <img className="dv-boot__word" src={wordmark} alt="Wandercar" />
      </div>
      <div className="dv-boot__road" aria-hidden="true">
        <i style={{ width: `${pct}%` }} />
      </div>
      <p className="dv-boot__line">{progress < 0.02 ? 'Starting the engine…' : 'Building the world around you…'}</p>
    </div>
  )
}

/** Whether a media query matches, kept current. */
function useMedia(query: string): boolean {
  return useSyncExternalStore(
    (cb) => {
      const m = window.matchMedia(query)
      m.addEventListener('change', cb)
      return () => m.removeEventListener('change', cb)
    },
    () => window.matchMedia(query).matches,
    () => false,
  )
}

/**
 * In a phone's browser held upright: the game is made to be played across the screen, so it asks to be turned.
 * (The Android app is always sideways.) It can be waved away.
 */
function TurnHint() {
  const upright = useMedia('(orientation: portrait) and (pointer: coarse)')
  const [gone, setGone] = useState(false)
  if (!inBrowser || !upright || gone) return null
  return (
    <div className="dv-turn" role="dialog" aria-label="Turn your phone sideways">
      <svg className="dv-turn__phone" viewBox="0 0 64 64" width="72" height="72" aria-hidden="true">
        <rect x="20" y="6" width="24" height="44" rx="4" fill="none" stroke="currentColor" strokeWidth="3" />
        <path d="M46 54a16 16 0 0 1-22 4" fill="none" stroke="#ffb547" strokeWidth="3" strokeLinecap="round" />
        <path d="M22 54l2 4 4-2" fill="none" stroke="#ffb547" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <p className="dv-turn__title">Turn your phone sideways</p>
      <p className="dv-turn__text">Wandercar is made to be played across the screen.</p>
      {canFullscreen && (
        <button type="button" className="dv-turn__go" onClick={() => void setFullscreen(true)}>Full screen</button>
      )}
      <button type="button" className="dv-turn__skip" onClick={() => setGone(true)}>Play upright anyway</button>
    </div>
  )
}

export function App() {
  const settings = useSettings()
  const [ready, setReady] = useState(false)
  const [progress, setProgress] = useState(0)
  const [bootGone, setBootGone] = useState(false)

  useEffect(() => wireBack(), [])

  // Ads (Android only) start once the game is on screen, so a consent form never covers the loading screen.
  useEffect(() => {
    if (ready) void startAds()
  }, [ready])

  // The loading screen fades, then leaves the page.
  useEffect(() => {
    if (!ready) return
    const t = window.setTimeout(() => setBootGone(true), settings.reduceMotion ? 0 : 450)
    return () => window.clearTimeout(t)
  }, [ready, settings.reduceMotion])

  const cls = ['dv-app', settings.largeText && 'dv-app--large', settings.highContrast && 'dv-app--contrast', settings.reduceMotion && 'dv-app--calm']
    .filter(Boolean)
    .join(' ')

  return (
    <div className={cls}>
      <Suspense fallback={null}>
        <Game onReady={() => setReady(true)} onProgress={setProgress} />
      </Suspense>
      {!bootGone && <Boot progress={ready ? 1 : progress} leaving={ready} />}
      <TurnHint />
    </div>
  )
}
