/**
 * Every vehicle's own engine (enginedsp.ts makes the sound): its layout and firing order, its pipes and silencer,
 * what feeds it air, and its character.
 *
 * The layouts are real ones. A cross-plane V8 fires its two banks unevenly (each bank hears 270-180-90-180°), which
 * is its burble; a flat-plane V8 and a V12 alternate the banks evenly, which is their scream; a boxer's unequal
 * headers bring its pulses to the collector unevenly, which is its rumble; a straight six is even and smooth; a
 * three-cylinder fires every 240°, one and a half times a turn, which is its thrum. Levels are measured (the node
 * test renders each at 70% revs, full throttle) so every engine is about as loud as its size says.
 */
import type { EngineTone } from './enginedsp'
import type { VehicleSpec } from './engine/vehicles'

type Layout = 'i3' | 'i4' | 'boxer4' | 'i6' | 'v6' | 'v8x' | 'v8f' | 'v12' | 'w16'

/** Firing offsets (in firing order, as shares of the 720° cycle) and the exhaust bank of each. */
function layout(l: Layout): { fire: number[]; bank: number[] } {
  const even = (n: number): number[] => Array.from({ length: n }, (_, k) => k / n)
  switch (l) {
    case 'i3':
      return { fire: even(3), bank: [0, 0, 0] }
    case 'i4':
      return { fire: even(4), bank: [0, 0, 0, 0] }
    case 'boxer4':
      // Firing order 1-3-2-4; cylinders 3 and 4 have the longer headers, so their pulses arrive late.
      return { fire: [0, 0.25 + 0.035, 0.5, 0.75 + 0.035], bank: [0, 1, 0, 1] }
    case 'i6':
      // 1-5-3-6-2-4, the front three into one collector and the back three into the other: each bank every 240°.
      return { fire: even(6), bank: [0, 1, 0, 1, 0, 1] }
    case 'v6':
      return { fire: even(6), bank: [0, 1, 0, 1, 0, 1] }
    case 'v8x':
      // 1-8-4-3-6-5-7-2, odd cylinders on the left bank: the left fires at slots 0 3 5 6, the right at 1 2 4 7.
      return { fire: even(8), bank: [0, 1, 1, 0, 1, 0, 0, 1] }
    case 'v8f':
      return { fire: even(8), bank: [0, 1, 0, 1, 0, 1, 0, 1] }
    case 'v12':
      return { fire: even(12), bank: [0, 1, 0, 1, 0, 1, 0, 1, 0, 1, 0, 1] }
    case 'w16':
      return { fire: even(16), bank: Array.from({ length: 16 }, (_, k) => k % 2) }
  }
}

type Character = Omit<EngineTone, 'fire' | 'bank' | 'idle' | 'redline'>

/** A quiet everyday petrol engine; every voice starts from it. */
const BASE: Character = {
  spread: 0.06, jitterIdle: 0.1, jitterLoad: 0.04,
  pulse: 0.3, peak: 0.12,
  header: 0.7, pipe: [2.6, 2.75], ring: 0.5,
  muffler: 900, q: 0.8, boom: 110, boomDb: 3, bright: 0.25,
  rasp: 0.15, raspHz: 2200, knock: 0, knockHz: 1500,
  intake: 0.25, intakeHz: 420,
  turbo: 0, turboHz: 5200, lag: 0.7, bov: 0,
  blower: 0, blowerRatio: 3.2,
  motor: 0, motorHz: 70,
  gears: 0, gearHz: 48,
  crackle: 0, lope: 0,
  mech: 0.3, pan: 0.4,
  drive: 0.15, level: 1,
}

const V: Record<string, { l: Layout } & Partial<Character>> = {
  // A little three-cylinder: thrummy, buzzy, small pipes.
  pebble: { l: 'i3', header: 0.5, pipe: [1.7, 1.7], muffler: 1400, boom: 140, rasp: 0.22, raspHz: 2600, intake: 0.3, spread: 0.08, level: 0.95 },
  // A smooth, quiet saloon four with a mild turbo.
  larkspur: { l: 'i4', pipe: [2.9, 2.9], muffler: 1100, boomDb: 2, rasp: 0.1, turbo: 0.35, turboHz: 6200, lag: 0.6, level: 0.82 },
  // A turbo V6 SUV: deep, hushed, a breath of boost.
  summit: { l: 'v6', header: 0.6, pipe: [3.1, 3.1], muffler: 1000, boom: 95, boomDb: 4, rasp: 0.12, turbo: 0.45, turboHz: 5400, lag: 0.8, level: 2.4 },
  // A working V8 truck: cross-plane burble, long pipes, a loping idle.
  hauler: { l: 'v8x', pan: 0.15, header: 0.75, pipe: [3.1, 3.55], ring: 0.6, muffler: 900, boom: 75, boomDb: 5, bright: 0.3, rasp: 0.25, raspHz: 1800, spread: 0.08, jitterIdle: 0.16, lope: 0.45, intake: 0.3, intakeHz: 340, drive: 0.3, level: 2.35 },
  // An old straight-six off-roader: even, gruff, low revs.
  ridge: { l: 'i6', header: 0.8, pipe: [2.7, 2.7], muffler: 1000, boom: 90, boomDb: 4, rasp: 0.22, raspHz: 1900, jitterIdle: 0.13, intake: 0.35, intakeHz: 360, drive: 0.25, level: 1.94 },
  // A turbo-diesel four in a van: clatter at idle, a whistle as it pulls.
  packhorse: { l: 'i4', mech: 0.45, header: 0.6, pipe: [2.4, 2.4], muffler: 800, q: 0.7, boom: 85, boomDb: 4, pulse: 0.34, peak: 0.1, rasp: 0.08, knock: 0.55, knockHz: 1750, intake: 0.2, turbo: 0.6, turboHz: 4300, lag: 0.9, jitterIdle: 0.12, level: 0.84 },
  // An air-cooled flat-four with a short open pipe: rattly, flat, loud.
  dunerat: { l: 'boxer4', pan: 0.45, mech: 0.6, header: 0.45, pipe: [1.1, 1.25], ring: 0.45, muffler: 1800, q: 0.9, boom: 160, boomDb: 2, bright: 0.65, rasp: 0.45, raspHz: 2400, spread: 0.1, jitterIdle: 0.15, intake: 0.35, intakeHz: 520, crackle: 0.35, drive: 0.4, level: 1.2 },
  // A rally four: turbo with a flutter, straight-cut gears, pops on every lift.
  rallye: { l: 'i4', mech: 0.4, header: 0.55, pipe: [2.0, 2.0], ring: 0.55, muffler: 2200, q: 0.9, boom: 130, boomDb: 3, bright: 0.7, rasp: 0.4, raspHz: 2800, intake: 0.45, intakeHz: 600, turbo: 0.9, turboHz: 5800, lag: 0.45, bov: 2, gears: 0.8, gearHz: 52, crackle: 0.85, drive: 0.45, level: 0.61 },
  // A fifties straight-six: soft, round, unhurried.
  heritage: { l: 'i6', mech: 0.4, header: 0.9, pipe: [3.0, 3.0], ring: 0.55, muffler: 850, q: 0.75, boom: 80, boomDb: 5, bright: 0.15, rasp: 0.12, raspHz: 1600, jitterIdle: 0.14, intake: 0.2, intakeHz: 300, drive: 0.12, level: 2.28 },
  // A tuned patrol V8: cross-plane, freer pipes, a hint of pop.
  warden: { l: 'v8x', pan: 0.15, header: 0.7, pipe: [2.9, 3.3], ring: 0.6, muffler: 1200, boom: 85, boomDb: 4, bright: 0.45, rasp: 0.3, raspHz: 2000, spread: 0.07, jitterIdle: 0.14, lope: 0.3, intake: 0.35, intakeHz: 380, crackle: 0.2, drive: 0.35, level: 1.25 },
  // A tired old taxi four: plain and soft.
  cab: { l: 'i4', mech: 0.4, header: 0.75, pipe: [2.8, 2.8], muffler: 950, q: 0.75, boom: 95, boomDb: 4, bright: 0.15, rasp: 0.16, raspHz: 1800, jitterIdle: 0.14, spread: 0.09, level: 0.9 },
  // A city bus's big turbo-diesel six behind you: deep, slow, a clatter and a whistle.
  townliner: { l: 'i6', mech: 0.5, header: 1.1, pipe: [4.2, 4.2], ring: 0.6, muffler: 750, q: 0.7, boom: 55, boomDb: 5, bright: 0.1, pulse: 0.36, peak: 0.1, rasp: 0.16, raspHz: 1500, knock: 0.7, knockHz: 1300, intake: 0.15, intakeHz: 260, turbo: 0.55, turboHz: 3600, lag: 1.4, gears: 0.25, gearHz: 30, jitterIdle: 0.08, drive: 0.15, level: 2.9 },
  // A box truck's turbo-diesel six: like the bus, a little rougher and nearer.
  bulwark: { l: 'i6', mech: 0.5, header: 1.0, pipe: [3.8, 3.8], ring: 0.6, muffler: 800, q: 0.7, boom: 60, boomDb: 5, bright: 0.15, pulse: 0.36, peak: 0.1, rasp: 0.18, raspHz: 1500, knock: 0.75, knockHz: 1400, intake: 0.2, intakeHz: 280, turbo: 0.6, turboHz: 3900, lag: 1.2, gears: 0.2, gearHz: 32, jitterIdle: 0.1, drive: 0.2, level: 2.42 },
  // A supercharged big-block V8 on open headers: the blower screams over a burble you feel.
  colossus: { l: 'v8x', pan: 0.15, header: 0.6, pipe: [1.3, 1.5], ring: 0.6, muffler: 2000, q: 0.9, boom: 70, boomDb: 5, bright: 0.75, rasp: 0.45, raspHz: 1700, spread: 0.1, jitterIdle: 0.2, lope: 0.85, intake: 0.4, intakeHz: 300, blower: 0.9, blowerRatio: 4.4, crackle: 0.45, drive: 0.6, level: 2.11 },
  // The ultra cars.
  // An atmospheric V12 to 9,500: a clean, rising shriek.
  spectra: { l: 'v12', header: 0.55, pipe: [1.9, 1.9], ring: 0.55, muffler: 2800, q: 0.9, boom: 140, boomDb: 2, bright: 0.75, pulse: 0.28, peak: 0.12, rasp: 0.3, raspHz: 3200, spread: 0.04, jitterLoad: 0.03, intake: 0.5, intakeHz: 700, crackle: 0.3, drive: 0.35, level: 1.22 },
  // Sixteen cylinders and four turbos: a deep, smooth, rushing roar.
  veyra: { l: 'w16', header: 0.6, pipe: [2.6, 2.6], ring: 0.5, muffler: 1300, q: 0.8, boom: 90, boomDb: 4, bright: 0.35, pulse: 0.3, rasp: 0.18, raspHz: 1900, spread: 0.04, intake: 0.35, intakeHz: 420, turbo: 1, turboHz: 4600, lag: 0.9, bov: 1, drive: 0.3, level: 2.0 },
  // A flat-plane hybrid V8 from a race team: a hard, high bark and an electric hum.
  asgard: { l: 'v8f', header: 0.5, pipe: [1.3, 1.3], ring: 0.6, muffler: 2600, q: 0.95, boom: 150, boomDb: 3, bright: 0.8, rasp: 0.4, raspHz: 3000, spread: 0.05, intake: 0.55, intakeHz: 650, motor: 0.7, motorHz: 85, crackle: 0.5, drive: 0.45, level: 1.58 },
  // A twin-turbo flat-plane V8: a howl with a hiss on every lift.
  kronvik: { l: 'v8f', header: 0.55, pipe: [1.8, 1.8], ring: 0.55, muffler: 2000, q: 0.9, boom: 120, boomDb: 3, bright: 0.6, rasp: 0.35, raspHz: 2600, intake: 0.4, intakeHz: 560, turbo: 0.85, turboHz: 5600, lag: 0.6, bov: 1, crackle: 0.45, drive: 0.4, level: 1.02 },
  // The four-seater's twin-turbo hybrid V8: the same breed, softer, with its motors.
  regent: { l: 'v8f', header: 0.6, pipe: [2.1, 2.1], ring: 0.5, muffler: 1600, q: 0.85, boom: 110, boomDb: 3, bright: 0.45, rasp: 0.28, raspHz: 2400, intake: 0.35, intakeHz: 520, turbo: 0.7, turboHz: 5300, lag: 0.55, bov: 1, motor: 0.8, motorHz: 75, crackle: 0.25, drive: 0.3, level: 1.79 },
  // An atmospheric hybrid V12 on show: a silky scream and a whir.
  rivolta: { l: 'v12', header: 0.6, pipe: [2.0, 2.0], ring: 0.55, muffler: 2400, q: 0.9, boom: 130, boomDb: 3, bright: 0.65, pulse: 0.28, rasp: 0.3, raspHz: 3000, spread: 0.04, intake: 0.5, intakeHz: 680, motor: 0.6, motorHz: 90, crackle: 0.35, drive: 0.35, level: 1.42 },
  // A twin-turbo V12 speedster with no roof: deeper than the atmospheric ones, all of it in your ears.
  barchetta: { l: 'v12', header: 0.65, pipe: [2.3, 2.3], ring: 0.55, muffler: 1800, q: 0.85, boom: 110, boomDb: 3, bright: 0.55, rasp: 0.26, raspHz: 2500, spread: 0.05, intake: 0.45, intakeHz: 560, turbo: 0.6, turboHz: 5000, lag: 0.5, bov: 1, crackle: 0.4, drive: 0.35, level: 2.09 },
  // A big twin-turbo V12 in a carbon roadster: a deep, cultured thunder and the turbos' breath.
  zephyr: { l: 'v12', header: 0.7, pipe: [2.5, 2.5], ring: 0.55, muffler: 1500, q: 0.85, boom: 95, boomDb: 4, bright: 0.45, rasp: 0.24, raspHz: 2200, spread: 0.05, intake: 0.4, intakeHz: 480, turbo: 0.7, turboHz: 4800, lag: 0.55, bov: 1, crackle: 0.45, drive: 0.35, level: 1.84 },
  // A twin-turbo V6 GT: a hard, mechanical drone, whooshing turbos and a flutter.
  raiden: { l: 'v6', header: 0.55, pipe: [2.2, 2.2], ring: 0.5, muffler: 1700, q: 0.85, boom: 120, boomDb: 3, bright: 0.5, rasp: 0.3, raspHz: 2600, intake: 0.45, intakeHz: 560, turbo: 0.95, turboHz: 6000, lag: 0.65, bov: 2, crackle: 0.3, drive: 0.35, level: 1.36 },
  // A straight six to slide with: smooth, hard-edged at the top, a crackle when you lift.
  kitsune: { l: 'i6', header: 0.6, pipe: [2.3, 2.3], ring: 0.55, muffler: 2000, q: 0.9, boom: 115, boomDb: 3, bright: 0.6, rasp: 0.32, raspHz: 2700, spread: 0.05, intake: 0.5, intakeHz: 600, crackle: 0.5, drive: 0.4, level: 1.07 },
}

/** The engine of a vehicle; one made from its cylinders and size for a vehicle the table does not know. */
export function engineTone(v: VehicleSpec): EngineTone {
  const own = V[v.id]
  const l: Layout = own?.l ?? (v.cyl <= 3 ? 'i3' : v.cyl <= 4 ? 'i4' : v.cyl <= 6 ? 'i6' : v.cyl <= 8 ? 'v8x' : v.cyl <= 12 ? 'v12' : 'w16')
  const tone: EngineTone = { ...BASE, ...own, ...layout(l), idle: v.idle, redline: v.redline }
  delete (tone as Partial<typeof own>).l
  return tone
}
