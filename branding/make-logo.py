"""
Draws the Driveverse logo as SVG: a road that winds from your feet to the
horizon at golden hour, under a low sun. Run with python3 (no packages needed).

Writes, next to this file:
  emblem.svg       the full square logo with rounded corners (store icon, folder icon)
  icon-bg.svg      the same scene, full bleed, no corners (Android adaptive icon background)
  icon-mono.svg    one-colour road and sun (Android 13+ themed icon)
  wordmark.svg     the DRIVEVERSE lettering
  logo.svg         emblem and wordmark side by side
  store-icon.svg   the scene square without corners (Google Play's 512 px icon)
  feature-graphic.svg  the Play Store feature graphic, 1024 x 500
"""
import math, os
HERE = os.path.dirname(os.path.abspath(__file__))
H = 300.0  # horizon

def bez(p0, p1, p2, p3, t):
    u = 1 - t
    return (u**3*p0[0] + 3*u*u*t*p1[0] + 3*u*t*t*p2[0] + t**3*p3[0],
            u**3*p0[1] + 3*u*u*t*p1[1] + 3*u*t*t*p2[1] + t**3*p3[1])

# The road is laid on the ground and seen through a camera: a point X metres to the side and Z metres ahead
# lands at x = 256 + F*X/Z, y = H + F*CAM/Z. A road drawn this way narrows and bends as a real one does.
F, CAM = 256.0, 4.2
def road_x(z):
    return 8.0 * math.sin(0.062 * z + 1.05) - 5.2

def poly(pts):
    return 'M' + ' L'.join(f'{x:.1f} {y:.1f}' for x, y in pts) + ' Z'

def project(X, Z):
    return (256 + F * X / Z, H + F * CAM / Z)

def zs(n=220, z0=None, z1=900.0):
    z0 = z0 or F * CAM / 222.0
    return [z0 * (z1 / z0) ** (i / (n - 1)) for i in range(n)]

def strip(x0, x1, zlist):
    """A band of the road between two lateral offsets (metres from the centre line), over these distances."""
    a = [project(road_x(z) + x0, z) for z in zlist]
    b = [project(road_x(z) + x1, z) for z in zlist]
    return poly(a + b[::-1])

Z = zs()
road = strip(-3.6, 3.6, Z)
edgeL = strip(-3.35, -3.05, Z)
edgeR = strip(3.05, 3.35, Z)
dash = []
z = Z[0]
while z < 260:
    dash.append(strip(-0.16, 0.16, zs(24, z, z + 3.2)))
    z += 7.5

DEFS = f'''<defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="{H}" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#11173a"/>
      <stop offset="0.36" stop-color="#36295f"/>
      <stop offset="0.64" stop-color="#b8487a"/>
      <stop offset="0.86" stop-color="#f6853f"/>
      <stop offset="1" stop-color="#ffcb6b"/>
    </linearGradient>
    <radialGradient id="glow" cx="256" cy="262" r="210" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#ffd27a" stop-opacity="0.75"/>
      <stop offset="1" stop-color="#ffd27a" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="sun" x1="0" y1="180" x2="0" y2="300" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#fff6d8"/>
      <stop offset="1" stop-color="#ffc35e"/>
    </linearGradient>
    <linearGradient id="far" x1="0" y1="220" x2="0" y2="300" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#9a5f9a"/>
      <stop offset="1" stop-color="#6a4682"/>
    </linearGradient>
    <linearGradient id="near" x1="0" y1="262" x2="0" y2="300" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#43305f"/>
      <stop offset="1" stop-color="#2c2347"/>
    </linearGradient>
    <linearGradient id="ground" x1="0" y1="{H}" x2="0" y2="512" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#355a47"/>
      <stop offset="0.25" stop-color="#21402f"/>
      <stop offset="1" stop-color="#0b1a12"/>
    </linearGradient>
    <linearGradient id="road" x1="0" y1="{H}" x2="0" y2="512" gradientUnits="userSpaceOnUse">
      <stop offset="0" stop-color="#6a5a66"/>
      <stop offset="0.3" stop-color="#3b383f"/>
      <stop offset="1" stop-color="#1b1c20"/>
    </linearGradient>
  </defs>'''

SCENE = f'''<rect width="512" height="{H + 2}" fill="url(#sky)"/>
    <circle cx="256" cy="262" r="210" fill="url(#glow)"/>
    <circle cx="256" cy="258" r="74" fill="url(#sun)"/>
    <path d="M0 {H} L0 250 L46 232 L98 252 L150 214 L204 258 L232 280 L256 292 L282 280 L312 254 L362 218 L414 252 L466 230 L512 246 L512 {H} Z" fill="url(#far)"/>
    <path d="M0 {H} L0 276 L64 266 L126 282 L186 272 L228 290 L256 296 L290 288 L340 272 L402 286 L458 270 L512 280 L512 {H} Z" fill="url(#near)"/>
    <rect y="{H - 1}" width="512" height="{514 - H}" fill="url(#ground)"/>
    <path d="{road}" fill="url(#road)"/>
    <path d="{edgeL}" fill="#efe7d6" opacity="0.9"/>
    <path d="{edgeR}" fill="#efe7d6" opacity="0.9"/>
    {''.join(f'<path d="{d}" fill="#ffb547"/>' for d in dash)}'''

def svg(body, w=512, h=512, extra=''):
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {w} {h}" width="{w}" height="{h}"{extra}>\n  {body}\n</svg>\n'

open(os.path.join(HERE, 'emblem.svg'), 'w').write(svg(f'''{DEFS}
  <clipPath id="tile"><rect width="512" height="512" rx="116"/></clipPath>
  <g clip-path="url(#tile)">
    {SCENE}
  </g>'''))
open(os.path.join(HERE, 'icon-bg.svg'), 'w').write(svg(f'''{DEFS}
  {SCENE}'''))

# Themed icon: the sun and the road in one colour (Android tints it).
mono_road = strip(-3.4, 3.4, Z)
open(os.path.join(HERE, 'icon-mono.svg'), 'w').write(svg(f'''<circle cx="256" cy="258" r="74" fill="#000"/>
  <rect x="0" y="{H}" width="512" height="10" fill="#000" opacity="0"/>
  <path d="{mono_road}" fill="#000"/>'''))

# ---- the wordmark: built letters, a 60-wide cell, strokes 18 thick, leaning into the road ----
S = 18
G = {
  'D': 'M9 9 H30 Q51 9 51 30 V70 Q51 91 30 91 H9 Z',
  'R': 'M9 100 V9 H33 Q51 9 51 27 V35 Q51 53 33 53 H9 M31 53 L53 100',
  'I': 'M9 0 V100',
  'V': None,
  'E': 'M54 9 H9 V91 H54 M9 50 H44',
  'S': 'M54 9 H25 Q9 9 9 25 V34 Q9 50 25 50 H35 Q51 50 51 66 V75 Q51 91 35 91 H3',
}
ADV = {'D': 66, 'R': 66, 'I': 26, 'V': 66, 'E': 64, 'S': 64}
def word(text, x0, fill):
    out, x = [], x0
    for ch in text:
        if G[ch] is None:
            out.append(f'<path transform="translate({x} 0)" d="M0 0 H19 L30 66 L41 0 H60 L40 100 H20 Z" fill="{fill}"/>')
        else:
            out.append(f'<path transform="translate({x} 0)" d="{G[ch]}" fill="none" stroke="{fill}" stroke-width="{S}" stroke-linejoin="miter" stroke-miterlimit="4" stroke-linecap="butt"/>')
        x += ADV[ch]
    return out, x
a, x1 = word('DRIVE', 0, '#f6f1e7')
b, x2 = word('VERSE', x1 - 4, 'url(#amber)')
W = x2 + 30
WDEFS = '''<defs><linearGradient id="amber" x1="0" y1="0" x2="0" y2="100" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#ffd27a"/><stop offset="1" stop-color="#ff9a3d"/></linearGradient></defs>'''
body = WDEFS + f'<g transform="translate(22 4) skewX(-12)">' + ''.join(a + b) + '</g>'
open(os.path.join(HERE, 'wordmark.svg'), 'w').write(svg(body, int(W), 108))
open(os.path.join(HERE, 'wordmark-dark.svg'), 'w').write(svg(body.replace('#f6f1e7', '#14171c'), int(W), 108))

# emblem + wordmark
lw = 900
logo = f'''{DEFS}
  {WDEFS}
  <clipPath id="tile"><rect width="512" height="512" rx="116"/></clipPath>
  <g transform="scale(0.25)"><g clip-path="url(#tile)">{SCENE}</g></g>
  <g transform="translate(160 14) scale(1)"><g transform="translate(0 0) skewX(-12)">{''.join(a + b)}</g></g>'''
open(os.path.join(HERE, 'logo.svg'), 'w').write(svg(logo, int(160 + W + 10), 128))
print('written; wordmark width', W)

# ---- Play Store art ----
# The store icon: the scene square, no corners (Google Play rounds them itself).
open(os.path.join(HERE, 'store-icon.svg'), 'w').write(svg(f'{DEFS}\n  {SCENE}'))

# The feature graphic, 1024 x 500: the same evening, wider. The scene is scaled up with the sun and the road on the
# right; the sky, hills and ground run on to the left edge, where the wordmark sits on a darker sky.
FS, FX, FY = 2.1, 182.0, -300.0
far_left = f'M-120 {H} L-120 236 L-70 222 L-30 240 L0 250 L0 {H} Z'
near_left = f'M-120 {H} L-120 280 L-60 270 L0 276 L0 {H} Z'
feature = f"""{DEFS}
  {WDEFS}
  <linearGradient id="shade" x1="0" y1="0" x2="1024" y2="0" gradientUnits="userSpaceOnUse">
    <stop offset="0" stop-color="#0d1120" stop-opacity="0.8"/>
    <stop offset="0.3" stop-color="#0d1120" stop-opacity="0.55"/>
    <stop offset="0.5" stop-color="#0d1120" stop-opacity="0.22"/>
    <stop offset="0.64" stop-color="#0d1120" stop-opacity="0.06"/>
    <stop offset="0.74" stop-color="#0d1120" stop-opacity="0"/>
  </linearGradient>
  <g transform="translate({FX} {FY}) scale({FS})">
    <rect x="-120" width="640" height="{H + 2}" fill="url(#sky)"/>
    <path d="{far_left}" fill="url(#far)"/>
    <path d="{near_left}" fill="url(#near)"/>
    <rect x="-120" y="{H - 1}" width="640" height="{514 - H}" fill="url(#ground)"/>
    {SCENE}
  </g>
  <rect width="1024" height="500" fill="url(#shade)"/>
  <g transform="translate(58 196) scale(0.74)"><g transform="translate(22 4) skewX(-12)">{''.join(a + b)}</g></g>
  <rect x="66" y="300" width="64" height="7" rx="3.5" fill="#ffb547"/>
  <rect x="146" y="300" width="64" height="7" rx="3.5" fill="#ffb547" opacity="0.55"/>
  <rect x="226" y="300" width="64" height="7" rx="3.5" fill="#ffb547" opacity="0.25"/>"""
open(os.path.join(HERE, 'feature-graphic.svg'), 'w').write(svg(feature, 1024, 500))
print('store art written')
