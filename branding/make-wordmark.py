"""
Draws the Wandercar lettering as SVG: built letters in a 60-wide, 100-tall cell, strokes 18 thick, leaning
forward. WANDER in cream, CAR in the gold of the hero car. Run with python3 (no packages needed).

Writes, next to this file:
  wordmark.svg       light lettering, for dark backgrounds (the game's title and loading screens)
  wordmark-dark.svg  the same in near-black, for light backgrounds

The emblem, app icons and store art are pictures of the game's own gold hypercar, made from the game itself
(see README.md, "Logo and icons").
"""
import os
HERE = os.path.dirname(os.path.abspath(__file__))

S = 18
# Outlined letters are stroked paths; filled letters are shapes (evenodd, for the hole in the A).
STROKE = {
  'D': 'M9 9 H30 Q51 9 51 30 V70 Q51 91 30 91 H9 Z',
  'R': 'M9 100 V9 H33 Q51 9 51 27 V35 Q51 53 33 53 H9 M31 53 L53 100',
  'E': 'M54 9 H9 V91 H54 M9 50 H44',
  'C': 'M55 9 H30 Q9 9 9 30 V70 Q9 91 30 91 H55',
}
FILL = {
  'W': 'M0 0 H18 L26 60 L35 0 H53 L62 60 L70 0 H88 L75 100 H57 L44 38 L31 100 H13 Z',
  'A': 'M19 0 H41 L60 100 H41 L37.4 81 H22.6 L19 100 H0 Z M25.8 64 H34.2 L30 39 Z',
  'N': 'M0 0 H18 L42 58 V0 H60 V100 H42 L18 42 V100 H0 Z',
}
ADV = {'W': 94, 'A': 66, 'N': 66, 'D': 66, 'E': 64, 'R': 66, 'C': 64}


def word(text, x0, fill):
    out, x = [], x0
    for ch in text:
        if ch in FILL:
            out.append(f'<path transform="translate({x} 0)" d="{FILL[ch]}" fill="{fill}" fill-rule="evenodd"/>')
        else:
            out.append(f'<path transform="translate({x} 0)" d="{STROKE[ch]}" fill="none" stroke="{fill}" '
                       f'stroke-width="{S}" stroke-linejoin="miter" stroke-miterlimit="4" stroke-linecap="butt"/>')
        x += ADV[ch]
    return out, x


def svg(body, w, h):
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}">\n  {body}\n</svg>\n'


a, x1 = word('WANDER', 0, '#f6f1e7')
b, x2 = word('CAR', x1 + 2, 'url(#gold)')
W = int(x2 + 30)
DEFS = ('<defs><linearGradient id="gold" x1="0" y1="0" x2="0" y2="100" gradientUnits="userSpaceOnUse">'
        '<stop offset="0" stop-color="#ffe08a"/><stop offset="0.55" stop-color="#ffb547"/>'
        '<stop offset="1" stop-color="#f07a2a"/></linearGradient></defs>')
body = DEFS + '<g transform="translate(22 4) skewX(-12)">' + ''.join(a + b) + '</g>'
open(os.path.join(HERE, 'wordmark.svg'), 'w').write(svg(body, W, 108))
open(os.path.join(HERE, 'wordmark-dark.svg'), 'w').write(svg(body.replace('#f6f1e7', '#14171c'), W, 108))
print('written; wordmark width', W)
