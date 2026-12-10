/**
 * Controls: keyboard, gamepad and the on-screen touch pad, merged into one
 * DriveInput each frame, plus the one-off presses (camera, reset, map…).
 *
 * Keyboard steering stays raw (-1, 0, 1): the physics smooths it. Touch and
 * stick steering are already analogue.
 */
import { P_CAMERA, P_INTERACT, P_LIGHTS, P_MAP, P_MENU, P_RESET, type DriveInput, type InputSource } from './engine/types'

const PRESS: Record<string, number> = {
  KeyC: P_CAMERA, KeyR: P_RESET, KeyL: P_LIGHTS, KeyM: P_MAP, KeyO: P_MENU, KeyE: P_INTERACT, KeyG: P_INTERACT, Enter: P_INTERACT,
}
const BLOCK = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space']
/** Gamepad buttons (standard mapping) that count as presses. */
const PAD_PRESS: [number, number][] = [[3, P_CAMERA], [1, P_RESET], [5, P_LIGHTS], [8, P_MAP], [9, P_MENU]]

export class Input implements InputSource {
  readonly drive: DriveInput = { steer: 0, throttle: 0, brake: 0, handbrake: false }
  horn = false
  lookYaw = 0
  lookPitch = 0
  /** True while the look-back key or bumper is held. */
  lookBack = false
  device: 'keys' | 'touch' | 'pad' = 'keys'

  private keys = new Set<string>()
  private presses = 0
  private tSteer: number | null = null
  private tTilt: number | null = null
  private tBoost = false
  /** Whether the car being driven has nitro and it is switched on; the game sets it each frame. */
  nitroAllowed = false
  /** The car drives on by itself (a touch layout or setting asks it); the game sets it each frame. */
  autoGas = false
  private tGas = 0
  private tBrake = 0
  private tHand = false
  private tHorn = false
  private dragging = false
  private padHeld = 0

  /** Starts listening to the keyboard; returns the function that stops it. */
  attach(target: Window): () => void {
    const typing = (e: KeyboardEvent): boolean => {
      const t = e.target as HTMLElement | null
      return !!t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA')
    }
    const down = (e: KeyboardEvent): void => {
      if (typing(e) || e.metaKey || e.ctrlKey || e.altKey) return
      if (BLOCK.includes(e.code)) e.preventDefault()
      if (e.repeat) return
      this.keys.add(e.code)
      this.device = 'keys'
      // Enter on a focused button is that button's, not the garage's.
      const onButton = (e.target as HTMLElement | null)?.tagName === 'BUTTON'
      const bit = PRESS[e.code]
      if (bit && !(onButton && e.code === 'Enter')) this.presses |= bit
    }
    const up = (e: KeyboardEvent): void => {
      this.keys.delete(e.code)
    }
    const blur = (): void => this.release()
    target.addEventListener('keydown', down, { passive: false })
    target.addEventListener('keyup', up)
    target.addEventListener('blur', blur)
    return () => {
      target.removeEventListener('keydown', down)
      target.removeEventListener('keyup', up)
      target.removeEventListener('blur', blur)
    }
  }

  poll(dt: number): void {
    const k = this.keys
    const d = this.drive
    let steer = (k.has('KeyD') || k.has('ArrowRight') ? 1 : 0) - (k.has('KeyA') || k.has('ArrowLeft') ? 1 : 0)
    let gas = k.has('KeyW') || k.has('ArrowUp') ? 1 : 0
    let brake = k.has('KeyS') || k.has('ArrowDown') ? 1 : 0
    let hand = k.has('Space')
    let horn = k.has('KeyH')
    let boost = k.has('ShiftLeft') || k.has('ShiftRight') || k.has('KeyN') || this.tBoost
    let back = k.has('KeyV')
    if (this.tSteer !== null) steer = this.tSteer
    // Tilt steering, when it is on, unless the keys or a finger on the pad are steering.
    else if (this.tTilt !== null && steer === 0) steer = this.tTilt
    if (this.tGas > gas) gas = this.tGas
    if (this.tBrake > brake) brake = this.tBrake
    // Driving on by itself: full throttle unless the brake is held (which also backs the car up).
    if (this.autoGas && brake < 0.05) gas = 1
    if (this.tHand) hand = true
    if (this.tHorn) horn = true

    const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : null
    let held = 0
    if (pads) {
      for (let i = 0; i < pads.length; i++) {
        const p = pads[i]
        if (!p || !p.connected || p.mapping !== 'standard') continue
        const ax = p.axes[0] || 0
        if (Math.abs(ax) > 0.12) {
          const m = (Math.abs(ax) - 0.12) / 0.88
          steer = Math.sign(ax) * m * (0.6 + 0.4 * m)
          this.device = 'pad'
        }
        const rt = p.buttons[7] ? p.buttons[7].value : 0
        const lt = p.buttons[6] ? p.buttons[6].value : 0
        if (rt > 0.05) gas = Math.max(gas, rt)
        if (lt > 0.05) brake = Math.max(brake, lt)
        if (rt > 0.05 || lt > 0.05) this.device = 'pad'
        if (p.buttons[0] && p.buttons[0].pressed) hand = true
        // X fires the nitro; the horn is on the left stick's click.
        if (p.buttons[2] && p.buttons[2].pressed) boost = true
        if (p.buttons[10] && p.buttons[10].pressed) horn = true
        if (p.buttons[4] && p.buttons[4].pressed) back = true
        for (let q = 0; q < PAD_PRESS.length; q++) {
          const b = p.buttons[PAD_PRESS[q][0]]
          if (b && b.pressed) held |= PAD_PRESS[q][1]
        }
        if (p.buttons[0] && p.buttons[0].pressed && p.buttons[12] && p.buttons[12].pressed) held |= P_INTERACT
        const rx = p.axes[2] || 0
        if (Math.abs(rx) > 0.2) this.lookYaw = -rx * 1.6
        break
      }
    }
    this.presses |= held & ~this.padHeld
    this.padHeld = held

    d.steer = steer < -1 ? -1 : steer > 1 ? 1 : steer
    d.throttle = gas
    d.brake = brake
    d.handbrake = hand
    d.boost = boost && this.nitroAllowed
    this.horn = horn
    this.lookBack = back
    if (!this.dragging) {
      const ease = Math.exp(-dt * 3.2)
      this.lookYaw *= ease
      this.lookPitch *= ease
    }
  }

  takePresses(): number {
    const p = this.presses
    this.presses = 0
    return p
  }

  release(): void {
    this.keys.clear()
    this.tSteer = null
    this.tGas = 0
    this.tBrake = 0
    this.tHand = false
    this.tHorn = false
    this.tBoost = false
    this.dragging = false
    this.presses = 0
  }

  /* ---- the on-screen controls ---------------------------------------- */

  /** Steering from tilting the device, -1..1, or null when tilt steering is off. */
  setTilt(v: number | null): void {
    this.tTilt = v
  }

  /** -1..1, or null when the finger lifts. */
  setTouchSteer(v: number | null): void {
    this.tSteer = v
    if (v !== null) this.device = 'touch'
  }

  /** Held or not, or how far (0..1) from a stick. */
  setTouchGas(on: boolean | number): void {
    this.tGas = on === true ? 1 : on === false ? 0 : Math.max(0, Math.min(1, on))
    if (this.tGas > 0) this.device = 'touch'
  }

  setTouchBrake(on: boolean | number): void {
    this.tBrake = on === true ? 1 : on === false ? 0 : Math.max(0, Math.min(1, on))
    if (this.tBrake > 0) this.device = 'touch'
  }

  setTouchHandbrake(on: boolean): void {
    this.tHand = on
  }

  setTouchBoost(on: boolean): void {
    this.tBoost = on
    if (on) this.device = 'touch'
  }

  setHorn(on: boolean): void {
    this.tHorn = on
  }

  press(bit: number): void {
    this.presses |= bit
  }

  /** Dragging on the view looks around; the camera eases back when it ends. */
  dragLook(dx: number, dy: number): void {
    this.dragging = true
    this.lookYaw = Math.max(-2.6, Math.min(2.6, this.lookYaw - dx * 0.008))
    this.lookPitch = Math.max(-0.25, Math.min(0.6, this.lookPitch + dy * 0.004))
  }

  endLook(): void {
    this.dragging = false
  }
}
