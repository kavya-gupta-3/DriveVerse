/**
 * Full-screen ads (AdMob interstitials), in the Android app only. The web version has none.
 *
 * They appear at two breaks in play and nowhere else: after the player makes a new world, and when they drive out
 * of a garage in a different car. At most one every three minutes, and none in the first three minutes after the
 * app starts. If no ad is ready, the game just carries on: it never waits for one. While an ad is up, the app is
 * in the background as far as the game is concerned, so the drive pauses and the sound stops.
 *
 * In Europe, the UK and Switzerland, Google's consent form (set up in AdMob → Privacy & messaging) asks first, and
 * Settings offers "Ad privacy choices" so the player can change their answer.
 */
import { useSyncExternalStore } from 'react'
import { isNative } from './platform'

/**
 * The ad unit for the full-screen ads ("Break interstitial" in AdMob). The app ID is in
 * android/app/src/main/res/values/strings.xml (admob_app_id).
 * To try ads without real ones, use Google's test unit 'ca-app-pub-3940256099942544/1033173712' here (and its
 * test app ID there): it always shows a "Test Ad" and pays nothing, and TESTING turns on by itself.
 */
const INTERSTITIAL_ID = 'ca-app-pub-6963567152953402/2834073436'
const TESTING = INTERSTITIAL_ID.startsWith('ca-app-pub-3940256099942544/')

/** The least time between two ads, and before the first one. */
const GAP_MS = 3 * 60_000
/** After a failed load, wait this long before asking again. */
const RETRY_MS = 60_000

type AdMobModule = typeof import('@capacitor-community/admob')

let mod: AdMobModule | null = null
let consentStatus: AdMobModule['AdmobConsentStatus'] | null = null
let started = false
let canRequest = false
/** Whether the consent service has answered this session (it can't while the phone is offline). */
let consentKnown = false
let consentAt = 0
let ready = false
let loading = false
let retryAt = 0
let lastAd = Date.now()
/** From the moment an ad is asked to show until just after it closes. */
let adUp = false

let privacyNeeded = false
const privacyWatchers = new Set<() => void>()

/** Starts the ads: the consent form first where the law asks for it, then the first ad is loaded. */
export async function startAds(): Promise<void> {
  if (!isNative || started) return
  started = true
  try {
    mod = await import('@capacitor-community/admob')
    const { AdMob, AdmobConsentStatus, InterstitialAdPluginEvents, MaxAdContentRating } = mod
    // The game is rated for everyone, so the ads stay family-friendly.
    await AdMob.initialize({ initializeForTesting: TESTING, maxAdContentRating: MaxAdContentRating.ParentalGuidance })
    await AdMob.addListener(InterstitialAdPluginEvents.Dismissed, () => {
      lastAd = Date.now()
      adClosed()
      load()
    })
    await AdMob.addListener(InterstitialAdPluginEvents.FailedToShow, () => {
      adClosed()
      load()
    })

    consentStatus = AdmobConsentStatus
    await askConsent()
  } catch {
    // Ads are extra: if they cannot start, the game plays on without them.
  }
}


/**
 * Asks Google's consent service whether ads may be requested, showing its form where the law needs one. With no
 * answer (offline, say), no ads are requested; it asks again at the next break in play, at most once a minute.
 */
async function askConsent(): Promise<void> {
  if (!mod || !consentStatus) return
  consentAt = Date.now()
  const { AdMob } = mod
  let consent = await AdMob.requestConsentInfo().catch(() => null)
  if (!consent) return
  if (consent.isConsentFormAvailable && consent.status === consentStatus.REQUIRED) {
    consent = await AdMob.showConsentForm().catch(() => consent)
  }
  consentKnown = true
  canRequest = !!consent?.canRequestAds
  // (The plugin does not export its PrivacyOptionsRequirementStatus enum; its values are these strings.)
  setPrivacyNeeded(String(consent?.privacyOptionsRequirementStatus) === 'REQUIRED')
  load()
}

function load(): void {
  if (!mod) return
  if (!consentKnown) {
    if (Date.now() - consentAt > RETRY_MS) void askConsent()
    return
  }
  if (!canRequest || ready || loading || Date.now() < retryAt) return
  loading = true
  mod.AdMob.prepareInterstitial({ adId: INTERSTITIAL_ID, isTesting: TESTING, immersiveMode: true })
    .then(() => {
      ready = true
    })
    .catch(() => {
      retryAt = Date.now() + RETRY_MS
    })
    .finally(() => {
      loading = false
    })
}

/**
 * A break in play: shows the ready ad if the last one was long enough ago. Returns at once either way.
 * Called after a new world is made, and on driving out of a garage in a different car.
 */
export function adBreak(): void {
  if (!mod) return
  if (!ready || Date.now() - lastAd < GAP_MS) {
    load()
    return
  }
  ready = false
  lastAd = Date.now()
  adUp = true
  mod.AdMob.showInterstitial().catch(() => {
    adClosed()
    load()
  })
}

/** The app comes back to the front a moment before or after the ad reports it closed, so the flag lingers. */
function adClosed(): void {
  window.setTimeout(() => {
    adUp = false
  }, 2000)
}

/**
 * True while an ad covers the game. The game pauses as it does when the app goes to the background, but when the
 * ad closes it carries straight on instead of opening the pause menu.
 */
export function adOnScreen(): boolean {
  return adUp
}

function setPrivacyNeeded(on: boolean): void {
  privacyNeeded = on
  privacyWatchers.forEach((f) => f())
}

/** True where the player must be able to change their ad consent (the EEA, the UK, Switzerland). */
export function useAdPrivacyNeeded(): boolean {
  return useSyncExternalStore(
    (f) => {
      privacyWatchers.add(f)
      return () => privacyWatchers.delete(f)
    },
    () => privacyNeeded,
    () => false,
  )
}

/** Google's form for changing the ad consent answer. */
export async function openAdPrivacy(): Promise<void> {
  if (!mod) return
  await mod.AdMob.showPrivacyOptionsForm().catch(() => undefined)
  const consent = await mod.AdMob.requestConsentInfo().catch(() => null)
  if (consent) {
    canRequest = consent.canRequestAds
    load()
  }
}
