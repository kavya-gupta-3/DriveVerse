/** Made-up place names, the same for a given seed every time. */
import { N_CITY, N_METRO, N_VILLAGE } from './consts'

const FIRST = [
  'Oak', 'Maple', 'Cedar', 'Pine', 'Elm', 'Ash', 'Willow', 'Stone', 'Iron', 'Silver', 'Gold', 'Copper',
  'Red', 'White', 'Green', 'Fair', 'Clear', 'Bright', 'Long', 'High', 'Dry', 'Salt', 'Sand', 'Wind',
  'Sun', 'Moon', 'Star', 'Fox', 'Wolf', 'Bear', 'Deer', 'Eagle', 'Hawk', 'Crow', 'Mill', 'Lake',
  'River', 'Spring', 'Summer', 'Winter', 'Frost', 'Ember', 'Amber', 'Harbor', 'Thorn', 'Birch', 'Hazel', 'Marsh',
]
const TAIL = [
  'field', 'ford', 'ton', 'ville', 'wood', 'dale', 'brook', 'haven', 'port', 'ridge', 'crest', 'view',
  'gate', 'burg', 'mont', 'side', 'mere', 'vale', 'rock', 'fall', 'holm', 'wick', 'stead', 'bury',
]
const SECOND = [
  'Ridge', 'Springs', 'Hollow', 'Bluff', 'Point', 'Creek', 'Pass', 'Mesa', 'Falls', 'Grove', 'Bend', 'Flats',
  'Heights', 'Crossing', 'Landing', 'Valley', 'Hills', 'Junction', 'Shores', 'Gap',
]
const LEAD = ['Fort', 'Port', 'Mount', 'New', 'Lake', 'North', 'South', 'East', 'West', 'Saint', 'Old', 'Grand']
const CITY_TAIL = [' City', '', '', '', ' Heights', '', ' Bay', '']

export function placeName(seed: number, kind: number): string {
  let s = seed >>> 0
  const next = (n: number): number => {
    s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x9e3779b9) >>> 0
    s = Math.imul(s ^ (s >>> 12), 0x297a2d39) >>> 0
    return ((s ^ (s >>> 15)) >>> 0) % n
  }
  const a = FIRST[next(FIRST.length)]
  const style = next(10)
  let name: string
  if (style < 4) name = a + TAIL[next(TAIL.length)]
  else if (style < 8) name = `${a} ${SECOND[next(SECOND.length)]}`
  else name = `${LEAD[next(LEAD.length)]} ${a}${TAIL[next(TAIL.length)]}`
  if (kind >= N_CITY && style < 4) name += CITY_TAIL[next(CITY_TAIL.length)]
  if (kind === N_METRO && style >= 4) name += ' Central'
  if (kind === N_VILLAGE && style >= 8) name = a + TAIL[next(TAIL.length)]
  return name
}
