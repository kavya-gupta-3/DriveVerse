/**
 * The size of everything drawn over the game, from the size of the screen.
 *
 * The stylesheets measure the UI in rem, and 1rem is 14px times this scale.
 * A phone on its side is short (about 360 to 430 px), so there the UI shrinks
 * until a page laid out for 480 px fits without scrolling; a tablet or a
 * laptop keeps it as drawn; a big desktop window grows it a little so it is
 * not lost on the screen. The touch controls keep their own size (thumbs do
 * not shrink with the screen) and have their own Size setting.
 */

/** The UI scale for a window of w × h CSS px. */
export function uiScale(w: number, h: number): number {
  let k: number
  if (w >= h) {
    // On its side: the height decides, then the width keeps a 900 px wide page on screen.
    k = h < 480 ? h / 480 : h <= 720 ? 1 : 1 + (h - 720) / 1200
    k = Math.min(k, Math.max(0.76, w / 900))
  } else {
    // Upright: one column, as wide as the screen.
    k = Math.min(1, w / 430)
  }
  return Math.max(0.76, Math.min(1.3, k))
}

/** Sets the root size now and whenever the window changes. */
export function followScreenSize(): void {
  const apply = (): void => {
    const k = uiScale(window.innerWidth, window.innerHeight)
    document.documentElement.style.fontSize = `${(14 * k).toFixed(2)}px`
  }
  apply()
  window.addEventListener('resize', apply)
  window.addEventListener('orientationchange', apply)
}
