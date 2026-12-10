/**
 * The engine on the audio thread: an AudioWorklet that runs enginedsp.ts, 128 samples at a time, in stereo.
 *
 * audio.ts loads it (Vite bundles it on its own, with enginedsp.ts inside) and talks to it through the port: a
 * tone when the car changes, and a word at each gear change. The revs, pedal, road speed, seat and level arrive as
 * the node's parameters, read once a block; the DSP eases toward them itself.
 */
import { EngineDSP, ENGINE_PROCESSOR, type EngineInput, type EngineMessage, type EngineTone } from './enginedsp'

// The worklet's own globals (TypeScript's DOM library has none of them).
declare const sampleRate: number
declare class AudioWorkletProcessor {
  readonly port: MessagePort
  constructor(options?: { processorOptions?: unknown })
}
declare function registerProcessor(name: string, ctor: new (options?: { processorOptions?: unknown }) => AudioWorkletProcessor): void

class EngineProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors(): { name: string; defaultValue: number; automationRate: 'k-rate' }[] {
    return ['rpm', 'throttle', 'speed', 'cabin', 'gain'].map((name) => ({ name, defaultValue: 0, automationRate: 'k-rate' as const }))
  }

  private readonly dsp = new EngineDSP(sampleRate)
  private readonly inp: EngineInput = { rpm: 0, throttle: 0, speed: 0, cabin: 0, gain: 0 }

  /** The node is made with its car's tone already in hand (processorOptions), so it never starts silent. */
  constructor(options?: { processorOptions?: unknown }) {
    super(options)
    const first = (options?.processorOptions as { tone?: EngineTone } | undefined)?.tone
    if (first) this.dsp.setTone(first)
    this.port.onmessage = (e: MessageEvent<EngineMessage>) => {
      const m = e.data
      if ('tone' in m) this.dsp.setTone(m.tone)
      else if ('shift' in m) this.dsp.shift()
    }
  }

  process(_inputs: Float32Array[][], outputs: Float32Array[][], p: Record<string, Float32Array>): boolean {
    const out = outputs[0]
    if (!out || out.length === 0) return true
    const L = out[0]
    const R = out.length > 1 ? out[1] : out[0]
    const inp = this.inp
    inp.rpm = p.rpm[0]
    inp.throttle = p.throttle[0]
    inp.speed = p.speed[0]
    inp.cabin = p.cabin[0]
    inp.gain = p.gain[0]
    this.dsp.render(L, R, L.length, inp)
    return true
  }
}

registerProcessor(ENGINE_PROCESSOR, EngineProcessor)
