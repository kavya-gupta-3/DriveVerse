import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }

/**
 * The game is built into dist/, which Capacitor copies into the Android app
 * (android/app/src/main/assets/public). Everything it needs — code, car
 * models, world textures, fonts — is in there: nothing is fetched from the
 * internet at any time.
 */
export default defineConfig({
  define: {
    __APP_VERSION__: JSON.stringify(pkg.version),
  },
  plugins: [react()],
  build: {
    target: 'es2020',
    outDir: 'dist',
    emptyOutDir: true,
    sourcemap: false,
    // The 3D engine is one large chunk on purpose; it loads from the phone's own storage.
    chunkSizeWarningLimit: 1500,
    // Model and texture packs stay files of their own (never inlined into the code).
    assetsInlineLimit: 4096,
    modulePreload: { polyfill: false },
  },
  server: { host: true },
})
