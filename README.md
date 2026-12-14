# Wandercar

An open-world 3D driving game. Every world is made from a seed: endless roads, villages, towns and cities,
highways, hills, lakes and forests, with traffic, weather, and day and night. 24 cars, ten of them ultra cars
with nitro.

It runs in a web browser on a computer or a phone, and as an Android app.

## Play

- **Computer:** keyboard (W A S D or the arrows), mouse to look around, or any standard gamepad.
  The full list is in the game: Menu, Controls.
- **Phone or tablet:** turn it sideways. Tap **Full screen** on the title screen to hide the browser's bars, or add
  the page to your home screen to open it full screen every time. On-screen pedals and steering; seven other
  layouts and tilt steering are in Menu, Controls.

Progress and settings are saved in the browser (or the app) on your own device. Nothing is sent anywhere.

## Run it on your computer

You need [Node.js](https://nodejs.org) 20 or newer.

```bash
npm install
npm run dev        # http://localhost:5173
```

`npm run build` makes the finished site in `dist/`.

## Put it online with Vercel

1. Sign in at [vercel.com](https://vercel.com) with GitHub.
2. **Add New → Project**, pick this repository, and press **Deploy**. `vercel.json` already holds the settings
   (build `npm run build`, output `dist`).
3. Every push to `main` updates the site.

## The Android app

The same game, packed into an app with [Capacitor](https://capacitorjs.com) (`android/`). Everything is inside the
app, so it plays offline.

```bash
npm run android:sync                  # build the game and copy it into the Android project
cd android && ./gradlew bundleRelease # the .aab for Google Play (needs your upload key)
```

You need JDK 21 and the Android SDK. Signing keys are never stored in this repository.

## How it is made

- TypeScript and React (menus and HUD), built with Vite.
- Its own WebGL renderer and shaders; no game engine.
- Worlds generated from a seed in Web Workers; its own driving physics; engine sound synthesised live with the
  Web Audio API.

## Logo and icons

The emblem, the app icons and the store art show the game's own hero car in its Solar Gold paint, drawn by the
game's renderer at high resolution, cut out and set on a night scene with a golden glow, light streaks and a glossy
floor (`branding/emblem-*.png`, the Android `mipmap-*` icons, `public/icons/`). The WANDERCAR lettering is built by
`branding/make-wordmark.py`.

## Credits

The car models are by other artists under Creative Commons BY licences, the textures are from Poly Haven (CC0)
and the typeface is Barlow (SIL Open Font License). See [CREDITS.md](CREDITS.md); the same credits are in the game
under Menu, Credits.
