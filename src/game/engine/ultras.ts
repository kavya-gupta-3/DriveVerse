/**
 * The ultra cars: the hero (Aurum Spectra), seven hypercars and two Japanese sports cars drawn after
 * famous real ones, as close in shape, colour and signature details as the
 * lofted bodies allow. They carry made-up names and no badges: the real
 * makes and models are trademarks. They wear fixed liveries (their own paint,
 * with their trim as the second colour), never turn up in traffic, and most
 * have moving aero of their own.
 *
 * The bodies are the sculpted supercar shell (carmesh.ts) with a shape and a
 * kit of pieces of their own (ULTRA_KITS below). Feel numbers are by analogy
 * with the real cars, for the physics to calibrate.
 */
import type { Shape } from './carmesh'
import type { Paint, VehicleSpec } from './vehicles'

type RGB = [number, number, number]

/** Where the second colour goes on the body. */
export type LiveryPart = 'lower' | 'roof' | 'stripes' | 'rear' | 'side' | 'flank' | 'nose'

export interface UltraKit {
  shape: Shape
  /** Lenses, signals, the flank intake, the gill, the bonnet vents and carbon sills (see Dress in carmesh.ts). */
  head: [number, number, number, number]
  sig: [number, number, number, number] | null
  intake: number
  gill: number
  vents: [number, number, number, number] | null
  skirt: boolean
  livery: LiveryPart[]
  /**
   * The rear wing: none; low over the tail on two stalks; on pylons; hung from swan necks; or 'active', a panel
   * lying flush in the tail that stands up at speed and as an airbrake. `animated` makes it move.
   */
  wing: null | { kind: 'low' | 'pylon' | 'swan' | 'active'; back: number; lift: number; span: number; chord: number; aoa: number; animated?: boolean }
  /** A shark fin down the spine from the roof, this tall at its back (0 none). */
  fin: number
  /** A thin raised rib along the middle of the roof. */
  spine: boolean
  scoop: boolean
  louvres: number
  canards: boolean
  /** A polished sweep round the door, in a C, over the change of colour. */
  cstrip: boolean
  /** Flying buttresses from the roof to the rear haunches. */
  buttress: boolean
  /** Four little flaps on the corners that move: up under braking, the inside pair up in a bend. */
  flaps: boolean
  ducktail: boolean
  nose: 'mouth' | 'horseshoe' | 'split' | 'bar' | 'arrow' | 'shield' | 'smile' | 'hexa' | 'vane' | 'ovalmouth'
  tail: 'bar' | 'blades' | 'round2' | 'round4' | 'frame' | 'arrow' | 'ring' | 'dot' | 'rings' | 'y' | 'slim' | 'thin'
  pipes: 'none' | 'hex3' | 'square4' | 'round4' | 'trio' | 'twinHigh' | 'twinBig' | 'hex2' | 'topExit' | 'center' | 'quadSplit'
  /** The tail lamps' night glow: across (share of the half-width) and up from the tail's top line. */
  glow: [number, number]
  /** The hero car's own pieces: beak nose, fanged mouth, long splitter, fender blades, slit lamps, pinstripes, scoops. */
  hero?: boolean
  /** Headlamps of a car's own: four squares in a row, a slim strip, a Y, upright ovals, a wide tube, or a strip with a fin. */
  lamps?: 'quad' | 'slim' | 'yshape' | 'oval' | 'tube' | 'fin'
  /** A big intake standing on the roof, fed straight to the engine. */
  snorkel?: boolean
  /** The engine on show between the louvres of its cover. */
  engine?: boolean
  /** An open car with fairings behind the seats and no hoops. */
  speedster?: boolean
  /** The cabin: its colours, wheel and the pieces that make it this car's. */
  cabin?: { trim: RGB; accent: RGB; dash?: 'carbon' | 'dash' | 'wood' | 'paint'; wheel?: 'race' | 'sport' | 'yoke'; props?: 'grand' | 'formula' | 'track' | 'regal' | 'wedge' | 'speedster' | 'artisan' }
}

/** Each ultra car's livery paint, kept apart from the paints a player can pick. */
export const ULTRA_PAINTS: Paint[] = [
  { id: 'u-veyra', name: 'French racing blue', rgb: [24, 66, 168], metal: 0.8, gloss: 1, unlock: '', fixed: true },
  { id: 'u-asgard', name: 'Racing green', rgb: [14, 66, 44], metal: 0.6, gloss: 1, unlock: '', fixed: true },
  { id: 'u-kronvik', name: 'Crystal white', rgb: [238, 240, 238], metal: 0.55, gloss: 1, unlock: '', fixed: true },
  { id: 'u-regent', name: 'Ghost silver', rgb: [168, 174, 182], metal: 0.9, gloss: 1, unlock: '', fixed: true },
  { id: 'u-rivolta', name: 'Blaze orange', rgb: [242, 104, 18], metal: 0.45, gloss: 1, unlock: '', fixed: true },
  { id: 'u-barchetta', name: 'Racing red', rgb: [190, 12, 16], metal: 0.12, gloss: 1, unlock: '', fixed: true },
  { id: 'u-zephyr', name: 'Blue carbon', rgb: [22, 50, 96], metal: 0.95, gloss: 1, unlock: '', fixed: true },
  { id: 'u-raiden', name: 'Harbour blue', rgb: [20, 86, 172], metal: 0.65, gloss: 1, unlock: '', fixed: true },
  { id: 'u-kitsune', name: 'Ember red', rgb: [176, 18, 24], metal: 0.5, gloss: 1, unlock: '', fixed: true },
  // A colour-shift paint: gold where the body faces you, copper as it turns away, violet at the edges and low down.
  { id: 'u-spectra', name: 'Solar Gold', rgb: [172, 152, 48], metal: 0.72, gloss: 1, unlock: '', fixed: true, mid: [178, 96, 34], flip: [74, 28, 108] },
  // Its second livery: red where the body faces you, flame orange as it turns away, deep wine at the edges.
  { id: 'u-spectra-red', name: 'Inferno Red', rgb: [196, 16, 22], metal: 0.72, gloss: 1, unlock: '', fixed: true, mid: [222, 78, 18], flip: [86, 6, 52] },
]

/** First index of ULTRA_PAINTS in PAINTS; vehicles.ts sets each car's paint to its own livery by id. */
const P0 = 21

export const ULTRAS: VehicleSpec[] = [
  {
    id: 'spectra', name: 'Aurum Spectra', kind: 'Hero hypercar', blurb: 'Paint that shifts colour as it moves, in gold or red, a great wing on stilts over the tail, and a V12 that screams to 9,500.',
    style: 'track', livery: 'none', ultra: true, hero: true, livName: 'Colour-shift paint, gold or red', liveries: ['u-spectra', 'u-spectra-red'],
    len: 5.02, wid: 2.1, hgt: 1.12, wheelbase: 2.72, track: 1.76, wheelR: 0.35, wheelW: 0.35, clearance: 0.075, frontOver: 1.1,
    trim: [222, 18, 30], paint: P0 + 10, rims: [10, 10, 12], hub: [214, 168, 60],
    mass: 1250, power: 2000, topSpeed: 502, drive: 'rwd',
    grip: 1.46, offroad: 0.03, brake: 2.62, steerLock: 30, susTravel: 0.06, susHz: 3.2, susDamp: 0.7, roll: 0.08, comH: 0.35, slide: 0.24,
    gears: 9, redline: 9500, idle: 1100, cyl: 12, traffic: 0,
    downforce: 1.6, frontWeight: 0.41, shiftTime: 0.05, spokes: 10,
  },
  {
    id: 'veyra', name: 'Noctis W16', kind: 'Hypercar', blurb: 'Sixteen cylinders, four turbos and a two-tone body built to cross 400.',
    style: 'hyper', livery: 'none', ultra: true, livName: 'Two-tone blue, polished trim',
    len: 4.544, wid: 2.038, hgt: 1.212, wheelbase: 2.733, track: 1.63, wheelR: 0.37, wheelW: 0.34, clearance: 0.11, frontOver: 0.955,
    trim: [28, 98, 196], paint: P0, rims: [52, 56, 64], hub: [200, 204, 210], calipers: [24, 84, 200],
    mass: 1995, power: 1103, topSpeed: 420, drive: 'awd',
    grip: 1.3, offroad: 0.08, brake: 1.48, steerLock: 31, susTravel: 0.08, susHz: 2.4, susDamp: 0.6, roll: 0.14, comH: 0.42, slide: 0.12,
    gears: 7, redline: 6800, idle: 900, cyl: 16, traffic: 0,
    downforce: 0.5, frontWeight: 0.43, frontDrive: 0.36, shiftTime: 0.08, spokes: 10,
  },
  {
    id: 'asgard', name: 'Asgard V8', kind: 'Hybrid hypercar', blurb: 'A road car from a race team: a scoop on the roof, pipes out of the top and a wing that rises from the tail.',
    style: 'track', livery: 'none', ultra: true, livName: 'Racing green, lime accents',
    len: 4.727, wid: 2.014, hgt: 1.161, wheelbase: 2.811, track: 1.726, wheelR: 0.36, wheelW: 0.34, clearance: 0.09, frontOver: 1.082,
    trim: [176, 226, 40], paint: P0 + 1, rims: [26, 26, 28], hub: [176, 226, 40], calipers: [176, 226, 40],
    mass: 1655, power: 735, topSpeed: 350, drive: 'rwd',
    grip: 1.36, offroad: 0.04, brake: 1.5, steerLock: 30, susTravel: 0.065, susHz: 3.0, susDamp: 0.68, roll: 0.09, comH: 0.37, slide: 0.26,
    gears: 8, redline: 7200, idle: 1000, cyl: 8, traffic: 0,
    downforce: 0.9, frontWeight: 0.42, shiftTime: 0.05, spokes: 10,
  },
  {
    id: 'kronvik', name: 'Kronvik Jubilee', kind: 'Retro hypercar', blurb: 'An early-2000s wedge made new: a twin-turbo V8, a six-speed gate you shift through by hand and a roof that lifts off.',
    style: 'hyper', livery: 'none', ultra: true, livName: 'Crystal white, red cabin',
    len: 4.45, wid: 1.92, hgt: 1.15, wheelbase: 2.766, track: 1.52, wheelR: 0.36, wheelW: 0.3, clearance: 0.1, frontOver: 0.974,
    trim: [214, 36, 30], paint: P0 + 2, rims: [60, 62, 68], hub: [214, 36, 30], calipers: [204, 18, 22],
    mass: 1385, power: 1030, topSpeed: 450, drive: 'rwd',
    grip: 1.34, offroad: 0.05, brake: 1.46, steerLock: 31, susTravel: 0.07, susHz: 2.8, susDamp: 0.64, roll: 0.1, comH: 0.38, slide: 0.3,
    gears: 6, redline: 8500, idle: 1000, cyl: 8, traffic: 0,
    downforce: 0.5, frontWeight: 0.43, shiftTime: 0.12, spokes: 5,
  },
  {
    id: 'regent', name: 'Kronvik Kvartett', kind: 'Four-seat hypercar', blurb: 'Four seats under two great wing doors, a hybrid V8 and all-wheel drive: the family car that runs to 400.',
    style: 'hyper', livery: 'none', ultra: true, livName: 'Ghost silver, carbon and yellow',
    len: 4.975, wid: 1.99, hgt: 1.275, wheelbase: 3.035, track: 1.757, wheelR: 0.345, wheelW: 0.3, clearance: 0.11, frontOver: 1.0,
    trim: [230, 190, 20], paint: P0 + 3, rims: [30, 30, 32], hub: [230, 190, 20], calipers: [230, 190, 20],
    mass: 1850, power: 1270, topSpeed: 400, drive: 'awd',
    grip: 1.36, offroad: 0.06, brake: 1.45, steerLock: 32, susTravel: 0.08, susHz: 2.4, susDamp: 0.6, roll: 0.14, comH: 0.42, slide: 0.18,
    gears: 9, redline: 8250, idle: 900, cyl: 8, traffic: 0,
    downforce: 0.45, frontWeight: 0.46, frontDrive: 0.4, shiftTime: 0.05, spokes: 10,
  },
  {
    id: 'rivolta', name: 'Saetta V12', kind: 'Hybrid supercar', blurb: 'A V12 on show under glass and louvres, and a body that is all arrows and edges.',
    style: 'super', livery: 'none', ultra: true, livName: 'Blaze orange and black',
    len: 4.947, wid: 2.033, hgt: 1.16, wheelbase: 2.901, track: 1.826, wheelR: 0.37, wheelW: 0.34, clearance: 0.1, frontOver: 1.153,
    trim: [18, 18, 20], paint: P0 + 4, rims: [24, 24, 26], hub: [24, 24, 26], calipers: [236, 196, 20],
    mass: 1772, power: 747, topSpeed: 350, drive: 'awd',
    grip: 1.32, offroad: 0.06, brake: 1.46, steerLock: 31, susTravel: 0.075, susHz: 2.5, susDamp: 0.6, roll: 0.13, comH: 0.41, slide: 0.2,
    gears: 8, redline: 9500, idle: 1000, cyl: 12, traffic: 0,
    downforce: 0.6, frontWeight: 0.43, frontDrive: 0.3, shiftTime: 0.06, spokes: 5,
  },
  {
    id: 'barchetta', name: 'Fulmine V12', kind: 'Roofless speedster', blurb: 'No roof and no windscreen: two seats under the sky, a long bonnet over a twin-turbo V12 and eight gears to run to 300.',
    style: 'roadster', livery: 'none', ultra: true, livName: 'Racing red, carbon accents',
    len: 4.6, wid: 2.3, hgt: 1.2, wheelbase: 2.956, track: 2.06, wheelR: 0.37, wheelW: 0.28, clearance: 0.1, frontOver: 0.846,
    trim: [26, 26, 28], paint: P0 + 5, rims: [184, 188, 194], hub: [184, 188, 194], calipers: [26, 26, 28],
    mass: 1975, power: 515, topSpeed: 300, drive: 'rwd',
    grip: 1.24, offroad: 0.06, brake: 1.36, steerLock: 32, susTravel: 0.085, susHz: 2.3, susDamp: 0.58, roll: 0.16, comH: 0.44, slide: 0.32,
    gears: 8, redline: 7000, idle: 800, cyl: 12, traffic: 0,
    downforce: 0.15, frontWeight: 0.51, shiftTime: 0.08, spokes: 5,
  },
  {
    id: 'zephyr', name: 'Arcana Zephyr R', kind: 'Hypercar roadster', blurb: 'Blue carbon, four flaps that move as you drive, four pipes in a ring and a cockpit open to the sky.',
    style: 'roadster', livery: 'none', ultra: true, livName: 'Blue carbon, silver accents',
    len: 4.605, wid: 2.036, hgt: 1.169, wheelbase: 2.755, track: 1.649, wheelR: 0.356, wheelW: 0.34, clearance: 0.09, frontOver: 1.045,
    trim: [200, 206, 214], paint: P0 + 6, rims: [196, 200, 206], hub: [196, 200, 206], calipers: [200, 26, 30],
    mass: 1250, power: 588, topSpeed: 370, drive: 'rwd',
    grip: 1.38, offroad: 0.05, brake: 1.48, steerLock: 31, susTravel: 0.07, susHz: 2.7, susDamp: 0.64, roll: 0.11, comH: 0.38, slide: 0.28,
    gears: 7, redline: 6800, idle: 900, cyl: 12, traffic: 0,
    downforce: 0.8, frontWeight: 0.42, shiftTime: 0.06, spokes: 7,
  },
  {
    id: 'raiden', name: 'Raiden RS', kind: 'Super GT', blurb: 'Twin-turbo V6 and all-wheel drive that thinks for you. Heavy, and quicker than anything that heavy should be.',
    style: 'gt', livery: 'none', ultra: true, livName: 'Harbour blue, gloss black roof',
    len: 4.71, wid: 1.895, hgt: 1.37, wheelbase: 2.825, track: 1.548, wheelR: 0.378, wheelW: 0.29, clearance: 0.11, frontOver: 0.905,
    trim: [16, 16, 18], paint: P0 + 8, rims: [40, 42, 46], hub: [40, 42, 46], calipers: [214, 214, 218],
    mass: 1752, power: 441, topSpeed: 315, drive: 'awd',
    grip: 1.22, offroad: 0.12, brake: 1.32, steerLock: 33, susTravel: 0.09, susHz: 2.1, susDamp: 0.58, roll: 0.2, comH: 0.47, slide: 0.15,
    gears: 6, redline: 7100, idle: 900, cyl: 6, traffic: 0,
    downforce: 0.2, frontWeight: 0.54, frontDrive: 0.35, shiftTime: 0.08, spokes: 6,
  },
  {
    id: 'kitsune', name: 'Kitsune Six', kind: 'Sports coupé', blurb: 'A straight six up front, the rear wheels doing the work, a double-bubble roof and a ducktail. Made to slide.',
    style: 'gt', livery: 'none', ultra: true, livName: 'Ember red, black accents',
    len: 4.379, wid: 1.854, hgt: 1.292, wheelbase: 2.47, track: 1.615, wheelR: 0.34, wheelW: 0.27, clearance: 0.11, frontOver: 0.959,
    trim: [14, 14, 16], paint: P0 + 9, rims: [38, 40, 44], hub: [38, 40, 44], calipers: [200, 22, 26],
    mass: 1520, power: 285, topSpeed: 263, drive: 'rwd',
    grip: 1.16, offroad: 0.12, brake: 1.22, steerLock: 34, susTravel: 0.1, susHz: 2.0, susDamp: 0.55, roll: 0.24, comH: 0.45, slide: 0.38,
    gears: 8, redline: 7000, idle: 800, cyl: 6, traffic: 0,
    downforce: 0.08, frontWeight: 0.5, shiftTime: 0.1, spokes: 5,
  },
]

const NO = { fin: 0, spine: false, scoop: false, louvres: 0, canards: false, cstrip: false, buttress: false, flaps: false, ducktail: false }

export const ULTRA_KITS: Record<string, UltraKit> = {
  spectra: {
    ...NO,
    hero: true,
    // Low beak, tall peaked front wings, a narrow teardrop canopy and rear haunches that stand above the deck.
    shape: { hood: 0.26, screen: 0.41, rear: 0.52, deck: 0.88, beltF: 0.5, belt: 0.55, beltR: 0.71, drop: 0.1, nose: 0.26, taper: 0.2, tumble: 0.16, pinch: 0.12, cab: 0.56, crease: (1 << 5) | (1 << 7) },
    head: [0.022, 0.055, 5, 5], sig: null, intake: 0.17, gill: 0.045, vents: [0.06, 0.2, 9, 9], skirt: true,
    livery: [],
    wing: { kind: 'swan', back: 0.36, lift: 0.5, span: 0.98, chord: 0.46, aoa: 0.2, animated: true },
    fin: 0.16, scoop: true, louvres: 5, canards: true,
    nose: 'mouth', tail: 'arrow', pipes: 'hex3', glow: [0.72, 0],
  },
  veyra: {
    ...NO,
    // Rounded and muscular: a high, broad nose round the horseshoe, a cabin set forward, a tall square tail.
    shape: { hood: 0.29, screen: 0.43, rear: 0.56, deck: 0.86, beltF: 0.62, belt: 0.64, beltR: 0.8, drop: 0.12, nose: 0.6, taper: 0.11, tumble: 0.15, pinch: 0.04, cab: 0.72 },
    head: [0.03, 0.08, 6, 6], sig: null, intake: 0.13, gill: 0, vents: null, skirt: false,
    livery: ['rear'],
    wing: { kind: 'active', back: 0.05, lift: 0, span: 0.86, chord: 0.42, aoa: 0, animated: true },
    spine: true, cstrip: true,
    nose: 'horseshoe', lamps: 'quad', tail: 'bar', pipes: 'square4', glow: [0.7, 0.02],
    cabin: { trim: [34, 58, 120], accent: [210, 214, 220], dash: 'dash', wheel: 'sport', props: 'grand' },
  },
  asgard: {
    ...NO,
    // Formula-car low: a pointed nose under a wide grille, a narrow bubble canopy, haunches standing high at the back.
    shape: { hood: 0.27, screen: 0.42, rear: 0.56, deck: 0.9, beltF: 0.5, belt: 0.55, beltR: 0.75, drop: 0.12, nose: 0.34, taper: 0.18, tumble: 0.14, pinch: 0.13, cab: 0.55, crease: 1 << 5 },
    head: [0.035, 0.07, 6, 6], sig: null, intake: 0.2, gill: 0.05, vents: [0.08, 0.17, 8, 9], skirt: true,
    livery: ['side'],
    wing: { kind: 'active', back: 0.04, lift: 0, span: 0.84, chord: 0.38, aoa: 0, animated: true },
    snorkel: true, canards: true,
    nose: 'shield', lamps: 'slim', tail: 'thin', pipes: 'topExit', glow: [0.86, 0.02],
    cabin: { trim: [24, 26, 28], accent: [176, 226, 40], dash: 'carbon', wheel: 'yoke', props: 'formula' },
  },
  kronvik: {
    ...NO,
    shape: { hood: 0.26, screen: 0.41, rear: 0.56, deck: 0.88, beltF: 0.57, belt: 0.6, beltR: 0.72, drop: 0.07, nose: 0.4, taper: 0.15, tumble: 0.15, pinch: 0.07, cab: 0.68, crease: 1 << 5 },
    head: [0.02, 0.06, 6, 7], sig: null, intake: 0.09, gill: 0.035, vents: [0.1, 0.18, 8, 9], skirt: true,
    livery: ['side'],
    wing: { kind: 'low', back: 0.02, lift: 0.06, span: 0.84, chord: 0.18, aoa: 0.1 },
    scoop: true, louvres: 4,
    nose: 'smile', lamps: 'tube', tail: 'rings', pipes: 'center', glow: [0.82, 0],
    cabin: { trim: [26, 26, 28], accent: [214, 36, 30], dash: 'carbon', wheel: 'race', props: 'track' },
  },
  regent: {
    ...NO,
    shape: { hood: 0.28, screen: 0.43, rear: 0.56, deck: 0.88, beltF: 0.55, belt: 0.6, beltR: 0.72, drop: 0.09, nose: 0.38, taper: 0.16, tumble: 0.15, pinch: 0.07, cab: 0.68 },
    head: [0.02, 0.06, 6, 7], sig: null, intake: 0.1, gill: 0.035, vents: [0.1, 0.17, 9, 9], skirt: true,
    livery: ['flank'],
    wing: { kind: 'active', back: 0.05, lift: 0, span: 0.82, chord: 0.34, aoa: 0, animated: true },
    louvres: 3,
    nose: 'smile', lamps: 'tube', tail: 'rings', pipes: 'center', glow: [0.82, 0],
    cabin: { trim: [46, 40, 36], accent: [236, 112, 22], dash: 'carbon', wheel: 'sport', props: 'regal' },
  },
  rivolta: {
    ...NO,
    // A wedge: a sharp, low nose and straight lines rising to a cabin set forward, a long louvred engine cover.
    shape: { hood: 0.29, screen: 0.44, rear: 0.57, deck: 0.88, beltF: 0.54, belt: 0.6, beltR: 0.74, drop: 0.06, nose: 0.28, taper: 0.12, tumble: 0.2, pinch: 0.05, cab: 0.74, lin: true, crease: (1 << 4) | (1 << 5) | (1 << 7) | (1 << 9) },
    head: [0.035, 0.08, 7, 7], sig: null, intake: 0.15, gill: 0.03, vents: [0.11, 0.18, 8, 9], skirt: true,
    livery: ['roof', 'lower'],
    wing: { kind: 'active', back: 0.04, lift: 0, span: 0.8, chord: 0.3, aoa: 0, animated: true },
    louvres: 6, engine: true,
    nose: 'hexa', lamps: 'yshape', tail: 'y', pipes: 'hex2', glow: [0.74, 0.01],
    cabin: { trim: [20, 20, 22], accent: [242, 104, 18], dash: 'carbon', wheel: 'race', props: 'wedge' },
  },
  barchetta: {
    ...NO,
    // A long bonnet over the V12, the two seats far back, a little lip of glass in front of each, two humps behind.
    shape: { hood: 0.5, screen: 0.53, rear: 0.69, deck: 0.73, beltF: 0.62, belt: 0.62, beltR: 0.67, drop: 0, nose: 0.55, taper: 0.14, tumble: 0.08, pinch: 0.04, topless: true, screenTop: 0.7 },
    head: [0.02, 0.06, 6, 7], sig: null, intake: 0, gill: 0.06, vents: [0.14, 0.28, 9, 9], skirt: false,
    livery: ['stripes'],
    wing: null, speedster: true, ducktail: true,
    nose: 'vane', lamps: 'fin', tail: 'slim', pipes: 'quadSplit', glow: [0.82, 0],
    cabin: { trim: [150, 22, 24], accent: [236, 196, 20], dash: 'carbon', wheel: 'sport', props: 'speedster' },
  },
  zephyr: {
    ...NO,
    shape: { hood: 0.28, screen: 0.42, rear: 0.6, deck: 0.66, beltF: 0.58, belt: 0.6, beltR: 0.7, drop: 0, nose: 0.44, taper: 0.16, tumble: 0.12, pinch: 0.07, topless: true },
    head: [0.02, 0.06, 6, 7], sig: null, intake: 0.1, gill: 0.035, vents: [0.1, 0.17, 9, 9], skirt: true,
    livery: ['lower'],
    wing: { kind: 'pylon', back: 0.32, lift: 0.22, span: 0.92, chord: 0.36, aoa: 0.18 },
    speedster: true, flaps: true,
    nose: 'ovalmouth', lamps: 'oval', tail: 'round4', pipes: 'round4', glow: [0.66, -0.02],
    cabin: { trim: [150, 100, 60], accent: [210, 214, 220], dash: 'carbon', wheel: 'sport', props: 'artisan' },
  },
  raiden: {
    ...NO,
    // A front-engined coupe with a tall, square nose, a long roof sloping to a high tail and a wing on two stalks.
    shape: { hood: 0.35, screen: 0.5, rear: 0.74, deck: 0.9, beltF: 0.62, belt: 0.64, beltR: 0.72, drop: 0.06, nose: 0.62, taper: 0.1, tumble: 0.17, pinch: 0.04, cab: 0.8 },
    head: [0.03, 0.07, 6, 6], sig: null, intake: 0, gill: 0.05, vents: [0.06, 0.16, 7, 8], skirt: true,
    livery: ['roof'],
    wing: { kind: 'low', back: 0.02, lift: 0.1, span: 0.84, chord: 0.2, aoa: 0.12 },
    nose: 'bar', lamps: 'slim', tail: 'round4', pipes: 'round4', glow: [0.7, 0],
    cabin: { trim: [24, 24, 26], accent: [200, 30, 34], dash: 'dash', wheel: 'sport' },
  },
  kitsune: {
    ...NO,
    // Short and wide: a long bonnet, a double-bubble roof set well back, a short tail lifting into a ducktail.
    shape: { hood: 0.4, screen: 0.54, rear: 0.76, deck: 0.88, beltF: 0.6, belt: 0.62, beltR: 0.7, drop: 0.08, nose: 0.45, taper: 0.14, tumble: 0.2, pinch: 0.06, cab: 0.72 },
    head: [0.03, 0.07, 6, 6], sig: null, intake: 0.08, gill: 0.04, vents: null, skirt: true,
    livery: ['lower'],
    wing: null, ducktail: true,
    nose: 'split', lamps: 'slim', tail: 'slim', pipes: 'twinBig', glow: [0.78, 0],
    cabin: { trim: [24, 24, 26], accent: [176, 18, 24], dash: 'dash', wheel: 'sport' },
  },
}
