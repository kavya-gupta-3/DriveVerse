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
      // The game draws under a camera cutout itself; MainActivity hands the page the cutout's size
      // (--safe-area-inset-*). The plugin's own handling would pad the whole view on older WebViews.
      insetsHandling: 'disable',
    },
  },
}

export default config
