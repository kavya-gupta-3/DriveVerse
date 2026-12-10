/**
 * Cars made from real 3D model files rather than built in code.
 *
 * tools/carpack.mjs turns a car's .glb into a .dvc file in src/games/026/cars/
 * named after the vehicle id. The renderer loads it the first time that car is
 * driven, keeps it for offline play, and draws the car from it — body, glass,
 * lamps, the four wheels and the steering wheel — instead of the built-in
 * model, which stands in until the file has arrived (or if it never does).
 *
 * The .dvc format (after gunzip): "DVC1", a u32 header length, the header
 * (JSON, see PackHeader), then a binary part the header's offsets point into:
 * vertices in the car mesh format (CAR_STRIDE bytes each: position f32 x3,
 * uv f32 x2, normal i8 x3, then 2 for glass and 0 for anything else), indices
 * (u16, or u32 when a draw says so), and textures (PNG/JPEG bytes). Positions
 * are in the model frame (see CONVENTIONS in types.ts); a wheel's are
 * relative to its own centre, the steering wheel's to its own centre.
 */

/** Draw groups. */
export const G_BODY = 0
/** 1..4: the wheels FL FR RL RR, which roll and (front) steer. */
export const G_WHEEL = 1
/** 5..8: calipers on those wheels, which steer but do not roll. */
export const G_HUB = 5
export const G_STEER = 9

/** Material kinds. */
export const K_PAINT = 0
export const K_PLAIN = 1
export const K_GLASS = 2
export const K_HEAD = 3
export const K_TAIL = 4
export const K_SIGNAL = 5
export const K_REVERSE = 6
export const K_CHROME = 7
export const K_GLOW = 8
export const K_TYRE = 9

export interface PackMat {
  /** Name in the source file. */
  n: string
  /** Kind (K_*). */
  k: number
  /** Base colour, linear RGBA. */
  c: number[]
  mt: number
  rf: number
  /** Texture index, -1 for none. */
  t: number
  /** Emitted light, linear. */
  e: number[]
  /** 1: seen from both sides. */
  ds: number
  /** 1: cut out where the texture's alpha is under a half. */
  mask: number
  /**
   * Paint drawn over a printed livery: it keeps this share of its texture's light and dark (pd[0]) and none of its
   * colours, the texture's lightness taken about its mean (pd[1] = 1 / that mean, linear).
   */
  pd?: [number, number]
  /**
   * A livery printed in the texture (a bus's, a taxi's): the paint goes only where the texture is within pk[3] of
   * the body's own colour (pk[0..2], sRGB 0..1), keeping its light and dark; elsewhere the texture stays as it is.
   */
  pk?: [number, number, number, number]
}

export interface PackDraw {
  g: number
  m: number
  /** Byte offset and length of its vertices in the binary part. */
  vo: number
  vb: number
  /** Byte offset and count of its indices. */
  io: number
  ic: number
  /** 1: 32-bit indices. */
  w: number
}

export interface PackCredit {
  title: string
  author: string
  url: string
  license: string
}

export interface PackHeader {
  v: number
  id: string
  credit: PackCredit | null
  /** Half-width, height, nose z, tail z. */
  size: number[]
  /** Four wheels FL FR RL RR: centre x, y, z and radius each. */
  wheels: number[]
  steer: { c: number[]; axis: number[] } | null
  /** The exhaust pipes' mouths, where the nitro flames come out: x, y, z and radius each (missing in older files). */
  exhausts?: number[]
  mats: PackMat[]
  draws: PackDraw[]
  tex: { o: number; b: number; mime: string; w: number; h: number }[]
}

/** A model's maker, its page (by id: no make or model in the link) and its licence. */
export interface CarCredit {
  author: string
  url: string
  license: string
}

export interface CarPack {
  head: PackHeader
  /** The binary part. */
  bin: Uint8Array
}

/** Reads an unzipped .dvc; throws if it is not one. */
export function parsePack(buf: ArrayBuffer): CarPack {
  const b = new Uint8Array(buf)
  if (b.length < 8 || String.fromCharCode(b[0], b[1], b[2], b[3]) !== 'DVC1') throw new Error('not a car file')
  const len = new DataView(buf).getUint32(4, true)
  const head = JSON.parse(new TextDecoder().decode(b.subarray(8, 8 + len))) as PackHeader
  if (head.v !== 1 || !Array.isArray(head.draws) || head.wheels?.length !== 16) throw new Error('unknown car file version')
  return { head, bin: b.subarray(8 + len) }
}

/**
 * What the game needs to know about each real car before its file has
 * loaded: where the driver's eye is, and how far the steering wheel turns
 * per radian at the road wheels. Filled in as each car's file is added.
 */
export interface RealCar {
  /** The driver's eye at rest, model frame, on the side the model's steering wheel is (a model cannot be mirrored). */
  eye?: [number, number, number]
  /** False for a model with no interior: from the seat the car is the built-in one, body, cockpit and eye. */
  cabin?: boolean
  /** A model with a cabin but no dashboard or steering wheel: from the seat it is drawn whole, with the built dash, wheel and dials added in front of `eye`. */
  dash?: boolean
  /**
   * With `dash`, a model that is a body shell alone (no floor, no insides to its doors): the built tub is fitted
   * inside it as well, floor, door cards, seats and console, under its own pillars, roof and glass. `foot` is the
   * foot of its windscreen across one half, [x, y, z] from the middle out; `sill` the inside of the doors just
   * under the side glass, [x, y]; `back` where the tub ends behind the seats (z).
   */
  fit?: { foot: [number, number, number][]; sill: [number, number]; back: number }
  /** Steering wheel turn per radian of steer at the road wheels. */
  ratio: number
  /** Who made the model and under what licence: listed under Credits in the menu (attribution licences require it). */
  credit: CarCredit
}

/**
 * Whether the seat view draws this model mirrored, so that its driver sits on the side the traffic wants (on the
 * right where it keeps left). The everyday cars, the vans, the trucks and the bus go either way; an ultra car keeps
 * the side it was made with, as does a one-seater with its eye in the middle, and a model seen from the seat as
 * the built-in car is built on the wanted side already.
 */
export function seatMirrored(id: string, ultra: boolean, rhd: boolean): boolean {
  const r = REAL_CARS[id]
  if (!r?.eye || r.cabin === false || ultra || r.eye[0] === 0) return false
  return rhd !== r.eye[0] > 0
}

const BY = 'CC BY 4.0'
const DZ = 'Daniel Zhabotinsky'

/**
 * Set from each car's converted file: the eye about 0.3 m above and 0.45 m behind the model's own steering
 * wheel, close enough to the windscreen that the road fills the middle of the view.
 */
export const REAL_CARS: Record<string, RealCar> = {
  veyra: {
    eye: [-0.39, 1.04, -0.2], ratio: 12,
    credit: { author: 'ALIEEEN', url: 'https://sketchfab.com/models/374890e62c5a44e9a739ca638b6e0a18', license: BY },
  },
  rivolta: {
    eye: [-0.44, 1.03, -0.19], ratio: 12,
    credit: { author: 'ALIEEEN', url: 'https://sketchfab.com/models/cf52245eb68f48daa909c7ad2a8deaa3', license: BY },
  },
  regent: {
    eye: [-0.39, 1.02, -0.26], ratio: 12,
    credit: { author: 'ALIEEEN', url: 'https://sketchfab.com/models/8bae74bd359940508717afb5c1f212a3', license: BY },
  },
  raiden: {
    eye: [-0.42, 1.16, 0.27], ratio: 13,
    credit: { author: 'PolyTigr', url: 'https://sketchfab.com/models/c8cd27c3c8cf4e2d86da031f1e98f8c8', license: BY },
  },
  spectra: {
    // The model's own cockpit is low and tight: from the usual place behind its wheel the road is a band of a fifth
    // of the picture under the roof. The eye sits lower and further forward, close behind the wheel, where the
    // windscreen frames the road as widely as in the other cars.
    eye: [0.25, 0.88, -0.25], ratio: 9,
    credit: { author: 'Thismeandrew', url: 'https://sketchfab.com/models/f90f8d6140f547ddb252cde3af20c5ec', license: BY },
  },
  asgard: {
    // The model is the body alone, a shell with nothing inside: its cockpit is built and fitted into it.
    eye: [-0.36, 0.9, -0.25], dash: true, ratio: 10,
    fit: {
      foot: [[0, 0.678, -1.278], [0.2, 0.681, -1.262], [0.4, 0.69, -1.208], [0.5, 0.7, -1.149], [0.6, 0.711, -1.069], [0.63, 0.721, -1.008]],
      sill: [0.75, 0.785],
      back: 0.45,
    },
    credit: { author: 'Flamestroke', url: 'https://sketchfab.com/models/01d98cc3ffa64ba698d602bde312ea64', license: BY },
  },
  zephyr: {
    eye: [-0.3, 0.98, -0.08], ratio: 12,
    credit: { author: 'daelus (chrisaelus)', url: 'https://sketchfab.com/models/29b7b5e907bc41faa8d216e0e779d1fc', license: BY },
  },
  kronvik: {
    eye: [-0.38, 0.98, -0.24], ratio: 12,
    credit: { author: 'ALIEEEN (Desiccated_Lemon)', url: 'https://sketchfab.com/models/a6a3561352084a0a9a32d57e4a75b478', license: BY },
  },
  barchetta: {
    eye: [-0.61, 1.13, 0.23], ratio: 12,
    credit: { author: 'kam (menhankam)', url: 'https://sketchfab.com/models/95d32cddd17b4a6d884c4b91a3481ee5', license: 'CC BY-SA 4.0' },
  },
  kitsune: {
    // Right-hand drive, as the model is.
    eye: [0.4, 1.07, 0.42], ratio: 13,
    credit: { author: '3dmodels.cars', url: 'https://sketchfab.com/models/86f609515557438e93bd3c6145ef99ca', license: BY },
  },

  /* The everyday cars: Daniel Zhabotinsky's generic low-poly series (made-up designs; he allows their use in any
     digital product), and three others. Those whose model has no cabin to sit in are the built-in one from the seat. */
  pebble: { cabin: false, ratio: 13, credit: { author: DZ, url: 'https://sketchfab.com/models/25c6874d173a4f6ca63e150bbd505686', license: BY } },
  larkspur: { eye: [-0.46, 1.34, -0.08], ratio: 13, credit: { author: DZ, url: 'https://sketchfab.com/models/7fd6e15785fa4aa9bfd6e31eb7c97ba6', license: BY } },
  summit: { eye: [-0.46, 1.44, -0.22], ratio: 13, credit: { author: DZ, url: 'https://sketchfab.com/models/2866efdfa943484391ef8313768e074d', license: BY } },
  hauler: { eye: [-0.38, 1.58, 0.0], ratio: 14, credit: { author: DZ, url: 'https://sketchfab.com/models/6c48c94be8974dc7a5932f697c0ba68f', license: BY } },
  ridge: { eye: [-0.38, 1.45, 0.32], ratio: 14, credit: { author: DZ, url: 'https://sketchfab.com/models/22015d1863d6455aa31cfd738b972c50', license: BY } },
  packhorse: { eye: [-0.45, 1.76, -0.85], ratio: 15, credit: { author: DZ, url: 'https://sketchfab.com/models/09d718c9cf72401b8534d265a06a803f', license: BY } },
  rallye: { cabin: false, ratio: 11, credit: { author: DZ, url: 'https://sketchfab.com/models/b2261c471645417a8b7e5882d541c248', license: BY } },
  heritage: { eye: [-0.36, 1.15, 0.58], ratio: 15, credit: { author: DZ, url: 'https://sketchfab.com/models/a6840c4f4b4b45ca805d0f76e809f042', license: BY } },
  warden: { eye: [-0.33, 1.12, 0.02], ratio: 13, credit: { author: DZ, url: 'https://sketchfab.com/models/61766c1e6e1e4b2b803c174f33433a74', license: BY } },
  cab: { eye: [-0.32, 1.26, 0.03], ratio: 13, credit: { author: DZ, url: 'https://sketchfab.com/models/9e8f92a215784f3d8aaaaeab1bef54c4', license: BY } },
  bulwark: { eye: [-0.52, 1.72, -1.45], ratio: 16, credit: { author: DZ, url: 'https://sketchfab.com/models/663a0953c038434a918cb85725c88ffa', license: BY } },
  // One seat in the middle, behind its own wheel.
  dunerat: { eye: [0, 1.27, 0.4], ratio: 11, credit: { author: 'XP_Frost', url: 'https://sketchfab.com/models/c9838cac69904010923d5024168b0893', license: BY } },
  // The bus has its seats, pillars and wipers but no dashboard: the built one is put in front of the driver.
  townliner: { eye: [-0.7, 2.0, -3.8], dash: true, ratio: 16, credit: { author: 'Comrade1280', url: 'https://sketchfab.com/models/8ff2a13f30914932a70c7950cfa58465', license: BY } },
  // The driver sits in the middle of the cab, high over the bonnet.
  colossus: { eye: [0, 2.64, -0.62], ratio: 13, credit: { author: 'aleksandr.yatsenco', url: 'https://sketchfab.com/models/82b67c22d68343d399439342ab935e0a', license: BY } },
}
