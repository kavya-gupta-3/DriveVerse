import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'com.driveverse.game',
  appName: 'Driveverse',
  webDir: 'dist',
  // The colour behind the game while it starts: the logo's night sky.
  backgroundColor: '#0d1120',
  android: {
    // Release builds must not be inspectable with Chrome DevTools.
    webContentsDebuggingEnabled: false,
    allowMixedContent: false,
  },
  plugins: {
    SystemBars: {
      // Full screen: the status and navigation bars hide (a swipe shows them for a moment).
      hidden: true,
      style: 'DARK',
      // The page gets --safe-area-inset-* so the HUD stays clear of a camera cutout.
      insetsHandling: 'css',
      initialViewportFitValueHint: 'cover',
    },
  },
}

export default config
