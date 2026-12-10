/**
 * Two-tone themes for the ultra cars: besides its own livery each car offers two more, a body colour and a
 * second colour over part of it (see Paint.tone). The Spectra's two colour-shift liveries are its themes already.
 *
 * Heights are in metres from the ground, measured on each car's model: a roof theme starts just under the foot of
 * the side glass, so the pillars and the roof take the second colour and the doors stay the body's.
 */

import type { Paint } from './vehicles'

type RGB = [number, number, number]

const CARBON: RGB = [16, 16, 18]

const theme = (id: string, name: string, rgb: RGB, metal: number, tone: Paint['tone']): Paint => ({ id, name, rgb, metal, gloss: 1, unlock: '', fixed: true, tone })

export const THEME_PAINTS: Paint[] = [
  // The Noctis's tail and the sweep along its side are its own deep blue: the body colour is the other tone.
  theme('t-veyra-1', 'Carbon black and blue', [18, 20, 26], 0.6, undefined),
  theme('t-veyra-2', 'Silver and blue', [178, 184, 192], 0.9, undefined),
  theme('t-asgard-1', 'Silver, lime stripes', [176, 182, 190], 0.85, { rgb: [176, 226, 40], part: 'stripes', at: 0.15, gap: 0.1 }),
  theme('t-asgard-2', 'Papaya and carbon', [248, 118, 22], 0.4, { rgb: CARBON, part: 'lower', at: 0.42 }),
  theme('t-kronvik-1', 'Racing blue, white stripes', [24, 62, 156], 0.6, { rgb: [238, 238, 234], part: 'stripes', at: 0.14, gap: 0.08 }),
  theme('t-kronvik-2', 'Tangerine, carbon roof', [242, 110, 20], 0.5, { rgb: CARBON, part: 'roof', at: 0.79 }),
  theme('t-regent-1', 'Signal yellow, carbon roof', [236, 188, 20], 0.5, { rgb: CARBON, part: 'roof', at: 0.8 }),
  theme('t-regent-2', 'Deep sea blue, silver sills', [18, 40, 92], 0.8, { rgb: [170, 176, 184], part: 'lower', at: 0.4 }),
  theme('t-rivolta-1', 'Lime green, black roof', [112, 196, 34], 0.5, { rgb: CARBON, part: 'roof', at: 0.78 }),
  theme('t-rivolta-2', 'Pearl white, orange stripes', [240, 238, 232], 0.6, { rgb: [242, 104, 18], part: 'stripes', at: 0.14, gap: 0.1 }),
  theme('t-barchetta-1', 'Silver, red stripes', [176, 182, 190], 0.9, { rgb: [190, 12, 16], part: 'stripes', at: 0.15, gap: 0.09 }),
  theme('t-barchetta-2', 'Signal yellow and black', [240, 196, 30], 0.3, { rgb: CARBON, part: 'lower', at: 0.45 }),
  theme('t-zephyr-1', 'Red carbon, silver stripes', [150, 14, 20], 0.95, { rgb: [200, 206, 214], part: 'stripes', at: 0.12, gap: 0.1 }),
  theme('t-zephyr-2', 'Green carbon and black', [18, 82, 50], 0.95, { rgb: CARBON, part: 'lower', at: 0.4 }),
  theme('t-raiden-1', 'Pearl white, black roof', [238, 236, 230], 0.6, { rgb: CARBON, part: 'roof', at: 0.95 }),
  theme('t-raiden-2', 'Midnight purple and carbon', [52, 30, 92], 0.85, { rgb: CARBON, part: 'lower', at: 0.45 }),
  theme('t-kitsune-1', 'Signal yellow, black roof', [240, 196, 30], 0.3, { rgb: CARBON, part: 'roof', at: 0.89 }),
  theme('t-kitsune-2', 'Concrete grey, red stripes', [122, 126, 130], 0.3, { rgb: [190, 16, 22], part: 'stripes', at: 0.12, gap: 0.08 }),
]

/** Each ultra car's themes, by paint id, after its own livery (or liveries). */
export const THEMES: Record<string, string[]> = {}
for (const p of THEME_PAINTS) {
  const car = p.id.slice(2, p.id.lastIndexOf('-'))
  ;(THEMES[car] ??= []).push(p.id)
}
