/**
 * Tilt steering: the phone or tablet is the steering wheel.
 *
 * The device's orientation gives the direction of gravity in the device's own
 * frame; turned into the screen's frame (whichever way up the screen is), its
 * sideways part is how far the screen is tipped left or right. That works the
 * same held upright like a wheel or lying back in the hands. Sensitivity sets
 * the tip that gives full lock; a small dead zone keeps the car straight when
 * the hands are only roughly level, and "centre" makes the way it is held now
 * the straight-ahead.
 *
 * iOS asks the player for motion access, which a page may only request from a
 * tap: ask() must be called from one.
 */

/** Tip for full lock at sensitivity 0 and 100, in degrees. */
const LOCK_LOW = 42
const LOCK_HIGH = 11
const DEAD = 0.025

export class Tilt {
  /** Steering, -1 (left) .. 1 (right). */
  value = 0
  /** True once a reading with real angles has arrived since start(). */
  live = false
  private on = false
  private sens = 50
  /** The sideways part of gravity (sine of the tip) that counts as straight ahead. */
  private zero = 0
  private side = 0

  /** Whether this browser knows about device orientation at all. */
  static supported(): boolean {
    return typeof window !== 'undefined' && 'DeviceOrientationEvent' in window
  }

  /** Asks for motion access where the browser wants that (iOS); true when allowed. Call from a tap. */
  static async ask(): Promise<boolean> {
    if (!Tilt.supported()) return false
    const D = window.DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> }
    if (typeof D.requestPermission === 'function') {
      try {
        return (await D.requestPermission()) === 'granted'
      } catch {
        return false
      }
    }
    return true
  }

  private readonly onEvent = (e: DeviceOrientationEvent): void => {
    if (e.beta === null || e.gamma === null) return
    const b = (e.beta * Math.PI) / 180
    const g = (e.gamma * Math.PI) / 180
    // Gravity in the device's frame (x right, y up the screen held upright, z out of the glass).
    const dx = Math.sin(g) * Math.cos(b)
    const dy = -Math.sin(b)
    const scr = typeof screen !== 'undefined' && screen.orientation ? screen.orientation.angle : Number((window as unknown as { orientation?: number }).orientation ?? 0)
    const a = ((Math.round(scr / 90) % 4) + 4) % 4
    // Its part along the screen's right-hand side, as the player sees the screen.
    const side = a === 0 ? dx : a === 1 ? -dy : a === 2 ? -dx : dy
    this.side = side
    this.live = true
    const lock = Math.sin(((LOCK_LOW + (LOCK_HIGH - LOCK_LOW) * (this.sens / 100)) * Math.PI) / 180)
    let v = side - this.zero
    v = Math.abs(v) < DEAD ? 0 : (v - Math.sign(v) * DEAD) / (lock - DEAD)
    v = v < -1 ? -1 : v > 1 ? 1 : v
    // A touch of smoothing against the sensor's jitter; readings come about sixty times a second.
    this.value += (v - this.value) * 0.55
  }

  start(): void {
    if (this.on || !Tilt.supported()) return
    this.on = true
    this.live = false
    window.addEventListener('deviceorientation', this.onEvent)
  }

  stop(): void {
    if (!this.on) return
    this.on = false
    this.value = 0
    window.removeEventListener('deviceorientation', this.onEvent)
  }

  get running(): boolean {
    return this.on
  }

  /** 0..100. */
  setSensitivity(s: number): void {
    this.sens = s < 0 ? 0 : s > 100 ? 100 : s
  }

  /** The way the device is held now becomes straight ahead. */
  centre(): void {
    this.zero = this.side
    this.value = 0
  }
}
